/* On-duty Brew Box riders shown to customers as small anonymous moto icons (like Grab).
   Positions come rounded and nudged from the database (riders_on_map): no names, no exact spots. */
(function () {
  'use strict';
  var css = document.createElement('style');
  css.textContent = '.tbbrn{width:30px;height:30px;border-radius:50%;background:#182D09;box-shadow:0 0 0 3px #fff,0 4px 10px rgba(0,0,0,.3);display:grid;place-items:center}' +
    '.tbbrn i{display:block;width:20px;height:18px;background:url(/assets/img/logo-moto.svg) center/contain no-repeat}' +
    '.tbbrn-badge{position:absolute;left:10px;top:10px;z-index:500;background:#182D09;color:#F5EEDF;border-radius:999px;padding:6px 12px;font:800 12px Manrope,system-ui,sans-serif;letter-spacing:.06em;box-shadow:0 4px 12px rgba(0,0,0,.25);pointer-events:none}';
  document.head.appendChild(css);
  function attach(map) {
    if (!map || map._tbbrn) return; var layer = L.layerGroup().addTo(map), badge = document.createElement('div'), alive = true, t = null;
    badge.className = 'tbbrn-badge'; badge.hidden = true; map.getContainer().appendChild(badge);
    function load() {
      if (!alive) return;
      window.TBB.rest('rpc/riders_on_map').then(function (rows) {
        if (!alive) return; layer.clearLayers();
        (rows || []).forEach(function (r) { L.marker([r.lat, r.lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: '', html: '<div class="tbbrn" aria-hidden="true"><i></i></div>', iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(layer); });
        var n = (rows || []).length; badge.hidden = !n; badge.textContent = '🛵 ' + n + ' rider' + (n === 1 ? '' : 's') + ' on duty near you';
      }).catch(function () {});
      t = setTimeout(load, 20000);
    }
    load();
    map._tbbrn = { stop: function () { alive = false; clearTimeout(t); try { map.removeLayer(layer); } catch (e) {} badge.remove(); map._tbbrn = null; } };
  }
  function detach(map) { if (map && map._tbbrn) map._tbbrn.stop(); }
  window.TBBRidersNear = { attach: attach, detach: detach };
})();
