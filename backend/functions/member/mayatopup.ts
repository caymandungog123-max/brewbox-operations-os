// TBB Wallet top-ups through Maya Checkout (copied as-is into member/, maya-webhook/ and admin-api/; keep all three the same).
// A top-up is added only after Maya itself, asked with the secret key, shows a successful payment for this top-up's reference.
// The database then adds it only for exactly the amount asked; any other amount is held for the Owner.
// Nothing here ever sends money back out (no refunds, no cash-out).
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: { message: string } | null }> };
export type MayaKeys = { env: string; public_key: string | null; secret_key: string | null };

const base = (env: string) => env === "production" ? "https://pg.maya.ph" : "https://pg-sandbox.paymaya.com";
const auth = (key: string) => "Basic " + btoa(key + ":");
const PAID = ["PAYMENT_SUCCESS", "AUTHORIZED", "CAPTURED", "DONE"];
const ENDED: Record<string, "failed" | "expired"> = { PAYMENT_FAILED: "failed", AUTH_FAILED: "failed", PAYMENT_EXPIRED: "expired", PAYMENT_CANCELLED: "failed", VOIDED: "failed" };
export const isTopupRef = (ref: string) => /^TOP-\d{6}-[0-9A-F]{5}$/.test(ref);

async function wallet(db: Rpc, p: Record<string, unknown>) {
  const { data, error } = await db.rpc("wallet_api", { p });
  if (error) throw new Error(error.message);
  return data as Record<string, any>;
}

// Open Maya's checkout page for a pending top-up made by wallet_api('topup_new').
export async function openMayaTopup(db: Rpc, ps: MayaKeys, site: string, t: { id: string; ref: string; amount: number; name?: string }) {
  if (!ps.public_key) throw new Error("Online payment isn’t set up yet.");
  const back = `${site}/rewards.html?topup=${encodeURIComponent(t.ref)}`;
  const name = String(t.name || "Brew Box member").trim() || "Brew Box member";
  const body = {
    totalAmount: { value: t.amount, currency: "PHP" },
    buyer: { firstName: name.split(" ")[0].slice(0, 40), lastName: name.split(" ").slice(1).join(" ").slice(0, 40) || "-" },
    items: [{ name: "TBB Wallet top-up", quantity: 1, code: "wallet-topup", amount: { value: t.amount }, totalAmount: { value: t.amount } }],
    redirectUrl: { success: back, failure: back, cancel: back },
    requestReferenceNumber: t.ref,
    metadata: { kind: "wallet_topup" },
  };
  const r = await fetch(base(ps.env) + "/checkout/v1/checkouts", {
    method: "POST", headers: { Authorization: auth(ps.public_key), "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body),
  });
  const out = await r.json().catch(() => ({})) as Record<string, any>;
  if (!r.ok || !out.redirectUrl) {
    console.error("maya topup checkout failed", r.status, JSON.stringify(out).slice(0, 400));
    throw new Error("We couldn’t open the payment page. Please try again.");
  }
  await wallet(db, { action: "topup_link", id: t.id, gateway: "maya", checkout_id: String(out.checkoutId || "") || null });
  return { url: String(out.redirectUrl) };
}

// Read-only: what Maya's own record says about this top-up's reference.
export async function mayaLookup(ps: MayaKeys, ref: string): Promise<{ status: "paid" | "failed" | "expired" | "pending" | "unknown"; amount?: number; payment_id?: string; paid_with?: string }> {
  if (!ps.secret_key || !isTopupRef(ref)) return { status: "unknown" };
  const r = await fetch(base(ps.env) + "/payments/v1/payment-rrns/" + encodeURIComponent(ref), { headers: { Authorization: auth(ps.secret_key), Accept: "application/json" } });
  if (!r.ok) return { status: r.status === 404 ? "pending" : "unknown" };
  const list = await r.json().catch(() => []);
  const pays: any[] = (Array.isArray(list) ? list : (list ? [list] : [])).filter((p) => !p.requestReferenceNumber || String(p.requestReferenceNumber) === ref);
  if (!pays.length) return { status: "pending" };
  const good = pays.filter((p) => PAID.includes(String(p.status)));
  if (good.length) {
    const amount = Math.round(good.reduce((s, p) => s + (Number(p.amount ?? p.totalAmount?.value ?? p.totalAmount?.amount) || 0), 0) * 100) / 100;
    const last = good[good.length - 1];
    const fs = String(last.fundSource?.type || last.paymentScheme || "").toLowerCase();
    return { status: "paid", amount, payment_id: last.id ? String(last.id) : undefined, paid_with: /qr/.test(fs) ? "qrph" : /card|visa|master|jcb|amex/.test(fs) ? "card" : "maya" };
  }
  pays.sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  return { status: ENDED[String(pays[0].status)] || "pending" };
}

// Ask Maya, then let the database decide: exact amount is added, a different amount is held for the Owner.
export async function settleMayaTopup(db: Rpc, ps: MayaKeys, ref: string) {
  const m = await mayaLookup(ps, ref);
  if (m.status === "paid") return wallet(db, { action: "topup_paid", ref, amount: m.amount, paid_with: m.paid_with, payment_id: m.payment_id });
  if (m.status === "failed" || m.status === "expired") return wallet(db, { action: "topup_failed", ref, status: m.status });
  return { status: m.status };
}
