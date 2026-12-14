import { admin, paySettings, syncOrder, hitpaySignatureOk } from "./shared.ts";
// HitPay calls this when a payment request completes (Developers > Webhook Endpoints > payment_request.completed).
// 1) the Hitpay-Signature header must match the HMAC of the raw body with our saved webhook salt,
// 2) we then ask HitPay itself (with the API key) before marking anything paid.
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const ps = await paySettings(db);
  const raw = await req.text();
  if (!(await hitpaySignatureOk(raw, req.headers.get("hitpay-signature"), ps.hitpay_salt))) return new Response("forbidden", { status: 403 });
  let payload: any = {};
  try { payload = JSON.parse(raw); } catch { return new Response("bad request", { status: 400 }); }
  const d = payload?.data || payload;
  const orderRef = String(d?.reference_number || "").slice(0, 40);
  await db.from("webhook_events").insert({ source_ip: "hitpay", event_name: String(req.headers.get("hitpay-event-type") || d?.status || "").slice(0, 40), rrn: orderRef, payload });
  if (orderRef) {
    // the request id must belong to this order before we sync it
    const { data: o } = await db.from("orders").select("ref, hitpay_request_id").eq("ref", orderRef).maybeSingle();
    if (o && (!d?.id || !o.hitpay_request_id || o.hitpay_request_id === String(d.id))) {
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(syncOrder(db, orderRef).catch((e) => console.error("sync", e)));
    }
  }
  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
});
