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
      .then(function () { return Promise.all([load('assets/tbbmap.js?v=202612141800'), load('assets/tbbcall.js?v=202612100100'), window.supabase ? null : load('assets/supabase-2.45.4.js?v=202612071640')]); });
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
    var c = pos.coords;
    if (!force && myLoc && c.accuracy > Math.max(60, 2 * (myLoc.acc || 0)) && Date.now() - Date.parse(myLoc.at) < 120000) return; // keep the sharper reading
    myLoc = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, at: new Date().toISOString() };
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
  /* a rider without the app: the store updates the trip, the customer sees the rider's first name and an estimate */
  var off = null, offAt = 0;
  function offCheck() {
    if (!o || !o.delivery || o.delivery.rider || o.delivery.ended || Date.now() - offAt < 15000) return;
    offAt = Date.now();
    fetch(T.SUPABASE_URL + '/rest/v1/rpc/offline_rider_status', { method: 'POST', headers: { apikey: T.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_ref: ref, p_token: token }) })
      .then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) { off = (rows && rows[0]) || null; try { headline(o.delivery.distance_m); } catch (e) {} }).catch(function () {});
  }
  setInterval(function () { if (off && off.out_at && !off.delivered_at) try { headline(o.delivery.distance_m); } catch (e) {} }, 30000);
  function offLine(t, s) {
    if (!off || o.delivery.rider) return false;
    if (off.out_at) {
      var left = Math.round((new Date(off.eta_at) - Date.now()) / 60000), total = Math.max(1, (new Date(off.eta_at) - new Date(off.out_at)) / 60000), pct = Math.max(5, Math.min(100, 100 - left / total * 100));
      t.textContent = off.name + ' is on the way';
      s.innerHTML = (left > 1 ? 'Arriving in about ' + left + ' min' : 'Arriving any minute now') + ' <span style="opacity:.7">(estimate)</span><span style="display:block;height:6px;border-radius:9px;background:rgba(245,238,223,.25);margin-top:6px;overflow:hidden"><span style="display:block;height:100%;width:' + pct + '%;background:#E0A63C;border-radius:9px"></span></span>';
      return true;
    }
    var team = off.name === 'Our store team';
    t.textContent = team ? 'Our store team will deliver your order' : off.name + ' is your rider'; s.textContent = o.status === 'ready' ? (team ? 'Leaving the store soon.' : 'Picking up your order now.') : team ? 'We’ll leave as soon as it’s ready.' : 'Will pick up your order when it’s ready.';
    return true;
  }
  function headline(dist) {
    var d = o.delivery, r = d.rider || {}, t = $('dlv-title'), s = $('dlv-sub');
    offCheck();
    if (o.status === 'cancelled') { t.textContent = 'Delivery cancelled'; s.textContent = ''; return; }
    if (!d.delivered_at && offLine(t, s)) return;
    if (d.delivered_at) { t.textContent = 'Delivered ✓'; s.textContent = 'At ' + new Date(d.delivered_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + '. Enjoy!'; return; }
    if (d.arrived_at) { t.textContent = (r.name || 'Your rider') + ' is here'; s.textContent = 'Your rider has arrived at your location.'; return; }
    if (d.out_at) { t.textContent = (dist != null && dist <= 300 ? 'Arriving soon' : 'On the way') + (dist != null ? ' · ' + TBBMap.fmtDist(dist) + ' away' : ''); s.textContent = (r.name || 'Your rider') + (r.vehicle ? ' · ' + r.vehicle : '') + (dist == null ? ' · share your location to see the distance' : ''); return; }
    var cd = (window.TBBCare && TBBCare.data()) || {};
    if (!r.name && cd.backout) { t.textContent = 'Getting you another rider'; s.textContent = cd.backout.rider + ' can’t continue because of ' + cd.backout.why + '. Your order is safe with the store.'; return; }
    if (r.name && cd.picked_at) { t.textContent = r.name + ' has your order'; s.textContent = 'Picked up from the store. Leaving for you next.'; return; }
    if (r.name && cd.to_store_at) { t.textContent = r.name + ' is going to the store'; s.textContent = o.status === 'ready' ? 'Your order is ready and waiting for pick-up.' : 'We’re still preparing your order.'; return; }
    if (r.name) { t.textContent = r.name + ' is your rider'; s.textContent = (o.status === 'ready' ? 'Picking up your order now.' : 'Will pick up your order when it’s ready.'); return; }
    if (['paid', 'pay_at_counter'].indexOf(o.payment_status) > -1 && o.status !== 'completed') { t.textContent = 'Finding your rider…'; s.textContent = 'Our riders have been alerted. You’ll see who’s bringing your order the moment one accepts.'; return; }
    t.textContent = o.status === 'ready' ? 'Waiting for a rider' : 'Delivery'; s.textContent = 'To: ' + (d.address || '') + (d.landmark ? ' (' + d.landmark + ')' : '');
  }

  var stars = 0;
  function rateUi(d) {
    var box = $('dlv-rate');
    if (d.my_rating) { box.hidden = false; $('dlv-rate-h').textContent = 'Thanks for rating ' + ((d.rider && d.rider.name) || 'your rider') + ' ' + '★'.repeat(d.my_rating); $('dlv-stars').hidden = $('dlv-rate-note').hidden = $('dlv-rate-go').hidden = true; return; }
    box.hidden = !d.can_rate; if (!d.can_rate || $('dlv-stars').childElementCount) return;
    $('dlv-rate-h').textContent = 'How was ' + ((d.rider && d.rider.name) || 'your rider') + '?';
    for (var i = 1; i <= 5; i++) (function (n) {
      var b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', n + ' star' + (n > 1 ? 's' : '')); b.textContent = '☆';
      b.style.cssText = 'width:48px;height:48px;border:0;background:none;font-size:34px;color:#D9A21B;cursor:pointer;line-height:1';
      b.onclick = function () { stars = n; Array.prototype.forEach.call($('dlv-stars').children, function (c, j) { c.textContent = j < n ? '★' : '☆'; c.setAttribute('aria-checked', String(j === n - 1)); }); $('dlv-rate-go').disabled = false; };
      $('dlv-stars').appendChild(b);
    })(i);
    $('dlv-rate-go').onclick = function () {
      if (!stars) return; var go = $('dlv-rate-go'); go.disabled = true;
      post({ action: 'rate', stars: stars, comment: $('dlv-rate-note').value }).then(function (j) { if (j.error && !/already/.test(j.error)) { go.disabled = false; return alert(j.error); } if (window.TBBOrderPoll) window.TBBOrderPoll(); d.my_rating = stars; rateUi(d); })
        .catch(function () { go.disabled = false; });
    };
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
    // rider profile: photo, motorcycle, stars
    $('dlv-prof').hidden = !r2.name;
    if (r2.name) {
      if (r2.photo) $('dlv-prof-img').src = r2.photo; $('dlv-prof-img').alt = 'Photo of ' + r2.name;
      $('dlv-prof-name').textContent = r2.name;
      $('dlv-prof-stars').textContent = r2.ratings ? '★'.repeat(Math.round(r2.rating)) + '☆'.repeat(5 - Math.round(r2.rating)) + ' ' + r2.rating.toFixed(1) + ' (' + r2.ratings + ')' : 'New rider';
      $('dlv-prof-moto').textContent = [r2.model || r2.vehicle, r2.color, r2.plate ? 'Plate ' + r2.plate : null].filter(Boolean).join(' · ');
      if (r2.trips) $('dlv-prof-moto').textContent += ($('dlv-prof-moto').textContent ? ' · ' : '') + r2.trips + ' deliver' + (r2.trips === 1 ? 'y' : 'ies') + ' made';
    }
    // what other customers said about this rider (kind words only; the on-time KPI stays in the back office)
    var revs = (r2.name && r2.reviews) || [];
    $('dlv-revs').hidden = !revs.length;
    if (revs.length) {
      var rv = $('dlv-revs'); rv.textContent = '';
      var h = document.createElement('div'); h.style.cssText = 'font-size:11px;font-weight:800;letter-spacing:.14em;color:#6B5A45'; h.textContent = 'WHAT CUSTOMERS SAY ABOUT ' + String(r2.name).toUpperCase(); rv.appendChild(h);
      revs.forEach(function (x) {
        var q = document.createElement('blockquote'); q.style.cssText = 'margin:0;padding:10px 12px;background:#FBF8F2;border-radius:14px;display:flex;flex-direction:column;gap:4px';
        var st = document.createElement('div'); st.style.cssText = 'font-size:13px;font-weight:700;color:#8A5A00'; st.setAttribute('aria-label', x.stars + ' out of 5 stars'); st.textContent = '★'.repeat(x.stars) + '☆'.repeat(5 - x.stars);
        var c = document.createElement('div'); c.style.cssText = 'font-size:14.5px;color:#2B2116;line-height:1.45'; c.textContent = '“' + x.comment + '”';
        var w = document.createElement('div'); w.style.cssText = 'font-size:12px;color:#6B5A45'; w.textContent = 'Verified delivery · ' + new Date(x.at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
        q.appendChild(st); q.appendChild(c); q.appendChild(w); rv.appendChild(q);
      });
    }
    rateUi(d);
    if (riderOn) { $('dlv-tel').href = r2.phone ? 'tel:' + r2.phone : '#'; $('dlv-tel').hidden = !r2.phone; $('dlv-call').onclick = function () { if (call && call.supported) call.call(); else if (r2.phone) location.href = 'tel:' + r2.phone; }; $('dlv-chat').onclick = function () { setTo('rider'); }; }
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
      if (map && window.TBBRidersNear) { if (riderOn || d.ended || off) TBBRidersNear.detach(map.map); else TBBRidersNear.attach(map.map); } // before a rider accepts: show on-duty riders, anonymous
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
    stop: function () { try { if (watch != null) stopSharing(); } catch (e) {} stopWatch(); },
    update: update,
    channel: function () { return o && o.delivery && o.delivery.rider && !o.delivery.ended ? sendTo : 'store'; },
    ping: function () { if (ch) try { ch.send({ type: 'broadcast', event: 'ping', payload: { what: 'chat' } }); } catch (e) {} },
    live: function () { return !!ch; },
    riderHere: function () { return !!(o && o.delivery && o.delivery.arrived_at && !o.delivery.delivered_at); },
  };
  if (location.hash === '#call') setTimeout(function () { var el = $('dlv'); if (el) el.scrollIntoView({ behavior: 'smooth' }); }, 800);
})();
