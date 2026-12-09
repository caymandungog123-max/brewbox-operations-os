/* The Brew Box — rider portal. Riders see only deliveries assigned to them (enforced by the database and the rider-api).
   GPS is shared only for deliveries that are on the way, and stops on delivery. */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var sb = window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var FN = T.SUPABASE_URL + '/functions/v1/rider-api';
  var lastSig = '', me = null, prof = null, orders = [], open = null, maps = {}, chans = {}, calls = {}, watchId = null, lastFix = null, lastSent = 0, wake = null, rt = null, poll = null, myPos = null;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function toast(m, bad) { var t = $('toast'); t.textContent = m; t.style.background = bad ? '#A3341C' : '#182D09'; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(function () { t.hidden = true; }, 3800); }
  function show(v) { ['v-login', 'v-pass', 'v-app'].forEach(function (x) { $(x).hidden = x !== v; }); }
  function api(action, extra) {
    return sb.auth.getSession().then(function (s) {
      var tok = s.data.session && s.data.session.access_token;
      var body = { action: action }; for (var k in extra) body[k] = extra[k];
      return fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY, Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return { error: 'Server error (' + r.status + ')' }; }).then(function (j) { if (r.status === 401) { show('v-login'); } return j; }); });
    });
  }
  function ding(kind) {
    try { var c = ding.c = ding.c || new (window.AudioContext || window.webkitAudioContext)(); if (c.state === 'suspended') c.resume(); (kind === 'new' ? [[0, 988], [.18, 1319], [.36, 1568]] : [[0, 660], [.15, 880]]).forEach(function (n) { var t = c.currentTime + n[0], o = c.createOscillator(), g = c.createGain(); o.frequency.value = n[1]; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.4, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .25); o.start(t); o.stop(t + .27); }); } catch (e) {}
    try { if (navigator.vibrate) navigator.vibrate(kind === 'new' ? [300, 120, 300, 120, 300] : [150]); } catch (e) {}
  }

  /* ---------- sign in ---------- */
  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault(); var b = $('login-btn'); b.disabled = true; $('login-err').hidden = true;
    sb.auth.signInWithPassword({ email: $('login-email').value.trim(), password: $('login-pass').value }).then(function (r) {
      b.disabled = false;
      if (r.error) { $('login-err').textContent = r.error.message === 'Invalid login credentials' ? 'Wrong email or password.' : r.error.message; $('login-err').hidden = false; return; }
      boot();
    });
  });
  $('pass-form').addEventListener('submit', function (e) {
    e.preventDefault(); var a = $('pass-new').value, b2 = $('pass-new2').value, er = $('pass-err');
    if (a.length < 10) { er.textContent = 'Use at least 10 characters.'; er.hidden = false; return; }
    if (a !== b2) { er.textContent = 'The two passwords don’t match.'; er.hidden = false; return; }
    sb.auth.updateUser({ password: a }).then(function (r) {
      if (r.error) { er.textContent = r.error.message; er.hidden = false; return; }
      sb.from('admins').update({ must_change_password: false }).eq('user_id', me.id).then(function () { toast('Password saved.'); boot(); });
    });
  });
  $('signout').addEventListener('click', function () { stopGps(); sb.auth.signOut().then(function () { location.reload(); }); });

  function boot() {
    sb.auth.getSession().then(function (s) {
      if (!s.data.session) return show('v-login');
      me = s.data.session.user;
      api('me').then(function (r) {
        if (r.error) { show('v-login'); $('login-err').textContent = r.error; $('login-err').hidden = false; sb.auth.signOut(); return; }
        prof = r; if (r.must_change_password) return show('v-pass');
        $('r-name').textContent = r.name || 'Rider'; $('r-sub').textContent = [r.vehicle, r.phone].filter(Boolean).join(' · ') || 'Your deliveries';
        show('v-app'); load(); live(); alertsCard();
        clearInterval(poll); poll = setInterval(function () { if (!document.hidden) load(true); }, 30000);
      });
    });
  }

  /* ---------- deliveries ---------- */
  function stage(o) {
    if (o.done) return ['DELIVERED', 'st-done'];
    if (o.arrived_at) return ['ARRIVED', 'st-here'];
    if (o.out_at) return ['ON THE WAY', 'st-out'];
    if (o.status === 'ready') return ['READY TO PICK UP', 'st-ready'];
    return [o.status === 'preparing' ? 'STORE IS PREPARING' : 'ASSIGNED · WAITING FOR STORE', 'st-assigned'];
  }
  function load(quiet) {
    return api('list').then(function (r) {
      if (r.error) { if (!quiet) toast(r.error, true); return; }
      var before = orders.map(function (o) { return o.ref; });
      orders = r.orders || [];
      var fresh = orders.filter(function (o) { return !o.done && before.indexOf(o.ref) < 0; });
      if (before.length && fresh.length) { ding('new'); toast('🛵 New delivery: ' + fresh.map(function (o) { return o.ref; }).join(', ')); }
      if (!open && location.hash.length > 1) open = decodeURIComponent(location.hash.slice(1));
      var sig = orders.map(function (o) { return o.ref + stage(o)[0] + o.collect + (o.ref === open ? '' : (o.messages || []).filter(function (m) { return m.unread; }).length); }).join('|') + '#' + open;
      var cur = orders.filter(function (o) { return o.ref === open && !o.done; })[0];
      if (quiet && sig === lastSig && cur && maps[cur.ref]) { // nothing structural changed: refresh in place, keep the map
        drawMsgs(cur); var cl = $('cl-' + cur.ref); if (cl) cl.innerHTML = custLine(cur);
        maps[cur.ref].setDest(cur.cust ? cur.cust.lat : null, cur.cust ? cur.cust.lng : null, cur.cust && cur.cust.acc);
      } else draw();
      lastSig = sig; syncChannels(); syncGps();
    });
  }
  function draw() {
    var box = $('list'), act = orders.filter(function (o) { return !o.done; }), done = orders.filter(function (o) { return o.done; });
    Object.keys(maps).forEach(function (k) { if (!act.some(function (o) { return o.ref === k && open === k; })) { maps[k].destroy(); delete maps[k]; } });
    if (!act.length && !done.length) { box.innerHTML = '<div class="card pad" style="text-align:center;padding:36px 20px"><div style="font-size:42px">🛵</div><h2 style="font-size:24px;margin-top:8px">No deliveries yet</h2><p style="color:#6B5A45;margin-top:6px">When the store assigns you an order it appears here with a sound.</p></div>'; return; }
    var html = act.map(function (o) {
      var sg = stage(o), unread = (o.messages || []).filter(function (m) { return m.unread; }).length, isOpen = open === o.ref;
      return '<article class="card ocard" data-ref="' + esc(o.ref) + '">' +
        '<div class="pad hd" data-tog="' + esc(o.ref) + '" role="button" tabindex="0" aria-expanded="' + isOpen + '"><div><div style="font-size:12px;font-weight:800;letter-spacing:.08em;color:#6B5A45">' + esc(o.ref) + '</div><h2 style="font-size:22px">' + esc(o.customer) + '</h2><div style="font-size:14px;color:#4A3B2C">' + esc(o.address) + '</div></div>' +
        '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px"><span class="chip ' + sg[1] + '">' + sg[0] + '</span>' + (o.collect ? '<span class="chip" style="background:#FDE1DE;color:#A3341C">COLLECT ' + peso(o.collect) + '</span>' : '<span class="chip st-ready">PAID</span>') + (unread ? '<span class="chip st-here">💬 ' + unread + ' NEW</span>' : '') + '</div></div>' +
        (isOpen ? detail(o) : '') + '</article>';
    }).join('');
    if (done.length) html += '<div class="card pad"><h3 style="font-size:18px;margin-bottom:8px">Delivered today</h3>' + done.map(function (o) { return '<div style="display:flex;justify-content:space-between;font-size:14px;padding:6px 0;border-top:1px solid #F0E8D8"><span>' + esc(o.ref) + ' · ' + esc(o.customer) + '</span><span>' + (o.delivered_at ? new Date(o.delivered_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '') + (o.cod_collected ? ' · cash ' + peso(o.total) : '') + '</span></div>'; }).join('') + '</div>';
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-tog]'), function (el) {
      var go = function () { open = open === el.dataset.tog ? null : el.dataset.tog; history.replaceState(null, '', open ? '#' + open : '#'); draw(); if (open) setTimeout(function () { var c = box.querySelector('[data-ref="' + open + '"]'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50); };
      el.addEventListener('click', go); el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    var o = act.filter(function (x) { return x.ref === open; })[0]; if (o) wire(o);
  }
  function custLine(o) {
    if (o.cust) return '<div class="banner b-info">📍 Customer shared their exact GPS location · ' + esc(TBBMap.ago(o.cust.at)) + (o.cust.acc ? ' · ±' + Math.round(o.cust.acc) + ' m' : '') + '</div>';
    var why = { declined: 'The customer chose not to share GPS.', stopped: 'The customer stopped sharing GPS.', blocked: 'Location is blocked on the customer’s phone.' }[o.sharing] || 'The customer hasn’t shared GPS yet.';
    return '<div class="banner b-warn">' + why + ' LOCATE will use the typed address — call or chat if unsure.</div>';
  }
  function detail(o) {
    var items = (o.items || []).map(function (l) { return '<div>' + l.qty + ' × ' + esc(l.name) + (l.size ? ' <span style="color:#6B5A45">' + esc(l.size) + '</span>' : '') + '</div>'; }).join('');
    var act = '';
    if (!o.out_at) act = o.status === 'ready' ? '<button class="btn b-main" data-act="start" style="width:100%">🛵 PICKED UP · START DELIVERY</button>' : '<div class="banner b-warn">Wait for the store to mark this order ready, then pick it up.</div>';
    else {
      act = (o.arrived_at ? '' : '<button class="btn b-line" data-act="arrived" style="width:100%">📍 I’VE ARRIVED</button>') +
        (o.collect ? '<label style="display:flex;gap:10px;align-items:center;font-weight:700;padding:6px 2px"><input type="checkbox" id="cod-' + esc(o.ref) + '" style="width:24px;height:24px;accent-color:#3F8A2C"> I collected ' + peso(o.collect) + ' cash</label>' : '') +
        '<button class="btn b-ok" data-act="delivered" style="width:100%">✓ DELIVERED</button>';
    }
    return '<div style="border-top:1px solid #F0E8D8">' +
      '<div class="map" id="map-' + esc(o.ref) + '" role="region" aria-label="Delivery map"></div>' +
      '<div class="pad" style="display:flex;flex-direction:column;gap:12px">' +
      '<button class="btn locate" data-act="locate">📍 LOCATE CUSTOMER</button>' +
      '<div id="cl-' + esc(o.ref) + '">' + custLine(o) + '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><button class="btn b-main" data-act="call">📞 CALL IN APP</button><a class="btn b-line" href="tel:' + esc(o.phone) + '">☎ ' + esc(o.phone) + '</a></div>' +
      '<dl class="kv"><dt>Address</dt><dd>' + esc(o.address) + '</dd>' + (o.landmark ? '<dt>Landmark</dt><dd>' + esc(o.landmark) + '</dd>' : '') + (o.notes ? '<dt>Notes</dt><dd>' + esc(o.notes) + '</dd>' : '') + '<dt>Items</dt><dd>' + items + '</dd><dt>Total</dt><dd><strong>' + peso(o.total) + '</strong>' + (o.delivery_fee ? ' (incl. ' + peso(o.delivery_fee) + ' delivery)' : '') + ' · ' + (o.collect ? '<strong style="color:#A3341C">collect cash</strong>' : 'already paid') + '</dd></dl>' +
      act +
      '<section aria-label="Chat with customer" style="border-top:1px solid #F0E8D8;padding-top:12px;display:flex;flex-direction:column;gap:8px"><h3 style="font-size:18px">Chat with ' + esc(String(o.customer).split(' ')[0]) + '</h3><div class="msgs" id="msgs-' + esc(o.ref) + '" aria-live="polite"></div>' +
      '<form class="chatf" data-chat="' + esc(o.ref) + '"><input maxlength="1000" placeholder="Message…" aria-label="Message to customer" enterkeyhint="send"><button class="btn b-main" type="submit" style="min-height:48px">SEND</button></form>' +
      '<div class="chips" style="display:flex;gap:6px;flex-wrap:wrap">' + ['I’m on my way 🛵', 'I’m outside', 'Can you come out?', 'I can’t find the address — please call'].map(function (q) { return '<button type="button" class="btn b-soft" data-quick="' + esc(q) + '" style="min-height:36px;font-size:12px;letter-spacing:.02em;text-transform:none">' + esc(q) + '</button>'; }).join('') + '</div></section>' +
      '</div></div>';
  }
  function drawMsgs(o) {
    var box = $('msgs-' + o.ref); if (!box) return;
    box.innerHTML = (o.messages || []).length ? o.messages.map(function (m) { return '<div class="m ' + (m.from === 'rider' ? 'me' : 'them') + '">' + esc(m.body) + '<small>' + new Date(m.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + (m.from === 'rider' ? (m.seen ? ' · ✓✓ Seen' : ' · ✓ Sent') : '') + '</small></div>'; }).join('') : '<p style="color:#6B5A45;font-size:13px">No messages yet.</p>';
    box.scrollTop = box.scrollHeight;
    if ((o.messages || []).some(function (m) { return m.unread; })) api('read', { ref: o.ref }).then(function () { o.messages.forEach(function (m) { m.unread = false; }); });
  }
  function wire(o) {
    var card = document.querySelector('[data-ref="' + o.ref + '"]'); if (!card) return;
    // map
    var el = $('map-' + o.ref);
    if (el && !maps[o.ref]) { maps[o.ref] = TBBMap.create(el); }
    else if (el && maps[o.ref] && maps[o.ref].map.getContainer() !== el) { maps[o.ref].destroy(); maps[o.ref] = TBBMap.create(el); }
    var m = maps[o.ref];
    if (m) { m.setDest(o.cust ? o.cust.lat : null, o.cust ? o.cust.lng : null, o.cust && o.cust.acc, 'Customer location'); if (myPos) m.setRider(myPos.lat, myPos.lng); m.invalidate(); }
    drawMsgs(o);
    card.querySelectorAll('[data-act]').forEach(function (b) { b.onclick = function () { act(o, b.dataset.act, b); }; });
    var f = card.querySelector('[data-chat]');
    f.onsubmit = function (e) { e.preventDefault(); var i = f.querySelector('input'); sendMsg(o, i.value, f); };
    card.querySelectorAll('[data-quick]').forEach(function (b) { b.onclick = function () { sendMsg(o, b.dataset.quick, f); }; });
  }
  function sendMsg(o, text, f) {
    text = String(text || '').trim(); if (!text) return;
    var btn = f.querySelector('button'); btn.disabled = true;
    api('message', { ref: o.ref, body: text }).then(function (r) {
      btn.disabled = false;
      if (r.error) return toast(r.error, true);
      f.querySelector('input').value = '';
      o.messages = (o.messages || []).concat([{ from: 'rider', body: text, at: new Date().toISOString(), seen: false }]); drawMsgs(o);
      ping(o, 'chat');
    }).catch(function () { btn.disabled = false; toast('No connection — message not sent.', true); });
  }
  function act(o, a, btn) {
    if (a === 'locate') {
      btn.disabled = true; btn.textContent = 'LOCATING…';
      // open the window first (pop-up blockers), then point it at the destination
      var w = window.open('about:blank', '_blank');
      api('locate', { ref: o.ref }).then(function (r) {
        btn.disabled = false; btn.textContent = '📍 LOCATE CUSTOMER';
        if (r.error) { if (w) w.close(); return toast(r.error, true); }
        var url = r.cust ? TBBMap.navUrl(r.cust.lat, r.cust.lng) : 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent([r.address, r.landmark].filter(Boolean).join(', ')) + '&travelmode=driving&dir_action=navigate';
        if (r.cust) { o.cust = r.cust; var c = $('cl-' + o.ref); if (c) c.innerHTML = custLine(o); if (maps[o.ref]) maps[o.ref].setDest(r.cust.lat, r.cust.lng, r.cust.acc); }
        else toast('No GPS from the customer — navigating to the typed address.', true);
        if (w) w.location.href = url; else location.href = url;
      }).catch(function () { if (w) w.close(); btn.disabled = false; btn.textContent = '📍 LOCATE CUSTOMER'; toast('No connection. Try again.', true); });
      return;
    }
    if (a === 'call') { var c = calls[o.ref]; if (!c) return toast('Connecting… try again in a moment.', true); if (!c.supported) { location.href = 'tel:' + o.phone; return; } c.call(); return; }
    var extra = { ref: o.ref };
    if (a === 'delivered') {
      if (o.collect) { var ck = $('cod-' + o.ref); if (!ck || !ck.checked) return toast('Collect ' + peso(o.collect) + ' and tick the box first.', true); extra.cash_collected = true; }
      if (!window.confirm('Mark ' + o.ref + ' as delivered? Location sharing stops.')) return;
    }
    if (a === 'start') ensureGps();
    btn.disabled = true;
    api(a, extra).then(function (r) {
      btn.disabled = false;
      if (r.error) return toast(r.error, true);
      toast(a === 'start' ? 'On the way! The customer can follow you live.' : a === 'arrived' ? 'Customer notified that you’re here.' : 'Delivered ✓ Thank you!');
      ping(o, 'status'); if (a === 'delivered') open = null;
      load(true);
    });
  }

  /* ---------- realtime: per-delivery channel (live location to customer, calls) + DB changes ---------- */
  function ping(o, what) { var c = chans[o.ref]; if (c) try { c.send({ type: 'broadcast', event: 'ping', payload: { what: what } }); } catch (e) {} }
  function syncChannels() {
    var act = orders.filter(function (o) { return !o.done && o.track_key; });
    Object.keys(chans).forEach(function (ref) { if (!act.some(function (o) { return o.ref === ref; })) { sb.removeChannel(chans[ref]); delete chans[ref]; delete calls[ref]; } });
    act.forEach(function (o) {
      if (chans[o.ref]) return;
      var ch = sb.channel('trk:' + o.track_key, { config: { broadcast: { self: false } } });
      calls[o.ref] = TBBCall.create({ channel: ch, me: 'rider', myName: prof && prof.name ? prof.name.split(' ')[0] : 'Your rider', them: { name: String(o.customer).split(' ')[0], phone: o.phone }, log: function (kind, secs) { api('call', { ref: o.ref, kind: kind, secs: secs }); } });
      ch.on('broadcast', { event: 'ping' }, function () { load(true); });
      ch.subscribe();
      chans[o.ref] = ch;
    });
  }
  function live() {
    if (rt) return;
    rt = sb.channel('rider-' + me.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_tracks', filter: 'rider_id=eq.' + me.id }, function (p) {
        var t = p.new || {}, o = orders.filter(function (x) { return x.track_key === t.track_key; })[0];
        if (!o) { load(true); return; } // a new assignment
        var had = o.cust;
        o.sharing = t.cust_sharing;
        o.cust = t.cust_lat != null ? { lat: t.cust_lat, lng: t.cust_lng, acc: t.cust_acc, at: t.cust_at } : null;
        var c = $('cl-' + o.ref); if (c) c.innerHTML = custLine(o) + (had && o.cust && TBBMap.metres(had.lat, had.lng, o.cust.lat, o.cust.lng) > 30 ? '<div class="banner b-warn" style="margin-top:8px">The customer moved their pin — tap LOCATE CUSTOMER again to update navigation.</div>' : '');
        if (maps[o.ref]) maps[o.ref].setDest(o.cust ? o.cust.lat : null, o.cust ? o.cust.lng : null, o.cust && o.cust.acc);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_messages', filter: 'channel=eq.rider' }, function (p) {
        var m = p.new || {}; if (m.sender !== 'customer') return;
        var o = orders.filter(function (x) { return x.id === m.order_id; })[0]; if (!o) return;
        o.messages = (o.messages || []).concat([{ from: 'customer', body: m.body, at: m.created_at, unread: open !== o.ref }]);
        ding('msg'); if (open === o.ref) drawMsgs(o); else { toast('💬 ' + String(o.customer).split(' ')[0] + ': ' + m.body.slice(0, 60)); draw(); }
      })
      .subscribe(function (s) { if (s === 'SUBSCRIBED') load(true); });
  }
  window.addEventListener('online', function () { $('net-banner').hidden = true; load(true); flushPos(true); });
  window.addEventListener('offline', function () { $('net-banner').hidden = false; });

  /* ---------- GPS: only while at least one delivery is on the way ---------- */
  function onTheWay() { return orders.filter(function (o) { return !o.done && o.out_at; }); }
  function pill(t, cls) { var p = $('gps-pill'); p.textContent = t; p.className = 'pill ' + cls; }
  function ensureGps() {
    if (!navigator.geolocation) { pill('📍 NO GPS', 'p-bad'); toast('This phone/browser has no GPS access. Customers will see the store map only.', true); return; }
    if (watchId != null) return;
    pill('📍 STARTING…', 'p-warn');
    watchId = navigator.geolocation.watchPosition(function (pos) {
      myPos = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, heading: pos.coords.heading, speed: pos.coords.speed };
      Object.keys(maps).forEach(function (k) { maps[k].setRider(myPos.lat, myPos.lng); });
      pill('📍 SHARING LIVE', 'p-on'); flushPos(false);
    }, function (err) {
      if (err.code === 1) { pill('📍 GPS BLOCKED', 'p-bad'); toast('Location is blocked. Allow location for this site in your browser settings so customers can follow you.', true); stopGps(); }
      else pill('📍 WEAK GPS', 'p-warn');
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (w) { wake = w; }).catch(function () {}); } catch (e) {}
  }
  function flushPos(force) {
    if (!myPos) return; var list = onTheWay(); if (!list.length) return;
    var now = Date.now(), moved = lastFix ? TBBMap.metres(lastFix.lat, lastFix.lng, myPos.lat, myPos.lng) : 999;
    if (!force && now - lastSent < 4000 && moved < 15) return;
    lastSent = now; lastFix = { lat: myPos.lat, lng: myPos.lng };
    var row = { rider_lat: myPos.lat, rider_lng: myPos.lng, rider_acc: myPos.acc, rider_heading: myPos.heading, rider_speed: myPos.speed };
    list.forEach(function (o) {
      var c = chans[o.ref]; if (c) try { c.send({ type: 'broadcast', event: 'loc', payload: { lat: myPos.lat, lng: myPos.lng, acc: myPos.acc, heading: myPos.heading, at: new Date().toISOString() } }); } catch (e) {}
    });
    // store it too, so a customer who opens the page later (or the store) sees the last real position
    sb.from('delivery_tracks').update(row).in('track_key', list.map(function (o) { return o.track_key; })).then(function (r) { if (r.error) console.warn('position', r.error.message); });
  }
  function stopGps() { if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; } if (wake) { try { wake.release(); } catch (e) {} wake = null; } pill('📍 GPS OFF', 'p-off'); }
  function syncGps() { var n = onTheWay().map(function (o) { return o.ref; }).join(','); if (n) { ensureGps(); if (n !== syncGps.k) flushPos(true); } else if (watchId != null) stopGps(); syncGps.k = n; }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && onTheWay().length) { try { if (navigator.wakeLock && !wake) navigator.wakeLock.request('screen').then(function (w) { wake = w; }).catch(function () {}); } catch (e) {} flushPos(true); } });

  /* ---------- push alerts for riders ---------- */
  function b64(s) { var p = s.replace(/-/g, '+').replace(/_/g, '/'); var b = atob(p + '==='.slice((p.length + 3) % 4)); return Uint8Array.from(b, function (c) { return c.charCodeAt(0); }); }
  function alertsCard() {
    var ok = 'serviceWorker' in navigator && 'PushManager' in window && window.Notification && prof && prof.vapid;
    $('alerts-card').hidden = !ok || Notification.permission === 'granted';
    if (ok && Notification.permission === 'granted') subscribe(true);
  }
  function subscribe(silent) {
    navigator.serviceWorker.register('sw.js').then(function (reg) { return navigator.serviceWorker.ready.then(function () { return reg; }); }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(prof.vapid) }); });
    }).then(function (sub) { return api('push_subscribe', { sub: sub.toJSON() }); }).then(function (r) { if (!silent) toast(r && r.ok ? 'Alerts on ✓' : (r && r.error) || 'Couldn’t turn on alerts.', !(r && r.ok)); $('alerts-card').hidden = true; })
      .catch(function () { if (!silent) toast('Couldn’t turn on alerts on this phone.', true); });
  }
  $('alerts-on').addEventListener('click', function () { Notification.requestPermission().then(function (p) { if (p === 'granted') subscribe(false); else toast('Notifications are blocked for this site.', true); }); });

  boot();
})();
