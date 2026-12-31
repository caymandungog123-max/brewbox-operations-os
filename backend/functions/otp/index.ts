import { admin, json, cors, siteFor } from "./shared.ts";

// One-time codes (text or email) for sign-in / verifying a mobile or email, and finishing the account (name + email) before ordering.
// SMS goes through Cast (api.cast.ph) when the CAST_API_KEY function secret is set, otherwise Semaphore.
// Codes, expiry (10 min), tries (5) and daily limits live in public.member_otp; checking a code stays in the member function.
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const normPhone = (p: string) => { const d = p.replace(/[\s-]/g, ""); return d.startsWith("+63") ? "0" + d.slice(3) : d; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MSG: Record<string, [string, number]> = {
  not_found: ["Membership not found.", 404], too_many: ["Too many requests. Please try again later or call us.", 429],
  mismatch: ["Please try again.", 400], no_email: ["Add your email to your account first.", 409],
  bad_email: ["That email doesn’t look right.", 422],
  email_shared: ["Two accounts use this email. Please sign in with your mobile number, or ask our counter.", 409],
};
const escHtml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c] as string));
// Sender for code emails. Resend only delivers to any inbox from a domain verified in Resend (payment_settings.resend_from);
// the fallback onboarding@resend.dev reaches only the Resend account owner's own inbox (fine for testing).
const fromFor = (ps: any) => { const f = String(ps?.resend_from || "").trim(); return /^[^<>]{0,60}<[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>$|^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(f) ? f : "The Brew Box <onboarding@resend.dev>"; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  try {
    const db: any = admin();
    const b = await req.json().catch(() => ({})) as Record<string, any>;
    const a = String(b.action || "");
    const token = UUID.test(String(b.token || "")) ? String(b.token) : undefined;

    if (a === "profile") {
      if (!token) return json(req, { error: "Please sign in again." }, 401);
      const name = clean(b.name, 60), email = clean(b.email, 120).toLowerCase();
      if (name.length < 2) return json(req, { error: "Please type your full name." }, 422);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(req, { error: "That email doesn’t look right." }, 422);
      const { data: cur } = await db.from("customers").select("id, email").eq("member_token", token).maybeSingle();
      if (!cur) return json(req, { error: "Please sign in again." }, 401);
      const upd: Record<string, unknown> = { name, email };
      if ((cur.email || "").toLowerCase() !== email) upd.email_verified_at = null; // a new email is not verified yet
      const { error } = await db.from("customers").update(upd).eq("id", cur.id);
      if (error) return json(req, { error: /duplicate|unique/i.test(error.message) ? "That email is already on another Brew Box account." : "We couldn’t save that just now. Please try again." }, 409);
      return json(req, { ok: true });
    }

    if (a !== "otp_send") return json(req, { error: "Unknown action" }, 400);
    const channel = b.channel === "email" ? "email" : "sms", purpose = b.purpose === "signin" ? "signin" : "verify";
    const phone = normPhone(clean(b.phone, 20)), email = clean(b.email, 120).toLowerCase();
    // sign in: by mobile (text code) or, with email codes, by email
    if (purpose === "signin" && channel === "sms" && !/^09\d{9}$/.test(phone)) return json(req, { error: "Enter your mobile number, e.g. 0917 123 4567." }, 422);
    if (purpose === "signin" && channel === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(req, { error: "Type your email, e.g. juan@gmail.com." }, 422);
    const { data: ps } = await db.from("payment_settings").select("semaphore_api_key, semaphore_sender, resend_api_key, resend_from").eq("id", 1).single();
    const castKey = Deno.env.get("CAST_API_KEY") || "";
    if (channel === "sms" && !castKey && !ps?.semaphore_api_key) return json(req, { error: "Text codes aren’t switched on yet. Please ask our counter for a sign-in code.", code: "no_sms" }, 409);
    if (channel === "email" && !ps?.resend_api_key) return json(req, { error: "Email codes aren’t switched on yet.", code: "no_email_provider" }, 409);
    const { data: issued, error: ie } = await db.rpc("member_otp", { p: { action: "issue", purpose, channel, token, phone, email } });
    if (ie) throw new Error(ie.message);
    if (issued.error) { const [m, s] = MSG[issued.error] || ["Something went wrong. Please try again.", 400]; return json(req, { error: m, code: issued.error }, s); }
    // The last line lets Android Chrome fill the code by itself (WebOTP); iPhone offers it from the "one-time-code" box.
    const host = new URL(siteFor(req)).host;
    const msg = `The Brew Box code: ${issued.code}. Expires in 10 min. Never share it.\n\n@${host} #${issued.code}`;
    try {
      if (channel === "sms" && castKey) {
        const sender = Deno.env.get("CAST_SENDER_ID") || "";
        const res = await fetch("https://api.cast.ph/api/v1/otp/send", { method: "POST",
          headers: { "X-API-Key": castKey, "Content-Type": "application/json", "X-Idempotency-Key": String(issued.id) },
          body: JSON.stringify({ to: issued.target, message: msg, ...(sender ? { sender_id: sender } : {}) }) });
        const out = await res.json().catch(() => null);
        if (!res.ok || !out || out.success !== true) throw new Error("cast " + res.status + " " + JSON.stringify(out).slice(0, 200));
      } else if (channel === "sms") {
        const f = new FormData();
        f.set("apikey", ps.semaphore_api_key); f.set("number", issued.target); f.set("message", msg.replace(issued.code, "{otp}")); f.set("code", issued.code);
        if (ps.semaphore_sender) f.set("sendername", ps.semaphore_sender);
        let res = await fetch("https://api.semaphore.co/api/v4/otp", { method: "POST", body: f });
        let out = await res.json().catch(() => null);
        // Sender name not approved yet (Semaphore says "senderName ... not valid", nothing is sent or charged):
        // send once more from Semaphore's default sender so the customer still gets the code.
        if (ps.semaphore_sender && !res.ok && /sendername/i.test(JSON.stringify(out || ""))) {
          console.error("sms sender name refused, sending from Semaphore's default sender", res.status);
          f.delete("sendername");
          res = await fetch("https://api.semaphore.co/api/v4/otp", { method: "POST", body: f });
          out = await res.json().catch(() => null);
        }
        const sent = Array.isArray(out) ? out[0] : out;
        if (!res.ok || !sent || String(sent.code ?? issued.code) !== issued.code) throw new Error("sms " + res.status + " " + JSON.stringify(out).slice(0, 160));
      } else {
        const hi = escHtml(String(issued.name || "").trim() || "there"), c = String(issued.code);
        const res = await fetch("https://api.resend.com/emails", { method: "POST",
          headers: { Authorization: "Bearer " + ps.resend_api_key, "Content-Type": "application/json", "Idempotency-Key": "otp-" + String(issued.id) },
          body: JSON.stringify({ from: fromFor(ps), to: [issued.target], subject: `Your Brew Box code: ${c}`,
            text: `Hi ${String(issued.name || "there")},\n\nYour Brew Box security code is ${c}\n\nIt expires in 10 minutes. Never share it. Our team will never ask for it.\nIf you didn’t ask for this code, you can ignore this email.`,
            html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#2E2418;max-width:480px"><p>Hi ${hi},</p><p>Your Brew Box security code is</p><p style="font-size:34px;font-weight:bold;letter-spacing:8px;color:#182D09;margin:8px 0">${c}</p><p>It expires in 10 minutes. Never share it. Our team will never ask for it.</p><p style="font-size:13px;color:#6B5A45">If you didn’t ask for this code, you can ignore this email.</p></div>` }) });
        if (!res.ok) throw new Error("email " + res.status + " " + (await res.text()).slice(0, 160));
      }
    } catch (e) {
      console.error(e);
      return json(req, { error: channel === "sms" ? "We couldn’t send the text right now. Please try again in a minute." : "We couldn’t send the email right now. Please try again in a minute." }, 502);
    }
    const t = String(issued.target);
    const masked = channel === "sms" ? t.slice(0, 4) + "•••" + t.slice(-4) : t.replace(/^(.).*?(@.*)$/, "$1•••$2");
    return json(req, { id: issued.id, sent_to: masked, channel });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
