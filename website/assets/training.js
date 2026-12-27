/* The Brew Box back office: "How to handle orders" tab.
   Step videos (assets/vid/training/*.mp4, made by tools/training-videos/make.py from demo data)
   with the same steps written out, plus the house rules for orders. Read-only: nothing here
   touches orders, money or settings. */
(function () {
  'use strict';
  var box = document.getElementById('tr-lessons'); if (!box) return;
  var V = 'assets/vid/training/', loaded = false;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var GROUPS = [['all', 'All'], ['counter', 'Counter & bar'], ['delivery', 'Delivery & riders'], ['setup', 'Set-up']];
  var IN = { 'start-of-shift': ['counter'], 'setup-order-types': ['setup'], 'dine-in': ['counter'], 'take-out': ['counter'], 'delivery': ['delivery', 'counter'],
    'rider-app': ['delivery'], 'store-delivery': ['delivery'], 'kitchen-screens': ['counter'], 'cancel': ['counter'] };
  var group = 'all', lessons = [];
  function mins(s) { return s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60 ? s % 60 + ' sec' : '') : s + ' sec'; }
  function draw() {
    var bar = document.getElementById('tr-filter');
    bar.innerHTML = GROUPS.map(function (g) { return '<button type="button" class="fbtn" data-g="' + g[0] + '" aria-pressed="' + (g[0] === group) + '">' + g[1] + '</button>'; }).join('');
    bar.querySelectorAll('[data-g]').forEach(function (b) { b.onclick = function () { group = b.dataset.g; draw(); }; });
    box.innerHTML = '';
    lessons.filter(function (l) { return group === 'all' || (IN[l.id] || []).indexOf(group) > -1; }).forEach(function (l, i) {
      var c = document.createElement('article'); c.className = 'card trcard'; c.id = 'tr-' + l.id;
      c.innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><span class="pill">' + esc(l.who).toUpperCase() + '</span><span style="font-size:13px;color:#6B5A45;font-weight:600">' + esc(mins(l.secs)) + ' · ' + l.steps.length + ' steps</span></div>' +
        '<h3 style="font-size:23px">' + esc(l.title) + '</h3><p style="font-size:14px;color:#4A3B2C">' + esc(l.sub) + '</p>' +
        '<video controls playsinline preload="none" poster="' + V + esc(l.id) + '.jpg?v=1" aria-label="Step video: ' + esc(l.title) + '"><source src="' + V + esc(l.id) + '.mp4?v=1" type="video/mp4">Your browser can’t play this video. The steps are written below.</video>' +
        '<details><summary>Steps in words</summary><ol>' + l.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
        (l.tips.length ? l.tips.map(function (t) { return '<p class="trtip"><strong>Tip:</strong> ' + esc(t) + '</p>'; }).join('') : '') + '</details>';
      box.appendChild(c);
    });
  }
  function open() {
    if (loaded) return; loaded = true;
    box.textContent = 'Loading the lessons…';
    fetch(V + 'lessons.json?v=1').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (j) { lessons = j; draw(); })
      .catch(function () { loaded = false; box.textContent = 'The lessons didn’t load. Check the internet and open this tab again.'; });
  }
  // only one video plays at a time, so the counter doesn't hear two at once
  document.addEventListener('play', function (e) { if (e.target.tagName !== 'VIDEO' || !box.contains(e.target)) return; box.querySelectorAll('video').forEach(function (v) { if (v !== e.target) v.pause(); }); }, true);
  window.TBBTraining = { open: open };
})();
