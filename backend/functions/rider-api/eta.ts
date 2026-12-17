// Google Maps travel-time estimate for one delivery (store -> customer pin), taken when the rider taps "Start delivery".
// Needs the edge-function secret GOOGLE_MAPS_API_KEY (Routes API enabled). Without it, or if Google doesn't answer in
// 5 seconds, the delivery keeps the store estimate the database already wrote, so the KPI record is never blocked.
// One call per delivery: Routes API "Compute Routes Pro" (traffic-aware), 5,000 free calls a month.
export async function googleEstimate(db: any, orderId: string): Promise<void> {
  const key = Deno.env.get("GOOGLE_MAPS_API_KEY");
  if (!key) return;
  const { data: o } = await db.from("orders").select("drop_lat, drop_lng").eq("id", orderId).maybeSingle();
  const { data: st } = await db.from("store_settings").select("store_lat, store_lng").limit(1).maybeSingle();
  if (o?.drop_lat == null || st?.store_lat == null) return;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.duration,routes.distanceMeters" },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: st.store_lat, longitude: st.store_lng } } },
        destination: { location: { latLng: { latitude: o.drop_lat, longitude: o.drop_lng } } },
        travelMode: "DRIVE", routingPreference: "TRAFFIC_AWARE", regionCode: "PH",
      }),
    });
    const j = await r.json().catch(() => ({}));
    const route = j?.routes?.[0];
    const sec = parseInt(String(route?.duration || "").replace(/s$/, ""));
    if (!r.ok || !(sec > 0)) { console.error("google eta", r.status, JSON.stringify(j).slice(0, 300)); return; }
    await db.from("delivery_kpi").update({ est_sec: Math.max(60, sec), est_m: route.distanceMeters ?? null, est_source: "google", est_at: new Date().toISOString() })
      .eq("order_id", orderId);
  } catch (e) {
    console.error("google eta", e);
  } finally {
    clearTimeout(timer);
  }
}
