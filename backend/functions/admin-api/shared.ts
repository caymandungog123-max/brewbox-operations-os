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
  return data as { env: string; public_key: string | null; secret_key: string | null; webhook_registered_at: string | null };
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
  const upd: Record<string, unknown> = { payment_status, maya_payment_id: p.id || o.maya_payment_id };
  const fs = p.fundSource?.type || p.paymentScheme || p.fundSource?.details?.scheme;
  if (fs) upd.maya_fund_source = String(fs);
  if (payment_status === "paid" && !o.paid_at) upd.paid_at = new Date().toISOString();
  const { data: o2 } = await db.from("orders").update(upd).eq("id", o.id).select().single();
  return o2 || o;
}
