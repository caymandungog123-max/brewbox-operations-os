import { admin, paySettings, syncOrder } from "./shared.ts";
// Xendit calls this when a GCash payment changes. We check the callback token Xendit signs every call with,
// and then re-check the charge with Xendit itself before marking anything paid.
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const db = admin();
  const ps = await paySettings(db);
  const token = req.headers.get("x-callback-token") || "";
  if (!ps.xendit_callback_token || token !== ps.xendit_callback_token) return new Response("forbidden", { status: 403 });
  const payload: any = await req.json().catch(() => ({}));
  const d = payload?.data || payload;
  // Our order refs are 15 characters (TBB-YYMMDD-XXXX); retries add a suffix to Xendit's reference.
  const orderRef = String(d?.metadata?.order_ref || String(d?.reference_id || "").slice(0, 15)).slice(0, 40);
  await db.from("webhook_events").insert({ source_ip: "xendit", event_name: String(payload?.event || d?.status || "").slice(0, 40), rrn: orderRef, payload });
  if (orderRef) {
    // @ts-ignore EdgeRuntime is provided by Supabase
    EdgeRuntime.waitUntil(syncOrder(db, orderRef).catch((e) => console.error("sync", e)));
  }
  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
});
