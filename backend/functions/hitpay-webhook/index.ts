import { admin, paySettings, syncHitpay, hitpaySignatureOk } from "./shared.ts";
// HitPay calls this when a payment request changes (Developers → Webhook Endpoints, event payment_request.completed).
// We check the Hitpay-Signature (HMAC-SHA256 of the raw body with the webhook salt), and then still ask HitPay
// with our API key what really happened before marking anything paid. The body itself is never trusted.
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const ps = await paySettings(db);
  const raw = await req.text();
  const sig = req.headers.get("hitpay-signature") || "";
  if (!ps.hitpay_salt || !(await hitpaySignatureOk(raw, sig, ps.hitpay_salt))) return new Response("forbidden", { status: 403 });
  let payload: any = {};
  try { payload = JSON.parse(raw); } catch { return new Response("bad request", { status: 400 }); }
  const d = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  // A payment request carries our order ref; a charge event carries the request id it belongs to.
  const orderRef = String(d?.reference_number || d?.payment_request?.reference_number || "").slice(0, 40);
  const requestId = String(d?.payment_request_id || d?.payment_request?.id || (Array.isArray(d?.payments) ? d.id : "") || d?.id || "").slice(0, 40);
  const ev = (req.headers.get("hitpay-event-object") || "") + "." + (req.headers.get("hitpay-event-type") || "");
  await db.from("webhook_events").insert({ source_ip: "hitpay", event_name: ev.slice(0, 40), rrn: orderRef || requestId, payload });
  const { data: o } = orderRef
    ? await db.from("orders").select("*").eq("ref", orderRef).maybeSingle()
    : await db.from("orders").select("*").eq("hitpay_request_id", requestId).maybeSingle();
  if (o && o.gateway === "hitpay" && o.payment_method === "online" && !["paid", "refunded"].includes(o.payment_status)) {
    // @ts-ignore EdgeRuntime is provided by Supabase
    EdgeRuntime.waitUntil(syncHitpay(db, o, /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : undefined).catch((e) => console.error("hitpay sync", e)));
  }
  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
});
