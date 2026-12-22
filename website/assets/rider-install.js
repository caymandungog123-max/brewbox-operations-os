/* The Brew Box — TBB Rider app: its own address, install offer, and the service worker for alerts.
   The rider app lives at RIDER_HOST so phones install it as its own app. On the customer address, Android counts every page
   as part of The Brew Box Coffee app, so rider pages opened there move to RIDER_HOST (sign-in is per address: riders sign in once there).
   Links opened inside Messenger, Facebook or Gmail can't install apps, so the bar offers to open Chrome (Android) or explains Safari (iPhone). */
(function () {
  'use strict';
  var RIDER_HOST = 'rider-tbb.onrender.com', CUSTOMER_HOST = 'thebrewbox.onrender.com';
  if (location.hostname === CUSTOMER_HOST) { location.replace('https://' + RIDER_HOST + location.pathname + location.search + location.hash); return; }

  var ua = navigator.userAgent || '', android = /Android/i.test(ua), ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var inApp = /FBAN|FBAV|FB_IAB|FBIOS|Messenger|Instagram|Line\/|MicroMessenger|; wv\)|GSA\//i.test(ua);
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var ask = null;
  window.TBBRiderApp = { standalone: standalone, ios: ios, android: android, inApp: inApp };

  if ('serviceWorker' in navigator && location.protocol === 'https:') window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {}); });
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); ask = e; var b = document.getElementById('ri-go'); if (b) b.textContent = 'INSTALL APP'; });
  window.addEventListener('appinstalled', function () { ask = null; hide(); });
  if (standalone) return;

  var here = 'https://' + RIDER_HOST + location.pathname + location.search;
  var chrome = 'intent://' + RIDER_HOST + location.pathname + location.search + '#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(here) + ';end';
  var steps = ios
    ? (inApp ? 'This page is open inside another app. Tap <b>⋯</b> or <b>Share</b> and choose <b>Open in Safari</b>. Then in Safari tap <b>Share</b> › <b>Add to Home Screen</b> › <b>Add</b>. On iPhone, delivery alerts work only from the Home Screen app (iOS 16.4 or newer).'
             : 'Tap <b>Share</b> (the square with an arrow) › <b>Add to Home Screen</b> › <b>Add</b>. Then open <b>TBB Rider</b> from your Home Screen and turn on alerts. On iPhone, alerts work only from the Home Screen app (iOS 16.4 or newer).')
    : android ? (inApp ? 'This page is open inside another app. Tap <b>OPEN IN CHROME</b>, then <b>INSTALL APP</b> there.' : 'In Chrome tap <b>⋮</b> (top right) › <b>Install app</b> (or <b>Add to home screen</b> › <b>Install</b>). Opened from Gmail? Tap <b>⋮</b> › <b>Open in Chrome</b> first.')
    : 'Open this link on your phone to install the rider app.';

  function bar() {
    var b = document.getElementById('ri-bar'); if (b) return b;
    b = document.createElement('div'); b.id = 'ri-bar'; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Install the rider app');
    b.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:' + (document.querySelector('.cam') ? 90 : 1500) + ';background:#182D09;color:#F5EEDF;padding:12px 14px calc(12px + env(safe-area-inset-bottom));box-shadow:0 -8px 24px rgba(0,0,0,.25);font:14px/1.45 Manrope,system-ui,sans-serif';
    b.innerHTML = '<div style="max-width:720px;margin:0 auto;display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
      '<img src="assets/img/rider-icon-192.png?v=1" alt="" width="40" height="40" style="border-radius:10px;flex:none">' +
      '<div style="flex:1;min-width:170px"><b style="font-size:15px">Install the TBB Rider app</b><br><span style="color:#C9D9A8;font-size:13px">It sits on your home screen and buzzes for new deliveries, pay and messages, even when it’s closed (mobile data or Wi-Fi on).</span></div>' +
      '<button type="button" id="ri-go" style="font:800 13px Manrope,sans-serif;letter-spacing:.06em;border:0;border-radius:999px;background:#B5562B;color:#fff;min-height:46px;padding:0 18px;cursor:pointer">' + (android && inApp ? 'OPEN IN CHROME' : 'INSTALL APP') + '</button>' +
      '<button type="button" id="ri-x" aria-label="Hide for now" style="font:700 12px Manrope,sans-serif;border:0;border-radius:999px;background:transparent;color:#C9D9A8;min-height:46px;padding:0 10px;cursor:pointer">NOT NOW</button></div>' +
      '<p id="ri-steps" hidden style="max-width:720px;margin:10px auto 0;font-size:13.5px;color:#F5EEDF"></p>';
    document.body.appendChild(b);
    document.getElementById('ri-x').onclick = function () { try { sessionStorage.setItem('tbb-ri-off', '1'); } catch (e) {} hide(); };
    document.getElementById('ri-go').onclick = go;
    return b;
  }
  function pad() { requestAnimationFrame(function () { var b = document.getElementById('ri-bar'); if (b && !b.hidden) document.body.style.paddingBottom = b.offsetHeight + 'px'; }); }
  function showSteps() { var s = document.getElementById('ri-steps'); s.innerHTML = steps; s.hidden = false; pad(); }
  function go() {
    if (android && inApp) { location.href = chrome; setTimeout(showSteps, 1500); return; }
    if (ask) { var e = ask; ask = null; e.prompt(); e.userChoice.then(function (c) { if (c && c.outcome === 'accepted') hide(); else showSteps(); }); return; }
    showSteps();
  }
  function hide() { var b = document.getElementById('ri-bar'); if (b) b.hidden = true; document.body.style.paddingBottom = ''; }
  function start() {
    try { if (sessionStorage.getItem('tbb-ri-off') === '1') return; } catch (e) {}
    bar(); pad();
    if (inApp || (ios && !standalone)) showSteps();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
