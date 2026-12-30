import { admin, paySettings, syncOrder } from "./shared.ts";
import { pmSignatureOk, pmLive } from "./paymongo.ts";
import { settlePaymongoTopup } from "./pmtopup.ts";
import { isCateringRef, settleCateringPay } from "./catpay.ts";
// PayMongo calls this when a checkout session is paid (event checkout_session.payment.paid; set up from the back office → Payments).
// 1) the Paymongo-Signature header must match the HMAC of the raw body with our saved webhook secret (live or test, by our key),
// 2) we then ask PayMongo itself (secret key) about that session before marking anything paid. Nothing here refunds or moves money out.
const ok = () => new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const ps = await paySettings(db);
  const raw = await req.text();
  if (!(await pmSignatureOk(raw, req.headers.get("paymongo-signature"), ps.paymongo_webhook_secret, pmLive(ps.paymongo_secret_key)))) return new Response("forbidden", { status: 403 });
  let payload: any = {};
  try { payload = JSON.parse(raw); } catch { return new Response("bad request", { status: 400 }); }
  const ev = payload?.data?.attributes || {};
  const ses = ev?.data || {};
  const sid = String(ses?.id || "").slice(0, 60);
  const ref = String(ses?.attributes?.reference_number || "").slice(0, 40);
  await db.from("webhook_events").insert({ source_ip: "paymongo", event_name: String(ev.type || "").slice(0, 40), rrn: ref, payload });
  if (ev.type !== "checkout_session.payment.paid" || !sid.startsWith("cs_") || !ref) return ok();

  const work = async () => {
    if (ref.startsWith("TOP-")) { // TBB Wallet top-up: the session must be this top-up's own
      const { data: tp } = await db.from("wallet_topups").select("ref, status, gateway, paymongo_session_id").eq("ref", ref).maybeSingle();
      if (tp && tp.status === "pending" && tp.gateway === "paymongo" && tp.paymongo_session_id === sid) await settlePaymongoTopup(db, ps, tp);
      return;
    }
    if (isCateringRef(ref)) { // catering bill payment: the database checks the session id again
      const { data: cp } = await db.from("catering_payments").select("ref, hitpay_request_id").eq("ref", ref).maybeSingle();
      if (cp?.hitpay_request_id === sid) await settleCateringPay(db, ps, cp.ref, sid);
      return;
    }
    const { data: o } = await db.from("orders").select("ref, gateway, paymongo_session_id").eq("ref", ref).maybeSingle();
    if (o && o.gateway === "paymongo" && o.paymongo_session_id === sid) await syncOrder(db, ref);
  };
  // answer fast; finish the check with PayMongo in the background
  // @ts-ignore EdgeRuntime is provided by Supabase
  EdgeRuntime.waitUntil(work().catch((e) => console.error("paymongo sync", e)));
  return ok();
});
