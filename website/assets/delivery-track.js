/* Customer side of delivery: location permission + sharing, live rider map, rider call and chat target.
   Location is read only after the customer taps "Allow", only for this order, and stops when the delivery ends.
   The rider's position arrives live on the order's private realtime channel; the order page poll is the fallback. */
(function () {
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var ref, token, o = null, map = null, watch = null, lastSent = null, myLoc = null, rt = null, ch = null, chKey = null, call = null, rLoc = null, seenTimer = null, libs = null, permWatch = false, sendTo = 'rider';
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
  function post(body) { body.ref = ref; body.token = token; return T.post('order-status', body); }
  function load(src, css) {
    return new Promise(function (res, rej) {
      if (css) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = src; l.onload = res; l.onerror = rej; document.head.appendChild(l); return; }
      var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
  }
  function needLibs() {
    if (!libs) libs = Promise.all([load('assets/leaflet/leaflet.css?v=1.9.4', true), load('assets/leaflet/leaflet.js?v=1.9.4')])
      .then(function () { return Promise.all([load('assets/tbbmap.js?v=202612100100'), load('assets/tbbcall.js?v=202612100100'), window.supabase ? null : load('assets/supabase-2.45.4.js?v=202612071640')]); });
    return libs;
  }

  /* ---------- location sharing ---------- */
  function locUi() {
    var st = o.delivery.sharing, box = $('dlv-loc'), perm = $('dlv-perm'), pref = ls('tbb_loc_' + ref);
    var ended = o.delivery.ended;
    perm.hidden = ended || st === 'sharing' || !!pref || !navigator.geolocation;
    box.hidden = ended || (!pref && st !== 'sharing' && st !== 'blocked');
    if (ended) return;
    var btn = function (id, txt, dark) { return '<button type="button" id="' + id + '" class="btn" style="border:0;cursor:pointer;min-height:40px;padding:0 14px;font-size:12px;' + (dark ? 'background:#182D09;color:#F5EEDF' : 'background:#FFFFFF;color:#182D09;box-shadow:inset 0 0 0 1px #CDBF9F') + '">' + txt + '</button>'; };
    if (st === 'sharing' && watch != null) {
      box.style.background = '#E4F2DC'; box.style.color = '#2B6A1F';
      box.innerHTML = '<span><strong>📍 Sharing your location with your rider</strong><br><span style="font-size:12.5px">Updated ' + TBBMapAgo(o.delivery.shared_at || (myLoc && myLoc.at)) + (myLoc && myLoc.acc ? ' · accurate to ±' + Math.round(myLoc.acc) + ' m' : '') + '</span></span><span style="display:flex;gap:6px">' + btn('dlv-upd', 'UPDATE', true) + btn('dlv-stop', 'STOP SHARING') + '</span>';
    } else if (st === 'blocked' || pref === 'blocked') {
      box.style.background = '#FDE1DE'; box.style.color = '#8A2A14';
      var ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      box.innerHTML = '<span><strong>📍 Location is blocked for this site</strong><br><span style="font-size:12.5px">' + (ios ? 'On iPhone: Settings → Privacy & Security → Location Services → Safari Websites → “While Using the App”. Then tap Try again.' : 'Tap the lock or ⓘ icon next to the web address → Permissions (Site settings) → Location → Allow. Then tap Try again.') + ' Your rider can still use your typed address.</span></span>' + btn('dlv-retry', 'TRY AGAIN', true);
    } else {
      box.style.background = '#F5EEDF'; box.style.color = '#4A3B2C';
      box.innerHTML = '<span>' + (pref === 'dismissed' ? 'You closed the location prompt.' : st === 'stopped' ? 'You stopped sharing your location.' : 'Location not shared.') + ' Your rider will use your typed address.</span>' + btn('dlv-share', '📍 SHARE MY LOCATION', true);
    }
    var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
    on('dlv-upd', function () { grab(true); }); on('dlv-stop', stopSharing); on('dlv-retry', allow); on('dlv-share', allow);
  }
  function TBBMapAgo(iso) { return window.TBBMap ? TBBMap.ago(iso) : 'just now'; }
  function send(pos, force) {
    var c = pos.coords; myLoc = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, at: new Date().toISOString() };
    if (map) map.setDest(myLoc.lat, myLoc.lng, myLoc.acc, 'Your location');
    var moved = lastSent && window.TBBMap ? TBBMap.metres(lastSent.lat, lastSent.lng, myLoc.lat, myLoc.lng) : 999;
    if (!force && lastSent && (Date.now() - lastSent.t < 15000 || (moved < 25 && Date.now() - lastSent.t < 60000))) return;
    lastSent = { lat: myLoc.lat, lng: myLoc.lng, t: Date.now() };
    post({ action: 'location', lat: myLoc.lat, lng: myLoc.lng, acc: myLoc.acc }).then(function (r) {
      if (r && r.error) { stopWatch(); return; }
      o.delivery.sharing = 'sharing'; o.delivery.shared_at = myLoc.at; ls('tbb_loc_' + ref, 'on'); locUi();
      if (ch) try { ch.send({ type: 'broadcast', event: 'ping', payload: { what: 'cust_loc' } }); } catch (e) {}
    }).catch(function () { /* offline: the next fix retries */ lastSent = null; });
  }
  function failed(err) {
    if (err && err.code === 1) {
      var mark = function (st) {
        stopWatch(); ls('tbb_loc_' + ref, st);
        if (st === 'blocked') post({ action: 'location_status', status: 'blocked' }).catch(function () {});
        o.delivery.sharing = st === 'blocked' ? 'blocked' : o.delivery.sharing; locUi();
      };
      // Chrome reports a dismissed prompt as "denied" while the permission is still "prompt".
      if (navigator.permissions && navigator.permissions.query) navigator.permissions.query({ name: 'geolocation' }).then(function (p) { mark(p.state === 'denied' ? 'blocked' : 'dismissed'); }).catch(function () { mark('blocked'); });
      else mark('blocked');
    } else {
      var box = $('dlv-loc'); box.hidden = false; box.style.background = '#FFF1C9'; box.style.color = '#7A5200';
      box.innerHTML = '<span>We couldn’t get a GPS fix yet (weak signal or indoors). We’ll keep trying.</span>';
    }
  }
  function grab(force) { navigator.geolocation.getCurrentPosition(function (p) { send(p, force); }, failed, { enableHighAccuracy: true, timeout: 20000, maximumAge: force ? 0 : 30000 }); }
  function startWatch() {
    if (watch != null || !navigator.geolocation) return;
    watch = navigator.geolocation.watchPosition(function (p) { send(p, false); }, failed, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
    watchPerm();
  }
  function stopWatch() { if (watch != null) { navigator.geolocation.clearWatch(watch); watch = null; } }
  function allow() { // only ever called from a tap on "Allow" / "Share my location"
    if (!navigator.geolocation) return;
    ls('tbb_loc_' + ref, 'on'); $('dlv-perm').hidden = true;
    var box = $('dlv-loc'); box.hidden = false; box.style.background = '#F5EEDF'; box.style.color = '#4A3B2C'; box.innerHTML = '<span>Getting your location…</span>';
    navigator.geolocation.getCurrentPosition(function (p) { lastSent = null; send(p, true); startWatch(); }, failed, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  }
  function later() { ls('tbb_loc_' + ref, 'later'); post({ action: 'location_status', status: 'declined' }).catch(function () {}); o.delivery.sharing = 'declined'; locUi(); }
  function stopSharing() { stopWatch(); ls('tbb_loc_' + ref, 'later'); post({ action: 'location_status', status: 'stopped' }).catch(function () {}); o.delivery.sharing = 'stopped'; myLoc = null; if (map) map.setDest(null); locUi(); }
  function watchPerm() { // permission revoked in device settings while sharing
    if (permWatch || !navigator.permissions || !navigator.permissions.query) return; permWatch = true;
    navigator.permissions.query({ name: 'geolocation' }).then(function (p) { p.onchange = function () { if (p.state === 'denied') failed({ code: 1 }); else if (p.state === 'granted' && ls('tbb_loc_' + ref) === 'blocked') allow(); }; }).catch(function () {});
  }
  function resume() { // reopen the page: continue only if they said yes before and the browser still allows it
    if (ls('tbb_loc_' + ref) !== 'on' || watch != null || !navigator.geolocation) return;
    if (navigator.permissions && navigator.permissions.query) navigator.permissions.query({ name: 'geolocation' }).then(function (p) { if (p.state === 'granted') startWatch(); else if (p.state === 'denied') failed({ code: 1 }); }).catch(function () {});
  }

  /* ---------- live rider position + calls ---------- */
  function realtime() {
    var key = o.delivery.track_key;
    if (!key || key === chKey || !window.supabase) return;
    if (ch && rt) { try { rt.removeChannel(ch); } catch (e) {} }
    rt = rt || window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'tbb-cust-rt' } });
    chKey = key;
    ch = rt.channel('trk:' + key, { config: { broadcast: { self: false } } });
    var r = o.delivery.rider || {};
    call = TBBCall.create({ channel: ch, me: 'customer', myName: o.name, them: { name: r.name || 'Your rider', phone: r.phone }, log: function (kind, secs) { post({ action: 'call', kind: kind, secs: secs }).catch(function () {}); } });
    ch.on('broadcast', { event: 'loc' }, function (m) { var p = m.payload || {}; if (p.lat == null) return; rLoc = { lat: p.lat, lng: p.lng, at: p.at || new Date().toISOString() }; drawRider(); });
    ch.on('broadcast', { event: 'ping' }, function () { if (window.TBBOrderPoll) window.TBBOrderPoll(); });
    ch.subscribe();
  }
  function drawRider() {
    if (!map || !rLoc) return;
    var age = (Date.now() - new Date(rLoc.at).getTime()) / 1000, stale = age > 60;
    map.setRider(rLoc.lat, rLoc.lng, stale);
    var seen = $('dlv-seen'); seen.hidden = false;
    seen.textContent = stale ? '⚠ Last seen ' + TBBMap.ago(rLoc.at) + ' — rider’s signal may be weak' : '● Live · updated ' + TBBMap.ago(rLoc.at);
    seen.style.color = stale ? '#8A5A00' : '#2B6A1F';
    var d = myLoc ? TBBMap.metres(rLoc.lat, rLoc.lng, myLoc.lat, myLoc.lng) : o.delivery.distance_m;
    headline(d);
  }
  function headline(dist) {
    var d = o.delivery, r = d.rider || {}, t = $('dlv-title'), s = $('dlv-sub');
    if (o.status === 'cancelled') { t.textContent = 'Delivery cancelled'; s.textContent = ''; return; }
    if (d.delivered_at) { t.textContent = 'Delivered ✓'; s.textContent = 'At ' + new Date(d.delivered_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + '. Enjoy!'; return; }
    if (d.arrived_at) { t.textContent = (r.name || 'Your rider') + ' is here'; s.textContent = 'Your rider has arrived at your location.'; return; }
    if (d.out_at) { t.textContent = (dist != null && dist <= 300 ? 'Arriving soon' : 'On the way') + (dist != null ? ' · ' + TBBMap.fmtDist(dist) + ' away' : ''); var bk = [r.color, r.model].filter(Boolean).join(' ') || r.vehicle; s.textContent = (r.name || 'Your rider') + (bk ? ' · ' + bk : '') + (dist == null ? ' · share your location to see the distance' : ''); return; }
    if (r.name) { t.textContent = 'Rider assigned: ' + r.name; s.textContent = (r.vehicle ? r.vehicle + ' · ' : '') + (o.status === 'ready' ? 'Picking up your order now.' : 'Will pick up your order when it’s ready.'); return; }
    t.textContent = o.status === 'ready' ? 'Waiting for a rider' : 'Delivery'; s.textContent = 'To: ' + (d.address || '') + (d.landmark ? ' (' + d.landmark + ')' : '');
  }

  function starText(avg, n) { return avg ? '★ ' + Number(avg).toFixed(1) + ' (' + n + ')' : ''; }
  function riderCard(r, on) {
    var c = $('dlv-card'); if (!c) return;
    c.hidden = !on; if (!on) return;
    $('dlv-rname').textContent = r.name || 'Your rider';
    $('dlv-stars').textContent = starText(r.stars, r.ratings || 0);
    var bike = [r.color, r.model].filter(Boolean).join(' ') || r.vehicle || '';
    $('dlv-bike').textContent = bike ? '🛵 ' + bike : '';
    $('dlv-plate').hidden = !r.plate; $('dlv-plate').textContent = r.plate || '';
    var img = $('dlv-photo');
    if (r.photo) { if (img.dataset.src !== r.photo.split('?')[0]) { img.dataset.src = r.photo.split('?')[0]; img.src = r.photo; } img.hidden = false; $('dlv-noph').hidden = true; img.alt = 'Photo of ' + (r.name || 'your rider'); }
    else { img.hidden = true; $('dlv-noph').hidden = false; }
  }
  var pick = 0, rateBusy = false;
  function rateUi(d, r) {
    var box = $('dlv-rate'), done = $('dlv-rated'); if (!box) return;
    if (d.my_rating) { box.hidden = true; done.hidden = false; done.textContent = 'You rated ' + (r.name || 'your rider') + ' ' + '★★★★★'.slice(0, d.my_rating) + '. Thank you!'; return; }
    done.hidden = true; box.hidden = !d.can_rate; if (!d.can_rate) return;
    $('dlv-rate-h').textContent = 'Rate ' + (r.name || 'your rider');
    var wrap = $('dlv-rate-stars');
    if (!wrap.childNodes.length) for (var i = 1; i <= 5; i++) (function (n) {
      var b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', n + (n === 1 ? ' star' : ' stars'));
      b.style.cssText = 'border:0;background:none;cursor:pointer;font-size:32px;line-height:1;padding:2px;color:#CDBF9F';
      b.textContent = '★'; b.onclick = function () { pick = n; paint(); }; wrap.appendChild(b);
    })(i);
    paint();
    $('dlv-rate-send').onclick = sendRating;
  }
  function paint() {
    Array.prototype.forEach.call($('dlv-rate-stars').childNodes, function (b, i) { b.style.color = i < pick ? '#E0A526' : '#CDBF9F'; b.setAttribute('aria-checked', String(i + 1 === pick)); });
    $('dlv-rate-send').disabled = !pick || rateBusy;
  }
  function sendRating() {
    if (!pick || rateBusy) return; rateBusy = true; paint(); $('dlv-rate-msg').textContent = 'Sending…';
    post({ action: 'rate_rider', stars: pick, comment: $('dlv-rate-note').value.trim() }).then(function (j) {
      rateBusy = false;
      if (j._status >= 400 && !/already/i.test(j.error || '')) { $('dlv-rate-msg').textContent = j.error || 'Could not send. Try again.'; paint(); return; }
      o.delivery.my_rating = pick; o.delivery.can_rate = false; rateUi(o.delivery, o.delivery.rider || {});
    }).catch(function () { rateBusy = false; $('dlv-rate-msg').textContent = 'No connection. Try again.'; paint(); });
  }
  function update(order, r, t) {
    o = order; ref = r; token = t;
    var d = o.delivery; if (!d) return;
    $('dlv').hidden = false;
    $('dlv-allow').onclick = allow; $('dlv-later').onclick = later;
    if (d.ended) { stopWatch(); if (o.status === 'completed') ls('tbb_loc_' + ref, null); }
    locUi(); if (!d.ended) resume();
    headline(d.distance_m);
    var r2 = d.rider || {};
    var riderOn = !!(r2.name && !d.ended);
    $('dlv-rider').hidden = !riderOn;
    if (riderOn) { $('dlv-tel').href = r2.phone ? 'tel:' + r2.phone : '#'; $('dlv-tel').hidden = !r2.phone; $('dlv-call').onclick = function () { if (call && call.supported) call.call(); else if (r2.phone) location.href = 'tel:' + r2.phone; }; $('dlv-chat').onclick = function () { setTo('rider'); }; }
    riderCard(r2, riderOn); rateUi(d, r2);
    // chat target switch
    $('chat-to').hidden = !riderOn; if (!riderOn && sendTo === 'rider') sendTo = 'store';
    $('chat-title').textContent = riderOn ? 'Messages' : 'Talk to the store'; $('chat-hint').hidden = riderOn;
    Array.prototype.forEach.call(document.querySelectorAll('#chat-to [data-to]'), function (b) { b.setAttribute('aria-checked', String(b.dataset.to === sendTo)); b.onclick = function () { setTo(b.dataset.to); }; });
    $('o-msg').placeholder = riderOn && sendTo === 'rider' ? 'Message ' + (r2.name || 'your rider') + '…' : 'Ask the store about your order…';
    // map: shown once there's something real to show
    var showMap = !d.ended && (d.out_at || myLoc || d.sharing === 'sharing');
    $('dlv-mapwrap').hidden = !showMap;
    if (showMap || riderOn) needLibs().then(function () {
      if (showMap && !map) { map = TBBMap.create($('dlv-map')); $('dlv-recenter').onclick = function () { map.recenter(); }; if (d.store) map.setStore(d.store.lat, d.store.lng); if (myLoc) map.setDest(myLoc.lat, myLoc.lng, myLoc.acc, 'Your location'); }
      if (map) map.invalidate();
      if (d.rider_loc && (!rLoc || new Date(d.rider_loc.at) > new Date(rLoc.at))) rLoc = { lat: d.rider_loc.lat, lng: d.rider_loc.lng, at: d.rider_loc.at };
      if (!d.out_at) rLoc = null;
      if (rLoc) drawRider(); else if (map) { map.setRider(null); $('dlv-seen').hidden = true; }
      if (riderOn) realtime();
      clearInterval(seenTimer); seenTimer = setInterval(function () { if (rLoc) drawRider(); }, 5000);
    }).catch(function () { $('dlv-mapwrap').hidden = true; });
    if (d.ended && ch && rt) { try { rt.removeChannel(ch); } catch (e) {} ch = null; chKey = null; }
  }
  function setTo(t) {
    sendTo = t;
    Array.prototype.forEach.call(document.querySelectorAll('#chat-to [data-to]'), function (b) { b.setAttribute('aria-checked', String(b.dataset.to === t)); });
    var r2 = o && o.delivery && o.delivery.rider || {};
    $('o-msg').placeholder = t === 'rider' ? 'Message ' + (r2.name || 'your rider') + '…' : 'Ask the store about your order…';
  }
  window.addEventListener('online', function () { if (window.TBBOrderPoll) window.TBBOrderPoll(); if (watch != null) lastSent = null; });
  window.TBBDelivery = {
    update: update,
    channel: function () { return o && o.delivery && o.delivery.rider && !o.delivery.ended ? sendTo : 'store'; },
    ping: function () { if (ch) try { ch.send({ type: 'broadcast', event: 'ping', payload: { what: 'chat' } }); } catch (e) {} },
    live: function () { return !!ch; },
    riderHere: function () { return !!(o && o.delivery && o.delivery.arrived_at && !o.delivery.delivered_at); },
  };
  if (location.hash === '#call') setTimeout(function () { var el = $('dlv'); if (el) el.scrollIntoView({ behavior: 'smooth' }); }, 800);
})();
