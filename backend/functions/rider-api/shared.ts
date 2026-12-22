import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

export const SITE = "https://thebrewbox.onrender.com";
const ALLOWED_ORIGINS = [SITE, "https://backoffice-tbb.onrender.com", "https://tbb-rider.onrender.com", "http://localhost:8765"];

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
  return data as { env: string; public_key: string | null; secret_key: string | null; webhook_registered_at: string | null; xendit_secret_key: string | null; xendit_callback_token: string | null };
}
