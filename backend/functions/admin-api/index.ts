import { admin, json, cors, mayaBase, basic, paySettings, syncOrder, gatewayLookup, hitpayBase, hitpayGet, hitpayPaid } from "./shared.ts";
import { pushOrder, pushRider, emailTeam, metres, vapidKeys, pushStaff } from "./notify.ts";
import { mayaLookup, settleMayaTopup } from "./mayatopup.ts";
import { paymongoTopupLookup, settlePaymongoTopup } from "./pmtopup.ts";
import { PM_METHODS, pmKeyOk, pmLive, pmCheckKey, pmRegisterWebhook } from "./paymongo.ts";
const WEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/maya-webhook";
const XWEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/xendit-webhook";
const HWEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/hitpay-webhook";
const PWEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/paymongo-webhook";
const EVENTS = ["PAYMENT_SUCCESS", "PAYMENT_FAILED", "PAYMENT_EXPIRED", "PAYMENT_CANCELLED"];
const SHARED_SANDBOX_PK = "pk-Z0OSzLvIcOI2UIvDhdTGVVfRSSeiGStnceqwUE7n0Ah";
const SHARED_SANDBOX_SK = "sk-X8qolYjy62kIzEbr0QRK1h4b4KDVHaNcwMYk39jInSl";
const PURCHASE_PERMS = ["purchasing", "purchase_approve", "purchase_team"];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const mask = (k: string | null) => (k ? k.slice(0, 3) + "••••••••" + k.slice(-4) : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    let db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: meRow } = await db.from("admins").select("*").eq("user_id", u.user.id).maybeSingle();
    if (!meRow || meRow.active === false) return json(req, { error: "This account has no back-office access." }, 403);
    db = admin(u.user.id); // from here on, every change is credited to this person in the activity log
    const isOwner = meRow.role === "owner";

    const b = await req.json().catch(() => ({}));

    /* ---------- team (owner only) ---------- */
    if (String(b.action || "").startsWith("team_")) {
      if (!isOwner) return json(req, { error: "Only the owner can manage the team." }, 403);
      const PRESETS: Record<string, string[]> = {
        manager: ["orders", "backdate", "menu", "store", "customers", "exports"],
        cashier: ["orders"],
        marketing: ["customers", "exports"],
        rider: ["deliver"],
        purchaser: ["purchasing"],
      };
      const ALLOWED = ["orders", "backdate", "menu", "customers", "store", "exports", "purchasing", "purchase_approve", "sms", "insights", "data_feeds", "support", "void", "purchase_team"];
      // Riders get the delivery portal only; office roles never get the rider permission.
      // Purchasers get the purchasing page only: Buy (purchasing), and optionally Approve and Purchasing team lead.
      const cleanPerms = (role: string, perms: unknown) => {
        if (role === "rider") return ["deliver"];
        if (role === "purchaser") { const l = (Array.isArray(perms) ? perms.map(String) : []).filter((x) => PURCHASE_PERMS.includes(x)); return l.length ? [...new Set(l)] : ["purchasing"]; }
        const list = Array.isArray(perms) ? perms.map(String) : PRESETS[role] || [];
        return [...new Set(list.filter((x) => ALLOWED.includes(x)))];
      };
      const cleanRole = (r: unknown) => (["manager", "cashier", "marketing", "custom", "rider", "purchaser"].includes(String(r)) ? String(r) : "custom");
      const cleanPhone = (p: unknown) => { const d = String(p ?? "").replace(/[\s-]/g, ""); const n = d.startsWith("+63") ? "0" + d.slice(3) : d; return /^09\d{9}$/.test(n) ? n : null; };
      const tempPass = () => {
        const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
        const bytes = crypto.getRandomValues(new Uint8Array(14));
        let out = ""; for (const x of bytes) out += abc[x % abc.length];
        return out.slice(0, 5) + "-" + out.slice(5, 10) + "-" + out.slice(10);
      };
      const target = async (id: string) => {
        const { data } = await db.from("admins").select("*").eq("user_id", id).maybeSingle();
        if (!data) throw new Error("That team member no longer exists.");
        if (data.role === "owner") throw new Error("The owner account can’t be changed here.");
        return data;
      };

      if (b.action === "team_list") {
        const { data, error } = await db.from("admins").select("user_id,email,name,role,perms,active,must_change_password,created_at,phone,vehicle,vehicle_model,vehicle_color,plate_no").order("created_at");
        if (error) throw error;
        const out = [];
        for (const r of data || []) {
          const { data: au } = await db.auth.admin.getUserById(r.user_id);
          out.push({ ...r, last_sign_in_at: au?.user?.last_sign_in_at || null, me: r.user_id === u.user.id });
        }
        return json(req, { team: out, presets: PRESETS });
      }

      if (b.action === "team_create") {
        const email = String(b.email || "").trim().toLowerCase();
        const name = String(b.name || "").trim().slice(0, 60);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(req, { error: "Enter a valid email address." }, 422);
        if (!name) return json(req, { error: "Enter the person’s name." }, 422);
        const role = cleanRole(b.role), perms = cleanPerms(role, b.perms);
        if (!perms.length) return json(req, { error: "Tick at least one area this person can work on." }, 422);
        const { data: dupe } = await db.from("admins").select("user_id").eq("email", email).maybeSingle();
        if (dupe) return json(req, { error: "That email is already on the team." }, 409);
        const password = tempPass();
        const { data: cu, error: ce } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
        if (ce) return json(req, { error: /already/i.test(ce.message) ? "That email already has an account here. Use a different email for this staff login." : ce.message }, 409);
        const phone = cleanPhone(b.phone), vehicle = String(b.vehicle || "").trim().slice(0, 60) || null;
        if (role === "rider" && !phone) { await db.auth.admin.deleteUser(cu.user!.id); return json(req, { error: "Riders need a mobile number so customers can call them." }, 422); }
        const vx = (k: string, n: number) => String(b[k] || "").trim().slice(0, n) || null;
        const { error: ie } = await db.from("admins").insert({ user_id: cu.user!.id, email, name, role, perms, active: true, must_change_password: true, created_by: u.user.id, phone, vehicle, vehicle_model: vx("vehicle_model", 60), vehicle_color: vx("vehicle_color", 30), plate_no: vx("plate_no", 15) });
        if (ie) { await db.auth.admin.deleteUser(cu.user!.id); throw ie; }
        return json(req, { ok: true, email, temp_password: password });
      }

      if (b.action === "team_update") {
        const t = await target(String(b.user_id));
        const role = b.role ? cleanRole(b.role) : t.role;
        const perms = b.perms ? cleanPerms(role, b.perms) : t.perms;
        if (!perms.length) return json(req, { error: "Tick at least one area, or switch the person off instead." }, 422);
        const upd: Record<string, unknown> = { role, perms };
        if (typeof b.name === "string" && b.name.trim()) upd.name = b.name.trim().slice(0, 60);
        if (typeof b.active === "boolean") upd.active = b.active;
        if (b.phone !== undefined) { const ph = cleanPhone(b.phone); if (b.phone && !ph) return json(req, { error: "Enter a valid PH mobile number, e.g. 0917 123 4567." }, 422); upd.phone = ph; }
        if (b.vehicle !== undefined) upd.vehicle = String(b.vehicle || "").trim().slice(0, 60) || null;
        for (const [k, n] of [["vehicle_model", 60], ["vehicle_color", 30], ["plate_no", 15], ["rider_note", 300]] as [string, number][]) if (b[k] !== undefined) upd[k] = String(b[k] || "").trim().slice(0, n) || null;
        if (role === "rider" && !(upd.phone ?? t.phone)) return json(req, { error: "Riders need a mobile number." }, 422);
        if (role === "rider" && b.active === false) {
          const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("rider_id", t.user_id).in("status", ["new", "preparing", "ready"]);
          if (count) return json(req, { error: `This rider still has ${count} active deliver${count === 1 ? "y" : "ies"}. Reassign them first.` }, 409);
        }
        const { error } = await db.from("admins").update(upd).eq("user_id", t.user_id);
        if (error) throw error;
        return json(req, { ok: true });
      }

      if (b.action === "team_photo") { // the owner uploads a rider's profile photo (shown to customers on their delivery)
        const t = await target(String(b.user_id));
        if (t.role !== "rider") return json(req, { error: "Photos are for riders." }, 422);
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ""));
        if (!m) return json(req, { error: "Please choose a JPG, PNG or WebP photo." }, 422);
        const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
        if (bytes.length > 2 * 1024 * 1024) return json(req, { error: "That photo is too big. Please use one under 2 MB." }, 413);
        const ext = m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg";
        const path = `riders/${t.user_id}/${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}.${ext}`;
        const up = await db.storage.from("rider-photos").upload(path, bytes, { contentType: m[1], upsert: false });
        if (up.error) throw up.error;
        if (t.photo_path) await db.storage.from("rider-photos").remove([t.photo_path]);
        await db.from("admins").update({ photo_path: path }).eq("user_id", t.user_id);
        return json(req, { ok: true, photo: `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/rider-photos/${path}` });
      }

      if (b.action === "team_review_hide") { // hide (or show again) one customer comment about a rider; the stars still count
        const { error } = await db.from("delivery_ratings").update({ hidden: b.hidden !== false }).eq("order_id", String(b.order_id || ""));
        if (error) throw error;
        return json(req, { ok: true });
      }

      if (b.action === "team_reset") {
        const t = await target(String(b.user_id));
        const password = tempPass();
        const { error } = await db.auth.admin.updateUserById(t.user_id, { password });
        if (error) throw error;
        await db.from("admins").update({ must_change_password: true }).eq("user_id", t.user_id);
        return json(req, { ok: true, email: t.email, temp_password: password });
      }

      if (b.action === "team_remove") {
        const t = await target(String(b.user_id));
        const { error } = await db.from("admins").delete().eq("user_id", t.user_id);
        if (error) throw error;
        await db.auth.admin.deleteUser(t.user_id);
        return json(req, { ok: true });
      }
      return json(req, { error: "Unknown action" }, 400);
    }



    /* ---------- purchasing team (purchasing page → TEAM): the Owner, or a purchasing team lead the Owner picked ---------- */
    // The lead adds purchaser logins and switches Buy / Approve on other staff. Only the Owner gives or takes "Team lead",
    // hands over the Owner's approval (purchase_delegate_set), and nobody changes the Owner or their own access here.
    if (String(b.action || "").startsWith("pteam_")) {
      const perms0: string[] = Array.isArray(meRow.perms) ? meRow.perms : [];
      const lead = isOwner || perms0.includes("purchase_team");
      if (!lead) return json(req, { error: "Only the Owner or the purchasing team lead can manage the purchasing team." }, 403);
      const tempPass = () => {
        const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
        const bytes = crypto.getRandomValues(new Uint8Array(14));
        let out = ""; for (const x of bytes) out += abc[x % abc.length];
        return out.slice(0, 5) + "-" + out.slice(5, 10) + "-" + out.slice(10);
      };
      const flags = (p: string[]) => ({ buy: p.includes("purchasing"), approve: p.includes("purchase_approve"), lead: p.includes("purchase_team") });

      if (b.action === "pteam_list") {
        const { data, error } = await db.from("admins").select("user_id,email,name,role,perms,active,must_change_password,created_at,erp_user").neq("role", "rider").order("created_at");
        if (error) throw error;
        const { data: dl } = await db.from("purchase_delegates").select("user_id,until,note,set_at");
        const out = (data || []).map((r: any) => ({ user_id: r.user_id, email: r.erp_user ? "" : r.email, from_erp: !!r.erp_user, name: r.name, role: r.role, active: r.active !== false,
          new_login: !!r.must_change_password, owner: r.role === "owner", me: r.user_id === u.user.id, ...flags(r.perms || []),
          delegate: (dl || []).find((d: any) => d.user_id === r.user_id) || null }));
        return json(req, { team: out, me: { owner: isOwner, lead } });
      }

      if (b.action === "pteam_create") {
        const email = String(b.email || "").trim().toLowerCase();
        const name = String(b.name || "").trim().slice(0, 60);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json(req, { error: "Enter a valid email address." }, 422);
        if (!name) return json(req, { error: "Enter the person’s name." }, 422);
        const perms = ["purchasing"]; if (b.approve === true) perms.push("purchase_approve");
        if (b.lead === true) { if (!isOwner) return json(req, { error: "Only the Owner can make someone team lead." }, 403); perms.push("purchase_team"); }
        const { data: dupe } = await db.from("admins").select("user_id").eq("email", email).maybeSingle();
        if (dupe) return json(req, { error: "That email is already on the team. Find the person in the list and switch on Buy or Approve instead." }, 409);
        const password = tempPass();
        const { data: cu, error: ce } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
        if (ce) return json(req, { error: /already/i.test(ce.message) ? "That email already has an account here. Use a different email for this purchasing login." : ce.message }, 409);
        const { error: ie } = await db.from("admins").insert({ user_id: cu.user!.id, email, name, role: "purchaser", perms, active: true, must_change_password: true, created_by: u.user.id });
        if (ie) { await db.auth.admin.deleteUser(cu.user!.id); throw ie; }
        return json(req, { ok: true, email, temp_password: password });
      }

      if (b.action === "pteam_set") { // {user_id, buy?, approve?, lead?, active?}
        const { data: t } = await db.from("admins").select("*").eq("user_id", String(b.user_id || "")).maybeSingle();
        if (!t) return json(req, { error: "That team member no longer exists." }, 404);
        if (t.role === "owner") return json(req, { error: "The Owner always has everything." }, 422);
        if (t.role === "rider") return json(req, { error: "Riders can’t be on the purchasing team." }, 422);
        if (t.user_id === u.user.id) return json(req, { error: "You can’t change your own purchasing access. Ask the Owner." }, 403);
        // A login the ERP made follows the Commissary for Buy, Approve and on/off. Only team lead is set here.
        if (t.erp_user && (b.buy !== undefined || b.approve !== undefined || b.active !== undefined)) return json(req, { error: "This person’s purchasing comes from the ERP. Change it in Commissary → User Management → Purchasing team." }, 422);
        let perms: string[] = Array.isArray(t.perms) ? t.perms.slice() : [];
        const setP = (p: string, on: unknown) => { if (on === true && !perms.includes(p)) perms.push(p); if (on === false) perms = perms.filter((x) => x !== p); };
        if (b.lead !== undefined || perms.includes("purchase_team")) {
          if (!isOwner && b.lead !== undefined) return json(req, { error: "Only the Owner can make someone team lead, or take it away." }, 403);
          if (!isOwner && perms.includes("purchase_team")) return json(req, { error: "Only the Owner can change another team lead." }, 403);
        }
        setP("purchasing", b.buy); setP("purchase_approve", b.approve); setP("purchase_team", b.lead);
        const upd: Record<string, unknown> = {};
        if (!same(perms, t.perms || [])) {
          if (!perms.length) return json(req, { error: t.role === "purchaser" ? "A purchaser needs Buy or Approve. Switch the login off instead." : "This person would have no areas left. Change them in the back office Team instead." }, 422);
          upd.perms = perms;
        }
        if (typeof b.active === "boolean" && b.active !== (t.active !== false)) {
          if (t.role !== "purchaser" && !isOwner) return json(req, { error: "Only the Owner can switch this login on or off (back office → Team)." }, 403);
          upd.active = b.active;
        }
        if (!Object.keys(upd).length) return json(req, { ok: true, unchanged: true });
        const { error } = await db.from("admins").update(upd).eq("user_id", t.user_id);
        if (error) throw error;
        // An approver who loses Approve, or is switched off, can't keep the Owner's step either.
        if ((upd.perms && !perms.includes("purchase_approve")) || upd.active === false) await db.from("purchase_delegates").delete().eq("user_id", t.user_id);
        return json(req, { ok: true });
      }

      if (b.action === "pteam_reset") { // a new temporary password for a purchaser login (other staff: back office → Team)
        const { data: t } = await db.from("admins").select("*").eq("user_id", String(b.user_id || "")).maybeSingle();
        if (!t) return json(req, { error: "That team member no longer exists." }, 404);
        if (t.role !== "purchaser") return json(req, { error: "Only purchaser logins are reset here. Use the back office Team for other staff." }, 422);
        if (t.erp_user) return json(req, { error: "This person signs in through the ERP, so there is no password to reset here." }, 422);
        if (t.user_id === u.user.id) return json(req, { error: "Change your own password from the sign-in screen." }, 422);
        if (!isOwner && (t.perms || []).includes("purchase_team")) return json(req, { error: "Only the Owner can reset another team lead." }, 403);
        const password = tempPass();
        const { error } = await db.auth.admin.updateUserById(t.user_id, { password });
        if (error) throw error;
        await db.from("admins").update({ must_change_password: true }).eq("user_id", t.user_id);
        return json(req, { ok: true, email: t.email, temp_password: password });
      }
      return json(req, { error: "Unknown action" }, 400);
    }

    /* ---------- riders list for assigning deliveries (anyone who manages orders) ---------- */
    if (b.action === "riders") {
      const canWork = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("orders"));
      if (!canWork) return json(req, { error: "You don’t have access to orders." }, 403);
      const { data: rs } = await db.from("admins").select("user_id, name, phone, vehicle, active, last_seen_at, on_duty, duty_at, duty_lat, duty_lng, call_key, vehicle_model, vehicle_color, plate_no, photo_path, rider_note, created_at").eq("role", "rider").order("name");
      const { data: rates } = (rs || []).length ? await db.from("delivery_ratings").select("rider_id, stars").in("rider_id", (rs || []).map((r: any) => r.user_id)).limit(5000) : { data: [] };
      const { data: st } = await db.from("store_settings").select("store_lat, store_lng").limit(1).maybeSingle();
      const ids = (rs || []).map((r: any) => r.user_id);
      const { data: act } = ids.length ? await db.from("orders").select("rider_id, ref, out_at").in("rider_id", ids).in("status", ["new", "preparing", "ready"]) : { data: [] };
      const { data: tr } = ids.length ? await db.from("delivery_tracks").select("rider_id, rider_at").in("rider_id", ids).is("ended_at", null) : { data: [] };
      return json(req, { riders: (rs || []).map((r: any) => {
        const mine = (act || []).filter((x: any) => x.rider_id === r.user_id);
        const last = (tr || []).filter((x: any) => x.rider_id === r.user_id && x.rider_at).map((x: any) => x.rider_at).sort().pop() || null;
        return { id: r.user_id, name: r.name, phone: r.phone, vehicle: r.vehicle, active: r.active !== false, deliveries: mine.length, on_the_way: mine.filter((x: any) => x.out_at).length, refs: mine.map((x: any) => x.ref), last_location_at: last,
          on_duty: !!r.on_duty && !!r.duty_at && Date.parse(r.duty_at) > Date.now() - 15 * 60e3, duty_at: r.duty_at, call_key: r.active !== false ? r.call_key : null,
          from_store_m: r.on_duty && r.duty_lat != null && st?.store_lat != null ? Math.round(metres(r.duty_lat, r.duty_lng, st.store_lat, st.store_lng)) : null,
          note: isOwner ? r.rider_note : undefined, since: r.created_at,
          model: r.vehicle_model, color: r.vehicle_color, plate: r.plate_no, photo: r.photo_path ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/rider-photos/${r.photo_path}` : null,
          ...(() => { const mine2 = (rates || []).filter((x: any) => x.rider_id === r.user_id); return { ratings: mine2.length, rating: mine2.length ? Math.round(mine2.reduce((t: number, x: any) => t + x.stars, 0) / mine2.length * 10) / 10 : null }; })() };
      }) });
    }

    /* ---------- new-order alerts on this staff phone (works with the back office closed) ---------- */
    if (b.action === "push_key") return json(req, { key: (await vapidKeys(db)).pub });
    if (b.action === "push_subscribe" || b.action === "push_off" || b.action === "push_test") {
      const canOrders = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("orders"));
      if (!canOrders) return json(req, { error: "Order alerts are for the team that handles orders." }, 403);
      const s = b.sub || {};
      const endpoint = String(s.endpoint || ""), p256dh = String(s.keys?.p256dh || ""), auth = String(s.keys?.auth || "");
      if (b.action === "push_off") { if (endpoint) await db.from("push_subscriptions").delete().eq("endpoint", endpoint).eq("staff_id", meRow.user_id); return json(req, { ok: true }); }
      if (b.action === "push_test") {
        const n = await pushStaff(db, [meRow.user_id], { title: "🔔 Test alert — The Brew Box", body: "This is how a new order will ring on this phone. Tap to open the back office.", url: "/admin.html#orders", tag: "neworder-test" });
        return json(req, n ? { ok: true, phones: n } : { error: "No phone of yours is set up for alerts yet. Tap Turn on order alerts first." }, n ? 200 : 409);
      }
      if (!/^https:\/\/[^\s]{10,900}$/.test(endpoint) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) return json(req, { error: "This phone can’t receive notifications." }, 422);
      const { error } = await db.from("push_subscriptions").upsert({ staff_id: meRow.user_id, rider_id: null, order_id: null, endpoint, p256dh, auth, last_error: null }, { onConflict: "endpoint" });
      if (error) return json(req, { error: error.message }, 400);
      const { count } = await db.from("push_subscriptions").select("id", { count: "exact", head: true }).not("staff_id", "is", null);
      return json(req, { ok: true, team_phones: count || 0 });
    }

    /* ---------- team adds (or removes) extra take-out containers on an open order ---------- */
    if (b.action === "order_containers") {
      const canWork = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("orders"));
      if (!canWork) return json(req, { error: "You don’t have access to orders." }, 403);
      const { data: o } = await db.from("orders").select("id, ref, status, payment_status, items, subtotal, delivery_fee, total, container_fee").eq("id", String(b.order_id || "")).maybeSingle();
      if (!o) return json(req, { error: "Order not found." }, 404);
      if (["completed", "cancelled"].includes(o.status)) return json(req, { error: "This order is already " + o.status + "." }, 409);
      if (o.payment_status === "pending") return json(req, { error: "The customer is paying online right now. Add containers after the payment finishes." }, 409);
      if (o.payment_status === "refunded") return json(req, { error: "This order was refunded." }, 409);
      const want = new Map<number, number>();
      for (const l of Array.isArray(b.lines) ? b.lines.slice(0, 10) : []) {
        const cid = Number(l?.container_id), q = Math.max(0, Math.min(20, parseInt(l?.qty) || 0));
        if (Number.isInteger(cid) && q) want.set(cid, (want.get(cid) || 0) + q);
      }
      const { data: cons } = want.size ? await db.from("containers").select("id,name,price,image_path").in("id", [...want.keys()]).eq("active", true) : { data: [] as any[] };
      const kept = (Array.isArray(o.items) ? o.items : []).filter((l: any) => !(l?.kind === "container" && l?.source === "team"));
      const by = meRow.name || "Team";
      const added = (cons || []).map((c: any) => ({ kind: "container", id: "container-" + c.id, container_id: c.id, name: c.name, img: c.image_path, qty: want.get(c.id)!, unit: c.price, total: c.price * want.get(c.id)!, source: "team", by }));
      const items = [...kept, ...added];
      const container_fee = items.filter((l: any) => l?.kind === "container").reduce((t: number, l: any) => t + (Number(l.total) || 0), 0);
      const full = (Number(o.subtotal) || 0) + (Number(o.delivery_fee) || 0) + container_fee;
      // Not paid yet: the new total is what the customer pays. Already paid: keep the paid total and show the balance to collect.
      const upd: Record<string, unknown> = o.payment_status === "paid"
        ? { items, container_fee, container_due: Math.max(0, full - o.total) }
        : { items, container_fee, total: full, container_due: 0 };
      const { data: u, error } = await db.from("orders").update(upd).eq("id", o.id).select("id, ref, items, total, container_fee, container_due, payment_status").single();
      if (error) return json(req, { error: error.message }, 400);
      return json(req, { ok: true, order: u });
    }

    /* ---------- one tap: a dine-in order becomes take-out (containers added by the item rules) ---------- */
    if (b.action === "order_to_takeout") {
      const canWork = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("orders"));
      if (!canWork) return json(req, { error: "You don’t have access to orders." }, 403);
      const { data: o } = await db.from("orders").select("id, ref, status, order_type, payment_status, items, subtotal, delivery_fee, total, notes").eq("id", String(b.order_id || "")).maybeSingle();
      if (!o) return json(req, { error: "Order not found." }, 404);
      if (o.order_type !== "dine_in") return json(req, { error: "This order is already " + (o.order_type === "delivery" ? "a delivery" : "take-out") + "." }, 409);
      if (o.status === "cancelled" || o.status === "completed") return json(req, { error: "This order is already " + o.status + "." }, 409);
      if (o.payment_status === "pending") return json(req, { error: "The customer is paying online right now. Try again once the payment finishes." }, 409);
      if (o.payment_status === "refunded") return json(req, { error: "This order was refunded." }, 409);
      const lines: any[] = Array.isArray(o.items) ? o.items : [];
      const food = lines.filter((l: any) => l?.kind !== "container");
      const ids = [...new Set(food.map((l: any) => String(l.id)))];
      const { data: prods } = ids.length ? await db.from("products").select("id, containers").in("id", ids) : { data: [] as any[] };
      const pc = new Map((prods || []).map((p: any) => [String(p.id), p.containers]));
      const need = new Map<number, { qty: number; for: string[] }>();
      for (const l of food) {
        for (const c of Array.isArray(pc.get(String(l.id))) ? pc.get(String(l.id)) : []) {
          const cid = Number(c?.id), q = Math.max(0, Math.min(5, parseInt(c?.qty) || 0));
          if (!Number.isInteger(cid) || !q) continue;
          const e = need.get(cid) || { qty: 0, for: [] as string[] };
          e.qty += q * (Number(l.qty) || 1); if (!e.for.includes(l.name)) e.for.push(l.name); need.set(cid, e);
        }
      }
      const { data: cons } = need.size ? await db.from("containers").select("id,name,price,image_path").in("id", [...need.keys()]).eq("active", true) : { data: [] as any[] };
      const auto = (cons || []).map((c: any) => { const e = need.get(c.id)!; return { kind: "container", id: "container-" + c.id, container_id: c.id, name: c.name, img: c.image_path, for: e.for.slice(0, 6), qty: e.qty, unit: c.price, total: c.price * e.qty, source: "auto" }; });
      const items = [...food, ...lines.filter((l: any) => l?.kind === "container" && l?.source === "team"), ...auto];
      const container_fee = items.filter((l: any) => l?.kind === "container").reduce((t: number, l: any) => t + (Number(l.total) || 0), 0);
      const full = (Number(o.subtotal) || 0) + (Number(o.delivery_fee) || 0) + container_fee;
      const by = meRow.name || "Team";
      // Not paid yet: the new total is what the customer pays. Already paid: keep the paid total and show the balance to collect.
      const upd: Record<string, unknown> = { order_type: "take_out", table_no: null, items, container_fee, converted_at: new Date().toISOString(), converted_by: by,
        ...(o.payment_status === "paid" ? { container_due: Math.max(0, full - o.total) } : { total: full, container_due: 0 }) };
      const { data: u, error } = await db.from("orders").update(upd).eq("id", o.id).eq("order_type", "dine_in").select("id, ref, order_type, table_no, items, total, container_fee, container_due, payment_status, converted_at, converted_by").single();
      if (error || !u) return json(req, { error: error?.message || "Someone changed this order just now. Refresh and try again." }, 409);
      return json(req, { ok: true, order: u, added: auto.map((x: any) => ({ name: x.name, qty: x.qty, total: x.total })) });
    }

    /* ---------- ring a rider's phone (the store is calling in the app) ---------- */
    if (b.action === "ring_rider") {
      const canWork = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("orders"));
      if (!canWork) return json(req, { error: "You don’t have access to orders." }, 403);
      const { data: r } = await db.from("admins").select("user_id, active").eq("user_id", String(b.id || "")).eq("role", "rider").maybeSingle();
      if (!r || r.active === false) return json(req, { error: "Rider not found." }, 404);
      const n = await pushRider(db, r.user_id, { title: "📞 The Brew Box is calling", body: "Open the rider app to answer the store.", url: "/rider.html#call", tag: "call-store" });
      return json(req, { ok: true, pushed: n });
    }

    /* ---------- tell the customer's phone (push) about their order ---------- */
    if (b.action === "order_notify") {
      const canWork = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("orders"));
      if (!canWork) return json(req, { error: "You don’t have access to orders." }, 403);
      const { data: o } = await db.from("orders").select("id, ref, status, customer_name, order_type, table_no, access_token, rider_id, delivery_address").eq("ref", String(b.ref || "")).maybeSingle();
      if (!o) return json(req, { error: "Order not found." }, 404);
      const first = String(o.customer_name || "").split(" ")[0];
      const url = `/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}`;
      const kind = String(b.kind || "");
      if (kind === "assigned") { // new delivery for the rider + a heads-up for the customer
        if (!o.rider_id) return json(req, { error: "No rider on this order." }, 409);
        const { data: rd } = await db.from("admins").select("name").eq("user_id", o.rider_id).maybeSingle();
        const toRider = await pushRider(db, o.rider_id, { title: "🛵 New delivery " + o.ref, body: `${first} · ${String(o.delivery_address || "").slice(0, 80)}`, url: `/rider.html#${o.ref}`, tag: "job-" + o.ref });
        const toCust = await pushOrder(db, o.id, { title: "🛵 Your rider is " + String(rd?.name || "assigned").split(" ")[0], body: `They’ll pick up ${o.ref} when it’s ready. You can chat with them on your order page.`, url, tag: "asg-" + o.ref });
        return json(req, { ok: true, delivered: toRider, customer: toCust });
      }
      const msg = kind === "ready" && o.order_type === "delivery" ? { title: "📦 Your order is packed", body: `${o.ref} is ready and waiting for your rider. You can follow them live once they leave.`, url, tag: "packed-" + o.ref }
        : kind === "ready" ? { title: "Your order is ready! ☕", body: `${first}, ${o.ref} is ready${o.order_type === "dine_in" ? (o.table_no ? ` — we’ll bring it to table ${o.table_no}` : " — we’ll call your name") : " for pickup at the counter"}.`, url, tag: "ready-" + o.ref }
        : kind === "preparing" ? { title: "We’re preparing your order", body: `${o.ref} is being made now.`, url, tag: "prep-" + o.ref }
        : kind === "message" ? { title: "The Brew Box replied", body: String(b.text || "You have a new message about your order.").slice(0, 120), url: url + "#chat", tag: "msg-" + o.ref }
        : null;
      if (!msg) return json(req, { error: "Unknown notification." }, 400);
      const delivered = await pushOrder(db, o.id, msg);
      return json(req, { ok: true, delivered });
    }

    /* ---------- email settings (owner only) ---------- */
    if (b.action === "get_email" || b.action === "save_email" || b.action === "test_email") {
      if (!isOwner) return json(req, { error: "Only the owner can change email settings." }, 403);
      if (b.action === "save_email") {
        const key = String(b.resend_api_key || "").trim(), to = String(b.notify_email || "").trim().toLowerCase();
        if (key && !/^re_[A-Za-z0-9_]{20,}$/.test(key)) return json(req, { error: "A Resend API key starts with re_ — copy the whole key." }, 422);
        if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return json(req, { error: "Enter a valid email address." }, 422);
        const upd: Record<string, unknown> = {}; if (key) upd.resend_api_key = key; if (to) upd.notify_email = to;
        if (Object.keys(upd).length) { const { error } = await db.from("payment_settings").update(upd).eq("id", 1); if (error) throw error; }
      }
      if (b.action === "test_email") {
        const r = await emailTeam(db, "Test email from your Brew Box website", [["What", "If you can read this, order messages, receipts and Help requests will reach this inbox."], ["Sent", new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila" })]]);
        if (!r.sent) return json(req, { error: r.reason === "no_key" ? "Paste your Resend API key first." : "Resend refused: " + r.reason + ". With a new Resend account, emails can only go to the email you signed up with until you add your own domain." }, 422);
      }
      const { data } = await db.from("payment_settings").select("resend_api_key, notify_email").eq("id", 1).single();
      return json(req, { has_key: !!data?.resend_api_key, key_masked: data?.resend_api_key ? data.resend_api_key.slice(0, 3) + "••••••••" + data.resend_api_key.slice(-4) : null, notify_email: data?.notify_email || "coreteambrewcore@gmail.com", tested: b.action === "test_email" });
    }

    /* ---------- verified accounts: Semaphore SMS key + anti-fraud switches (owner only) ---------- */
    if (b.action === "get_sms" || b.action === "save_sms" || b.action === "test_sms" || b.action === "test_code_email") {
      if (!isOwner) return json(req, { error: "Only the owner can change verified-account settings." }, 403);
      const { data: cur } = await db.from("payment_settings").select("semaphore_api_key, semaphore_sender, resend_api_key, resend_from").eq("id", 1).single();
      const { data: cst } = await db.from("store_settings").select("require_account, require_email_verified, require_phone_verified").eq("id", 1).single();
      let smsNote: string | null = null;
      if (b.action === "save_sms") {
        const upd: Record<string, unknown> = {};
        const key = String(b.api_key || "").trim(), sender = b.sender === undefined ? undefined : String(b.sender || "").trim();
        if (key) { if (!/^[A-Za-z0-9]{20,64}$/.test(key)) return json(req, { error: "That doesn’t look like a Semaphore API key — copy it again from semaphore.co → Account → API." }, 422); upd.semaphore_api_key = key; }
        if (sender !== undefined) { if (sender && !/^[A-Za-z0-9 ]{3,11}$/.test(sender)) return json(req, { error: "Sender names are 3–11 letters or numbers." }, 422); upd.semaphore_sender = sender || null; }
        if (typeof b.resend_from === "string") { // sender for code emails, from a domain verified in Resend
          const f = b.resend_from.trim().slice(0, 120);
          if (f && !/^([^<>@]{1,60}<[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+>|[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+)$/.test(f)) return json(req, { error: "Type the sender like: The Brew Box <codes@yourdomain.com>" }, 422);
          if (/@resend\.dev>?$/i.test(f)) return json(req, { error: "Use an address on your own domain verified in Resend, not resend.dev." }, 422);
          upd.resend_from = f || null;
        }
        if (Object.keys(upd).length) { const { error } = await db.from("payment_settings").update(upd).eq("id", 1); if (error) throw error; }
        const st: Record<string, unknown> = {};
        // which codes a customer must enter before any order: email (Resend) and/or text (Semaphore). At least one when required.
        const want = {
          require: typeof b.require === "boolean" ? b.require : !!cst?.require_account,
          email: typeof b.require_email === "boolean" ? b.require_email : !!cst?.require_email_verified,
          phone: typeof b.require_phone === "boolean" ? b.require_phone : cst?.require_phone_verified !== false,
        };
        if (want.require && !want.email && !want.phone) return json(req, { error: "Pick at least one: email code or text code." }, 422);
        if (want.require && want.phone && !(key || cur?.semaphore_api_key)) return json(req, { error: "Add your Semaphore key and send a test text first — customers need text codes to verify." }, 409);
        if (want.require && want.email && !cur?.resend_api_key) return json(req, { error: "Set up your Resend email first (Team email alerts above)." }, 409);
        if (typeof b.require === "boolean") st.require_account = b.require;
        if (typeof b.require_email === "boolean") st.require_email_verified = b.require_email;
        if (typeof b.require_phone === "boolean") st.require_phone_verified = b.require_phone;
        if (Object.keys(st).length) { const { error } = await db.from("store_settings").update(st).eq("id", 1); if (error) throw error; }
      }
      if (b.action === "test_code_email") { // a sample security-code email, so the owner sees what customers get
        const to = String(b.to || "").trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json(req, { error: "Type the email to send the test to." }, 422);
        if (!cur?.resend_api_key) return json(req, { error: "Set up your Resend email first (Team email alerts above)." }, 409);
        const from = cur.resend_from || "The Brew Box <onboarding@resend.dev>";
        const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + cur.resend_api_key, "Content-Type": "application/json" },
          body: JSON.stringify({ from, to: [to], subject: "Your Brew Box code: 123456 (test)", text: "This is a test from your back office. Customers get a 6-digit code like 123456 that expires in 10 minutes.",
            html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#2E2418"><p>This is a test from your back office.</p><p>Customers get a code like</p><p style="font-size:34px;font-weight:bold;letter-spacing:8px;color:#182D09">123456</p><p>It expires in 10 minutes.</p></div>` }) });
        const out = await r.text();
        if (!r.ok) return json(req, { error: /only send testing emails|verify a domain/i.test(out) ? "Resend can only email your own inbox until your domain is verified in Resend. Add the domain, then save its sender address here." : "Resend refused: " + out.slice(0, 200) }, 422);
      }
      if (b.action === "test_sms") {
        const to = String(b.to || "").replace(/[\s-]/g, "").replace(/^\+63/, "0");
        if (!/^09\d{9}$/.test(to)) return json(req, { error: "Type the mobile number to send the test to." }, 422);
        if (!cur?.semaphore_api_key) return json(req, { error: "Save your Semaphore key first." }, 422);
        const f = new FormData(); f.set("apikey", cur.semaphore_api_key); f.set("number", to); f.set("message", "The Brew Box: test text from your back office. Verified accounts are ready.");
        if (cur.semaphore_sender) f.set("sendername", cur.semaphore_sender);
        let r = await fetch("https://api.semaphore.co/api/v4/messages", { method: "POST", body: f });
        let out = await r.text();
        let fromDefault = false;
        if (cur.semaphore_sender && /sendername/i.test(out.slice(0, 300))) { // sender name not approved yet: same as customer codes, use Semaphore's default sender
          f.delete("sendername"); fromDefault = true;
          r = await fetch("https://api.semaphore.co/api/v4/messages", { method: "POST", body: f });
          out = await r.text();
        }
        if (!r.ok || /error|invalid/i.test(out.slice(0, 200))) return json(req, { error: "Semaphore refused: " + out.slice(0, 200) }, 422);
        if (fromDefault) smsNote = "Sent from Semaphore’s default sender, because your sender name " + cur.semaphore_sender + " isn’t approved yet. Customer codes do the same.";
      }
      const { data: p2 } = await db.from("payment_settings").select("semaphore_api_key, semaphore_sender, resend_api_key, resend_from").eq("id", 1).single();
      const { data: s2 } = await db.from("store_settings").select("require_account, require_email_verified, require_phone_verified").eq("id", 1).single();
      return json(req, { note: smsNote, has_key: !!p2?.semaphore_api_key, key_masked: p2?.semaphore_api_key ? mask(p2.semaphore_api_key) : null, sender: p2?.semaphore_sender || null,
        has_email: !!p2?.resend_api_key, resend_from: p2?.resend_from || null,
        require: !!s2?.require_account, require_email: !!s2?.require_email_verified, require_phone: s2?.require_phone_verified !== false });
    }

    /* ---------- TBB Wallet: Owner and staff with "Customers & points" can look; only the Owner changes anything ---------- */
    if (String(b.action || "").startsWith("wallet_")) {
      const canSee = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("customers"));
      if (!canSee) return json(req, { error: "You don’t have access to the TBB Wallet." }, 403);
      const W = async (p: Record<string, unknown>) => {
        const { data, error } = await db.rpc("wallet_admin", { p: { ...p, by: u.user.id } });
        if (error) throw new Error(error.message);
        return data as Record<string, any>;
      };
      const uuidOk = (x: unknown) => /^[0-9a-f-]{36}$/i.test(String(x || ""));
      if (b.action === "wallet_overview") {
        const from = b.from ? new Date(String(b.from)) : null, to = b.to ? new Date(String(b.to)) : null;
        if ((from && isNaN(+from)) || (to && isNaN(+to))) return json(req, { error: "Pick a valid date range." }, 422);
        return json(req, { ...(await W({ action: "overview", from: from?.toISOString(), to: to?.toISOString() })), owner: isOwner });
      }
      if (b.action === "wallet_ledger") {
        return json(req, await W({ action: "ledger", customer_id: uuidOk(b.customer_id) ? b.customer_id : undefined,
          q: String(b.q || "").replace(/[%_\\]/g, " ").trim().slice(0, 40) || undefined, limit: Math.min(Number(b.limit) || 200, 1000) }));
      }
      if (!isOwner) return json(req, { error: "Only the owner can change the TBB Wallet." }, 403);
      if (b.action === "wallet_adjust") {
        if (!uuidOk(b.customer_id)) return json(req, { error: "Pick a customer." }, 422);
        const r = await W({ action: "adjust", customer_id: b.customer_id, amount: Math.round(Number(b.amount)), reason: String(b.reason || "").slice(0, 200) });
        if (r.error === "need_reason") return json(req, { error: "Write the reason (at least 5 letters). It stays on the customer’s wallet history." }, 422);
        if (r.error === "insufficient") return json(req, { error: `That would take the balance below ₱0. The balance is ₱${r.balance}.` }, 422);
        if (r.error) return json(req, { error: "Enter an amount between −₱50,000 and ₱50,000 (not ₱0)." }, 422);
        return json(req, r);
      }
      if (b.action === "wallet_review") { // a top-up HitPay paid with a different amount: add what HitPay received, or reject (money is then yours to sort out in HitPay)
        if (!uuidOk(b.id) || !["credit", "reject"].includes(String(b.decision))) return json(req, { error: "Pick add or reject." }, 422);
        const r = await W({ action: "review_topup", id: b.id, decision: b.decision, note: String(b.note || "").slice(0, 300) });
        if (r.error === "not_held") return json(req, { error: "That top-up was already decided." }, 409);
        return json(req, r);
      }
      if (b.action === "wallet_answer") {
        if (!uuidOk(b.id)) return json(req, { error: "Pick a request." }, 422);
        return json(req, await W({ action: "answer_request", id: b.id, note: String(b.note || "").slice(0, 500) }));
      }
      if (b.action === "wallet_pin_reset") {
        if (!uuidOk(b.customer_id)) return json(req, { error: "Pick a customer." }, 422);
        return json(req, await W({ action: "pin_reset", customer_id: b.customer_id }));
      }
      if (b.action === "wallet_settings") {
        const set: Record<string, unknown> = {};
        if (typeof b.set?.enabled === "boolean") set.enabled = b.set.enabled;
        if (Array.isArray(b.set?.amounts)) set.amounts = [...new Set(b.set.amounts.map((x: unknown) => Math.round(Number(x))).filter((x: number) => Number.isFinite(x)))];
        for (const k of ["max_balance", "daily_load", "first_day_load", "pin_over", "alert_topups", "alert_minutes", "alert_spend_day"]) {
          if (b.set?.[k] !== undefined && b.set?.[k] !== "") set[k] = Math.round(Number(b.set[k]));
        }
        try { return json(req, await W({ action: "settings", set })); }
        catch { return json(req, { error: "Check the numbers: top-ups ₱100 to ₱50,000 (up to 8), balance cap ₱500 to ₱100,000, daily and first-day limits at least ₱300." }, 422); }
      }
      if (b.action === "wallet_settle") { // a top-up the provider shows paid that never reached the wallet (missed webhook): ask again, then the usual rules apply
        const ref = String(b.ref || "").slice(0, 30);
        const { data: tp } = await db.from("wallet_topups").select("ref, amount, status, gateway, hitpay_request_id, paymongo_session_id").eq("ref", ref).maybeSingle();
        if (!tp || tp.status !== "pending") return json(req, { error: "That top-up isn’t waiting." }, 409);
        const ps = await paySettings(db);
        if (tp.gateway === "paymongo") {
          const m = await paymongoTopupLookup(ps, tp);
          if (m.status !== "paid") return json(req, { error: "PayMongo doesn’t show this top-up as paid." }, 409);
          return json(req, await settlePaymongoTopup(db, ps, tp));
        }
        if (tp.gateway === "maya") {
          const m = await mayaLookup(ps, tp.ref);
          if (m.status !== "paid") return json(req, { error: "Maya doesn’t show this top-up as paid." }, 409);
          return json(req, await settleMayaTopup(db, ps, tp.ref));
        }
        if (!tp.hitpay_request_id) return json(req, { error: "That top-up isn’t waiting." }, 409);
        const pr = await hitpayGet(ps, tp.hitpay_request_id);
        if (!pr || String(pr.reference_number) !== tp.ref) return json(req, { error: "HitPay didn’t confirm this top-up." }, 409);
        const ok = hitpayPaid(pr);
        if (!ok.paid) return json(req, { error: "HitPay doesn’t show this top-up as paid." }, 409);
        const t = String(ok.pay?.payment_type || "").toLowerCase();
        const { data, error } = await db.rpc("wallet_api", { p: { action: "topup_paid", ref: tp.ref, amount: ok.amount, paid_with: /qr/.test(t) ? "qrph" : /card/.test(t) ? "card" : t.slice(0, 20) || "hitpay" } });
        if (error) throw new Error(error.message);
        return json(req, data);
      }
      if (b.action === "wallet_check_hitpay" || b.action === "wallet_check_gateway") { // read-only: compare each top-up in the range with Maya's (or HitPay's) own record. Moves no money.
        const from = new Date(String(b.from || "")), to = new Date(String(b.to || ""));
        if (isNaN(+from) || isNaN(+to) || to <= from || +to - +from > 32 * 864e5) return json(req, { error: "Pick a date range of up to a month." }, 422);
        const ps = await paySettings(db);
        if (!ps.secret_key && !ps.hitpay_api_key && !ps.paymongo_secret_key) return json(req, { error: "Add your PayMongo or Maya keys in Payments first." }, 409);
        const { topups } = await W({ action: "topups", from: from.toISOString(), to: to.toISOString() });
        const rows: Record<string, unknown>[] = [];
        for (const t of (topups || []).slice(0, 300)) {
          const gwName = t.gateway === "maya" ? "Maya" : t.gateway === "paymongo" ? "PayMongo" : "HitPay";
          let hp: { name: string; status: string; amount?: number } | null = null;
          if (t.gateway === "paymongo" && ps.paymongo_secret_key) {
            const m = await paymongoTopupLookup(ps, { ref: t.ref, paymongo_session_id: t.paymongo_session_id || null });
            if (m.status !== "unknown") hp = { name: "PayMongo", status: m.status, amount: m.amount };
          } else if (t.gateway === "maya" && ps.secret_key) {
            const m = await mayaLookup(ps, t.ref);
            if (m.status !== "unknown") hp = { name: "Maya", status: m.status, amount: m.amount };
          } else if (t.hitpay_request_id && ps.hitpay_api_key) {
            const pr = await hitpayGet(ps, t.hitpay_request_id);
            if (pr && String(pr.reference_number) === t.ref) { const ok = hitpayPaid(pr); hp = { name: "HitPay", status: ok.paid ? "paid" : String(pr.status || "").toLowerCase(), amount: ok.amount }; }
          }
          const hpPaid = hp?.status === "paid";
          const problem = t.credited && !hpPaid ? `Added to the wallet but ${gwName} doesn’t show it paid`
            : hpPaid && !t.credited && t.status !== "rejected" ? (t.status === "held" ? "Held for you: amount differs" : `Paid at ${gwName} but not added yet`)
            : t.credited && hpPaid && hp?.amount !== t.amount && hp?.amount !== t.paid_amount ? "Amounts differ" : null;
          rows.push({ ref: t.ref, customer: t.customer, created_at: t.created_at, amount: t.amount, status: t.status, credited: t.credited, gateway: gwName, hitpay: hp, problem, is_test: t.is_test });
        }
        return json(req, { rows, checked: rows.length, problems: rows.filter((r) => r.problem).length, more: (topups || []).length > 300 });
      }
      return json(req, { error: "Unknown action" }, 400);
    }

    /* ---------- settlement: payment ledger + discrepancy check (owner, or staff with CSV exports) ---------- */
    if (String(b.action || "").startsWith("settlement_")) {
      const canSee = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("exports"));
      if (!canSee) return json(req, { error: "You don’t have access to the settlement log." }, 403);
      if (b.action === "settlement_list") {
        const from = new Date(String(b.from || "")), to = new Date(String(b.to || ""));
        if (isNaN(+from) || isNaN(+to) || to <= from) return json(req, { error: "Pick a valid date range." }, 422);
        if (+to - +from > 400 * 864e5) return json(req, { error: "Pick a range of about a year or less." }, 422);
        const { data: rows, error } = await db.from("orders")
          .select("id,ref,created_at,customer_name,phone,total,payment_method,payment_status,gateway,paid_with,pay_ref,maya_payment_id,maya_fund_source,xendit_charge_id,hitpay_request_id,hitpay_payment_id,paymongo_session_id,paymongo_payment_id,gateway_receipt,paid_amount,paid_at,checkout_opened_at,recheck_at,maya_error,is_test,entry_source,pay_terms_version,pay_terms_at,status")
          .gte("created_at", from.toISOString()).lt("created_at", to.toISOString()).order("created_at", { ascending: false }).limit(3000);
        if (error) throw error;
        const refs = (rows || []).map((r: any) => r.ref);
        const hooks: Record<string, any[]> = {};
        for (let i = 0; i < refs.length; i += 300) {
          const { data: ev } = await db.from("webhook_events").select("received_at,event_name,rrn,payload").in("rrn", refs.slice(i, i + 300));
          for (const e of ev || []) (hooks[e.rrn] ||= []).push(e);
        }
        const refCount: Record<string, number> = {};
        for (const r of rows || []) if (r.pay_ref) refCount[r.pay_ref] = (refCount[r.pay_ref] || 0) + 1;
        const now = Date.now();
        const out = (rows || []).map((r: any) => {
          const ev = (hooks[r.ref] || []).sort((a, b) => String(b.received_at).localeCompare(String(a.received_at)));
          const okEv = ev.find((e) => /SUCCESS|SUCCEEDED|PAID/i.test(e.event_name || "") || e.payload?.isPaid === true || e.payload?.data?.status === "SUCCEEDED");
          const evAmt = okEv ? Number(okEv.payload?.amount ?? okEv.payload?.totalAmount?.value ?? okEv.payload?.data?.capture_amount ?? okEv.payload?.data?.charge_amount ?? NaN) : NaN;
          const evRef = okEv ? (okEv.payload?.receiptNumber || okEv.payload?.data?.id || null) : null;
          const flags: string[] = [];
          const age = (now - +new Date(r.created_at)) / 60000;
          const online = r.payment_method === "online";
          if (r.is_test) flags.push("test");
          if (online && r.payment_status === "pending" && age > 30) flags.push("stuck_pending");
          if (online && ["failed", "expired", "cancelled"].includes(r.payment_status)) flags.push("failed");
          if (okEv && r.payment_status !== "paid") flags.push("paid_at_gateway_not_marked");
          const amt = Number.isFinite(evAmt) ? Math.round(evAmt) : r.paid_amount;
          if (r.payment_status === "paid" && amt != null && amt !== r.total) flags.push("amount_mismatch");
          if (online && r.payment_status === "paid" && !(r.maya_payment_id || r.xendit_charge_id || r.hitpay_payment_id || r.paymongo_payment_id)) flags.push("no_gateway_reference");
          if (r.pay_ref && refCount[r.pay_ref] > 1) flags.push("duplicate_reference");
          if (r.paid_with === "qrph" && r.payment_status !== "paid" && age > 120 && r.status !== "cancelled") flags.push("qr_not_verified");
          return { ...r, gateway_amount: amt ?? null, webhook_receipt: evRef, webhook_events: ev.length, last_webhook: ev[0]?.event_name || null, last_webhook_at: ev[0]?.received_at || null, flags };
        });
        return json(req, { rows: out, env: (await paySettings(db)).env });
      }
      if (b.action === "settlement_recheck") {
        const { data: o } = await db.from("orders").select("*").eq("ref", String(b.ref || "")).maybeSingle();
        if (!o) return json(req, { error: "Order not found." }, 404);
        if (o.payment_method !== "online") return json(req, { error: "This order wasn’t paid through Maya or GCash. Check the reference in your Maya app instead." }, 422);
        const look = await gatewayLookup(db, o);
        let after = o;
        if (o.payment_status !== "paid" && o.payment_status !== "refunded") after = (await syncOrder(db, o.ref)) || o;
        else if (look.found) {
          const upd: Record<string, unknown> = { recheck_at: new Date().toISOString() };
          if (look.amount != null) upd.paid_amount = look.amount;
          if (look.receipt) upd.gateway_receipt = String(look.receipt).slice(0, 60);
          const { data: o2 } = await db.from("orders").update(upd).eq("id", o.id).select().single(); after = o2 || o;
        }
        return json(req, { gateway: look, order: { ref: after.ref, payment_status: after.payment_status, paid_amount: after.paid_amount, gateway_receipt: after.gateway_receipt, total: after.total } });
      }
      return json(req, { error: "Unknown action" }, 400);
    }

    /* ---------- payment keys (owner only) ---------- */
    if (!isOwner) return json(req, { error: "Only the owner can see or change payment settings." }, 403);
    const ps = await paySettings(db);
    const view = (p: typeof ps) => ({ env: p.env, public_key: p.public_key, secret_key_masked: mask(p.secret_key), has_secret: !!p.secret_key, shared_test_keys: p.public_key === SHARED_SANDBOX_PK, webhook_url: WEBHOOK, webhook_registered_at: p.webhook_registered_at,
      gcash: { secret_masked: mask(p.xendit_secret_key), has_secret: !!p.xendit_secret_key, has_token: !!p.xendit_callback_token, mode: !p.xendit_secret_key ? null : p.xendit_secret_key.startsWith("xnd_production_") ? "live" : "test", webhook_url: XWEBHOOK },
      hitpay: { env: p.hitpay_env, key_masked: mask(p.hitpay_api_key), has_key: !!p.hitpay_api_key, has_salt: !!p.hitpay_salt, webhook_url: HWEBHOOK },
      paymongo: { key_masked: mask(p.paymongo_secret_key), has_key: !!p.paymongo_secret_key, mode: !p.paymongo_secret_key ? null : pmLive(p.paymongo_secret_key) ? "live" : "test",
        has_webhook: !!p.paymongo_webhook_secret, methods: p.paymongo_methods || ["qrph"], all_methods: PM_METHODS, webhook_url: PWEBHOOK } });

    if (b.action === "get_payment") return json(req, view(ps));

    if (b.action === "save_payment") {
      const env = b.env === "production" ? "production" : "sandbox";
      const pk = String(b.public_key || "").trim();
      const sk = String(b.secret_key || "").trim();
      if (!/^pk-[A-Za-z0-9]{20,}$/.test(pk)) return json(req, { error: "The public key should start with pk-" }, 422);
      if (sk && !/^sk-[A-Za-z0-9]{20,}$/.test(sk)) return json(req, { error: "The secret key should start with sk-" }, 422);
      if (!sk && !ps.secret_key) return json(req, { error: "Enter your secret key too." }, 422);
      if (env === "production" && (pk === SHARED_SANDBOX_PK || (!sk && ps.secret_key === SHARED_SANDBOX_SK) || sk === SHARED_SANDBOX_SK))
        return json(req, { error: "Those are Maya’s shared TEST keys — they can never take real payments. For LIVE, paste your own live public key AND live secret key from Maya Business Manager." }, 422);
      if (pk.slice(3) === sk.slice(3) && sk) return json(req, { error: "The public and secret keys are the same — copy each one separately." }, 422);
      const upd: Record<string, unknown> = { env, public_key: pk };
      if (sk) upd.secret_key = sk;
      if (env !== ps.env || sk) upd.webhook_registered_at = null;
      const { data, error } = await db.from("payment_settings").update(upd).eq("id", 1).select().single();
      if (error) throw error;
      if (env === "sandbox") await db.from("store_settings").update({ accept_online: false }).eq("id", 1);
      return json(req, view(data));
    }

    if (b.action === "test_payment") {
      const base = mayaBase(ps.env);
      const out: Record<string, string> = {};
      if (!ps.secret_key || !ps.public_key) return json(req, { error: "Save both keys first." }, 422);
      const w = await fetch(base + "/payments/v1/webhooks", { headers: { Authorization: basic(ps.secret_key) } });
      out.secret_key = w.ok ? "OK" : `Rejected by Maya (${w.status})`;
      const c = await fetch(base + "/checkout/v1/checkouts", {
        method: "POST", headers: { Authorization: basic(ps.public_key), "Content-Type": "application/json" },
        body: JSON.stringify({ totalAmount: { value: 1, currency: "PHP" }, requestReferenceNumber: "KEYTEST-" + Date.now(), redirectUrl: { success: "https://thebrewbox.onrender.com", failure: "https://thebrewbox.onrender.com", cancel: "https://thebrewbox.onrender.com" } }),
      });
      out.public_key = c.ok ? "OK" : `Rejected by Maya (${c.status})`;
      if (!w.ok || !c.ok) {
        // Check whether the keys belong to the other Maya environment, to give a clear fix.
        const other = ps.env === "production" ? "sandbox" : "production";
        const w2 = !w.ok ? await fetch(mayaBase(other) + "/payments/v1/webhooks", { headers: { Authorization: basic(ps.secret_key) } }) : null;
        if (ps.public_key === SHARED_SANDBOX_PK && ps.env === "production") out.hint = "You are on LIVE but still using Maya’s shared TEST keys. Paste your own live keys.";
        else if (w2 && w2.ok) out.hint = `These are ${other === "sandbox" ? "SANDBOX (test)" : "LIVE"} keys. Switch the mode to ${other === "sandbox" ? "Sandbox" : "Production"}, or paste your ${ps.env === "production" ? "live" : "sandbox"} keys.`;
        else if (w.status === 401 || c.status === 401) out.hint = "Maya doesn’t recognise these keys. Copy them again from Maya Business Manager (no spaces), and make sure your account is approved for live payments.";
      }
      return json(req, { env: ps.env, ...out });
    }

    if (b.action === "save_gcash") {
      const sk = String(b.secret_key || "").trim(), tk = String(b.callback_token || "").trim();
      if (sk && !/^xnd_(development|production)_[A-Za-z0-9]{20,}$/.test(sk)) return json(req, { error: "The Xendit secret key starts with xnd_development_ (test) or xnd_production_ (live)." }, 422);
      if (tk && tk.length < 20) return json(req, { error: "That callback verification token looks too short — copy the whole token." }, 422);
      if (!sk && !ps.xendit_secret_key) return json(req, { error: "Paste your Xendit secret key." }, 422);
      const upd: Record<string, unknown> = {};
      if (sk) upd.xendit_secret_key = sk;
      if (tk) upd.xendit_callback_token = tk;
      const { data, error } = await db.from("payment_settings").update(upd).eq("id", 1).select().single();
      if (error) throw error;
      if (sk && !sk.startsWith("xnd_production_")) await db.from("store_settings").update({ accept_gcash: false }).eq("id", 1);
      return json(req, view(data));
    }

    if (b.action === "save_hitpay") {
      const env = b.env === "production" ? "production" : "sandbox";
      const k = String(b.api_key || "").trim(), salt = String(b.salt || "").trim();
      if (k && !/^[A-Za-z0-9._-]{20,200}$/.test(k)) return json(req, { error: "That API key doesn’t look right — copy it again from HitPay → Settings → API Keys (no spaces)." }, 422);
      if (salt && !/^[A-Za-z0-9._-]{16,200}$/.test(salt)) return json(req, { error: "That salt doesn’t look right — copy the webhook’s salt from HitPay → Developers → Webhook Endpoints." }, 422);
      if (!k && !ps.hitpay_api_key) return json(req, { error: "Paste your HitPay API key." }, 422);
      if (env !== ps.hitpay_env && !k) return json(req, { error: `Switching to ${env === "production" ? "LIVE" : "Sandbox"} needs that environment’s API key too.` }, 422);
      const upd: Record<string, unknown> = { hitpay_env: env };
      if (k) upd.hitpay_api_key = k;
      if (salt) upd.hitpay_salt = salt;
      if (env !== ps.hitpay_env && !salt) upd.hitpay_salt = null; // salts are per environment
      if (env === "sandbox") await db.from("store_settings").update({ accept_hitpay: false }).eq("id", 1);
      const { data, error } = await db.from("payment_settings").update(upd).eq("id", 1).select().single();
      if (error) throw error;
      return json(req, view(data));
    }

    if (b.action === "save_paymongo") { // secret key (sk_test_ or sk_live_), optional webhook secret pasted by hand, and the methods to show
      const k = String(b.secret_key || "").trim(), ws = String(b.webhook_secret || "").trim();
      if (k && !pmKeyOk(k)) return json(req, { error: "The PayMongo secret key starts with sk_test_ (test) or sk_live_ (live). Copy it again from PayMongo → Developers → API Keys (no spaces)." }, 422);
      if (ws && !/^whsk_[A-Za-z0-9]{10,100}$/.test(ws)) return json(req, { error: "A PayMongo webhook secret starts with whsk_. Copy it again from PayMongo → Developers → Webhooks." }, 422);
      if (!k && !ps.paymongo_secret_key) return json(req, { error: "Paste your PayMongo secret key." }, 422);
      const upd: Record<string, unknown> = {};
      if (k && k !== ps.paymongo_secret_key) { upd.paymongo_secret_key = k; upd.paymongo_webhook_secret = null; upd.paymongo_webhook_id = null; } // webhooks belong to one key's mode
      if (ws) upd.paymongo_webhook_secret = ws;
      if (Array.isArray(b.methods)) {
        const m = [...new Set(b.methods.map(String))].filter((x) => PM_METHODS.includes(x));
        if (!m.length) return json(req, { error: "Tick at least one way to pay." }, 422);
        upd.paymongo_methods = m;
      }
      if (!Object.keys(upd).length) return json(req, view(ps));
      if (k && !k.startsWith("sk_live_")) await db.from("store_settings").update({ accept_paymongo: false }).eq("id", 1);
      if (upd.paymongo_webhook_secret === null) await db.from("store_settings").update({ accept_paymongo: false }).eq("id", 1);
      const { data, error } = await db.from("payment_settings").update(upd).eq("id", 1).select().single();
      if (error) throw error;
      return json(req, view(data));
    }

    if (b.action === "test_paymongo") { // read-only: PayMongo accepts the key? which ways to pay has it switched on?
      if (!ps.paymongo_secret_key) return json(req, { error: "Save your PayMongo secret key first." }, 422);
      const c = await pmCheckKey(ps);
      const want = ps.paymongo_methods || ["qrph"];
      const off = c.methods.length ? want.filter((x) => !c.methods.includes(x)) : [];
      return json(req, { mode: pmLive(ps.paymongo_secret_key) ? "LIVE" : "TEST", secret_key: c.ok ? "OK" : c.status === 401 ? "Rejected by PayMongo (401)" : `PayMongo didn’t answer (${c.status || "no connection"}) — try again`,
        webhook: ps.paymongo_webhook_secret ? "Set up" : "Not set up yet — tap SET UP WEBHOOK", methods_on: c.methods, ticked_not_active: off, webhook_url: PWEBHOOK });
    }

    if (b.action === "paymongo_webhook") { // creates one webhook in the saved key's mode; PayMongo shows its secret only once, so we save it straight away
      if (!ps.paymongo_secret_key) return json(req, { error: "Save your PayMongo secret key first." }, 422);
      if (ps.paymongo_webhook_secret) return json(req, { error: "The webhook is already set up for this key." }, 409);
      const w = await pmRegisterWebhook(ps, PWEBHOOK);
      if ("error" in w && w.error) return json(req, { error: w.error, exists: !!(w as any).exists }, 409);
      const ok = w as { id: string; secret: string };
      const { data, error } = await db.from("payment_settings").update({ paymongo_webhook_secret: ok.secret, paymongo_webhook_id: ok.id }).eq("id", 1).select().single();
      if (error) throw error;
      return json(req, view(data));
    }

    if (b.action === "test_hitpay") {
      if (!ps.hitpay_api_key) return json(req, { error: "Save your HitPay API key first." }, 422);
      // read-only check: looking up a request that doesn't exist answers 404 for a good key and 401/403 for a bad one
      const r = await fetch(hitpayBase(ps.hitpay_env) + "/payment-requests/00000000-0000-0000-0000-000000000000", { headers: { "X-BUSINESS-API-KEY": ps.hitpay_api_key, "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } });
      const bad = r.status === 401 || r.status === 403;
      let hint = "";
      if (bad) {
        const other = ps.hitpay_env === "production" ? "sandbox" : "production";
        const r2 = await fetch(hitpayBase(other) + "/payment-requests/00000000-0000-0000-0000-000000000000", { headers: { "X-BUSINESS-API-KEY": ps.hitpay_api_key, "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } });
        hint = !(r2.status === 401 || r2.status === 403) ? `This is a ${other === "sandbox" ? "SANDBOX (test)" : "LIVE"} key. Switch the mode to ${other === "sandbox" ? "Sandbox" : "Production"}.` : "HitPay doesn’t recognise this key. Copy it again from HitPay → Settings → API Keys.";
      }
      return json(req, { mode: ps.hitpay_env === "production" ? "LIVE" : "SANDBOX", api_key: bad ? `Rejected by HitPay (${r.status})` : r.status >= 500 ? `HitPay didn’t answer (${r.status}) — try again` : "OK",
        salt: ps.hitpay_salt ? "Saved" : "Missing — add the webhook salt so payments confirm automatically", webhook_url: HWEBHOOK, hint });
    }

    if (b.action === "test_gcash") {
      if (!ps.xendit_secret_key) return json(req, { error: "Save your Xendit secret key first." }, 422);
      const r = await fetch("https://api.xendit.co/balance", { headers: { Authorization: basic(ps.xendit_secret_key) } });
      const live = ps.xendit_secret_key.startsWith("xnd_production_");
      return json(req, { mode: live ? "LIVE" : "TEST", secret_key: r.ok ? "OK" : `Rejected by Xendit (${r.status})`, callback_token: ps.xendit_callback_token ? "Saved" : "Missing — paste it so GCash results can reach you",
        hint: r.ok ? "" : r.status === 401 ? "Xendit doesn’t recognise this key. Copy the SECRET key again from Xendit Dashboard → Settings → API keys (no spaces)." : r.status === 403 ? "The key needs permission to read balance and write money-in. Edit the key’s permissions in Xendit." : "" });
    }

    if (b.action === "register_webhooks") {
      if (!ps.secret_key) return json(req, { error: "Save your secret key first." }, 422);
      if (ps.public_key === SHARED_SANDBOX_PK) return json(req, { error: "These are Maya’s shared public test keys — webhooks can’t be registered on them. Payments are still confirmed automatically when the customer returns. Add your own keys to register webhooks." }, 422);
      const base = mayaBase(ps.env), h = { Authorization: basic(ps.secret_key), "Content-Type": "application/json" };
      const lr = await fetch(base + "/payments/v1/webhooks", { headers: h });
      const existing: any[] = lr.ok ? await lr.json().catch(() => []) : [];
      const results: Record<string, string> = {};
      for (const name of EVENTS) {
        const ex = (Array.isArray(existing) ? existing : []).find((x) => x.name === name);
        let r: Response;
        if (ex && ex.callbackUrl === WEBHOOK) { results[name] = "already set"; continue; }
        if (ex) r = await fetch(base + "/payments/v1/webhooks/" + ex.id, { method: "PUT", headers: h, body: JSON.stringify({ name, callbackUrl: WEBHOOK }) });
        else r = await fetch(base + "/payments/v1/webhooks", { method: "POST", headers: h, body: JSON.stringify({ name, callbackUrl: WEBHOOK }) });
        results[name] = r.ok ? "registered" : `failed (${r.status}) ${(await r.text()).slice(0, 120)}`;
      }
      if (Object.values(results).every((v) => v === "registered" || v === "already set"))
        await db.from("payment_settings").update({ webhook_registered_at: new Date().toISOString() }).eq("id", 1);
      return json(req, { results });
    }

    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Server error: " + (e as Error).message }, 500);
  }
});
