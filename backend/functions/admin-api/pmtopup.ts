// TBB Wallet top-ups through PayMongo (copied as-is into member/, paymongo-webhook/ and admin-api/; keep all three the same).
// A top-up is added only after PayMongo itself, asked with the secret key, shows a paid payment on this top-up's own checkout session.
// The database then adds it only for exactly the amount asked; any other amount is held for the Owner.
// Nothing here ever sends money back out (no refunds, no cash-out).
import { pmCreate, pmGet, pmResult, type PmKeys } from "./paymongo.ts";
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: { message: string } | null }> };

async function wallet(db: Rpc, p: Record<string, unknown>) {
  const { data, error } = await db.rpc("wallet_api", { p });
  if (error) throw new Error(error.message);
  return data as Record<string, any>;
}

// Open PayMongo's checkout page for a pending top-up made by wallet_api('topup_new').
export async function openPaymongoTopup(db: Rpc, ps: PmKeys, site: string, t: { id: string; ref: string; amount: number; name?: string }) {
  const back = `${site}/rewards.html?topup=${encodeURIComponent(t.ref)}`;
  const s = await pmCreate(ps, { ref: t.ref, amount: t.amount, title: "TBB Wallet top-up", success: back, cancel: back, name: t.name, kind: "wallet_topup" });
  await wallet(db, { action: "topup_link", id: t.id, gateway: "paymongo", checkout_id: s.id });
  return { url: s.url };
}

// Read-only: what PayMongo's own record says about this top-up's session.
export async function paymongoTopupLookup(ps: PmKeys, tp: { ref: string; paymongo_session_id: string | null }) {
  if (!tp.paymongo_session_id) return { status: "unknown" as const };
  return pmResult(await pmGet(ps, tp.paymongo_session_id), tp.ref, tp.paymongo_session_id);
}

// Ask PayMongo, then let the database decide: exact amount is added, a different amount is held for the Owner.
export async function settlePaymongoTopup(db: Rpc, ps: PmKeys, tp: { ref: string; paymongo_session_id: string | null }) {
  const m = await paymongoTopupLookup(ps, tp);
  if (m.status === "paid") return wallet(db, { action: "topup_paid", ref: tp.ref, amount: m.amount, paid_with: m.paid_with, payment_id: m.payment_id });
  if (m.status === "expired") return wallet(db, { action: "topup_failed", ref: tp.ref, status: "expired" });
  return { status: m.status };
}
