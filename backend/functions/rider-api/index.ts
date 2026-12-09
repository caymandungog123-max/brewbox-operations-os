import { admin, json, cors } from "./shared.ts";
import { pushOrder, vapidKeys } from "./notify.ts";

// Rider portal API. Every call needs a signed-in, active rider, and every order action checks the order is assigned to that rider.
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max);
const ACTIVE = ["new", "preparing", "ready"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: me } = await db.from("admins").select("user_id, name, phone, vehicle, role, active, must_change_password").eq("user_id", u.user.id).maybeSingle();
    if (!me || me.role !== "rider" || me.active === false) return json(req, { error: "This account isn’t an active rider account." }, 403);
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || "");
    const log = (order_id: string, kind: string, meta?: unknown) => db.from("delivery_events").insert({ order_id, rider_id: me.user_id, actor: "rider", actor_id: me.user_id, kind, meta: meta ?? null });
    const custUrl = (o: any) => `/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}`;
    const first = (n: string) => String(n || "").split(" ")[0];

    if (a === "me") {
      let vapid: string | null = null; try { vapid = (await vapidKeys(db)).pub; } catch (_e) { /* push optional */ }
      return json(req, { name: me.name, phone: me.phone, vehicle: me.vehicle, must_change_password: me.must_change_password, vapid });
    }

    if (a === "push_subscribe") {
      const s = b.sub || {};
      const endpoint = String(s.endpoint || ""), p256dh = String(s.keys?.p256dh || ""), auth = String(s.keys?.auth || "");
      if (!/^https:\/\/[^\s]{10,900}$/.test(endpoint) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) return json(req, { error: "This phone can’t receive notifications." }, 422);
      await db.from("push_subscriptions").upsert({ rider_id: me.user_id, order_id: null, endpoint, p256dh, auth, last_error: null }, { onConflict: "endpoint" });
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
      const tby = new Map((tracks || []).map((t: any) => [t.order_id, t]));
      const out = (rows || []).map((o: any) => {
        const t: any = tby.get(o.id) || {}, done = !ACTIVE.includes(o.status) || !!o.delivered_at;
        return {
          id: o.id, ref: o.ref, status: o.status, created_at: o.created_at, ready_at: o.ready_at, assigned_at: o.assigned_at, out_at: o.out_at, arrived_at: o.arrived_at, delivered_at: o.delivered_at, done,
          customer: done ? first(o.customer_name) : o.customer_name, phone: done ? null : o.phone, address: done ? null : o.delivery_address, landmark: done ? null : o.delivery_landmark, notes: o.notes,
          items: o.items, total: o.total, delivery_fee: o.delivery_fee, payment_status: o.payment_status, payment_method: o.payment_method, paid_with: o.paid_with,
          collect: o.payment_status === "paid" ? 0 : o.total, cod_collected: o.cod_collected,
          track_key: done ? null : t.track_key, sharing: t.cust_sharing || "none",
          cust: !done && t.cust_lat != null ? { lat: t.cust_lat, lng: t.cust_lng, acc: t.cust_acc, at: t.cust_at } : null,
          messages: done ? [] : (msgs || []).filter((m: any) => m.order_id === o.id).map((m: any) => ({ from: m.sender, body: m.body, at: m.created_at, unread: m.sender === "customer" && !m.read_by_store_at, seen: m.sender === "rider" && !!m.read_by_customer_at })),
        };
      });
      return json(req, { orders: out });
    }

    // ----- everything below acts on one assigned order -----
    const { data: o } = await db.from("orders").select("*").eq("ref", clean(b.ref, 40)).maybeSingle();
    if (!o || o.rider_id !== me.user_id || o.order_type !== "delivery") return json(req, { error: "This delivery isn’t assigned to you." }, 403);
    const done = !ACTIVE.includes(o.status) || !!o.delivered_at;
    if (done) return json(req, { error: "This delivery is already finished." }, 409);

    if (a === "locate") { // access log: every time a rider opens the customer's location
      const { data: t } = await db.from("delivery_tracks").select("cust_lat, cust_lng, cust_acc, cust_at, cust_sharing").eq("order_id", o.id).single();
      await log(o.id, "locate", { had_gps: t?.cust_lat != null });
      return json(req, { cust: t?.cust_lat != null ? { lat: t.cust_lat, lng: t.cust_lng, acc: t.cust_acc, at: t.cust_at } : null, sharing: t?.cust_sharing || "none", address: o.delivery_address, landmark: o.delivery_landmark });
    }

    if (a === "start") {
      if (o.status !== "ready") return json(req, { error: "The order isn’t ready yet. Wait until the store marks it ready." }, 409);
      if (o.out_at) return json(req, { ok: true });
      await db.from("orders").update({ out_at: new Date().toISOString() }).eq("id", o.id);
      await log(o.id, "out_for_delivery");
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
