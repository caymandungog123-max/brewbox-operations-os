// Which delivery rate covers a map pin? Same logic as website/assets/zonegeo.js: keep the two in step.
// The pin is checked against the official barangay boundaries (table barangay_areas); each delivery rate lists the barangays it
// covers (delivery_zones.areas). A rate with no barangay (e.g. a sitio) counts only inside its own point + radius, and only when
// no listed barangay covers the pin.
type Pt = { lat: number; lng: number };
function inRing(lng: number, lat: number, r: number[][]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export function inArea(a: any, p: Pt) {
  if (p.lat < a.min_lat || p.lat > a.max_lat || p.lng < a.min_lng || p.lng > a.max_lng) return false;
  for (const poly of a.geom as number[][][][]) {
    if (!inRing(p.lng, p.lat, poly[0])) continue;
    if (!poly.slice(1).some((h) => inRing(p.lng, p.lat, h))) return true;
  }
  return false;
}
export function meters(a: Pt, b: Pt) {
  return Math.sqrt(((a.lat - b.lat) * 110570) ** 2 + ((a.lng - b.lng) * 111320 * Math.cos(a.lat * Math.PI / 180)) ** 2);
}
export function matchZone(zones: any[], areas: any[], p: Pt): { zone: any | null; area: any | null } {
  const area = areas.find((a) => inArea(a, p)) || null;
  if (area) { const z = zones.find((z) => (z.areas || []).includes(area.psgc)); if (z) return { zone: z, area }; }
  let best: { z: any; d: number } | null = null;
  for (const z of zones) {
    if ((z.areas || []).length || z.lat == null) continue;
    const d = meters(z, p) / 1000;
    if (d <= Number(z.radius_km) && (!best || d < best.d)) best = { z, d };
  }
  return { zone: best ? best.z : null, area };
}
