/* The Brew Box — installable app: service worker + "Install app" bar (Android Chrome)
   The bar sits at the bottom, stays clear of the Club invite / points chip / cart bar,
   waits a few seconds after load, shows at most once per visit, and stops for good after 2 closes. */
(function () {
  'use strict';
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {}); });
  }
  var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  if (standalone) document.documentElement.classList.add('in-app');

  var MAX_CLOSES = 2, DELAY_MS = 6000;
  var ua = navigator.userAgent || '';
  var isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var iosSafari = isIOS && /safari/i.test(ua) && !/crios|fxios|edgios|opios|fbav|fban|instagram|line\//i.test(ua);
  if (navigator.standalone) standalone = true;
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (x) { return null; } }
  function ss(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (x) { return null; } }
  function closes() { return Number(ls('tbb_install_closes') || 0); }
  function blocked() { return standalone || ls('tbb_noinstall') || closes() >= MAX_CLOSES || ss('tbb_install_seen'); }

  var ask = null, bar = null, timer = null, loaded = Date.now(), watch = null;

  var css = document.createElement('style');
  css.textContent =
    '.app-install{position:fixed;z-index:58;right:16px;bottom:16px;width:min(380px,calc(100% - 32px));display:flex;align-items:center;gap:12px;' +
    'background:#182D09;color:#F5EEDF;border-radius:18px;padding:12px 10px 12px 12px;font:600 13px Manrope,system-ui,sans-serif;' +
    'box-shadow:0 16px 40px rgba(0,0,0,.32);transform:translateY(calc(100% + 24px));opacity:0;transition:transform .45s cubic-bezier(.2,.8,.2,1),opacity .35s ease,bottom .3s ease}' +
    '.app-install.on{transform:none;opacity:1}' +
    '.app-install .ai-ic{width:40px;height:40px;flex:none;border-radius:10px}' +
    '.app-install .ai-tx{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.3}' +
    '.app-install .ai-tx b{font:700 14px Manrope,system-ui,sans-serif}' +
    '.app-install .ai-tx span{font-size:12px;font-weight:500;opacity:.8}' +
    '.app-install .ai-go{background:#F5EEDF;color:#182D09;border:0;border-radius:999px;padding:9px 12px;font:800 12px Manrope,system-ui,sans-serif;letter-spacing:.06em;cursor:pointer;flex:none}' +
    '.app-install .ai-x{background:transparent;color:#F5EEDF;border:0;font-size:20px;line-height:1;cursor:pointer;width:32px;height:32px;border-radius:50%;flex:none;opacity:.75}' +
    '@media (max-width:719px){.app-install{left:16px;right:16px;width:auto;margin:0 auto;max-width:420px}}';
  document.head.appendChild(css);

  function narrow() { return window.innerWidth < 720; }
  // Sit clear of anything already fixed to the bottom (Club invite, points chip, cart bar).
  // On wide screens pick the emptier bottom corner; on phones stack above what is there.
  function liftFor(side) {
    var lift = 16, vh = window.innerHeight, vw = window.innerWidth;
    Array.prototype.forEach.call(document.body.querySelectorAll('*'), function (el) {
      if (el === bar || (bar && bar.contains(el))) return;
      var cs = getComputedStyle(el);
      if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < vh - 140 || r.top < vh * 0.45) return;
      var hit = side === 'all' || (side === 'right' ? r.right > vw - 420 : r.left < 420);
      if (hit) lift = Math.max(lift, vh - r.top + 12);
    });
    return lift;
  }
  function place() {
    if (!bar) return;
    if (narrow()) { bar.style.left = ''; bar.style.right = ''; bar.style.bottom = liftFor('all') + 'px'; return; }
    var r = liftFor('right'), l = liftFor('left');
    var side = r <= l ? 'right' : 'left';
    bar.style.left = side === 'left' ? '16px' : 'auto'; bar.style.right = side === 'right' ? '16px' : 'auto';
    bar.style.bottom = Math.min(r, l) + 'px';
  }
  // On phones, step aside while the Club invite or join form is open
  function clubOpen() { return !!document.querySelector('.club-card, .club-ov'); }
  function sync() {
    if (!bar) return;
    var hide = narrow() && clubOpen();
    bar.classList.toggle('on', !hide);
    if (!hide) { place(); setTimeout(place, 700); }
  }

  function show() {
    if ((!ask && !iosSafari) || bar || blocked() || /\/app\.html$/.test(location.pathname)) return;
    if (narrow() && clubOpen()) { timer = setTimeout(show, 3000); return; }
    ss('tbb_install_seen', '1');
    bar = document.createElement('div'); bar.className = 'app-install'; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'Install the Brew Box app');
    bar.innerHTML = '<img class="ai-ic" src="/assets/img/icon-192.png?v=2" alt="">' +
      '<span class="ai-tx"><b>Get the Brew Box app</b><span>Faster ordering, your TBB card in one tap</span></span>' +
      '<button type="button" class="ai-go">' + (ask ? 'INSTALL' : 'HOW TO') + '</button><button type="button" class="ai-x" aria-label="Not now">×</button>';
    document.body.appendChild(bar);
    bar.querySelector('.ai-go').onclick = function () {
      if (!ask) { location.href = '/app.html'; return; }
      var a = ask; ask = null; hideBar();
      if (!a) return;
      try { a.prompt(); } catch (x) {}
      if (a.userChoice) a.userChoice.then(function (c) { if (c && c.outcome === 'accepted') ls('tbb_noinstall', '1'); }).catch(function () {});
    };
    bar.querySelector('.ai-x').onclick = function () {
      var n = closes() + 1; ls('tbb_install_closes', String(n));
      if (n >= MAX_CLOSES) ls('tbb_noinstall', '1');
      hideBar();
    };
    place();
    requestAnimationFrame(function () { requestAnimationFrame(sync); });
    watch = new MutationObserver(sync); watch.observe(document.body, { childList: true });
    window.addEventListener('resize', sync);
  }
  function hideBar() {
    if (!bar) return;
    var b = bar; bar = null; b.classList.remove('on');
    if (watch) { watch.disconnect(); watch = null; }
    window.removeEventListener('resize', sync);
    setTimeout(function () { b.remove(); }, 450);
  }

  window.TBBInstall = {
    standalone: function () { return standalone; },
    platform: function () { return isIOS ? (iosSafari ? 'ios-safari' : 'ios-other') : (/android/i.test(ua) ? 'android' : 'desktop'); },
    canPrompt: function () { return !!ask; },
    prompt: function () {
      if (!ask) return Promise.resolve('unavailable');
      var a = ask; ask = null; hideBar();
      try { a.prompt(); } catch (x) { return Promise.resolve('unavailable'); }
      return (a.userChoice || Promise.resolve({})).then(function (c) { if (c && c.outcome === 'accepted') ls('tbb_noinstall', '1'); return c && c.outcome || 'dismissed'; });
    }
  };
  if (iosSafari && !blocked()) timer = setTimeout(show, DELAY_MS);

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); ask = e;
    document.dispatchEvent(new Event('tbb:installable'));
    if (blocked() || bar) return;
    clearTimeout(timer);
    timer = setTimeout(show, Math.max(0, DELAY_MS - (Date.now() - loaded)));
  });
  window.addEventListener('appinstalled', function () { ls('tbb_noinstall', '1'); hideBar(); });
})();
