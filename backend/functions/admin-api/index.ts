import { admin, json, cors, mayaBase, basic, paySettings, syncOrder, gatewayLookup, hitpayBase } from "./shared.ts";
import { pushOrder, pushRider, emailTeam, metres } from "./notify.ts";
const WEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/maya-webhook";
const XWEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/xendit-webhook";
const HWEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/hitpay-webhook";
const EVENTS = ["PAYMENT_SUCCESS", "PAYMENT_FAILED", "PAYMENT_EXPIRED", "PAYMENT_CANCELLED"];
const SHARED_SANDBOX_PK = "pk-Z0OSzLvIcOI2UIvDhdTGVVfRSSeiGStnceqwUE7n0Ah";
const SHARED_SANDBOX_SK = "sk-X8qolYjy62kIzEbr0QRK1h4b4KDVHaNcwMYk39jInSl";
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[ch]);
const mask = (k: string | null) => (k ? k.slice(0, 3) + "••••••••" + k.slice(-4) : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: meRow } = await db.from("admins").select("*").eq("user_id", u.user.id).maybeSingle();
    if (!meRow || meRow.active === false) return json(req, { error: "This account has no back-office access." }, 403);
    const isOwner = meRow.role === "owner";

    const b = await req.json().catch(() => ({}));

    /* ---------- team (owner only) ---------- */
    if (String(b.action || "").startsWith("team_")) {
      if (!isOwner) return json(req, { error: "Only the owner can manage the team." }, 403);
      const PRESETS: Record<string, string[]> = {
        manager: ["orders", "backdate", "menu", "store", "customers", "exports"],
        cashier: ["orders"],
        marketing: ["customers", "exports", "marketing"],
        rider: ["deliver"],
        purchaser: ["purchasing"],
      };
      const ALLOWED = ["orders", "backdate", "menu", "customers", "store", "exports", "purchasing", "purchase_approve", "marketing"];
      // Riders get the delivery portal only; office roles never get the rider permission.
      // Purchasers get the purchasing page only (buying, suppliers, items). Approving purchases is a separate tick for the Operations Manager.
      const cleanPerms = (role: string, perms: unknown) => {
        if (role === "rider") return ["deliver"];
        if (role === "purchaser") return ["purchasing"];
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
        const { data, error } = await db.from("admins").select("user_id,email,name,role,perms,active,must_change_password,created_at,phone,vehicle,vehicle_model,vehicle_color,plate,photo_path").order("created_at");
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
        const { error: ie } = await db.from("admins").insert({ user_id: cu.user!.id, email, name, role, perms, active: true, must_change_password: true, created_by: u.user.id, phone, vehicle });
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
        // Rider profile shown to customers on a delivery (item 16)
        if (b.vehicle_model !== undefined) upd.vehicle_model = String(b.vehicle_model || "").trim().slice(0, 40) || null;
        if (b.vehicle_color !== undefined) upd.vehicle_color = String(b.vehicle_color || "").trim().slice(0, 30) || null;
        if (b.plate !== undefined) upd.plate = String(b.plate || "").trim().toUpperCase().slice(0, 12) || null;
        if (b.photo_path !== undefined) {
          const pp = String(b.photo_path || "");
          if (pp && !new RegExp("^riders/" + t.user_id + "/[A-Za-z0-9_-]{6,40}\\.(jpg|png|webp)$").test(pp)) return json(req, { error: "That photo upload didn’t finish. Try again." }, 422);
          upd.photo_path = pp || null;
        }
        if (role === "rider" && !(upd.phone ?? t.phone)) return json(req, { error: "Riders need a mobile number." }, 422);
        if (role === "rider" && b.active === false) {
          const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("rider_id", t.user_id).in("status", ["new", "preparing", "ready"]);
          if (count) return json(req, { error: `This rider still has ${count} active deliver${count === 1 ? "y" : "ies"}. Reassign them first.` }, 409);
        }
        const { error } = await db.from("admins").update(upd).eq("user_id", t.user_id);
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



    /* ---------- marketing: sender address and email campaigns (Phase 4, item 11) ---------- */
    if (b.action === "marketing_sender" || b.action === "campaign_send") {
      const canMkt = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("marketing"));
      if (!canMkt) return json(req, { error: "You don’t have marketing access." }, 403);
      const { data: ps } = await db.from("payment_settings").select("resend_api_key, marketing_from").eq("id", 1).single();
      if (b.action === "marketing_sender") {
        if (b.marketing_from !== undefined) {
          if (!isOwner) return json(req, { error: "Only the owner can change the sender address." }, 403);
          const from = String(b.marketing_from || "").trim();
          if (from && !/^[^<>@\s]{1,60} <[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}>$|^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(from)) return json(req, { error: "Use an address like promos@yourdomain.com or The Brew Box <promos@yourdomain.com>." }, 422);
          if (/@resend\.dev>?$/i.test(from)) return json(req, { error: "resend.dev addresses only reach your own inbox. Add your domain in Resend and use an address on it." }, 422);
          const { error } = await db.from("payment_settings").update({ marketing_from: from || null }).eq("id", 1);
          if (error) throw error;
          return json(req, { ok: true, has_key: !!ps?.resend_api_key, marketing_from: from || null });
        }
        return json(req, { has_key: !!ps?.resend_api_key, marketing_from: ps?.marketing_from || null });
      }
      // campaign_send: email only. SMS waits for an SMS provider (the back office shows the count, never a send button).
      const { data: c } = await db.from("campaigns").select("*").eq("id", String(b.id || "")).maybeSingle();
      if (!c) return json(req, { error: "That campaign no longer exists." }, 404);
      if (c.channel !== "email") return json(req, { error: "Text messages start once an SMS provider is connected." }, 409);
      if (c.status !== "draft") return json(req, { error: "This campaign was already sent." }, 409);
      if (!ps?.resend_api_key) return json(req, { error: "Paste the Resend API key in Payments → Email first." }, 422);
      if (!ps?.marketing_from) return json(req, { error: "The owner needs to set a sender address on your own domain first." }, 422);
      const { data: people, error: pe } = await db.rpc("campaign_recipients", { p_channel: "email", p_aud: c.audience || {} });
      if (pe) throw pe;
      const list = (people || []) as { id: string; name: string; email: string }[];
      if (Number(b.expect) !== list.length) return json(req, { error: `The list changed: it now reaches ${list.length}. Check the count and send again.`, recipients: list.length }, 409);
      if (!list.length) return json(req, { error: "Nobody matches this audience yet." }, 422);
      // claim the campaign so a double tap or a second staff member can't send it twice
      const { data: claimed } = await db.from("campaigns").update({ status: "sending", recipients: list.length, sent_by: u.user.id }).eq("id", c.id).eq("status", "draft").select("id").maybeSingle();
      if (!claimed) return json(req, { error: "This campaign is already being sent." }, 409);
      const { data: tok } = await db.from("customers").select("id, unsub_token").in("id", list.map((x) => x.id));
      const unsub = new Map((tok || []).map((x: any) => [x.id, x.unsub_token]));
      let promoHtml = "";
      if (c.promo_id) {
        const { data: pr } = await db.from("promos").select("title, body, price, was_price, photo_path").eq("id", c.promo_id).maybeSingle();
        if (pr) {
          const img = pr.photo_path ? db.storage.from("marketing").getPublicUrl(pr.photo_path).data.publicUrl : "";
          promoHtml = `<div style="border:1px solid #E8DCC4;border-radius:14px;padding:14px;margin:16px 0">${img ? `<img src="${img}" alt="" style="width:100%;border-radius:10px">` : ""}<h3 style="margin:10px 0 4px">${esc(pr.title)}</h3>${pr.body ? `<p style="margin:0 0 6px">${esc(pr.body)}</p>` : ""}${pr.price != null ? `<p style="margin:0;font-weight:700">₱${pr.price}${pr.was_price ? ` <s style="color:#8a7a66;font-weight:400">₱${pr.was_price}</s>` : ""}</p>` : ""}</div>`;
        }
      }
      const site = "https://thebrewbox.onrender.com";
      const html = (p: { id: string; name: string }) => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#2A1F14"><p>Hi ${esc(String(p.name || "").split(" ")[0])},</p>${esc(c.body).replace(/\n/g, "<br>")}${promoHtml}<p><a href="${site}/menu.html" style="background:#182D09;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none">Order now</a></p><p style="font-size:12px;color:#8a7a66;margin-top:24px">You get this because you said yes to Brew Box promos. <a href="${site}/unsubscribe.html#${unsub.get(p.id) || ""}">Unsubscribe</a></p></div>`;
      let sent = 0, failed = 0, lastErr = "";
      for (let i = 0; i < list.length; i += 100) {
        const batch = list.slice(i, i + 100).map((p) => ({ from: ps.marketing_from, to: [p.email], subject: c.subject || c.name, html: html(p),
          headers: { "List-Unsubscribe": `<${site}/unsubscribe.html#${unsub.get(p.id) || ""}>` } }));
        const r = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: "Bearer " + ps.resend_api_key, "Content-Type": "application/json", "Idempotency-Key": `campaign-${c.id}-${i}` }, body: JSON.stringify(batch) });
        if (r.ok) sent += batch.length; else { failed += batch.length; lastErr = `${r.status} ${(await r.text()).slice(0, 200)}`; console.error("resend batch", lastErr); }
      }
      await db.from("campaigns").update({ status: sent ? "sent" : "failed", sent_count: sent, failed_count: failed, last_error: lastErr || null, sent_at: new Date().toISOString() }).eq("id", c.id);
      return json(req, { ok: sent > 0, sent, failed, error: sent ? undefined : "Resend refused the send: " + lastErr });
    }

    /* ---------- riders list for assigning deliveries (anyone who manages orders) ---------- */
    if (b.action === "riders") {
      const canWork = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("orders"));
      if (!canWork) return json(req, { error: "You don’t have access to orders." }, 403);
      const { data: rs } = await db.from("admins").select("user_id, name, phone, vehicle, vehicle_model, vehicle_color, plate, photo_path, active, last_seen_at, on_duty, duty_at, duty_lat, duty_lng, call_key").eq("role", "rider").order("name");
      const { data: kp } = await db.from("rider_ratings").select("rider_id, stars, created_at");
      const kpi = (id: string) => { const m = (kp || []).filter((x: any) => x.rider_id === id); const r30 = m.filter((x: any) => Date.parse(x.created_at) > Date.now() - 30 * 864e5);
        const avg = (a: any[]) => (a.length ? Math.round((a.reduce((s, x) => s + x.stars, 0) / a.length) * 10) / 10 : null); return { ratings: m.length, avg_stars: avg(m), avg_30d: avg(r30) }; };
      const photo = async (p: string | null) => { if (!p) return null; const { data } = await db.storage.from("team").createSignedUrl(p, 3600); return data?.signedUrl || null; };
      const { data: st } = await db.from("store_settings").select("store_lat, store_lng").limit(1).maybeSingle();
      const ids = (rs || []).map((r: any) => r.user_id);
      const { data: act } = ids.length ? await db.from("orders").select("rider_id, ref, out_at").in("rider_id", ids).in("status", ["new", "preparing", "ready"]) : { data: [] };
      const { data: tr } = ids.length ? await db.from("delivery_tracks").select("rider_id, rider_at").in("rider_id", ids).is("ended_at", null) : { data: [] };
      const photos: Record<string, string | null> = {};
      for (const r of rs || []) photos[r.user_id] = await photo(r.photo_path);
      return json(req, { riders: (rs || []).map((r: any) => {
        const mine = (act || []).filter((x: any) => x.rider_id === r.user_id);
        const last = (tr || []).filter((x: any) => x.rider_id === r.user_id && x.rider_at).map((x: any) => x.rider_at).sort().pop() || null;
        return { id: r.user_id, name: r.name, phone: r.phone, vehicle: r.vehicle, vehicle_model: r.vehicle_model, vehicle_color: r.vehicle_color, plate: r.plate, photo_path: r.photo_path, ...kpi(r.user_id), active: r.active !== false, deliveries: mine.length, on_the_way: mine.filter((x: any) => x.out_at).length, refs: mine.map((x: any) => x.ref), last_location_at: last,
          on_duty: !!r.on_duty && !!r.duty_at && Date.parse(r.duty_at) > Date.now() - 15 * 60e3, duty_at: r.duty_at, call_key: r.active !== false ? r.call_key : null,
          photo_url: photos[r.user_id], from_store_m: r.on_duty && r.duty_lat != null && st?.store_lat != null ? Math.round(metres(r.duty_lat, r.duty_lng, st.store_lat, st.store_lng)) : null };
      }) });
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

    /* ---------- settlement: payment ledger + discrepancy check (owner, or staff with CSV exports) ---------- */
    if (String(b.action || "").startsWith("settlement_")) {
      const canSee = isOwner || (Array.isArray(meRow.perms) && meRow.perms.includes("exports"));
      if (!canSee) return json(req, { error: "You don’t have access to the settlement log." }, 403);
      if (b.action === "settlement_list") {
        const from = new Date(String(b.from || "")), to = new Date(String(b.to || ""));
        if (isNaN(+from) || isNaN(+to) || to <= from) return json(req, { error: "Pick a valid date range." }, 422);
        if (+to - +from > 400 * 864e5) return json(req, { error: "Pick a range of about a year or less." }, 422);
        const { data: rows, error } = await db.from("orders")
          .select("id,ref,created_at,customer_name,phone,total,payment_method,payment_status,gateway,paid_with,pay_ref,maya_payment_id,maya_fund_source,xendit_charge_id,gateway_receipt,paid_amount,paid_at,checkout_opened_at,recheck_at,maya_error,is_test,entry_source,pay_terms_version,pay_terms_at,status")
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
          if (online && r.payment_status === "paid" && !(r.maya_payment_id || r.xendit_charge_id)) flags.push("no_gateway_reference");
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
      // HitPay shows only once the Phase 2 migration has added its columns.
      hitpay: "hitpay_env" in p ? { env: p.hitpay_env, key_masked: mask(p.hitpay_api_key ?? null), has_key: !!p.hitpay_api_key, has_salt: !!p.hitpay_salt, webhook_url: HWEBHOOK } : null });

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

    if (b.action === "test_gcash") {
      if (!ps.xendit_secret_key) return json(req, { error: "Save your Xendit secret key first." }, 422);
      const r = await fetch("https://api.xendit.co/balance", { headers: { Authorization: basic(ps.xendit_secret_key) } });
      const live = ps.xendit_secret_key.startsWith("xnd_production_");
      return json(req, { mode: live ? "LIVE" : "TEST", secret_key: r.ok ? "OK" : `Rejected by Xendit (${r.status})`, callback_token: ps.xendit_callback_token ? "Saved" : "Missing — paste it so GCash results can reach you",
        hint: r.ok ? "" : r.status === 401 ? "Xendit doesn’t recognise this key. Copy the SECRET key again from Xendit Dashboard → Settings → API keys (no spaces)." : r.status === 403 ? "The key needs permission to read balance and write money-in. Edit the key’s permissions in Xendit." : "" });
    }

    if (b.action === "save_hitpay") {
      if (!("hitpay_env" in ps)) return json(req, { error: "HitPay needs the Phase 2 database update first." }, 409);
      const env = b.env === "production" ? "production" : "sandbox";
      const key = String(b.api_key || "").trim(), salt = String(b.salt || "").trim();
      if (key && !/^[A-Za-z0-9_-]{20,200}$/.test(key)) return json(req, { error: "That doesn’t look like a HitPay API key. Copy it again from HitPay → Settings → API Keys (no spaces)." }, 422);
      if (salt && !/^[A-Za-z0-9_-]{16,200}$/.test(salt)) return json(req, { error: "That doesn’t look like a webhook salt. Copy it again from HitPay → Developers → Webhook Endpoints." }, 422);
      if (!key && !ps.hitpay_api_key) return json(req, { error: "Paste your HitPay API key." }, 422);
      if (env !== ps.hitpay_env && (!key || !salt)) return json(req, { error: `Switching to ${env === "production" ? "live" : "sandbox"}: paste the ${env === "production" ? "live" : "sandbox"} API key and webhook salt together.` }, 422);
      const upd: Record<string, unknown> = { hitpay_env: env };
      if (key) upd.hitpay_api_key = key;
      if (salt) upd.hitpay_salt = salt;
      if (env === "sandbox") await db.from("store_settings").update({ accept_hitpay: false }).eq("id", 1);
      const { data, error } = await db.from("payment_settings").update(upd).eq("id", 1).select().single();
      if (error) throw error;
      return json(req, view(data));
    }

    if (b.action === "test_hitpay") {
      if (!ps.hitpay_api_key) return json(req, { error: "Save your HitPay API key first." }, 422);
      // Look up a payment request that can't exist: 404 means HitPay accepted the key, 401/403 means it didn't. Nothing is created.
      const r = await fetch(hitpayBase(ps.hitpay_env) + "/payment-requests/00000000-0000-4000-8000-000000000000", { headers: { "X-BUSINESS-API-KEY": ps.hitpay_api_key, "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } });
      const ok = r.status === 404 || r.ok;
      const live = ps.hitpay_env === "production";
      return json(req, { mode: live ? "LIVE" : "TEST", api_key: ok ? "OK" : `Rejected by HitPay (${r.status})`, salt: ps.hitpay_salt ? "Saved" : "Missing — paste it so payment results can reach you",
        hint: ok ? "" : (r.status === 401 || r.status === 403) ? `HitPay doesn’t recognise this key on ${live ? "live" : "sandbox"}. Make sure the key and the mode match (sandbox keys only work in Sandbox).` : "" });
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
