// Shared by rider-apply, rider-login and rider-admin: SMS codes through Semaphore and email verify links, hashed and rate-limited.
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

// Short-lived signed proof that this browser verified a mobile (SMS) or an email (link). HMAC, 45 minutes.
export type Who = { phone: string; email: string | null; via: "sms" | "email" };
const b64u = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
export async function signTicket(who: Who) {
  const body = b64u(JSON.stringify({ p: who.phone, e: who.email, v: who.via, x: Date.now() + 45 * 60 * 1000 }));
  return `${body}.${(await sha(body + pepper() + "ticket2")).slice(0, 32)}`;
}
export async function readTicket(t: unknown): Promise<Who | null> {
  const [body, sig] = String(t || "").split(".");
  if (!body || !sig || (await sha(body + pepper() + "ticket2")).slice(0, 32) !== sig) return null;
  try {
    const o = JSON.parse(unb64u(body));
    if (!o || Number(o.x) < Date.now() || !/^09\d{9}$/.test(String(o.p)) || (o.v !== "sms" && o.v !== "email")) return null;
    return { phone: o.p, email: o.e || null, via: o.v };
  } catch { return null; }
}

// ---- Email verification by link ("Verify my email" button) ----
export const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

// Sends one email. Uses Resend when a verified sender is saved (payment_settings.email_from),
// otherwise Gmail/SMTP from the function secrets SMTP_USER + SMTP_PASS (an app password, never in code).
export async function sendMail(db: SupabaseClient, to: string, subject: string, html: string, text: string) {
  const { data: ps } = await db.from("payment_settings").select("resend_api_key, email_from").eq("id", 1).single();
  if (ps?.resend_api_key && ps?.email_from) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: "Bearer " + ps.resend_api_key, "Content-Type": "application/json" },
      body: JSON.stringify({ from: ps.email_from, to: [to], subject, html, text }),
    });
    if (r.ok) return { ok: true };
    console.error("resend", r.status, (await r.text()).slice(0, 200));
  }
  const user = Deno.env.get("SMTP_USER"), pass = Deno.env.get("SMTP_PASS");
  if (user && pass) {
    try {
      const nm = (await import("npm:nodemailer@6.9.16")).default;
      const t = nm.createTransport({ host: Deno.env.get("SMTP_HOST") || "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
      await t.sendMail({ from: `"The Brew Box" <${user}>`, to, subject, html, text });
      return { ok: true };
    } catch (e) { console.error("smtp", String(e).slice(0, 200)); return { error: "We couldn’t send the email. Check the address or use SMS instead.", status: 502 }; }
  }
  return { error: "Email verification isn’t switched on yet. Please use SMS for now.", status: 409 };
}

// Creates a link, emails it, and returns a secret "wait" id the asking page uses to check if it was tapped.
export async function sendLink(db: SupabaseClient, o: { email: string; phone?: string | null; purpose: "apply" | "login"; ip: string; site: string; page: string }) {
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString(), hour = new Date(Date.now() - 3600 * 1000).toISOString();
  const { count: n1 } = await db.from("rider_email_links").select("id", { count: "exact", head: true }).eq("email", o.email).gte("created_at", since);
  const { count: n2 } = await db.from("rider_email_links").select("id", { count: "exact", head: true }).eq("ip", o.ip).gte("created_at", hour);
  if ((n1 || 0) >= 3 || (n2 || 0) >= 8) return { error: "Too many emails. Please wait 15 minutes and try again.", status: 429 };
  const token = rand(), wait = rand();
  await db.from("rider_email_links").update({ consumed_at: new Date().toISOString() }).eq("email", o.email).eq("purpose", o.purpose).is("consumed_at", null);
  const { error } = await db.from("rider_email_links").insert({ purpose: o.purpose, email: o.email, phone: o.phone || null, ip: o.ip,
    token_hash: await sha(token + pepper()), wait_hash: await sha(wait + pepper()), expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString() });
  if (error) throw error;
  const url = `${o.site}/${o.page}?verify=${token}`;
  const what = o.purpose === "apply" ? "your rider application" : "signing in to the rider app";
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#2A1A10">
<h2 style="margin:0 0 12px">The Brew Box Rider</h2><p>Tap the button to verify your email for ${what}.</p>
<p style="margin:28px 0"><a href="${url}" style="background:#B5562B;color:#fff;padding:14px 28px;border-radius:10px;text-decoration:none;font-weight:bold;display:inline-block">VERIFY MY EMAIL</a></p>
<p style="font-size:13px;color:#6B5A4E">This link works once and expires in 30 minutes. If you didn’t ask for this, ignore this email.</p></div>`;
  const s = await sendMail(db, o.email, "Verify your email – The Brew Box Rider", html, `Verify your email for ${what}: ${url}\nThis link works once and expires in 30 minutes.`);
  return s.ok ? { ok: true, wait } : s;
}
// The emailed link was tapped: mark it verified. Returns the row once.
export async function confirmLink(db: SupabaseClient, token: string, purpose: "apply" | "login") {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  const { data: o } = await db.from("rider_email_links").select("*").eq("token_hash", await sha(token + pepper())).eq("purpose", purpose).maybeSingle();
  if (!o || o.consumed_at || new Date(o.expires_at) < new Date()) return null;
  if (!o.confirmed_at) await db.from("rider_email_links").update({ confirmed_at: new Date().toISOString() }).eq("id", o.id);
  return o;
}
// The asking page checks: has the link been tapped? Returns the row once (then it is used up).
export async function pollLink(db: SupabaseClient, wait: string, purpose: "apply" | "login") {
  if (!/^[0-9a-f]{48}$/.test(wait)) return { state: "bad" };
  const { data: o } = await db.from("rider_email_links").select("*").eq("wait_hash", await sha(wait + pepper())).eq("purpose", purpose).maybeSingle();
  if (!o) return { state: "missing" };
  if (o.consumed_at || new Date(o.expires_at) < new Date()) return { state: "expired" };
  if (!o.confirmed_at) return { state: "waiting" };
  await db.from("rider_email_links").update({ consumed_at: new Date().toISOString() }).eq("id", o.id);
  return { state: "verified", row: o };
}

// Is this person blocked? Checks mobile, plate, and name + birthdate.
export async function isBlocked(db: SupabaseClient, f: { phone?: string; plate?: string; name?: string; birthdate?: string }) {
  const ors = [f.phone ? `phone.eq.${f.phone}` : "", f.plate ? `plate_no.eq.${f.plate}` : ""].filter(Boolean);
  if (ors.length) { const { data } = await db.from("rider_blocklist").select("id").or(ors.join(",")).limit(1); if (data?.length) return true; }
  if (f.name && f.birthdate) { const { data } = await db.from("rider_blocklist").select("id").ilike("full_name", f.name).eq("birthdate", f.birthdate).limit(1); if (data?.length) return true; }
  return false;
}
export const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 45) || "unknown";

// ---- Easy first sign-in ----
// A password that's easy to read out and type on a phone: a short Filipino word + 4 digits, e.g. "mangga4821".
const WORDS = ["kape", "mangga", "saging", "niyog", "palay", "gatas", "tubig", "dagat", "bundok", "bituin", "buwan", "araw", "ulan", "isla", "ilog", "lakad", "sakay", "motor", "gulong", "kalsada"];
export function simplePass() {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return WORDS[r[0] % WORDS.length] + String(r[1] % 10000).padStart(4, "0");
}
// A one-time setup link for a rider (valid 3 days, until they choose a password). Older unused links stop working.
export async function newSetupLink(db: SupabaseClient, riderId: string, by: string | null, site: string) {
  const token = rand();
  await db.from("rider_setup_links").update({ used_at: new Date().toISOString() }).eq("rider_id", riderId).is("used_at", null);
  const { error } = await db.from("rider_setup_links").insert({ rider_id: riderId, token_hash: await sha(token + pepper() + "setup"), created_by: by, expires_at: new Date(Date.now() + 3 * 86400000).toISOString() });
  if (error) throw error;
  return `${site}/rider.html?setup=${token}`;
}
// Returns the link's row while it can still be used.
export async function openSetupLink(db: SupabaseClient, token: string) {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  const { data: o } = await db.from("rider_setup_links").select("*").eq("token_hash", await sha(token + pepper() + "setup")).maybeSingle();
  if (!o || o.used_at || new Date(o.expires_at) < new Date()) return null;
  return o;
}
