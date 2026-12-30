// PayMongo hosted checkout (Checkout Sessions API). Copied as-is into every function folder that takes PayMongo payments
// (admin-api, hitpay-webhook, maya-webhook, member, order-status, place-order, paymongo-webhook, xendit-webhook); keep them all the same.
// Rules: the secret key stays on the server; a payment counts only after PayMongo itself, asked with the secret key, shows a
// "paid" payment on the session that belongs to that reference. Nothing here ever sends money back out (no refunds).
export const PM_API = "https://api.paymongo.com/v1";
export type PmKeys = { paymongo_secret_key: string | null; paymongo_webhook_secret?: string | null; paymongo_methods?: string[] | null };

// Methods PayMongo's checkout accepts. QR Ph is on for every new account; the others need PayMongo to activate them first.
export const PM_METHODS = ["qrph", "gcash", "paymaya", "card", "grab_pay", "shopee_pay", "dob", "billease"];
export const pmLive = (k: string | null | undefined) => !!k && k.startsWith("sk_live_");
export const pmTest = (k: string | null | undefined) => !pmLive(k);
export const pmKeyOk = (k: string) => /^sk_(test|live)_[A-Za-z0-9]{16,100}$/.test(k);
export function pmMethods(ps: PmKeys) {
  const m = (ps.paymongo_methods || []).filter((x) => PM_METHODS.includes(x));
  return m.length ? m : ["qrph"];
}
const auth = (k: string) => "Basic " + btoa(k + ":");
const cents = (peso: number) => Math.round(Number(peso) * 100);

export function pmPaidWith(t: string) {
  const f = String(t || "").toLowerCase();
  if (/gcash/.test(f)) return "gcash";
  if (/qr/.test(f)) return "qrph";
  if (/maya|paymaya/.test(f)) return "maya";
  if (/card|visa|master|jcb|amex/.test(f)) return "card";
  return f.slice(0, 20) || "other";
}

// Open a PayMongo checkout for one amount. One line only, so PayMongo always charges exactly `amount` pesos.
export async function pmCreate(ps: PmKeys, x: { ref: string; amount: number; title: string; description?: string; success: string; cancel: string;
    name?: string; phone?: string; email?: string; kind: string }) {
  if (!ps.paymongo_secret_key) throw new Error("Online payment isn’t set up yet.");
  const amount = cents(x.amount);
  if (!(amount >= 2000)) throw new Error("Online payment needs at least ₱20."); // PayMongo's smallest checkout amount
  const billing: Record<string, string> = {};
  if (x.name) billing.name = String(x.name).slice(0, 60);
  if (x.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email)) billing.email = String(x.email).slice(0, 120);
  if (x.phone) billing.phone = String(x.phone).slice(0, 20);
  const body = { data: { attributes: {
    line_items: [{ name: x.title.slice(0, 100), amount, currency: "PHP", quantity: 1, ...(x.description ? { description: x.description.slice(0, 250) } : {}) }],
    payment_method_types: pmMethods(ps),
    success_url: x.success, cancel_url: x.cancel,
    reference_number: x.ref, description: x.title.slice(0, 100),
    show_line_items: true, show_description: false, send_email_receipt: !!billing.email,
    ...(Object.keys(billing).length ? { billing } : {}),
    metadata: { kind: x.kind, ref: x.ref },
  } } };
  const r = await fetch(PM_API + "/checkout_sessions", { method: "POST", headers: { Authorization: auth(ps.paymongo_secret_key), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({})) as any;
  const id = out?.data?.id, url = out?.data?.attributes?.checkout_url;
  if (!r.ok || !id || !url) {
    console.error("paymongo checkout failed", r.status, JSON.stringify(out?.errors || out).slice(0, 500));
    throw new Error("We couldn’t open the payment page. Please try again or choose another way to pay.");
  }
  return { id: String(id), url: String(url), livemode: !!out.data.attributes.livemode };
}

export async function pmGet(ps: PmKeys, id: string) {
  if (!ps.paymongo_secret_key || !/^cs_[A-Za-z0-9]+$/.test(id)) return null;
  const r = await fetch(PM_API + "/checkout_sessions/" + encodeURIComponent(id), { headers: { Authorization: auth(ps.paymongo_secret_key), Accept: "application/json" } });
  if (!r.ok) return null;
  const out = await r.json().catch(() => null) as any;
  return out?.data?.id ? out.data : null;
}

// Close an unpaid session so it can't be paid later (before opening a new one for the same order). Moves no money.
export async function pmExpire(ps: PmKeys, id: string) {
  if (!ps.paymongo_secret_key || !/^cs_[A-Za-z0-9]+$/.test(id)) return false;
  const r = await fetch(PM_API + "/checkout_sessions/" + encodeURIComponent(id) + "/expire", { method: "POST", headers: { Authorization: auth(ps.paymongo_secret_key), Accept: "application/json" } });
  return r.ok;
}

// What a session shows. paid only when the session is this reference's and its paid payments are found; amount in pesos.
export function pmResult(s: any, ref: string, id: string): { status: "paid" | "expired" | "pending" | "unknown"; amount?: number; payment_id?: string; paid_with?: string; livemode?: boolean } {
  const a = s?.attributes;
  if (!a || String(s.id) !== id || String(a.reference_number || "") !== ref) return { status: "unknown" };
  const pays: any[] = Array.isArray(a.payments) ? a.payments : [];
  const good = pays.filter((p) => String(p?.attributes?.status || "").toLowerCase() === "paid");
  if (good.length) {
    const last = good[good.length - 1];
    const amount = Math.round(good.reduce((t, p) => t + (Number(p.attributes.amount) || 0), 0)) / 100;
    return { status: "paid", amount, payment_id: last.id ? String(last.id).slice(0, 80) : undefined,
      paid_with: pmPaidWith(last.attributes?.source?.type || a.payment_method_used || ""), livemode: !!a.livemode };
  }
  if (String(a.status || "").toLowerCase() === "expired") return { status: "expired" };
  return { status: "pending" };
}

// Paymongo-Signature: t=<unix time>,te=<test sig>,li=<live sig>; sig = hex HMAC-SHA256 of "<t>.<raw body>" keyed with the webhook's secret.
export async function pmSignatureOk(raw: string, header: string | null, secret: string | null | undefined, live: boolean) {
  if (!header || !secret) return false;
  const parts: Record<string, string> = {};
  for (const kv of header.split(",")) { const i = kv.indexOf("="); if (i > 0) parts[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
  const sig = (live ? parts.li : parts.te) || "";
  if (!parts.t || !/^[0-9a-f]{64}$/i.test(sig)) return false;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(parts.t + "." + raw)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const a = sig.toLowerCase();
  let d = 0; for (let i = 0; i < hex.length; i++) d |= a.charCodeAt(i) ^ hex.charCodeAt(i);
  return d === 0;
}

// One webhook for checkout payments, in the mode of the saved key. Returns its signing secret (shown by PayMongo only once).
export async function pmRegisterWebhook(ps: PmKeys, url: string) {
  if (!ps.paymongo_secret_key) return { error: "Save your PayMongo secret key first." };
  const h = { Authorization: auth(ps.paymongo_secret_key), "Content-Type": "application/json", Accept: "application/json" };
  const list = await fetch(PM_API + "/webhooks", { headers: h });
  if (list.status === 401) return { error: "PayMongo didn’t accept the secret key. Copy it again from PayMongo → Developers → API Keys." };
  const have = list.ok ? ((await list.json().catch(() => ({})) as any)?.data || []) : [];
  const same = (Array.isArray(have) ? have : []).find((w: any) => w?.attributes?.url === url);
  if (same) return { error: "PayMongo already has a webhook for this address, and only shows its secret once. In PayMongo → Developers → Webhooks, copy that webhook’s secret and paste it here, or delete it there and tap SET UP WEBHOOK again.", exists: true, id: String(same.id) };
  const r = await fetch(PM_API + "/webhooks", { method: "POST", headers: h, body: JSON.stringify({ data: { attributes: { url, events: ["checkout_session.payment.paid"] } } }) });
  const out = await r.json().catch(() => ({})) as any;
  const secret = out?.data?.attributes?.secret_key;
  if (!r.ok || !secret) {
    console.error("paymongo webhook failed", r.status, JSON.stringify(out?.errors || out).slice(0, 400));
    return { error: "PayMongo didn’t create the webhook (" + r.status + "). Try again, or add it by hand in PayMongo → Developers → Webhooks." };
  }
  return { id: String(out.data.id), secret: String(secret), livemode: !!out.data.attributes.livemode };
}

// Read-only key check: lists webhooks (secret key) and the payment methods PayMongo has switched on for the account.
export async function pmCheckKey(ps: PmKeys) {
  if (!ps.paymongo_secret_key) return { ok: false, status: 0, methods: [] as string[] };
  const h = { Authorization: auth(ps.paymongo_secret_key), Accept: "application/json" };
  const r = await fetch(PM_API + "/webhooks", { headers: h });
  let methods: string[] = [];
  if (r.ok) {
    const m = await fetch(PM_API + "/merchants/capabilities/payment_methods", { headers: h }).catch(() => null);
    if (m && m.ok) { const j = await m.json().catch(() => null) as any; if (Array.isArray(j)) methods = j.map(String); else if (Array.isArray(j?.data)) methods = j.data.map((x: any) => String(x?.id || x)); }
  }
  return { ok: r.ok, status: r.status, methods: methods.filter((x) => PM_METHODS.includes(x)) };
}
