import { createClient } from "jsr:@supabase/supabase-js@2";

// Promo campaigns: send a live promo to Brew Box Club members who agreed to promos (marketing_opt_in),
// by SMS (Semaphore) and/or email (Resend). Owner or staff with the Customers permission only.
const SITE = "https://thebrewbox.onrender.com";
const ALLOWED = [SITE, "https://backoffice-tbb.onrender.com", "http://localhost:8765"];
const cors = (req: Request) => { const o = req.headers.get("origin") || ""; return { "Access-Control-Allow-Origin": ALLOWED.includes(o) ? o : SITE, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" }; };
const json = (req: Request, d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...cors(req), "Content-Type": "application/json" } });
const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const MEDIA = Deno.env.get("SUPABASE_URL") + "/storage/v1/object/public/site-media/";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    let db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: me } = await db.from("admins").select("role, perms, active").eq("user_id", u.user.id).maybeSingle();
    if (!me || me.active === false || !(me.role === "owner" || (Array.isArray(me.perms) && me.perms.includes("customers")))) return json(req, { error: "You don’t have access to marketing." }, 403);
    db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false }, global: { headers: { "x-tbb-actor": u.user.id, "x-tbb-via": "Back office" } } }); // activity log credit

    const b = await req.json().catch(() => ({}));
    const { data: promo } = await db.from("promos").select("*").eq("id", String(b.promo_id || "")).maybeSingle();
    if (!promo) return json(req, { error: "Promo not found." }, 404);
    const now = Date.now();
    if (!promo.active || new Date(promo.starts_at).getTime() > now || (promo.ends_at && new Date(promo.ends_at).getTime() <= now)) return json(req, { error: "Only a LIVE promo can be sent. Switch it on (and check its dates) first." }, 409);
    const channels: string[] = (Array.isArray(b.channels) ? b.channels : []).filter((c: string) => c === "sms" || c === "email");
    if (!channels.length) return json(req, { error: "Choose SMS, email or both." }, 422);

    // audience: opted-in members (and the promo's tiers, if it is for certain tiers only)
    let q = db.from("customers").select("id, name, phone, email, tier").eq("marketing_opt_in", true).limit(5000);
    if (promo.tiers && promo.tiers.length) q = q.in("tier", promo.tiers);
    const { data: people } = await q;
    const list = people || [];
    const sms = channels.includes("sms") ? [...new Set(list.map((p) => p.phone).filter((p) => /^09\d{9}$/.test(p || "")))] : [];
    const mails = channels.includes("email") ? list.filter((p) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email || "")) : [];
    const link = promo.product_id ? `${SITE}/menu.html#p=${encodeURIComponent(promo.product_id)}` : `${SITE}/${promo.link || "rewards.html"}`;
    const smsText = String(b.sms_text || `The Brew Box: ${promo.title}${promo.body ? " - " + promo.body : ""} Order: ${SITE}/menu.html`).replace(/[\u0000-\u001f]/g, " ").slice(0, 300);

    const { data: ps } = await db.from("payment_settings").select("semaphore_api_key, semaphore_sender, resend_api_key").eq("id", 1).single();
    if (b.action === "preview") {
      return json(req, { members: list.length, sms: sms.length, email: mails.length, sms_text: smsText, sms_ready: !!ps?.semaphore_api_key, email_ready: !!ps?.resend_api_key,
        sms_parts: Math.ceil(smsText.length / 160) });
    }
    if (b.action !== "send") return json(req, { error: "Unknown action" }, 400);
    if (channels.includes("sms") && !ps?.semaphore_api_key) return json(req, { error: "Add your Semaphore key first (Payments → Verified accounts & SMS)." }, 409);
    if (channels.includes("email") && !ps?.resend_api_key) return json(req, { error: "Add your Resend key first (Payments → Team email alerts)." }, 409);
    if (!sms.length && !mails.length) return json(req, { error: "No opted-in members to send to yet." }, 409);
    // one send per promo per channel every 12 hours, so a double tap never spams customers
    const { count } = await db.from("campaigns").select("id", { count: "exact", head: true }).eq("promo_id", promo.id).overlaps("channels", channels).gte("created_at", new Date(now - 12 * 3600e3).toISOString());
    if ((count || 0) > 0) return json(req, { error: "This promo was already sent on that channel in the last 12 hours." }, 429);

    const { data: camp } = await db.from("campaigns").insert({ promo_id: promo.id, title: promo.title, channels, tiers: promo.tiers || [], sms_text: channels.includes("sms") ? smsText : null, recipients: list.length, created_by: u.user.id }).select("id").single();
    let smsSent = 0, emailSent = 0, failed = 0; const errs: string[] = [];
    for (let i = 0; i < sms.length; i += 500) { // Semaphore bulk: up to 1,000 numbers per call
      const part = sms.slice(i, i + 500), f = new FormData();
      f.set("apikey", ps!.semaphore_api_key); f.set("number", part.join(",")); f.set("message", smsText);
      if (ps!.semaphore_sender) f.set("sendername", ps!.semaphore_sender);
      const r = await fetch("https://api.semaphore.co/api/v4/messages", { method: "POST", body: f });
      const out = await r.json().catch(() => null);
      if (r.ok && Array.isArray(out)) smsSent += out.length; else { failed += part.length; errs.push("SMS " + r.status + " " + JSON.stringify(out).slice(0, 120)); }
    }
    const img = promo.image_path ? `<img src="${MEDIA}${esc(promo.image_path)}" alt="" style="width:100%;max-width:560px;border-radius:14px;display:block;margin:0 0 16px">` : "";
    for (let i = 0; i < mails.length; i += 100) { // Resend batch: up to 100 emails per call
      const batch = mails.slice(i, i + 100).map((p) => ({
        from: "The Brew Box <onboarding@resend.dev>", to: [p.email], subject: promo.title,
        html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#2E2418">${img}<p style="font-size:12px;letter-spacing:2px;color:#A8874E;font-weight:bold">${esc(promo.kicker || "THE BREW BOX")}</p><h1 style="font-family:Georgia,serif;color:#182D09;margin:4px 0 10px">${esc(promo.title)}</h1>${promo.body ? `<p style="font-size:16px;line-height:1.5">${esc(promo.body)}</p>` : ""}<p><a href="${link}" style="display:inline-block;background:#182D09;color:#F5EEDF;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">${esc(promo.cta_label || "Order now")}</a></p><p style="font-size:12px;color:#6B5A45;margin-top:24px">Hi ${esc(String(p.name || "").split(" ")[0])}, you’re getting this because you agreed to Brew Box promos. To stop, turn off promos in your account: ${SITE}/account.html</p></div>`,
      }));
      const r = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: "Bearer " + ps!.resend_api_key, "Content-Type": "application/json" }, body: JSON.stringify(batch) });
      if (r.ok) emailSent += batch.length; else { failed += batch.length; errs.push("Email " + r.status + " " + (await r.text()).slice(0, 120)); }
    }
    const status = smsSent + emailSent > 0 ? "done" : "failed";
    await db.from("campaigns").update({ sms_sent: smsSent, email_sent: emailSent, failed, status, error: errs.join(" | ").slice(0, 500) || null }).eq("id", camp!.id);
    return json(req, { ok: status === "done", sms_sent: smsSent, email_sent: emailSent, failed, error: errs[0] || null });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Server error: " + (e as Error).message }, 500);
  }
});
