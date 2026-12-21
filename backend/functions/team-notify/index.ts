import { admin, json, cors } from "./shared.ts";
import { pushStaff } from "./notify.ts";

// Called by the database (pg_net) when a web order lands (cash / QR) or an online payment turns PAID.
// Safe to call by anyone: it rings only once per order (team_notified_at), only about a real order, only on staff phones.
const TYPE: Record<string, string> = { dine_in: "Dine-in", take_out: "Pick up", delivery: "Delivery" };
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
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
