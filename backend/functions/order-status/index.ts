import { admin, json, cors, siteFor, syncOrder, createCheckout, createGcash, friendlyError } from "./shared.ts";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    const ref = String(b.ref || "").slice(0, 40), token = String(b.token || "");
    if (!/^[0-9a-f-]{36}$/i.test(token)) return json(req, { error: "Order not found." }, 404);
    const db = admin();
    const { data: o } = await db.from("orders").select("ref, access_token").eq("ref", ref).maybeSingle();
    if (!o || o.access_token !== token) return json(req, { error: "Order not found." }, 404);
    let full: any = await syncOrder(db, ref);
    const retryable = full.payment_method === "online" && ["pending", "failed", "expired", "cancelled"].includes(full.payment_status) && full.status !== "cancelled";

    if (b.action === "retry") {
      if (!retryable) return json(req, { error: "This order can’t be paid online again." }, 409);
      try { const co = full.gateway === "xendit" ? await createGcash(db, full, siteFor(req)) : await createCheckout(db, full, siteFor(req)); return json(req, { redirectUrl: co.redirectUrl }); }
      catch (e) { return json(req, { error: (e as Error).message }, 502); }
    }
    if (b.action === "pay_at_counter") {
      const { data: st } = await db.from("store_settings").select("accept_cash").eq("id", 1).single();
      if (!retryable || !st?.accept_cash) return json(req, { error: "Pay-at-counter isn’t available for this order." }, 409);
      const { data: u } = await db.from("orders").update({ payment_method: "cash", payment_status: "pay_at_counter", maya_error: null }).eq("ref", ref).select().single();
      full = u;
    }
    return json(req, {
      ref: full.ref, name: String(full.customer_name).split(" ")[0], order_type: full.order_type, table_no: full.table_no,
      items: full.items, total: full.total, payment_method: full.payment_method, gateway: full.gateway, payment_status: full.payment_status, paid_with: full.paid_with, qr_ref: full.pay_ref ? true : false,
      status: full.status, created_at: full.created_at, is_test: full.is_test,
      payment_error: friendlyError(full.maya_error), can_retry: full.payment_method === "online" && ["pending", "failed", "expired", "cancelled"].includes(full.payment_status) && full.status !== "cancelled",
    });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Could not load your order." }, 500);
  }
});
