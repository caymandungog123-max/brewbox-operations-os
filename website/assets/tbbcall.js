/* In-app voice call between a customer and their rider (WebRTC). Signalling travels on the delivery's private
   realtime channel; audio goes peer-to-peer. If the internet path can't connect, a normal phone call is offered.
   Usage: TBBCall.create({ channel, me: 'customer'|'rider', them: { name, phone }, log: function (kind, secs) {} }) */
(function () {
  var ICE = (window.TBB_ICE && window.TBB_ICE.length) ? window.TBB_ICE : [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  var css = document.createElement('style');
  css.textContent = '#tbbcall{position:fixed;inset:0;z-index:10000;background:rgba(16,32,10,.92);color:#F5EEDF;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:28px;text-align:center;font-family:Manrope,system-ui,sans-serif}' +
    '#tbbcall[hidden]{display:none}#tbbcall .av{width:104px;height:104px;border-radius:50%;background:#2B4A17;display:grid;place-items:center;font-size:46px}' +
    '#tbbcall.ringing .av{animation:tbbcr 1.2s ease-out infinite}@keyframes tbbcr{0%{box-shadow:0 0 0 0 rgba(201,217,168,.7)}100%{box-shadow:0 0 0 30px rgba(201,217,168,0)}}' +
    '#tbbcall h2{font:600 30px Fraunces,Georgia,serif;margin:0}#tbbcall .st{font-size:16px;color:#C9D9A8;min-height:22px}#tbbcall .row{display:flex;gap:16px;flex-wrap:wrap;justify-content:center}' +
    '#tbbcall button,#tbbcall a{min-width:120px;min-height:56px;border-radius:999px;border:0;font:800 14px Manrope,system-ui,sans-serif;letter-spacing:.06em;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;padding:0 20px}' +
    '#tbbcall .ok{background:#3F8A2C;color:#fff}#tbbcall .no{background:#C62828;color:#fff}#tbbcall .mid{background:#F5EEDF;color:#182D09}#tbbcall .ghost{background:transparent;color:#F5EEDF;box-shadow:inset 0 0 0 1px rgba(245,238,223,.5)}' +
    '#tbbcall button:focus-visible,#tbbcall a:focus-visible{outline:3px solid #C9A24A;outline-offset:3px}@media (prefers-reduced-motion: reduce){#tbbcall.ringing .av{animation:none}}';
  document.head.appendChild(css);

  function create(o) {
    var ch = o.channel, me = o.me, them = o.them || {}, log = o.log || function () {};
    var pc = null, local = null, sid = null, role = null, state = 'idle', ringTimer = null, ringWatch = null, startAt = 0, tick = null, pendingIce = [], ctx = null, toneTimer = null, connectTimer = null;
    var ui = document.getElementById('tbbcall');
    if (!ui) {
      ui = document.createElement('div'); ui.id = 'tbbcall'; ui.hidden = true; ui.setAttribute('role', 'dialog'); ui.setAttribute('aria-modal', 'true'); ui.setAttribute('aria-labelledby', 'tbbcall-h');
      ui.innerHTML = '<div class="av" aria-hidden="true">' + (me === 'customer' ? '🛵' : '🙂') + '</div><h2 id="tbbcall-h"></h2><div class="st" aria-live="polite"></div><div class="row"></div><audio autoplay playsinline></audio>';
      document.body.appendChild(ui);
    }
    var audio = ui.querySelector('audio');
    function phoneLink() { return them.phone ? '<a class="ghost" href="tel:' + them.phone + '">📞 PHONE CALL INSTEAD</a>' : ''; }
    function show(st, buttons, ringing) {
      ui.hidden = false; ui.classList.toggle('ringing', !!ringing);
      ui.querySelector('h2').textContent = them.name || (me === 'customer' ? 'Your rider' : 'Customer');
      ui.querySelector('.st').textContent = st;
      var row = ui.querySelector('.row'); row.innerHTML = buttons;
      Array.prototype.forEach.call(row.querySelectorAll('[data-a]'), function (b) { b.onclick = actions[b.dataset.a]; });
      var f = row.querySelector('button,a'); if (f) setTimeout(function () { try { f.focus(); } catch (e) {} }, 30);
    }
    function hide() { ui.hidden = true; ui.classList.remove('ringing'); }
    function send(t, extra) { var p = { t: t, sid: sid, from: me }; for (var k in extra) p[k] = extra[k]; try { ch.send({ type: 'broadcast', event: 'call', payload: p }); } catch (e) {} }
    function tone(on) { // gentle ringtone + vibration while ringing
      clearInterval(toneTimer); try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {}
      if (!on) return;
      var beep = function () {
        try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') ctx.resume(); [[0, 880], [.25, 988]].forEach(function (n) { var t = ctx.currentTime + n[0], osc = ctx.createOscillator(), g = ctx.createGain(); osc.frequency.value = n[1]; osc.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.35, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .22); osc.start(t); osc.stop(t + .25); }); } catch (e) {}
        try { if (navigator.vibrate) navigator.vibrate([400, 200, 400]); } catch (e) {}
      };
      beep(); toneTimer = setInterval(beep, 2000);
    }
    function cleanup() {
      clearInterval(ringTimer); clearTimeout(ringWatch); clearInterval(tick); clearTimeout(connectTimer); tone(false);
      if (pc) { try { pc.close(); } catch (e) {} pc = null; }
      if (local) { local.getTracks().forEach(function (t) { t.stop(); }); local = null; }
      audio.srcObject = null; pendingIce = []; state = 'idle'; role = null;
    }
    function finish(msg, offerPhone) {
      var secs = startAt ? Math.round((Date.now() - startAt) / 1000) : 0; startAt = 0;
      cleanup(); sid = null;
      show(msg, (offerPhone ? phoneLink() : '') + '<button class="mid" data-a="close">CLOSE</button>');
      if (!offerPhone) setTimeout(function () { if (state === 'idle') hide(); }, 2500);
      return secs;
    }
    function mic() { return navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false }) : Promise.reject(new Error('unsupported')); }
    function makePc() {
      pc = new RTCPeerConnection({ iceServers: ICE });
      local.getTracks().forEach(function (t) { pc.addTrack(t, local); });
      pc.ontrack = function (e) { audio.srcObject = e.streams[0]; var p = audio.play(); if (p && p.catch) p.catch(function () {}); };
      pc.onicecandidate = function (e) { if (e.candidate) { var c = e.candidate; send('ice', { c: { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex, usernameFragment: c.usernameFragment } }); } };
      pc.onconnectionstatechange = function () {
        var s = pc && pc.connectionState;
        if (s === 'connected' && state !== 'live') { state = 'live'; clearTimeout(connectTimer); startAt = Date.now(); log('connected'); liveUi(); }
        if (s === 'failed') { log('failed'); send('end'); finish('Couldn’t connect over the internet.', true); }
        if (s === 'disconnected') { var st = ui.querySelector('.st'); if (st) st.textContent = 'Reconnecting…'; }
      };
      connectTimer = setTimeout(function () { if (state !== 'live' && pc) { log('failed'); send('end'); finish('The call couldn’t connect. Weak signal?', true); } }, 20000);
    }
    function liveUi() {
      var muted = false;
      var draw = function () { var s = Math.round((Date.now() - startAt) / 1000); ui.querySelector('.st').textContent = 'Connected · ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
      show('Connected · 0:00', '<button class="mid" data-a="mute" aria-pressed="false">🎙 MUTE</button><button class="no" data-a="hang">HANG UP</button>');
      actions.mute = function () { muted = !muted; if (local) local.getAudioTracks().forEach(function (t) { t.enabled = !muted; }); this.setAttribute('aria-pressed', String(muted)); this.textContent = muted ? '🔇 UNMUTE' : '🎙 MUTE'; };
      ui.querySelector('[data-a="mute"]').onclick = actions.mute;
      clearInterval(tick); tick = setInterval(draw, 1000);
    }
    function flush() { pendingIce.splice(0).forEach(function (c) { pc.addIceCandidate(c).catch(function () {}); }); }
    var actions = {
      close: function () { hide(); },
      hang: function () { send('end'); var secs = finish('Call ended'); log('ended', secs); },
      cancel: function () { send('cancel'); finish('Call cancelled'); log('missed'); },
      decline: function () { send('decline'); finish('Declined'); log('declined'); },
      accept: function () {
        tone(false); clearTimeout(ringWatch); state = 'connecting'; show('Connecting…', '<button class="no" data-a="hang">HANG UP</button>');
        mic().then(function (s) { local = s; makePc(); send('accept'); }).catch(function () { send('decline'); finish('Microphone is blocked. Allow it in your browser settings, or call by phone.', true); });
      },
      mute: function () {},
    };
    // --- outgoing call ---
    function call() {
      if (state !== 'idle') return;
      sid = Math.random().toString(36).slice(2, 10); role = 'caller'; state = 'ringing';
      show('Allow the microphone to start the call…', '<button class="no" data-a="cancel">CANCEL</button>');
      mic().then(function (s) {
        if (state !== 'ringing') { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        local = s; show('Calling…', '<button class="no" data-a="cancel">CANCEL</button>' + phoneLink(), true);
        send('ring', { name: o.myName || '' }); log('ring');
        var n = 0; ringTimer = setInterval(function () { n++; if (n >= 12) { clearInterval(ringTimer); send('cancel'); finish('No answer.', true); log('missed'); return; } send('ring', { name: o.myName || '' }); }, 3000);
      }).catch(function () { finish('Microphone is blocked. Allow it in your browser settings, or call by phone.', true); });
    }
    // --- signalling ---
    ch.on('broadcast', { event: 'call' }, function (m) {
      var p = m.payload || {}; if (!p || p.from === me) return;
      if (p.t === 'ring') {
        if (state === 'idle') { sid = p.sid; role = 'callee'; state = 'incoming'; if (p.name) them.name = p.name; show('is calling you…', '<button class="no" data-a="decline">DECLINE</button><button class="ok" data-a="accept">ANSWER</button>', true); tone(true); }
        if (state === 'incoming' && p.sid === sid) { clearTimeout(ringWatch); ringWatch = setTimeout(function () { if (state === 'incoming') { finish('Missed call'); } }, 8000); }
        return;
      }
      if (p.sid !== sid) return;
      if (p.t === 'cancel' && state === 'incoming') { finish('Missed call'); }
      else if (p.t === 'decline' && role === 'caller') { finish('They can’t answer right now.', true); }
      else if (p.t === 'accept' && role === 'caller' && state === 'ringing') {
        clearInterval(ringTimer); state = 'connecting'; show('Connecting…', '<button class="no" data-a="hang">HANG UP</button>');
        makePc(); pc.createOffer().then(function (d) { return pc.setLocalDescription(d); }).then(function () { send('offer', { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } }); });
      }
      else if (p.t === 'offer' && role === 'callee' && pc) {
        pc.setRemoteDescription(p.sdp).then(function () { flush(); return pc.createAnswer(); }).then(function (d) { return pc.setLocalDescription(d); }).then(function () { send('answer', { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } }); }).catch(function () { finish('The call couldn’t connect.', true); });
      }
      else if (p.t === 'answer' && role === 'caller' && pc) { pc.setRemoteDescription(p.sdp).then(flush).catch(function () {}); }
      else if (p.t === 'ice' && pc && p.c) { if (pc.remoteDescription && pc.remoteDescription.type) pc.addIceCandidate(p.c).catch(function () {}); else pendingIce.push(p.c); }
      else if (p.t === 'end') { if (state !== 'idle') { var wasLive = state === 'live', secs = finish('Call ended'); if (wasLive) log('ended', secs); } }
    });
    return { call: call, busy: function () { return state !== 'idle'; }, setThem: function (t) { them = t || them; }, supported: !!(window.RTCPeerConnection && navigator.mediaDevices) };
  }
  window.TBBCall = { create: create };
})();
