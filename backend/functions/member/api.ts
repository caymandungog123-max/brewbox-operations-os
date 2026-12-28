import { json, siteFor } from "./shared.ts";
import { emailTeam } from "./notify.ts";
import { openCateringPay, settleCateringPay, isCateringRef } from "./catpay.ts";
import { openMayaTopup, settleMayaTopup } from "./mayatopup.ts";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from "npm:@simplewebauthn/server@13.3.3";
import { isoBase64URL } from "npm:@simplewebauthn/server@13.3.3/helpers";

// Brew Box Club accounts: join, view card and points, promo consent, family (up to 3), sign-in on another phone
// (fingerprint / face passkey, or a 6-digit code from the counter), Help & Support, delete.
// Customers never get table access: every action goes through public.member_api (service role) with their private token.
// Passkeys: the fingerprint or face never leaves the phone; we keep only the passkey's public key.

export type Db = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: { message: string } | null }> };

const CONSENT_VERSION = "2026-12-02";
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const normPhone = (p: string) => { const d = p.replace(/[\s-]/g, ""); return d.startsWith("+63") ? "0" + d.slice(3) : d; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOPICS = ["order", "payment", "account", "points", "feedback", "other"];
const NOT_FOUND = "Membership not found.";

const MSG: Record<string, [string, number]> = {
  not_found: [NOT_FOUND, 404],
  exists: ["This mobile number is already a member — your points are safe. To use it on this phone, sign in with your fingerprint or face, or ask our counter for a sign-in code.", 409],
  bad_code: ["That code didn’t work. Check it and try again, or ask our counter for a new one.", 400],
  family_full: ["Your account already has the most family members allowed.", 409],
  owner_only: ["Only the account holder can do that.", 403],
  too_many: ["Too many requests. Please try again later or call us.", 429],
  expired: ["That took too long. Please try again.", 400],
  mismatch: ["Please try again.", 400],
  no_email: ["Add your email to your account first.", 409],
};

async function api(db: Db, p: Record<string, unknown>) {
  const { data, error } = await db.rpc("member_api", { p });
  if (error) throw new Error(error.message);
  return data as Record<string, any>;
}
async function otp(db: Db, p: Record<string, unknown>) {
  const { data, error } = await db.rpc("member_otp", { p });
  if (error) throw new Error(error.message);
  return data as Record<string, any>;
}
async function wapi(db: Db, p: Record<string, unknown>) {
  const { data, error } = await db.rpc("wallet_api", { p });
  if (error) throw new Error(error.message);
  return data as Record<string, any>;
}
const hpBase = (env: string) => env === "production" ? "https://api.hit-pay.com/v1" : "https://api.sandbox.hit-pay.com/v1";
const hpH = (key: string, form = false): Record<string, string> => ({ "X-BUSINESS-API-KEY": key, "X-Requested-With": "XMLHttpRequest", Accept: "application/json", ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) });
// Credit a top-up only when HitPay says the request is completed, for this reference, for the full amount.
export async function settleTopup(db: Db, ps: { hitpay_env: string; hitpay_api_key: string }, tp: { ref: string; amount: number; hitpay_request_id: string }) {
  const r = await fetch(hpBase(ps.hitpay_env) + "/payment-requests/" + encodeURIComponent(tp.hitpay_request_id), { headers: hpH(ps.hitpay_api_key) });
  if (!r.ok) return;
  const pr = await r.json().catch(() => null);
  if (!pr || String(pr.reference_number) !== tp.ref) return;
  const pays: any[] = Array.isArray(pr.payments) ? pr.payments : [];
  const good = pays.filter((p) => String(p.status || "").toLowerCase() === "succeeded");
  const paid = Math.round(good.reduce((t, p) => t + (Number(p.amount) || 0), 0));
  const st = String(pr.status || "").toLowerCase();
  if (st === "completed" && good.length) { // the database credits only an exact amount; any other amount is held for the Owner
    const t = String(good[good.length - 1].payment_type || "").toLowerCase();
    await wapi(db, { action: "topup_paid", ref: tp.ref, amount: paid, paid_with: /qr/.test(t) ? "qrph" : /card/.test(t) ? "card" : t.slice(0, 20) || "hitpay" });
  } else if (st === "expired" || st === "failed") await wapi(db, { action: "topup_failed", ref: tp.ref, status: st });
}
function reply(req: Request, r: Record<string, any>) {
  if (r && r.error) { const [m, s] = MSG[r.error] || ["Something went wrong. Please try again.", 400]; return json(req, { error: m, code: r.error }, s); }
  return json(req, r);
}
function rp(req: Request) { const origin = siteFor(req); return { origin, rpID: new URL(origin).hostname }; }
function bytes(n: number) { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; }
function uuidBytes(u: string) { const h = u.replace(/-/g, ""); return new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16))); }

export async function handle(req: Request, db: Db): Promise<Response> {
  const b = await req.json().catch(() => ({})) as Record<string, any>;
  const a = String(b.action || "");
  const token = UUID.test(String(b.token || "")) ? String(b.token) : undefined;

  if (a === "join") {
    const name = clean(b.name, 60), phone = normPhone(clean(b.phone, 20)), email = clean(b.email, 120).toLowerCase() || null;
    const birthday = /^\d{4}-\d{2}-\d{2}$/.test(String(b.birthday || "")) ? String(b.birthday) : null;
    const errs: Record<string, string> = {};
    if (name.length < 2) errs.name = "Please enter your name.";
    if (!/^09\d{9}$/.test(phone)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errs.email = "That email doesn’t look right.";
    if (b.agree !== true) errs.agree = "Please read and agree to the privacy notice to join.";
    if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);
    const r = await api(db, { action: "join", name, phone, email, birthday, marketing: b.marketing === true, consent_version: CONSENT_VERSION });
    if (r.error === "exists") return json(req, { error: MSG.exists[0], fields: { phone: "Already a member." } }, 409);
    return reply(req, r);
  }

  /* ----- verified accounts: one-time codes by SMS (Semaphore) or email (Resend) ----- */
  if (a === "otp_send") {
    const channel = b.channel === "email" ? "email" : "sms", purpose = b.purpose === "signin" ? "signin" : "verify";
    const phone = normPhone(clean(b.phone, 20));
    if (purpose === "signin" && !/^09\d{9}$/.test(phone)) return json(req, { error: "Enter your mobile number, e.g. 0917 123 4567." }, 422);
    const { data: ps } = await (db as any).from("payment_settings").select("semaphore_api_key, semaphore_sender, resend_api_key").eq("id", 1).single();
    if (channel === "sms" && !ps?.semaphore_api_key) return json(req, { error: "Text codes aren’t switched on yet. Please ask our counter for a sign-in code.", code: "no_sms" }, 409);
    if (channel === "email" && !ps?.resend_api_key) return json(req, { error: "Email codes aren’t switched on yet.", code: "no_email_provider" }, 409);
    const issued = await otp(db, { action: "issue", purpose, channel, token, phone });
    if (issued.error) return issued.error === "no_email" ? json(req, { error: "Add your email to your account first.", code: "no_email" }, 409) : reply(req, issued);
    const msg = `The Brew Box: your code is ${issued.code}. It expires in 10 minutes. Never share it — our team will never ask for it.`;
    try {
      if (channel === "sms") {
        const f = new FormData();
        f.set("apikey", ps.semaphore_api_key); f.set("number", issued.target); f.set("message", msg.replace(issued.code, "{otp}")); f.set("code", issued.code);
        if (ps.semaphore_sender) f.set("sendername", ps.semaphore_sender);
        let res = await fetch("https://api.semaphore.co/api/v4/otp", { method: "POST", body: f });
        let out = await res.json().catch(() => null);
        let sent = Array.isArray(out) ? out[0] : out;
        if (ps.semaphore_sender && (!res.ok || !sent || String(sent.code ?? "") !== issued.code)) {
          // sender name not approved yet → send from Semaphore's default sender so the customer still gets the code
          console.error("sms with sender failed, retrying default", res.status, JSON.stringify(out).slice(0, 160));
          f.delete("sendername");
          res = await fetch("https://api.semaphore.co/api/v4/otp", { method: "POST", body: f });
          out = await res.json().catch(() => null); sent = Array.isArray(out) ? out[0] : out;
        }
        if (!res.ok || !sent || String(sent.code ?? issued.code) !== issued.code) throw new Error("sms " + res.status + " " + JSON.stringify(out).slice(0, 160));
      } else {
        const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + ps.resend_api_key, "Content-Type": "application/json" },
          body: JSON.stringify({ from: "The Brew Box <onboarding@resend.dev>", to: [issued.target], subject: `Your Brew Box code: ${issued.code}`,
            html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#2E2418"><p>Hi ${String(issued.name || "there").replace(/[<>&"]/g, "")},</p><p>Your Brew Box code is</p><p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#182D09">${issued.code}</p><p>It expires in 10 minutes. Never share it — our team will never ask for it.</p></div>` }) });
        if (!res.ok) throw new Error("email " + res.status + " " + (await res.text()).slice(0, 160));
      }
    } catch (e) {
      console.error(e);
      return json(req, { error: channel === "sms" ? "We couldn’t send the text right now. Please try again in a minute." : "We couldn’t send the email right now. Please try again in a minute." }, 502);
    }
    const t = String(issued.target);
    const masked = channel === "sms" ? t.slice(0, 4) + "•••" + t.slice(-4) : t.replace(/^(.).*?(@.*)$/, "$1•••$2");
    return json(req, { id: issued.id, sent_to: masked, channel });
  }
  if (a === "otp_check") {
    const id = String(b.id || ""), code = clean(b.code, 10);
    if (!UUID.test(id) || !/^\d{6}$/.test(code)) return reply(req, { error: "bad_code" });
    return reply(req, await otp(db, { action: "check", id, code }));
  }
  if (a === "otp_status") {
    if (!token) return reply(req, { error: "not_found" });
    return reply(req, await otp(db, { action: "status", token }));
  }

  /* ----- Continue with Google: Google proves the email; we link or create the member profile ----- */
  if (a === "google") {
    const at = String(b.access_token || "");
    const gfail = (m: string, st = 401) => json(req, { error: m, code: "google" }, st);
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(at) || at.length > 4000) return gfail("Google sign-in expired. Please try again.");
    const dbx = db as any;
    const { data: gu, error: ge } = await dbx.auth.getUser(at);
    const u = gu?.user;
    const provs: string[] = (u?.app_metadata?.providers || [u?.app_metadata?.provider]).filter(Boolean);
    if (ge || !u || !provs.includes("google")) return gfail("Google sign-in didn’t go through. Please try again.");
    const email = String(u.email || "").toLowerCase();
    if (!email || !(u.email_confirmed_at || u.user_metadata?.email_verified)) return gfail("Your Google email isn’t verified yet.", 409);
    const gname = clean(u.user_metadata?.full_name || u.user_metadata?.name || email.split("@")[0], 60);
    const sub = String(u.id);
    const done = async (cid: string) => {
      const { data: c } = await dbx.from("customers").update({ google_sub: sub, email, email_verified_at: new Date().toISOString() }).eq("id", cid).select("member_token").single();
      try { await dbx.auth.admin.signOut(at); } catch (_e) { /* the Google session is only used once */ }
      return json(req, { token: c.member_token, via: "google" });
    };
    const sel = "id, phone, email, email_verified_at, member_token";
    const { data: linked } = await dbx.from("customers").select(sel).eq("google_sub", sub).maybeSingle();
    if (linked) return done(linked.id);
    const { data: byMail } = await dbx.from("customers").select(sel).eq("email", email).limit(1).maybeSingle();
    const phone = normPhone(clean(b.phone, 20));
    if (byMail && (byMail.email_verified_at || (phone && phone === byMail.phone))) return done(byMail.id);
    // new to us online: one question (mobile number for the rider / pickup), then the profile is made for them
    if (!/^09\d{9}$/.test(phone)) return json(req, { need_phone: true, name: gname, email, hint: byMail ? "confirm" : "new" });
    if (b.agree !== true) return json(req, { error: "Please agree to the privacy notice to continue.", fields: { agree: "Please agree to continue." } }, 422);
    const name = clean(b.name, 60) || gname;
    const r = await api(db, { action: "join", name, phone, email, birthday: null, marketing: b.marketing === true, consent_version: CONSENT_VERSION });
    if (r.error === "exists") {
      const { data: c } = await dbx.from("customers").select(sel).eq("phone", phone).maybeSingle();
      if (c && c.email && c.email.toLowerCase() === email) return done(c.id);
      return json(req, { error: "This mobile number is already a member. Sign in once with a code from our counter (or a text code), then Google works next time.", code: "phone_taken", fields: { phone: "Already a member." } }, 409);
    }
    if (r.error) return reply(req, r);
    const { data: c } = await dbx.from("customers").select("id").eq("member_token", r.token).maybeSingle();
    if (!c) return reply(req, { error: "not_found" });
    return done(c.id);
  }

  /* ----- TBB Wallet: store credit topped up through Maya Checkout (GCash, Maya, bank apps via QR Ph, cards) ----- */
  if (a === "wallet_status" || a === "wallet_topup" || a === "wallet_check" || a === "wallet_pin" || a === "wallet_request") {
    if (!token) return reply(req, { error: "not_found" });
    const dbx = db as any;
    if (a === "wallet_status") return reply(req, await wapi(db, { action: "status", token }));
    if (a === "wallet_pin") { // set or change the 4-digit wallet PIN (changing needs the current one)
      const pin = clean(b.pin, 4), current = clean(b.current, 4);
      if (!/^\d{4}$/.test(pin)) return json(req, { error: "Your PIN is 4 numbers." }, 422);
      const r = await wapi(db, { action: "pin_set", token, pin, current });
      if (r.error === "weak_pin") return json(req, { error: "Pick a PIN that’s harder to guess (not 1234, 0000 or the same number four times)." }, 422);
      if (r.error === "bad_pin") return json(req, { error: `Your current PIN is wrong. ${r.left} ${r.left === 1 ? "try" : "tries"} left.` }, 422);
      if (r.error === "pin_locked") return json(req, { error: "Too many wrong PINs. Try again in 30 minutes, or ask our counter to reset it." }, 423);
      return reply(req, r);
    }
    if (a === "wallet_request") { // ask about the balance (cash-out or a question): the Owner answers personally
      const r = await wapi(db, { action: "request", token, kind: b.kind === "question" ? "question" : "cash_out", note: clean(b.note, 500) });
      if (r.error === "already_open") return json(req, { error: "We already have your request. The owner will get back to you." }, 409);
      return reply(req, r);
    }
    // Top-ups go through Maya Checkout (QR Ph: GCash, Maya, any bank app; cards). HitPay stays off; its older top-ups still settle the old way.
    const { data: ps } = await dbx.from("payment_settings").select("env, public_key, secret_key, hitpay_env, hitpay_api_key").eq("id", 1).single();
    const { data: st } = await dbx.from("store_settings").select("maintenance").eq("id", 1).single();
    if (a === "wallet_topup") {
      // live Maya keys only: a sandbox "payment" would add real store credit that can buy real food
      if (!ps?.public_key || !ps?.secret_key || ps.env !== "production") return json(req, { error: "Top-ups open as soon as our online payment is switched on." }, 409);
      if (st?.maintenance) return json(req, { error: "We’re improving our app — please top up in a few minutes." }, 409);
      const amount = Number(b.amount);
      const t = await wapi(db, { action: "topup_new", token, amount, test: false });
      if (t.error) {
        const pe = (n: unknown) => "₱" + Number(n || 0).toLocaleString("en-PH");
        const m: Record<string, [string, number]> = {
          off: ["Wallet top-ups aren’t open yet.", 409],
          not_verified: ["Verify your mobile number first, then top up.", 403],
          too_many: ["Too many top-ups in an hour. Please try again later.", 429],
          over_max: [`Your wallet can hold up to ${pe(t.max)}. You have ${pe(t.balance)} now.`, 422],
          over_daily: [`You can load up to ${pe(t.max)} a day. ${pe(t.left)} left today.`, 422],
          over_first_day: [`New accounts can load up to ${pe(t.max)} in the first 24 hours. ${pe(t.left)} left.`, 422],
          bad_amount: ["Choose one of the top-up amounts shown.", 422],
        };
        const [msg, code] = m[t.error] || ["We couldn’t start the top-up.", 422];
        return json(req, { error: msg, code: t.error }, code);
      }
      try {
        const co = await openMayaTopup(db, ps, siteFor(req), { id: t.id, ref: t.ref, amount: t.amount, name: t.name });
        return json(req, { url: co.url, ref: t.ref });
      } catch (e) {
        await wapi(db, { action: "topup_failed", ref: t.ref, status: "failed" }).catch(() => null);
        return json(req, { error: (e as Error).message }, 502);
      }
    }
    // wallet_check: coming back from the payment page — ask Maya (or HitPay, for older top-ups) itself before adding anything
    const ref = clean(b.ref, 30);
    const { data: tp } = await dbx.from("wallet_topups").select("ref, amount, status, gateway, hitpay_request_id, customer_id").eq("ref", ref).maybeSingle();
    if (!tp) return reply(req, { error: "not_found" });
    if (tp.status === "pending" && tp.gateway === "maya" && ps?.secret_key) await settleMayaTopup(db, ps, tp.ref);
    else if (tp.status === "pending" && tp.hitpay_request_id && ps?.hitpay_api_key) await settleTopup(db, ps, tp);
    const { data: again } = await dbx.from("wallet_topups").select("status, amount").eq("ref", ref).single();
    return json(req, { status: again.status, amount: again.amount, wallet: await wapi(db, { action: "status", token }) });
  }

  if (a === "code_signin") {
    const phone = normPhone(clean(b.phone, 20)), code = clean(b.code, 10);
    if (!/^09\d{9}$/.test(phone) || !/^\d{6}$/.test(code)) return reply(req, { error: "bad_code" });
    return reply(req, await api(db, { action: "code_signin", phone, code }));
  }

  if (a === "family_join") {
    const code = clean(b.code, 12).toUpperCase().replace(/[\s-]/g, "");
    if (!/^[A-Z2-9]{8}$/.test(code)) return reply(req, { error: "bad_code" });
    return reply(req, await api(db, { action: "family_join", code }));
  }

  if (a === "support") {
    const name = clean(b.name, 80), phone = normPhone(clean(b.phone, 20)), topic = String(b.topic || ""), message = clean(String(b.message || "").replace(/\r?\n/g, " "), 1000);
    const order_ref = clean(b.order_ref, 30).toUpperCase();
    const errs: Record<string, string> = {};
    if (name.length < 2) errs.name = "Please enter your name.";
    if (!/^09\d{9}$/.test(phone)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
    if (!TOPICS.includes(topic)) errs.topic = "Choose what this is about.";
    if (message.length < 5) errs.message = "Tell us a little more.";
    if (order_ref && !/^[A-Z0-9-]{4,30}$/.test(order_ref)) errs.order_ref = "That order number doesn’t look right.";
    if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);
    const r = await api(db, { action: "support", token, name, phone, topic, message, order_ref });
    if (!r.error) {
      const e = emailTeam(db as any, `Help request: ${topic}${order_ref ? " · " + order_ref : ""}`, [["From", `${name} · ${phone}`], ["Topic", topic], ["Order", order_ref || "—"], ["Message", message]]).catch((x) => console.error(x));
      // @ts-ignore EdgeRuntime is provided by Supabase (absent in local tests)
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(e);
    }
    return reply(req, r);
  }

  if (a === "catering") return catering(req, db as any, b, token);
  if (a.startsWith("cat_")) return cateringEvent(req, db as any, a, b);

  // ----- fingerprint / face (passkeys) -----
  if (a === "pk_auth_options") {
    const { rpID } = rp(req);
    const options = await generateAuthenticationOptions({ rpID, userVerification: "required", challenge: bytes(32) });
    const r = await api(db, { action: "challenge_new", kind: "auth", challenge: options.challenge });
    return json(req, { options, cid: r.id });
  }
  if (a === "pk_auth_verify") {
    const resp = b.response, cid = String(b.cid || "");
    if (!resp || typeof resp.id !== "string" || !UUID.test(cid)) return reply(req, { error: "expired" });
    const ch = await api(db, { action: "challenge_take", id: cid });
    if (ch.error || ch.kind !== "auth") return reply(req, { error: "expired" });
    const k = await api(db, { action: "pk_get", id: clean(resp.id, 512) });
    if (k.error) return json(req, { error: "This phone’s fingerprint sign-in isn’t on file any more. Sign in with a code from our counter, then turn it on again.", code: "pk_unknown" }, 404);
    const { origin, rpID } = rp(req);
    let v;
    try {
      v = await verifyAuthenticationResponse({
        response: resp, expectedChallenge: ch.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
        credential: { id: resp.id, publicKey: isoBase64URL.toBuffer(k.public_key), counter: Number(k.counter) || 0, transports: k.transports || undefined },
      });
    } catch (_e) { return json(req, { error: "We couldn’t confirm your fingerprint or face. Please try again.", code: "pk_failed" }, 401); }
    if (!v.verified) return json(req, { error: "We couldn’t confirm your fingerprint or face. Please try again.", code: "pk_failed" }, 401);
    return reply(req, await api(db, { action: "pk_touch", id: resp.id, counter: v.authenticationInfo.newCounter, token: k.token }));
  }

  // ----- everything below needs the member's token -----
  if (!token) return reply(req, { error: "not_found" });

  if (a === "pay_pref") { // remembered payment type only (e.g. "gcash") — never card or wallet numbers
    const { data, error } = await db.rpc("member_pay_pref", { p_token: token });
    if (error) throw new Error(error.message);
    return json(req, data || {});
  }
  if (a === "me" || a === "pk_clear") return reply(req, await api(db, { action: a, token }));
  if (a === "marketing") return reply(req, await api(db, { action: "marketing", token, marketing: b.marketing === true }));
  if (a === "delete") return reply(req, await api(db, { action: "delete", token }));
  if (a === "family_add") {
    const name = clean(b.name, 60);
    if (name.length < 2) return json(req, { error: "Please enter their name.", fields: { name: "Please enter their name." } }, 422);
    return reply(req, await api(db, { action: "family_add", token, name }));
  }
  if (a === "family_remove") {
    if (!UUID.test(String(b.id || ""))) return reply(req, { error: "not_found" });
    return reply(req, await api(db, { action: "family_remove", token, id: String(b.id) }));
  }

  if (a === "pk_reg_options") {
    const challenge = isoBase64URL.fromBuffer(bytes(32));
    const r = await api(db, { action: "challenge_new", kind: "reg", token, challenge });
    if (r.error) return reply(req, r);
    const { rpID } = rp(req);
    const options = await generateRegistrationOptions({
      rpName: "The Brew Box", rpID, userName: r.me_name, userDisplayName: r.me_name,
      userID: uuidBytes(r.family_id || r.customer_id), challenge: isoBase64URL.toBuffer(challenge), attestationType: "none",
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    return json(req, { options, cid: r.id });
  }
  if (a === "pk_reg_verify") {
    const resp = b.response, cid = String(b.cid || "");
    if (!resp || !UUID.test(cid)) return reply(req, { error: "expired" });
    const ch = await api(db, { action: "challenge_take", id: cid });
    if (ch.error || ch.kind !== "reg") return reply(req, { error: "expired" });
    const { origin, rpID } = rp(req);
    let v;
    try {
      v = await verifyRegistrationResponse({ response: resp, expectedChallenge: ch.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true });
    } catch (_e) { return json(req, { error: "We couldn’t turn on fingerprint sign-in. Please try again.", code: "pk_failed" }, 400); }
    if (!v.verified || !v.registrationInfo) return json(req, { error: "We couldn’t turn on fingerprint sign-in. Please try again.", code: "pk_failed" }, 400);
    const c = v.registrationInfo.credential;
    return reply(req, await api(db, {
      action: "pk_add", token, ch_customer: ch.customer_id, ch_family: ch.family_id,
      id: c.id, public_key: isoBase64URL.fromBuffer(c.publicKey), counter: c.counter, transports: c.transports || [], label: clean(b.label, 60),
    }));
  }

  return json(req, { error: "Unknown action" }, 400);
}

// ----- "Moments with TBB" catering inquiries -----
const CATERING_TERMS = "2026-12-09";
const list = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v : []).map((x) => clean(x, len)).filter(Boolean).slice(0, max);
function phDate(offsetDays = 0) { return new Date(Date.now() + 8 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10); }
async function catering(req: Request, db: any, b: Record<string, any>, token?: string) {
  const { data: st } = await db.from("catering_settings").select("*").eq("id", 1).single();
  if (!st?.accepting) return json(req, { error: "We’re not taking new catering bookings online right now. Please call 0926 288 6064." }, 409);
  const name = clean(b.name, 80), phone = normPhone(clean(b.phone, 20)), email = clean(b.email, 120).toLowerCase() || null;
  const event_type = clean(b.event_type, 60), concept = clean(b.concept, 300) || null, celebrants = clean(b.celebrants, 120) || null;
  const event_date = String(b.event_date || ""), start_time = /^\d{2}:\d{2}$/.test(String(b.start_time || "")) ? String(b.start_time) : null;
  const hours = b.hours === "" || b.hours == null ? null : Number(b.hours), pax = Math.round(Number(b.pax));
  const venue = clean(b.venue, 200), city = clean(b.city, 80) || null;
  const drinks = list(b.drinks, 40, 60), sizes = list(b.sizes, 12, 30), pkg = clean(b.package, 80) || null;
  // the pin only counts inside the Philippines; without one, the town typed is used
  const plat = Number(b.lat), plng = Number(b.lng), pin = b.lat != null && b.lng != null && plat > 4 && plat < 22 && plng > 115 && plng < 128;
  const customizations = clean(String(b.customizations || "").replace(/\r?\n/g, " "), 1000) || null, notes = clean(String(b.notes || "").replace(/\r?\n/g, " "), 1000) || null;
  const package_id = UUID.test(String(b.package_id || "")) ? String(b.package_id) : null;
  const addons = (Array.isArray(b.addons) ? b.addons : []).slice(0, 30).map((x: any) => ({ id: String(x?.id || ""), qty: Math.min(Math.max(Math.round(Number(x?.qty) || 1), 1), 50) })).filter((x: any) => UUID.test(x.id));
  const budget = b.budget === "" || b.budget == null ? null : Math.round(Number(b.budget));
  const errs: Record<string, string> = {};
  if (budget != null && !(budget >= 1 && budget <= 100000000)) errs.budget = "Enter your budget in pesos, or leave it blank.";
  if (name.length < 2) errs.name = "Please enter your name.";
  if (!/^09\d{9}$/.test(phone)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errs.email = "That email doesn’t look right.";
  if (event_type.length < 2) errs.event_type = "Choose the type of event.";
  const minDate = phDate(Number(st.lead_days) || 0), maxDate = phDate(730);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(event_date) || isNaN(Date.parse(event_date))) errs.event_date = "Pick the event date.";
  else if (event_date < minDate) errs.event_date = st.lead_days ? `Please book at least ${st.lead_days} days ahead, or call us for rush events.` : "Pick a date from today onward.";
  else if (event_date > maxDate) errs.event_date = "We can book up to two years ahead.";
  if (hours != null && !(hours >= 0.5 && hours <= 24)) errs.hours = "Service hours should be between 0.5 and 24.";
  if (!(pax >= 1 && pax <= 10000)) errs.pax = "How many guests are you expecting?";
  else if (st.min_pax && pax < st.min_pax) errs.pax = `Our catering starts at ${st.min_pax} guests.`;
  if (venue.length < 3) errs.venue = "Tell us where the event is.";
  if (b.agree !== true) errs.agree = "Please agree to the privacy notice so we can contact you.";
  if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);
  // a time that is already booked: the customer may still ask, but has to say so
  if (b.wait !== true) {
    const { data: busy } = await db.rpc("catering_slot_busy", { p_date: event_date, p_start: start_time, p_hours: hours });
    if (busy) return json(req, { error: "That time is already booked. Pick another time, or send it as a request and wait for our confirmation.", code: "slot_taken", fields: { start_time: "This time is already booked." } }, 409);
  }
  const { count } = await db.from("catering_inquiries").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", new Date(Date.now() - 3600e3).toISOString());
  if ((count || 0) >= 3) return json(req, { error: "We already have your requests — our team will call you soon. For anything urgent, call 0926 288 6064." }, 429);
  const { data: cust } = await db.from("customers").select("id").eq("phone", phone).maybeSingle();
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", rnd = crypto.getRandomValues(new Uint8Array(4));
  const ref = "CAT-" + phDate().slice(2).replace(/-/g, "") + "-" + Array.from(rnd, (x) => abc[x % abc.length]).join("");
  // the estimate is worked out here from the price book, never taken from the page
  let estimate: any = null;
  if (package_id) {
    const { data: q, error: qe } = await db.rpc("catering_quote", { p_package: package_id, p_pax: pax, p_hours: hours, p_addons: addons, p_budget: budget });
    if (qe) console.error("catering quote", qe);
    if (q?.ok) estimate = q;
  }
  const row = { ref, customer_id: cust?.id || null, name, phone, email, event_type, concept, celebrants, event_date, start_time, hours, venue, city, pax, drinks, sizes, lat: pin ? plat : null, lng: pin ? plng : null,
    package: estimate ? clean(estimate.package, 80) : pkg, customizations, notes, consent_at: new Date().toISOString(), consent_version: CATERING_TERMS,
    package_id: estimate ? package_id : null, addons: estimate ? addons : [], budget, estimate, estimate_total: estimate ? Number(estimate.total) : null };
  const { data: saved, error } = await db.from("catering_inquiries").insert(row).select("ref, access_token, slot_state, bill_sent_at").single();
  if (error) { console.error("catering insert", error); return json(req, { error: "We couldn’t send your request. Please try again or call 0926 288 6064." }, 500); }
  const e = emailTeam(db, `Catering inquiry ${ref}: ${event_type}, ${pax} pax, ${event_date}`, [
    ["Reference", ref], ["From", `${name} · ${phone}${email ? " · " + email : ""}`], ["Event", `${event_type}${celebrants ? " — " + celebrants : ""}`], ["Concept", concept || "—"],
    ["Date & time", `${event_date}${start_time ? " " + start_time : ""}${hours ? " · " + hours + " hrs" : ""}`], ["Venue", `${venue}${city ? ", " + city : ""}`], ["Guests", String(pax)], ["Estimate", estimate ? `₱${Number(estimate.total).toLocaleString("en-PH")} (${estimate.package})` : "—"], ["Budget", budget ? `₱${budget.toLocaleString("en-PH")}` : "—"],
    ["Drinks", drinks.join(", ") || "—"], ["Sizes", sizes.join(", ") || "—"], ["Package", pkg || "—"], ["Customizations", customizations || "—"], ["Notes", notes || "—"],
  ], email).catch((x) => console.error(x));
  // @ts-ignore EdgeRuntime is provided by Supabase (absent in local tests)
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(e);
  return json(req, { ok: true, ref, token: saved?.access_token, waiting: saved?.slot_state === "waiting", billed: !!saved?.bill_sent_at, estimate_total: estimate ? Number(estimate.total) : null });
}

// ----- the customer's event page: details, chat, bill, payments (ref + private event link token) -----
const CAT_MSG: Record<string, [string, number]> = {
  not_found: ["We couldn’t find this event. Open the link from your inquiry again, or call 0926 288 6064.", 404],
  empty: ["Write a message first.", 422],
  too_many: ["Too many tries. Please wait a few minutes, or call 0926 288 6064.", 429],
  closed: ["This event is closed, so it can’t take payments. Message us if something’s wrong.", 409],
  pay_off: ["Online payment isn’t open for catering yet. Please pay by bank transfer, or message us here.", 409],
  no_bill: ["Your bill isn’t ready yet. We’ll post it here.", 409],
  no_bank: ["Bank details aren’t on your bill yet. Message us here and we’ll add them.", 409],
  fully_paid: ["This event is fully paid. Thank you!", 409],
  down_done: ["Your down payment is already in. You can pay the balance or part of it.", 409],
  bad_amount: ["Enter an amount in pesos.", 422],
  over_balance: ["That’s more than your balance.", 422],
  bad_kind: ["Please try again.", 400],
  slot_wait: ["Please don’t pay yet. Our team is confirming your time first and will answer you here.", 409],
  bad_receipt: ["We couldn’t read that receipt. Use a photo or screenshot (JPG or PNG).", 422],
};
function catReply(req: Request, r: Record<string, any>) {
  if (r && r.error) {
    const [m, s] = CAT_MSG[r.error] || ["Something went wrong. Please try again.", 400];
    const extra = r.error === "over_balance" ? ` Your balance is ₱${Number(r.balance).toLocaleString("en-PH")}.` : r.error === "bad_amount" && r.min > 1 ? ` The smallest online payment is ₱${Number(r.min).toLocaleString("en-PH")}.` : "";
    return json(req, { error: m + extra, code: r.error }, s);
  }
  return json(req, r);
}
async function cateringEvent(req: Request, db: any, a: string, b: Record<string, any>) {
  const ref = clean(b.ref, 30).toUpperCase(), t = String(b.t || "");
  if (!/^CAT-\d{6}-[A-Z0-9]{4}$/.test(ref) || !UUID.test(t)) return catReply(req, { error: "not_found" });
  const cat = async (p: Record<string, unknown>) => {
    const { data, error } = await db.rpc("catering_api", { p: { ...p, ref, token: t } });
    if (error) throw new Error(error.message);
    return data as Record<string, any>;
  };
  const hp = async () => (await db.from("payment_settings").select("hitpay_env, hitpay_api_key").eq("id", 1).single()).data as { hitpay_env: string; hitpay_api_key: string | null } | null;

  if (a === "cat_view") return catReply(req, await cat({ action: "view", read: b.read === true }));
  if (a === "cat_send") {
    const body = clean(String(b.body || "").replace(/\r?\n/g, " "), 1000);
    if (!body) return catReply(req, { error: "empty" });
    return catReply(req, await cat({ action: "send", body }));
  }
  if (a === "cat_bank") {
    // the receipt goes to the private "receipts" folder; only the team can open it
    let receipt_path: string | null = null;
    if (b.receipt) {
      const v = await cat({ action: "view" }); // the event link is checked before anything is stored
      if (v.error) return catReply(req, v);
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.receipt).slice(0, 6_000_000));
      let img: Uint8Array | null = null;
      try { if (m) img = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)); } catch (_e) { img = null; }
      const real = !!img && img.length > 500 && ((img[0] === 0xff && img[1] === 0xd8) || (img[0] === 0x89 && img[1] === 0x50) || (img[0] === 0x52 && img[8] === 0x57));
      if (!m || !img || !real) return catReply(req, { error: "bad_receipt" });
      const path = `catering/${ref}/${crypto.randomUUID()}.${m[1] === "jpeg" ? "jpg" : m[1]}`;
      const up = await db.storage.from("receipts").upload(path, img, { contentType: "image/" + m[1], upsert: false });
      if (up.error) { console.error("catering receipt", up.error.message); return json(req, { error: "Your receipt didn’t upload. Please try again." }, 502); }
      receipt_path = path;
    }
    const r = await cat({ action: "bank_sent", amount: Math.round(Number(b.amount)), bank_ref: clean(b.bank_ref, 60), receipt_path });
    if (!r.ok && receipt_path) await db.storage.from("receipts").remove([receipt_path]);
    if (r.ok) {
      const e = emailTeam(db, `Catering ${ref}: bank transfer to confirm`, [["Event", ref], ["Amount", `₱${Math.round(Number(b.amount)).toLocaleString("en-PH")}`], ["Bank reference", clean(b.bank_ref, 60) || "—"], ["Receipt", receipt_path ? "Attached. Open it in the back office." : "—"], ["Next", "Check the bank account, then confirm it in the back office → Catering."]]).catch((x) => console.error(x));
      // @ts-ignore EdgeRuntime is provided by Supabase (absent in local tests)
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(e);
    }
    return catReply(req, r);
  }
  if (a === "cat_pay") {
    const kind = ["down", "partial", "balance"].includes(String(b.kind)) ? String(b.kind) : "";
    const ps = await hp();
    if (!ps?.hitpay_api_key) return catReply(req, { error: "pay_off" });
    const sandbox = ps.hitpay_env !== "production"; // sandbox payments are TEST payments and never count as money
    const test = b.test === true && sandbox;          // a test from the back office may run while online pay is still off
    const start = await cat({ action: "pay_start", kind, amount: kind === "partial" ? Math.round(Number(b.amount)) : null, test, sandbox });
    if (!start.ok) return catReply(req, start);
    try {
      const o = await openCateringPay(db, ps, siteFor(req), { ref: start.ref, amount: start.amount, name: start.name, event_ref: ref, token: t });
      return json(req, { ok: true, redirectUrl: o.url, pay_ref: start.ref, amount: start.amount, test: sandbox });
    } catch (e) {
      return json(req, { error: (e as Error).message }, 502);
    }
  }
  if (a === "cat_check") { // back from HitPay: ask HitPay itself before showing anything as paid
    const pay_ref = clean(b.pay_ref, 20).toUpperCase();
    if (!isCateringRef(pay_ref)) return catReply(req, { error: "not_found" });
    const g = await cat({ action: "pay_get", pay_ref });
    if (!g.ok) return catReply(req, g);
    let status = g.status;
    if (["pending", "cancelled", "expired"].includes(status) && g.hitpay_request_id) { const ps = await hp(); if (ps?.hitpay_api_key) status = (await settleCateringPay(db, ps, pay_ref, g.hitpay_request_id)).status; }
    return json(req, { ok: true, status, amount: g.amount });
  }
  return json(req, { error: "Unknown action" }, 400);
}
