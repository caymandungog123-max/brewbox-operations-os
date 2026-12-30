import { admin, json, cors, siteFor, syncOrder, createCheckout, createGcash, createHitpay, createPaymongo, closePaymongo, friendlyError } from "./shared.ts";
import { vapidKeys, emailTeam, pushRider, metres } from "./notify.ts";

// The customer's order page. Every action needs the order's private access token from the order link.
const MAX_RECEIPT = 5 * 1024 * 1024;
// Same rules as place-order batchBlock(): when a customer can still add a batch to their first order.
function batchBlock(o: any): string | null {
  if (!o || o.status === "cancelled") return "Your first order was cancelled.";
  if (o.archived_at) return "This order is closed.";
  const age = Date.now() - Date.parse(o.created_at);
  if (o.order_type === "dine_in") return age > 4 * 3600e3 ? "This table order is from a while ago." : null;
  if (o.status === "completed" || age > 6 * 3600e3) return "This order is done.";
  if (o.order_type === "delivery" && (o.out_at || o.delivered_at)) return "Your rider already left.";
  return null;
}
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    const ref = String(b.ref || "").slice(0, 40), token = String(b.token || "");
    if (!/^[0-9a-f-]{36}$/i.test(token)) return json(req, { error: "Order not found." }, 404);
    const db = admin();
    const { data: o } = await db.from("orders").select("id, ref, access_token").eq("ref", ref).maybeSingle();
    if (!o || o.access_token !== token) return json(req, { error: "Order not found." }, 404);
    let full: any = await syncOrder(db, ref);
    const retryable = full.payment_method === "online" && ["pending", "failed", "expired", "cancelled"].includes(full.payment_status) && full.status !== "cancelled";

    if (b.action === "retry") {
      if (!retryable) return json(req, { error: "This order can’t be paid online again." }, 409);
      try { const co = full.gateway === "xendit" ? await createGcash(db, full, siteFor(req)) : full.gateway === "hitpay" ? await createHitpay(db, full, siteFor(req)) : full.gateway === "paymongo" ? await createPaymongo(db, full, siteFor(req)) : await createCheckout(db, full, siteFor(req)); return json(req, { redirectUrl: co.redirectUrl }); }
      catch (e) { return json(req, { error: (e as Error).message }, 502); }
    }
    if (b.action === "pay_at_counter") {
      const { data: st } = await db.from("store_settings").select("accept_cash").eq("id", 1).single();
      if (!retryable || !st?.accept_cash) return json(req, { error: "Pay-at-counter isn’t available for this order." }, 409);
      // an open PayMongo page is closed first, so the order can't be paid online and at the counter
      if (full.gateway === "paymongo" && !(await closePaymongo(db, full))) return json(req, { error: "This order is already paid online. Please refresh the page." }, 409);
      const { data: u } = await db.from("orders").update({ payment_method: "cash", payment_status: "pay_at_counter", maya_error: null }).eq("ref", ref).select().single();
      full = u;
    }

    /* ----- delivery: the customer's own location, chat with the rider, call events ----- */
    const isDelivery = full.order_type === "delivery";
    const ended = ["completed", "cancelled"].includes(full.status) || !!full.delivered_at;
    const riderUrl = `/rider.html#${full.ref}`;
    if (b.action === "location" || b.action === "location_status") {
      if (!isDelivery) return json(req, { error: "Location sharing is only for delivery orders." }, 409);
      if (ended) return json(req, { error: "This delivery has ended, so your location is no longer shared." }, 409);
      const { data: tr } = await db.from("delivery_tracks").select("cust_sharing").eq("order_id", full.id).single();
      if (b.action === "location") {
        const lat = Number(b.lat), lng = Number(b.lng), acc = Number(b.acc);
        if (!(lat >= 4 && lat <= 22 && lng >= 115 && lng <= 128)) return json(req, { error: "That location is outside the Philippines. Please try again." }, 422);
        await db.from("delivery_tracks").update({ cust_lat: lat, cust_lng: lng, cust_acc: Number.isFinite(acc) ? Math.min(acc, 99999) : null, cust_at: new Date().toISOString(), cust_sharing: "sharing" }).eq("order_id", full.id);
        if (tr?.cust_sharing !== "sharing") await db.from("delivery_events").insert({ order_id: full.id, rider_id: full.rider_id, actor: "customer", kind: "location_shared" });
      } else {
        const st = ["declined", "stopped", "blocked"].includes(String(b.status)) ? String(b.status) : "stopped";
        // Stopping or declining removes the coordinates right away.
        await db.from("delivery_tracks").update({ cust_sharing: st, cust_lat: null, cust_lng: null, cust_acc: null, cust_at: null }).eq("order_id", full.id);
        if (tr?.cust_sharing !== st) await db.from("delivery_events").insert({ order_id: full.id, rider_id: full.rider_id, actor: "customer", kind: "location_" + st });
      }
    }
    if (b.action === "call") {
      if (!isDelivery || !full.rider_id || ended) return json(req, { error: "Calling is available once a rider is on your delivery." }, 409);
      const kind = ["ring", "connected", "ended", "missed", "declined", "failed"].includes(String(b.kind)) ? String(b.kind) : "";
      if (!kind) return json(req, { error: "Unknown call event." }, 400);
      await db.from("delivery_events").insert({ order_id: full.id, rider_id: full.rider_id, actor: "customer", kind: "call_" + kind, meta: b.secs ? { secs: Math.min(36000, Number(b.secs) || 0) } : null });
      // @ts-ignore EdgeRuntime is provided by Supabase
      if (kind === "ring") EdgeRuntime.waitUntil(pushRider(db, full.rider_id, { title: "📞 " + String(full.customer_name).split(" ")[0] + " is calling", body: `About order ${full.ref}. Open to answer.`, url: riderUrl, tag: "call-" + full.ref }).catch((e) => console.error(e)));
      return json(req, { ok: true });
    }

    if (b.action === "message" && b.channel === "rider") {
      if (!isDelivery || !full.rider_id || ended) return json(req, { error: "You can message the rider once one is on your delivery." }, 409);
      const body = clean(b.body, 1000);
      if (body.length < 1) return json(req, { error: "Type a message first." }, 422);
      const { count } = await db.from("order_messages").select("id", { count: "exact", head: true }).eq("order_id", full.id).eq("sender", "customer").gte("created_at", new Date(Date.now() - 10 * 60e3).toISOString());
      if ((count || 0) >= 15) return json(req, { error: "That’s a lot of messages at once. Please wait a moment or call the rider." }, 429);
      const { error } = await db.from("order_messages").insert({ order_id: full.id, sender: "customer", body, channel: "rider", rider_id: full.rider_id });
      if (error) throw error;
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(pushRider(db, full.rider_id, { title: "💬 " + String(full.customer_name).split(" ")[0] + " · " + full.ref, body: body.slice(0, 120), url: riderUrl, tag: "msg-" + full.ref }).catch((e) => console.error(e)));
    } else if (b.action === "message") {
      const body = clean(b.body, 1000);
      if (body.length < 1) return json(req, { error: "Type a message first." }, 422);
      const { count } = await db.from("order_messages").select("id", { count: "exact", head: true }).eq("order_id", full.id).eq("sender", "customer").gte("created_at", new Date(Date.now() - 10 * 60e3).toISOString());
      if ((count || 0) >= 10) return json(req, { error: "That’s a lot of messages at once. Please wait a few minutes or call 0926 288 6064." }, 429);
      const { error } = await db.from("order_messages").insert({ order_id: full.id, sender: "customer", body });
      if (error) throw error;
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(emailTeam(db, `Message about order ${full.ref}`, [["Order", full.ref], ["Customer", `${full.customer_name} · ${full.phone}`], ["Status", `${full.status} · payment ${full.payment_status}`], ["Message", body]]).catch((e) => console.error(e)));
    }
    if (b.action === "message" || b.action === "read") {
      await db.from("order_messages").update({ read_by_customer_at: new Date().toISOString() }).eq("order_id", full.id).neq("sender", "customer").is("read_by_customer_at", null);
    }

    if (b.action === "push_subscribe") {
      const s = b.sub || {};
      const endpoint = String(s.endpoint || ""), p256dh = String(s.keys?.p256dh || ""), auth = String(s.keys?.auth || "");
      if (!/^https:\/\/[^\s]{10,900}$/.test(endpoint) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) return json(req, { error: "This phone can’t receive notifications." }, 422);
      const { count } = await db.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("order_id", full.id);
      if ((count || 0) >= 5) return json(req, { ok: true });
      await db.from("push_subscriptions").upsert({ order_id: full.id, endpoint, p256dh, auth, last_error: null }, { onConflict: "endpoint" });
      return json(req, { ok: true });
    }

    if (b.action === "receipt") {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ""));
      if (!m) return json(req, { error: "Please choose a photo or screenshot (JPG, PNG or WebP)." }, 422);
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > MAX_RECEIPT) return json(req, { error: "That picture is too big. Please send a screenshot under 5 MB." }, 413);
      const path = `${full.ref}/${Date.now()}.${m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg"}`;
      const up = await db.storage.from("receipts").upload(path, bytes, { contentType: m[1], upsert: false });
      if (up.error) throw up.error;
      const upd: Record<string, unknown> = { receipt_path: path, receipt_uploaded_at: new Date().toISOString() };
      const pref = clean(b.pay_ref, 40).replace(/\s+/g, "");
      if (pref && /^[A-Za-z0-9-]{6,30}$/.test(pref) && full.payment_status !== "paid") upd.pay_ref = pref;
      const { data: u } = await db.from("orders").update(upd).eq("id", full.id).select().single();
      full = u || full;
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(emailTeam(db, `Receipt sent for order ${full.ref}`, [["Order", full.ref], ["Customer", `${full.customer_name} · ${full.phone}`], ["Total", "₱" + full.total], ["Reference", full.pay_ref || "—"], ["Where", "See the receipt on the order in the back office"]]).catch((e) => console.error(e)));
    }

    if (b.action === "cancel") {
      // Customers can cancel only before paying and before the team starts making it. Paid orders go through chat (refunds).
      if (full.status !== "new" || ["paid", "refunded", "pending"].includes(full.payment_status)) return json(req, { error: full.payment_status === "paid" ? "This order is already paid, so it can’t be cancelled here. Send us a message below or call 0926 288 6064." : full.payment_status === "pending" ? "Your payment is still being confirmed. Please wait a moment, or send us a message below." : "We’ve already started your order, so it can’t be cancelled here. Please talk to us below or call 0926 288 6064." }, 409);
      const reason = clean(b.reason, 200) || null;
      const { data: u } = await db.from("orders").update({ status: "cancelled", cancelled_by: "customer", cancel_reason: reason }).eq("id", full.id).eq("status", "new").select().single();
      if (!u) return json(req, { error: "This order just changed. Please refresh." }, 409);
      full = u;
      await db.from("push_subscriptions").delete().eq("order_id", full.id);
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(emailTeam(db, `Order ${full.ref} cancelled by the customer`, [["Order", full.ref], ["Customer", `${full.customer_name} · ${full.phone}`], ["Total", "₱" + full.total], ["Reason", reason || "—"]]).catch((e) => console.error(e)));
    }

    if (b.action === "ready_seen") {
      if (["ready", "completed"].includes(full.status) && !full.ready_seen_at) {
        const { data: u } = await db.from("orders").update({ ready_seen_at: new Date().toISOString() }).eq("id", full.id).is("ready_seen_at", null).select().single();
        full = u || full;
      }
    }

    if (b.action === "picked_up") {
      if (!["paid", "pay_at_counter"].includes(full.payment_status) && full.status !== "completed") return json(req, { error: "This order isn’t finished yet." }, 409);
      const upd: Record<string, unknown> = { customer_picked_up_at: new Date().toISOString() };
      if (full.status === "ready") upd.status = "completed";
      const { data: u } = await db.from("orders").update(upd).eq("id", full.id).select().single();
      full = u || full;
    }

    if (b.action === "rate") { // 1-5 stars for the rider, once, after the delivery is done
      if (!isDelivery || !full.rider_id || !full.delivered_at) return json(req, { error: "You can rate your rider once the delivery is done." }, 409);
      const stars = Math.round(Number(b.stars));
      if (!(stars >= 1 && stars <= 5)) return json(req, { error: "Pick 1 to 5 stars." }, 422);
      const { error } = await db.from("delivery_ratings").insert({ order_id: full.id, rider_id: full.rider_id, stars, comment: clean(b.comment, 300) || null });
      if (error && !/duplicate/i.test(error.message)) throw error;
      if (error) return json(req, { error: "You already rated this delivery. Thank you!" }, 409);
    }

    const { data: msgs } = await db.from("order_messages").select("sender, body, created_at, read_by_customer_at, read_by_store_at, channel").eq("order_id", full.id).order("created_at").limit(300);
    let delivery: Record<string, unknown> | null = null;
    if (isDelivery) {
      const { data: tr } = await db.from("delivery_tracks").select("*").eq("order_id", full.id).maybeSingle();
      let rider: Record<string, unknown> | null = null;
      if (full.rider_id && full.rider_accepted_at) { // shown once the rider has accepted the job
        const { data: r } = await db.from("admins").select("name, phone, vehicle, vehicle_model, vehicle_color, plate_no, photo_path").eq("user_id", full.rider_id).maybeSingle();
        const { data: rs } = await db.from("delivery_ratings").select("stars").eq("rider_id", full.rider_id).limit(1000);
        const n = (rs || []).length, avg = n ? Math.round((rs || []).reduce((t: number, x: any) => t + x.stars, 0) / n * 10) / 10 : null;
        // a glance of their good work for peace of mind: recent kind words from other customers (4-5 stars, not hidden by the owner,
        // no names) and how many trips they've made. The on-time KPI itself is never sent to customers.
        const { data: good } = await db.from("delivery_ratings").select("stars, comment, created_at").eq("rider_id", full.rider_id).eq("hidden", false)
          .gte("stars", 4).not("comment", "is", null).neq("order_id", full.id).order("created_at", { ascending: false }).limit(3);
        const { count: trips } = await db.from("orders").select("id", { count: "exact", head: true }).eq("rider_id", full.rider_id).eq("order_type", "delivery").not("delivered_at", "is", null);
        if (r) rider = { name: String(r.name || "Your rider").split(" ")[0], phone: ended ? null : r.phone, vehicle: r.vehicle, model: r.vehicle_model, color: r.vehicle_color, plate: r.plate_no,
          photo: r.photo_path ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/rider-photos/${r.photo_path}` : null, rating: avg, ratings: n, trips: trips || 0,
          reviews: (good || []).filter((g: any) => String(g.comment || "").trim()).map((g: any) => ({ stars: g.stars, comment: g.comment, at: g.created_at })) };
      }
      const { data: myRate } = full.delivered_at ? await db.from("delivery_ratings").select("stars").eq("order_id", full.id).maybeSingle() : { data: null };
      const live = !!(tr && full.rider_id && full.out_at && !ended && tr.rider_lat != null);
      const { data: st } = await db.from("store_settings").select("store_lat, store_lng").eq("id", 1).single();
      delivery = {
        address: full.delivery_address, landmark: full.delivery_landmark, fee: full.delivery_fee, rider, accepted: !!full.rider_accepted_at, my_rating: myRate?.stars ?? null, can_rate: !!(full.delivered_at && full.rider_id && !myRate),
        assigned_at: full.assigned_at, out_at: full.out_at, arrived_at: full.arrived_at, delivered_at: full.delivered_at, cod_collected: full.cod_collected,
        sharing: tr?.cust_sharing || "none", shared_at: tr?.cust_at || null, ended,
        track_key: full.rider_id && !ended ? tr?.track_key : null,
        rider_loc: live ? { lat: tr.rider_lat, lng: tr.rider_lng, heading: tr.rider_heading, at: tr.rider_at } : null,
        distance_m: live && tr.cust_lat != null ? metres(tr.rider_lat, tr.rider_lng, tr.cust_lat, tr.cust_lng) : null,
        store: st?.store_lat != null ? { lat: st.store_lat, lng: st.store_lng } : null,
      };
    }
    // "Order another batch": the first order and its batches (2, 3, ...), and whether one more can still be added.
    const rootRef = full.parent_ref || full.ref;
    const { data: rootRow } = full.parent_ref ? await db.from("orders").select("ref, order_type, status, created_at, out_at, delivered_at, archived_at").eq("ref", full.parent_ref).maybeSingle() : { data: full };
    const { data: kids } = await db.from("orders").select("ref, batch_no, status, total, payment_status, created_at").eq("parent_ref", rootRef).order("batch_no");
    const batch = { of: full.parent_ref || null, no: full.batch_no || 1, can_add: !batchBlock(rootRow), why_not: batchBlock(rootRow),
      list: (kids || []).map((k: any) => ({ ref: k.ref, no: k.batch_no, status: k.status, total: k.total, paid: k.payment_status === "paid", mine: k.ref === full.ref })) };
    let vapid: string | null = null;
    try { vapid = (await vapidKeys(db)).pub; } catch (e) { console.error("vapid", e); }
    return json(req, {
      ref: full.ref, name: String(full.customer_name).split(" ")[0], order_type: full.order_type, table_no: full.table_no,
      items: full.items, total: full.total, container_fee: full.container_fee || 0, container_due: full.container_due || 0, batch, converted: !!full.converted_at, payment_method: full.payment_method, gateway: full.gateway, payment_status: full.payment_status, paid_with: full.paid_with, qr_ref: full.pay_ref ? true : false,
      status: full.status, created_at: full.created_at, is_test: full.is_test, preparing_at: full.preparing_at, ready_at: full.ready_at, picked_up_at: full.customer_picked_up_at,
      ready_seen: !!full.ready_seen_at, cancelled_by: full.cancelled_by, can_cancel: full.status === "new" && !["paid", "refunded", "pending"].includes(full.payment_status),
      receipt_sent: !!full.receipt_path, messages: (msgs || []).map((x: any) => ({ from: x.sender, body: x.body, at: x.created_at, ch: x.channel, unread: x.sender !== "customer" && !x.read_by_customer_at, seen: x.sender === "customer" && !!x.read_by_store_at })), vapid, delivery,
      payment_error: friendlyError(full.maya_error), can_retry: full.payment_method === "online" && ["pending", "failed", "expired", "cancelled"].includes(full.payment_status) && full.status !== "cancelled",
    });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Could not load your order." }, 500);
  }
});
