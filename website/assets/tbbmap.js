/* The Brew Box delivery map (Leaflet + OpenStreetMap). Real coordinates only: markers appear only when a
   position has actually been shared. The rider marker glides smoothly between real GPS updates. */
(function () {
  function icon(html, size) { return L.divIcon({ className: 'tbbm', html: html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }); }
  var css = document.createElement('style');
  css.textContent = '.tbbm{background:none;border:0}' +
    '.tbbm-rider{width:46px;height:46px;border-radius:50%;background:#182D09;color:#fff;display:grid;place-items:center;font-size:22px;box-shadow:0 6px 18px rgba(16,32,10,.45),0 0 0 4px rgba(255,255,255,.9);position:relative}' +
    '.tbbm-rider.stale{background:#8C8C80}' +
    '.tbbm-moto{display:block;width:30px;height:28px;background:url(/assets/img/logo-moto.svg) center/contain no-repeat}' +
    '.tbbm-rider::after{content:"";position:absolute;inset:-10px;border-radius:50%;border:2px solid rgba(24,45,9,.35);animation:tbbmp 2s ease-out infinite}' +
    '.tbbm-rider.stale::after{display:none}' +
    '@keyframes tbbmp{0%{transform:scale(.7);opacity:1}100%{transform:scale(1.5);opacity:0}}' +
    '.tbbm-dest{width:40px;height:40px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#B5562B;box-shadow:0 6px 14px rgba(0,0,0,.3),0 0 0 3px #fff;display:grid;place-items:center}' +
    '.tbbm-dest span{transform:rotate(45deg);font-size:18px}' +
    '.tbbm-store{width:30px;height:30px;border-radius:50%;background:#F5EEDF;border:2px solid #182D09;display:grid;place-items:center;font-size:15px}' +
    '@media (prefers-reduced-motion: reduce){.tbbm-rider::after{animation:none}}';
  document.head.appendChild(css);

  function create(el, opts) {
    opts = opts || {};
    var map = L.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false, tap: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
    var rider = null, dest = null, store = null, destCircle = null, anim = null, follow = true, fitted = false;
    map.on('dragstart zoomstart', function (e) { if (e && e.originalEvent) follow = false; });
    function glide(m, to) {
      var from = m.getLatLng(), t0 = performance.now(), dur = 1200;
      if (anim) cancelAnimationFrame(anim);
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce || from.distanceTo(to) > 3000) { m.setLatLng(to); return; }
      (function step(now) {
        var k = Math.min(1, (now - t0) / dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        m.setLatLng([from.lat + (to.lat - from.lat) * e, from.lng + (to.lng - from.lng) * e]);
        if (k < 1) anim = requestAnimationFrame(step);
      })(t0);
    }
    function fit() {
      var pts = [rider, dest, store].filter(Boolean).map(function (m) { return m.getLatLng(); });
      if (!pts.length) return;
      if (pts.length === 1) map.setView(pts[0], 16); else map.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 17 });
      fitted = true;
    }
    var api = {
      map: map,
      setRider: function (lat, lng, stale) {
        if (lat == null) { if (rider) { map.removeLayer(rider); rider = null; } return; }
        var ll = L.latLng(lat, lng);
        if (!rider) { rider = L.marker(ll, { icon: icon('<div class="tbbm-rider" role="img" aria-label="Your rider"><i class="tbbm-moto"></i></div>', 46), zIndexOffset: 1000, keyboard: false }).addTo(map); if (!fitted || follow) fit(); }
        else glide(rider, ll);
        var dv = rider.getElement && rider.getElement(); if (dv && dv.firstChild) dv.firstChild.classList.toggle('stale', !!stale);
        if (follow && dest) { var b = L.latLngBounds([ll, dest.getLatLng()]); if (!map.getBounds().pad(-0.1).contains(b)) map.fitBounds(b, { padding: [48, 48], maxZoom: 17 }); }
      },
      setDest: function (lat, lng, acc, label) {
        if (lat == null) { if (dest) { map.removeLayer(dest); dest = null; } if (destCircle) { map.removeLayer(destCircle); destCircle = null; } return; }
        var ll = L.latLng(lat, lng);
        if (!dest) { dest = L.marker(ll, { icon: icon('<div class="tbbm-dest" role="img" aria-label="' + (label || 'Delivery location') + '"><span>🏠</span></div>', 40), keyboard: false }).addTo(map); if (!fitted || follow) fit(); }
        else dest.setLatLng(ll);
        if (acc && acc < 2000) { if (!destCircle) destCircle = L.circle(ll, { radius: acc, color: '#B5562B', weight: 1, fillOpacity: .08 }).addTo(map); else destCircle.setLatLng(ll).setRadius(acc); }
      },
      setStore: function (lat, lng) {
        if (lat == null || store) return;
        store = L.marker([lat, lng], { icon: icon('<div class="tbbm-store" role="img" aria-label="The Brew Box">☕</div>', 30), keyboard: false }).addTo(map);
        if (!fitted) fit();
      },
      recenter: function () { follow = true; fit(); },
      invalidate: function () { setTimeout(function () { map.invalidateSize(); }, 60); },
      destroy: function () { if (anim) cancelAnimationFrame(anim); map.remove(); },
    };
    return api;
  }
  function metres(aLat, aLng, bLat, bLng) {
    var R = 6371000, r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
    var h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.pow(Math.sin(dLng / 2), 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  }
  function ago(iso) {
    if (!iso) return ''; var s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    return s < 10 ? 'just now' : s < 60 ? s + ' s ago' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago';
  }
  function fmtDist(m) { return m == null ? '' : m < 1000 ? m + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km'; }
  // Google Maps turn-by-turn to exact coordinates (no API key needed).
  function navUrl(lat, lng) { return 'https://www.google.com/maps/dir/?api=1&destination=' + lat + ',' + lng + '&travelmode=driving&dir_action=navigate'; }
  window.TBBMap = { create: create, metres: metres, ago: ago, fmtDist: fmtDist, navUrl: navUrl };
})();
