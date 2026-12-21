import { admin, syncOrder, paySettings } from "./shared.ts";
import { isTopupRef, settleMayaTopup } from "./mayatopup.ts";
// Maya calls this after a payment changes. We never trust the payload:
// we re-check the payment with Maya using the secret key before marking an order paid.
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const payload: any = await req.json().catch(() => ({}));
  const rrn = String(payload?.requestReferenceNumber || payload?.rrn || payload?.referenceNumber || "").slice(0, 40);
  const ev = String(payload?.status || payload?.paymentStatus || payload?.name || "").slice(0, 40);
  await db.from("webhook_events").insert({ source_ip: ip, event_name: ev, rrn, payload });
  if (rrn) {
    // respond fast; finish the check in the background
    // @ts-ignore EdgeRuntime is provided by Supabase
    EdgeRuntime.waitUntil((isTopupRef(rrn) // a TBB Wallet top-up: ask Maya, then the database adds it only for the exact amount
      ? paySettings(db).then((ps) => settleMayaTopup(db, ps, rrn))
      : syncOrder(db, rrn)).catch((e) => console.error("sync", e)));
  }
  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
});
