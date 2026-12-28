// Catering payments through HitPay (copied as-is into member/ and hitpay-webhook/; keep both the same).
// A payment counts only after HitPay itself says the request is completed, for this payment's reference,
// for at least the amount we asked for. The database (public.catering_pay_result) checks the request id again.
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: { message: string } | null }> };
export type HitpaySettings = { hitpay_env: string; hitpay_api_key: string | null };

const base = (env: string) => env === "production" ? "https://api.hit-pay.com/v1" : "https://api.sandbox.hit-pay.com/v1";
const headers = (key: string, form = false): Record<string, string> => ({ "X-BUSINESS-API-KEY": key, "X-Requested-With": "XMLHttpRequest", Accept: "application/json", ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) });
export const isCateringRef = (ref: string) => /^CP-\d{6}-[A-Z0-9]{5}$/.test(ref);

function paidWith(t: string) {
  const f = String(t || "").toLowerCase();
  if (/gcash/.test(f)) return "gcash";
  if (/qr_?ph|qrph|instapay|netbank/.test(f)) return "qrph";
  if (/maya|paymaya/.test(f)) return "maya";
  if (/card|visa|master|jcb|amex|apple|google/.test(f)) return "card";
  return "other";
}

async function catApi(db: Rpc, fn: string, p: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, { p });
  if (error) throw new Error(error.message);
  return data as Record<string, any>;
}

// Open the HitPay page for a pending catering payment made by catering_api('pay_start').
export async function openCateringPay(db: Rpc, ps: HitpaySettings, site: string, start: { ref: string; amount: number; name: string; event_ref: string; token: string }) {
  if (!ps.hitpay_api_key) throw new Error("Online payment isn’t set up yet.");
  const f = new URLSearchParams();
  f.set("amount", Number(start.amount).toFixed(2));
  f.set("currency", "PHP");
  f.set("reference_number", start.ref);
  f.set("purpose", `The Brew Box catering ${start.event_ref}`.slice(0, 120));
  f.set("name", String(start.name || "").slice(0, 60));
  f.set("redirect_url", `${site}/event.html?ref=${encodeURIComponent(start.event_ref)}&t=${encodeURIComponent(start.token)}&p=${encodeURIComponent(start.ref)}`);
  f.set("allow_repeated_payments", "false");
  const r = await fetch(base(ps.hitpay_env) + "/payment-requests", { method: "POST", headers: headers(ps.hitpay_api_key, true), body: f.toString() });
  const out = await r.json().catch(() => ({})) as Record<string, any>;
  if (!r.ok || !out.url || !out.id) {
    console.error("hitpay catering request failed", r.status, JSON.stringify(out).slice(0, 500));
    throw new Error("We couldn’t open the payment page. Please try again, or pay by bank transfer.");
  }
  await catApi(db, "catering_api", { action: "pay_request", ref: start.event_ref, token: start.token, pay_ref: start.ref, request_id: String(out.id) });
  return { url: String(out.url), request_id: String(out.id) };
}

// Ask HitPay what happened to a catering payment, then record it. Returns the payment's status.
export async function settleCateringPay(db: Rpc, ps: HitpaySettings, ref: string, requestId: string) {
  if (!ps.hitpay_api_key || !requestId || !isCateringRef(ref)) return { status: "unknown" };
  const r = await fetch(base(ps.hitpay_env) + "/payment-requests/" + encodeURIComponent(requestId), { headers: headers(ps.hitpay_api_key) });
  if (!r.ok) return { status: "unknown" };
  const pr = await r.json().catch(() => null) as Record<string, any> | null;
  if (!pr || String(pr.reference_number || "") !== ref || String(pr.id || requestId) !== requestId) return { status: "unknown" };
  const pays: any[] = Array.isArray(pr.payments) ? pr.payments : [];
  const good = pays.filter((p) => String(p.status || "").toLowerCase() === "succeeded");
  const amount = Math.floor(good.reduce((t, p) => t + (Number(p.amount) || 0), 0) + 0.001);
  const st = String(pr.status || "").toLowerCase();
  const last = good[good.length - 1];
  const status = st === "completed" && good.length ? "paid" : st === "expired" ? "expired" : st === "failed" ? "failed" : "pending";
  const res = await catApi(db, "catering_pay_result", {
    ref, request_id: requestId, status, amount: status === "paid" ? amount : null,
    payment_id: last?.id ? String(last.id) : null, paid_with: status === "paid" ? paidWith(last?.payment_type) : null,
  });
  return { status: String(res.status || status) };
}
