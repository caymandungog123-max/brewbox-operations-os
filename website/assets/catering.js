/* Moments with TBB — catering page. Content comes from the back office (catering_settings);
   drinks and cup sizes come live from our menu. Inquiries go to the member function, never straight to the database. */
(function () {
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var FOOD = ['Food', 'Pasta', 'Desserts', 'Pastries'];
  var st = null, eventType = '';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function phToday(add) { return new Date(Date.now() + 8 * 3600e3 + (add || 0) * 864e5).toISOString().slice(0, 10); }
  function chip(label, group, single) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = label; b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () {
      if (single) { Array.prototype.forEach.call(group.querySelectorAll('.chip'), function (x) { x.setAttribute('aria-pressed', 'false'); }); b.setAttribute('aria-pressed', 'true'); eventType = label; err('event_type'); }
      else b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
      if (group.closest && group.closest('#ct-drinks')) fitSizes();
      if (group.id === 'ct-sizes') { fitClash(); err('sizes'); }
    });
    group.appendChild(b); return b;
  }
  function picked(box) { return Array.prototype.map.call(box.querySelectorAll('.chip[aria-pressed="true"]'), function (b) { return b.textContent; }); }
  function err(k, m) { var e = $('e-' + k); if (!e) return; e.textContent = m || ''; e.hidden = !m; var i = $('ct-' + ({ event_date: 'date', event_type: 'types', hours: 'hours', start_time: 'time' }[k] || k)); if (i) i.setAttribute('aria-invalid', m ? 'true' : 'false'); }

  function cup() { return st && st.cup_price > 0 && st.show_prices !== false ? st.cup_price : 0; } // one price for every cup, set in the back office
  function applySettings(s) {
    st = s || {};
    if (st.headline) { $('ct-headline').textContent = st.headline; document.title = st.headline + ' — Coffee Bar Catering · The Brew Box'; }
    if (st.tagline) $('ct-tagline').textContent = st.tagline;
    if (st.intro) $('ct-intro').textContent = st.intro;
    var hl = Array.isArray(st.highlights) ? st.highlights : [];
    $('ct-highlights').innerHTML = hl.map(function (h, i) { return '<div class="hl"><b>' + String(i + 1).padStart(2, '0') + '</b><span style="font-size:17px">' + esc(h) + '</span></div>'; }).join('');
    var types = Array.isArray(st.event_types) && st.event_types.length ? st.event_types : ['Wedding', 'Birthday', 'Corporate event', 'Other'];
    var tbox = $('ct-types'); tbox.innerHTML = ''; types.forEach(function (t) { chip(t, tbox, true); });
    var rules = [];
    if (cup()) {
      $('ct-pax-l').textContent = 'How many cups?'; $('ct-pax').placeholder = 'e.g. 50'; $('ct-pax-h').textContent = 'Plan at least one cup for each guest.'; $('ct-pax-h').hidden = false;
      $('ct-planp').textContent = st.auto_bill ? 'Pick your flavors, sizes and cups. Your full bill is ready as soon as you send this. No waiting for a quote.' : $('ct-planp').textContent;
    }
    if (st.min_pax) rules.push('Minimum ' + st.min_pax + (cup() ? ' cups' : ' guests'));
    if (st.lead_days) rules.push('book at least ' + st.lead_days + ' days ahead');
    if (st.note) rules.push(st.note);
    $('ct-rules').hidden = !rules.length; $('ct-rules').textContent = rules.join(' · ');
    $('ct-date').min = phToday(st.lead_days || 0); $('ct-date').max = phToday(730);
    if (st.min_pax) $('ct-pax').min = st.min_pax;
    var closed = st.accepting === false; $('ct-closed').hidden = !closed; $('ct-form').hidden = closed;
  }
  function canon(l) { // "Medium" and "Iced 16 oz" are the same cup
    var s = String(l || '').trim().toLowerCase(), hot = /\bhot\b/.test(s), m = /(\d+(?:\.\d+)?)\s*oz/.exec(s), oz = m ? m[1] : /\bsmall\b/.test(s) ? (hot ? '8' : '12') : /\b(medium|meduim|med)\b/.test(s) ? (hot ? '12' : '16') : null;
    return oz ? (hot ? 'hot ' : 'iced ') + oz + ' oz' : s;
  }
  /* only the cups the picked drinks come in; a note when they differ */
  var CUPS = {};
  function fitSizes() {
    var d = picked($('ct-drinks')).filter(function (n) { return CUPS[n]; });
    Array.prototype.forEach.call($('ct-sizes').querySelectorAll('.chip'), function (b) {
      var ok = !d.length || d.some(function (n) { return CUPS[n].indexOf(b.textContent) > -1; }); b.hidden = !ok; if (!ok) b.setAttribute('aria-pressed', 'false');
    });
    var diff = d.length > 1 && d.some(function (n) { return CUPS[n].join() !== CUPS[d[0]].join(); });
    $('ct-sizes-h').hidden = !diff; $('ct-sizes-h').textContent = diff ? d.map(function (n) { return n + ': ' + CUPS[n].join(', '); }).join(' · ') : '';
    fitClash();
  }
  /* sizes that never share a cup price can't be picked together (Iced 12 oz and Iced 16 oz), so one order has one price.
     The pairs come from the back office cup prices; the server checks again. */
  var CLASH = [];
  function clashes(a, b) { a = String(a).trim().toLowerCase(); b = String(b).trim().toLowerCase(); return CLASH.some(function (p) { return (p[0] === a && p[1] === b) || (p[0] === b && p[1] === a); }); }
  function clashPair(list) { for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) if (clashes(list[i], list[j])) return [list[i], list[j]]; return null; }
  function fitClash() {
    var on = picked($('ct-sizes')), off = [];
    Array.prototype.forEach.call($('ct-sizes').querySelectorAll('.chip'), function (b) {
      var by = b.getAttribute('aria-pressed') === 'true' ? null : on.filter(function (p) { return clashes(p, b.textContent); })[0];
      b.disabled = !!by; b.title = by ? 'Can’t be picked with ' + by : ''; if (by) off.push(b.textContent + ' (with ' + by + ')');
    });
    var x = $('ct-sizes-x'); if (!x) return;
    x.hidden = !off.length; x.textContent = off.length ? 'Can’t be in the same order: ' + off.join(', ') + '. Tap your size again to switch.' : '';
  }
  function applyMenu(list, offered) {
    var drinks = (list || []).filter(function (p) { return p.available !== false && FOOD.indexOf(p.category) < 0; });
    var box = $('ct-drinks'); box.innerHTML = '';
    if (!drinks.length) { box.innerHTML = '<span class="hint">Tell us your favorites in Customizations below.</span>'; return; }
    var cats = []; drinks.forEach(function (p) { if (cats.indexOf(p.category) < 0) cats.push(p.category); });
    cats.forEach(function (c) {
      var wrap = document.createElement('div'); wrap.style.cssText = 'width:100%;display:flex;flex-wrap:wrap;gap:8px;align-items:center';
      var h = document.createElement('span'); h.className = 'hint'; h.style.cssText = 'width:100%;font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:11.5px;margin-top:4px'; h.textContent = c; wrap.appendChild(h);
      drinks.filter(function (p) { return p.category === c; }).forEach(function (p) { chip(p.name, wrap, false); });
      box.appendChild(wrap);
    });
    var sizes = []; drinks.forEach(function (p) { (p.sizes || []).forEach(function (z) { if (z && z.label && sizes.indexOf(z.label) < 0) sizes.push(z.label); }); });
    if (offered && offered.length) { // the sizes set in the back office, only those these drinks come in
      var have = sizes.map(canon); sizes = offered.filter(function (z) { return have.indexOf(z.canon || canon(z.label)) > -1; }).map(function (z) { return z.label; });
    }
    var ds = st && st.drink_sizes || {}; CUPS = {};
    drinks.forEach(function (p) {
      var hv = (p.sizes || []).map(function (z) { return canon(z.label); });
      CUPS[p.name] = offered && offered.length ? offered.filter(function (z) { return hv.indexOf(z.canon || canon(z.label)) > -1 && (!ds[p.id] || ds[p.id].indexOf(z.label) > -1); }).map(function (z) { return z.label; }) : (p.sizes || []).map(function (z) { return z.label; });
    });
    sizes = sizes.filter(function (l) { return drinks.some(function (p) { return CUPS[p.name].indexOf(l) > -1; }); });
    var sb = $('ct-sizes'); sb.innerHTML = ''; sizes.forEach(function (z) { chip(z, sb, false); });
    if (!sizes.length) sb.innerHTML = '<span class="hint">We’ll suggest sizes with your quote.</span>';
  }

  /* ---------- prices: packages + add-ons from the back office, live total and budget fit ---------- */
  var PK = [], AD = [], quoteT = null, lastQ = null;
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function priceLine(p) {
    if (p.unit === 'per_pax') return peso(p.price) + ' <small>per guest</small>';
    return peso(p.price) + ' <small>for up to ' + p.max_pax + ' guests</small>';
  }
  function pkFacts(p) {
    var f = [];
    if (p.base_fee) f.push('+ ' + peso(p.base_fee) + ' setup & service');
    if (p.min_pax) f.push('from ' + p.min_pax + ' guests');
    if (p.unit === 'flat' && p.extra_pax != null) f.push(peso(p.extra_pax) + ' each extra guest');
    if (p.hours) f.push(p.hours + ' hours of service' + (p.extra_hour != null ? ', ' + peso(p.extra_hour) + ' each extra hour' : ''));
    return f.join(' · ');
  }
  function applyPrices(list) {
    var show = (!st || st.show_prices !== false) && !cup();
    PK = show ? (list || []).filter(function (p) { return p.kind === 'package'; }) : [];
    AD = show ? (list || []).filter(function (p) { return p.kind === 'addon'; }) : [];
    $('ct-pk-wrap').hidden = !PK.length; $('ct-pkg-field').hidden = !PK.length; $('ct-budget-row').hidden = !PK.length; $('ct-addons-field').hidden = !PK.length || !AD.length;
    $('ct-packages').innerHTML = PK.map(function (p) {
      return '<article class="pk"><h3 style="font-size:24px">' + esc(p.name) + '</h3><div class="pp">' + priceLine(p) + '</div>' +
        (pkFacts(p) ? '<div style="font-size:13.5px;color:#3F6421;font-weight:700">' + esc(pkFacts(p)) + '</div>' : '') +
        (p.description ? '<p style="color:#4A3B2C;font-size:15px">' + esc(p.description) + '</p>' : '') +
        '<button type="button" class="btn" data-pick="' + esc(p.id) + '" style="background:#182D09;color:#F5EEDF;align-self:flex-start;margin-top:6px">CHOOSE THIS</button></article>';
    }).join('');
    Array.prototype.forEach.call($('ct-packages').querySelectorAll('[data-pick]'), function (b) {
      b.addEventListener('click', function () { $('ct-pkg').value = b.dataset.pick; quote(); $('ct-pax').focus(); $('ct-pax').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    });
    $('ct-pkg').innerHTML = '<option value="">Help me choose</option>' + PK.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' — ' + (p.unit === 'per_pax' ? peso(p.price) + ' per guest' : peso(p.price) + ' up to ' + p.max_pax + ' guests') + '</option>'; }).join('');
    if (PK.length === 1) $('ct-pkg').value = PK[0].id;
    var ab = $('ct-addons'); ab.innerHTML = '';
    AD.forEach(function (a) {
      var b = chip(a.name + ' · ' + peso(a.price) + (a.unit === 'per_pax' ? '/guest' : a.unit === 'per_hour' ? '/hour' : ''), ab, false);
      b.dataset.id = a.id; if (a.description) b.title = a.description;
      b.addEventListener('click', quote);
    });
    quote();
  }
  function quoteBody() {
    var adds = Array.prototype.filter.call($('ct-addons').querySelectorAll('.chip[aria-pressed="true"]'), function (b) { return b.dataset.id; }).map(function (b) { return { id: b.dataset.id }; });
    var bud = Math.round(Number($('ct-budget').value));
    return { p_package: $('ct-pkg').value || null, p_pax: Math.round(Number($('ct-pax').value)) || 0, p_hours: $('ct-hours').value ? Number($('ct-hours').value) : null, p_addons: adds, p_budget: bud > 0 ? bud : null };
  }
  function quote() {
    clearTimeout(quoteT);
    quoteT = setTimeout(function () {
      var box = $('ct-est'), q = quoteBody();
      if (cup()) { box.hidden = true; lastQ = null; return; } // the price is on the bill
      if (!PK.length || !q.p_package) { box.hidden = true; lastQ = null; return; }
      if (q.p_pax < 1) { box.hidden = false; box.innerHTML = '<strong>Enter the number of guests to see your total.</strong>'; return; }
      fetch(T.SUPABASE_URL + '/rest/v1/rpc/catering_quote', { method: 'POST', headers: { apikey: T.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(q) })
        .then(function (r) { return r.json(); }).then(function (d) { lastQ = d && d.ok ? d : null; drawQuote(d); })
        .catch(function () { box.hidden = true; });
    }, 250);
  }
  function drawQuote(q) {
    var box = $('ct-est');
    if (!q || !q.ok) { box.hidden = true; return; }
    var w = (q.warnings || []).map(function (x) { var p = x.split(':'); return p[0] === 'min_pax' ? 'This package starts at ' + p[1] + ' guests — we’ll suggest the best fit.' : p[0] === 'max_pax' ? 'This package is for up to ' + p[1] + ' guests — we’ll quote the extra guests.' : 'This package includes ' + p[1] + ' hours — we’ll quote the extra time.'; });
    var fit = '';
    if (q.budget) {
      fit = q.within_budget ? '<div class="fit ok">✓ Within your ' + peso(q.budget) + ' budget' + (q.budget_pax != null && q.budget_pax > q.pax ? ' — it covers up to ' + q.budget_pax + ' guests with these choices.' : '.') + '</div>'
        : '<div class="fit over">' + peso(q.total - q.budget) + ' over your ' + peso(q.budget) + ' budget.' + (q.budget_pax ? ' Your budget covers up to ' + q.budget_pax + ' guests with these choices.' : ' Message us and we’ll find a setup that fits.') + '</div>';
    }
    box.innerHTML = '<div style="font-size:12px;font-weight:800;letter-spacing:.14em;color:#5B3A24">YOUR ESTIMATE</div><table>' + q.lines.map(function (l) {
      return '<tr><td>' + esc(l.label) + (l.unit === 'guest' || l.qty > 1 || l.unit === 'hour' ? '<br><span class="hint">' + esc(l.qty) + ' × ' + peso(l.each) + (l.unit === 'guest' ? ' per guest' : l.unit === 'hour' ? ' per hour' : '') + '</span>' : '') + '</td><td>' + peso(l.amount) + '</td></tr>';
    }).join('') + '<tr class="tot"><td>Total for ' + q.pax + ' guests<br><span class="hint" style="font-weight:600">about ' + peso(q.per_guest) + ' a guest</span></td><td>' + peso(q.total) + '</td></tr></table>' + fit +
      (w.length ? '<div class="hint" style="color:#B5562B;font-weight:700">' + w.map(esc).join('<br>') + '</div>' : '') +
      '<div class="hint">' + esc((st && st.price_note) || 'Estimate only — our team confirms the final price with you before anything is paid.') + '</div>';
    box.hidden = false;
  }
  ['ct-pkg', 'ct-pax', 'ct-hours', 'ct-budget'].forEach(function (id) { $(id).addEventListener('input', quote); $(id).addEventListener('change', quote); });

  // settings first (they say which drinks are offered and which photos to show), then the menu
  var sP = T.rest('catering_settings?id=eq.1&select=accepting,headline,tagline,intro,highlights,event_types,min_pax,lead_days,note,drinks,drink_sizes,hero_path,photo2_path,show_prices,price_note,cup_price,auto_bill,down_pct,balance_days')
    .catch(function () { return T.rest('catering_settings?id=eq.1&select=accepting,headline,tagline,intro,highlights,event_types,min_pax,lead_days,note,drinks,hero_path,photo2_path'); })
    .then(function (r) { return r && r[0]; }).catch(function () { return {}; });
  var prP = T.rest('catering_prices?select=id,kind,name,description,unit,price,base_fee,min_pax,max_pax,extra_pax,hours,extra_hour&active=eq.true&order=sort,name').catch(function () { return []; });
  var mP = T.rest('products?select=id,name,category,sizes,available,sort&order=sort').catch(function () { return []; });
  fetch(T.SUPABASE_URL + '/rest/v1/rpc/catering_size_clashes', { method: 'POST', headers: { apikey: T.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: '{}' })
    .then(function (r) { return r.ok ? r.json() : []; }).then(function (d) { CLASH = Array.isArray(d) ? d : []; fitClash(); }).catch(function () {});
  var zP = T.rest('catering_sizes?select=label,canon,sort&active=eq.true&order=sort,label').then(function (r) { return Array.isArray(r) ? r : []; }).catch(function () { return []; });
  sP.then(function (s) {
    applySettings(s);
    var M = T.SUPABASE_URL + '/storage/v1/object/public/site-media/';
    if (s && s.hero_path) { $('ct-hero-img').src = M + s.hero_path; $('ct-hero-wrap').hidden = false; } // no default hero photo: shows only when one is uploaded in the back office
    if (s && s.photo2_path) $('ct-p2-img').src = M + s.photo2_path;
    prP.then(applyPrices);
    Promise.all([mP, zP]).then(function (x) { var list = x[0]; var pick = s && Array.isArray(s.drinks) && s.drinks.length ? s.drinks : null; applyMenu(pick ? (list || []).filter(function (p) { return pick.indexOf(p.id) > -1; }) : list, x[1]); });
  });

  /* ---------- time slots: shows the booked hours of the day; a booked time can only be sent as a request ---------- */
  var SLOTS = [], slotDay = '', waitOk = false;
  function mins(t) { return +t.slice(0, 2) * 60 + +t.slice(3, 5); }
  function clock(m) { m = ((m % 1440) + 1440) % 1440; var h = Math.floor(m / 60), x = Math.round(m % 60); return ((h % 12) || 12) + ':' + String(x).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); }
  function clash() {
    var t = $('ct-time').value, h = Number($('ct-hours').value) || 3; if (!SLOTS.length) return false; if (!t) return true;
    return SLOTS.some(function (s) { return !s.from || (mins(s.from) < mins(t) + h * 60 && mins(t) < mins(s.from) + s.hours * 60); });
  }
  function drawSlots() {
    var box = $('ct-slot'), c = clash(); if (!c) waitOk = false;
    box.hidden = !SLOTS.length; if (!SLOTS.length) return;
    var list = SLOTS.map(function (s) { return s.from ? clock(mins(s.from)) + ' to ' + clock(mins(s.from) + s.hours * 60) : 'time to be set'; }).join(', ');
    box.className = 'slot' + (c ? ' busy' : '');
    box.innerHTML = '<strong>' + (!c ? 'Your time is free.' : $('ct-time').value ? 'This time is already booked.' : 'We already have a booking that day.') + '</strong><span>Booked that day: ' + esc(list) + '.</span>' +
      (c ? '<span>' + ($('ct-time').value ? 'Pick another time, or ask our team if they can still take it. It isn’t guaranteed.' : 'Choose your start time to see if it’s free.') + '</span>' +
        ($('ct-time').value ? '<button type="button" class="chip" id="ct-wait" aria-pressed="' + waitOk + '">' + (waitOk ? '✓ ' : '') + 'I’ll wait for confirmation</button>' : '') : '');
    var b = $('ct-wait'); if (b) b.onclick = function () { waitOk = !waitOk; err('start_time'); drawSlots(); };
  }
  function slots() {
    var d = $('ct-date').value; if (d === slotDay) return drawSlots(); slotDay = d; SLOTS = []; drawSlots(); if (!d) return;
    return fetch(T.SUPABASE_URL + '/rest/v1/rpc/catering_slots', { method: 'POST', headers: { apikey: T.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_date: d }) })
      .then(function (r) { return r.ok ? r.json() : []; }).then(function (l) { if (slotDay === d) { SLOTS = Array.isArray(l) ? l : []; drawSlots(); } }).catch(function () {});
  }
  ['ct-date', 'ct-time', 'ct-hours'].forEach(function (id) { $(id).addEventListener('change', slots); });

  /* ---------- venue: town list + optional pin, so travel is worked out by distance ---------- */
  var pin = null, map = null, mk = null, TOWNS = [];
  T.rest('catering_towns?select=name,province,lat,lng&order=province.desc,name').then(function (r) { TOWNS = Array.isArray(r) ? r : []; $('ct-towns').innerHTML = TOWNS.map(function (t) { return '<option value="' + esc(t.name + ', ' + t.province) + '">'; }).join(''); }).catch(function () {});
  function town() { var v = $('ct-city').value.toLowerCase(); return TOWNS.filter(function (t) { return v.indexOf(t.name.toLowerCase()) > -1; })[0]; }
  function leaflet() {
    if (window.L) return Promise.resolve();
    return new Promise(function (res, rej) {
      var c = document.createElement('link'); c.rel = 'stylesheet'; c.href = 'assets/leaflet/leaflet.css?v=1.9.4'; document.head.appendChild(c);
      var j = document.createElement('script'); j.src = 'assets/leaflet/leaflet.js?v=1.9.4'; j.onload = function () { res(); }; j.onerror = rej; document.head.appendChild(j);
    });
  }
  function setPin(ll) {
    pin = ll ? { lat: ll.lat, lng: ll.lng } : null;
    if (mk) { map.removeLayer(mk); mk = null; }
    if (pin) { mk = L.marker([pin.lat, pin.lng], { draggable: true, icon: L.divIcon({ className: 'ctpin', html: '<b></b>', iconSize: [34, 34], iconAnchor: [17, 34] }) }).addTo(map); mk.on('dragend', function () { var p = mk.getLatLng(); pin = { lat: p.lat, lng: p.lng }; }); }
    $('ct-pin-t').textContent = pin ? '✓ Venue pinned. Drag the pin to fix it.' : 'Move the map to your venue and tap it.'; $('ct-pin-x').hidden = !pin;
  }
  $('ct-pin').addEventListener('click', function () {
    var w = $('ct-map-w'); w.hidden = !w.hidden; this.setAttribute('aria-expanded', String(!w.hidden)); if (w.hidden) return;
    leaflet().then(function () {
      if (!map) {
        map = L.map('ct-map', { tap: true });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
        map.on('click', function (e) { setPin(e.latlng); });
      }
      if (!pin) { var t = town(); map.setView(t ? [t.lat, t.lng] : [8.652959, 124.755368], t ? 14 : 12); }
      setTimeout(function () { map.invalidateSize(); }, 60);
    }).catch(function () { $('ct-pin-t').textContent = 'The map didn’t load. The city or town is enough.'; });
  });
  $('ct-pin-x').addEventListener('click', function () { setPin(null); });
  $('ct-city').addEventListener('change', function () { var t = town(); if (map && t && !pin) map.setView([t.lat, t.lng], 14); });

  $('ct-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var ph = $('ct-phone').value.replace(/[\s-]/g, ''); if (ph.indexOf('+63') === 0) ph = '0' + ph.slice(3);
    var body = {
      action: 'catering', name: $('ct-name').value.trim(), phone: ph, email: $('ct-email').value.trim(),
      event_type: eventType, celebrants: $('ct-celebrants').value.trim(), concept: $('ct-concept').value.trim(),
      event_date: $('ct-date').value, start_time: $('ct-time').value, hours: $('ct-hours').value, venue: $('ct-venue').value.trim(), city: $('ct-city').value.trim(),
      pax: $('ct-pax').value, drinks: picked($('ct-drinks')), sizes: picked($('ct-sizes')),
      package: $('ct-pkg').value ? (PK.filter(function (p) { return p.id === $('ct-pkg').value; })[0] || {}).name || '' : '', package_id: $('ct-pkg').value || null,
      addons: quoteBody().p_addons, budget: $('ct-budget').value.trim(),
      customizations: $('ct-custom').value.trim(), notes: $('ct-notes').value.trim(), agree: $('ct-agree').checked, wait: waitOk && clash(), lat: pin ? pin.lat : null, lng: pin ? pin.lng : null,
    };
    var ok = true;
    function need(k, cond, m) { err(k, cond ? '' : m); if (!cond) ok = false; }
    need('event_type', !!body.event_type, 'Choose the type of event.');
    need('event_date', !!body.event_date && body.event_date >= $('ct-date').min, body.event_date ? (st && st.lead_days ? 'We need at least ' + st.lead_days + ' days to prepare. Please pick a later date.' : 'Please pick a later date.') : 'Pick the event date.');
    need('start_time', !clash() || waitOk, body.start_time ? 'This time is already booked. Pick another, or tap “I’ll wait for confirmation”.' : 'We have a booking that day. Choose your start time.');
    need('venue', body.venue.length >= 3, 'Tell us where the event is.');
    need('pax', Number(body.pax) >= 1, cup() ? 'How many cups would you like?' : 'How many guests are you expecting?');
    if (cup()) { if (Number(body.pax) >= 1) need('pax', !st.min_pax || Number(body.pax) >= st.min_pax, 'Our catering starts at ' + st.min_pax + ' cups.'); need('drinks', !$('ct-drinks').querySelector('.chip') || body.drinks.length > 0, 'Pick at least one flavor.'); need('sizes', !$('ct-sizes').querySelector('.chip') || body.sizes.length > 0, 'Pick at least one size.'); }
    var cp = clashPair(body.sizes); if (cp) need('sizes', false, cp[0] + ' and ' + cp[1] + ' can’t be in the same order. Pick one of them.');
    need('name', body.name.length >= 2, 'Please enter your name.');
    need('phone', /^09\d{9}$/.test(ph), 'Enter a valid PH mobile number, e.g. 0917 123 4567.');
    need('email', !body.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email), 'That email doesn’t look right.');
    need('agree', body.agree, 'Please agree so we can contact you about your event.');
    need('budget', !body.budget || Number(body.budget) >= 1, 'Enter your budget in pesos, or leave it blank.');
    $('ct-err').hidden = true;
    if (!ok) { var first = document.querySelector('#ct-form .err:not([hidden])'); if (first) first.closest('.field, fieldset, label, span').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('ct-err').textContent = 'Please check the highlighted details.'; $('ct-err').hidden = false; return; }
    var btn = $('ct-send'); btn.disabled = true; btn.textContent = 'SENDING…';
    T.post('catering', body).then(function (r) {
      btn.disabled = false; btn.textContent = 'SEND MY EVENT DETAILS';
      if (r && r.ok) {
        $('ct-form').hidden = true; $('ct-done-name').textContent = body.name.split(' ')[0]; $('ct-done-ref').textContent = r.ref;
        if (r.estimate_total) { $('ct-done-est').textContent = 'Your estimate: ' + peso(r.estimate_total) + ' for ' + body.pax + ' guests.'; $('ct-done-est').hidden = false; }
        if (r.waiting) { $('ct-done-p').textContent = 'The time you picked already has a booking, so our team will check it first. It isn’t guaranteed. Please don’t pay yet. We’ll answer you on your event page.'; $('ct-done-link').textContent = 'OPEN MY EVENT PAGE'; }
        else if (cup() && r.token && (r.billed || st.auto_bill)) { $('ct-done-p').textContent = 'Your bill is ready. Pay the down payment to reserve your date.'; $('ct-done-link').textContent = 'VIEW MY BILL AND PAY'; $('ct-done-linknote').textContent = 'Your bill page also has a chat with our team. Bookmark it. This phone also remembers it.'; }
        if (r.token) {
          var url = 'event.html?ref=' + encodeURIComponent(r.ref) + '&t=' + encodeURIComponent(r.token);
          $('ct-done-link').href = url; $('ct-done-link').hidden = false; $('ct-done-linknote').hidden = false;
          try { var keep = JSON.parse(localStorage.getItem('tbb_events') || '[]').filter(function (e) { return e && e.ref !== r.ref; }); keep.unshift({ ref: r.ref, t: r.token, type: body.event_type, date: body.event_date }); localStorage.setItem('tbb_events', JSON.stringify(keep.slice(0, 10))); } catch (e) {}
        }
        var d = $('ct-done'); d.hidden = false; d.focus(); d.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (r && r.code === 'slot_taken') { slotDay = ''; slots(); }
      if (r && r.fields) Object.keys(r.fields).forEach(function (k) { err(k, r.fields[k]); });
      $('ct-err').textContent = (r && r.error) || 'Something went wrong. Please try again or call 0926 288 6064.'; $('ct-err').hidden = false;
    }).catch(function () { btn.disabled = false; btn.textContent = 'SEND MY EVENT DETAILS'; $('ct-err').textContent = 'We couldn’t send it right now. Please call or text 0926 288 6064.'; $('ct-err').hidden = false; });
  });
})();
