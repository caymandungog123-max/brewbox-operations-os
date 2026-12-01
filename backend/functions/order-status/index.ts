import { admin, json, cors, syncOrder } from "./shared.ts";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    const ref = String(b.ref || "").slice(0, 40), token = String(b.token || "");
    if (!/^[0-9a-f-]{36}$/i.test(token)) return json(req, { error: "Order not found." }, 404);
    const db = admin();
    const { data: o } = await db.from("orders").select("ref, access_token").eq("ref", ref).maybeSingle();
    if (!o || o.access_token !== token) return json(req, { error: "Order not found." }, 404);
    const full: any = await syncOrder(db, ref);
    return json(req, {
      ref: full.ref, name: String(full.customer_name).split(" ")[0], order_type: full.order_type, table_no: full.table_no,
      items: full.items, total: full.total, payment_method: full.payment_method, payment_status: full.payment_status,
      status: full.status, created_at: full.created_at, is_test: full.is_test,
    });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Could not load your order." }, 500);
  }
});
