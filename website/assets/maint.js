/* The Brew Box — scheduled maintenance notice for customers (home, menu, status page).
   Reads the schedule the team sets in the back office (table maintenance_windows) and shows the real window, its status
   (scheduled / happening now / completed), what is being updated, progress notes and whether online ordering is paused.
   All times are Philippine time. Mount: <div data-tbb-maint></div> (compact card) or <div data-tbb-maint="full"></div> (status page). */
(function () {
  'use strict';
  var T = window.TBB; if (!T) return;
  var TZ = 'Asia/Manila', DAY = 864e5, SHOW_DONE_MS = DAY, SHOW_AHEAD_MS = 14 * DAY;
  var W = [], loaded = false, mounts = [], lastState = null, skew = 0;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function now() { return Date.now() + skew; }
  function t(d) { return new Date(d).getTime(); }
  function fmt(d, o) { return new Date(d).toLocaleString('en-PH', Object.assign({ timeZone: TZ }, o)); }
  function day(d) { return fmt(d, { weekday: 'short', month: 'short', day: 'numeric' }); }
  function time(d) { return fmt(d, { hour: 'numeric', minute: '2-digit' }); }
  function sameDay(a, b) { return day(a) === day(b); }
  function range(w) {
    var a = w.starts_at, b = endOf(w);
    return sameDay(a, b) ? day(a) + ' · ' + time(a) + ' – ' + time(b) : day(a) + ', ' + time(a) + ' – ' + day(b) + ', ' + time(b);
  }
  function endOf(w) { return w.finished_at || w.ends_at; }
  function state(w, n) { n = n == null ? now() : n; if (w.finished_at || t(w.ends_at) <= n) return 'done'; return t(w.starts_at) <= n ? 'now' : 'soon'; }
  function span(ms) {
    ms = Math.max(0, ms); var m = Math.floor(ms / 6e4), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60, s = Math.floor(ms / 1000) % 60;
    if (d) return d + (d === 1 ? ' day ' : ' days ') + h + ' hr';
    if (h) return h + ' hr ' + mm + ' min';
    if (mm >= 10) return mm + ' min';
    return mm + ' min ' + (s < 10 ? '0' : '') + s + ' s';
  }
  function lines(txt) { return String(txt || '').split(/\r?\n/).map(function (l) { return l.replace(/^\s*[-•*✓]\s*/, '').trim(); }).filter(Boolean); }

  /* which window a card shows: the one running, else the next one within 14 days, else one that finished in the last 24 h */
  function pick() {
    var n = now(), run = null, next = null, done = null;
    W.forEach(function (w) {
      var s = state(w, n);
      if (s === 'now' && (!run || t(w.starts_at) < t(run.starts_at))) run = w;
      else if (s === 'soon' && t(w.starts_at) - n <= SHOW_AHEAD_MS && (!next || t(w.starts_at) < t(next.starts_at))) next = w;
      else if (s === 'done' && n - t(endOf(w)) <= SHOW_DONE_MS && (!done || t(endOf(w)) > t(endOf(done)))) done = w;
    });
    return run || next || done;
  }

  var css = document.createElement('style');
  css.textContent =
    '.tbm{--g:#182D09;--c:#F5EEDF;--y:#F2B544;font-family:Manrope,system-ui,sans-serif;border-radius:22px;padding:clamp(16px,3vw,22px);display:flex;flex-direction:column;gap:12px;position:relative;overflow:hidden;box-shadow:0 1px 0 rgba(24,45,9,.08),0 14px 34px rgba(24,45,9,.12)}' +
    '.tbm *{box-sizing:border-box}.tbm-soon{background:linear-gradient(135deg,#FFFDF8 0%,#F7EEDC 100%);color:#182D09;border:1px solid #E6D7BC}' +
    '.tbm-now{background:radial-gradient(120% 140% at 100% 0%,#2F4D17 0%,#182D09 55%,#10200A 100%);color:#F5EEDF}' +
    '.tbm-done{background:linear-gradient(135deg,#F3F8EC 0%,#E6F0DA 100%);color:#182D09;border:1px solid #CFE0BC}' +
    '.tbm-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}' +
    '.tbm-chip{display:inline-flex;align-items:center;gap:8px;border-radius:999px;padding:6px 12px;font-weight:800;font-size:11.5px;letter-spacing:.12em}' +
    '.tbm-soon .tbm-chip{background:#182D09;color:#F2B544}.tbm-now .tbm-chip{background:#F2B544;color:#182D09}.tbm-done .tbm-chip{background:#3F6421;color:#fff}' +
    '.tbm-dot{width:8px;height:8px;border-radius:50%;background:currentColor}.tbm-now .tbm-dot{animation:tbmP 1.6s ease-in-out infinite}@keyframes tbmP{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.35;transform:scale(.7)}}' +
    '.tbm-brand{font-size:11px;font-weight:800;letter-spacing:.14em;opacity:.7}' +
    '.tbm h3{margin:0;font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(20px,3.4vw,26px);line-height:1.15;letter-spacing:-.01em}' +
    '.tbm-when{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;font-weight:700;font-size:14.5px}.tbm-when small{font-weight:600;font-size:12px;opacity:.7}' +
    '.tbm-big{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}.tbm-big b{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(26px,5vw,34px);line-height:1;font-variant-numeric:tabular-nums}.tbm-big span{font-size:13px;font-weight:700;opacity:.8}' +
    '.tbm-now .tbm-big b{color:#F2B544}' +
    '.tbm-bar{height:8px;border-radius:999px;background:rgba(245,238,223,.18);overflow:hidden}.tbm-bar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,#F2B544,#FFD98A);transition:width 1s linear}' +
    '.tbm-imp{display:flex;gap:10px;align-items:flex-start;border-radius:14px;padding:10px 12px;font-size:13.5px;font-weight:600;line-height:1.45}' +
    '.tbm-soon .tbm-imp{background:#fff;border:1px solid #E6D7BC}.tbm-now .tbm-imp{background:rgba(245,238,223,.1)}.tbm-done .tbm-imp{background:#fff;border:1px solid #CFE0BC}' +
    '.tbm-sec{font-size:11.5px;font-weight:800;letter-spacing:.12em;opacity:.75;margin:2px 0 -4px}' +
    '.tbm ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}.tbm li{display:flex;gap:9px;align-items:flex-start;font-size:14px;line-height:1.4}' +
    '.tbm li:before{content:"";flex:none;width:18px;height:18px;margin-top:1px;border-radius:50%;background:#3F6421 url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 16 16%27%3E%3Cpath d=%27M4 8.5l2.5 2.5L12 5.5%27 fill=%27none%27 stroke=%27white%27 stroke-width=%272%27 stroke-linecap=%27round%27/%3E%3C/svg%3E") center/12px no-repeat}' +
    '.tbm-now li:before{background-color:#F2B544;background-image:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 16 16%27%3E%3Cpath d=%27M4 8.5l2.5 2.5L12 5.5%27 fill=%27none%27 stroke=%27%23182D09%27 stroke-width=%272%27 stroke-linecap=%27round%27/%3E%3C/svg%3E")}' +
    '.tbm-log{display:flex;flex-direction:column;gap:8px;border-left:2px solid currentColor;padding-left:12px;margin-left:4px;opacity:.95}.tbm-log div{font-size:13.5px;line-height:1.4}.tbm-log time{display:block;font-size:11.5px;font-weight:800;letter-spacing:.06em;opacity:.7}' +
    '.tbm-foot{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}' +
    '.tbm a.tbm-more{font-weight:800;font-size:13px;color:inherit;text-decoration:none;border-bottom:2px solid #F2B544;padding-bottom:1px;min-height:32px;display:inline-flex;align-items:center}' +
    '.tbm button.tbm-x{all:unset;cursor:pointer;font-weight:800;font-size:12.5px;padding:8px 14px;border-radius:999px;border:1px solid currentColor;opacity:.75;min-height:20px}' +
    '.tbm-also{font-size:12.5px;font-weight:700;opacity:.75}' +
    '.tbm-list{display:flex;flex-direction:column;gap:16px}.tbm-empty{background:#fff;border:1px solid #E6D7BC;border-radius:22px;padding:22px;font-family:Manrope,system-ui,sans-serif;color:#182D09;display:flex;gap:12px;align-items:center;font-weight:700}' +
    '@media (prefers-reduced-motion:reduce){.tbm-now .tbm-dot{animation:none}.tbm-bar i{transition:none}}';
  document.head.appendChild(css);

  function seenKey(w) { return 'tbb_maint_seen_' + w.id + '_' + (w.updated_at || ''); }
  function isSeen(w) { try { return localStorage.getItem(seenKey(w)) === '1'; } catch (e) { return false; } }

  function card(w, full) {
    var n = now(), s = state(w, n), dl = lines(w.details), log = (Array.isArray(w.progress) ? w.progress.slice() : []).sort(function (a, b) { return t(b.at) - t(a.at); });
    var chip = s === 'now' ? 'HAPPENING NOW' : s === 'soon' ? 'SCHEDULED' : 'COMPLETED';
    var big = s === 'now' ? '<b data-tbm-cd>' + span(t(w.ends_at) - n) + '</b><span>until we’re back · by ' + esc(time(w.ends_at)) + '</span>'
      : s === 'soon' ? '<b data-tbm-cd>' + span(t(w.starts_at) - n) + '</b><span>until it starts</span>'
      : '<b>Done</b><span>finished ' + esc(day(endOf(w)) === day(n) ? 'today, ' + time(endOf(w)) : day(endOf(w)) + ', ' + time(endOf(w))) + '</span>';
    var imp = w.pause_orders
      ? (s === 'done' ? '✅ <span>Online ordering is open again. Thank you for waiting!</span>'
        : s === 'now' ? '⏸ <span><b>Online ordering is paused</b> while we work. You can still browse the menu and order at our counter on Del Pilar Street.</span>'
        : '⏸ <span><b>Online ordering pauses</b> during this time. Orders placed before it starts are not affected, and our counter stays open.</span>')
      : '☕ <span>You can keep ordering while we do this.</span>';
    var maxL = full ? dl.length : 4, maxP = full ? log.length : 1;
    var h = '<div class="tbm tbm-' + s + '" role="' + (s === 'now' ? 'alert' : 'status') + '" data-tbm-id="' + w.id + '">' +
      '<div class="tbm-top"><span class="tbm-chip"><span class="tbm-dot" aria-hidden="true"></span>' + chip + '</span><span class="tbm-brand">THE BREW BOX · APP UPDATE</span></div>' +
      '<h3>' + esc(w.title) + '</h3>' +
      '<div class="tbm-when">🗓 ' + esc(range(w)) + ' <small>Philippine time</small></div>' +
      '<div class="tbm-big" aria-live="off">' + big + '</div>' +
      (s === 'now' ? '<div class="tbm-bar" role="progressbar" aria-label="Maintenance progress" aria-valuemin="0" aria-valuemax="100"><i data-tbm-bar style="width:0"></i></div>' : '') +
      '<div class="tbm-imp">' + imp + '</div>' +
      (dl.length ? '<div class="tbm-sec">WHAT WE’RE UPDATING</div><ul>' + dl.slice(0, maxL).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>' + (dl.length > maxL ? '<div class="tbm-also">+ ' + (dl.length - maxL) + ' more</div>' : '') : '') +
      (log.length ? '<div class="tbm-sec">' + (full ? 'UPDATES FROM OUR TEAM' : 'LATEST UPDATE') + '</div><div class="tbm-log">' + log.slice(0, maxP).map(function (p) { return '<div><time>' + esc(day(p.at) === day(n) ? 'Today, ' + time(p.at) : day(p.at) + ', ' + time(p.at)) + '</time>' + esc(p.text) + '</div>'; }).join('') + '</div>' : '') +
      (full ? '' : '<div class="tbm-foot"><a class="tbm-more" href="status.html">See full details</a>' + (s === 'now' ? '' : '<button type="button" class="tbm-x" data-tbm-x>Got it</button>') + '</div>') +
      '</div>';
    return h;
  }

  function tick() {
    var n = now();
    Array.prototype.forEach.call(document.querySelectorAll('[data-tbm-id]'), function (el) {
      var w = W.filter(function (x) { return String(x.id) === el.getAttribute('data-tbm-id'); })[0]; if (!w) return;
      var s = state(w, n);
      if (!el.classList.contains('tbm-' + s)) { draw(); return; }   // it just started or ended: redraw everything
      var cd = el.querySelector('[data-tbm-cd]'); if (cd) cd.textContent = span(t(s === 'now' ? w.ends_at : w.starts_at) - n);
      var bar = el.querySelector('[data-tbm-bar]');
      if (bar) { var p = Math.min(100, Math.max(0, 100 * (n - t(w.starts_at)) / (t(w.ends_at) - t(w.starts_at)))); bar.style.width = p.toFixed(1) + '%'; bar.parentNode.setAttribute('aria-valuenow', Math.round(p)); }
    });
    if (!loaded) return;
    var cur = current(); if (lastState === null) { lastState = cur; return; }
    if (cur !== lastState) { lastState = cur; try { document.dispatchEvent(new CustomEvent('tbb:maintenance', { detail: { paused: cur === 'paused' } })); } catch (e) {} }
  }
  // is a window that pauses orders running right now (by this phone's clock, corrected to the server's)?
  function current() { var n = now(); return W.some(function (w) { return w.pause_orders && state(w, n) === 'now'; }) ? 'paused' : 'open'; }

  function draw() {
    mounts.forEach(function (m) {
      if (m.full) {
        var n = now(), list = W.slice().sort(function (a, b) {
          var o = { now: 0, soon: 1, done: 2 }, sa = state(a, n), sb = state(b, n);
          return o[sa] - o[sb] || (sa === 'done' ? t(endOf(b)) - t(endOf(a)) : t(a.starts_at) - t(b.starts_at));
        });
        m.el.innerHTML = list.length ? '<div class="tbm-list">' + list.map(function (w) { return card(w, true); }).join('') + '</div>'
          : (loaded ? '<div class="tbm-empty"><span style="font-size:24px" aria-hidden="true">✅</span><span>All systems normal. No maintenance is scheduled, and online ordering is working as usual.</span></div>' : '');
        return;
      }
      var w = pick();
      if (!w || (state(w) !== 'now' && isSeen(w))) { m.el.innerHTML = ''; m.el.hidden = true; return; }
      var others = W.filter(function (x) { return x !== w && state(x) === 'soon'; }).length;
      m.el.hidden = false; m.el.innerHTML = card(w, false);
      if (others) m.el.querySelector('.tbm-foot').insertAdjacentHTML('afterbegin', '<span class="tbm-also">+ ' + others + ' more scheduled</span>');
      var x = m.el.querySelector('[data-tbm-x]');
      if (x) x.onclick = function () { try { localStorage.setItem(seenKey(w), '1'); } catch (e) {} draw(); };
    });
    tick();
  }

  function load() {
    var since = new Date(Date.now() - 15 * DAY).toISOString();
    return fetch(T.SUPABASE_URL + '/rest/v1/maintenance_windows?select=id,title,details,starts_at,ends_at,pause_orders,finished_at,progress,updated_at&ends_at=gt.' + encodeURIComponent(since) + '&order=starts_at.asc&limit=50',
      { headers: { apikey: T.SUPABASE_KEY, Accept: 'application/json' }, cache: 'no-store' })
      .then(function (r) {
        var d = Date.parse(r.headers.get('Date') || ''); if (isFinite(d) && Math.abs(d - Date.now()) > 90e3) skew = d - Date.now();   // a phone clock that is off by minutes
        if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
      })
      .then(function (rows) { W = Array.isArray(rows) ? rows : []; loaded = true; draw(); return W; })
      .catch(function () { loaded = true; draw(); return W; });
  }

  function mount(el) {
    if (!el || el._tbm) return; el._tbm = true;
    mounts.push({ el: el, full: el.getAttribute('data-tbb-maint') === 'full' });
    if (loaded) draw();
  }

  window.TBBMaint = { load: load, mount: mount, paused: function () { return current() === 'paused'; }, windows: function () { return W.slice(); } };
  Array.prototype.forEach.call(document.querySelectorAll('[data-tbb-maint]'), mount);
  load();
  setInterval(tick, 1000);
  setInterval(function () { if (!document.hidden) load(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
})();
