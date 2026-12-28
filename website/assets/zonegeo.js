/* Which delivery rate covers a map pin? The pin is checked against the official barangay boundaries (table barangay_areas)
   and each delivery rate lists the barangays it covers (delivery_zones.areas). A rate with no barangay (e.g. a sitio) counts
   only inside its own point + radius, and only when no listed barangay covers the pin.
   Same logic as backend/functions/place-order/zones.ts: keep the two in step. */
(function (root) {
  function inRing(lng, lat, r) {
    var c = false;
    for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
      var xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function inArea(a, p) {
    if (p.lat < a.min_lat || p.lat > a.max_lat || p.lng < a.min_lng || p.lng > a.max_lng) return false;
    for (var k = 0; k < a.geom.length; k++) {
      var poly = a.geom[k];
      if (!inRing(p.lng, p.lat, poly[0])) continue;
      var hole = false; for (var h = 1; h < poly.length; h++) if (inRing(p.lng, p.lat, poly[h])) hole = true;
      if (!hole) return true;
    }
    return false;
  }
  function meters(a, b) { return Math.sqrt(Math.pow((a.lat - b.lat) * 110570, 2) + Math.pow((a.lng - b.lng) * 111320 * Math.cos(a.lat * Math.PI / 180), 2)); }
  function match(zones, areas, p) {
    var area = null, i;
    for (i = 0; i < areas.length; i++) if (inArea(areas[i], p)) { area = areas[i]; break; }
    if (area) for (i = 0; i < zones.length; i++) if ((zones[i].areas || []).indexOf(area.psgc) >= 0) return { zone: zones[i], area: area };
    var best = null;
    for (i = 0; i < zones.length; i++) {
      var z = zones[i]; if ((z.areas || []).length || z.lat == null) continue;
      var d = meters(z, p) / 1000; if (d <= Number(z.radius_km) && (!best || d < best.d)) best = { z: z, d: d };
    }
    return { zone: best ? best.z : null, area: area };
  }
  root.TBBZoneGeo = { match: match, meters: meters, inArea: inArea };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.TBBZoneGeo;
})(typeof window !== 'undefined' ? window : globalThis);
