import { admin, json, cors } from "./shared.ts";
import { pushOrder, pushRider, vapidKeys } from "./notify.ts";
import { googleEstimate } from "./eta.ts";

// Rider portal API. Every call needs a signed-in, active rider, and every order action checks the order is assigned to that rider.
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max);
const ACTIVE = ["new", "preparing", "ready"];
const STORE_PHONE = "09262886064";
const PRIVACY_VERSION = "2026-12-22"; // change when the rider privacy notice in rider.html changes, so riders agree again
const photoUrl = (p: string | null) => (p ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/rider-photos/${p}` : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    let db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: me } = await db.from("admins").select("user_id, name, phone, email, vehicle, role, active, must_change_password, privacy_consent_at, privacy_consent_version, on_duty, duty_at, call_key, vehicle_model, vehicle_color, plate_no, photo_path").eq("user_id", u.user.id).maybeSingle();
    if (!me || me.role !== "rider" || me.active === false) return json(req, { error: "This account isn’t an active rider account." }, 403);
    db = admin(u.user.id, "Rider app"); // changes are credited to this rider in the activity log
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || "");
    const log = (order_id: string, kind: string, meta?: unknown) => db.from("delivery_events").insert({ order_id, rider_id: me.user_id, actor: "rider", actor_id: me.user_id, kind, meta: meta ?? null });
    const custUrl = (o: any) => `/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}`;
    const first = (n: string) => String(n || "").split(" ")[0];

    if (a === "me") {
      let vapid: string | null = null; try { vapid = (await vapidKeys(db)).pub; } catch (_e) { /* push optional */ }
      const { data: rs } = await db.from("delivery_ratings").select("stars").eq("rider_id", me.user_id).limit(1000);
      const n = (rs || []).length;
      return json(req, { name: me.name, phone: me.phone, vehicle: me.vehicle, must_change_password: me.must_change_password, vapid, login: me.phone || me.email,
        privacy_ok: !!me.privacy_consent_at && me.privacy_consent_version === PRIVACY_VERSION, privacy_version: PRIVACY_VERSION, on_duty: me.on_duty, call_key: me.call_key, store_phone: STORE_PHONE,
        model: me.vehicle_model, color: me.vehicle_color, plate: me.plate_no, photo: photoUrl(me.photo_path), rating: n ? Math.round((rs || []).reduce((t: number, x: any) => t + x.stars, 0) / n * 10) / 10 : null, ratings: n });
    }

    // the rider's own profile photo, shown to customers on their delivery
    if (a === "photo") {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ""));
      if (!m) return json(req, { error: "Please choose a JPG, PNG or WebP photo." }, 422);
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > 2 * 1024 * 1024) return json(req, { error: "That photo is too big. Please use one under 2 MB." }, 413);
      const ext = m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg";
      const path = `riders/${me.user_id}/${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}.${ext}`;
      const up = await db.storage.from("rider-photos").upload(path, bytes, { contentType: m[1], upsert: false });
      if (up.error) throw up.error;
      if (me.photo_path) await db.storage.from("rider-photos").remove([me.photo_path]);
      await db.from("admins").update({ photo_path: path }).eq("user_id", me.user_id);
      return json(req, { ok: true, photo: photoUrl(path) });
    }

    // On duty = available for auto-dispatch. Location is kept only while on duty and wiped when going off duty.
    if (a === "duty" || a === "here") {
      const lat = Number(b.lat), lng = Number(b.lng);
      const loc = Number.isFinite(lat) && Number.isFinite(lng) && lat > 4 && lat < 22 && lng > 116 && lng < 127 ? { duty_lat: lat, duty_lng: lng } : {};
      if (a === "here") {
        if (!me.on_duty) return json(req, { ok: true, on_duty: false });
        await db.from("admins").update({ ...loc, duty_at: new Date().toISOString() }).eq("user_id", me.user_id);
        return json(req, { ok: true, on_duty: true });
      }
      const on = b.on === true;
      await db.from("admins").update(on ? { ...loc, on_duty: true, duty_at: new Date().toISOString() } : { on_duty: false, duty_lat: null, duty_lng: null, duty_at: null }).eq("user_id", me.user_id);
      return json(req, { ok: true, on_duty: on });
    }

    if (a === "push_subscribe") {
      const s = b.sub || {};
      const endpoint = String(s.endpoint || ""), p256dh = String(s.keys?.p256dh || ""), auth = String(s.keys?.auth || "");
      if (!/^https:\/\/[^\s]{10,900}$/.test(endpoint) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) return json(req, { error: "This phone can’t receive notifications." }, 422);
      await db.from("push_subscriptions").upsert({ rider_id: me.user_id, order_id: null, endpoint, p256dh, auth, last_error: null }, { onConflict: "endpoint" });
      return json(req, { ok: true });
    }

    // first sign-in (or after a reset): the rider agrees to the privacy notice, then picks their own password
    if (a === "consent") {
      if (b.agree !== true || b.version !== PRIVACY_VERSION) return json(req, { error: "Please read and tick “I agree”." }, 422);
      await db.from("admins").update({ privacy_consent_at: new Date().toISOString(), privacy_consent_version: PRIVACY_VERSION }).eq("user_id", me.user_id);
      return json(req, { ok: true });
    }
    if (a === "password_done") { // called after the app saved the new password with Supabase (we never see it)
      await db.from("admins").update({ must_change_password: false }).eq("user_id", me.user_id);
      await db.from("rider_setup_links").update({ used_at: new Date().toISOString() }).eq("rider_id", me.user_id).is("used_at", null);
      return json(req, { ok: true });
    }

    /* ---------- my pay: earnings waiting / ready to collect, payouts (cash signatures, GCash receipts) ---------- */
    if (a === "pay") {
      const { data: earn } = await db.from("rider_earnings").select("id, ref, zone, delivery_fee, share_pct, amount, earned_at, release_at, payout_id").eq("rider_id", me.user_id).eq("void", false).order("earned_at", { ascending: false }).limit(120);
      const { data: pays } = await db.from("rider_payouts").select("id, amount, method, status, gcash_ref, receipt_path, signature_path, signed_at, created_at, paid_at, note").eq("rider_id", me.user_id).neq("status", "cancelled").order("created_at", { ascending: false }).limit(20);
      const paths = (pays || []).flatMap((p: any) => [p.signature_path, p.receipt_path]).filter(Boolean);
      const { data: s } = paths.length ? await db.storage.from("rider-pay").createSignedUrls(paths, 600) : { data: [] };
      const url = (p: string | null) => (p ? (s || []).find((x: any) => x.path === p)?.signedUrl || null : null);
      const { data: st } = await db.from("store_settings").select("rider_share_pct, rider_payout_days, rider_payout_time, rider_payout_mode, rider_payout_weekday, rider_pay_notice").order("id").limit(1).maybeSingle();
      const { data: zones } = await db.from("delivery_zones").select("name, fee, sort").eq("active", true).order("sort").order("name").limit(200);
      const { data: g } = await db.from("admins").select("gcash_number, gcash_name, gcash_qr_path").eq("user_id", me.user_id).maybeSingle();
      const { data: qs } = g?.gcash_qr_path ? await db.storage.from("rider-pay").createSignedUrl(g.gcash_qr_path, 600) : { data: null };
      const pct = st?.rider_share_pct ?? 100;
      const t = Date.now(), open = (earn || []).filter((e: any) => !e.payout_id && Number(e.amount) > 0);
      const sum = (l: any[]) => Math.round(l.reduce((n, e) => n + Number(e.amount), 0) * 100) / 100;
      return json(req, {
        waiting: sum(open.filter((e: any) => Date.parse(e.release_at) > t)), ready: sum(open.filter((e: any) => Date.parse(e.release_at) <= t)),
        next_release: open.filter((e: any) => Date.parse(e.release_at) > t).map((e: any) => e.release_at).sort()[0] || null,
        rule: { share_pct: pct, days: st?.rider_payout_days ?? 1, time: String(st?.rider_payout_time ?? "13:00").slice(0, 5), mode: st?.rider_payout_mode === "weekly" ? "weekly" : "days", weekday: st?.rider_payout_weekday ?? 1 },
        notice: st?.rider_pay_notice || "",
        rates: (zones || []).map((z: any) => ({ area: z.name, fee: z.fee, rider_gets: Math.round(z.fee * pct) / 100 })),
        gcash: { number: g?.gcash_number || "", name: g?.gcash_name || "", qr_url: qs?.signedUrl || null },
        earnings: (earn || []).map((e: any) => ({ ref: e.ref, zone: e.zone, fee: e.delivery_fee, pct: e.share_pct, amount: Number(e.amount), at: e.earned_at, release_at: e.release_at, paid: !!e.payout_id })),
        payouts: (pays || []).map((p: any) => ({ id: p.id, amount: Number(p.amount), method: p.method, status: p.status, gcash_ref: p.gcash_ref, receipt_url: url(p.receipt_path), signature_url: url(p.signature_path), signed_at: p.signed_at, created_at: p.created_at, paid_at: p.paid_at, note: p.note })),
      });
    }

    // The rider's own GCash for pay-outs (optional: riders can deliver without it)
    if (a === "gcash_save") {
      const num = clean(b.number, 20).replace(/[\s-]/g, "").replace(/^\+63/, "0"), name = clean(b.name, 60);
      if (num && !/^09\d{9}$/.test(num)) return json(req, { error: "Type your GCash number like 0917 123 4567, or leave it blank." }, 422);
      const upd: Record<string, unknown> = { gcash_number: num || null, gcash_name: name || null, gcash_updated_at: new Date().toISOString() };
      let oldQr: string | null = null;
      if (b.qr || b.remove_qr) {
        const { data: cur } = await db.from("admins").select("gcash_qr_path").eq("user_id", me.user_id).maybeSingle();
        oldQr = cur?.gcash_qr_path || null;
      }
      if (b.qr) {
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.qr));
        const bytes = m ? Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)) : null;
        if (!m || !bytes || bytes.length < 500 || bytes.length > 2 * 1024 * 1024) return json(req, { error: "Choose a clear photo or screenshot of your GCash QR (JPG or PNG, under 2 MB)." }, 422);
        const path = `gcash-qr/${me.user_id}/${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}.${m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg"}`;
        const up = await db.storage.from("rider-pay").upload(path, bytes, { contentType: m[1], upsert: false });
        if (up.error) throw up.error;
        upd.gcash_qr_path = path;
      } else if (b.remove_qr) upd.gcash_qr_path = null;
      const { error } = await db.from("admins").update(upd).eq("user_id", me.user_id);
      if (error) throw error;
      if (oldQr && oldQr !== upd.gcash_qr_path) await db.storage.from("rider-pay").remove([oldQr]);
      return json(req, { ok: true });
    }

    if (a === "pay_sign") { // the rider signs on their own phone for cash the owner handed over
      const pid = Number(b.id);
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.signature || ""));
      const bytes = m ? Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)) : null;
      if (!bytes || bytes.length < 200 || bytes.length > 600 * 1024) return json(req, { error: "Please sign in the box first." }, 422);
      const { data: p } = await db.from("rider_payouts").select("id, rider_id, status, method").eq("id", pid).maybeSingle();
      if (!p || p.rider_id !== me.user_id || p.method !== "cash") return json(req, { error: "This cash-out isn’t yours." }, 403);
      if (p.status !== "awaiting_signature") return json(req, { error: p.status === "paid" ? "You already signed for this." : "The store cancelled this cash-out." }, 409);
      const path = `signatures/${me.user_id}/${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}.png`;
      const up = await db.storage.from("rider-pay").upload(path, bytes, { contentType: "image/png", upsert: false });
      if (up.error) throw up.error;
      const at = new Date().toISOString();
      const { data: done } = await db.from("rider_payouts").update({ status: "paid", signature_path: path, signed_at: at, signed_on: "rider_app", paid_at: at }).eq("id", pid).eq("status", "awaiting_signature").select("id");
      if (!done?.length) { await db.storage.from("rider-pay").remove([path]); return json(req, { error: "This cash-out changed. Pull down to refresh." }, 409); }
      return json(req, { ok: true });
    }

    /* ---------- messages from the owner: announcements, memos, updates ---------- */
    if (a === "inbox") {
      const { data: ms } = await db.from("rider_messages").select("id, kind, rider_id, title, body, needs_ack, created_at, created_by_name").is("deleted_at", null)
        .or(`rider_id.is.null,rider_id.eq.${me.user_id}`).order("created_at", { ascending: false }).limit(50);
      const ids = (ms || []).map((m: any) => m.id);
      const { data: rd } = ids.length ? await db.from("rider_message_reads").select("message_id, read_at, ack_at").eq("rider_id", me.user_id).in("message_id", ids) : { data: [] };
      const out = (ms || []).map((m: any) => { const r: any = (rd || []).find((x: any) => x.message_id === m.id); return { id: m.id, kind: m.kind, personal: !!m.rider_id, title: m.title, body: m.body, needs_ack: m.needs_ack, at: m.created_at, from: m.created_by_name, read: !!r, ack_at: r?.ack_at || null }; });
      return json(req, { messages: out, unread: out.filter((m: any) => !m.read).length, to_ack: out.filter((m: any) => m.needs_ack && !m.ack_at).length });
    }
    if (a === "inbox_read" || a === "inbox_ack") {
      const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 60);
      if (!ids.length) return json(req, { ok: true });
      const { data: ms } = await db.from("rider_messages").select("id").in("id", ids).is("deleted_at", null).or(`rider_id.is.null,rider_id.eq.${me.user_id}`);
      const mine = (ms || []).map((m: any) => m.id);
      if (!mine.length) return json(req, { ok: true });
      const at = new Date().toISOString();
      await db.from("rider_message_reads").upsert(mine.map((id: number) => ({ message_id: id, rider_id: me.user_id })), { onConflict: "message_id,rider_id", ignoreDuplicates: true });
      if (a === "inbox_ack") await db.from("rider_message_reads").update({ ack_at: at }).eq("rider_id", me.user_id).in("message_id", mine).is("ack_at", null);
      return json(req, { ok: true });
    }

    if (a === "list") {
      const since = new Date(Date.now() - 18 * 3600e3).toISOString();
      const { data: rows, error } = await db.from("orders").select("*").eq("rider_id", me.user_id).eq("order_type", "delivery")
        .or(`status.in.(${ACTIVE.join(",")}),delivered_at.gte.${since}`).order("created_at", { ascending: true }).limit(50);
      if (error) throw error;
      const ids = (rows || []).map((o: any) => o.id);
      const { data: tracks } = ids.length ? await db.from("delivery_tracks").select("*").in("order_id", ids) : { data: [] };
      const { data: msgs } = ids.length ? await db.from("order_messages").select("order_id, sender, body, created_at, read_by_store_at, read_by_customer_at").in("order_id", ids).eq("channel", "rider").order("created_at").limit(500) : { data: [] };
      const { data: kpis } = ids.length ? await db.from("delivery_kpi").select("order_id, out_at, est_sec, grace_sec").in("order_id", ids) : { data: [] };
      const tby = new Map((tracks || []).map((t: any) => [t.order_id, t]));
      const kby = new Map((kpis || []).map((k: any) => [k.order_id, k]));
      const out = (rows || []).map((o: any) => {
        const t: any = tby.get(o.id) || {}, done = !ACTIVE.includes(o.status) || !!o.delivered_at;
        return {
          id: o.id, ref: o.ref, status: o.status, created_at: o.created_at, ready_at: o.ready_at, assigned_at: o.assigned_at, out_at: o.out_at, arrived_at: o.arrived_at, delivered_at: o.delivered_at, done,
          customer: done ? first(o.customer_name) : o.customer_name, phone: done ? null : o.phone, address: done ? null : o.delivery_address, landmark: done ? null : o.delivery_landmark, notes: o.notes,
          items: o.items, total: o.total, delivery_fee: o.delivery_fee, payment_status: o.payment_status, payment_method: o.payment_method, paid_with: o.paid_with,
          collect: o.payment_status === "paid" ? 0 : o.total, cod_collected: o.cod_collected, cash_tendered: o.cash_tendered, accepted: !!o.rider_accepted_at,
          track_key: done ? null : t.track_key, sharing: t.cust_sharing || "none",
          cust: !done && t.cust_lat != null ? { lat: t.cust_lat, lng: t.cust_lng, acc: t.cust_acc, at: t.cust_at } : !done && o.drop_lat != null ? { lat: o.drop_lat, lng: o.drop_lng, acc: o.drop_acc, at: o.created_at, pin: true } : null,
          arrive_by: (() => { const k: any = kby.get(o.id); return !done && k?.est_sec ? new Date(Date.parse(k.out_at) + (k.est_sec + (k.grace_sec || 0)) * 1000).toISOString() : null; })(), // promised arrival
          drop_km: o.drop_km, batch_of: o.parent_ref || null, batch_no: o.batch_no || null, // a batch goes to the same drop as its first order
          messages: done ? [] : (msgs || []).filter((m: any) => m.order_id === o.id).map((m: any) => ({ from: m.sender, body: m.body, at: m.created_at, unread: m.sender === "customer" && !m.read_by_store_at, seen: m.sender === "rider" && !!m.read_by_customer_at })),
        };
      });
      // open pool: deliveries nobody has taken yet (no customer phone or GPS until a rider accepts)
      const { data: pool } = await db.from("orders").select("ref, status, created_at, delivery_address, delivery_landmark, items, total, delivery_fee, payment_status")
        .eq("order_type", "delivery").is("rider_id", null).is("offline_rider_id", null).is("archived_at", null).is("delivered_at", null).in("status", ACTIVE).in("payment_status", ["paid", "pay_at_counter"]).order("created_at").limit(20);
      const { data: st } = await db.from("store_settings").select("delivery, store_lat, store_lng, auto_dispatch").limit(1).maybeSingle();
      const { data: duty } = await db.from("admins").select("on_duty").eq("user_id", me.user_id).single();
      return json(req, { orders: out, on_duty: !!duty?.on_duty, store: { delivery: !!st?.delivery && st?.store_lat != null, lat: st?.store_lat ?? null, lng: st?.store_lng ?? null, auto: st?.auto_dispatch !== false, phone: STORE_PHONE },
        pool: (pool || []).map((o: any) => ({ ref: o.ref, status: o.status, created_at: o.created_at, address: o.delivery_address, landmark: o.delivery_landmark,
          items: (o.items || []).reduce((n: number, l: any) => n + (Number(l.qty) || 1), 0), total: o.total, delivery_fee: o.delivery_fee, collect: o.payment_status === "paid" ? 0 : o.total })) });
    }

    if (a === "claim") { // take a delivery from the open pool — first rider to tap wins
      const { data: n } = await db.from("orders").select("id").eq("rider_id", me.user_id).eq("order_type", "delivery").in("status", ACTIVE).is("delivered_at", null);
      if ((n || []).length >= 3) return json(req, { error: "You already have 3 deliveries. Finish one first." }, 409);
      const { data: got, error } = await db.from("orders").update({ rider_id: me.user_id, rider_notified_at: new Date().toISOString() })
        .eq("ref", clean(b.ref, 40)).eq("order_type", "delivery").is("rider_id", null).is("offline_rider_id", null).is("archived_at", null).is("delivered_at", null).in("status", ACTIVE).in("payment_status", ["paid", "pay_at_counter"]).select("id, ref, access_token");
      if (error) throw error;
      if (!got?.length) return json(req, { error: "Another rider already took this delivery." }, 409);
      await db.from("delivery_events").update({ actor: "rider", actor_id: me.user_id, kind: "accepted" }).eq("order_id", got[0].id).eq("rider_id", me.user_id).eq("kind", "assigned").is("actor_id", null);
      // @ts-ignore EdgeRuntime is provided by Supabase
      // privacy: every other rider loses this job at once (the alert stops ringing and is removed from their phone)
      const cancelOthers = async () => {
        const { data: rs } = await db.from("admins").select("user_id").eq("role", "rider").eq("active", true).neq("user_id", me.user_id);
        await Promise.allSettled((rs || []).map((r: any) => pushRider(db, r.user_id, { title: "✓ " + got[0].ref + " was taken", body: "Another rider took this delivery.", url: "/rider.html", tag: "job-" + got[0].ref, cancel: true } as any)));
      };
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(cancelOthers().catch((e) => console.error(e)));
      EdgeRuntime.waitUntil(pushOrder(db, got[0].id, { title: "🛵 Your rider is assigned", body: `${first(me.name)} will bring ${got[0].ref} once it’s packed.`, url: custUrl(got[0]), tag: "rider-" + got[0].ref }).catch((e) => console.error(e)));
      return json(req, { ok: true });
    }

    // ----- everything below acts on one assigned order -----
    const { data: o } = await db.from("orders").select("*").eq("ref", clean(b.ref, 40)).maybeSingle();
    if (!o || o.rider_id !== me.user_id || o.order_type !== "delivery") return json(req, { error: "This delivery isn’t assigned to you." }, 403);
    const done = !ACTIVE.includes(o.status) || !!o.delivered_at;
    if (done) return json(req, { error: "This delivery is already finished." }, 409);

    if (a === "accept") { // stops the ringing; the customer now sees who is bringing their order
      if (!o.rider_accepted_at) {
        await db.from("orders").update({ rider_accepted_at: new Date().toISOString() }).eq("id", o.id).eq("rider_id", me.user_id).is("rider_accepted_at", null);
        await log(o.id, "accepted");
        // @ts-ignore EdgeRuntime is provided by Supabase
        EdgeRuntime.waitUntil(pushOrder(db, o.id, { title: "🛵 " + first(me.name) + " is your rider", body: `${first(me.name)}${me.vehicle_model ? " · " + me.vehicle_model : ""}${me.vehicle_color ? " (" + me.vehicle_color + ")" : ""} will bring ${o.ref}. Tap to see them.`, url: custUrl(o), tag: "rider-" + o.ref }).catch((e) => console.error(e)));
      }
      return json(req, { ok: true });
    }

    if (a === "decline") { // hand it back before leaving the store; auto-dispatch offers it to the next rider (never back to you)
      if (o.out_at) return json(req, { error: "You already started this delivery. Call the store if you can’t finish it." }, 409);
      await log(o.id, "declined", { reason: clean(b.reason, 120) || null });
      await db.from("orders").update({ rider_id: null, rider_notified_at: null, pool_notified_at: null }).eq("id", o.id).eq("rider_id", me.user_id);
      return json(req, { ok: true });
    }

    if (a === "locate") { // access log: every time a rider opens the customer's location
      const { data: t } = await db.from("delivery_tracks").select("cust_lat, cust_lng, cust_acc, cust_at, cust_sharing").eq("order_id", o.id).single();
      await log(o.id, "locate", { had_gps: t?.cust_lat != null });
      return json(req, { cust: t?.cust_lat != null ? { lat: t.cust_lat, lng: t.cust_lng, acc: t.cust_acc, at: t.cust_at } : o.drop_lat != null ? { lat: o.drop_lat, lng: o.drop_lng, acc: o.drop_acc, at: o.created_at, pin: true } : null, sharing: t?.cust_sharing || "none", address: o.delivery_address, landmark: o.delivery_landmark });
    }

    if (["start", "arrived", "delivered", "message", "call"].includes(a) && !o.rider_accepted_at) await db.from("orders").update({ rider_accepted_at: new Date().toISOString() }).eq("id", o.id).is("rider_accepted_at", null); // acting on it = accepted

    if (a === "start") {
      if (o.status !== "ready") return json(req, { error: "The order isn’t ready yet. Wait until the store marks it ready." }, 409);
      if (o.out_at) return json(req, { ok: true });
      await db.from("orders").update({ out_at: new Date().toISOString() }).eq("id", o.id);
      await log(o.id, "out_for_delivery");
      await googleEstimate(db, o.id); // the promised time for this trip (KPI); the store estimate stays if Google can't answer
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(pushOrder(db, o.id, { title: "🛵 Your order is on the way", body: `${first(me.name)} is bringing ${o.ref} to you. Tap to follow live.`, url: custUrl(o), tag: "out-" + o.ref }).catch((e) => console.error(e)));
      return json(req, { ok: true });
    }

    if (a === "arrived") {
      if (!o.out_at) return json(req, { error: "Tap “Start delivery” first." }, 409);
      if (!o.arrived_at) {
        await db.from("orders").update({ arrived_at: new Date().toISOString() }).eq("id", o.id);
        await log(o.id, "arrived");
        // @ts-ignore EdgeRuntime is provided by Supabase
        EdgeRuntime.waitUntil(pushOrder(db, o.id, { title: "📍 Your rider is here", body: `${first(me.name)} has arrived with ${o.ref}.`, url: custUrl(o), tag: "ready-" + o.ref }).catch((e) => console.error(e)));
      }
      return json(req, { ok: true });
    }

    if (a === "delivered") {
      if (!o.out_at) return json(req, { error: "Tap “Start delivery” first." }, 409);
      const upd: Record<string, unknown> = { status: "completed", delivered_at: new Date().toISOString() };
      if (o.payment_status !== "paid") {
        if (o.payment_status === "pay_at_counter" && b.cash_collected === true) {
          Object.assign(upd, { payment_status: "paid", paid_with: o.paid_with === "qrph" ? "qrph" : "cash", paid_at: new Date().toISOString(), cod_collected: true });
        } else return json(req, { error: o.payment_status === "pay_at_counter" ? `Collect ₱${o.total} and tick “I collected the payment”.` : "This order isn’t paid yet. Call the store before handing it over." }, 409);
      }
      await db.from("orders").update(upd).eq("id", o.id);
      await log(o.id, "delivered", upd.cod_collected ? { cod: o.total } : null);
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(pushOrder(db, o.id, { title: "✅ Delivered — enjoy!", body: `${o.ref} was delivered. Thank you for ordering from The Brew Box.`, url: custUrl(o), tag: "done-" + o.ref }).catch((e) => console.error(e)));
      return json(req, { ok: true });
    }

    if (a === "message") {
      const body = clean(b.body, 1000);
      if (!body) return json(req, { error: "Type a message first." }, 422);
      const { error } = await db.from("order_messages").insert({ order_id: o.id, sender: "rider", body, channel: "rider", rider_id: me.user_id, staff_id: me.user_id });
      if (error) throw error;
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(pushOrder(db, o.id, { title: "💬 " + first(me.name) + " (your rider)", body: body.slice(0, 120), url: custUrl(o) + "#chat", tag: "rmsg-" + o.ref }).catch((e) => console.error(e)));
      await db.from("order_messages").update({ read_by_store_at: new Date().toISOString() }).eq("order_id", o.id).eq("channel", "rider").eq("sender", "customer").is("read_by_store_at", null);
      return json(req, { ok: true });
    }
    if (a === "read") {
      await db.from("order_messages").update({ read_by_store_at: new Date().toISOString() }).eq("order_id", o.id).eq("channel", "rider").eq("sender", "customer").is("read_by_store_at", null);
      return json(req, { ok: true });
    }

    if (a === "call") {
      const kind = ["ring", "connected", "ended", "missed", "declined", "failed"].includes(String(b.kind)) ? String(b.kind) : "";
      if (!kind) return json(req, { error: "Unknown call event." }, 400);
      await log(o.id, "call_" + kind, b.secs ? { secs: Math.min(36000, Number(b.secs) || 0) } : null);
      // @ts-ignore EdgeRuntime is provided by Supabase
      if (kind === "ring") EdgeRuntime.waitUntil(pushOrder(db, o.id, { title: "📞 Your rider is calling", body: `${first(me.name)} is calling about ${o.ref}. Open to answer.`, url: custUrl(o) + "#call", tag: "call-" + o.ref }).catch((e) => console.error(e)));
      return json(req, { ok: true });
    }

    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
