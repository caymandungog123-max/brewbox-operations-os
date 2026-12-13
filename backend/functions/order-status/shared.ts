import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

export const SITE = "https://thebrewbox.onrender.com";
const ALLOWED_ORIGINS = [SITE, "http://localhost:8765"];

export function cors(req: Request) {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : SITE,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
export function siteFor(req: Request) {
  const o = req.headers.get("origin") || "";
  return ALLOWED_ORIGINS.includes(o) ? o : SITE;
}
export function json(req: Request, data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors(req), "Content-Type": "application/json" } });
}
export function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
}
export function mayaBase(env: string) {
  return env === "production" ? "https://pg.maya.ph" : "https://pg-sandbox.paymaya.com";
}
export function basic(key: string) {
  return "Basic " + btoa(key + ":");
}
export async function paySettings(db: SupabaseClient) {
  const { data, error } = await db.from("payment_settings").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("Payment settings missing");
  return data as { env: string; public_key: string | null; secret_key: string | null; webhook_registered_at: string | null; xendit_secret_key: string | null; xendit_callback_token: string | null;
    hitpay_env?: string; hitpay_api_key?: string | null; hitpay_salt?: string | null };
}

const PAID = ["PAYMENT_SUCCESS", "AUTHORIZED", "CAPTURED", "DONE"];
const MAP: Record<string, string> = {
  PAYMENT_FAILED: "failed", AUTH_FAILED: "failed",
  PAYMENT_EXPIRED: "expired",
  PAYMENT_CANCELLED: "cancelled", VOIDED: "cancelled",
  REFUNDED: "refunded",
};

// Ask Maya (with the secret key) what really happened to this order's payment.
export async function syncOrder(db: SupabaseClient, ref: string) {
  const { data: o } = await db.from("orders").select("*").eq("ref", ref).maybeSingle();
  if (!o || o.payment_method !== "online" || ["paid", "refunded"].includes(o.payment_status)) return o;
  if (o.gateway === "xendit") return syncXendit(db, o);
  if (o.gateway === "hitpay") return syncHitpay(db, o);
  const ps = await paySettings(db);
  if (!ps.secret_key) return o;
  const r = await fetch(mayaBase(ps.env) + "/payments/v1/payment-rrns/" + encodeURIComponent(ref), {
    headers: { Authorization: basic(ps.secret_key), Accept: "application/json" },
  });
  if (!r.ok) return o;
  const list = await r.json().catch(() => []);
  const pays: any[] = Array.isArray(list) ? list : (list ? [list] : []);
  if (!pays.length) return o;
  pays.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  const success = pays.find((p) => PAID.includes(String(p.status)));
  const p = success || pays[0];
  const st = String(p.status || "");
  let payment_status = o.payment_status;
  if (success) {
    const amt = Number(p.amount ?? p.totalAmount?.value ?? p.totalAmount?.amount ?? 0);
    payment_status = amt + 0.001 >= o.total ? "paid" : "pending";
  } else if (MAP[st]) payment_status = MAP[st];
  const upd: Record<string, unknown> = { payment_status, maya_payment_id: p.id || o.maya_payment_id, recheck_at: new Date().toISOString() };
  const gAmt = Number(p.amount ?? p.totalAmount?.value ?? p.totalAmount?.amount ?? NaN);
  if (success && Number.isFinite(gAmt)) upd.paid_amount = Math.round(gAmt);
  const rcpt = p.receiptNumber || p.receipt?.receiptNo || p.approvalCode || null;
  if (rcpt) upd.gateway_receipt = String(rcpt).slice(0, 60);
  upd.maya_error = payment_status === "paid" ? null : (p.errorMessage ? String(p.errorMessage).slice(0, 200) : (payment_status === "pending" ? null : o.maya_error));
  const fs = p.fundSource?.type || p.paymentScheme || p.fundSource?.details?.scheme;
  if (fs) upd.maya_fund_source = String(fs);
  if (payment_status === "paid") { const f = String(fs || "").toLowerCase(); upd.paid_with = /qr/.test(f) ? "qrph" : /card|visa|master|jcb|amex/.test(f) ? "card" : "maya"; }
  if (payment_status === "paid" && !o.paid_at) upd.paid_at = new Date().toISOString();
  const { data: o2 } = await db.from("orders").update(upd).eq("id", o.id).select().single();
  return o2 || o;
}

export function friendlyError(msg: string | null) {
  if (!msg) return null;
  const m = msg.toUpperCase();
  if (m.startsWith("HITPAY:")) return "The payment didn’t go through on the payment page.";
  if (m.startsWith("GCASH:")) return m.includes("INSUFFICIENT") ? "Not enough balance in your GCash." : m.includes("EXPIRED") ? "The GCash payment window expired." : "GCash couldn’t complete the payment.";
  if (m.includes("PY0120") || m.includes("ISSUER DECLINE")) return "Your card was declined by the bank.";
  if (m.includes("INSUFFICIENT")) return "Not enough balance on that account.";
  if (m.includes("3DS") || m.includes("AUTHENTICATION")) return "The card's security check (OTP) didn't complete.";
  if (m.includes("EXPIRED")) return "The payment window expired.";
  return "Maya couldn't complete the payment.";
}

// Opens a Maya hosted checkout for an existing order (first try or retry).
export async function createCheckout(db: SupabaseClient, o: any, site: string) {
  const ps = await paySettings(db);
  if (!ps.public_key) throw new Error("Online payment isn’t set up yet.");
  const back = (r: string) => `${site}/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}&r=${r}`;
  const name = String(o.customer_name);
  const lines: any[] = Array.isArray(o.items) ? o.items : [];
  const body = {
    totalAmount: { value: o.total, currency: "PHP", details: { subtotal: o.subtotal, ...(o.delivery_fee ? { shippingFee: o.delivery_fee } : {}), ...(o.points_discount ? { discount: o.points_discount } : {}) } },
    buyer: { firstName: name.split(" ")[0], lastName: name.split(" ").slice(1).join(" ") || "-", contact: { phone: o.phone } },
    items: lines.map((l) => ({
      name: [l.name, l.size, l.flavor, l.coffee_based ? "Coffee-based" : null].filter(Boolean).join(" · ").slice(0, 90),
      quantity: l.qty, code: l.id, amount: { value: l.unit }, totalAmount: { value: l.total },
    })).concat(o.delivery_fee ? [{ name: "Delivery fee", quantity: 1, code: "delivery", amount: { value: o.delivery_fee }, totalAmount: { value: o.delivery_fee } }] : []),
    redirectUrl: { success: back("success"), failure: back("failure"), cancel: back("cancel") },
    requestReferenceNumber: o.ref,
    metadata: { orderType: o.order_type, table: o.table_no || "" },
  };
  const r = await fetch(mayaBase(ps.env) + "/checkout/v1/checkouts", {
    method: "POST",
    headers: { Authorization: basic(ps.public_key), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out.redirectUrl) {
    console.error("maya checkout failed", r.status, JSON.stringify(out).slice(0, 500));
    throw new Error("We couldn’t open Maya checkout. Please try again or pay at the counter.");
  }
  await db.from("orders").update({ maya_checkout_id: out.checkoutId || null, payment_status: "pending", maya_error: null, checkout_opened_at: new Date().toISOString() }).eq("id", o.id);
  return { redirectUrl: out.redirectUrl as string, test: ps.env === "sandbox" };
}

/* ---------- GCash through Xendit (e-wallet charges API) ---------- */
const XENDIT = "https://api.xendit.co";
export const xenditTest = (k: string | null) => !!k && k.startsWith("xnd_development_");
const XMAP: Record<string, string> = { SUCCEEDED: "paid", FAILED: "failed", VOIDED: "cancelled", REFUNDED: "refunded", PENDING: "pending" };

export async function createGcash(db: SupabaseClient, o: any, site: string) {
  const ps = await paySettings(db);
  if (!ps.xendit_secret_key) throw new Error("GCash isn’t set up yet.");
  const back = (r: string) => `${site}/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}&r=${r}`;
  // A retry needs a fresh reference for Xendit, so attempts after the first get a suffix.
  const attempt = o.xendit_charge_id ? "-" + Date.now().toString(36).slice(-4).toUpperCase() : "";
  const r = await fetch(XENDIT + "/ewallets/charges", {
    method: "POST",
    headers: { Authorization: basic(ps.xendit_secret_key), "Content-Type": "application/json" },
    body: JSON.stringify({
      reference_id: o.ref + attempt, currency: "PHP", amount: o.total, checkout_method: "ONE_TIME_PAYMENT", channel_code: "PH_GCASH",
      channel_properties: { success_redirect_url: back("success"), failure_redirect_url: back("failure") },
      metadata: { order_ref: o.ref },
    }),
  });
  const out = await r.json().catch(() => ({}));
  const url = out?.actions?.mobile_web_checkout_url || out?.actions?.desktop_web_checkout_url || out?.actions?.mobile_deeplink_checkout_url;
  if (!r.ok || !url) {
    console.error("xendit charge failed", r.status, JSON.stringify(out).slice(0, 500));
    throw new Error("We couldn’t open GCash. Please try again or pay at the counter.");
  }
  await db.from("orders").update({ xendit_charge_id: out.id, gateway: "xendit", payment_status: "pending", maya_error: null, checkout_opened_at: new Date().toISOString() }).eq("id", o.id);
  return { redirectUrl: url as string, test: xenditTest(ps.xendit_secret_key) };
}

export async function syncXendit(db: SupabaseClient, o: any) {
  if (!o.xendit_charge_id) return o;
  const ps = await paySettings(db);
  if (!ps.xendit_secret_key) return o;
  const r = await fetch(XENDIT + "/ewallets/charges/" + encodeURIComponent(o.xendit_charge_id), { headers: { Authorization: basic(ps.xendit_secret_key) } });
  if (!r.ok) return o;
  const c = await r.json().catch(() => ({}));
  let payment_status = XMAP[String(c.status)] || o.payment_status;
  if (payment_status === "paid" && Number(c.capture_amount ?? c.charge_amount ?? 0) + 0.001 < o.total) payment_status = "pending";
  const upd: Record<string, unknown> = { payment_status, recheck_at: new Date().toISOString() };
  const xAmt = Number(c.capture_amount ?? c.charge_amount ?? NaN);
  if (XMAP[String(c.status)] === "paid" && Number.isFinite(xAmt)) upd.paid_amount = Math.round(xAmt);
  if (c.id) upd.gateway_receipt = String(c.id).slice(0, 60);
  if (payment_status === "paid") { upd.paid_with = "gcash"; upd.maya_error = null; if (!o.paid_at) upd.paid_at = new Date().toISOString(); }
  else if (c.failure_code) upd.maya_error = ("GCash: " + String(c.failure_code)).slice(0, 200);
  const { data: o2 } = await db.from("orders").update(upd).eq("id", o.id).select().single();
  return o2 || o;
}

// Read-only look at what Maya / Xendit hold for an order (used by the back office settlement check).
export async function gatewayLookup(db: SupabaseClient, o: any): Promise<{ found: boolean; status?: string; paid?: boolean; amount?: number; receipt?: string | null; error?: string | null; fund?: string | null }> {
  const ps = await paySettings(db);
  if (o.gateway === "hitpay") {
    const pr = await hitpayRequest(ps, o.hitpay_request_id);
    if (!pr.ok) return { found: false, error: pr.status === 404 || pr.status === 0 ? null : `HitPay lookup failed (${pr.status})` };
    const r = hitpayRead(pr.data);
    return { found: true, status: String(pr.data.status || ""), paid: r.paid, amount: r.amount, receipt: r.receipt, error: null, fund: r.type };
  }
  if (o.gateway === "xendit") {
    if (!o.xendit_charge_id || !ps.xendit_secret_key) return { found: false };
    const r = await fetch(XENDIT + "/ewallets/charges/" + encodeURIComponent(o.xendit_charge_id), { headers: { Authorization: basic(ps.xendit_secret_key) } });
    if (!r.ok) return { found: false, error: `GCash lookup failed (${r.status})` };
    const c = await r.json().catch(() => ({}));
    const amt = Number(c.capture_amount ?? c.charge_amount ?? NaN);
    return { found: true, status: String(c.status || ""), paid: c.status === "SUCCEEDED", amount: Number.isFinite(amt) ? Math.round(amt) : undefined, receipt: c.id || null, error: c.failure_code || null, fund: "GCash" };
  }
  if (!ps.secret_key) return { found: false };
  const r = await fetch(mayaBase(ps.env) + "/payments/v1/payment-rrns/" + encodeURIComponent(o.ref), { headers: { Authorization: basic(ps.secret_key), Accept: "application/json" } });
  if (!r.ok) return { found: false, error: r.status === 404 ? null : `Maya lookup failed (${r.status})` };
  const list = await r.json().catch(() => []);
  const pays: any[] = Array.isArray(list) ? list : (list ? [list] : []);
  if (!pays.length) return { found: false };
  pays.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  const ok = pays.find((p) => PAID.includes(String(p.status)));
  const p = ok || pays[0];
  const amt = Number(p.amount ?? p.totalAmount?.value ?? p.totalAmount?.amount ?? NaN);
  return { found: true, status: String(p.status || ""), paid: !!ok, amount: Number.isFinite(amt) ? Math.round(amt) : undefined,
    receipt: p.receiptNumber || p.approvalCode || null, error: p.errorMessage || null, fund: p.fundSource?.type || p.paymentScheme || null };
}

/* ---------- HitPay (wish list item 17): one hosted payment page where the customer picks GCash, QR Ph, card, etc. ----------
   We never trust a redirect or a webhook body: every status comes from asking HitPay with our API key. */
export const hitpayBase = (env?: string) => env === "production" ? "https://api.hit-pay.com/v1" : "https://api.sandbox.hit-pay.com/v1";
const hpHeaders = (key: string) => ({ "X-BUSINESS-API-KEY": key, "X-Requested-With": "XMLHttpRequest", Accept: "application/json" });
const HPMAP: Record<string, string> = { failed: "failed", expired: "expired", canceled: "cancelled", inactive: "cancelled" };

export async function createHitpay(db: SupabaseClient, o: any, site: string) {
  const ps = await paySettings(db);
  if (!ps.hitpay_api_key) throw new Error("HitPay isn’t set up yet.");
  const back = `${site}/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}&r=hitpay`;
  const form = new URLSearchParams({
    amount: Number(o.total).toFixed(2), currency: "PHP", reference_number: o.ref, redirect_url: back,
    purpose: ("The Brew Box order " + o.ref).slice(0, 100), name: String(o.customer_name || "").slice(0, 60),
  });
  if (o.phone) form.set("phone", String(o.phone));
  const r = await fetch(hitpayBase(ps.hitpay_env) + "/payment-requests", {
    method: "POST", headers: { ...hpHeaders(ps.hitpay_api_key), "Content-Type": "application/x-www-form-urlencoded" }, body: form.toString(),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out?.url || !out?.id) {
    console.error("hitpay request failed", r.status, JSON.stringify(out).slice(0, 500));
    throw new Error("We couldn’t open the payment page. Please try again or pay at the counter.");
  }
  await db.from("orders").update({ hitpay_request_id: String(out.id), gateway: "hitpay", payment_status: "pending", maya_error: null, checkout_opened_at: new Date().toISOString() }).eq("id", o.id);
  return { redirectUrl: String(out.url), test: ps.hitpay_env !== "production" };
}

export async function hitpayRequest(ps: Awaited<ReturnType<typeof paySettings>>, id: string | null | undefined): Promise<{ ok: boolean; status: number; data: any }> {
  if (!ps.hitpay_api_key || !id || !/^[0-9a-f-]{36}$/i.test(String(id))) return { ok: false, status: 0, data: null };
  const r = await fetch(hitpayBase(ps.hitpay_env) + "/payment-requests/" + encodeURIComponent(String(id)), { headers: hpHeaders(ps.hitpay_api_key) });
  return { ok: r.ok, status: r.status, data: r.ok ? await r.json().catch(() => null) : null };
}

// Sum of succeeded payments on a payment request, and what the customer paid with.
export function hitpayRead(pr: any) {
  const pays: any[] = Array.isArray(pr?.payments) ? pr.payments : [];
  const ok = pays.filter((p) => p && (p.status === "succeeded" || p.status === "succeeded_manually"));
  const sum = ok.reduce((a, p) => a + (Number(p.amount) || 0), 0);
  const last = ok[ok.length - 1] || pays[pays.length - 1] || null;
  const type = last?.payment_type ? String(last.payment_type) : null;
  return { paid: ok.length > 0, amount: ok.length ? Math.round(sum) : undefined, receipt: last?.id ? String(last.id) : null, type };
}
export function hitpayPaidWith(type: string | null) {
  const t = String(type || "").toLowerCase();
  if (/gcash/.test(t)) return "gcash";
  if (/qr|instapay|netbank|pesonet/.test(t)) return "qrph";
  if (/maya|paymaya/.test(t)) return "maya";
  if (/card/.test(t)) return "card";
  return "other";
}

export async function syncHitpay(db: SupabaseClient, o: any, requestId?: string) {
  const ps = await paySettings(db);
  const pr = await hitpayRequest(ps, requestId || o.hitpay_request_id);
  if (!pr.ok || !pr.data) return o;
  if (String(pr.data.reference_number || "") !== o.ref) return o; // a request for another order: ignore
  const read = hitpayRead(pr.data);
  let payment_status = o.payment_status;
  if (read.paid) payment_status = (read.amount ?? 0) + 0.001 >= o.total ? "paid" : "pending";
  else if (requestId && requestId !== o.hitpay_request_id) return o; // an older, unpaid attempt changes nothing
  else if (HPMAP[String(pr.data.status)]) payment_status = HPMAP[String(pr.data.status)];
  const upd: Record<string, unknown> = { payment_status, recheck_at: new Date().toISOString() };
  if (read.paid) { upd.paid_amount = read.amount; upd.gateway_receipt = read.receipt ? read.receipt.slice(0, 60) : null; upd.hitpay_request_id = String(pr.data.id); }
  if (payment_status === "paid") { upd.paid_with = hitpayPaidWith(read.type); upd.maya_error = null; if (!o.paid_at) upd.paid_at = new Date().toISOString(); }
  else if (payment_status === "failed") upd.maya_error = "HitPay: the payment did not go through";
  const { data: o2 } = await db.from("orders").update(upd).eq("id", o.id).select().single();
  return o2 || o;
}

// Constant-time check of HitPay's webhook signature: hex HMAC-SHA256 of the raw body, keyed with the webhook salt.
export async function hitpaySignatureOk(raw: string, sig: string, salt: string) {
  if (!sig || !salt) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const given = sig.trim().toLowerCase();
  if (given.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}
