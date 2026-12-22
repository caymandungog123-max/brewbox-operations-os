import { admin, json, cors, siteFor } from "./shared.ts";
import { clean, normPhone, normPlate, sendCode, checkCode, signTicket, readTicket, isBlocked, ipOf, EMAIL_RE, sendLink, confirmLink, pollLink } from "./riderkit.ts";

// PUBLIC rider application (open link). Steps: details + mobile (no SMS/email check) + 3 live photos → owner reviews.
// Photos go to the private rider-kyc bucket; nobody can read them except through the owner's back office.
const CONSENT_VERSION = "2026-12-23"; // the notice now also covers using the rider app
const RIDER_PRIVACY_VERSION = "2026-12-22"; // same as PRIVACY_VERSION in rider-api: approved riders don't have to agree twice
const TERMS_VERSION = "2026-12-22-independent-rider";
const NAME_RE = /^[A-Za-zÑñÀ-ÿ][A-Za-zÑñÀ-ÿ .'-]{2,79}$/;

// The application that still stops this person applying again: one waiting for review, or an approved one whose
// rider account still exists. If the owner deleted the rider in the back office, the old approval no longer counts:
// it is marked withdrawn and they can apply again. (Blocked people are stopped by the block list, until the owner unblocks.)
async function openApplication(db: any, phone: string, email?: string | null) {
  let q = db.from("rider_applications").select("id, ref, status, rider_user_id").in("status", ["pending", "approved"]).order("created_at", { ascending: false }).limit(5);
  q = email ? q.or(`phone.eq.${phone},email.eq.${email}`) : q.eq("phone", phone);
  const { data } = await q;
  for (const r of data || []) {
    if (r.status === "pending") return { ref: r.ref, status: "pending" };
    const { data: acct } = r.rider_user_id ? await db.from("admins").select("active, blocked_at").eq("user_id", r.rider_user_id).maybeSingle() : { data: null };
    if (acct) return { ref: r.ref, status: acct.active === false ? "switched_off" : "approved" };
    await db.from("rider_applications").update({ status: "withdrawn", review_note: "Rider account removed " + new Date().toISOString().slice(0, 10) + ", can apply again" }).eq("id", r.id).eq("status", "approved");
  }
  return null;
}
const OFF_MSG = "Your rider account is switched off. Please call the store at 0926 288 6064 to turn it back on.";

function jpeg(data: unknown, label: string) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ""));
  if (!m) return { error: `Please take the ${label} photo again.` };
  const bytes = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  if (bytes.length < 15000 || bytes.length > 2500000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return { error: `The ${label} photo didn’t come through. Please take it again.` };
  return { bytes };
}
// easy is fine, guessable is not: a rider login shows customers' names and addresses
const COMMON = ["123456", "1234567", "12345678", "123456789", "1234567890", "654321", "password", "qwerty", "iloveyou", "brewbox", "thebrewbox", "abc123", "123123", "112233"];
function weakPass(pw: string, phone: string) {
  if (pw.length < 6) return "Use at least 6 letters or numbers.";
  if (pw.length > 72) return "That password is too long.";
  const d = pw.replace(/\D/g, "");
  if (COMMON.includes(pw.toLowerCase()) || /^(.)\1+$/.test(pw) || (d.length >= 6 && d === pw && phone.includes(d))) return "That one is too easy to guess. Mix a word and numbers, like kape2468.";
  return "";
}
function ageOn(birth: string, now = new Date()) {
  const d = new Date(birth + "T00:00:00+08:00"); let a = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth(); if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a--; return a;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin(), ip = ipOf(req);
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || "");

    if (a === "otp_send") {
      const phone = normPhone(clean(b.phone, 20));
      if (!/^09\d{9}$/.test(phone)) return json(req, { error: "Enter your mobile number, e.g. 0917 123 4567." }, 422);
      if (await isBlocked(db, { phone })) return json(req, { error: "We can’t accept an application from this number." }, 403);
      const open = await openApplication(db, phone);
      if (open) return json(req, { error: open.status === "approved" ? "This number is already an approved rider. Sign in on the rider app." : open.status === "switched_off" ? OFF_MSG : `You already applied (${open.ref}). We’ll text you when it’s reviewed.`, ref: open.ref }, 409);
      const r = await sendCode(db, phone, "apply", ip);
      return r.ok ? json(req, { ok: true }) : json(req, { error: r.error }, r.status);
    }

    if (a === "otp_verify") {
      const phone = normPhone(clean(b.phone, 20));
      if (!/^09\d{9}$/.test(phone) || !(await checkCode(db, phone, "apply", clean(b.code, 10)))) return json(req, { error: "That code isn’t right or has expired. Ask for a new one." }, 401);
      return json(req, { ok: true, ticket: await signTicket({ phone, email: null, via: "sms" }) });
    }

    // Option 2: email link. The applicant still gives a mobile (for contact), but the email is what gets verified.
    if (a === "email_send") {
      const email = clean(b.email, 120).toLowerCase(), phone = normPhone(clean(b.phone, 20));
      if (!EMAIL_RE.test(email)) return json(req, { error: "Enter a valid email address." }, 422);
      if (!/^09\d{9}$/.test(phone)) return json(req, { error: "Enter your mobile number, e.g. 0917 123 4567." }, 422);
      if (await isBlocked(db, { phone })) return json(req, { error: "We can’t accept an application from this number." }, 403);
      const open = await openApplication(db, phone, email);
      if (open) return json(req, { error: open.status === "approved" ? "You’re already an approved rider. Sign in on the rider app." : open.status === "switched_off" ? OFF_MSG : `You already applied (${open.ref}). We’ll contact you when it’s reviewed.`, ref: open.ref }, 409);
      const r = await sendLink(db, { email, phone, purpose: "apply", ip, site: siteFor(req), page: "rider-apply.html" });
      return "wait" in r && r.wait ? json(req, { ok: true, wait: r.wait }) : json(req, { error: (r as any).error }, (r as any).status || 500);
    }
    if (a === "email_confirm") { // the link in the email was tapped (any device)
      const o = await confirmLink(db, clean(b.token, 60), "apply");
      return o ? json(req, { ok: true, email: o.email }) : json(req, { error: "This link has expired or was already used. Ask for a new one." }, 410);
    }
    if (a === "email_poll") { // the application page waits for the tap
      const r = await pollLink(db, clean(b.wait, 60), "apply");
      if (r.state !== "verified") return json(req, { ok: true, state: r.state === "waiting" ? "waiting" : "expired" });
      return json(req, { ok: true, state: "verified", email: r.row.email, phone: r.row.phone, ticket: await signTicket({ phone: r.row.phone, email: r.row.email, via: "email" }) });
    }

    // Step 1 "Next": tell the rider right away if this mobile can't apply, before they take any photos.
    if (a === "precheck") {
      const phone = normPhone(clean(b.phone, 20));
      if (!/^09\d{9}$/.test(phone)) return json(req, { error: "Enter your mobile number, e.g. 0917 123 4567.", field: "phone" }, 422);
      if (await isBlocked(db, { phone })) return json(req, { error: "We can’t accept an application from this number.", field: "phone" }, 403);
      const open = await openApplication(db, phone);
      if (open) return json(req, { error: open.status === "switched_off" ? OFF_MSG : open.status === "approved" ? `${phone} is already an approved rider (${open.ref}). Sign in on the rider app, or use a different mobile number.` : `${phone} already has an application waiting for review (${open.ref}). We’ll contact you, or use a different mobile number.`, field: "phone", ref: open.ref }, 409);
      return json(req, { ok: true });
    }

    // The applicant's phone waits here. Approved = it gets a one-time sign-in and opens the rider app by itself.
    if (a === "wait_status") {
      const { data: w } = await db.rpc("rider_join_poll", { p_ref: clean(b.ref, 12), p_wait: clean(b.wait, 60) });
      if (!w) return json(req, { ok: true, status: "gone" });
      let token_hash: string | null = null;
      if (w.fresh && w.email) { const { data: l } = await db.auth.admin.generateLink({ type: "magiclink", email: w.email }); token_hash = l?.properties?.hashed_token || null; }
      return json(req, { ok: true, status: w.status, name: w.name, phone: w.phone, token_hash });
    }
    if (a === "waiting_login") { // number + password typed on the sign-in page while the application is still being checked
      const phone = normPhone(clean(b.phone, 20)), since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      if (!/^09\d{9}$/.test(phone)) return json(req, { ok: true });
      const { count: f1 } = await db.from("rider_login_fails").select("id", { count: "exact", head: true }).eq("login", "wait:" + phone).gte("created_at", since);
      const { count: f2 } = await db.from("rider_login_fails").select("id", { count: "exact", head: true }).eq("ip", ip).gte("created_at", since);
      if ((f1 || 0) > 6 || (f2 || 0) > 20) return json(req, { ok: true });
      await db.from("rider_login_fails").insert({ login: "wait:" + phone, ip });
      const { data: w } = await db.rpc("rider_join_login", { p_phone: phone, p_password: String(b.password || "").slice(0, 200) });
      return json(req, { ok: true, ...(w || {}) });
    }

    if (a === "status") { // applicant checks their application: ref + verified mobile ticket
      const who = await readTicket(b.ticket);
      if (!who) return json(req, { error: "Please verify again." }, 401);
      const { data } = await db.from("rider_applications").select("ref, status, created_at, reviewed_at").eq("phone", who.phone).order("created_at", { ascending: false }).limit(1).maybeSingle();
      return json(req, { ok: true, application: data || null });
    }

    if (a === "submit") {
      // No SMS/email check: the owner reviews and approves every rider in the back office.
      const who = await readTicket(b.ticket); // still honoured if an older page sends one
      const phone = who?.phone || normPhone(clean(b.phone, 20));
      const errs: Record<string, string> = {};
      if (!/^09\d{9}$/.test(phone)) errs.phone = "Enter your mobile number, e.g. 0917 123 4567.";
      const full_name = clean(b.full_name, 80).replace(/\s+/g, " ");
      if (!NAME_RE.test(full_name) || full_name.split(" ").length < 2) errs.full_name = "Type your full name exactly as on your ID.";
      const birthdate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.birthdate)) ? String(b.birthdate) : "";
      const age = birthdate ? ageOn(birthdate) : -1;
      if (!birthdate || age > 75 || age < 0) errs.birthdate = "Enter your birthdate as on your ID.";
      else if (age < 18) errs.birthdate = "Riders must be at least 18 years old.";
      const email = who?.via === "email" ? who.email : (clean(b.email, 120).toLowerCase() || null);
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errs.email = "Check your email, or leave it blank.";
      const address = clean(b.address, 160); if (address.length < 5) errs.address = "Enter your barangay and town.";
      const id_type = clean(b.id_type, 40); if (id_type.length < 3) errs.id_type = "Choose which ID you’re showing.";
      const vehicle_model = clean(b.vehicle_model, 60); if (vehicle_model.length < 2) errs.vehicle_model = "Enter your motorcycle’s make and model.";
      const vehicle_color = clean(b.vehicle_color, 30); if (vehicle_color.length < 2) errs.vehicle_color = "Enter its color.";
      const plate_no = normPlate(b.plate_no); if (!/^[A-Z0-9]{2,8}$/.test(plate_no) || !/\d/.test(plate_no)) errs.plate_no = "Enter the plate number as on the plate or OR/CR.";
      const password = String(b.password || ""), weak = weakPass(password, phone); if (weak) errs.password = weak;
      if (b.agree !== true) errs.agree = "Please read and agree to the privacy notice.";
      if (b.agree_terms !== true) errs.agree_terms = "Please read and accept the Independent rider terms.";
      const idp = jpeg(b.id_photo, "ID"), lic = jpeg(b.license_photo, "driver’s license"), sel = jpeg(b.selfie, "face");
      if (idp.error) errs.id_photo = idp.error; if (lic.error) errs.license_photo = lic.error; if (sel.error) errs.selfie = sel.error;
      if (Object.keys(errs).length) return json(req, { error: "Please check the highlighted parts.", fields: errs }, 422);
      if (await isBlocked(db, { phone, plate: plate_no, name: full_name, birthdate })) return json(req, { error: "We can’t accept this application." }, 403);
      const open = await openApplication(db, phone);
      if (open) return json(req, { error: open.status === "approved" ? `${phone} is already an approved rider (${open.ref}). Use a different mobile number, or sign in on the rider app.` : open.status === "switched_off" ? OFF_MSG : `${phone} already applied (${open.ref}). Use a different mobile number, or wait for our call.`, ref: open.ref, fields: { phone: open.status === "switched_off" ? OFF_MSG : "This mobile number already applied (" + open.ref + ")." } }, 409);
      const { count: perIp } = await db.from("rider_applications").select("id", { count: "exact", head: true }).eq("ip", ip).gte("created_at", new Date(Date.now() - 86400000).toISOString());
      if ((perIp || 0) >= 12) return json(req, { error: "Too many applications from this connection today." }, 429);

      // Automatic flags for the owner (the phone read the ID; we re-check what we can here)
      const c = (b.checks && typeof b.checks === "object") ? b.checks : {};
      const { data: dupPlate } = await db.from("admins").select("user_id").eq("plate_no", plate_no).limit(1);
      const { data: dupApp } = await db.from("rider_applications").select("ref").eq("plate_no", plate_no).neq("phone", phone).limit(1);
      const checks = {
        age,
        id_name_match: typeof c.id_name_match === "number" ? Math.max(0, Math.min(100, Math.round(c.id_name_match))) : null,
        id_birthdate_found: c.id_birthdate_found === true,
        license_name_match: typeof c.license_name_match === "number" ? Math.max(0, Math.min(100, Math.round(c.license_name_match))) : null,
        face_found: c.face_found === true, blink_seen: c.blink_seen === true, one_face: c.one_face === true,
        live_camera: c.live_camera === true,
        plate_on_another_rider: !!dupPlate?.length, plate_on_another_application: dupApp?.[0]?.ref || null,
        id_text_sample: clean(c.id_text_sample, 200) || null,
      };
      const ref = "RA-" + Array.from(crypto.getRandomValues(new Uint8Array(5)), (x) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[x % 32]).join("");
      const folder = `${ref}/${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const paths = { id_path: `${folder}/id.jpg`, license_path: `${folder}/license.jpg`, selfie_path: `${folder}/face.jpg` };
      for (const [p, bytes] of [[paths.id_path, idp.bytes], [paths.license_path, lic.bytes], [paths.selfie_path, sel.bytes]] as [string, Uint8Array][]) {
        const up = await db.storage.from("rider-kyc").upload(p, bytes, { contentType: "image/jpeg", upsert: false });
        if (up.error) { await db.storage.from("rider-kyc").remove(Object.values(paths)); throw up.error; }
      }
      const { data: made, error } = await db.from("rider_applications").insert({
        ref, full_name, birthdate, phone, email,
        phone_verified_at: who?.via === "sms" ? new Date().toISOString() : null, email_verified_at: who?.via === "email" ? new Date().toISOString() : null, address, id_type, vehicle_model, vehicle_color, plate_no,
        ...paths, checks, consent_version: CONSENT_VERSION, consent_at: new Date().toISOString(), terms_version: TERMS_VERSION, terms_at: new Date().toISOString(), ip, user_agent: clean(req.headers.get("user-agent"), 200),
      }).select("id").single();
      if (error) { await db.storage.from("rider-kyc").remove(Object.values(paths)); throw error; }
      const { data: wait, error: we } = await db.rpc("rider_join_set", { p_app: made.id, p_password: password, p_privacy: RIDER_PRIVACY_VERSION });
      if (we) { await db.from("rider_applications").delete().eq("id", made.id); await db.storage.from("rider-kyc").remove(Object.values(paths)); throw we; }
      return json(req, { ok: true, ref, wait });
    }
    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
