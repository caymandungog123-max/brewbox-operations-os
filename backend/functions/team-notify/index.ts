import { admin, json, cors } from "./shared.ts";
import { pushStaff, vapidKeys } from "./notify.ts";

// Called by the database (pg_net) when a web order lands (cash / QR) or an online payment turns PAID.
// Safe to call by anyone: it rings only once per order (team_notified_at), only about a real order, only on staff phones.
const TYPE: Record<string, string> = { dine_in: "Dine-in", take_out: "Pick up", delivery: "Delivery" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    // Staff phones sign up for alerts here (signed-in owner or anyone with the Orders permission)
    if (b.action) {
      const db0 = admin();
      const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await db0.auth.getUser(jwt);
      if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
      const { data: me } = await db0.from("admins").select("user_id, role, perms, active").eq("user_id", u.user.id).maybeSingle();
      const okStaff = me && me.active !== false && me.role !== "rider" && (me.role === "owner" || (Array.isArray(me.perms) && me.perms.includes("orders")));
      if (!okStaff) return json(req, { error: "Order alerts are for the team that handles orders." }, 403);
      if (b.action === "push_key") return json(req, { key: (await vapidKeys(db0)).pub });
      if (b.action === "push_test") {
        const n = await pushStaff(db0, [me.user_id], { title: "🔔 Test alert — The Brew Box", body: "This is how a new order will ring on this phone. Tap to open the back office.", url: "/admin.html#orders", tag: "neworder-test" });
        return json(req, n ? { ok: true, phones: n } : { error: "No phone of yours is set up for alerts yet. Tap the alerts button first." }, n ? 200 : 409);
      }
      const s = b.sub || {};
      const endpoint = String(s.endpoint || ""), p256dh = String(s.keys?.p256dh || ""), auth = String(s.keys?.auth || "");
      if (b.action === "push_off") { if (endpoint) await db0.from("push_subscriptions").delete().eq("endpoint", endpoint).eq("staff_id", me.user_id); return json(req, { ok: true }); }
      if (b.action !== "push_subscribe") return json(req, { error: "Unknown action" }, 400);
      if (!/^https:\/\/\S{10,900}$/.test(endpoint) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) return json(req, { error: "This phone can’t receive notifications." }, 422);
      await db0.from("push_subscriptions").delete().eq("endpoint", endpoint).not("staff_id", "is", null);
      const { error } = await db0.from("push_subscriptions").insert({ staff_id: me.user_id, endpoint, p256dh, auth });
      if (error) return json(req, { error: error.message }, 400);
      const { count } = await db0.from("push_subscriptions").select("id", { count: "exact", head: true }).not("staff_id", "is", null);
      return json(req, { ok: true, team_phones: count || 0 });
    }
    const id = String(b.order_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json(req, { error: "bad id" }, 400);
    const db = admin();
    const { data: claimed } = await db.from("orders").update({ team_notified_at: new Date().toISOString() })
      .eq("id", id).is("team_notified_at", null).in("payment_status", ["paid", "pay_at_counter"]).not("status", "in", "(cancelled,completed)")
      .select("id, ref, order_type, total, payment_status, payment_method, customer_name, table_no, is_test, items");
    const o: any = claimed?.[0];
    if (!o) return json(req, { ok: true, skipped: true });
    const { data: staff } = await db.from("admins").select("user_id, role, perms, active").eq("active", true);
    const ids = (staff || []).filter((s: any) => s.role !== "rider" && (s.role === "owner" || (Array.isArray(s.perms) && s.perms.includes("orders")))).map((s: any) => s.user_id);
    const n = (Array.isArray(o.items) ? o.items : []).filter((l: any) => l?.kind !== "container").reduce((t: number, l: any) => t + (Number(l?.qty) || 0), 0);
    const pay = o.payment_status === "paid" ? "PAID online" : `₱${o.total} to collect`;
    const sent = await pushStaff(db, ids, {
      title: `🔔 ${o.is_test ? "TEST · " : ""}New order ${o.ref}`,
      body: `${TYPE[o.order_type] || o.order_type}${o.table_no ? " · Table " + o.table_no : ""} · ${n} item${n === 1 ? "" : "s"} · ₱${o.total} · ${pay}${o.customer_name ? " · " + o.customer_name : ""}`,
      url: "/admin.html#orders", tag: "neworder-" + o.ref,
    });
    return json(req, { ok: true, phones: sent });
  } catch (e) {
    console.error(e);
    return json(req, { error: "failed" }, 500);
  }
});
