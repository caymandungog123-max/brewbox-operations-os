import { admin, json, cors, siteFor } from "./shared.ts";
import { clean, normPhone, sendCode, checkCode, ipOf, EMAIL_RE, sendLink, confirmLink, pollLink } from "./riderkit.ts";

// Riders sign in without a password: a code texted to their mobile, OR a "Verify my email" link.
// After either checks out we return a one-time sign-in token the rider app trades for a normal session.
async function only(db: any, col: "phone" | "email", v: string) {
  const { data } = await db.from("admins").select("user_id, email, active, role, blocked_at").eq(col, v).eq("role", "rider").limit(2);
  const r = (data || [])[0];
  return r && r.active !== false && !r.blocked_at && (data || []).length === 1 ? r : null;
}
async function signInToken(db: any, email: string) {
  const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data?.properties?.hashed_token) throw error || new Error("no link");
  return data.properties.hashed_token;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin(), ip = ipOf(req);
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || "");

    if (a === "email_send") {
      const email = clean(b.email, 120).toLowerCase();
      if (!EMAIL_RE.test(email)) return json(req, { error: "Enter a valid email address." }, 422);
      const r = await only(db, "email", email);
      // same answer whether or not the email is a rider's, so strangers can't test addresses
      if (!r) return json(req, { ok: true, wait: crypto.randomUUID().replace(/-/g, "").padEnd(48, "0") });
      const s = await sendLink(db, { email, purpose: "login", ip, site: siteFor(req), page: "rider.html" });
      return "wait" in s && s.wait ? json(req, { ok: true, wait: s.wait }) : json(req, { error: (s as any).error }, (s as any).status || 500);
    }
    if (a === "email_confirm") { // link tapped: sign in on that device
      const o = await confirmLink(db, clean(b.token, 60), "login");
      const r = o && (await only(db, "email", o.email));
      if (!r) return json(req, { error: "This link has expired or was already used. Ask for a new one." }, 410);
      return json(req, { ok: true, token_hash: await signInToken(db, r.email) });
    }
    if (a === "email_poll") { // the page that asked: sign in there too once the link is tapped
      const p = await pollLink(db, clean(b.wait, 60), "login");
      if (p.state !== "verified") return json(req, { ok: true, state: p.state === "bad" || p.state === "missing" ? "waiting" : p.state });
      const r = await only(db, "email", p.row.email);
      if (!r) return json(req, { ok: true, state: "expired" });
      return json(req, { ok: true, state: "verified", token_hash: await signInToken(db, r.email) });
    }

    const phone = normPhone(clean(b.phone, 20));
    if (!/^09\d{9}$/.test(phone)) return json(req, { error: "Enter your mobile number, e.g. 0917 123 4567." }, 422);
    if (a === "otp_send") {
      const r = await only(db, "phone", phone);
      if (!r) return json(req, { ok: true });
      const s = await sendCode(db, phone, "login", ip);
      return s.ok ? json(req, { ok: true }) : json(req, { error: s.error }, s.status);
    }
    if (a === "otp_verify") {
      const r = await only(db, "phone", phone);
      if (!r || !(await checkCode(db, phone, "login", clean(b.code, 10)))) return json(req, { error: "That code isn’t right or has expired. Ask for a new one." }, 401);
      return json(req, { ok: true, token_hash: await signInToken(db, r.email) });
    }
    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
