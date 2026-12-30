import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { pmCreate, pmGet, pmExpire, pmResult, pmTest } from "./paymongo.ts";

export const SITE = "https://thebrewbox.onrender.com";
const ALLOWED_ORIGINS = [SITE, "https://backoffice-tbb.onrender.com", "http://localhost:8765"];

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
// actor: the signed-in team member this server call acts for. The database's activity log credits their changes to them.
export function admin(actor?: string, via = "Back office"): SupabaseClient {
  const headers: Record<string, string> = actor ? { "x-tbb-actor": actor, "x-tbb-via": via } : {};
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false }, global: { headers } });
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
  return data as { env: string; public_key: string | null; secret_key: string | null; webhook_registered_at: string | null; xendit_secret_key: string | null; xendit_callback_token: string | null; hitpay_env: string; hitpay_api_key: string | null; hitpay_salt: string | null;
    paymongo_secret_key: string | null; paymongo_webhook_secret: string | null; paymongo_webhook_id: string | null; paymongo_methods: string[] | null };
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
  if (o.gateway === "paymongo") return syncPaymongo(db, o);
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
  if (m.startsWith("HITPAY:")) return m.includes("EXPIRED") ? "The payment window expired." : "The payment didn’t go through. Please try again or pay with cash.";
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
    totalAmount: { value: o.total, currency: "PHP", details: { subtotal: o.subtotal, ...(o.delivery_fee ? { shippingFee: o.delivery_fee } : {}) } },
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
  if (o.gateway === "xendit") {
    if (!o.xendit_charge_id || !ps.xendit_secret_key) return { found: false };
    const r = await fetch(XENDIT + "/ewallets/charges/" + encodeURIComponent(o.xendit_charge_id), { headers: { Authorization: basic(ps.xendit_secret_key) } });
    if (!r.ok) return { found: false, error: `GCash lookup failed (${r.status})` };
    const c = await r.json().catch(() => ({}));
    const amt = Number(c.capture_amount ?? c.charge_amount ?? NaN);
    return { found: true, status: String(c.status || ""), paid: c.status === "SUCCEEDED", amount: Number.isFinite(amt) ? Math.round(amt) : undefined, receipt: c.id || null, error: c.failure_code || null, fund: "GCash" };
  }
  if (o.gateway === "paymongo") {
    if (!o.paymongo_session_id || !ps.paymongo_secret_key) return { found: false };
    const ses = await pmGet(ps, o.paymongo_session_id);
    if (!ses) return { found: false, error: "PayMongo lookup failed" };
    const m = pmResult(ses, o.ref, o.paymongo_session_id);
    return { found: m.status !== "unknown", status: m.status, paid: m.status === "paid", amount: m.amount, receipt: m.payment_id || null, error: null, fund: m.paid_with || null };
  }
  if (o.gateway === "hitpay") {
    if (!o.hitpay_request_id || !ps.hitpay_api_key) return { found: false };
    const pr = await hitpayGet(ps, o.hitpay_request_id);
    if (!pr) return { found: false, error: "HitPay lookup failed" };
    const ok = hitpayPaid(pr);
    return { found: true, status: String(pr.status || ""), paid: ok.paid, amount: ok.amount, receipt: ok.pay?.id || null, error: null, fund: ok.pay?.payment_type || null };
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

/* ---------- HitPay: one hosted checkout for every online method switched on in the HitPay dashboard ---------- */
export function hitpayBase(env: string) {
  return env === "production" ? "https://api.hit-pay.com/v1" : "https://api.sandbox.hit-pay.com/v1";
}
export const hitpayTest = (ps: { hitpay_env: string }) => ps.hitpay_env !== "production";
function hpHeaders(key: string, form = false): Record<string, string> {
  return { "X-BUSINESS-API-KEY": key, "X-Requested-With": "XMLHttpRequest", Accept: "application/json", ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) };
}
export async function hitpayGet(ps: { hitpay_env: string; hitpay_api_key: string | null }, id: string) {
  if (!ps.hitpay_api_key) return null;
  const r = await fetch(hitpayBase(ps.hitpay_env) + "/payment-requests/" + encodeURIComponent(id), { headers: hpHeaders(ps.hitpay_api_key) });
  if (!r.ok) return null;
  return await r.json().catch(() => null);
}
// paid only when HitPay says completed AND succeeded payments cover the full amount
export function hitpayPaid(pr: any) {
  const pays: any[] = Array.isArray(pr?.payments) ? pr.payments : [];
  const good = pays.filter((p) => String(p.status || "").toLowerCase() === "succeeded");
  const amount = Math.round(good.reduce((t, p) => t + (Number(p.amount) || 0), 0) * 100) / 100;
  const done = String(pr?.status || "").toLowerCase() === "completed" && good.length > 0;
  return { paid: done, amount: good.length ? Math.round(amount) : undefined, pay: good[good.length - 1] || pays[pays.length - 1] || null };
}
function hitpayPaidWith(t: string) {
  const f = String(t || "").toLowerCase();
  if (/gcash/.test(f)) return "gcash";
  if (/qr_?ph|qrph|instapay|netbank/.test(f)) return "qrph";
  if (/maya|paymaya/.test(f)) return "maya";
  if (/card|visa|master|jcb|amex|apple|google/.test(f)) return "card";
  return "other";
}
export async function createHitpay(db: SupabaseClient, o: any, site: string) {
  const ps = await paySettings(db);
  if (!ps.hitpay_api_key) throw new Error("Online payment isn’t set up yet.");
  const back = (r: string) => `${site}/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}&r=${r}`;
  const f = new URLSearchParams();
  f.set("amount", Number(o.total).toFixed(2));
  f.set("currency", "PHP");
  f.set("reference_number", o.ref);
  f.set("purpose", `The Brew Box order ${o.ref}`);
  f.set("name", String(o.customer_name || "").slice(0, 60));
  f.set("redirect_url", back("success"));
  f.set("allow_repeated_payments", "false");
  const r = await fetch(hitpayBase(ps.hitpay_env) + "/payment-requests", { method: "POST", headers: hpHeaders(ps.hitpay_api_key, true), body: f.toString() });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out.url || !out.id) {
    console.error("hitpay request failed", r.status, JSON.stringify(out).slice(0, 500));
    throw new Error("We couldn’t open the payment page. Please try again or pay with cash.");
  }
  await db.from("orders").update({ hitpay_request_id: String(out.id), gateway: "hitpay", payment_status: "pending", maya_error: null, checkout_opened_at: new Date().toISOString() }).eq("id", o.id);
  return { redirectUrl: out.url as string, test: hitpayTest(ps) };
}
export async function syncHitpay(db: SupabaseClient, o: any) {
  if (!o.hitpay_request_id) return o;
  const ps = await paySettings(db);
  const pr = await hitpayGet(ps, o.hitpay_request_id);
  if (!pr) return o;
  if (String(pr.reference_number || o.ref) !== o.ref) return o; // never trust a request that isn't this order's
  const ok = hitpayPaid(pr);
  const st = String(pr.status || "").toLowerCase();
  let payment_status = o.payment_status;
  if (ok.paid) payment_status = (ok.amount ?? 0) + 0.001 >= o.total ? "paid" : "pending";
  else if (st === "expired") payment_status = "expired";
  else if (st === "failed") payment_status = "failed";
  const upd: Record<string, unknown> = { payment_status, recheck_at: new Date().toISOString() };
  if (ok.paid && ok.amount != null) upd.paid_amount = ok.amount;
  if (ok.pay?.id) { upd.hitpay_payment_id = String(ok.pay.id).slice(0, 60); upd.gateway_receipt = String(ok.pay.id).slice(0, 60); }
  if (payment_status === "paid") { upd.paid_with = hitpayPaidWith(ok.pay?.payment_type); upd.maya_error = null; if (!o.paid_at) upd.paid_at = new Date().toISOString(); }
  else if (payment_status === "failed" || payment_status === "expired") upd.maya_error = ("HitPay: " + st).slice(0, 200);
  const { data: o2 } = await db.from("orders").update(upd).eq("id", o.id).select().single();
  return o2 || o;
}
// Hitpay-Signature = hex HMAC-SHA256 of the raw body, keyed with the webhook endpoint's salt
export async function hitpaySignatureOk(raw: string, sig: string | null, salt: string | null) {
  if (!salt || !sig) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(raw)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const a = sig.trim().toLowerCase();
  if (a.length !== hex.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ hex.charCodeAt(i);
  return d === 0;
}

/* ---------- PayMongo: one hosted checkout (QR Ph, GCash, Maya, cards… whatever is ticked in the back office) ---------- */
// Opens (or re-opens) the PayMongo page for an order. An older unpaid page for the same order is closed first, so it can't be paid twice.
export async function createPaymongo(db: SupabaseClient, o: any, site: string) {
  const ps = await paySettings(db);
  if (!ps.paymongo_secret_key) throw new Error("Online payment isn’t set up yet.");
  if (o.paymongo_session_id && !(await closePaymongo(db, o))) throw new Error("This order is already paid. Please refresh the page.");
  const back = (r: string) => `${site}/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}&r=${r}`;
  const lines: any[] = Array.isArray(o.items) ? o.items : [];
  const description = lines.map((l) => `${l.qty}× ${[l.name, l.size].filter(Boolean).join(" ")}`).join(", ") + (o.delivery_fee ? `, delivery ₱${o.delivery_fee}` : "");
  const s = await pmCreate(ps, { ref: o.ref, amount: Number(o.total), title: `The Brew Box order ${o.ref}`, description, success: back("success"), cancel: back("cancel"),
    name: o.customer_name, phone: o.phone, kind: "order" });
  await db.from("orders").update({ paymongo_session_id: s.id, gateway: "paymongo", payment_status: "pending", maya_error: null, checkout_opened_at: new Date().toISOString() }).eq("id", o.id);
  return { redirectUrl: s.url, test: pmTest(ps.paymongo_secret_key) };
}
// Ask PayMongo (secret key) about this order's own session; paid only when the paid amount covers the total.
export async function syncPaymongo(db: SupabaseClient, o: any) {
  if (!o.paymongo_session_id) return o;
  const ps = await paySettings(db);
  const s = await pmGet(ps, o.paymongo_session_id);
  if (!s) return o;
  const m = pmResult(s, o.ref, o.paymongo_session_id);
  if (m.status === "unknown") return o; // never trust a session that isn't this order's
  let payment_status = o.payment_status;
  if (m.status === "paid") payment_status = (m.amount ?? 0) + 0.001 >= Number(o.total) ? "paid" : "pending";
  else if (m.status === "expired") payment_status = "expired";
  const upd: Record<string, unknown> = { payment_status, recheck_at: new Date().toISOString() };
  if (m.status === "paid") { upd.paid_amount = Math.round(m.amount ?? 0); if (m.payment_id) { upd.paymongo_payment_id = m.payment_id; upd.gateway_receipt = m.payment_id.slice(0, 60); } }
  if (payment_status === "paid") { upd.paid_with = m.paid_with; upd.maya_error = null; if (!o.paid_at) upd.paid_at = new Date().toISOString(); }
  else if (m.status === "paid") upd.maya_error = `PayMongo received ₱${m.amount} of ₱${o.total}`;
  const { data: o2 } = await db.from("orders").update(upd).eq("id", o.id).select().single();
  return o2 || o;
}
// Close this order's open PayMongo page (e.g. before a new page, or before switching to pay at the counter).
// Returns false if PayMongo shows it was already paid: the order is then updated from PayMongo and must not be re-opened.
export async function closePaymongo(db: SupabaseClient, o: any) {
  if (!o.paymongo_session_id) return true;
  const ps = await paySettings(db);
  await pmExpire(ps, o.paymongo_session_id).catch(() => false);
  const s = await pmGet(ps, o.paymongo_session_id);
  if (s && pmResult(s, o.ref, o.paymongo_session_id).status === "paid") { await syncPaymongo(db, o); return false; }
  return true;
}
