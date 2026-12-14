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
  function mediaFor(p, z) {
    var m = p.media || {};
    if (z && z.slug) return T.media(z.slug);
    if (z && m.hot && /^Hot/.test(z.label)) return T.media(m.hot);
    return m.slug ? T.media(m.slug) : { poster: 'assets/img/weave.jpg', video: '', img: 'assets/img/weave.jpg' };
  }

  /* ---------- categories & grid ---------- */
  var cats = $('cats');
  CATS.forEach(function (c) {
    var b = document.createElement('button');
    b.className = 'catbtn'; b.type = 'button'; b.textContent = c; b.setAttribute('aria-pressed', String(c === cat));
    b.addEventListener('click', function () { if (cat === c) return; cat = c; Array.prototype.forEach.call(cats.children, function (x) { x.setAttribute('aria-pressed', String(x.textContent === c)); }); grid.classList.add('swap'); setTimeout(function () { render(); requestAnimationFrame(function () { grid.classList.remove('swap'); }); }, 200); });
    cats.appendChild(b);
  });
  function inCat(p) { return cat === 'All' ? true : cat === 'Signature Products' ? (p.tag || '').indexOf('SIGNATURE') > -1 : p.category === cat; }
  var grid = $('grid');
  function render() {
    var list = sorted().filter(inCat);
    $('cat-title').textContent = cat;
    $('cat-count').textContent = list.length + (list.length === 1 ? ' item' : ' items');
    grid.innerHTML = '';
    list.forEach(function (p) {
      var m = mediaFor(p);
      var from = priced(p) ? (p.sizes.length > 1 ? 'From ' : '') + peso(Math.min.apply(null, p.sizes.map(function (z) { return z.price; }))) : 'Price coming soon';
      var b = document.createElement('button');
      b.className = 'pcard' + (p.available ? '' : ' unavail'); b.type = 'button'; b.setAttribute('aria-label', p.name + ', view and add');
      b.innerHTML = '<div class="vmedia" style="aspect-ratio: 4 / 5">' +
        (m.video ? '<video data-scrub muted playsinline preload="none" poster="' + m.poster + '" src="' + m.video + '" aria-label="' + esc(p.name) + '"></video>' : '<img src="' + m.poster + '" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">') +
        (p.tag ? '<div style="position: absolute; top: 12px; left: 12px; background: #182D09; color: #F5EEDF; font-size: 10px; font-weight: 700; letter-spacing: .1em; padding: 5px 11px; border-radius: 999px">' + esc(p.tag) + '</div>' : '') +
        (p.available ? '' : '<div class="soldout">SOLD OUT</div>') + '</div>' +
        '<div style="padding: 18px 20px 20px; display: flex; flex-direction: column; gap: 6px; flex: 1"><span style="font-family: \'Fraunces\', Georgia, serif; font-size: 21px; line-height: 1.2">' + esc(p.name) + '</span>' +
        '<span style="font-size: 14px; color: #6B5A45; font-style: italic">' + esc(p.description) + '</span>' +
        '<div style="display: flex; justify-content: space-between; align-items: center; padding-top: 8px; margin-top: auto"><span style="font-weight: 700">' + from + '</span><span aria-hidden="true" style="width: 36px; height: 36px; border-radius: 50%; background: #182D09; color: #F5EEDF; display: grid; place-items: center; font-size: 20px; line-height: 1">+</span></div></div>';
      b.addEventListener('pointerenter', function () { var im = new Image(); im.src = mediaFor(p, p.sizes && p.sizes[0]).img; }, { once: true });
      b.addEventListener('click', function () { openDetail(p, b); });
      grid.appendChild(b);
    });
    window.dispatchEvent(new Event('scroll'));
  }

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
      '.vmedia video{transform:translateZ(0);backface-visibility:hidden}.pcard{will-change:transform}' +
      '@media (prefers-reduced-motion: reduce){.dprod img.in,.dglow,.dfloor,.dsheen{animation:none !important}}';
    document.head.appendChild(css);
    var dm = document.querySelector('.dmedia');
    if (dm) dm.innerHTML = '<div class="dstage" aria-hidden="true"><div class="dglow"></div><div class="dfloor"></div><div class="dprod"></div><div class="dsheen"></div></div>';
  })();
  function setVideo(m, alt) {
    var box = document.querySelector('.dprod'); if (!box) return;
    var src = m.img || m.poster, old = box.querySelector('img.in');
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
      row.innerHTML = '<img src="' + mediaFor(L.p, L.p.sizes[c.size]).poster + '" alt="" style="width: 52px; height: 64px; border-radius: 12px; object-fit: cover; flex: none; background: #0E3F29">' +
        '<div style="flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px"><div style="display: flex; justify-content: space-between; gap: 8px"><span style="font-weight: 700">' + esc(L.p.name) + '</span><span style="font-weight: 700">' + peso(L.total) + '</span></div>' +
        '<span style="font-size: 13px; color: ' + (L.ok ? '#6B5A45' : '#8A2A14') + '">' + esc(L.ok ? L.meta : 'Sold out — please remove') + '</span>' +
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
    $('cart-total').textContent = peso(total); $('mbar-total').textContent = peso(total);
    Array.prototype.forEach.call(document.querySelectorAll('.cart-count'), function (e) { e.textContent = count; });
    $('go-checkout').disabled = !cart.length || bad || !S.ordering_open;
    $('mbar').hidden = !cart.length;
    return { total: total, count: count };
  }

  /* ---------- checkout ---------- */
  var co = $('checkout'), otype = null;
  function setType(t) {
    otype = t; $('ot-dine').setAttribute('aria-checked', String(t === 'dine_in')); $('ot-take').setAttribute('aria-checked', String(t === 'take_out')); $('ot-deliv').setAttribute('aria-checked', String(t === 'delivery'));
    $('table-wrap').hidden = t !== 'dine_in'; $('deliv-wrap').hidden = t !== 'delivery';
    if (t === 'delivery') openPinMap(); else stopGps();
    var cs = document.querySelectorAll('#pay-cash-row span span');
    cs.forEach(function (el, i) { if (!el.dataset.orig) el.dataset.orig = el.textContent; el.textContent = t === 'delivery' ? (i ? 'Pay the rider in cash when your order arrives' : 'Cash on delivery') : el.dataset.orig; });
    if (!co.hidden) { summary(); showQr(); dxSum(); gate(); }
  }
  $('ot-dine').addEventListener('click', function () { setType('dine_in'); });
  $('ot-take').addEventListener('click', function () { setType('take_out'); });
  $('ot-deliv').addEventListener('click', function () { setType('delivery'); });
  /* ---------- delivery consent: Accept all = privacy rules + live location for the rider (Google Maps navigation) ---------- */
  var DTERMS = 'dlv-2026-12-14', custLoc = null, locAsked = false;
  function dcStatus(t, bad) { var el = $('dc-status'); el.hidden = !t; el.textContent = t || ''; el.style.color = bad ? '#A12B1F' : '#3F6421'; }
  function askLoc() {
    if (!navigator.geolocation) { $('dc-loc').checked = false; syncAll(); dcStatus('This browser can’t share location. Your rider will use your typed address.', true); return; }
    locAsked = true; dcStatus('📍 Getting your location…');
    navigator.geolocation.getCurrentPosition(function (p) {
      custLoc = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy };
      if (!pin) setPin(custLoc.lat, custLoc.lng, custLoc.acc, false);
      dcStatus('📍 Location on' + (p.coords.accuracy ? ' (within about ' + Math.round(p.coords.accuracy) + ' m)' : '') + '. Your rider will find you.');
    }, function (e) {
      custLoc = null;
      if (e.code === 1) { $('dc-loc').checked = false; syncAll(); dcStatus('Location is blocked for this site. To turn it on: tap the lock icon beside the web address → Location → Allow. Your rider will use your typed address meanwhile.', true); }
      else dcStatus('We couldn’t get a GPS fix yet. We’ll keep trying on your order page.', true);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  }
  function syncAll() { $('dc-all').checked = $('dc-terms').checked && $('dc-loc').checked; }
  $('dc-all').addEventListener('change', function () {
    var on = $('dc-all').checked; $('dc-terms').checked = on; $('dc-loc').checked = on; err('delivery_consent', '');
    if (on) askLoc(); else { custLoc = null; dcStatus(''); }
  });
  $('dc-terms').addEventListener('change', function () { syncAll(); if ($('dc-terms').checked) err('delivery_consent', ''); });
  $('dc-loc').addEventListener('change', function () { syncAll(); if ($('dc-loc').checked) askLoc(); else { custLoc = null; dcStatus(''); } });
  /* ---------- one-tap delivery: saved details + location + consent + cash on delivery, in one button ---------- */
  function getLoc(ms) {
    return new Promise(function (res) {
      if (custLoc) return res(custLoc);
      if (!navigator.geolocation) return res(null);
      var done = false, t = setTimeout(function () { if (!done) { done = true; res(null); } }, ms);
      navigator.geolocation.getCurrentPosition(function (p) { if (done) return; done = true; clearTimeout(t); custLoc = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }; dcStatus('📍 Location on' + (p.coords.accuracy ? ' (within about ' + Math.round(p.coords.accuracy) + ' m)' : '') + '. Your rider will find you.'); res(custLoc); },
        function (e) { if (done) return; done = true; clearTimeout(t); if (e.code === 1) { $('dc-loc').checked = false; syncAll(); dcStatus('Location is blocked for this site, so your rider will use your address. To allow it: tap the lock icon beside the web address → Location → Allow.', true); } res(null); },
        { enableHighAccuracy: true, timeout: ms, maximumAge: 60000 });
    });
  }
  function dxPay() { // the payment one tap uses: your usual if it needs no extra step, else cash on delivery
    var cur = document.querySelector('input[name="pay"]:checked'), v = cur && !cur.closest('label').hidden ? cur.value : '';
    if ((v === 'online' || v === 'gcash' || v === 'hitpay') && $('co-terms').checked) return v;
    return S.accept_cash ? 'cash' : (v && v !== 'qr' && $('co-terms').checked ? v : '');
  }
  var DXN = { cash: 'Cash on delivery', online: 'Maya (card, wallet or QR Ph)', gcash: 'GCash' };
  function dxSum() {
    if (otype !== 'delivery') return;
    var n = $('co-name').value.trim(), ph = $('co-phone').value.trim(), ad = $('co-addr').value.trim(), pv = dxPay();
    $('dx-sum').innerHTML = '👤 ' + (n && ph ? esc(n) + ' · ' + esc(ph) : '<b style="color:#FFD8A8">Add your name &amp; mobile below once</b>') +
      '<br>📍 ' + (ad ? esc(ad) : 'Your current location (we’ll find you)') +
      '<br>💵 ' + (pv ? DXN[pv] : '<b style="color:#FFD8A8">Choose how you’ll pay below</b>') + ' · <b>' + peso(drawCart().total + fee()) + '</b>';
  }
  function dxMsg(t) { $('dx-msg').hidden = !t; $('dx-msg').textContent = t || ''; }
  ['co-name', 'co-phone', 'co-addr'].forEach(function (id) { $(id).addEventListener('input', dxSum); });
  document.addEventListener('change', function (e) { if (e.target && e.target.name === 'pay') dxSum(); });
  $('dx-edit').addEventListener('click', function () { $('co-addr').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('co-addr').focus(); });
  $('dx-go').addEventListener('click', function () {
    if (busy) return;
    var go = $('dx-go'); dxMsg('');
    var pv = dxPay();
    if (!pv) { dxMsg('Choose how you’ll pay below, then tap again.'); $('pay-cash-row').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var r = document.querySelector('input[name="pay"][value="' + pv + '"]'); if (r) { r.checked = true; showQr(); }
    $('dc-terms').checked = true; $('dc-loc').checked = true; syncAll(); err('delivery_consent', '');
    go.disabled = true; go.textContent = '📍 FINDING YOU…';
    getLoc(10000).then(function (loc) {
      go.disabled = false; go.textContent = 'ACCEPT & DELIVER TO ME';
      if (!pin && loc) setPin(loc.lat, loc.lng, loc.acc, false);
      if (!pin) { dxMsg('Tap the map where you are and drag the pin onto your gate, then tap again.'); $('pin-box').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      if (tooFar()) { dxMsg('That spot is outside our delivery area (' + S.delivery_max_km + ' km).'); $('pin-box').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      if (!pinMoved && !pinWarned && (!pin.acc || pin.acc > 25)) { pinWarned = true; dxMsg('Check the pin on the map is exactly on your gate or door — drag it if not — then tap again.'); $('pin-box').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      if (!$('co-addr').value.trim()) {
        if (pin || loc) $('co-addr').value = '📍 Map pin ' + (pin || loc).lat.toFixed(5) + ', ' + (pin || loc).lng.toFixed(5);
        else { dxMsg('We couldn’t find your location. Type your address below, then tap again.'); $('co-addr').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('co-addr').focus(); return; }
      }
      dxSum();
      var n = $('co-name').value.trim(), ph = $('co-phone').value.replace(/[\s-]/g, '');
      if (n.length < 2 || !/^(09\d{9}|\+639\d{9})$/.test(ph)) {
        dxMsg('First time? Add your name and mobile below, then tap again. Next time it’s truly one tap.');
        var f = n.length < 2 ? $('co-name') : $('co-phone'); f.scrollIntoView({ behavior: 'smooth', block: 'center' }); f.focus(); return;
      }
      if (typeof $('co-form').requestSubmit === 'function') $('co-form').requestSubmit(); else $('co-submit').click();
    });
  });
  /* ---------- anti-fraud: verified account for take-out, delivery and online payments (when the owner turns it on) ---------- */
  var ACCT = null, gateFor = '';
  function memberTok() { try { return localStorage.getItem('tbb_member'); } catch (e) { return null; } }
  function acctNeeded() { var pe = document.querySelector('input[name="pay"]:checked'), pv = pe ? pe.value : ''; return !!S.require_account && (otype === 'delivery' || otype === 'take_out' || ['online', 'gcash', 'qr', 'hitpay'].indexOf(pv) > -1); }
  function acctOk() { return !!(ACCT && !ACCT.error && ACCT.phone_verified && (!S.require_email_verified || ACCT.email_verified)); }
  function loadAcct() {
    var t = memberTok(); if (!t || !S.require_account) { ACCT = null; return gate(); }
    T.post('member', { action: 'otp_status', token: t }).then(function (r) {
      ACCT = r && !r.error ? r : null;
      if (ACCT && acctNeeded()) { if (!$('co-name').value) $('co-name').value = ACCT.name || ''; $('co-phone').value = ACCT.phone || ''; }
      gate();
    }).catch(function () { gate(); });
  }
  function gate() {
    var need = acctNeeded() && !acctOk(), g = $('acct-gate');
    g.hidden = !need; $('co-phone').readOnly = !!(acctNeeded() && acctOk());
    if (!need) { gateFor = ''; return; }
    var t = memberTok(), mode = !ACCT ? 'signin' : !ACCT.phone_verified ? 'sms' : 'email';
    if (gateFor === mode) return; gateFor = mode;
    $('ag-title').textContent = mode === 'signin' ? '🔒 Sign in to order' : mode === 'sms' ? '📱 Verify your mobile to continue' : '✉️ Verify your email to continue';
    $('ag-join').hidden = mode !== 'signin';
    TBBVerify.mount($('ag-box'), mode === 'signin' ? { mode: 'signin', channel: 'sms', phone: $('co-phone').value, onDone: function () { gateFor = ''; loadAcct(); } }
      : { mode: 'verify', channel: mode, token: t, onDone: function () { gateFor = ''; loadAcct(); } });
  }
  $('ag-join').addEventListener('click', function () { if (window.TBBClub) { window.TBBClub.join(); var w = setInterval(function () { if (memberTok()) { clearInterval(w); gateFor = ''; loadAcct(); } }, 1500); setTimeout(function () { clearInterval(w); }, 300000); } });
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
  function fee() { return otype === 'delivery' ? fareFor(pinKm()) : 0; }
  function pinStatus(t, bad) { var el = $('pin-status'); el.textContent = t || ''; el.style.color = bad ? '#A12B1F' : '#3F6421'; el.hidden = !t; }
  function pinFare() {
    var k = pinKm(), el = $('pin-fare');
    if (k == null) { el.innerHTML = 'Pin your spot to see your delivery fee.'; return; }
    if (tooFar()) { el.innerHTML = '<b style="color:#A12B1F">About ' + k + ' km away — we deliver within ' + S.delivery_max_km + ' km of the store.</b>'; err('delivery_pin', 'This spot is outside our delivery area.'); return; }
    var f = fareFor(k); err('delivery_pin', '');
    el.innerHTML = '<span>About <b>' + k + ' km</b> from the store</span><span class="pin-fee">Delivery fee <b>' + (f ? peso(f) : 'Free') + '</b></span>';
  }
  function setPin(lat, lng, acc, byHand) {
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
    pinFare(); summary(); dxSum();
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
    }
    gpsWatch = navigator.geolocation.watchPosition(function (p) {
      var a = p.coords.accuracy || 9999;
      if (!best || a < best.acc) {
        best = { lat: p.coords.latitude, lng: p.coords.longitude, acc: a };
        custLoc = { lat: best.lat, lng: best.lng, acc: best.acc };
        if (!pinMoved) { setPin(best.lat, best.lng, a, false); if (pinMap) pinMap.setView([best.lat, best.lng], a <= 30 ? 18 : 17); }
        pinStatus('Finding you… ±' + Math.round(a) + ' m');
      }
      if (a <= 10) finish();
    }, function (e) {
      if (e.code === 1) { done = true; stopGps(); pinStatus('Location is blocked. Tap the map where you are and drag the pin onto your gate — or allow Location (lock icon beside the web address → Location → Allow).', true); if (cb) cb(null); }
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 });
    gpsTimer = setTimeout(finish, 25000);
  }
  $('pin-gps').addEventListener('click', function () { pinMoved = false; findMe(); });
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
        if (pin) setPin(pin.lat, pin.lng, pin.acc, pinMoved);
      }
      setTimeout(function () { pinMap.invalidateSize(); }, 60);
      if (!pin) findMe();
    }).catch(function () { pinStatus('The map didn’t load. Check your connection and reopen checkout.', true); });
  }
  function summary() {
    var t = drawCart();
    var sum = cart.map(function (c) { var L = lineInfo(c); return '<div style="display: flex; justify-content: space-between; gap: 10px"><span>' + c.qty + ' × ' + esc(L.p.name) + ' <span style="color: #6B5A45">' + esc(L.meta) + '</span></span><span style="font-weight: 700">' + peso(L.total) + '</span></div>'; }).join('');
    var f = fee();
    $('co-summary').innerHTML = sum + (otype === 'delivery' ? '<div style="display: flex; justify-content: space-between; gap: 10px"><span style="display: inline-flex; align-items: center; gap: 7px"><i class="moto-ico" aria-hidden="true"></i>Delivery fee' + (pinKm() != null ? ' · ' + pinKm() + ' km' : '') + '</span><span style="font-weight: 700">' + (pin ? (f ? peso(f) : 'Free') : 'Pin your spot') + '</span></div>' : '') +
      '<div style="display: flex; justify-content: space-between; border-top: 1px solid #CDBF9F; padding-top: 8px; margin-top: 4px; font-size: 17px; font-weight: 700"><span>Total</span><span>' + peso(t.total + f) + '</span></div>';
    $('qr-total').textContent = peso(t.total + f);
    return t.total + f;
  }
  function err(k, m) { var e = $('e-' + k); if (e) { e.textContent = m || ''; e.hidden = !m; } }
  function openCheckout() {
    var t = drawCart(); if (!cart.length) return;
    var deliv = !!S.delivery && S.store_lat != null;
    $('ot-deliv').hidden = !deliv; $('ot-group').style.gridTemplateColumns = 'repeat(' + ((S.dine_in ? 1 : 0) + (S.take_out ? 1 : 0) + (deliv ? 1 : 0) || 1) + ', minmax(0, 1fr))';
    if (!deliv && otype === 'delivery') otype = null;
    var dn = [];
    dn.push(Number(S.delivery_per_km) ? 'Delivery fee: ' + peso(S.delivery_fee || 0) + ' for the first ' + (Number(S.delivery_base_km) || 0) + ' km, then ' + peso(S.delivery_per_km) + ' per km.' : S.delivery_fee ? 'Delivery fee: ' + peso(S.delivery_fee) + '.' : 'Free delivery.');
    if (S.delivery_max_km) dn.push('We deliver within ' + S.delivery_max_km + ' km of the store.');
    if (S.delivery_min_order) dn.push('Minimum order ' + peso(S.delivery_min_order) + '.');
    if (S.delivery_note) dn.push(S.delivery_note);
    $('deliv-note').textContent = dn.join(' ');
    var hp = !!S.accept_hitpay || TEST;
    $('pay-hitpay-row').hidden = !hp;
    var online = (S.accept_online && !S.accept_hitpay) || TEST;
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
    gRow.hidden = !((S.accept_gcash && !S.accept_hitpay) || TEST);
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
    try { var me = JSON.parse(localStorage.getItem('tbb_me') || '{}'); if (me.name && !$('co-name').value) $('co-name').value = me.name; if (me.phone && !$('co-phone').value) $('co-phone').value = me.phone; if (me.addr && !$('co-addr').value) $('co-addr').value = me.addr; if (me.landmark && !$('co-landmark').value) $('co-landmark').value = me.landmark; } catch (e) {}
    dxSum(); loadAcct();
    co.hidden = false; document.body.classList.add('modal-open');
    if (otype === 'delivery') { $('ot-group').scrollIntoView({ block: 'start' }); $('dx-go').focus({ preventScroll: true }); } else $('co-name').focus();
  }
  var busy = false;
  var PAY_TERMS = '2026-12-14', PAY_NAMES = { hitpay: 'secure online payment (HitPay)', online: 'Maya (card, wallet or QR Ph)', gcash: 'GCash', qr: 'our InstaPay QR', cash: 'pay at the counter' };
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
    if (ok) usual.textContent = '★ Your usual: ' + PAY_NAMES[payPref.pay] + (payPref.pay === 'online' || payPref.pay === 'gcash' || payPref.pay === 'hitpay' ? '. Place order takes you straight to its secure page.' : '.');
    if (payPref.terms === PAY_TERMS && !$('co-terms').dataset.touched) {
      $('co-terms').checked = true;
      $('terms-when').textContent = payPref.terms_at ? 'You accepted this on ' + new Date(payPref.terms_at).toLocaleDateString('en-PH', { dateStyle: 'medium' }) + '.' : '';
    }
  }
  /* ---------- cash: which bill the customer pays with, so the team (or rider) brings the right change ---------- */
  var cashFor = null, cashPick = 'exact';
  function drawCash() {
    var el = document.querySelector('input[name="pay"]:checked'), on = !!el && el.value === 'cash' && otype !== 'dine_in';
    $('cash-wrap').hidden = !on; if (!on) { cashFor = null; return; }
    var tot = drawCart().total + fee(), bills = [100, 200, 500, 1000].filter(function (n) { return n > tot; }).slice(0, 3);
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
  function showQr() {
    drawCash();
    var el = document.querySelector('input[name="pay"]:checked'), v = el && el.value;
    $('qr-box').hidden = v !== 'qr';
    $('pay-terms-row').hidden = !(v === 'online' || v === 'gcash' || v === 'qr' || v === 'hitpay');
    if (S.accept_online || TEST) $('pay-online-note').hidden = v !== 'online';
    var tot = drawCart().total + fee(), btn = $('co-submit');
    if (!busy) btn.textContent = v === 'hitpay' ? 'PAY ' + peso(tot) + ' SECURELY' : v === 'online' ? 'PAY ' + peso(tot) + ' WITH MAYA' : v === 'gcash' ? 'PAY ' + peso(tot) + ' WITH GCASH' : 'PLACE ORDER';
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
        if (n) { $('co-payref').value = n; err('pay_ref', ''); txt.innerHTML = '<strong>Reference found: ' + n + '</strong><br>Please check it matches your receipt.'; }
        else txt.textContent = 'We couldn’t read the number clearly. Please type it below. We’ll still send your screenshot to the store.';
      });
    };
    img.onerror = function () { URL.revokeObjectURL(url); txt.textContent = 'We couldn’t open that picture. Try a screenshot.'; };
    img.src = url;
  });
  $('co-terms').addEventListener('change', function () { $('co-terms').dataset.touched = '1'; err('pay_terms', ''); });
  $('co-form').addEventListener('submit', function (ev) {
    ev.preventDefault(); if (busy) return;
    var name = $('co-name').value.trim(), phone = $('co-phone').value.trim(), payEl = document.querySelector('input[name="pay"]:checked');
    var ok = true;
    err('name', name.length >= 2 ? '' : 'Please enter your name.'); if (name.length < 2) ok = false;
    var ph = phone.replace(/[\s-]/g, ''), pOk = /^(09\d{9}|\+639\d{9})$/.test(ph);
    err('phone', pOk ? '' : 'Enter a valid PH mobile number, e.g. 0917 123 4567.'); if (!pOk) ok = false;
    err('order_type', otype ? '' : 'Choose dine-in, take-out or delivery.'); if (!otype) ok = false;
    var addr = $('co-addr').value.trim();
    if (otype === 'delivery') {
      var aOk = addr.length >= 5; err('delivery_address', aOk ? '' : 'Type your full address so the rider can find you.'); if (!aOk) ok = false;
      if (S.delivery_min_order && drawCart().total < S.delivery_min_order) { err('order_type', 'Delivery needs a minimum order of ' + peso(S.delivery_min_order) + '.'); ok = false; }
      if (!pin) { err('delivery_pin', 'Pin your exact location on the map so the rider finds you.'); ok = false; }
      else if (tooFar()) { err('delivery_pin', 'This spot is outside our delivery area.'); ok = false; } else err('delivery_pin', '');
      if (!$('dc-terms').checked) { err('delivery_consent', 'Tick “Accept all” (or the privacy rules) so we can deliver to you.'); ok = false; } else err('delivery_consent', '');
    } else err('delivery_address', '');
    err('payment', payEl ? '' : 'Choose how you’ll pay.'); if (!payEl) ok = false;
    if (acctNeeded() && !acctOk()) { gate(); $('acct-gate').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (payEl && payEl.value === 'cash' && otype !== 'dine_in' && cashFor && cashFor < drawCart().total + fee()) { err('payment', 'The cash you’ll pay with is less than your total.'); ok = false; }
    var payRef = $('co-payref').value.replace(/\s+/g, '').trim();
    if (payEl && payEl.value === 'qr') { var rOk = /^[A-Za-z0-9-]{6,30}$/.test(payRef); err('pay_ref', rOk ? '' : 'Type the reference number from your payment receipt.'); if (!rOk) ok = false; } else err('pay_ref', '');
    var needTerms = payEl && (payEl.value === 'online' || payEl.value === 'gcash' || payEl.value === 'qr' || payEl.value === 'hitpay');
    if (needTerms && !$('co-terms').checked) { err('pay_terms', 'Please tick to accept the Payment Terms & Privacy Policy to pay this way.'); ok = false; } else err('pay_terms', '');
    if (!ok) return;
    ls('tbb_pay', payEl.value); if (needTerms) { ls('tbb_terms', PAY_TERMS); ls('tbb_terms_at', new Date().toISOString()); }
    try { var prev = JSON.parse(localStorage.getItem('tbb_me') || '{}'); prev.name = name; prev.phone = phone; prev.type = otype; if (otype === 'delivery') { prev.addr = addr; prev.landmark = $('co-landmark').value.trim(); } localStorage.setItem('tbb_me', JSON.stringify(prev)); } catch (e) {}
    busy = true; var btn = $('co-submit'); btn.disabled = true; btn.textContent = payEl.value === 'online' ? 'OPENING MAYA…' : payEl.value === 'gcash' ? 'OPENING GCASH…' : 'PLACING ORDER…';
    $('co-error').hidden = true;
    T.post('place-order', {
      name: name, phone: phone, order_type: otype, table_no: $('co-table').value.trim(), notes: $('co-notes').value.trim(),
      delivery_address: otype === 'delivery' ? addr : undefined, delivery_landmark: otype === 'delivery' ? $('co-landmark').value.trim() : undefined, delivery_fee: otype === 'delivery' ? fee() : undefined, drop: otype === 'delivery' && pin ? pin : undefined,
      delivery_consent: otype === 'delivery' && $('dc-terms').checked ? DTERMS : undefined, share_location: otype === 'delivery' && $('dc-loc').checked, cust_loc: otype === 'delivery' && $('dc-loc').checked ? custLoc : undefined,
      payment: payEl.value, pay_ref: payEl.value === 'qr' ? payRef : undefined, pay_terms: needTerms ? PAY_TERMS : undefined, test: TEST, member: window.TBBClub ? window.TBBClub.token() : null, items: cart.map(function (c) { return { id: c.id, size: c.size, flavor: c.flavor, bean: c.bean, coffee: c.coffee, qty: c.qty }; }), cash_tendered: payEl.value === 'cash' && cashFor ? cashFor : undefined
    }).then(function (r) {
      if (r.redirectUrl || r.next) {
        try { localStorage.setItem('tbb_last_order', JSON.stringify({ ref: r.ref, token: r.token })); } catch (e) {}
        cart = []; save();
        if (otype === 'delivery' && $('dc-loc').checked) try { localStorage.setItem('tbb_loc_' + r.ref, 'on'); } catch (e) {} // order page keeps sharing without asking again
        try { var mine = JSON.parse(localStorage.getItem('tbb_orders') || '[]').filter(function (x) { return x.ref !== r.ref; }); mine.unshift({ ref: r.ref, token: r.token, at: new Date().toISOString() }); localStorage.setItem('tbb_orders', JSON.stringify(mine.slice(0, 10))); } catch (e) {}
        if (qrShot && payEl.value === 'qr') { // attach the receipt screenshot, then go to the order page
          var go = r.redirectUrl || r.next, shotNow = qrShot; qrShot = null;
          T.post('order-status', { ref: r.ref, token: r.token, action: 'receipt', image: shotNow }).catch(function () {}).then(function () { location.href = go; });
          return;
        }
        location.href = r.redirectUrl || r.next;
        return;
      }
      if (r.need_account) { ACCT = null; gateFor = ''; loadAcct(); $('acct-gate').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      if (r.fields) Object.keys(r.fields).forEach(function (k) { err(k, r.fields[k]); });
      $('co-error').textContent = r.error || 'Something went wrong. Please try again.'; $('co-error').hidden = false;
      if (r._status === 409) refresh();
    }).catch(function () {
      $('co-error').textContent = 'We couldn’t reach our ordering system. Check your connection and try again.'; $('co-error').hidden = false;
    }).then(function () { busy = false; btn.disabled = false; showQr(); });
  });

  /* ---------- live data ---------- */
  function applySettings() {
    var n = $('notice'), msg = '';
    if (!S.ordering_open) msg = 'Online ordering is paused right now — you can still browse the menu and order at our counter.';
    else if (S.announcement) msg = S.announcement;
    $('notice-text').textContent = msg; n.hidden = !msg;
    $('testbar').hidden = !TEST;
  }
  function refresh() {
    return Promise.all([
      T.rest('products?select=*&order=sort.asc').then(function (rows) { if (Array.isArray(rows) && rows.length) P = rows; }),
      T.rest('store_settings?select=*&id=eq.1').then(function (rows) { if (rows && rows[0]) S = rows[0]; })
    ]).catch(function (e) { console.warn('Live menu unavailable, showing saved menu', e); })
      .then(function () { applySettings(); render(); drawCart(); });
  }
  applySettings(); render(); drawCart();
  refresh();
  if (location.hash === '#cart') setTimeout(function () { var c = $('cart'); if (c) c.scrollIntoView(); }, 300);
})();
