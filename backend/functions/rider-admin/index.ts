import { admin, json, cors } from "./shared.ts";
import { clean, simplePass, newSetupLink } from "./riderkit.ts";
const RIDER_SITE = "https://rider-tbb.onrender.com";

// Owner-only review of rider applications: see the ID, license and live face, approve, reject, or block for good.
const SIGNED = 600; // photo links last 10 minutes
async function sms(db: any, phone: string, message: string) {
  try {
    const { data: ps } = await db.from("payment_settings").select("semaphore_api_key, semaphore_sender").eq("id", 1).single();
    if (!ps?.semaphore_api_key) return false;
    const go = async (s: boolean) => { const f = new FormData(); f.set("apikey", ps.semaphore_api_key); f.set("number", phone); f.set("message", message); if (s && ps.semaphore_sender) f.set("sendername", ps.semaphore_sender); const r = await fetch("https://api.semaphore.co/api/v4/messages", { method: "POST", body: f }); return r.ok; };
    return (await go(true)) || (!!ps.semaphore_sender && (await go(false)));
  } catch (_e) { return false; }
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: me } = await db.from("admins").select("user_id, role, active").eq("user_id", u.user.id).maybeSingle();
    if (!me || me.role !== "owner" || me.active === false) return json(req, { error: "Only the owner can review riders." }, 403);
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || ""), note = clean(b.note, 300) || null, now = new Date().toISOString();
    const app = async () => { const { data } = await db.from("rider_applications").select("*").eq("id", String(b.id || "")).maybeSingle(); return data; };

    if (a === "list") {
      const status = ["pending", "approved", "rejected", "blocked"].includes(b.status) ? b.status : "pending";
      const { data: rows } = await db.from("rider_applications").select("*").eq("status", status).order("created_at", { ascending: false }).limit(60);
      const out = [];
      for (const r of rows || []) {
        const { data: s } = await db.storage.from("rider-kyc").createSignedUrls([r.id_path, r.license_path, r.selfie_path], SIGNED);
        out.push({ ...r, ip: undefined, user_agent: undefined, id_path: undefined, license_path: undefined, selfie_path: undefined,
          id_url: s?.[0]?.signedUrl || null, license_url: s?.[1]?.signedUrl || null, selfie_url: s?.[2]?.signedUrl || null });
      }
      const counts: Record<string, number> = {};
      for (const st of ["pending", "approved", "rejected", "blocked"]) { const { count } = await db.from("rider_applications").select("id", { count: "exact", head: true }).eq("status", st); counts[st] = count || 0; }
      const { data: bl } = await db.from("rider_blocklist").select("id, phone, plate_no, full_name, reason, created_at, rider_user_id").order("created_at", { ascending: false }).limit(50);
      return json(req, { ok: true, applications: out, counts, blocklist: bl || [] });
    }

    if (a === "approve") {
      const r = await app();
      if (!r || r.status !== "pending") return json(req, { error: "This application isn’t waiting for review." }, 409);
      const { data: taken } = await db.from("admins").select("user_id").eq("phone", r.phone).limit(1);
      if (taken?.length) return json(req, { error: "Someone on the team already uses this mobile number." }, 409);
      const email = r.email && !(await db.from("admins").select("user_id").eq("email", r.email).limit(1)).data?.length ? r.email : `rider.${r.phone}@riders.thebrewbox.app`;
      // Easy temporary password shown once to the owner, plus a one-time setup link. The rider taps the link, agrees to the
      // privacy notice and picks their own password; we never keep passwords (Supabase stores only a scrambled hash).
      const password = simplePass();
      const { data: cu, error: ce } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: r.full_name } });
      if (ce) return json(req, { error: /already/i.test(ce.message) ? "That email already has an account. Ask the rider for another email or leave it blank." : ce.message }, 409);
      const uid = cu.user!.id;
      // the live face photo becomes the rider's profile picture customers see on their delivery
      let photo_path: string | null = null;
      const dl = await db.storage.from("rider-kyc").download(r.selfie_path);
      if (dl.data) { const p = `riders/${uid}/${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}.jpg`; const up = await db.storage.from("rider-photos").upload(p, dl.data, { contentType: "image/jpeg", upsert: false }); if (!up.error) photo_path = p; }
      const { error: ie } = await db.from("admins").insert({ user_id: uid, email, name: r.full_name, role: "rider", perms: ["deliver"], active: true, must_change_password: true, created_by: me.user_id,
        phone: r.phone, vehicle: "Motorcycle", vehicle_model: r.vehicle_model, vehicle_color: r.vehicle_color, plate_no: r.plate_no, photo_path, application_id: r.id });
      if (ie) { await db.auth.admin.deleteUser(uid); throw ie; }
      await db.from("rider_applications").update({ status: "approved", reviewed_by: me.user_id, reviewed_at: now, review_note: note, rider_user_id: uid }).eq("id", r.id);
      const setup_url = await newSetupLink(db, uid, me.user_id, RIDER_SITE);
      return json(req, { ok: true, email, temp_password: password, setup_url, name: r.full_name, phone: r.phone });
    }

    // A rider forgot their password or never set it up: a new easy temporary password (shown once) and a new setup link.
    // new_password false = only a new link (e.g. right after the owner created the rider by hand).
    if (a === "reset_login" || a === "setup_link") {
      const q = db.from("admins").select("user_id, name, phone, email, role");
      const { data: t } = await (b.user_id ? q.eq("user_id", String(b.user_id)) : q.eq("email", clean(b.email, 120).toLowerCase())).maybeSingle();
      if (!t || t.role !== "rider") return json(req, { error: "That rider no longer exists." }, 404);
      let password: string | null = null;
      if (a === "reset_login") {
        password = simplePass();
        const { error } = await db.auth.admin.updateUserById(t.user_id, { password });
        if (error) throw error;
        await db.from("admins").update({ must_change_password: true }).eq("user_id", t.user_id);
      }
      const setup_url = await newSetupLink(db, t.user_id, me.user_id, RIDER_SITE);
      return json(req, { ok: true, email: t.email, phone: t.phone, name: t.name, temp_password: password, setup_url });
    }

    if (a === "reject") {
      const r = await app();
      if (!r || r.status !== "pending") return json(req, { error: "This application isn’t waiting for review." }, 409);
      await db.from("rider_applications").update({ status: "rejected", reviewed_by: me.user_id, reviewed_at: now, review_note: note }).eq("id", r.id);
      const texted = b.notify === false ? false : await sms(db, r.phone, `The Brew Box: Thank you for applying (${r.ref}). We can't approve your rider application right now.${note && b.share_note ? " Reason: " + note : ""}`);
      return json(req, { ok: true, texted });
    }

    if (a === "block") { // an application, or an existing rider (user_id): blocked for good on mobile, plate and name + birthdate
      const r = b.id ? await app() : null;
      let rider: any = null;
      const uid = String(b.user_id || r?.rider_user_id || "");
      if (uid) { const { data } = await db.from("admins").select("user_id, name, phone, plate_no, role, application_id").eq("user_id", uid).maybeSingle(); rider = data?.role === "rider" ? data : null; }
      if (!r && !rider) return json(req, { error: "Nothing to block." }, 404);
      if (rider) {
        const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("rider_id", rider.user_id).in("status", ["new", "preparing", "ready"]);
        if (count) return json(req, { error: `This rider still has ${count} active deliver${count === 1 ? "y" : "ies"}. Reassign them first, then block.` }, 409);
        await db.from("admins").update({ active: false, on_duty: false, blocked_at: now }).eq("user_id", rider.user_id);
        await db.auth.admin.updateUserById(rider.user_id, { ban_duration: "876000h" }); // signs them out everywhere and stops new sign-ins
        await db.from("push_subscriptions").delete().eq("rider_id", rider.user_id);
      }
      const src = r || (rider.application_id ? (await db.from("rider_applications").select("*").eq("id", rider.application_id).maybeSingle()).data : null);
      await db.from("rider_blocklist").insert({ phone: src?.phone || rider?.phone || null, plate_no: src?.plate_no || rider?.plate_no || null, full_name: src?.full_name || rider?.name || null, birthdate: src?.birthdate || null,
        reason: note, application_id: src?.id || null, rider_user_id: rider?.user_id || null, blocked_by: me.user_id });
      if (src) await db.from("rider_applications").update({ status: "blocked", reviewed_by: me.user_id, reviewed_at: now, review_note: note || src.review_note }).eq("id", src.id);
      return json(req, { ok: true });
    }

    if (a === "unblock") {
      const { data: bl } = await db.from("rider_blocklist").select("*").eq("id", Number(b.block_id)).maybeSingle();
      if (!bl) return json(req, { error: "Not found." }, 404);
      await db.from("rider_blocklist").delete().eq("id", bl.id);
      if (bl.rider_user_id) { await db.from("admins").update({ blocked_at: null }).eq("user_id", bl.rider_user_id); await db.auth.admin.updateUserById(bl.rider_user_id, { ban_duration: "none" }); }
      if (bl.application_id) await db.from("rider_applications").update({ status: "rejected", review_note: "Unblocked " + now.slice(0, 10) }).eq("id", bl.application_id).eq("status", "blocked");
      return json(req, { ok: true, note: bl.rider_user_id ? "Unblocked. The rider stays switched off — switch them back on in Team when you're ready." : "Unblocked. They can apply again." });
    }
    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
