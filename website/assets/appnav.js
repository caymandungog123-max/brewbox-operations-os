/* The Brew Box — app-style bottom tabs: Home · Menu · Gift Card · Rewards · Account (every customer page) */
(function () {
  'use strict';
  if (window.TBBTabs) return;
  var path = location.pathname.split('/').pop() || 'index.html';
  var rewards = path === 'account.html' && /rewards/.test(location.hash);
  var ICON = {
    menu: '<path d="M7 8h10l-1.2 12.2a1 1 0 0 1-1 .8H9.2a1 1 0 0 1-1-.8z"/><path d="M6 8h12M8.5 8l.6-3.2a1 1 0 0 1 1-.8h3.8a1 1 0 0 1 1 .8l.6 3.2"/><path d="M9.5 13.5h5"/>',
    gift: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10.5h18M8 15h3"/><path d="M16 6v13"/>',
    rewards: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    account: '<circle cx="12" cy="8.5" r="4"/><path d="M4.5 20.5c1.2-3.8 4-5.6 7.5-5.6s6.3 1.8 7.5 5.6"/>'
  };
  var TABS = [
    { id: 'home', label: 'Home', href: 'index.html', on: path === 'index.html' || path === '' },
    { id: 'menu', label: 'Menu', href: 'menu.html', on: path === 'menu.html' },
    { id: 'gift', label: 'Gift Card', href: 'giftcard.html', on: path === 'giftcard.html' },
    { id: 'rewards', label: 'Rewards', href: 'account.html#rewards', on: rewards },
    { id: 'account', label: 'Account', href: 'account.html', on: path === 'account.html' && !rewards }
  ];
  var css = document.createElement('style');
  css.textContent =
    'html,body{overflow-x:clip}body.has-tabs{padding-bottom:calc(74px + env(safe-area-inset-bottom))}' +
    '.tabs{position:fixed;left:0;right:0;bottom:0;z-index:58;background:rgba(255,255,255,.97);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);border-top:1px solid #E6D7BC;padding:6px 6px calc(6px + env(safe-area-inset-bottom));display:grid;grid-template-columns:repeat(5,1fr);font-family:Manrope,system-ui,sans-serif;box-shadow:0 -6px 24px rgba(24,45,9,.06)}' +
    '@media (min-width:900px){.tabs{left:50%;right:auto;bottom:16px;transform:translateX(-50%);width:560px;border:1px solid #E6D7BC;border-radius:999px;padding:6px 10px;box-shadow:0 16px 40px rgba(24,45,9,.16)}body.has-tabs{padding-bottom:96px}}' +
    '.tab{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:56px;text-decoration:none;color:#A59A86;font-size:12px;font-weight:700;letter-spacing:.01em;border-radius:16px;transition:color .25s ease,transform .25s ease;-webkit-tap-highlight-color:transparent}' +
    '.tab svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;transition:transform .35s cubic-bezier(.2,.9,.3,1.4)}' +
    '.tab img{width:28px;height:28px;border-radius:50%;filter:grayscale(1) opacity(.55);transition:filter .25s ease,transform .35s cubic-bezier(.2,.9,.3,1.4)}' +
    '.tab[aria-current=page]{color:#182D09}.tab[aria-current=page] img{filter:none}.tab[aria-current=page] svg,.tab[aria-current=page] img{transform:translateY(-2px) scale(1.08)}' +
    '.tab[aria-current=page] svg{stroke-width:2.2}' +
    '.tab[aria-current=page]:after{content:"";position:absolute;bottom:2px;width:18px;height:3px;border-radius:3px;background:#3F6421}' +
    '.tab:active{transform:scale(.94)}' +
    '.tab .tbadge{position:absolute;top:4px;left:calc(50% + 6px);min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#B8432A;color:#fff;font-size:10.5px;line-height:18px;text-align:center}' +
    'body.has-tabs .club-card{bottom:calc(86px + env(safe-area-inset-bottom)) !important}' +
    'body.has-tabs .club-chip,body.has-tabs .club-hello{display:none !important}' +
    '@media (min-width:900px){body.has-tabs .club-card{bottom:24px !important}}' +
    '.tab img{background:#182D09;padding:3px;box-sizing:border-box}' +
    '@media (max-width:820px){body.app-screen .tbbhead .mainnav,body.app-screen .tbbhead .app-get{display:none !important}body.app-screen .tbbhead>div{min-height:64px !important;padding:8px 0 !important}body.app-screen .native{height:12px !important}}' +
    '@media (prefers-reduced-motion:reduce){.tab,.tab svg,.tab img{transition:none}}';
  document.head.appendChild(css);
  var nav = document.createElement('nav');
  nav.className = 'tabs'; nav.setAttribute('aria-label', 'App');
  nav.innerHTML = TABS.map(function (t) {
    var ic = t.id === 'home' ? '<img src="assets/img/logo-mark.svg" alt="">' : '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[t.id] + '</svg>';
    return '<a class="tab" data-tab="' + t.id + '" href="' + t.href + '"' + (t.on ? ' aria-current="page"' : '') + '>' + ic + '<span>' + t.label + '</span>' + (t.id === 'menu' ? '<span class="tbadge" hidden></span>' : '') + '</a>';
  }).join('');
  function mount() { document.body.appendChild(nav); document.body.classList.add('has-tabs'); badge(); }
  function badge() {
    var n = 0; try { (JSON.parse(localStorage.getItem('tbb_cart') || '[]') || []).forEach(function (c) { n += Number(c.qty) || 0; }); } catch (e) {}
    var b = nav.querySelector('.tbadge'); if (b) { b.hidden = !n; b.textContent = n > 99 ? '99+' : n; }
  }
  // Rewards and Account share account.html: switch the highlight when the hash changes
  window.addEventListener('hashchange', function () {
    if (path !== 'account.html') return;
    var r = /rewards/.test(location.hash);
    var rw = nav.querySelector('[data-tab=rewards]'), a = nav.querySelector('[data-tab=account]');
    if (r) { rw.setAttribute('aria-current', 'page'); a.removeAttribute('aria-current'); } else { a.setAttribute('aria-current', 'page'); rw.removeAttribute('aria-current'); }
  });
  window.addEventListener('storage', function (e) { if (e.key === 'tbb_cart') badge(); });
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
  window.TBBTabs = { badge: badge };
})();
