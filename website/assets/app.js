/* The Brew Box — installable app: service worker + "Install app" button (Android Chrome) */
(function () {
  'use strict';
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {}); });
  }
  var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
  if (standalone) document.documentElement.classList.add('in-app');
  var ask = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); ask = e;
    try { if (localStorage.getItem('tbb_noinstall')) return; } catch (x) {}
    if (document.querySelector('.app-install')) return;
    var b = document.createElement('div'); b.className = 'app-install';
    b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:12px;z-index:70;display:flex;gap:8px;align-items:center;background:#182D09;color:#F5EEDF;border-radius:999px;padding:6px 8px 6px 16px;font:700 13px Manrope,system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.3)';
    b.innerHTML = '<span>Get the Brew Box app</span><button type="button" style="background:#F5EEDF;color:#182D09;border:0;border-radius:999px;padding:8px 14px;font:inherit;cursor:pointer">INSTALL</button><button type="button" aria-label="Not now" style="background:transparent;color:#F5EEDF;border:0;font-size:20px;cursor:pointer;padding:0 6px">×</button>';
    var bs = b.querySelectorAll('button');
    bs[0].onclick = function () { b.remove(); ask.prompt(); ask = null; };
    bs[1].onclick = function () { b.remove(); try { localStorage.setItem('tbb_noinstall', '1'); } catch (x) {} };
    document.body.appendChild(b);
  });
})();
