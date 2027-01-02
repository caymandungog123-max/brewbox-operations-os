/* The Brew Box — menu, cart and checkout */
(function () {
  'use strict';
  var T = window.TBB;
  var CATS = ['All', 'Coffee', 'Non-Coffee', 'Seasonal', 'Freeze', 'Refreshers', 'Food', 'Pasta', 'Desserts', 'Pastries', 'Signature Products'];
  var params = new URLSearchParams(location.search);
  var TEST = params.get('test') === '1';
  var P = (window.TBB_FALLBACK || []).slice();
  var S = { ordering_open: true, dine_in: true, take_out: true, accept_online: false, accept_cash: true, announcement: '' };
  var cat = 'All';
  var cart = load();

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return T.peso(n); }
  function load() { try { var c = JSON.parse(localStorage.getItem('tbb_cart') || '[]'); return Array.isArray(c) ? c : []; } catch (e) { return []; } }
  function save() { try { localStorage.setItem('tbb_cart', JSON.stringify(cart)); } catch (e) {} }
  function byId(id) { for (var i = 0; i < P.length; i++) if (P[i].id === id) return P[i]; return null; }
  function sorted() { return P.slice().sort(function (a, b) { return (a.sort || 0) - (b.sort || 0); }); }
  function priced(p) { return p.sizes && p.sizes.length && p.sizes.some(function (z) { return z.price > 0; }); }
  // Card pictures and pour videos re-made on the textured "Our Signatures" background (tools/menu-bg/make.py).
  // A slug not in this list (a new item) keeps its original picture until the tool is run for it.
  var TX = {};
  'americano asin-tibook bacon-pamahaw baguette basque-cheesecake bean-box-latte beef-spaghetti blue-ocean blueberry-cheesecake bulad cafe-latte cappuccino caramel-latte chicken-pops classic-waffles cookies-cream cornedbeef-pamahaw croissant honey-ginger hot-americano hot-bean-box-latte hot-cafe-latte hot-cappuccino hot-caramel-latte hot-sikwate hot-spanish-latte lakatan-muffin lemon-tea matcha-freeze matcha-latte pain-au-chocolat sikwate spanish-latte tableya-cake tableya-freeze ube-freeze ube-latte ube-macapuno-cheesecake wedges white-pasta-bacon white-pasta-chicken'.split(' ').forEach(function (s) { TX[s] = 1; });
  function txMedia(slug) {
    var m = T.media(slug);
    if (TX[slug]) { m.poster = 'assets/img/poster-tx/' + slug + '.jpg?v=1'; m.video = 'assets/vid-tx/' + slug + '.mp4?v=1'; }
    return m;
  }
  function mediaFor(p, z) {
    var m = p.media || {};
    if (z && z.slug) return txMedia(z.slug);
    if (z && m.hot && /^Hot/.test(z.label)) return txMedia(m.hot);
    return m.slug ? txMedia(m.slug) : { poster: '', video: '', img: '', none: true };
  }
  // Food, pasta, desserts and pastries are plated dishes, not pours: show the finished photo, never a half-played clip.
  var STILL = { Food: 1, Pasta: 1, Desserts: 1, Pastries: 1 };
  function noPhoto(p) { // an item saved without a photo gets a clean branded panel, not a blank tile
    return '<div class="pnone" aria-hidden="true"><img src="assets/img/logo-mark.svg" alt="" width="64" height="64"><span>' + esc(p.name) + '</span></div>';
  }

  /* ---------- categories rail & sections (app-style menu) ---------- */
  var SECS = ['Signatures'].concat(CATS.filter(function (c) { return c !== 'All' && c !== 'Signature Products'; }));
  var grid = $('grid'), rail = $('rail'), query = '', spyOff = 0, io = null, spy = null;
  function inSec(p, c) { return c === 'Signatures' ? (p.tag || '').indexOf('SIGNATURE') > -1 : p.category === c; }
  function match(p) { if (!query) return true; var q = query.toLowerCase(); return (p.name + ' ' + (p.description || '') + ' ' + (p.category || '') + ' ' + (p.tag || '')).toLowerCase().indexOf(q) > -1; }
  function cutFor(p) { var m = mediaFor(p); return { cut: m.img, poster: m.poster }; }
  function minPrice(p) { return priced(p) ? Math.min.apply(null, p.sizes.map(function (z) { return Number(z.price) || Infinity; })) : 0; }
  function card(p, n) { // design card: green media panel with the pour video that plays as you scroll
    var m = mediaFor(p), mp = minPrice(p);
    var b = document.createElement('button');
    b.className = 'pcard rv' + (p.available ? '' : ' unavail'); b.type = 'button'; b.setAttribute('aria-label', p.name + ', view and add');
    b.style.setProperty('--d', (n % 4) * 0.05 + 's');
    b.innerHTML = '<div class="vmedia" style="aspect-ratio: 4 / 5">' +
      (m.none ? noPhoto(p) : m.video && !STILL[p.category] ? '<video data-scrub muted playsinline preload="none" poster="' + m.poster + '" data-src="' + m.video + '" aria-hidden="true"></video>' : '<img class="pimg" src="' + m.poster + '" alt="" width="640" height="800" loading="lazy" decoding="async">') +
      (p.tag ? '<div class="ptag">' + esc(p.tag) + '</div>' : '') + (p.available ? '' : '<span class="soldout">SOLD OUT</span>') + '</div>' +
      '<div class="pbody"><span class="pname">' + esc(p.name) + '</span>' + (p.description ? '<span class="pdesc">' + esc(p.description) + '</span>' : '') +
      '<div class="pfoot"><span class="pprice">' + (mp ? (p.sizes.length > 1 ? 'from ' : '') + peso(mp) : 'Price soon') + '</span><span class="padd" aria-hidden="true">+</span></div></div>';
    var ph = b.querySelector('img.pimg'); if (ph) ph.onerror = function () { this.insertAdjacentHTML('afterend', noPhoto(p)); this.remove(); };
    b.addEventListener('click', function () { openDetail(p, b); });
    return b;
  }
  function render() {
    var all = sorted().filter(match);
    grid.innerHTML = ''; rail.innerHTML = '';
    if (io) io.disconnect();
    io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px 25% 0px' }) : null;
    var shown = 0;
    SECS.forEach(function (c, si) {
      var list = all.filter(function (p) { return inSec(p, c); });
      if (!list.length) return;
      var id = 'sec-' + c.toLowerCase().replace(/[^a-z]+/g, '-');
      var sec = document.createElement('section'); sec.className = 'msec'; sec.id = id; sec.setAttribute('aria-label', c);
      var head = '<h2>' + esc(c) + '<small>' + list.length + (list.length === 1 ? ' item' : ' items') + '</small></h2>';
      var cups = ['asin-tibook', 'spanish-latte', 'sikwate'].filter(function (sl) { return all.some(function (p) { return (p.media || {}).slug === sl; }); });
      if (si === 0 && cups.length && !query) head = '<div class="mband"><div class="mb-tx"><span>ROOTED IN MINDANAO</span><b>Our Signatures</b><em>Made to be shared</em></div><div class="mb-cups">' +
        cups.map(function (sl, k) { return '<img class="c' + k + '" src="assets/img/hero/' + sl + '.webp" alt="" decoding="async">'; }).join('') + '</div></div>' + head;
      sec.innerHTML = head + '<div class="mgrid"></div>';
      var g = sec.querySelector('.mgrid');
      list.forEach(function (p, n) { var b = card(p, n); g.appendChild(b); if (io) io.observe(b); else b.classList.add('in'); shown++; });
      grid.appendChild(sec);
      var r = document.createElement('button'); r.type = 'button'; r.className = 'rl'; r.dataset.sec = id;
      r.innerHTML = '<img src="' + (cutFor(list[0]).cut || 'assets/img/logo-mark.svg') + '" alt="" loading="lazy" decoding="async"><span>' + esc(c) + '</span>';
      r.querySelector('img').onerror = function () { this.style.visibility = 'hidden'; };
      r.addEventListener('click', function () { jump(id); });
      rail.appendChild(r);
    });
    if (!shown) grid.innerHTML = '<p class="mnone">Nothing matches “' + esc(query) + '”. Try another word.</p>';
    $('cat-title').textContent = 'Menu'; $('cat-count').textContent = shown + ' items';
    watch();
    window.dispatchEvent(new Event('scroll'));
  }
  function offset() { return (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 0) + ($('otbar') ? $('otbar').offsetHeight : 0) + 8; }
  function current(id) {
    Array.prototype.forEach.call(rail.children, function (r) {
      var on = r.dataset.sec === id; r.setAttribute('aria-current', String(on));
      if (on) { var top = r.offsetTop - rail.clientHeight / 2 + r.offsetHeight / 2; rail.scrollTo({ top: top, behavior: 'smooth' }); }
    });
  }
  function jump(id) {
    var el = $(id); if (!el) return;
    spyOff = Date.now() + 1600; current(id);
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - offset(), behavior: 'smooth' });
    setTimeout(function () { var d = el.getBoundingClientRect().top - offset(); if (Math.abs(d) > 6) window.scrollTo({ top: window.scrollY + d, behavior: 'smooth' }); }, 750); // the header shrinks while scrolling
  }
  function watch() { // scroll-spy: highlight the category you are looking at
    var secs = grid.querySelectorAll('.msec'); if (!secs.length) return;
    if (!rail.querySelector('[aria-current=true]')) current(secs[0].id);
    if (spy) window.removeEventListener('scroll', spy);
    var tick = false;
    spy = function () {
      if (tick) return; tick = true;
      requestAnimationFrame(function () {
        tick = false; if (Date.now() < spyOff) return;
        var line = offset() + 40, pick = secs[0].id;
        Array.prototype.forEach.call(secs, function (s) { if (s.getBoundingClientRect().top <= line) pick = s.id; });
        var cur = rail.querySelector('[aria-current=true]'); if (!cur || cur.dataset.sec !== pick) current(pick);
      });
    };
    window.addEventListener('scroll', spy, { passive: true });
  }
  document.body.classList.add('app-screen'); setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 30);
  function fitBar() { var b = $('otbar'); if (b) document.documentElement.style.setProperty('--ob', b.offsetHeight + 'px'); }
  window.addEventListener('resize', fitBar); setTimeout(fitBar, 50);
  var cats = $('cats');

  /* ---------- product detail ---------- */
  var dlg = $('detail'), cur = null, lastFocus = null;
  // Detail view: the clean product photo (no words) on a lit stage, with a gentle entrance and float.
  (function () {
    var css = document.createElement('style');
    css.textContent =
      '.dstage{position:absolute;inset:0;overflow:hidden;background:radial-gradient(75% 62% at 50% 44%,#335C1B 0%,#1C3B0C 46%,#0C1F05 100%)}' +
      '.dstage:before{content:"";position:absolute;inset:-10%;background:url(assets/img/weave.jpg) center/300px 300px;opacity:.05;mix-blend-mode:screen;opacity:.03}' +
      '.dglow{position:absolute;left:50%;top:44%;width:78%;aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;background:radial-gradient(circle,rgba(245,238,223,.22) 0%,rgba(245,238,223,.06) 42%,rgba(245,238,223,0) 70%);animation:dglow 7s ease-in-out infinite}' +
      '.dfloor{position:absolute;left:50%;bottom:9%;width:56%;height:7%;transform:translateX(-50%);border-radius:50%;background:radial-gradient(closest-side,rgba(0,0,0,.55),rgba(0,0,0,0));filter:blur(4px);animation:dfloor 6s ease-in-out 1.1s infinite}' +
      '.dprod{position:absolute;inset:8% 9% 13%;display:flex;align-items:center;justify-content:center}' +
      '.dprod img{max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;filter:drop-shadow(0 30px 34px rgba(0,0,0,.45)) drop-shadow(0 6px 10px rgba(0,0,0,.25));will-change:transform,opacity}' +
      '.dprod img.in{animation:din 1.05s cubic-bezier(.16,1,.3,1) both,dfloat 6s ease-in-out 1.1s infinite}' +
      '.dprod img.out{position:absolute;animation:dout .45s ease both}' +
      '.dsheen{position:absolute;inset:0;pointer-events:none;background:linear-gradient(105deg,rgba(255,255,255,0) 35%,rgba(255,255,255,.13) 50%,rgba(255,255,255,0) 65%);transform:translateX(-120%);animation:dsheen 1.6s cubic-bezier(.4,0,.2,1) .35s both}' +
      '@keyframes din{from{opacity:0;transform:translateY(46px) scale(.86);filter:blur(6px) drop-shadow(0 30px 34px rgba(0,0,0,.45))}to{opacity:1;transform:none}}' +
      '@keyframes dout{to{opacity:0;transform:scale(1.04)}}' +
      '@keyframes dfloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}' +
      '@keyframes dfloor{0%,100%{transform:translateX(-50%) scale(1);opacity:1}50%{transform:translateX(-50%) scale(.9);opacity:.75}}' +
      '@keyframes dglow{0%,100%{opacity:.85;transform:translate(-50%,-50%) scale(1)}50%{opacity:1;transform:translate(-50%,-50%) scale(1.06)}}' +
      '@keyframes dsheen{to{transform:translateX(120%)}}' +
      '.sheet{animation:dsheet .6s cubic-bezier(.16,1,.3,1) both}.scrim{animation:dscrim .35s ease both;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}' +
      '@keyframes dsheet{from{opacity:0;transform:translateY(28px) scale(.97)}to{opacity:1;transform:none}}@keyframes dscrim{from{opacity:0}to{opacity:1}}' +
      '#grid{transition:opacity .22s ease,transform .22s ease}#grid.swap{opacity:0;transform:translateY(8px)}' +
      '.pnone{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px;text-align:center;background:radial-gradient(80% 70% at 50% 46%,#4F7A2C 0%,#2B4A16 40%,#182D09 70%,#10200A 100%);color:#F5EEDF;font:500 17px/1.2 Fraunces,Georgia,serif}' +
      '.pnone img{width:38%;max-width:84px;height:auto;opacity:.92}' +
      '@media (prefers-reduced-motion: reduce){.dprod img.in,.dglow,.dfloor,.dsheen{animation:none !important}}';
    document.head.appendChild(css);
    var dm = document.querySelector('.dmedia');
    if (dm) dm.innerHTML = '<div class="dstage" aria-hidden="true"><div class="dglow"></div><div class="dfloor"></div><div class="dprod"></div><div class="dsheen"></div></div>';
  })();
  function setVideo(m, alt) {
    var box = document.querySelector('.dprod'); if (!box) return;
    var src = m.img || m.poster || 'assets/img/logo-mark.svg', old = box.querySelector('img.in');
    if (old && old.getAttribute('src') === src) return;
    var img = new Image(); img.alt = alt || ''; img.decoding = 'async';
    var show = function () {
      if (old) { old.className = 'out'; setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 460); }
      img.className = 'in'; box.appendChild(img);
      var sh = document.querySelector('.dsheen'); if (sh) { sh.style.animation = 'none'; void sh.offsetWidth; sh.style.animation = ''; }
    };
    img.onload = show; img.onerror = function () { if (src !== m.poster) { src = m.poster; img.src = m.poster; } };
    img.src = src; if (img.complete && img.naturalWidth) { img.onload = null; show(); }
  }
  function chips(wrap, labels, sel, onPick, small) {
    wrap.innerHTML = '';
    labels.forEach(function (l, i) {
      var c = document.createElement('button'); c.type = 'button'; c.className = 'chip' + (small ? ' sm' : '');
      c.setAttribute('aria-pressed', String(i === sel)); c.innerHTML = l;
      c.addEventListener('click', function () { Array.prototype.forEach.call(wrap.children, function (x) { x.setAttribute('aria-pressed', String(x === c)); }); onPick(i); });
      wrap.appendChild(c);
    });
  }
  function updDetailTotal() {
    if (!cur || !priced(cur.p)) return;
    var z = cur.p.sizes[cur.size];
    $('d-total').textContent = peso((z.price + (cur.coffee ? 80 : 0)) * cur.qty);
    $('d-qty').textContent = cur.qty;
  }
  function openDetail(p, from) {
    lastFocus = from;
    cur = { p: p, size: 0, flavor: 0, bean: 0, coffee: false, qty: 1 };
    $('d-name').textContent = p.name; $('d-desc').textContent = p.description || '';
    var tg = $('d-tag'); tg.textContent = p.tag || ''; tg.hidden = !p.tag;
    var dc = $('d-cont'), cl = ctOf(p); dc.hidden = !cl.length;
    dc.innerHTML = cl.length ? '<strong style="font-size: 12px; letter-spacing: .1em; color: #3F6421">FOR PICK UP &amp; DELIVERY</strong>' + cl.map(function (x) { return '<div style="display: flex; align-items: center; gap: 10px">' + ctImg(x.c, 40) + '<span style="flex: 1">' + (x.qty > 1 ? x.qty + ' × ' : '') + esc(x.c.name) + (x.c.note ? '<br><span style="color: #6B5A45">' + esc(x.c.note) + '</span>' : '') + '</span><b>+' + peso(x.c.price * x.qty) + '</b></div>'; }).join('') + '<span style="color: #6B5A45">Added at checkout for pick up or delivery. Free for dine-in.</span>' : '';
    var can = priced(p) && p.available && S.ordering_open;
    $('d-sizes-wrap').hidden = !priced(p);
    $('d-soon').hidden = priced(p);
    $('d-sold').hidden = p.available;
    $('d-buy').hidden = !can;
    $('d-size-title').textContent = p.size_title || (p.sizes.length > 1 ? 'Size' : 'Price');
    chips($('d-sizes'), (p.sizes || []).map(function (z) { return '<span style="font-weight: 700">' + esc(z.label) + '</span><span style="font-size: 13px; opacity: .85">' + peso(z.price) + '</span>'; }), 0, function (i) { cur.size = i; setVideo(mediaFor(p, p.sizes[i]), p.name); updDetailTotal(); });
    var fl = Array.isArray(p.flavors) ? p.flavors : [];
    $('d-flavors-wrap').hidden = !fl.length;
    chips($('d-flavors'), fl.map(esc), 0, function (i) { cur.flavor = i; }, true);
    var bn = Array.isArray(p.beans) ? p.beans : [];
    $('d-beans-wrap').hidden = !bn.length;
    chips($('d-beans'), bn.map(esc), 0, function (i) { cur.bean = i; }, true);
    $('d-coffee-wrap').hidden = !p.is_freeze; $('d-coffee').checked = false;
    var pb = document.querySelector('.dprod'); if (pb) pb.innerHTML = '';
    setVideo(mediaFor(p, p.sizes && p.sizes[0]), p.name);
    updDetailTotal();
    dlg.hidden = false; document.body.classList.add('modal-open');
    $('d-close').focus();
  }
  function closeDetail() { dlg.hidden = true; document.body.classList.remove('modal-open'); if (lastFocus) lastFocus.focus({ preventScroll: true }); }
  $('d-close').addEventListener('click', closeDetail);
  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDetail(); });
  $('d-coffee').addEventListener('change', function () { cur.coffee = this.checked; updDetailTotal(); });
  $('d-inc').addEventListener('click', function () { cur.qty = Math.min(20, cur.qty + 1); updDetailTotal(); });
  $('d-dec').addEventListener('click', function () { cur.qty = Math.max(1, cur.qty - 1); updDetailTotal(); });
  $('d-add').addEventListener('click', function () {
    var p = cur.p, fl = Array.isArray(p.flavors) && p.flavors.length ? cur.flavor : null, bn = Array.isArray(p.beans) && p.beans.length ? cur.bean : null;
    var key = [p.id, cur.size, fl, cur.coffee ? 1 : 0, bn].join('|');
    var hit = cart.filter(function (c) { return c.key === key; })[0];
    if (hit) hit.qty = Math.min(20, hit.qty + cur.qty);
    else cart.push({ key: key, id: p.id, size: cur.size, flavor: fl, bean: bn, coffee: cur.coffee, qty: cur.qty });
    save(); drawCart(); closeDetail();
  });

  /* ---------- cart ---------- */
  function lineInfo(c) {
    var p = byId(c.id); if (!p || !p.sizes || !p.sizes[c.size]) return null;
    var z = p.sizes[c.size], unit = z.price + (c.coffee ? 80 : 0);
    var meta = [p.sizes.length > 1 || z.label !== 'Regular' ? z.label : null, c.bean != null && p.beans ? p.beans[c.bean] : null, c.flavor != null && p.flavors ? p.flavors[c.flavor] : null, c.coffee ? 'Coffee-based' : null].filter(Boolean).join(' · ');
    return { p: p, unit: unit, total: unit * c.qty, meta: meta || 'Regular', ok: p.available };
  }
  function drawCart() {
    cart = cart.filter(function (c) { return lineInfo(c); });
    var box = $('cart-lines'); box.innerHTML = '';
    var total = 0, count = 0, bad = false;
    cart.forEach(function (c, idx) {
      var L = lineInfo(c); total += L.total; count += c.qty; if (!L.ok) bad = true;
      var row = document.createElement('div');
      row.style.cssText = 'display: flex; gap: 12px; padding: 12px 0; border-bottom: 1px solid #EFE6D3';
      row.innerHTML = '<img src="' + (mediaFor(L.p, L.p.sizes[c.size]).poster || 'assets/img/logo-mark.svg') + '" alt="" style="width: 52px; height: 64px; border-radius: 12px; object-fit: cover; flex: none; background: #0E3F29">' +
        '<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px"><div style="display: flex; justify-content: space-between; gap: 8px"><span style="font-weight: 700">' + esc(L.p.name) + '</span><span style="font-weight: 700">' + peso(L.total) + '</span></div>' +
        '<span style="font-size: 13px; color: ' + (L.ok ? '#6B5A45' : '#8A2A14') + '">' + esc(L.ok ? L.meta : 'Sold out — please remove') + '</span>' + ctTag(L.p, c.qty) +
        '<div style="display: flex; align-items: center; gap: 10px; padding-top: 2px"><button class="qtybtn" type="button" data-a="dec" aria-label="Decrease">−</button><span style="min-width: 18px; text-align: center; font-weight: 700">' + c.qty + '</span><button class="qtybtn" type="button" data-a="inc" aria-label="Increase">+</button>' +
        '<button type="button" data-a="rm" style="margin-left: auto; background: none; border: 0; color: #A3341C; font-size: 13px; font-weight: 700; min-height: 40px; cursor: pointer">Remove</button></div></div>';
      row.addEventListener('click', function (e) {
        var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return;
        if (a === 'inc') cart[idx].qty = Math.min(20, cart[idx].qty + 1);
        if (a === 'dec') cart[idx].qty -= 1;
        if (a === 'rm' || cart[idx].qty < 1) cart.splice(idx, 1);
        save(); drawCart();
      });
      box.appendChild(row);
    });
    $('cart-empty').hidden = cart.length > 0;
    var shown = total + cfee(); // take-out / delivery containers are part of the bill
    $('cart-total').textContent = peso(shown); $('mbar-total').textContent = peso(shown);
    Array.prototype.forEach.call(document.querySelectorAll('.cart-count'), function (e) { e.textContent = count; });
    $('go-checkout').disabled = !cart.length || bad || !S.ordering_open;
    $('mbar').hidden = !cart.length; if (!cart.length) document.body.classList.remove('cart-open');
    if (window.TBBTabs) window.TBBTabs.badge();
    return { total: total, count: count };
  }

  /* ---------- checkout ---------- */
  /* Take-out & delivery containers: shown with photo, name and price; the server prices them the same way */
  var CT = [], CTMEDIA = T.SUPABASE_URL + '/storage/v1/object/public/site-media/';
  function ctOf(p) { return (Array.isArray(p && p.containers) ? p.containers : []).map(function (x) { var c = CT.filter(function (k) { return k.id === Number(x.id); })[0]; return c ? { c: c, qty: Math.max(1, Math.min(5, parseInt(x.qty, 10) || 1)) } : null; }).filter(Boolean); }
  function contLines() {
    if (otype !== 'take_out' && otype !== 'delivery') return [];
    var by = {}, out = [];
    cart.forEach(function (it) { var L = lineInfo(it); if (!L) return; ctOf(L.p).forEach(function (x) { var e = by[x.c.id]; if (!e) { e = by[x.c.id] = { c: x.c, qty: 0, for: [] }; out.push(e); } e.qty += x.qty * it.qty; if (e.for.indexOf(L.p.name) < 0) e.for.push(L.p.name); }); });
    out.forEach(function (e) { e.total = e.qty * e.c.price; });
    return out;
  }
  // small take-out / delivery tag on each cart line that goes out in a container
  function ctTag(p, q) {
    if (otype !== 'take_out' && otype !== 'delivery') return '';
    var xs = ctOf(p); if (!xs.length) return '';
    return '<span class="ct-tag" style="align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 700; color: #3F6421; background: #EAF2DF; border-radius: 999px; padding: 2px 9px">📦 ' + xs.map(function (x) { return (x.qty * q > 1 ? x.qty * q + '× ' : '') + esc(x.c.name) + ' +' + peso(x.c.price * x.qty * q); }).join(' · ') + '</span>';
  }
  function cfee() { return contLines().reduce(function (t, e) { return t + e.total; }, 0); }
  function ctImg(c, w) { return c.image_path ? '<img src="' + CTMEDIA + esc(c.image_path) + '" alt="" style="width: ' + w + 'px; height: ' + w + 'px; border-radius: 10px; object-fit: cover; flex: none; background: #EFE6D3">' : '<span aria-hidden="true" style="width: ' + w + 'px; height: ' + w + 'px; border-radius: 10px; flex: none; background: #EFE6D3; display: grid; place-items: center">📦</span>'; }
  var co = $('checkout'), otype = null;
  function setType(t) {
    otype = t; $('ot-dine').setAttribute('aria-checked', String(t === 'dine_in')); $('ot-take').setAttribute('aria-checked', String(t === 'take_out')); $('ot-deliv').setAttribute('aria-checked', String(t === 'delivery'));
    $('table-wrap').hidden = t !== 'dine_in'; $('deliv-wrap').hidden = t !== 'delivery';
    if (BATCH) $('deliv-wrap').hidden = $('table-wrap').hidden = true;
    else if (t === 'delivery') { if (zoneId == null) zoneId = ls('tbb_zone'); drawZones(); if ($('co-terms').checked && !locAsked) askLoc(); } else { stopGps(); stopFollow(); }
    var cs = document.querySelectorAll('#pay-cash-row span span');
    cs.forEach(function (el, i) { if (!el.dataset.orig) el.dataset.orig = el.textContent; el.textContent = t === 'delivery' ? (i ? 'Pay the rider in cash when your order arrives' : 'Cash on delivery') : el.dataset.orig; });
    if (!co.hidden) { summary(); showQr(); dxSum(); gate(); } else drawCart();
    obDraw();
  }
  $('ot-dine').addEventListener('click', function () { setType('dine_in'); });
  $('ot-take').addEventListener('click', function () { setType('take_out'); });
  $('ot-deliv').addEventListener('click', function () { setType('delivery'); });
  /* ---------- delivery: tap your barangay (fixed fee, back office → Delivery rates) · location optional · one "I agree" ---------- */
  var DTERMS = 'dlv-2026-12-14.2', custLoc = null, locAsked = false, ZONES = [], zoneId = null, AREAS = [], zoneGeo = null;
  /* owner switch zone_by_gps (default ON): the barangay and fee come from where the pin is (official barangay map), and the pin
     must stay within zone_pin_max_m of the phone's own GPS. The customer can't pick the barangay. Same rules as place-order. */
  function gpsMode() { return ZONES.length > 0 && S.zone_by_gps !== false && !!window.TBBZoneGeo; }
  function pinMax() { return Math.max(30, Number(S.zone_pin_max_m) || 150); }
  function gpsGap() { return pin && custLoc ? Math.round(TBBZoneGeo.meters(pin, custLoc)) : null; }
  function geoZone() { // → zoneId from the pin; zoneGeo keeps why (for the fee box and errors)
    zoneGeo = null; if (!gpsMode()) return;
    var why = !custLoc ? 'nogps' : custLoc.acc > 200 ? 'rough' : !pin ? 'nopin' : gpsGap() > pinMax() ? 'far' : '';
    if (why) { zoneId = null; zoneGeo = { why: why }; return; }
    var m = TBBZoneGeo.match(ZONES, AREAS, pin); zoneId = m.zone ? String(m.zone.id) : null; zoneGeo = { why: m.zone ? '' : m.area ? 'unlisted' : 'outside', area: m.area };
  }
  function geoText() {
    var g = zoneGeo || {};
    return g.why === 'nogps' ? 'Tap “Use my location” and allow Location. Your delivery fee comes from where you are right now.'
      : g.why === 'rough' ? 'Your phone’s GPS is too rough right now (±' + Math.round(custLoc.acc) + ' m). Step outside or near a window, then tap “Use my location” again.'
      : g.why === 'nopin' ? 'Finding you…'
      : g.why === 'far' ? 'Your pin is ' + gpsGap() + ' m from where your phone is. We deliver to where you are, so keep the pin within ' + pinMax() + ' m of you.'
      : g.why === 'unlisted' ? 'We don’t deliver to ' + g.area.name + ', ' + g.area.town + ' yet. Please choose take-out or call the store.'
      : g.why === 'outside' ? 'Your spot is outside our delivery area. Please choose take-out or call the store.' : '';
  }
  function zoneSel() { for (var i = 0; i < ZONES.length; i++) if (String(ZONES[i].id) === String(zoneId)) return ZONES[i]; return null; }
  function zkm(z, p) { return Math.sqrt(Math.pow((p.lat - z.lat) * 110.57, 2) + Math.pow((p.lng - z.lng) * 111.32 * Math.cos(z.lat * Math.PI / 180), 2)); }
  function drawZones() {
    var el = $('zone-chips'), on = ZONES.length > 0;
    el.hidden = !on; $('pin-adjust').hidden = true; $('loc-row').hidden = true; if (on && otype === 'delivery' && !BATCH && $('pin-box').hidden) { $('pin-box').hidden = false; openPinMap(); }
    if (!on) { $('pin-box').hidden = false; $('loc-row').hidden = true; openPinMap(); return; } // no rates set → distance fare with the map
    if (gpsMode()) geoZone(); else if (zoneId != null && !zoneSel()) zoneId = null;
    el.classList.toggle('lock', gpsMode()); el.setAttribute('aria-label', gpsMode() ? 'Delivery rates (set by your location)' : 'Your barangay');
    el.innerHTML = ZONES.map(function (z) { var on2 = String(z.id) === String(zoneId); return '<button type="button" class="zchip" role="radio" aria-checked="' + on2 + '" data-zone="' + z.id + '"><span>' + esc(z.name) + '</span><b>' + (z.fee ? peso(z.fee) : 'Free') + '</b></button>'; }).join('');
    if (gpsMode()) pinFare();
  }
  $('zone-chips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-zone]'); if (!b) return;
    if (gpsMode()) { pinStatus('📍 Your delivery fee follows where you are, so it can’t be picked by hand.', true); return; }
    zoneId = b.dataset.zone; ls('tbb_zone', zoneId); err('delivery_zone', ''); drawZones(); var zv = zoneSel(); if (pinMap && !pin && zv && zv.lat != null) pinMap.setView([zv.lat, zv.lng], 16); pinFare(); summary(); showQr();
  });
  function autoZone() { // GPS or map pin → pre-select the barangay whose learned point is nearest (customer can still change it)
    if (gpsMode()) { drawZones(); summary(); showQr(); return; }
    if (!ZONES.length || !pin || zoneSel()) return;
    var best = null; ZONES.forEach(function (z) { if (z.lat == null) return; /* learned point, or the starting point set in the back office */ var d = zkm(z, pin); if (d <= Math.max(Number(z.radius_km) * 1.5, 1) && (!best || d < best.d)) best = { z: z, d: d }; });
    if (best) { zoneId = String(best.z.id); drawZones(); summary(); showQr(); }
  }
  function dcStatus(t, bad) { var el = $('loc-status'); el.hidden = !t; el.textContent = t || ''; el.style.color = bad ? '#A12B1F' : '#3F6421'; }
  var wantShare = false;
  function askLoc() { // after "I agree" or a tap on USE MY LOCATION: best GPS reading for the pin, and live GPS shared with the rider
    locAsked = wantShare = true;
    if (custLoc) { $('dc-loc').checked = true; return; }
    findMe();
  }
  $('loc-btn').addEventListener('click', function () { pinMoved = false; askLoc(); });
  $('pin-adjust').addEventListener('click', function () { $('pin-box').hidden = false; openPinMap(); $('pin-box').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  function syncAll() {}
  function dxSum() {}
  /* ---------- anti-fraud: verified account for take-out, delivery and online payments (when the owner turns it on) ---------- */
  var ACCT = null, gateFor = '', justJoined = false;
  function memberTok() { try { return localStorage.getItem('tbb_member'); } catch (e) { return null; } }
  function acctNeeded() { return !!S.require_account; } /* owner switch: every order needs a complete, verified account */
  function acctDone() { return !!(ACCT && !ACCT.error && String(ACCT.name || '').trim().length >= 2 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ACCT.email || '') && /^09\d{9}$/.test(ACCT.phone || '')); } /* name + email + mobile on file */
  /* which security codes the owner requires (back office → Verified accounts): email code and/or text code, at least one */
  function needPhone() { return S.require_phone_verified !== false; }
  function needEmail() { return !!S.require_email_verified || !needPhone(); }
  function acctVerified() { return !!(ACCT && !ACCT.error && (!needPhone() || ACCT.phone_verified) && (!needEmail() || ACCT.email_verified)); }
  function acctOk() { return acctDone() && acctVerified(); }
  function loadAcct() {
    var t = memberTok(); if (!t || !S.require_account) { ACCT = null; return gate(); }
    T.post('member', { action: 'otp_status', token: t }).then(function (r) {
      ACCT = r && !r.error ? r : null;
      if (ACCT && acctNeeded()) { if (ACCT.name) $('co-name').value = ACCT.name; $('co-phone').value = ACCT.phone || ''; }
      gate();
    }).catch(function () { gate(); });
  }
  function gate() {
    var need = acctNeeded() && !acctOk(), g = $('acct-gate');
    g.hidden = !need; $('co-phone').readOnly = !!(acctNeeded() && acctOk());
    if (!need) { gateFor = ''; return; }
    var pv = $('ag-priv'); if (pv && !pv.innerHTML) pv.innerHTML = window.TBB_PRIVACY || '';
    var t = memberTok(), mode = !ACCT ? 'signin' : !acctDone() ? 'profile' : needPhone() && !ACCT.phone_verified ? 'sms' : 'email';
    var byMail = !needPhone(); /* email codes only (text codes not switched on yet) */
    if (gateFor === mode) return; gateFor = mode;
    $('ag-title').textContent = mode === 'signin' ? '🔒 Sign in to order' : mode === 'profile' ? '📝 Add your name and email to continue' : mode === 'sms' ? '📱 Verify your mobile to continue' : '✉️ Verify your email to continue';
    $('ag-sub').textContent = mode === 'signin' ? 'Every order needs a verified Brew Box account. It protects you and our team from fake orders. ' + (byMail ? 'New here? Tap Sign up. Already a member? Type your email and we email you a security code.' : 'Already a member? Type your mobile and we text you a code.')
      : mode === 'profile' ? 'One last detail, then you can order.' : mode === 'sms' ? 'Type the 6-digit code we text to your mobile. You only do this once on this phone.' : 'Type the 6-digit security code we email you. No order goes through without it. You only do this once.';
    if (mode === 'profile') { $('ag-join').hidden = true; var gp = $('ag-g'); if (gp) gp.innerHTML = ''; profileForm($('ag-box'), t); return; }
    $('ag-join').hidden = mode !== 'signin';
    var gb = $('ag-g'); if (gb) { gb.innerHTML = ''; if (mode === 'signin' && window.TBBGoogle) TBBGoogle.enabled().then(function (ok) { if (!ok) return; var b = TBBGoogle.button('Continue with Google — fastest'); b.addEventListener('click', function () { TBBGoogle.start('menu.html'); }); gb.appendChild(b); }); }
    var auto = justJoined; justJoined = false;
    TBBVerify.mount($('ag-box'), mode === 'signin' ? { mode: 'signin', channel: byMail ? 'email' : 'sms', phone: $('co-phone').value, onDone: function () { gateFor = ''; loadAcct(); }, onNotFound: joinClub }
      : { mode: 'verify', channel: mode, token: t, autoSend: auto, onDone: function () { gateFor = ''; loadAcct(); } });
  }
  function profileForm(el, t) {
    var I = 'min-height:48px;border:1px solid #CDBF9F;border-radius:12px;padding:0 14px;font:inherit;font-size:16px;background:#fff;color:#182D09;width:100%;box-sizing:border-box;margin-top:4px';
    el.innerHTML = '<form style="display:flex;flex-direction:column;gap:10px" novalidate>' +
      '<label style="font-size:13px;font-weight:700">Full name<input name="name" autocomplete="name" maxlength="60" required style="' + I + '"></label>' +
      '<label style="font-size:13px;font-weight:700">Email<input name="email" type="email" autocomplete="email" inputmode="email" maxlength="120" required style="' + I + '"></label>' +
      '<span style="font-size:13px;color:#4A3B2C">Mobile: <strong>' + esc((ACCT && ACCT.phone) || '') + '</strong></span>' +
      '<button type="submit" style="min-height:48px;border:0;border-radius:999px;background:#182D09;color:#F5EEDF;font:800 13px Manrope,system-ui,sans-serif;letter-spacing:.1em;cursor:pointer">SAVE AND CONTINUE</button>' +
      '<span data-e role="alert" hidden style="font-size:13.5px;color:#A12B1F;font-weight:700"></span></form>';
    var f = el.querySelector('form'), e = el.querySelector('[data-e]');
    f.name.value = (ACCT && ACCT.name) || $('co-name').value || ''; f.email.value = (ACCT && ACCT.email) || '';
    f.addEventListener('submit', function (ev) {
      ev.preventDefault(); e.hidden = true;
      var nm = f.name.value.trim(), em = f.email.value.trim().toLowerCase();
      if (nm.length < 2) { e.textContent = 'Please type your full name.'; e.hidden = false; return; }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { e.textContent = 'That email doesn’t look right.'; e.hidden = false; return; }
      var b = f.querySelector('button'); b.disabled = true;
      T.post('otp', { action: 'profile', token: t, name: nm, email: em }).then(function (r) {
        b.disabled = false;
        if (r.error) { e.textContent = r.error; e.hidden = false; return; }
        $('co-name').value = nm; gateFor = ''; loadAcct();
      }).catch(function () { b.disabled = false; e.textContent = 'No connection. Please try again.'; e.hidden = false; });
    });
  }
  // New customer: short sign-up (name, mobile, email, privacy notice) → the code is texted right away → order. 3 steps.
  function joinClub(x) {
    if (!window.TBBClub) return;
    var isMail = typeof x === 'string' && x.indexOf('@') > 0;
    window.TBBClub.join({ phone: typeof x === 'string' && !isMail ? x : $('co-phone').value, email: isMail ? x : '', requireEmail: true, codeBy: needPhone() ? 'sms' : 'email',
      onJoined: function () { justJoined = true; gateFor = ''; loadAcct(); } });
  }
  $('ag-join').addEventListener('click', function () { joinClub(); });
  document.addEventListener('change', function (e) { if (e.target && e.target.name === 'pay') gate(); });
  /* ---------- exact drop pin + distance fare (same formula as the server: place-order roadKm/fareFor) ---------- */
  var pin = null, pinMoved = false, pinMap = null, pinMk = null, pinCirc = null, gpsWatch = null, gpsTimer = null, pinWarned = false;
  function roadKm(lat, lng) {
    var R = 6371, r = function (d) { return d * Math.PI / 180; }, a1 = r(+S.store_lat), a2 = r(lat), da = r(lat - S.store_lat), dn = r(lng - S.store_lng);
    var h = Math.pow(Math.sin(da / 2), 2) + Math.cos(a1) * Math.cos(a2) * Math.pow(Math.sin(dn / 2), 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(h)) * (Number(S.delivery_road_factor) || 1.3) * 10) / 10;
  }
  function fareFor(km) {
    var base = Math.max(0, Math.round(Number(S.delivery_fee) || 0)), per = Math.max(0, Math.round(Number(S.delivery_per_km) || 0)), incl = Math.max(0, Number(S.delivery_base_km) || 0);
    if (km == null || !per) return base;
    return base + Math.max(0, Math.ceil(Math.round((km - incl) * 10) / 10)) * per;
  }
  function pinKm() { return pin && S.store_lat != null ? roadKm(pin.lat, pin.lng) : null; }
  function tooFar() { var k = pinKm(); return !!(S.delivery_max_km && k != null && k > Number(S.delivery_max_km)); }
  function fee() { if (otype !== 'delivery' || BATCH) return 0; if (ZONES.length) { var z = zoneSel(); return z ? z.fee : 0; } return fareFor(pinKm()); }
  function pinStatus(t, bad) { var el = $('pin-status'); el.textContent = t || ''; el.style.color = bad ? '#A12B1F' : '#3F6421'; el.hidden = !t; }
  function pinFare() {
    var k = pinKm(), el = $('pin-fare');
    if (gpsMode()) { geoZone(); var zg = zoneSel(); el.innerHTML = zg ? '<span>📍 You’re in ' + esc(zoneGeo && zoneGeo.area ? zoneGeo.area.name : zg.name) + '</span><span class="pin-fee">Delivery fee <b>' + (zg.fee ? peso(zg.fee) : 'Free') + '</b></span>' : '<b style="color:#A12B1F">' + esc(geoText()) + '</b>'; return; }
    if (ZONES.length) { var zz = zoneSel(); el.innerHTML = zz ? '<span>' + esc(zz.name) + '</span><span class="pin-fee">Delivery fee <b>' + (zz.fee ? peso(zz.fee) : 'Free') + '</b></span>' : 'Tap your barangay above to see your fee.'; return; }
    if (k == null) { el.innerHTML = 'Pin your spot to see your delivery fee.'; return; }
    if (tooFar()) { el.innerHTML = '<b style="color:#A12B1F">About ' + k + ' km away — we deliver within ' + S.delivery_max_km + ' km of the store.</b>'; err('delivery_pin', 'This spot is outside our delivery area.'); return; }
    var f = fareFor(k); err('delivery_pin', '');
    el.innerHTML = '<span>About <b>' + k + ' km</b> from the store</span><span class="pin-fee">Delivery fee <b>' + (f - cf ? peso(f - cf) : 'Free') + '</b></span>';
  }
  function setPin(lat, lng, acc, byHand) {
    if (byHand && gpsMode() && custLoc && TBBZoneGeo.meters({ lat: lat, lng: lng }, custLoc) > pinMax()) {
      lat = custLoc.lat; lng = custLoc.lng; acc = custLoc.acc; byHand = false; pinMoved = false;
      setTimeout(function () { pinStatus('📍 We deliver to where you are. You can move the pin up to ' + pinMax() + ' m from your phone’s location, so it went back to you.', true); }, 0);
    }
    pin = { lat: lat, lng: lng, acc: acc == null ? null : Math.round(acc) };
    if (byHand) pinMoved = true;
    if (pinMap) {
      var ll = [lat, lng];
      if (!pinMk) {
        pinMk = L.marker(ll, { draggable: true, autoPan: true, icon: L.divIcon({ className: 'tbbm', html: '<div class="tbb-pin"><span></span></div>', iconSize: [38, 50], iconAnchor: [19, 48] }), zIndexOffset: 1000, keyboard: true, title: 'Your drop point — drag to adjust' }).addTo(pinMap);
        pinMk.on('dragend', function () { var p = pinMk.getLatLng(); stopGps(); setPin(p.lat, p.lng, null, true); pinStatus('📍 Pin set by you. Zoom in to check it sits on your gate or door.'); });
      } else pinMk.setLatLng(ll);
      if (pinCirc) { pinMap.removeLayer(pinCirc); pinCirc = null; }
      if (pin.acc && !byHand) pinCirc = L.circle(ll, { radius: pin.acc, color: '#3F6421', weight: 1, fillColor: '#3F6421', fillOpacity: .08, interactive: false }).addTo(pinMap);
    }
    if (!pinProblem()) err('delivery_pin', '');
    autoZone(); pinFare(); summary(); dxSum();
  }
  // the rider navigates straight to this pin, so it must be exact: a good GPS fix, or placed by the customer's own hand
  var mapDown = false;
  function pinProblem() {
    if (gpsMode() && geoText()) return geoText();
    if (!pin) return mapDown ? '' : 'Tap the map on your exact gate or door, so the rider goes straight to you.';
    if (!pinMoved && pin.acc > 35 && !mapDown) return 'Your phone only knows your spot to within ' + pin.acc + ' m. Drag the pin onto your exact gate or door.';
    return '';
  }
  function stopGps() { if (gpsWatch != null) { try { navigator.geolocation.clearWatch(gpsWatch); } catch (e) {} gpsWatch = null; } clearTimeout(gpsTimer); $('pin-gps').disabled = false; }
  // High-accuracy fix: watch the GPS for up to 25 s and keep the best reading; stop early at ±10 m.
  function findMe(cb) {
    if (!navigator.geolocation) { pinStatus('This browser can’t use GPS. Tap the map where you are, then drag the pin onto your gate.', true); if (cb) cb(null); return; }
    stopGps(); var best = null, done = false; $('pin-gps').disabled = true; pinStatus('Finding you… stay near a window or outside for the best accuracy.');
    function finish() {
      if (done) return; done = true; stopGps();
      if (best) pinStatus(best.acc <= 25 ? '✓ Found you (±' + Math.round(best.acc) + ' m). Zoom in and drag the pin if it’s not on your gate.' : 'Found you, but only to ±' + Math.round(best.acc) + ' m. Please drag the pin onto your exact gate or door.', best.acc > 25);
      if (cb) cb(best);
      if (gpsMode()) follow(); else if (!best) pinFare();
    }
    gpsWatch = navigator.geolocation.watchPosition(function (p) {
      var a = p.coords.accuracy || 9999;
      if (!best || a < best.acc) {
        best = { lat: p.coords.latitude, lng: p.coords.longitude, acc: a };
        custLoc = { lat: best.lat, lng: best.lng, acc: best.acc, t: Date.now() }; if (wantShare) $('dc-loc').checked = true;
        if (!pinMoved) { setPin(best.lat, best.lng, a, false); if (pinMap) pinMap.setView([best.lat, best.lng], a <= 30 ? 18 : 17); }
        pinStatus('Finding you… ±' + Math.round(a) + ' m');
      }
      if (a <= 10) finish();
    }, function (e) {
      if (e.code === 1) { done = true; stopGps(); pinStatus(gpsMode() ? 'Location is blocked. Your delivery fee comes from where you are, so please allow Location (lock icon beside the web address → Location → Allow), then tap “Use my location”.' : 'Location is blocked. Tap the map where you are and drag the pin onto your gate — or allow Location (lock icon beside the web address → Location → Allow).', true); pinFare(); if (cb) cb(null); }
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 });
    gpsTimer = setTimeout(finish, 25000);
  }
  $('pin-gps').addEventListener('click', function () { pinMoved = false; custLoc = null; askLoc(); });
  // GPS mode: after the first fix, keep reading the phone's location while checkout is open, so the fee follows the customer
  var follWatch = null;
  function stopFollow() { if (follWatch != null) { try { navigator.geolocation.clearWatch(follWatch); } catch (e) {} follWatch = null; } }
  function follow() {
    if (follWatch != null || !navigator.geolocation) return;
    follWatch = navigator.geolocation.watchPosition(function (p) {
      if (co.hidden || otype !== 'delivery' || !gpsMode()) return stopFollow();
      var a = p.coords.accuracy || 9999; if (a > 100 && custLoc && custLoc.acc <= 100) return; // keep a good reading over a rough one
      custLoc = { lat: p.coords.latitude, lng: p.coords.longitude, acc: a, t: Date.now() };
      if (!pinMoved) setPin(custLoc.lat, custLoc.lng, a, false);
      else if (TBBZoneGeo.meters(pin, custLoc) > pinMax()) { pinMoved = false; setPin(custLoc.lat, custLoc.lng, a, false); pinStatus('📍 You moved, so your pin moved with you.'); }
      else { autoZone(); pinFare(); }
    }, function () {}, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  } // tapping it = also share live GPS with the rider
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    return new Promise(function (res, rej) {
      var c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'assets/leaflet/leaflet.css?v=1.9.4'; document.head.appendChild(c);
      var j = document.createElement('script'); j.src = 'assets/leaflet/leaflet.js?v=1.9.4'; j.onload = function () { res(); }; j.onerror = rej; document.head.appendChild(j);
    });
  }
  function openPinMap() {
    if (S.store_lat == null) return;
    loadLeaflet().then(function () {
      if (!pinMap) {
        pinMap = L.map('pin-map', { zoomControl: true, attributionControl: true, tap: true });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(pinMap);
        L.marker([S.store_lat, S.store_lng], { interactive: false, icon: L.divIcon({ className: 'tbbm', html: '<div class="tbb-store-mk" title="The Brew Box"></div>', iconSize: [34, 34], iconAnchor: [17, 17] }) }).addTo(pinMap);
        pinMap.on('click', function (e) { stopGps(); setPin(e.latlng.lat, e.latlng.lng, null, true); pinStatus('📍 Pin set by you. Zoom in to check it sits on your gate or door.'); });
        pinMap.setView(pin ? [pin.lat, pin.lng] : [S.store_lat, S.store_lng], pin ? 18 : 15);
        if (window.TBBRidersNear) TBBRidersNear.attach(pinMap); // on-duty riders, anonymous
        if (pin) setPin(pin.lat, pin.lng, pin.acc, pinMoved);
      }
      setTimeout(function () { pinMap.invalidateSize(); }, 60);
      if (!pin) findMe();
    }).catch(function () { mapDown = true; if (!pin) findMe(); pinStatus('The map didn’t load. We’ll use your phone’s GPS. Please add your house or a landmark too.', true); });
  }
  function summary() {
    var t = drawCart();
    var sum = cart.map(function (c) { var L = lineInfo(c); return '<div style="display: flex; justify-content: space-between; gap: 10px"><span>' + c.qty + ' × ' + esc(L.p.name) + ' <span style="color: #6B5A45">' + esc(L.meta) + '</span></span><span style="font-weight: 700">' + peso(L.total) + '</span></div>'; }).join('');
    var f = fee(), cls = contLines(), cf = cfee();
    if (cls.length) sum += '<div style="border-top: 1px dashed #CDBF9F; margin-top: 4px; padding-top: 8px; display: flex; flex-direction: column; gap: 6px"><strong style="font-size: 12px; letter-spacing: .1em; color: #3F6421">📦 CONTAINERS FOR ' + (otype === 'delivery' ? 'DELIVERY' : 'PICK UP') + '</strong>' + cls.map(function (e) { return '<div style="display: flex; align-items: center; gap: 10px">' + ctImg(e.c, 36) + '<span style="flex: 1; min-width: 0">' + e.qty + ' × ' + esc(e.c.name) + ' <span style="color: #6B5A45">' + peso(e.c.price) + ' each · for ' + esc(e.for.join(', ')) + '</span></span><span style="font-weight: 700">' + peso(e.total) + '</span></div>'; }).join('') + '</div>';
    f += cf;
    $('co-summary').innerHTML = sum + (otype === 'delivery' && BATCH ? '<div style="display: flex; justify-content: space-between; gap: 10px"><span style="display: inline-flex; align-items: center; gap: 7px"><i class="moto-ico" aria-hidden="true"></i>Delivery · rides with ' + esc(BATCH.root) + '</span><span style="font-weight: 700">Free</span></div>' : otype === 'delivery' ? '<div style="display: flex; justify-content: space-between; gap: 10px"><span style="display: inline-flex; align-items: center; gap: 7px"><i class="moto-ico" aria-hidden="true"></i>Delivery fee' + (ZONES.length ? (zoneSel() ? ' · ' + esc(zoneSel().name) : '') : pinKm() != null ? ' · ' + pinKm() + ' km' : '') + '</span><span style="font-weight: 700">' + ((ZONES.length ? zoneSel() : pin) ? (f ? peso(f) : 'Free') : ZONES.length ? 'Tap your barangay' : 'Pin your spot') + '</span></div>' : '') +
      '<div style="display: flex; justify-content: space-between; border-top: 1px solid #CDBF9F; padding-top: 8px; margin-top: 4px; font-size: 17px; font-weight: 700"><span>Total</span><span>' + peso(t.total + f) + '</span></div>';
    $('qr-total').textContent = peso(t.total + f);
    return t.total + f;
  }
  function firstErr() { var e = Array.prototype.filter.call(co.querySelectorAll('[id^="e-"]'), function (x) { return !x.hidden && x.textContent; })[0]; if (e) { var box = e.closest('.field, fieldset, section, div') || e; box.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
  function err(k, m) { var e = $('e-' + k); if (e) { e.textContent = m || ''; e.hidden = !m; } }
  function openCheckout() {
    var t = drawCart(); if (!cart.length) return;
    batchUi();
    var deliv = !!S.delivery && S.store_lat != null;
    $('ot-deliv').hidden = !deliv; $('ot-group').style.gridTemplateColumns = 'repeat(' + ((S.dine_in ? 1 : 0) + (S.take_out ? 1 : 0) + (deliv ? 1 : 0) || 1) + ', minmax(0, 1fr))';
    if (!deliv && otype === 'delivery') otype = null;
    var dn = [];
    if (!ZONES.length) dn.push(Number(S.delivery_per_km) ? 'Delivery fee: ' + peso(S.delivery_fee || 0) + ' for the first ' + (Number(S.delivery_base_km) || 0) + ' km, then ' + peso(S.delivery_per_km) + ' per km.' : S.delivery_fee ? 'Delivery fee: ' + peso(S.delivery_fee) + '.' : 'Free delivery.');
    if (S.delivery_max_km && !ZONES.length) dn.push('We deliver within ' + S.delivery_max_km + ' km of the store.');
    if (S.delivery_min_order) dn.push('Minimum order ' + peso(S.delivery_min_order) + '.');
    if (S.delivery_note) dn.push(S.delivery_note);
    $('deliv-note').textContent = dn.join(' ');
    var pm = !!S.accept_paymongo || TEST; // PayMongo, when on, stands in for the separate HitPay, Maya and GCash buttons
    $('pay-paymongo-row').hidden = !pm;
    var hp = (!!S.accept_hitpay && !S.accept_paymongo) || TEST;
    $('pay-hitpay-row').hidden = !hp;
    walletRow();
    var online = (S.accept_online && !S.accept_hitpay && !S.accept_paymongo) || TEST;
    $('pay-online-row').hidden = !online; $('pay-online-note').hidden = !online;
    if (TEST) $('pay-online-note').innerHTML = '<span style="display:block;background:#F4E2C4;color:#5B3A24;border-radius:12px;padding:10px 12px;font-weight:500;line-height:1.5"><strong>Test mode: real cards are declined here.</strong> On the Maya page use test card <strong>4123 4501 3100 0508</strong>, expiry <strong>12/30</strong>, CVV <strong>111</strong>, or Maya wallet <strong>09900100900</strong>, password <strong>Password@1</strong>, OTP <strong>123456</strong>.</span>';
    $('pay-cash-row').hidden = !S.accept_cash;
    $('pay-qr-row').hidden = S.accept_qr === false; showQr();
    var gRow = $('pay-gcash-row');
    if (!gRow) {
      gRow = document.createElement('label'); gRow.id = 'pay-gcash-row'; gRow.className = $('pay-online-row').className; gRow.style.cssText = $('pay-online-row').style.cssText;
      gRow.innerHTML = '<input type="radio" name="pay" value="gcash"><span style="flex: 1; display: flex; flex-direction: column"><span style="font-weight: 700">Pay with GCash</span><span style="font-size: 13px; color: #6B5A45">You’ll approve the payment in your GCash app</span></span><span class="paybadge" style="background:#E3EEFF;color:#0A4DB8">GCASH</span>';
      $('pay-online-row').parentNode.insertBefore(gRow, $('pay-online-row').nextSibling);
    }
    gRow.hidden = !((S.accept_gcash && !S.accept_hitpay && !S.accept_paymongo) || TEST);
    $('ot-dine').hidden = !S.dine_in; $('ot-take').hidden = !S.take_out;
    var meT = ''; try { meT = JSON.parse(localStorage.getItem('tbb_me') || '{}').type || ''; } catch (e) {}
    if (!otype) setType(deliv && meT === 'delivery' ? 'delivery' : S.dine_in ? 'dine_in' : S.take_out ? 'take_out' : 'delivery'); else setType(otype);
    summary();
    var radios = document.querySelectorAll('input[name="pay"]');
    var cur = document.querySelector('input[name="pay"]:checked'); if (cur && cur.closest('label').hidden) { cur.checked = false; cur = null; }
    if (!cur) { var first = Array.prototype.filter.call(radios, function (r) { return !r.closest('label').hidden; })[0]; if (first) first.checked = true; }
    applyPref(!cur); loadPref();
    showQr();
    $('co-error').hidden = true;
    try { var me = JSON.parse(localStorage.getItem('tbb_me') || '{}'); if (me.name && !$('co-name').value) $('co-name').value = me.name; if (me.phone && !$('co-phone').value) $('co-phone').value = me.phone; if (me.landmark && !$('co-landmark').value) $('co-landmark').value = me.landmark; } catch (e) {}
    dxSum(); loadAcct();
    co.hidden = false; document.body.classList.add('modal-open');
    if (otype !== 'delivery' && !$('co-name').value) $('co-name').focus();
  }
  var busy = false;
  var PAY_TERMS = '2026-12-14.2', PAY_NAMES = { wallet: 'your TBB Wallet', hitpay: 'secure online payment (HitPay)', paymongo: 'secure online payment (PayMongo)', online: 'Maya (card, wallet or QR Ph)', gcash: 'GCash', qr: 'our InstaPay QR', cash: 'pay at the counter' };
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  var payPref = { pay: ls('tbb_pay'), terms: ls('tbb_terms'), terms_at: ls('tbb_terms_at') }, prefAsked = false;
  function loadPref() { // the member's remembered payment type follows them to any phone
    if (prefAsked || !window.TBBClub || !window.TBBClub.token()) return; prefAsked = true;
    T.post('member', { action: 'pay_pref', token: window.TBBClub.token() }).then(function (r) {
      if (!r || r.error) return;
      if (r.preferred_payment && !ls('tbb_pay')) payPref.pay = r.preferred_payment;
      if (r.pay_terms_version === PAY_TERMS) { payPref.terms = PAY_TERMS; payPref.terms_at = r.pay_terms_at; }
      if (!co.hidden) { applyPref(true); showQr(); }
    }).catch(function () {});
  }
  function applyPref(select) {
    var usual = $('pay-usual'), r = payPref.pay && document.querySelector('input[name="pay"][value="' + payPref.pay + '"]');
    if (select && r && !r.closest('label').hidden) r.checked = true;
    var ok = r && !r.closest('label').hidden;
    usual.hidden = !ok;
    if (ok) usual.textContent = '★ Your usual: ' + PAY_NAMES[payPref.pay] + (payPref.pay === 'online' || payPref.pay === 'gcash' || payPref.pay === 'hitpay' || payPref.pay === 'paymongo' ? '. Place order takes you straight to its secure page.' : '.');
    if (payPref.terms === PAY_TERMS && !$('co-terms').dataset.touched) {
      $('co-terms').checked = true; $('dc-terms').checked = true;
      $('terms-when').textContent = payPref.terms_at ? 'You accepted this on ' + new Date(payPref.terms_at).toLocaleDateString('en-PH', { dateStyle: 'medium' }) + '.' : '';
    }
  }
  /* ---------- cash: which bill the customer pays with, so the team (or rider) brings the right change ---------- */
  var cashFor = null, cashPick = 'exact';
  function drawCash() {
    var el = document.querySelector('input[name="pay"]:checked'), on = !!el && el.value === 'cash' && otype !== 'dine_in';
    $('cash-wrap').hidden = !on; if (!on) { cashFor = null; return; }
    var tot = drawCart().total + fee() + cfee(), bills = [100, 200, 500, 1000].filter(function (n) { return n > tot; }).slice(0, 3);
    if (bills.length < 3) bills.push(Math.ceil((tot + 1) / 1000) * 1000);
    var opts = [['exact', 'Exact ' + peso(tot)]].concat(bills.filter(function (n, i, a) { return a.indexOf(n) === i; }).map(function (n) { return [String(n), peso(n)]; })).concat([['other', 'Other']]);
    if (!opts.some(function (o) { return o[0] === cashPick; })) cashPick = 'exact';
    $('cash-chips').innerHTML = opts.map(function (o) { var on2 = o[0] === cashPick; return '<button type="button" role="radio" aria-checked="' + on2 + '" data-cash="' + o[0] + '" style="min-height: 44px; padding: 0 14px; border-radius: 999px; border: 1px solid ' + (on2 ? '#182D09' : '#CDBF9F') + '; background: ' + (on2 ? '#182D09' : '#FFFDF8') + '; color: ' + (on2 ? '#F5EEDF' : '#2E2418') + '; font: 700 14px Manrope, system-ui, sans-serif; cursor: pointer">' + o[1] + '</button>'; }).join('');
    $('cash-other').hidden = cashPick !== 'other';
    var amt = cashPick === 'exact' ? tot : cashPick === 'other' ? parseInt($('cash-other').value, 10) || 0 : +cashPick;
    cashFor = amt || null;
    $('cash-change').style.color = amt && amt < tot ? '#A12B1F' : '#3F6421';
    $('cash-change').textContent = !amt ? '' : amt < tot ? 'That’s less than your total of ' + peso(tot) + '.' : amt === tot ? 'Exact amount — no change needed.' : 'We’ll bring ' + peso(amt - tot) + ' change.';
  }
  $('co-note-add').addEventListener('click', function () { $('co-note-wrap').hidden = false; this.hidden = true; $('co-notes').focus(); });
  $('cash-chips').addEventListener('click', function (e) { var b = e.target.closest('[data-cash]'); if (!b) return; cashPick = b.dataset.cash; drawCash(); if (cashPick === 'other') $('cash-other').focus(); });
  $('cash-other').addEventListener('input', drawCash);
  /* TBB Wallet at checkout: signed-in members with a balance pay in one tap */
  var WAL = null;
  function walletRow() {
    var t = null; try { t = localStorage.getItem('tbb_member'); } catch (e) {}
    var row = $('pay-wallet-row'); if (!row) return;
    if (!t) { row.hidden = true; return; }
    T.post('member', { action: 'wallet_status', token: t }).then(function (w) {
      WAL = w && !w.error ? w : null;
      var bal = WAL ? Number(WAL.balance) || 0 : 0, tot = drawCart().total + fee() + cfee();
      row.hidden = !bal;
      var inp = row.querySelector('input'); inp.disabled = bal < tot;
      $('pay-wallet-sub').textContent = bal >= tot ? 'Balance ' + peso(bal) + ' · pay instantly' : 'Balance ' + peso(bal) + ' — not enough for ' + peso(tot) + ' (top up in Rewards)';
      if (inp.disabled && inp.checked) inp.checked = false;
      showQr();
    }).catch(function () { row.hidden = true; });
  }
  function showQr() {
    drawCash();
    var el = document.querySelector('input[name="pay"]:checked'), v = el && el.value;
    $('qr-box').hidden = v !== 'qr';
    var wt = drawCart().total + fee() + cfee(), needPin = v === 'wallet' && !!WAL && wt > Number(WAL.pin_over == null ? 500 : WAL.pin_over);
    $('wallet-pin-wrap').hidden = !needPin;
    if (needPin) { $('wallet-pin-why').textContent = 'Orders over ' + peso(WAL.pin_over) + ' need your 4-digit PIN.'; $('wallet-pin-set').hidden = !!WAL.pin_set; $('wallet-pin').hidden = !WAL.pin_set; }
    $('pay-terms-row').hidden = !(v === 'online' || v === 'gcash' || v === 'qr' || v === 'hitpay' || v === 'paymongo' || (otype === 'delivery' && !BATCH));
    if (S.accept_online || TEST) $('pay-online-note').hidden = v !== 'online';
    var tot = drawCart().total + fee() + cfee(), btn = $('co-submit');
    if (!busy) btn.textContent = v === 'wallet' ? 'PAY ' + peso(tot) + ' FROM WALLET' : v === 'hitpay' || v === 'paymongo' ? 'PAY ' + peso(tot) + ' SECURELY' : v === 'online' ? 'PAY ' + peso(tot) + ' WITH MAYA' : v === 'gcash' ? 'PAY ' + peso(tot) + ' WITH GCASH' : 'PLACE ORDER';
  }
  document.addEventListener('change', function (e) { if (e.target && e.target.name === 'pay') showQr(); });
  function closeCheckout() { co.hidden = true; document.body.classList.remove('modal-open'); }
  $('go-checkout').addEventListener('click', openCheckout);
  $('co-close').addEventListener('click', closeCheckout);
  co.addEventListener('click', function (e) { if (e.target === co) closeCheckout(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { if (!co.hidden) closeCheckout(); else if (!dlg.hidden) closeDetail(); } });

  // QR receipt: shrink, read the reference on the phone, fill it in; the picture goes to the store with the order.
  var qrShot = null;
  $('qr-shot-btn').addEventListener('click', function () { $('qr-shot').click(); });
  $('qr-shot').addEventListener('change', function () {
    var f = this.files && this.files[0]; if (!f) return;
    var img = new Image(), url = URL.createObjectURL(f), txt = $('qr-shot-txt');
    $('qr-shot-info').hidden = false; txt.textContent = 'Reading your receipt…';
    img.onload = function () {
      var k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); qrShot = c.toDataURL('image/jpeg', 0.85); $('qr-shot-img').src = qrShot;
      (window.TBBReceipt ? window.TBBReceipt.read(qrShot) : Promise.resolve('')).then(function (n) {
        if (n) { $('co-payref').value = n; err('pay_ref', ''); txt.innerHTML = '<strong>✓ Screenshot attached · reference ' + n + '</strong>'; }
        else { txt.innerHTML = '<strong>✓ Screenshot attached.</strong> That’s enough — our team checks it before preparing your order.'; err('pay_ref', ''); }
      });
    };
    img.onerror = function () { URL.revokeObjectURL(url); txt.textContent = 'We couldn’t open that picture. Try a screenshot.'; };
    img.src = url;
  });
  $('co-terms').addEventListener('change', function () {
    var on = $('co-terms').checked; $('co-terms').dataset.touched = '1'; $('dc-terms').checked = on; err('pay_terms', ''); err('delivery_consent', '');
    if (on && otype === 'delivery' && !locAsked) askLoc();
  });
  $('co-form').addEventListener('submit', function (ev) {
    ev.preventDefault(); if (busy) return;
    var name = $('co-name').value.trim(), phone = $('co-phone').value.trim(), payEl = document.querySelector('input[name="pay"]:checked');
    var ok = true;
    if (!BATCH) { // a batch keeps the first order's name, mobile, table or drop
      err('name', name.length >= 2 ? '' : 'Please enter your name.'); if (name.length < 2) ok = false;
      var ph = phone.replace(/[\s-]/g, ''), pOk = /^(09\d{9}|\+639\d{9})$/.test(ph);
      err('phone', pOk ? '' : 'Enter a valid PH mobile number, e.g. 0917 123 4567.'); if (!pOk) ok = false;
    }
    err('order_type', otype ? '' : 'Choose dine-in, take-out or delivery.'); if (!otype) ok = false;
    var addr = '', lm = $('co-landmark').value.trim();
    if (otype === 'delivery' && !BATCH) {
      if (S.delivery_min_order && drawCart().total < S.delivery_min_order) { err('order_type', 'Delivery needs a minimum order of ' + peso(S.delivery_min_order) + '.'); ok = false; }
      if (ZONES.length) {
        if (gpsMode()) geoZone();
        var zs = zoneSel(); err('delivery_zone', zs || gpsMode() ? '' : 'Tap your barangay.'); if (!zs) ok = false;
        addr = (lm ? lm + ', ' : '') + (zs ? zs.name : '') + (zs && !/villanueva/i.test(zs.name) ? ', Jasaan' : '');
        var pe = pinProblem(); err('delivery_pin', pe); if (pe) ok = false; err('delivery_address', !pin && !lm ? 'Add your house or a landmark.' : ''); if (!pin && !lm) ok = false;
      } else {
        addr = lm || (pin ? '📍 Map pin ' + pin.lat.toFixed(5) + ', ' + pin.lng.toFixed(5) : '');
        if (pinProblem()) { err('delivery_pin', pinProblem()); ok = false; }
        else if (tooFar()) { err('delivery_pin', 'This spot is outside our delivery area.'); ok = false; } else err('delivery_pin', '');
        err('delivery_address', '');
      }
      if (!$('co-terms').checked) { err('pay_terms', 'Tick “I agree” so we can deliver to you.'); ok = false; }
      $('dc-terms').checked = $('co-terms').checked;
    } else err('delivery_address', '');
    err('payment', payEl ? '' : 'Choose how you’ll pay.'); if (!payEl) ok = false;
    if (acctNeeded() && !acctOk()) { gate(); $('acct-gate').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (payEl && payEl.value === 'cash' && otype !== 'dine_in' && cashFor && cashFor < drawCart().total + fee() + cfee()) { err('payment', 'The cash you’ll pay with is less than your total.'); ok = false; }
    var payRef = $('co-payref').value.replace(/\s+/g, '').trim();
    if (payEl && payEl.value === 'qr') { var rOk = !!qrShot; err('pay_ref', rOk ? '' : 'Upload the screenshot of your GCash / Maya / InstaPay receipt so our team can check your payment.'); if (!rOk) { ok = false; $('qr-shot-btn').scrollIntoView({ behavior: 'smooth', block: 'center' }); } } else err('pay_ref', ''); /* the receipt screenshot is required; the reference number is read from it */
    var wpin = $('wallet-pin').value.trim(), wNeed = payEl && payEl.value === 'wallet' && !$('wallet-pin-wrap').hidden;
    if (wNeed && !(WAL && WAL.pin_set)) { err('wallet_pin', 'Set your wallet PIN in Rewards first.'); ok = false; }
    else if (wNeed && !/^\d{4}$/.test(wpin)) { err('wallet_pin', 'Enter your 4-digit wallet PIN.'); ok = false; } else err('wallet_pin', '');
    var needTerms = payEl && (payEl.value === 'online' || payEl.value === 'gcash' || payEl.value === 'qr' || payEl.value === 'hitpay' || payEl.value === 'paymongo');
    if (needTerms && !$('co-terms').checked) { err('pay_terms', 'Tick “I agree” to pay this way.'); ok = false; } else if (otype !== 'delivery' || $('co-terms').checked) err('pay_terms', '');
    if (!ok) { firstErr(); return; }
    ls('tbb_pay', payEl.value); if (needTerms || (otype === 'delivery' && !BATCH)) { ls('tbb_terms', PAY_TERMS); ls('tbb_terms_at', new Date().toISOString()); }
    if (!BATCH) try { var prev = JSON.parse(localStorage.getItem('tbb_me') || '{}'); prev.name = name; prev.phone = phone; prev.type = otype; if (otype === 'delivery') { prev.landmark = lm; } localStorage.setItem('tbb_me', JSON.stringify(prev)); } catch (e) {}
    busy = true; var btn = $('co-submit'); btn.disabled = true; btn.textContent = payEl.value === 'online' ? 'OPENING MAYA…' : payEl.value === 'gcash' ? 'OPENING GCASH…' : 'PLACING ORDER…';
    $('co-error').hidden = true;
    T.post('place-order', {
      name: name, phone: phone, order_type: otype, table_no: $('co-table').value.trim(), notes: $('co-notes').value.trim(),
      batch_of: BATCH ? BATCH.from : undefined, batch_token: BATCH ? BATCH.token : undefined,
      delivery_address: otype === 'delivery' ? addr : undefined, delivery_landmark: otype === 'delivery' ? lm : undefined, zone: otype === 'delivery' && zoneSel() ? zoneSel().id : undefined, delivery_fee: otype === 'delivery' ? fee() : undefined, drop: otype === 'delivery' && pin ? pin : undefined,
      container_fee: cfee(), delivery_consent: otype === 'delivery' && $('dc-terms').checked ? DTERMS : undefined, share_location: otype === 'delivery' && $('dc-loc').checked, cust_loc: otype === 'delivery' && $('dc-loc').checked ? custLoc : undefined,
      gps: otype === 'delivery' && !BATCH && gpsMode() && custLoc ? { lat: custLoc.lat, lng: custLoc.lng, acc: Math.round(custLoc.acc), age: Date.now() - (custLoc.t || Date.now()) } : undefined,
      payment: payEl.value, pay_ref: payEl.value === 'qr' && payRef ? payRef : undefined, pay_proof: payEl.value === 'qr' && qrShot ? qrShot : undefined, pay_terms: needTerms ? PAY_TERMS : undefined, wallet_pin: wNeed ? wpin : undefined, test: TEST, member: window.TBBClub ? window.TBBClub.token() : null, items: cart.map(function (c) { return { id: c.id, size: c.size, flavor: c.flavor, bean: c.bean, coffee: c.coffee, qty: c.qty }; }), cash_tendered: payEl.value === 'cash' && cashFor ? cashFor : undefined
    }).then(function (r) {
      if (r.redirectUrl || r.next) {
        try { localStorage.setItem('tbb_last_order', JSON.stringify({ ref: r.ref, token: r.token })); } catch (e) {}
        try { // this order came after a tap on a Home banner ad (last 24 h)? The database checks the order's ref + token and the tap itself
          var at = JSON.parse(localStorage.getItem('tbb_ad_tap') || 'null'), sid = localStorage.getItem('tbb_ad_sid');
          if (at && at.id && sid && Date.now() - at.at < 864e5) fetch(T.SUPABASE_URL + '/rest/v1/rpc/ad_order', { method: 'POST', keepalive: true, headers: { apikey: T.SUPABASE_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ p_ad: at.id, p_ref: r.ref, p_token: r.token, p_session: sid }) }).catch(function () {});
        } catch (e) {}
        cart = []; save();
        if (otype === 'delivery' && $('dc-loc').checked) try { localStorage.setItem('tbb_loc_' + r.ref, 'on'); } catch (e) {} // order page keeps sharing without asking again
        try { var mine = JSON.parse(localStorage.getItem('tbb_orders') || '[]').filter(function (x) { return x.ref !== r.ref; }); mine.unshift({ ref: r.ref, token: r.token, at: new Date().toISOString() }); localStorage.setItem('tbb_orders', JSON.stringify(mine.slice(0, 10))); } catch (e) {}
        qrShot = null; // the screenshot went to the store with the order
        if (BATCH) try { sessionStorage.removeItem('tbb_batch'); } catch (e) {}
        location.href = r.redirectUrl || r.next;
        return;
      }
      if (r.need_account) { ACCT = null; gateFor = ''; loadAcct(); $('acct-gate').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      if (r.batch_closed) { BATCH = null; batchUi(); }
      if (r.need_wallet_pin) { $('wallet-pin').value = ''; err('wallet_pin', r.error); if (r.need_wallet_pin === 'set' && WAL) WAL.pin_set = false; showQr(); }
      if (r.fields) { Object.keys(r.fields).forEach(function (k) { err(k, r.fields[k]); }); if (r.fields.delivery_zone) { drawZones(); autoZone(); } firstErr(); }
      $('co-error').textContent = r.error || 'Something went wrong. Please try again.'; $('co-error').hidden = false;
      if (r._status === 409) refresh();
    }).catch(function () {
      $('co-error').textContent = 'We couldn’t reach our ordering system. Check your connection and try again.'; $('co-error').hidden = false;
    }).then(function () { busy = false; btn.disabled = false; showQr(); });
  });

  /* ---------- live data ---------- */
  function applySettings() {
    var n = $('notice'), msg = '';
    if (S.maintenance && window.TBBMaint) msg = '';   // the maintenance card above shows it in full
    else if (S.maintenance) msg = '🛠 ' + (S.maintenance_msg || 'We’re improving our app — online ordering is paused for a moment.') + (S.maintenance_until ? ' Back by ' + new Date(S.maintenance_until).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }) + '.' : '') + ' You can still browse the menu.';
    else if (!S.ordering_open) msg = 'Online ordering is paused right now — you can still browse the menu and order at our counter.';
    if (S.maintenance && !co.hidden) { co.hidden = true; document.body.classList.remove('modal-open'); }
    else if (S.announcement) msg = S.announcement;
    $('notice-text').textContent = msg; n.hidden = !msg;
    $('testbar').hidden = !TEST;
  }
  function refresh() {
    return Promise.all([
      T.rest('products?select=*&order=sort.asc').then(function (rows) { if (Array.isArray(rows) && rows.length) P = rows; }),
      T.rest('store_settings?select=*&id=eq.1').then(function (rows) { if (rows && rows[0]) S = rows[0]; }),
      T.rest('containers?select=id,name,price,image_path,note&active=eq.true&order=sort.asc').then(function (rows) { CT = Array.isArray(rows) ? rows : []; }).catch(function () { CT = []; }),
      T.rest('delivery_zones?select=id,name,fee,lat,lng,radius_km,samples,areas&active=eq.true&order=sort.asc,fee.asc').then(function (rows) { ZONES = Array.isArray(rows) ? rows : []; if (!co.hidden && otype === 'delivery') { drawZones(); autoZone(); summary(); } }).catch(function () { ZONES = []; }),
      AREAS.length ? null : T.rest('barangay_areas?select=psgc,name,town,geom,min_lat,min_lng,max_lat,max_lng').then(function (rows) { AREAS = Array.isArray(rows) ? rows : []; if (!co.hidden && otype === 'delivery') { drawZones(); autoZone(); pinFare(); summary(); } }).catch(function () { AREAS = []; })
    ]).catch(function (e) { console.warn('Live menu unavailable, showing saved menu', e); })
      .then(function () { applySettings(); render(); drawCart(); });
  }
  /* ---------- Pick up / Delivery / Dine in bar ---------- */
  function delivOk() { return !!S.delivery && S.store_lat != null; }
  function okType(t) { return t === 'delivery' ? delivOk() : t === 'dine_in' ? S.dine_in !== false : S.take_out !== false; }
  function myInfo() { try { return JSON.parse(localStorage.getItem('tbb_me') || '{}') || {}; } catch (e) { return {}; } }
  function obDraw() {
    var t = otype || 'take_out', seg = document.querySelectorAll('#otbar [data-ot]');
    Array.prototype.forEach.call(seg, function (b) { var k = b.getAttribute('data-ot'); b.setAttribute('aria-checked', String(k === t)); b.setAttribute('aria-disabled', String(!okType(k))); });
    var ico = $('ob-ico'), tx = $('ob-text'); if (!ico) return;
    if (BATCH) { ico.textContent = '➕'; tx.textContent = 'Batch ' + BATCH.no + ' for ' + BATCH.root + ' · ' + typeName(BATCH.type) + (BATCH.table ? ' · Table ' + BATCH.table : ''); fitBar(); return; }
    if (t === 'delivery') { var a = myInfo().addr; ico.textContent = '📍'; tx.textContent = a ? 'Deliver to ' + a : 'Set your address'; }
    else if (t === 'dine_in') { var tb = $('co-table').value.trim(); ico.textContent = '🍽'; tx.textContent = tb ? 'Dine in · Table ' + tb : 'Dine in · Add your table number'; }
    else { ico.textContent = '🏪'; tx.textContent = 'Pick up at Del Pilar St, Upper Jasaan · 8 AM–11 PM'; }
    fitBar();
  }
  function obToast(t) { var o = document.querySelector('.ob-toast'); if (o) o.remove(); var d = document.createElement('div'); d.className = 'ob-toast'; d.setAttribute('role', 'status'); d.textContent = t; d.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(150px + env(safe-area-inset-bottom));background:#182D09;color:#F5EEDF;padding:12px 18px;border-radius:14px;font:600 14px Manrope,system-ui,sans-serif;z-index:80;max-width:min(92vw,420px);text-align:center;box-shadow:0 12px 30px rgba(0,0,0,.3)'; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 3200); }
  function pickType(t, quiet) {
    if (BATCH) { if (!quiet && t !== BATCH.type) obToast('This batch goes with ' + BATCH.root + ' (' + typeName(BATCH.type) + '). To change it, place a new order.'); setType(BATCH.type); return; }
    if (!okType(t)) { if (!quiet) obToast(t === 'delivery' ? 'Delivery isn’t open yet — choose Pick up or Dine in for now.' : 'That’s paused right now. Please choose another option.'); obDraw(); return; }
    setType(t); try { localStorage.setItem('tbb_otype', t); } catch (e) {}
  }
  Array.prototype.forEach.call(document.querySelectorAll('#otbar [data-ot]'), function (b) { b.addEventListener('click', function () { pickType(b.getAttribute('data-ot')); }); });
  $('ob-where').addEventListener('click', function () {
    var t = otype || 'take_out';
    if (t === 'take_out') { window.open('https://maps.app.goo.gl/EEAu6rjYoNpwtCP36', '_blank', 'noopener'); return; }
    var cur = t === 'delivery' ? (myInfo().addr || '') : $('co-table').value;
    var v = window.prompt(t === 'delivery' ? 'Your delivery address (house no., street, barangay, town)' : 'Your table number', cur);
    if (v == null) return; v = v.trim().slice(0, t === 'delivery' ? 300 : 10);
    if (t === 'delivery') { var me = myInfo(); me.addr = v; try { localStorage.setItem('tbb_me', JSON.stringify(me)); } catch (e) {} $('co-addr').value = v; }
    else $('co-table').value = v;
    obDraw();
  });
  $('ob-search').addEventListener('click', function () { var r = $('ob-searchrow'); r.hidden = !r.hidden; fitBar(); if (!r.hidden) $('ob-q').focus(); else if (query) { query = ''; $('ob-q').value = ''; render(); } });
  var qt = null;
  $('ob-q').addEventListener('input', function () { clearTimeout(qt); var v = this.value.trim(); qt = setTimeout(function () { query = v; render(); window.scrollTo({ top: $('mwrap').offsetTop - offset(), behavior: 'smooth' }); }, 220); });
  // phones: the order slides up as a sheet
  $('mbar').addEventListener('click', function (e) { if (window.matchMedia('(max-width: 820px)').matches) { e.preventDefault(); document.body.classList.add('cart-open'); } });
  $('cart-x').addEventListener('click', function () { document.body.classList.remove('cart-open'); });
  document.addEventListener('click', function (e) { if (document.body.classList.contains('cart-open') && !e.target.closest('#cart') && !e.target.closest('#mbar') && !e.target.closest('#checkout')) document.body.classList.remove('cart-open'); });
  $('go-checkout').addEventListener('click', function () { document.body.classList.remove('cart-open'); });
  /* ---------- "Order another batch" (from the order page): same table / pickup / rider as the first order ---------- */
  var BATCH = null;
  function typeName(t) { return t === 'dine_in' ? 'Dine-in' : t === 'delivery' ? 'Delivery' : 'Take-out'; }
  function batchUi() {
    var on = !!BATCH, bar = $('batchbar'), cb = $('co-batch');
    $('ot-wrap').hidden = on; document.querySelector('.co-who').hidden = on;
    if (on) { $('deliv-wrap').hidden = true; $('table-wrap').hidden = true; }
    cb.hidden = !on; bar.hidden = !on;
    if (!on) { obDraw(); return; }
    var how = BATCH.type === 'dine_in' ? 'We’ll bring it to ' + (BATCH.table ? 'table ' + esc(BATCH.table) : 'your table') + '.' : BATCH.type === 'delivery' ? 'Same rider, same address — no extra delivery fee.' : 'We’ll hand it over with your first order.';
    cb.innerHTML = '<strong>➕ Batch ' + BATCH.no + ' for order ' + esc(BATCH.root) + '</strong><br>' + typeName(BATCH.type) + ' for ' + esc(BATCH.name) + '. ' + how + ' It’s a separate bill, so you pay for just these items.';
    bar.innerHTML = '<span><strong>➕ Adding batch ' + BATCH.no + ' to ' + esc(BATCH.root) + '</strong> · ' + typeName(BATCH.type) + (BATCH.table ? ' · Table ' + esc(BATCH.table) : '') + '</span><button type="button" id="batch-x" style="background: none; border: 0; color: #182D09; font: 700 13px Manrope, system-ui, sans-serif; text-decoration: underline; cursor: pointer; min-height: 40px">Start a new order instead</button>';
    $('batch-x').onclick = function () { BATCH = null; try { sessionStorage.removeItem('tbb_batch'); } catch (e) {} history.replaceState(null, '', location.pathname); batchUi(); startType(); };
    setType(BATCH.type); obDraw();
  }
  function loadBatch() {
    var ref = params.get('batch'), tok = params.get('bt');
    if (!ref || !tok) { try { var sv = JSON.parse(sessionStorage.getItem('tbb_batch') || 'null'); if (sv) { ref = sv.ref; tok = sv.token; } } catch (e) {} }
    if (!ref || !/^[0-9a-f-]{36}$/i.test(tok || '')) return Promise.resolve();
    return T.post('order-status', { ref: ref, token: tok }).then(function (r) {
      var b = r && r.batch;
      if (!b || !b.can_add) { BATCH = null; try { sessionStorage.removeItem('tbb_batch'); } catch (e) {} if (r && !r.error) obToast((b && b.why_not ? b.why_not + ' ' : '') + 'This will be a new order.'); return; }
      BATCH = { from: r.ref, token: tok, root: b.of || r.ref, no: (b.list || []).length + 2, type: r.order_type, table: r.table_no, name: r.name };
      try { sessionStorage.setItem('tbb_batch', JSON.stringify({ ref: r.ref, token: tok })); } catch (e) {}
      batchUi();
    }).catch(function () {});
  }
  function startType() {
    if (BATCH) { batchUi(); return; }
    var want = params.get('type'); if (!want) try { want = localStorage.getItem('tbb_otype'); } catch (e) {}
    if (['take_out', 'delivery', 'dine_in'].indexOf(want) < 0) want = 'take_out';
    if (!okType(want)) want = S.take_out !== false ? 'take_out' : 'dine_in';
    if (!otype || params.get('type')) pickType(want, true); else obDraw();
  }
  function openFromHash() { var m = /#p=([\w-]+)/.exec(location.hash); if (!m) return; var p = byId(decodeURIComponent(m[1])); if (p) { history.replaceState(null, '', location.pathname + location.search); openDetail(p, null); } }

  /* ---------- Catering banner (Moments with TBB) above the order bar ---------- */
  T.rest('catering_settings?select=accepting,headline,tagline,hero_path&id=eq.1').then(function (r) {
    var c = r && r[0]; if (!c || !c.accepting) return;
    var bg = c.hero_path ? T.SUPABASE_URL + '/storage/v1/object/public/site-media/' + c.hero_path : 'assets/img/photo/catering-espresso.jpg';
    var a = $('catad'); a.hidden = false;
    a.querySelector('.ca-bg').style.backgroundImage = 'url("' + bg.replace(/"/g, '') + '")';
    a.querySelector('b').textContent = c.headline || 'Catering for your events';
    a.querySelector('small').textContent = c.tagline || 'Coffee bar for weddings, birthdays and offices';
  }).catch(function () {});

  applySettings(); render(); drawCart(); obDraw();
  // a scheduled maintenance just started or ended (by the clock): close checkout at once, then re-read the store switch
  document.addEventListener('tbb:maintenance', function (e) {
    if (e.detail && e.detail.paused && !S.maintenance) { S.maintenance = true; S.ordering_open = false; applySettings(); render(); drawCart(); }
    setTimeout(function () { T.rest('store_settings?select=*&id=eq.1').then(function (r) { if (r && r[0]) { S = r[0]; applySettings(); render(); drawCart(); } }).catch(function () {}); }, e.detail && e.detail.paused ? 70000 : 5000);
  });
  setInterval(function () { if (!document.hidden) T.rest('store_settings?select=*&id=eq.1').then(function (r) { if (r && r[0] && (r[0].maintenance !== S.maintenance || r[0].ordering_open !== S.ordering_open)) { S = r[0]; applySettings(); render(); drawCart(); } }).catch(function () {}); }, 60000);
  refresh().then(loadBatch).then(function () { startType(); openFromHash(); });
  if (location.hash === '#cart') setTimeout(function () { var c = $('cart'); if (c) c.scrollIntoView(); }, 300);
})();
