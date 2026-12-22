import { admin, json, cors } from "./shared.ts";
import { pushOrder, pushRider } from "./notify.ts";

// Called by the database (pg_net) right after a delivery is auto-dispatched or lands in the open pool.
// Safe to call by anyone: it only sends alerts that haven't been sent yet, about a real assignment, to the right phones.
const ACTIVE = ["new", "preparing", "ready"];
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    const id = String(b.order_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json(req, { error: "bad id" }, 400);
    const db = admin();
    const { data: o } = await db.from("orders").select("id, ref, status, order_type, rider_id, offline_rider_id, offline_rider_name, rider_notified_at, pool_notified_at, payment_status, total, delivery_landmark, delivery_address, customer_name, access_token, delivered_at, archived_at").eq("id", id).maybeSingle();
    if (!o || o.order_type !== "delivery" || !ACTIVE.includes(o.status) || o.delivered_at || o.archived_at) return json(req, { ok: true, skipped: true });
    // the store gave it to an offline rider (no app): stop every app rider's alert and tell the customer who is coming
    if (b.offline) {
      if (!o.offline_rider_id) return json(req, { ok: true, skipped: true });
      const { data: rs } = await db.from("admins").select("user_id").eq("role", "rider").eq("active", true);
      await Promise.allSettled((rs || []).map((r: any) => pushRider(db, r.user_id, { title: "✓ " + o.ref + " was taken", body: "The store gave this delivery to another rider.", url: "/rider.html", tag: "job-" + o.ref, cancel: true } as any)));
      await pushOrder(db, o.id, { title: o.offline_rider_name === "Our store team" ? "🏪 Our store team will deliver your order" : "🛵 " + (o.offline_rider_name || "Your rider") + " is your rider", body: `${o.offline_rider_name || "Our rider"} will bring ${o.ref} once it’s packed.`, url: `/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}`, tag: "rider-" + o.ref }).catch(() => 0);
      return json(req, { ok: true, cancelled: (rs || []).length });
    }
    // the kitchen moved: tell the assigned rider it's being prepared, then page them like a restaurant pager when it's ready
    if (b.stage) {
      const ready = b.stage === "ready", col = ready ? "rider_ready_notified_at" : "rider_prep_notified_at";
      if (!o.rider_id || o.status !== (ready ? "ready" : "preparing")) return json(req, { ok: true, skipped: true });
      const { data: mine } = await db.from("orders").update({ [col]: new Date().toISOString() }).eq("id", o.id).eq("rider_id", o.rider_id).is(col, null).is("out_at", null).select("id");
      if (!mine?.length) return json(req, { ok: true, already: true });
      const url = `/rider.html#${encodeURIComponent(o.ref)}`;
      await pushRider(db, o.rider_id, ready
        ? { title: "🔔 READY FOR PICK-UP · " + o.ref, body: "The store has the order ready. Tap, then ON MY WAY TO THE STORE.", url, tag: "ready-" + o.ref }
        : { title: "☕ " + o.ref + " is being prepared", body: "We’ll ring you when it’s ready for pick-up.", url, tag: "prep-" + o.ref });
      return json(req, { ok: true, notified: b.stage });
    }
    const where = String(o.delivery_landmark || o.delivery_address || "").slice(0, 60);
    const collect = o.payment_status === "paid" ? "Paid online" : `Collect ₱${o.total}`;

    if (o.rider_id) {
      const { data: claimed } = await db.from("orders").update({ rider_notified_at: new Date().toISOString() }).eq("id", o.id).eq("rider_id", o.rider_id).is("rider_notified_at", null).select("id");
      if (!claimed?.length) return json(req, { ok: true, already: true });
      // the customer is told who their rider is once the rider taps ACCEPT (rider-api)
      await pushRider(db, o.rider_id, { title: "🛵 New delivery — tap ACCEPT", body: `${o.ref} · ${where} · ${collect}`, url: `/rider.html#${encodeURIComponent(o.ref)}`, tag: "job-" + o.ref });
      return json(req, { ok: true, notified: "rider" });
    }

    if (o.offline_rider_id || !["paid", "pay_at_counter"].includes(o.payment_status)) return json(req, { ok: true, skipped: true });
    const { data: claimed } = await db.from("orders").update({ pool_notified_at: new Date().toISOString() }).eq("id", o.id).is("rider_id", null).is("pool_notified_at", null).select("id");
    if (!claimed?.length) return json(req, { ok: true, already: true });
    const { data: riders } = await db.from("admins").select("user_id, on_duty").eq("role", "rider").eq("active", true);
    const onDuty = (riders || []).filter((r: any) => r.on_duty);
    const targets = onDuty.length ? onDuty : (riders || []); // nobody on duty → wake every active rider
    await Promise.allSettled(targets.map((r: any) => pushRider(db, r.user_id, {
      title: "📦 Delivery waiting — tap to accept", body: `${o.ref} · ${where} · ${collect}${onDuty.length ? "" : " · Go On duty to take it"}`, url: `/rider.html#${encodeURIComponent(o.ref)}`, tag: "job-" + o.ref,
    })));
    return json(req, { ok: true, notified: "pool", riders: targets.length });
  } catch (e) {
    console.error(e);
    return json(req, { error: "failed" }, 500);
  }
});
