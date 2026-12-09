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
    const { data: o } = await db.from("orders").select("id, ref, status, order_type, rider_id, rider_notified_at, pool_notified_at, payment_status, total, delivery_landmark, delivery_address, customer_name, access_token, delivered_at, archived_at").eq("id", id).maybeSingle();
    if (!o || o.order_type !== "delivery" || !ACTIVE.includes(o.status) || o.delivered_at || o.archived_at) return json(req, { ok: true, skipped: true });
    const where = String(o.delivery_landmark || o.delivery_address || "").slice(0, 60);
    const collect = o.payment_status === "paid" ? "Paid online" : `Collect ₱${o.total}`;

    if (o.rider_id) {
      const { data: claimed } = await db.from("orders").update({ rider_notified_at: new Date().toISOString() }).eq("id", o.id).eq("rider_id", o.rider_id).is("rider_notified_at", null).select("id");
      if (!claimed?.length) return json(req, { ok: true, already: true });
      const { data: r } = await db.from("admins").select("name").eq("user_id", o.rider_id).maybeSingle();
      await Promise.allSettled([
        pushRider(db, o.rider_id, { title: "🛵 New delivery for you", body: `${o.ref} · ${where} · ${collect}`, url: `/rider.html#${encodeURIComponent(o.ref)}`, tag: "job-" + o.ref }),
        pushOrder(db, o.id, { title: "🛵 Your rider is assigned", body: `${String(r?.name || "Your rider").split(" ")[0]} will bring ${o.ref} once it’s packed.`, url: `/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}`, tag: "rider-" + o.ref }),
      ]);
      return json(req, { ok: true, notified: "rider" });
    }

    if (!["paid", "pay_at_counter"].includes(o.payment_status)) return json(req, { ok: true, skipped: true });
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
