import { admin, json, cors } from "./shared.ts";

// Brew Box Club membership: join, view points, change promo consent, delete account.
// Customers never get table access; everything goes through this function with their private member token.
const CONSENT_VERSION = "2026-12-02";
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const normPhone = (p: string) => { const d = p.replace(/[\s-]/g, ""); return d.startsWith("+63") ? "0" + d.slice(3) : d; };
const isToken = (t: unknown) => /^[0-9a-f-]{36}$/i.test(String(t || ""));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  try {
    const b = await req.json().catch(() => ({}));
    const db = admin();

    if (b.action === "join") {
      const name = clean(b.name, 60), phone = normPhone(clean(b.phone, 20)), email = clean(b.email, 120).toLowerCase() || null;
      const birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(b.birthday || "")) ? String(b.birthday) : null;
      const errs: Record<string, string> = {};
      if (name.length < 2) errs.name = "Please enter your name.";
      if (!/^09\d{9}$/.test(phone)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errs.email = "That email doesn’t look right.";
      if (b.agree !== true) errs.agree = "Please read and agree to the privacy notice to join.";
      if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);
      const { data: exists } = await db.from("customers").select("id").eq("phone", phone).maybeSingle();
      if (exists) return json(req, { error: "This mobile number is already a member — your points are safe. Signing in on a new device is coming soon; until then our counter can check your points.", fields: { phone: "Already a member." } }, 409);
      const { data: c, error } = await db.from("customers").insert({
        name, phone, email, birthday, consent_privacy_at: new Date().toISOString(), consent_version: CONSENT_VERSION,
        marketing_opt_in: b.marketing === true, source: "website",
      }).select("member_token").single();
      if (error || !c) throw new Error(error?.message || "insert failed");
      return json(req, await me(db, c.member_token));
    }

    if (!isToken(b.token)) return json(req, { error: "Membership not found." }, 404);
    if (b.action === "me") {
      const r = await me(db, b.token);
      return r ? json(req, r) : json(req, { error: "Membership not found." }, 404);
    }
    if (b.action === "marketing") {
      const { data } = await db.from("customers").update({ marketing_opt_in: b.marketing === true, updated_at: new Date().toISOString() }).eq("member_token", b.token).select("id").maybeSingle();
      if (!data) return json(req, { error: "Membership not found." }, 404);
      return json(req, await me(db, b.token));
    }
    if (b.action === "delete") {
      const { data } = await db.from("customers").delete().eq("member_token", b.token).select("id").maybeSingle();
      if (!data) return json(req, { error: "Membership not found." }, 404);
      return json(req, { deleted: true });
    }
    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});

async function me(db: ReturnType<typeof admin>, token: string) {
  const { data: c } = await db.from("customers").select("id, name, phone, email, points, marketing_opt_in, created_at").eq("member_token", token).maybeSingle();
  if (!c) return null;
  const { data: led } = await db.from("points_ledger").select("delta, reason, created_at").eq("customer_id", c.id).order("created_at", { ascending: false }).limit(20);
  const { data: ls } = await db.from("loyalty_settings").select("enabled, points_per_peso, welcome_points, redeem_note").eq("id", 1).single();
  return {
    token, name: c.name, phone: c.phone.slice(0, 4) + "•••" + c.phone.slice(-4), email: c.email, points: c.points,
    marketing: c.marketing_opt_in, since: c.created_at, history: led || [], program: ls,
  };
}
