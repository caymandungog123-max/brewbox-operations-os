import { admin, paySettings, syncOrder, hitpaySignatureOk, hitpayGet, hitpayPaid } from "./shared.ts";
import { isCateringRef, settleCateringPay } from "./catpay.ts";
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
  if (orderRef.startsWith("TOP-")) { // TBB Wallet top-up: credit only after HitPay itself confirms it
    const { data: tp } = await db.from("wallet_topups").select("ref, amount, status, hitpay_request_id").eq("ref", orderRef).maybeSingle();
    if (tp && tp.status === "pending" && tp.hitpay_request_id && (!d?.id || tp.hitpay_request_id === String(d.id))) {
      const pr = await hitpayGet(ps, tp.hitpay_request_id);
      if (pr && String(pr.reference_number) === tp.ref) {
        const ok = hitpayPaid(pr), st = String(pr.status || "").toLowerCase();
        if (ok.paid) { // the database credits only the exact amount asked; any other amount is held for the Owner
          const t = String(ok.pay?.payment_type || "").toLowerCase();
          await db.rpc("wallet_api", { p: { action: "topup_paid", ref: tp.ref, amount: ok.amount, paid_with: /qr/.test(t) ? "qrph" : /card/.test(t) ? "card" : t.slice(0, 20) || "hitpay" } });
        } else if (st === "expired" || st === "failed") await db.rpc("wallet_api", { p: { action: "topup_failed", ref: tp.ref, status: st } });
      }
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }
  if (isCateringRef(orderRef)) { // catering bill payment: record it only after HitPay itself confirms it
    const { data: cp } = await db.from("catering_payments").select("ref, hitpay_request_id").eq("ref", orderRef).maybeSingle();
    if (cp?.hitpay_request_id && (!d?.id || cp.hitpay_request_id === String(d.id))) {
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(settleCateringPay(db, ps, cp.ref, cp.hitpay_request_id).catch((e) => console.error("catering sync", e)));
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }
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
