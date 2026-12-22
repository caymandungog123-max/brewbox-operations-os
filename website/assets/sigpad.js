/* The Brew Box — signature pad (finger, stylus or mouse). Used for rider cash-outs in the back office and the rider app.
   TBBSig.mount(el) draws a box in el and returns { empty(), clear(), png() } where png() is a data:image/png URL. */
(function () {
  'use strict';
  function mount(el, opts) {
    opts = opts || {};
    el.innerHTML = '<div style="position:relative;border:2px dashed #B9A783;border-radius:14px;background:#FFFDF8;touch-action:none">' +
      '<canvas style="display:block;width:100%;height:' + (opts.height || 180) + 'px;border-radius:12px;cursor:crosshair" aria-label="Signature box: sign with your finger"></canvas>' +
      '<span style="position:absolute;left:14px;bottom:10px;font-size:12px;color:#8A7A60;pointer-events:none">✍ Sign here</span>' +
      '<button type="button" style="position:absolute;right:8px;top:8px;font:700 12px Manrope,sans-serif;border:0;border-radius:999px;background:#EFE6D3;color:#182D09;padding:6px 12px;cursor:pointer">CLEAR</button></div>';
    var c = el.querySelector('canvas'), x = c.getContext('2d'), drawn = 0, last = null, dpr = Math.max(1, window.devicePixelRatio || 1);
    function size() {
      var w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
      var keep = drawn ? c.toDataURL() : null;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      x.setTransform(dpr, 0, 0, dpr, 0, 0); x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#10200A'; x.lineWidth = 2.6;
      if (keep) { var im = new Image(); im.onload = function () { x.drawImage(im, 0, 0, w, h); }; im.src = keep; }
    }
    function pt(e) { var r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    c.addEventListener('pointerdown', function (e) { e.preventDefault(); try { c.setPointerCapture(e.pointerId); } catch (_e) {} last = pt(e); x.beginPath(); x.arc(last.x, last.y, 1.2, 0, 7); x.fillStyle = '#10200A'; x.fill(); });
    c.addEventListener('pointermove', function (e) { if (!last) return; e.preventDefault(); var p = pt(e); x.beginPath(); x.moveTo(last.x, last.y); x.lineTo(p.x, p.y); x.stroke(); drawn += Math.abs(p.x - last.x) + Math.abs(p.y - last.y); last = p; });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (k) { c.addEventListener(k, function () { last = null; }); });
    el.querySelector('button').addEventListener('click', function () { x.clearRect(0, 0, c.width, c.height); drawn = 0; });
    window.addEventListener('resize', size); setTimeout(size, 0);
    return {
      empty: function () { return drawn < 40; }, // a dot or a tiny scratch isn't a signature
      clear: function () { x.clearRect(0, 0, c.width, c.height); drawn = 0; },
      png: function () { // white background so it prints and shows the same everywhere
        var o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
        var ox = o.getContext('2d'); ox.fillStyle = '#fff'; ox.fillRect(0, 0, o.width, o.height); ox.drawImage(c, 0, 0);
        return o.toDataURL('image/png');
      },
    };
  }
  window.TBBSig = { mount: mount };
})();
