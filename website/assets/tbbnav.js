/* TBB Nav — The Brew Box's own in-app navigation for riders (no jump to Google Maps).
   Full-screen map with the customer's exact shared pin, the rider's live position and heading, the road route,
   distance, time left and the next turn. Map: OpenStreetMap data (CARTO tiles). Route: OSRM (open-source routing).
   Precision = the customer's shared GPS (accuracy circle shown). With no GPS, the typed address and landmark are shown. */
(function () {
  'use strict';
  var css = document.createElement('style');
  css.textContent =
    '.tnav{position:fixed;inset:0;z-index:3000;background:#EAE3D2;display:flex;flex-direction:column;font:15px/1.35 Manrope,system-ui,sans-serif;color:#182D09}' +
    '.tnav-map{flex:1;min-height:0}' +
    '.tnav-top{position:absolute;left:10px;right:10px;top:calc(10px + env(safe-area-inset-top));z-index:500;display:flex;flex-direction:column;gap:8px;pointer-events:none}' +
    '.tnav-turn{pointer-events:auto;background:#182D09;color:#F5EEDF;border-radius:18px;padding:12px 14px;display:flex;gap:12px;align-items:center;box-shadow:0 10px 26px rgba(0,0,0,.35)}' +
    '.tnav-turn .ar{font-size:34px;line-height:1;width:44px;text-align:center}' +
    '.tnav-turn b{display:block;font-size:20px}.tnav-turn span{font-size:14px;color:#C9D9A8}' +
    '.tnav-brand{align-self:flex-start;pointer-events:auto;background:rgba(245,238,223,.95);border-radius:999px;padding:5px 12px;font-weight:800;font-size:11.5px;letter-spacing:.14em;box-shadow:0 4px 12px rgba(0,0,0,.15)}' +
    '.tnav-bot{background:#FBF8F2;border-radius:22px 22px 0 0;padding:14px 14px calc(14px + env(safe-area-inset-bottom));box-shadow:0 -8px 24px rgba(0,0,0,.18);display:flex;flex-direction:column;gap:10px}' +
    '.tnav-eta{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}.tnav-eta b{font:600 28px Fraunces,Georgia,serif}.tnav-eta span{font-size:14px;color:#4A3B2C}' +
    '.tnav-who{font-size:14px;color:#4A3B2C}.tnav-who strong{color:#182D09}' +
    '.tnav-row{display:flex;gap:8px}.tnav-row button,.tnav-row a{flex:1;min-height:50px;border:0;border-radius:14px;font:800 13px Manrope,sans-serif;letter-spacing:.05em;cursor:pointer;text-decoration:none;display:flex;align-items:center;justify-content:center;gap:6px}' +
    '.tnav-close{background:#EFE6D3;color:#182D09}.tnav-call{background:#2B6A1F;color:#fff}.tnav-ctr{background:#182D09;color:#F5EEDF}' +
    '.tnav-g{font-size:12px;color:#6B5A45;text-align:center}.tnav-g a{color:#6B5A45}' +
    '.tnav-me{width:26px;height:26px;border-radius:50%;background:#2F6FDB;border:4px solid #fff;box-shadow:0 0 0 2px rgba(47,111,219,.35),0 4px 10px rgba(0,0,0,.35);position:relative}' +
    '.tnav-me i{position:absolute;left:50%;top:-15px;margin-left:-7px;width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:12px solid #2F6FDB;display:none}' +
    '.tnav-pin{width:46px;height:46px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#B5562B;box-shadow:0 6px 14px rgba(0,0,0,.35),0 0 0 3px #fff;display:grid;place-items:center}' +
    '.tnav-pin span{transform:rotate(45deg);font-size:20px}' +
    '.tnav-warn{pointer-events:auto;background:#FFF1C9;color:#5A3C00;border-radius:14px;padding:10px 12px;font-weight:700;font-size:13.5px;box-shadow:0 4px 12px rgba(0,0,0,.15)}';
  document.head.appendChild(css);

  var ARROW = { 'turn-left': '⬅', 'turn-right': '➡', 'sharp left': '↩', 'sharp right': '↪', 'slight left': '↖', 'slight right': '↗', left: '⬅', right: '➡', straight: '⬆', uturn: '⤵' };
  function fmtD(m) { return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km'; }
  function fmtT(s) { var m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function say(step) {
    var m = step.maneuver || {}, mod = m.modifier || '', t = m.type, road = step.name ? ' onto ' + step.name : '';
    if (t === 'arrive') return { ar: '🏠', txt: 'Arrive at the customer' };
    if (t === 'depart') return { ar: '⬆', txt: 'Head out' + (step.name ? ' on ' + step.name : '') };
    if (t === 'roundabout' || t === 'rotary') return { ar: '⟳', txt: 'At the roundabout, take exit ' + (m.exit || 1) + road };
    var ar = ARROW[mod] || (mod.indexOf('left') > -1 ? '⬅' : mod.indexOf('right') > -1 ? '➡' : '⬆');
    var verb = mod === 'straight' ? 'Continue straight' : mod === 'uturn' ? 'Make a U-turn' : 'Turn ' + mod;
    return { ar: ar, txt: verb + road };
  }

  function open(o) {
    // o: { dest:{lat,lng,acc}|null, name, address, landmark, ref, phone, onCall, googleUrl }
    var el = document.createElement('div'); el.className = 'tnav'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Navigation to ' + (o.name || 'the customer'));
    el.innerHTML = '<div class="tnav-map"></div>' +
      '<div class="tnav-top"><span class="tnav-brand">THE BREW BOX · RIDER NAV</span><div class="tnav-turn" hidden><span class="ar">⬆</span><span><b>—</b><span></span></span></div><div class="tnav-warn" hidden></div></div>' +
      '<div class="tnav-bot"><div class="tnav-eta"><b>Finding you…</b><span></span></div>' +
      '<div class="tnav-who"><strong>' + esc(o.name || 'Customer') + '</strong>' + (o.ref ? ' · ' + esc(o.ref) : '') + (o.address ? '<br>' + esc(o.address) : '') + (o.landmark ? '<br>📍 ' + esc(o.landmark) : '') + '</div>' +
      '<div class="tnav-row"><button type="button" class="tnav-close">✕ CLOSE</button><button type="button" class="tnav-ctr">◎ RECENTER</button>' + (o.onCall ? '<button type="button" class="tnav-call">📞 CALL</button>' : '') + '</div>' +
      (o.googleUrl ? '<div class="tnav-g">Need voice directions? <a href="' + esc(o.googleUrl) + '" target="_blank" rel="noopener">Open in Google Maps</a></div>' : '') + '</div>';
    document.body.appendChild(el); document.body.style.overflow = 'hidden';
    var q = function (s) { return el.querySelector(s); };
    var map = L.map(q('.tnav-map'), { zoomControl: false, attributionControl: true, tap: true });
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { maxZoom: 20, subdomains: 'abcd',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>' }).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    var me = null, pin = null, circle = null, line = null, follow = true, route = null, lastRoute = 0, lastPos = null, watch = null, lock = null, gone = false;
    map.on('dragstart', function () { follow = false; });

    if (o.dest) {
      pin = L.marker([o.dest.lat, o.dest.lng], { icon: L.divIcon({ className: '', html: '<div class="tnav-pin"><span>🏠</span></div>', iconSize: [46, 46], iconAnchor: [23, 46] }), zIndexOffset: 900 }).addTo(map);
      if (o.dest.acc && o.dest.acc < 3000) circle = L.circle([o.dest.lat, o.dest.lng], { radius: o.dest.acc, color: '#B5562B', weight: 1, fillOpacity: .1 }).addTo(map);
      map.setView([o.dest.lat, o.dest.lng], 16);
    } else {
      map.setView([8.65, 124.75], 13);
      var w = q('.tnav-warn'); w.hidden = false; w.textContent = 'The customer didn’t share a GPS pin. Go by the address and landmark below, and call them when you’re near.';
    }

    function fit() {
      var pts = [me && me.getLatLng(), pin && pin.getLatLng()].filter(Boolean);
      if (pts.length === 2) map.fitBounds(L.latLngBounds(pts), { padding: [70, 70], maxZoom: 18 }); else if (pts[0]) map.setView(pts[0], 17);
    }
    function getRoute(from) {
      if (!o.dest || gone) return;
      lastRoute = Date.now();
      var url = 'https://router.project-osrm.org/route/v1/driving/' + from.lng + ',' + from.lat + ';' + o.dest.lng + ',' + o.dest.lat + '?overview=full&geometries=geojson&steps=true';
      fetch(url).then(function (r) { return r.json(); }).then(function (j) {
        if (gone || !j || !j.routes || !j.routes[0]) return;
        route = j.routes[0];
        var pts = route.geometry.coordinates.map(function (c) { return [c[1], c[0]]; });
        if (line) line.setLatLngs(pts); else line = L.polyline(pts, { color: '#182D09', weight: 7, opacity: .85, lineCap: 'round' }).addTo(map);
        draw(from);
        if (follow) fit();
      }).catch(function () { draw(from); });
    }
    function distTo(a, b) { return L.latLng(a.lat, a.lng).distanceTo(L.latLng(b.lat, b.lng)); }
    function draw(pos) {
      if (!o.dest) { q('.tnav-eta b').textContent = 'Go to the address'; return; }
      var straight = distTo(pos, o.dest);
      if (straight < 40) { q('.tnav-eta b').textContent = 'You’ve arrived'; q('.tnav-eta span').textContent = 'The customer is within ' + Math.round(straight) + ' m'; q('.tnav-turn').hidden = true; return; }
      if (route) {
        // remaining = route length after the point of the route closest to the rider
        var ll = L.latLng(pos.lat, pos.lng), cs = route.geometry.coordinates, best = 0, bd = 1e12;
        for (var i = 0; i < cs.length; i++) { var d = ll.distanceTo([cs[i][1], cs[i][0]]); if (d < bd) { bd = d; best = i; } }
        var rem = 0; for (var k = best; k < cs.length - 1; k++) rem += L.latLng(cs[k][1], cs[k][0]).distanceTo([cs[k + 1][1], cs[k + 1][0]]);
        var secs = route.duration * (rem / Math.max(1, route.distance));
        q('.tnav-eta b').textContent = fmtT(secs); q('.tnav-eta span').textContent = fmtD(rem) + ' · arrive about ' + new Date(Date.now() + secs * 1000).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
        // next turn: the first step whose start lies ahead of the rider
        var steps = (route.legs[0] || {}).steps || [], next = null, nd = 0;
        for (var s = 0; s < steps.length; s++) {
          var loc = steps[s].maneuver.location, at = L.latLng(loc[1], loc[0]);
          if (s > 0 && ll.distanceTo(at) > 15) { var idx = -1, m2 = 1e12; for (var c2 = 0; c2 < cs.length; c2++) { var d2 = at.distanceTo([cs[c2][1], cs[c2][0]]); if (d2 < m2) { m2 = d2; idx = c2; } } if (idx > best) { next = steps[s]; nd = ll.distanceTo(at); break; } }
        }
        if (next) { var t = say(next); q('.tnav-turn').hidden = false; q('.tnav-turn .ar').textContent = t.ar; q('.tnav-turn b').textContent = fmtD(nd); q('.tnav-turn span span').textContent = t.txt; }
        if (bd > 70 && Date.now() - lastRoute > 8000) getRoute(pos); // left the route: find a new one
      } else { q('.tnav-eta b').textContent = fmtD(straight); q('.tnav-eta span').textContent = 'straight-line distance · finding the road route…'; }
    }
    function onPos(p) {
      if (gone) return;
      var pos = { lat: p.coords.latitude, lng: p.coords.longitude }, hd = p.coords.heading;
      if (!me) { me = L.marker([pos.lat, pos.lng], { icon: L.divIcon({ className: '', html: '<div class="tnav-me"><i></i></div>', iconSize: [26, 26], iconAnchor: [13, 13] }), zIndexOffset: 1000 }).addTo(map); fit(); getRoute(pos); }
      else me.setLatLng([pos.lat, pos.lng]);
      var dv = me.getElement && me.getElement(), arr = dv && dv.querySelector('i');
      if (arr) { if (hd != null && !isNaN(hd) && p.coords.speed > 1) { arr.style.display = 'block'; dv.firstChild.style.transform = 'rotate(' + hd + 'deg)'; } else arr.style.display = 'none'; }
      if (follow && route) map.panTo([pos.lat, pos.lng], { animate: true });
      if (Date.now() - lastRoute > 45000) getRoute(pos); // refresh time and traffic-free route now and then
      lastPos = pos; draw(pos);
    }
    if (navigator.geolocation) watch = navigator.geolocation.watchPosition(onPos, function (e) {
      q('.tnav-eta b').textContent = 'Location is off'; q('.tnav-eta span').textContent = e && e.code === 1 ? 'Allow location for this app to see yourself on the map.' : 'Waiting for GPS…';
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { lock = l; }).catch(function () {}); } catch (e) {}

    function close() { gone = true; if (watch != null) navigator.geolocation.clearWatch(watch); try { lock && lock.release(); } catch (e) {} map.remove(); el.remove(); document.body.style.overflow = ''; history.state && history.state.tnav && history.back(); }
    q('.tnav-close').onclick = close;
    q('.tnav-ctr').onclick = function () { follow = true; fit(); };
    if (o.onCall) q('.tnav-call').onclick = function () { o.onCall(); };
    try { history.pushState({ tnav: 1 }, ''); } catch (e) {}
    window.addEventListener('popstate', function pop() { window.removeEventListener('popstate', pop); if (!gone) { gone = true; if (watch != null) navigator.geolocation.clearWatch(watch); try { lock && lock.release(); } catch (e) {} map.remove(); el.remove(); document.body.style.overflow = ''; } });
    setTimeout(function () { map.invalidateSize(); }, 80);
    return { close: close, setDest: function (d) { if (!d || !pin) return; o.dest = d; pin.setLatLng([d.lat, d.lng]); if (circle) circle.setLatLng([d.lat, d.lng]); if (lastPos) getRoute(lastPos); } };
  }
  window.TBBNav = { open: open };
})();
