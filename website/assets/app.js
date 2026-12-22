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
  // Links opened inside Messenger, Facebook, Instagram or Gmail can't install apps: we send the customer to Chrome / Safari in one tap.
  var inApp = /FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|Line\/|MicroMessenger|; wv\)|GSA\//i.test(ua);
  var android = /android/i.test(ua), huawei = /HuaweiBrowser|HMSCore/i.test(ua);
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
    if ((!ask && !iosSafari && !(inApp && (android || isIOS))) || bar || blocked() || /\/app\.html$/.test(location.pathname)) return;
    if (narrow() && clubOpen()) { timer = setTimeout(show, 3000); return; }
    ss('tbb_install_seen', '1');
    bar = document.createElement('div'); bar.className = 'app-install'; bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-label', 'Install The Brew Box Coffee app');
    bar.innerHTML = '<img class="ai-ic" src="/assets/img/icon-192.png?v=3" alt="">' +
      '<span class="ai-tx"><b>Get The Brew Box Coffee app</b><span>Faster ordering, your TBB card in one tap</span></span>' +
      '<button type="button" class="ai-go">' + (inApp ? (isIOS ? 'OPEN IN SAFARI' : 'OPEN IN CHROME') : ask ? 'INSTALL' : 'HOW TO') + '</button><button type="button" class="ai-x" aria-label="Not now">×</button>';
    document.body.appendChild(bar);
    bar.querySelector('.ai-go').onclick = function () {
      if (inApp) { openOut(); return; }
      if (!ask) { if (isIOS) iosSheet(); else location.href = '/app.html'; return; }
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
  /* ---------- "Download the app" buttons: header (every page) + any .js-install ---------- */
  var DL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/></svg>';
  var css2 = document.createElement('style');
  css2.textContent =
    '.tbb-dl{display:inline-flex;align-items:center;gap:8px;background:transparent;color:#F5EEDF;border:1px solid rgba(245,238,223,.55);border-radius:999px;padding:12px 18px;font:800 12px Manrope,system-ui,sans-serif;letter-spacing:.1em;cursor:pointer;text-decoration:none;white-space:nowrap}' +
    '.tbb-dl:hover{background:rgba(245,238,223,.1)}' +
    '.in-app .tbb-dl,.in-app .js-install{display:none !important}' +
    '.tbb-navdl{display:none}' +
    '@media (max-width:819px){.tbbhead .tbb-dl{display:none}.tbb-navdl{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;flex:0 0 auto;color:#F5EEDF !important;border:1px solid rgba(245,238,223,.45);border-radius:999px;padding:4px 12px;text-decoration:none;font-weight:700}}' +
    '.tbb-sheet{position:fixed;inset:0;z-index:95;background:rgba(16,32,10,.55);display:flex;align-items:flex-end;justify-content:center;padding:12px}' +
    '.tbb-sheet>div{background:#FBF8F2;color:#182D09;border-radius:24px;padding:22px 22px 18px;width:100%;max-width:440px;box-shadow:0 20px 50px rgba(0,0,0,.35);font:500 15px Manrope,system-ui,sans-serif;animation:tbbup .35s cubic-bezier(.2,.8,.2,1)}' +
    '@keyframes tbbup{from{transform:translateY(40px);opacity:0}to{transform:none;opacity:1}}' +
    '.tbb-sheet h3{font:500 24px Fraunces,Georgia,serif;margin:0 0 4px}.tbb-sheet p{margin:0 0 14px;color:#4A3B2C;font-size:14px}' +
    '.tbb-sheet ol{margin:0 0 16px;padding-left:22px;display:flex;flex-direction:column;gap:10px;line-height:1.45}' +
    '.tbb-sheet .ic{display:inline-flex;vertical-align:-5px;width:24px;height:24px;border-radius:7px;background:#EFE6D3;align-items:center;justify-content:center}' +
    '.tbb-sheet button{width:100%;background:#182D09;color:#F5EEDF;border:0;border-radius:999px;padding:14px;font:800 13px Manrope,system-ui,sans-serif;letter-spacing:.08em;cursor:pointer}';
  document.head.appendChild(css2);

  // Leave the in-app browser: Android opens this page in Chrome (or the phone's main browser, e.g. on Huawei),
  // iPhone opens it in Safari (iOS 17+). The page then offers the install in one tap.
  function outUrl() { var u = new URL(location.href); u.searchParams.set('install', '1'); return u; }
  function openOut() {
    var u = outUrl();
    if (android) location.href = 'intent://' + u.host + u.pathname + u.search + '#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(u.href) + ';end';
    else location.href = 'x-safari-' + u.href;
    setTimeout(function () { if (document.visibilityState === 'visible') outSheet(); }, 1600);
  }
  function sheet(title, lead, steps, btn, onBtn) {
    var el = document.createElement('div'); el.className = 'tbb-sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
    el.innerHTML = '<div><h3>' + title + '</h3>' + (lead ? '<p>' + lead + '</p>' : '') + (steps ? '<ol>' + steps.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol>' : '') + '<button type="button">' + (btn || 'GOT IT') + '</button></div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (e) { if (e.target === el || e.target.tagName === 'BUTTON') { el.remove(); if (e.target.tagName === 'BUTTON' && onBtn) onBtn(); } });
    return el;
  }
  function outSheet() { // the browser didn't switch by itself
    sheet('Open in ' + (isIOS ? 'Safari' : 'your browser'), 'Apps can’t be installed from inside ' + (/Instagram/i.test(ua) ? 'Instagram' : /GSA\//.test(ua) ? 'the Google app' : 'Messenger or Facebook') + '. Two taps:',
      isIOS ? ['Tap <strong>⋯</strong> (or the compass / Share icon) at the corner of this screen.', 'Choose <strong>Open in Safari</strong>. The install steps open by themselves.']
            : ['Tap <strong>⋮</strong> at the top right of this screen.', 'Choose <strong>Open in Chrome</strong> (or <strong>Open in browser</strong>). The install button appears by itself.']);
  }
  function androidSheet() { // Android browsers without the one-tap install (e.g. Huawei Browser)
    sheet('Add The Brew Box Coffee to your phone', huawei ? 'In Huawei Browser, two taps:' : 'Two taps in your browser:',
      ['Tap <strong>⋮</strong> or <strong>☰</strong> (browser menu).', 'Tap <strong>Add to home screen</strong> (or <strong>Install app</strong>), then <strong>Add</strong>. The Brew Box Coffee icon appears on your home screen.']);
  }
  // Arrived from the "open in Chrome / Safari" hop: offer the install straight away (one tap).
  function arrived() {
    var u = new URL(location.href); if (u.searchParams.get('install') !== '1') return;
    u.searchParams.delete('install'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
    if (standalone || inApp) return;
    if (isIOS) { setTimeout(iosSheet, 600); return; }
    var t0 = Date.now();
    (function wait() {
      if (ask) { sheet('Install The Brew Box Coffee', 'Faster ordering and your TBB card one tap away. Free, no app store needed.', null, 'INSTALL NOW', function () { window.TBBInstall.prompt(); }); return; }
      if (Date.now() - t0 < 3500) return setTimeout(wait, 250);
      if (android) androidSheet();
    })();
  }
  function iosSheet() {
    var el = document.createElement('div'); el.className = 'tbb-sheet'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Install on iPhone');
    var share = '<span class="ic"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#182D09" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg></span>';
    el.innerHTML = '<div><h3>Add The Brew Box Coffee to your iPhone</h3>' +
      (iosSafari ? '<p>iPhone installs apps from Safari’s Share button. Three taps:</p>' : '<p>Open this page in <strong>Safari</strong> first. Other iPhone browsers can’t install apps.</p>') +
      '<ol><li>Tap ' + share + ' <strong>Share</strong> at the bottom of Safari.</li><li>Scroll down and tap <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>. The Brew Box Coffee icon appears on your home screen.</li></ol>' +
      '<button type="button">GOT IT</button></div>';
    document.body.appendChild(el);
    var close = function () { el.remove(); };
    el.addEventListener('click', function (e) { if (e.target === el || e.target.tagName === 'BUTTON') close(); });
  }
  // One tap: Android/Chrome opens the install window right away; iPhone gets the 3-step sheet; anything else the Get-the-app page.
  function install(e) {
    if (e) e.preventDefault();
    if (standalone) return;
    if (inApp && (android || isIOS)) { openOut(); return; }
    if (ask) { window.TBBInstall.prompt(); return; }
    if (isIOS) { iosSheet(); return; }
    if (android) { androidSheet(); return; }
    location.href = '/app.html';
  }
  function wire() {
    if (standalone) return;
    var row = document.querySelector('.tbbhead > div');
    if (row && !row.querySelector('.tbb-dl') && !/\/admin\.html$/.test(location.pathname)) {
      var btns = row.querySelectorAll('a.btn'), target = btns[btns.length - 1];
      var b = document.createElement('a'); b.className = 'tbb-dl'; b.href = '/app.html'; b.setAttribute('aria-label', 'Download the app');
      b.innerHTML = DL + '<span>GET THE APP</span>';
      var wrap = target && target.parentNode;
      if (target && wrap === row) {
        var g = document.createElement('span'); g.style.cssText = 'display:flex;align-items:center;gap:10px';
        row.insertBefore(g, target); g.appendChild(b); g.appendChild(target);
      } else if (target) wrap.insertBefore(b, target);
      else row.appendChild(b);
    }
    var nav = document.querySelector('.tbbhead .mainnav');
    if (nav && !nav.querySelector('.tbb-navdl')) { var n = document.createElement('a'); n.className = 'tbb-navdl js-install'; n.href = '/app.html'; n.innerHTML = DL + 'Get the app'; nav.insertBefore(n, nav.firstChild); }
    Array.prototype.forEach.call(document.querySelectorAll('.tbb-dl, .js-install'), function (x) { if (!x.dataset.wired) { x.dataset.wired = '1'; x.addEventListener('click', install); } });
  }
  window.TBBInstall.open = install;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrived); else arrived();
  if (inApp && (android || isIOS) && !blocked()) timer = setTimeout(show, 2500);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();



  /* ---------- "View my orders": stays in the top bar until the customer taps "I picked up my order" ---------- */
  function myOrders() {
    var list = []; try { list = JSON.parse(localStorage.getItem('tbb_orders') || '[]'); } catch (e) {}
    var cutoff = Date.now() - 2 * 864e5;
    var keep = list.filter(function (x) { return x && x.ref && x.token && (!x.at || new Date(x.at).getTime() > cutoff); });
    if (keep.length !== list.length) try { localStorage.setItem('tbb_orders', JSON.stringify(keep)); } catch (e) {}
    return keep;
  }
  function orderBar() {
    if (/\/(admin|order)\.html$/.test(location.pathname)) return;
    var head = document.querySelector('.tbbhead'), list = myOrders();
    var old = document.querySelector('.tbb-mybar'); if (old) old.remove();
    if (!head || !list.length) return;
    var link = function (o) { return '/order.html?ref=' + encodeURIComponent(o.ref) + '&t=' + encodeURIComponent(o.token); };
    var bar = document.createElement('div'); bar.className = 'tbb-mybar';
    bar.style.cssText = 'background:#F5EEDF;color:#182D09;display:flex;justify-content:center;gap:10px;flex-wrap:wrap;align-items:center;padding:8px 16px;font:700 13px Manrope,system-ui,sans-serif;margin:0 calc(-1 * clamp(16px,5vw,72px))';
    bar.innerHTML = '<span aria-hidden="true">☕</span><span>' + (list.length === 1 ? 'Your order ' + list[0].ref + ' is in progress' : 'You have ' + list.length + ' orders in progress') + '</span>' +
      list.slice(0, 3).map(function (o) { return '<a href="' + link(o) + '" style="background:#182D09;color:#F5EEDF;border-radius:999px;padding:6px 14px;text-decoration:none;letter-spacing:.06em">' + (list.length === 1 ? 'VIEW MY ORDER' : esc(o.ref.slice(-4))) + '</a>'; }).join('');
    head.appendChild(bar);
  }
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // orders the store cancelled or voided leave this phone by themselves
  function dropClosed() {
    var l = myOrders(); if (!l.length || !window.TBB || !window.TBB.post || document.hidden || /\/(admin|order|rider|kds)/.test(location.pathname)) return;
    window.TBB.post('order-care', { action: 'which_closed', orders: l.map(function (x) { return { ref: x.ref, token: x.token }; }) }).then(function (r) {
      if (!r || !r.closed || !r.closed.length) return;
      try { localStorage.setItem('tbb_orders', JSON.stringify(myOrders().filter(function (x) { return r.closed.indexOf(x.ref) < 0; }))); var t = JSON.parse(localStorage.getItem('tbb_last_order') || '{}'); if (r.closed.indexOf(t.ref) > -1) localStorage.removeItem('tbb_last_order'); } catch (e) {}
      orderBar();
    }).catch(function () {});
  }
  window.addEventListener('load', dropClosed); document.addEventListener('visibilitychange', dropClosed); setInterval(dropClosed, 60000);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', orderBar); else orderBar();
  window.addEventListener('storage', function (e) { if (e.key === 'tbb_orders') orderBar(); });

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); ask = e;
    document.dispatchEvent(new Event('tbb:installable'));
    if (blocked() || bar) return;
    clearTimeout(timer);
    timer = setTimeout(show, Math.max(0, DELAY_MS - (Date.now() - loaded)));
  });
  window.addEventListener('appinstalled', function () { ls('tbb_noinstall', '1'); hideBar(); });
})();
