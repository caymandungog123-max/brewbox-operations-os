// Shared by rider-apply, rider-login and rider-admin: SMS codes through Semaphore, hashed and rate-limited.
import { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
export const normPhone = (p: string) => { const d = String(p || "").replace(/\D/g, ""); return d.startsWith("63") && d.length === 12 ? "0" + d.slice(2) : d.length === 10 && d.startsWith("9") ? "0" + d : d; };
export const normPlate = (p: unknown) => String(p ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
async function sha(s: string) { const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join(""); }
const pepper = () => Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!.slice(-24);

// Texts a 6-digit code. Max 3 codes per number per 15 min and 8 per IP per hour.
export async function sendCode(db: SupabaseClient, phone: string, purpose: "apply" | "login", ip: string) {
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString(), hour = new Date(Date.now() - 3600 * 1000).toISOString();
  const { count: n1 } = await db.from("rider_otps").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", since);
  const { count: n2 } = await db.from("rider_otps").select("id", { count: "exact", head: true }).eq("ip", ip).gte("created_at", hour);
  if ((n1 || 0) >= 3 || (n2 || 0) >= 8) return { error: "Too many codes. Please wait 15 minutes and try again.", status: 429 };
  const { data: ps } = await db.from("payment_settings").select("semaphore_api_key, semaphore_sender").eq("id", 1).single();
  if (!ps?.semaphore_api_key) return { error: "Text codes aren’t switched on yet. Please call the store.", status: 409 };
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  await db.from("rider_otps").update({ consumed_at: new Date().toISOString() }).eq("phone", phone).eq("purpose", purpose).is("consumed_at", null);
  const { error } = await db.from("rider_otps").insert({ phone, purpose, ip, code_hash: await sha(code + pepper() + phone), expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString() });
  if (error) throw error;
  const msg = `The Brew Box rider ${purpose === "apply" ? "application" : "sign-in"} code: {otp}. Expires in 10 minutes. Never share it.`;
  const send = async (withSender: boolean) => {
    const f = new FormData();
    f.set("apikey", ps.semaphore_api_key); f.set("number", phone); f.set("message", msg); f.set("code", code);
    if (withSender && ps.semaphore_sender) f.set("sendername", ps.semaphore_sender);
    const r = await fetch("https://api.semaphore.co/api/v4/otp", { method: "POST", body: f });
    const out = await r.json().catch(() => null); const s = Array.isArray(out) ? out[0] : out;
    return r.ok && s && String(s.code ?? "") === code;
  };
  if (!(await send(true)) && !(ps.semaphore_sender && (await send(false)))) return { error: "We couldn’t text that number. Check it and try again.", status: 502 };
  return { ok: true };
}

// Checks a code (5 tries). Returns true once, then the code is used up.
export async function checkCode(db: SupabaseClient, phone: string, purpose: "apply" | "login", code: string) {
  const { data: o } = await db.from("rider_otps").select("*").eq("phone", phone).eq("purpose", purpose).is("consumed_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!o || new Date(o.expires_at) < new Date() || o.attempts >= 5) return false;
  if (o.code_hash !== (await sha(String(code).replace(/\D/g, "") + pepper() + phone))) { await db.from("rider_otps").update({ attempts: o.attempts + 1 }).eq("id", o.id); return false; }
  await db.from("rider_otps").update({ consumed_at: new Date().toISOString() }).eq("id", o.id);
  return true;
}

// Short-lived signed proof that this browser verified this mobile (HMAC, 45 minutes).
export async function signTicket(phone: string) {
  const exp = Date.now() + 45 * 60 * 1000, body = `${phone}.${exp}`;
  return `${body}.${(await sha(body + pepper() + "ticket")).slice(0, 32)}`;
}
export async function readTicket(t: unknown) {
  const [phone, exp, sig] = String(t || "").split(".");
  if (!phone || !exp || !sig || Number(exp) < Date.now()) return null;
  return (await sha(`${phone}.${exp}` + pepper() + "ticket")).slice(0, 32) === sig ? phone : null;
}

// Is this person blocked? Checks mobile, plate, and name + birthdate.
export async function isBlocked(db: SupabaseClient, f: { phone?: string; plate?: string; name?: string; birthdate?: string }) {
  const ors = [f.phone ? `phone.eq.${f.phone}` : "", f.plate ? `plate_no.eq.${f.plate}` : ""].filter(Boolean);
  if (ors.length) { const { data } = await db.from("rider_blocklist").select("id").or(ors.join(",")).limit(1); if (data?.length) return true; }
  if (f.name && f.birthdate) { const { data } = await db.from("rider_blocklist").select("id").ilike("full_name", f.name).eq("birthdate", f.birthdate).limit(1); if (data?.length) return true; }
  return false;
}
export const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 45) || "unknown";
