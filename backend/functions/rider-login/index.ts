import { admin, json, cors } from "./shared.ts";
import { clean, normPhone, sendCode, checkCode, ipOf } from "./riderkit.ts";

// Riders sign in with a code texted to their registered mobile (no password).
// After the code checks out we return a one-time sign-in token the rider app trades for a normal session.
async function riderFor(db: any, phone: string) {
  const { data } = await db.from("admins").select("user_id, email, active, role, blocked_at").eq("phone", phone).eq("role", "rider").limit(2);
  const r = (data || [])[0];
  return r && r.active !== false && !r.blocked_at && (data || []).length === 1 ? r : null;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin(), ip = ipOf(req);
    const b = await req.json().catch(() => ({}));
    const phone = normPhone(clean(b.phone, 20));
    if (!/^09\d{9}$/.test(phone)) return json(req, { error: "Enter your mobile number, e.g. 0917 123 4567." }, 422);
    if (b.action === "otp_send") {
      const r = await riderFor(db, phone);
      // same answer whether or not the number is a rider, so strangers can't test numbers
      if (!r) return json(req, { ok: true });
      const s = await sendCode(db, phone, "login", ip);
      return s.ok ? json(req, { ok: true }) : json(req, { error: s.error }, s.status);
    }
    if (b.action === "otp_verify") {
      const r = await riderFor(db, phone);
      if (!r || !(await checkCode(db, phone, "login", clean(b.code, 10)))) return json(req, { error: "That code isn’t right or has expired. Ask for a new one." }, 401);
      const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email: r.email });
      if (error || !data?.properties?.hashed_token) throw error || new Error("no link");
      return json(req, { ok: true, token_hash: data.properties.hashed_token });
    }
    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
