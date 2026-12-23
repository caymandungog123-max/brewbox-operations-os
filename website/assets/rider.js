/* The Brew Box — rider portal. Riders see only deliveries assigned to them (enforced by the database and the rider-api).
   GPS is shared only for deliveries that are on the way, and stops on delivery. */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var sb = window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var FN = T.SUPABASE_URL + '/functions/v1/rider-api';
  var lastSig = '', me = null, prof = null, orders = [], open = null, maps = {}, chans = {}, calls = {}, watchId = null, lastFix = null, lastSent = 0, wake = null, rt = null, poll = null, myPos = null, pool = [], store = {}, onDuty = false, dutyWatch = null, dutyPos = null, beat = null, loaded = false, storeCall = null, storeChan = null;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function toast(m, bad) { var t = $('toast'); t.textContent = m; t.style.background = bad ? '#A3341C' : '#182D09'; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(function () { t.hidden = true; }, 3800); }
  function show(v) { ['v-login', 'v-wait', 'v-pass', 'v-app'].forEach(function (x) { $(x).hidden = x !== v; }); }
  function api(action, extra) {
    return sb.auth.getSession().then(function (s) {
      var tok = s.data.session && s.data.session.access_token;
      var body = { action: action }; for (var k in extra) body[k] = extra[k];
      return fetch(['rider_steps', 'pass', 'to_store', 'picked_up', 'rider_photo', 'back_out'].indexOf(action) > -1 ? T.fn('order-care') : FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY, Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return { error: 'Server error (' + r.status + ')' }; }).then(function (j) { if (r.status === 401) { show('v-login'); } return j; }); });
    });
  }
  window.TBBRider = { api: function (a, x) { return api(a, x || {}); }, toast: toast, esc: esc, peso: peso };
  function ding(kind) {
    try { var c = ding.c = ding.c || new (window.AudioContext || window.webkitAudioContext)(); if (c.state === 'suspended') c.resume(); (kind === 'new' ? [[0, 988], [.18, 1319], [.36, 1568]] : [[0, 660], [.15, 880]]).forEach(function (n) { var t = c.currentTime + n[0], o = c.createOscillator(), g = c.createGain(); o.frequency.value = n[1]; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.4, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .25); o.start(t); o.stop(t + .27); }); } catch (e) {}
    try { if (navigator.vibrate) navigator.vibrate(kind === 'new' ? [300, 120, 300, 120, 300] : [150]); } catch (e) {}
  }

  /* ---------- sign in with a texted code (approved riders) ---------- */
  function smsMsg(t, ok) { var e = $('sms-msg'); e.hidden = !t; e.textContent = t || ''; e.style.color = ok ? '#2B6A1F' : ''; }
  function smsPhone() { var d = $('sms-phone').value.replace(/\D/g, ''); if (d.indexOf('63') === 0 && d.length === 12) d = '0' + d.slice(2); if (d.length === 10 && d[0] === '9') d = '0' + d; return d; }
  function smsPost(body) { return fetch(T.fn('rider-login'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY }, body: JSON.stringify(body) }).then(function (r) { return r.json(); }); }
  if ($('sms-send')) $('sms-send').addEventListener('click', function () {
    var p = smsPhone(), b = this; if (!/^09\d{9}$/.test(p)) return smsMsg('Enter your mobile number, e.g. 0917 123 4567.');
    b.disabled = true; smsMsg('');
    smsPost({ action: 'otp_send', phone: p }).then(function (r) {
      b.disabled = false; if (r.error) return smsMsg(r.error);
      smsMsg('If this number belongs to an approved rider, a code is on its way.', true); $('sms-codebox').hidden = false; b.textContent = 'TEXT A NEW CODE'; $('sms-code').focus();
    }).catch(function () { b.disabled = false; smsMsg('No connection. Please try again.'); });
  });
  if ($('sms-verify')) $('sms-verify').addEventListener('click', function () {
    var b = this, c = $('sms-code').value.replace(/\D/g, ''); if (c.length !== 6) return smsMsg('Enter the 6-digit code.');
    b.disabled = true;
    smsPost({ action: 'otp_verify', phone: smsPhone(), code: c }).then(function (r) {
      if (!r.token_hash) { b.disabled = false; return smsMsg(r.error || 'That code isn’t right.'); }
      return sb.auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' }).then(function (v) {
        b.disabled = false; if (v.error) return smsMsg(v.error.message); boot();
      });
    }).catch(function () { b.disabled = false; smsMsg('No connection. Please try again.'); });
  });

  /* ---------- sign in with an email link ("Verify my email") ---------- */
  function elMsg(t, ok) { var e = $('el-msg'); if (!e) return; e.hidden = !t; e.textContent = t || ''; e.style.color = ok ? '#2B6A1F' : ''; }
  function elSignIn(hash) { return sb.auth.verifyOtp({ token_hash: hash, type: 'magiclink' }).then(function (v) { if (v.error) throw v.error; boot(); }); }
  var EL_WAIT = null, elT = 0;
  function elPoll() {
    clearTimeout(elT); if (!EL_WAIT) return;
    smsPost({ action: 'email_poll', wait: EL_WAIT }).then(function (r) {
      if (r.state === 'verified' && r.token_hash) { EL_WAIT = null; elMsg('✓ Verified. Signing you in…', true); return elSignIn(r.token_hash).catch(function (e) { elMsg(e.message || 'Sign-in failed. Try again.'); }); }
      if (r.state === 'expired') { EL_WAIT = null; return elMsg('That link expired. Send a new one.'); }
      elT = setTimeout(elPoll, 3000);
    }).catch(function () { elT = setTimeout(elPoll, 6000); });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && EL_WAIT) elPoll(); });
  if ($('el-send')) $('el-send').addEventListener('click', function () {
    var e = $('el-email').value.trim().toLowerCase(), b = this;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e)) return elMsg('Enter a valid email address.');
    b.disabled = true; elMsg('');
    smsPost({ action: 'email_send', email: e }).then(function (r) {
      b.disabled = false; if (r.error || !r.wait) return elMsg(r.error || 'We couldn’t send the email.');
      EL_WAIT = r.wait; b.textContent = 'SEND A NEW LINK';
      elMsg('If this email belongs to an approved rider, a link is on its way. Tap VERIFY MY EMAIL — this page signs you in by itself.', true); elPoll();
    }).catch(function () { b.disabled = false; elMsg('No connection. Please try again.'); });
  });
  (function () { // opened from the email link
    var t = new URLSearchParams(location.search).get('verify'); if (!t) return;
    history.replaceState(null, '', location.pathname);
    smsPost({ action: 'email_confirm', token: t }).then(function (r) {
      if (!r.token_hash) { if ($('el-box')) $('el-box').open = true; return elMsg(r.error || 'This link has expired. Ask for a new one.'); }
      return elSignIn(r.token_hash);
    }).catch(function () { elMsg('No connection. Open the link again when you’re online.'); });
  })();

  /* ---------- sign in ---------- */
  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault(); var b = $('login-btn'); b.disabled = true; $('login-err').hidden = true;
    sb.auth.signInWithPassword({ email: $('login-email').value.trim(), password: $('login-pass').value }).then(function (r) {
      b.disabled = false;
      if (r.error) { $('login-err').textContent = r.error.message === 'Invalid login credentials' ? 'Wrong email or password.' : r.error.message; $('login-err').hidden = false; return; }
      boot();
    });
  });
  /* ---------- sign in with mobile number + password ---------- */
  Array.prototype.forEach.call(document.querySelectorAll('[data-show]'), function (b) {
    b.addEventListener('click', function () { var i = $(b.dataset.show); i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'SHOW' : 'HIDE'; });
  });
  try { var lastLogin = localStorage.getItem('tbb-rider-login'); if (lastLogin && $('pl-login')) $('pl-login').value = lastLogin; } catch (e) {}
  if ($('pl-form')) $('pl-form').addEventListener('submit', function (e) {
    e.preventDefault(); var b = $('pl-btn'), er = $('pl-err'), login = $('pl-login').value.trim();
    er.hidden = true; b.disabled = true;
    smsPost({ action: 'password_login', login: login, password: $('pl-pass').value }).then(function (r) {
      if (!r.access_token) { // maybe they applied and are still being checked
        var fail = function () { b.disabled = false; er.textContent = r.error || 'Sign-in failed. Try again.'; er.hidden = false; };
        return T.post('rider-apply', { action: 'waiting_login', phone: login, password: $('pl-pass').value }).then(function (w) {
          if (w.status === 'pending' && w.wait) { b.disabled = false; try { localStorage.setItem('tbb-rider-login', login); } catch (x) {} setWait({ ref: w.ref, wait: w.wait }); return; }
          if (w.status === 'rejected') { b.disabled = false; er.textContent = 'Your application (' + w.ref + ') wasn’t approved. Please call the store at 0926 288 6064.'; er.hidden = false; return; }
          fail();
        }, fail); }
      if (!r.access_token) { b.disabled = false; er.textContent = r.error || 'Sign-in failed. Try again.'; er.hidden = false; return; }
      try { localStorage.setItem('tbb-rider-login', login); } catch (x) {}
      return sb.auth.setSession({ access_token: r.access_token, refresh_token: r.refresh_token }).then(function (v) { b.disabled = false; if (v.error) { er.textContent = v.error.message; er.hidden = false; return; } boot(); });
    }).catch(function () { b.disabled = false; er.textContent = 'No connection. Please try again.'; er.hidden = false; });
  });
  $('first-btn').addEventListener('click', function () { // approved before riders made their own password: prove the number is theirs, then create it
    $('forgot-box').open = true; $('sms-why').innerHTML = '<b>For approved riders who don’t have a password yet.</b> We text a 6-digit code to your mobile to be sure it’s you. Then you create your own password and you’re in.';
    if (/^[\d+\s-]+$/.test($('pl-login').value)) $('sms-phone').value = $('pl-login').value; $('sms-phone').focus(); $('forgot-box').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // "Forgot password? Get a text code" signs them in by SMS, then asks for a new password
  if ($('sms-send')) $('sms-send').addEventListener('click', function () { if ($('forgot-box') && $('forgot-box').open) { try { sessionStorage.setItem('tbb-newpass', '1'); } catch (e) {} } });

  /* ---------- applied: wait here until the owner approves, then sign in by itself ---------- */
  var WAIT = null, waitT = 0;
  function getWait() { try { return JSON.parse(localStorage.getItem('tbb_rider_wait') || 'null'); } catch (e) { return null; } }
  function setWait(w) { WAIT = w; try { if (w) localStorage.setItem('tbb_rider_wait', JSON.stringify(w)); else localStorage.removeItem('tbb_rider_wait'); } catch (e) {} clearTimeout(waitT); if (w) { show('v-wait'); waitText('pending', {}); waitPoll(); } }
  function waitText(st, r) {
    var ok = st === 'approved', no = st === 'rejected' || st === 'blocked'; $('wt-icon').className = ok || no ? '' : 'wt-spin'; $('wt-icon').style.fontSize = '54px'; $('wt-icon').textContent = ok ? '✅' : no ? '📄' : '';
    $('wt-h').textContent = ok ? 'You’re approved!' : no ? 'Not approved this time' : 'Waiting for approval';
    $('wt-p').textContent = ok ? 'Opening your rider app…' : no ? 'Thank you for applying. Please call the store if you have questions.' : 'Salamat po' + (r.name ? ', ' + r.name : '') + '! Your application and password are saved ✓ The store is now checking your account. Keep this page open: once you’re approved, you’ll be signed in automatically. You can also come back later and sign in with your number and password.';
    $('wt-ref').textContent = 'Application ' + WAIT.ref + (r.phone ? ' · ' + r.phone : '');
  }
  function waitPoll() {
    clearTimeout(waitT); if (!WAIT) return; var w = WAIT;
    T.post('rider-apply', { action: 'wait_status', ref: w.ref, wait: w.wait }).then(function (r) {
      if (WAIT !== w) return;
      if (r.status === 'gone') { setWait(null); return show('v-login'); }
      if (!r.status) { waitT = setTimeout(waitPoll, 15000); return; }
      waitText(r.status, r); if (r.phone) try { localStorage.setItem('tbb-rider-login', r.phone); $('pl-login').value = r.phone; } catch (e) {}
      if (r.status === 'pending') { waitT = setTimeout(waitPoll, document.hidden ? 30000 : 8000); return; }
      if (r.status !== 'approved') return;
      ding('new');
      var toLogin = function () { setWait(null); show('v-login'); toast('You’re approved ✓ Sign in with your number and password.'); };
      if (!r.token_hash) return toLogin(); // already used once on another phone
      return sb.auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' }).then(function (v) { if (v.error) return toLogin(); setWait(null); boot(); toast('Welcome po! Tap GO ON DUTY when you’re ready to deliver.'); }, toLogin);
    }).catch(function () { waitT = setTimeout(waitPoll, 12000); });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && WAIT) waitPoll(); });
  $('wt-other').addEventListener('click', function () { setWait(null); show('v-login'); });
  (function () { // arrived from the application page
    var m = /^#wait=([A-Z0-9-]+)\.([0-9a-f]{48})$/.exec(decodeURIComponent(location.hash)); if (!m) return;
    history.replaceState(null, '', location.pathname); try { localStorage.setItem('tbb_rider_wait', JSON.stringify({ ref: m[1], wait: m[2] })); } catch (e) {} WAIT = { ref: m[1], wait: m[2] };
  })();

  /* ---------- first sign-in: privacy (1) then their own easy password (2) ---------- */
  var WORDS = ['kape', 'mangga', 'saging', 'niyog', 'palay', 'gatas', 'tubig', 'dagat', 'bundok', 'bituin', 'buwan', 'araw', 'ulan', 'isla', 'ilog', 'lakad', 'sakay', 'motor', 'gulong', 'kalsada'];
  function suggest() { var r = new Uint32Array(2); crypto.getRandomValues(r); return WORDS[r[0] % WORDS.length] + String(r[1] % 10000).padStart(4, '0'); }
  var COMMON = ['123456', '654321', 'abc123', 'qwerty', '123123', 'brewbox', '1234567', '12345678', '123456789', '1234567890', 'password', 'password1', '11111111', '00000000', '87654321', 'qwertyui', 'iloveyou', 'thebrewbox', 'brewbox1'];
  function newPassFlag() { try { return sessionStorage.getItem('tbb-newpass') === '1'; } catch (e) { return false; } }
  function onboard(r) { // returns true when the rider still has a step to do
    var needPrivacy = !r.privacy_ok, needPass = !!r.must_change_password || newPassFlag();
    if (!needPrivacy && !needPass) return false;
    show('v-pass');
    var first = String(r.name || '').split(' ')[0]; $('ob-name').textContent = first ? ', ' + first : '';
    $('ob-login').textContent = r.login || ''; $('ob-user').value = r.login || '';
    $('ob-privacy').hidden = !needPrivacy; $('pass-form').hidden = !needPass; $('ob-p-next').hidden = needPass; // both on one screen: read, tick, make a password, done
    AGREE = needPrivacy ? r.privacy_version : null;
    $('ob-w-step').textContent = $('ob-privacy').querySelector('p').textContent = 'ONE QUICK STEP';
    $('ob-sugg-pw').textContent = suggest();
    $('ob-p-next').onclick = function () {
      if (!$('ob-agree').checked) { $('ob-p-err').textContent = 'Tick “I have read this and I agree” first.'; $('ob-p-err').hidden = false; return; }
      var b = this; b.disabled = true;
      api('consent', { agree: true, version: r.privacy_version }).then(function (j) {
        b.disabled = false; if (j.error) { $('ob-p-err').textContent = j.error; $('ob-p-err').hidden = false; return; }
        r.privacy_ok = true; if (!onboard(r)) boot();
      });
    };
    return true;
  }
  var AGREE = null;
  function savePass(pw) {
    var er = $('pass-err'); er.hidden = true;
    if (AGREE && !$('ob-agree').checked) { er.textContent = 'Please tick “I have read this and I agree” above first.'; er.hidden = false; $('ob-agree').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var digits = String($('ob-user').value || '').replace(/\D/g, '');
    if (pw.length < 6) { er.textContent = 'Use at least 6 letters or numbers.'; er.hidden = false; return; }
    if (COMMON.indexOf(pw.toLowerCase()) > -1 || /^(.)\1+$/.test(pw) || (digits && pw.replace(/\D/g, '') === digits && pw.length <= digits.length + 1)) { er.textContent = 'That one is too easy to guess. Mix a word and numbers, like kape2468.'; er.hidden = false; return; }
    $('ob-use').disabled = $('ob-save').disabled = true;
    (AGREE ? api('consent', { agree: true, version: AGREE }).then(function (j) { if (j.error) return { error: { message: j.error } }; AGREE = null; return sb.auth.updateUser({ password: pw }); }) : sb.auth.updateUser({ password: pw })).then(function (u) {
      $('ob-use').disabled = $('ob-save').disabled = false;
      if (u.error) { er.textContent = /same/i.test(u.error.message) ? 'Pick a password you haven’t used here before.' : u.error.message; er.hidden = false; return; }
      try { sessionStorage.removeItem('tbb-newpass'); localStorage.setItem('tbb-rider-login', $('ob-user').value); } catch (e) {}
      $('pass-new').value = pw; // lets the phone offer to save it
      api('password_done', {}).then(function () { toast('Password saved ✓ Sign in next time with your mobile number and this password.'); boot(); });
    });
  }
  $('ob-use').addEventListener('click', function () { savePass($('ob-sugg-pw').textContent); });
  $('ob-another').addEventListener('click', function () { $('ob-sugg-pw').textContent = suggest(); });
  $('ob-own').addEventListener('click', function () { $('ob-own-box').hidden = false; $('ob-save').hidden = false; $('ob-own').hidden = true; $('pass-new').focus(); });
  $('pass-form').addEventListener('submit', function (e) { e.preventDefault(); savePass($('ob-own-box').hidden ? $('ob-sugg-pw').textContent : $('pass-new').value); });
  (function () { // opened from the setup link the store sent
    var t = new URLSearchParams(location.search).get('setup'); if (!t) return;
    history.replaceState(null, '', location.pathname);
    show('v-login');
    smsPost({ action: 'setup_open', token: t }).then(function (r) {
      if (!r.token_hash) { $('pl-err').textContent = r.error || 'This link has expired. Ask the store for a new one.'; $('pl-err').hidden = false; return; }
      try { sessionStorage.setItem('tbb-newpass', '1'); } catch (e) {}
      return sb.auth.verifyOtp({ token_hash: r.token_hash, type: 'magiclink' }).then(function (v) { if (v.error) { $('pl-err').textContent = v.error.message; $('pl-err').hidden = false; return; } boot(); });
    }).catch(function () { $('pl-err').textContent = 'No connection. Open the link again when you’re online.'; $('pl-err').hidden = false; });
  })();
  $('signout').addEventListener('click', function () { stopGps(); var off = onDuty ? api('duty', { on: false }).catch(function () {}) : Promise.resolve(); stopDuty(); off.then(function () { return sb.auth.signOut({ scope: 'local' }); }).then(function () { location.reload(); }); });

  /* ---------- the first screen is duty + deliveries only; store updates (bell) and my account (menu) open on top ---------- */
  var panelOn = null;
  function openPanel(k) {
    if (!panelOn) try { history.pushState({ tbbPanel: 1 }, ''); } catch (e) {} // the phone's Back button closes it
    panelOn = k; $('panel').hidden = false; $('pn-inbox').hidden = k !== 'inbox'; $('pn-me').hidden = k !== 'me';
    $('pn-title').textContent = k === 'inbox' ? 'Store updates' : 'My account'; $('panel').scrollTop = 0; document.body.style.overflow = 'hidden'; $('pn-back').focus(); jobBar();
    document.dispatchEvent(new CustomEvent('tbb-rider-panel', { detail: k }));
  }
  function hidePanel() { if (!panelOn) return; var k = panelOn; panelOn = null; $('panel').hidden = true; document.body.style.overflow = ''; $(k === 'inbox' ? 'bell' : 'menu-btn').focus(); }
  function closePanel() { if (!panelOn) return; if (history.state && history.state.tbbPanel) history.back(); else hidePanel(); }
  function jobBar() { $('pn-job').hidden = !(panelOn && needsAlarm()); $('pn-job').textContent = orders.some(readyWait) ? '🔔 ORDER READY FOR PICK-UP — TAP TO SEE IT' : '🛵 NEW DELIVERY WAITING — TAP TO SEE IT'; }
  window.addEventListener('popstate', hidePanel);
  $('bell').addEventListener('click', function () { openPanel('inbox'); });
  $('menu-btn').addEventListener('click', function () { openPanel('me'); });
  $('pn-back').addEventListener('click', closePanel); $('pn-job').addEventListener('click', closePanel);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePanel(); });
  window.TBBRider.openPanel = openPanel; window.TBBRider.panel = function () { return panelOn; };


  function boot() {
    sb.auth.getSession().then(function (s) {
      if (!s.data.session) { var w = WAIT || getWait(); return w && w.ref && w.wait ? setWait(w) : show('v-login'); }
      if (WAIT || getWait()) setWait(null);
      me = s.data.session.user;
      api('me').then(function (r) {
        if (r.error) { show('v-login'); $('login-err').textContent = r.error; $('login-err').hidden = false; sb.auth.signOut(); return; }
        prof = r; if (onboard(r)) return;
        $('r-name').textContent = r.name || 'Rider'; $('r-sub').textContent = [r.vehicle, r.phone].filter(Boolean).join(' · ') || 'Your deliveries';
        show('v-app'); setDuty(!!r.on_duty, true); storeLine(); meCard(); load(); live(); alertsCard(); try { document.dispatchEvent(new CustomEvent('tbb-rider-ready')); } catch (e) {} // my pay + messages (rider-pay-app.js)
        if (location.hash === '#call') { history.replaceState(null, '', '#'); toast('📞 The store is calling — answer on screen, or tap CALL STORE.'); }
        clearInterval(poll); poll = setInterval(function () { if (!document.hidden) load(true); }, 15000);
      });
    });
  }

  /* ---------- deliveries ---------- */
  function stage(o) {
    if (o.done) return ['DELIVERED', 'st-done'];
    if (!o.accepted) return ['NEW · TAP ACCEPT', 'st-here'];
    if (o.arrived_at) return ['ARRIVED', 'st-here'];
    if (o.out_at) return ['ON THE WAY', 'st-out'];
    if (o.picked_at) return ['PICKED UP', 'st-ready'];
    if (o.status === 'ready') return o.to_store_at ? ['GOING TO STORE · READY', 'st-ready'] : ['🔔 READY FOR PICK-UP', 'st-here'];
    if (o.to_store_at) return ['GOING TO STORE · PREPARING', 'st-assigned'];
    return [o.status === 'preparing' ? 'STORE IS PREPARING' : 'ASSIGNED · WAITING FOR STORE', 'st-assigned'];
  }
  function load(quiet) {
    return Promise.all([api('list'), api('rider_steps').catch(function () { return {}; })]).then(function (rr) {
      var r = rr[0], st = rr[1].steps || {};
      if (r.error) { if (!quiet) toast(r.error, true); return; }
      (r.orders || []).forEach(function (o) { var old = orders.filter(function (x) { return x.ref === o.ref; })[0] || {}; Object.assign(o, st[o.ref] || { to_store_at: old.to_store_at, picked_at: old.picked_at, has_photo: old.has_photo, pin: old.pin }); if (!o.done) { if (o.cust && o.cust.pin && !o.pin) o.pin = o.cust; o.live = o.cust && !o.cust.pin ? o.cust : null; aim(o); } });
      r.orders = (r.orders || []).filter(function (o) { return !o.voided; }); // voided by the store: off the rider's list, no ringing
      r.pool = (r.pool || []).filter(function (o) { return (rr[1].closed || []).indexOf(o.ref) < 0 && !(Date.now() - gone[o.ref] < 8000); });
      if ((r.orders || []).some(function (o) { return !o.done; })) r.pool = []; // one delivery at a time: new ones show again after DELIVERED
      retryTaps();
      var before = orders.map(function (o) { return o.ref; }), poolBefore = pool.map(function (o) { return o.ref; });
      orders = r.orders || []; pool = r.pool || []; store = r.store || {};
      if (typeof r.on_duty === 'boolean' && r.on_duty !== onDuty) setDuty(r.on_duty, true);
      var fresh = orders.filter(function (o) { return !o.done && before.indexOf(o.ref) < 0; });
      if (loaded && fresh.length) { ding('new'); toast('🛵 New delivery for you: ' + fresh.map(function (o) { return o.ref; }).join(', ')); if (!open || !orders.some(function (o) { return o.ref === open && !o.done; })) { open = fresh[0].ref; history.replaceState(null, '', '#' + open); } }
      var freshPool = pool.filter(function (o) { return poolBefore.indexOf(o.ref) < 0; });
      if (loaded && freshPool.length) { ding('new'); toast('📦 Delivery waiting — tap ACCEPT to take it.'); }
      loaded = true; drawPool();
      if (!open && location.hash.length > 1 && ['#pay', '#inbox', '#call'].indexOf(location.hash) < 0) open = decodeURIComponent(location.hash.slice(1));
      var sig = orders.map(function (o) { return o.ref + stage(o)[0] + (o.has_photo ? 'P' : '') + (hushed[o.ref] ? 'H' : '') + o.collect + (o.cash_tendered || '') + (o.ref === open ? '' : (o.messages || []).filter(function (m) { return m.unread; }).length); }).join('|') + '#' + open;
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
    $('done-card').innerHTML = '<h2 style="font-size:20px">✅ Delivered today' + (done.length ? ' · ' + done.length : '') + '</h2>' + (done.length ? '<div style="margin-top:8px">' + done.map(function (o) { return '<div style="display:flex;justify-content:space-between;gap:10px;font-size:14px;padding:8px 0;border-top:1px solid #F0E8D8"><span>' + esc(o.ref) + ' · ' + esc(o.customer) + '</span><span>' + (o.delivered_at ? new Date(o.delivered_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '') + (o.cod_collected ? ' · cash ' + peso(o.total) : '') + '</span></div>'; }).join('') + '</div>' : '<p style="font-size:13.5px;color:#6B5A45;margin-top:4px">Your finished deliveries show here.</p>');
    if (!act.length && pool.length) { box.innerHTML = ''; return; } // open deliveries are already on screen above
    if (!act.length) {
      var why = store.delivery === false ? 'Delivery is switched off in the store right now. When the store turns it on, orders arrive here automatically.'
        : !onDuty ? 'You’re Off duty. Tap GO ON DUTY and new deliveries come to you automatically, with a sound.'
        : 'You’re On duty. The next delivery comes to you automatically with a sound — keep this page open.';
      box.innerHTML = '<div class="card pad" style="text-align:center;padding:36px 20px"><div style="font-size:42px">🛵</div><h2 style="font-size:24px;margin-top:8px">No deliveries yet</h2><p style="color:#6B5A45;margin-top:6px">' + why + '</p></div>'; return;
    }
    var html = act.map(function (o) {
      var sg = stage(o), unread = (o.messages || []).filter(function (m) { return m.unread; }).length, isOpen = open === o.ref;
      return '<article class="card ocard" data-ref="' + esc(o.ref) + '">' +
        '<div class="pad hd" data-tog="' + esc(o.ref) + '" role="button" tabindex="0" aria-expanded="' + isOpen + '"><div><div style="font-size:12px;font-weight:800;letter-spacing:.08em;color:#6B5A45">' + esc(o.ref) + (o.batch_of ? ' <span style="background:#FFF4D6;color:#6A4A00;border-radius:999px;padding:2px 8px">BATCH ' + esc(o.batch_no) + ' OF ' + esc(o.batch_of) + ' · SAME DROP</span>' : '') + '</div><h2 style="font-size:22px">' + esc(o.customer) + '</h2><div style="font-size:14px;color:#4A3B2C">' + esc(o.address) + '</div></div>' +
        '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px"><span class="chip ' + sg[1] + '">' + sg[0] + '</span>' + (o.collect ? '<span class="chip" style="background:#FDE1DE;color:#A3341C">COLLECT ' + peso(o.collect) + '</span>' : '<span class="chip st-ready">PAID</span>') + (unread ? '<span class="chip st-here">💬 ' + unread + ' NEW</span>' : '') + '</div></div>' +
        (!o.accepted ? '<div class="pad" style="padding-top:0;display:grid;grid-template-columns:2fr 1fr;gap:10px"><button class="btn b-go" data-accept="' + esc(o.ref) + '" style="min-height:58px;font-size:17px">✅ ACCEPT DELIVERY</button><button class="btn b-soft" data-decl="' + esc(o.ref) + '" style="min-height:58px">✕ CAN’T</button></div>' : '') +
        (readyWait(o) ? '<div class="pad" style="padding-top:0;display:flex;flex-direction:column;gap:10px"><div class="banner" style="background:#B5562B;color:#fff;font-size:16px;font-weight:800;text-align:center">🔔 Ready na po! The store is waiting for you.</div><div style="display:grid;grid-template-columns:2fr 1fr;gap:10px"><button class="btn b-go" data-tostore="' + esc(o.ref) + '" style="min-height:60px;font-size:15px">🏪 ON MY WAY TO THE STORE</button><button class="btn b-soft" data-hush="' + esc(o.ref) + '" style="min-height:60px">🔕 STOP RINGING</button></div></div>' : '') +
        (isOpen ? detail(o) : '') + '</article>';
    }).join('');
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('[data-tog]'), function (el) {
      var go = function () { open = open === el.dataset.tog ? null : el.dataset.tog; history.replaceState(null, '', open ? '#' + open : '#'); draw(); if (open) setTimeout(function () { var c = box.querySelector('[data-ref="' + open + '"]'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50); };
      el.addEventListener('click', go); el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
    box.querySelectorAll('[data-accept]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var o2 = orders.filter(function (x) { return x.ref === b.dataset.accept; })[0]; if (o2) doAct(o2, 'accept', b); }; });
    box.querySelectorAll('[data-tostore]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var o2 = orders.filter(function (x) { return x.ref === b.dataset.tostore; })[0]; if (o2) doAct(o2, 'to_store', b); }; });
    box.querySelectorAll('[data-hush]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); hush(b.dataset.hush); draw(); }; });
    box.querySelectorAll('[data-decl]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var o2 = orders.filter(function (x) { return x.ref === b.dataset.decl; })[0]; if (o2) doAct(o2, 'decline', b); }; });
    var o = act.filter(function (x) { return x.ref === open; })[0]; if (o) wire(o);
    alarm();
  }
  function doAct(o, a, b) { return act(o, a, b); } // draw() has a local `act` list
  /* ---------- the alarm keeps ringing and vibrating until a delivery is accepted ---------- */
  var alarmT = null;
  var hushed = {}; // the rider tapped STOP RINGING for this order
  function readyWait(o) { return !o.done && o.accepted && o.status === 'ready' && !o.to_store_at && !o.out_at && !hushed[o.ref]; } // acts as the pager
  function hush(ref) { hushed[ref] = 1; try { navigator.serviceWorker.controller.postMessage({ stop: 'ready-' + ref }); } catch (e) {} }
  function needsAlarm() { return orders.some(function (o) { return (!o.done && !o.accepted) || readyWait(o); }) || (onDuty && pool.length > 0); }
  function alarm() {
    jobBar();
    if (needsAlarm()) { if (!alarmT) { var tick = function () { if (!needsAlarm()) return alarm(); ding('new'); try { if (navigator.vibrate) navigator.vibrate([700, 200, 700, 200, 700]); } catch (e) {} }; tick(); alarmT = setInterval(tick, 2600); } }
    else if (alarmT) { clearInterval(alarmT); alarmT = null; try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {} }
  }
  /* ---------- my profile: photo, motorcycle, stars ---------- */
  function meCard() {
    if (!prof) return;
    if (prof.photo) $('me-photo').src = prof.photo;
    $('me-rate').textContent = prof.ratings ? '⭐ ' + prof.rating.toFixed(1) + ' · ' + prof.ratings + ' rating' + (prof.ratings === 1 ? '' : 's') : '⭐ No ratings yet';
    $('me-moto').textContent = [prof.model || prof.vehicle, prof.color, prof.plate].filter(Boolean).join(' · ') || 'Ask the owner to add your motorcycle details.';
  }
  $('me-photo-in').addEventListener('change', function () {
    var f = this.files && this.files[0]; this.value = ''; if (!f) return;
    var img = new Image(), url = URL.createObjectURL(f);
    img.onload = function () {
      var k = Math.min(1, 640 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      toast('Uploading your photo…');
      api('photo', { image: c.toDataURL('image/jpeg', 0.85) }).then(function (r) { if (r.error) return toast(r.error, true); prof.photo = r.photo; meCard(); toast('Photo saved ✓'); }).catch(function () { toast('No connection. Try again.', true); });
    };
    img.onerror = function () { toast('That file isn’t a photo we can read.', true); };
    img.src = url;
  });
  // Where exactly to go: the gate the customer pinned at checkout wins. Live GPS is used when there is no pin, or when the pin was rough and the GPS is sharper.
  function aim(o) {
    var p = o.pin, l = o.live; o.cust = p && !(l && p.acc > 35 && l.acc && l.acc < p.acc) ? p : (l || p || null);
    o.apart = p && l && o.cust === p && (!l.acc || l.acc < 60) ? TBBMap.metres(p.lat, p.lng, l.lat, l.lng) : 0; return o;
  }
  function custLine(o) {
    if (o.cust && o.cust.pin && o.apart > 150) return '<div class="banner b-warn">📍 LOCATE CUSTOMER goes to the gate the customer pinned. Their phone is now ' + esc(TBBMap.fmtDist(o.apart)) + ' away from it. Please call or chat to confirm po.</div>';
    if (o.cust && !o.cust.pin && o.cust.acc > 60) return '<div class="banner b-warn">📍 The customer’s GPS is rough (±' + Math.round(o.cust.acc) + ' m). Call or chat when you’re near.</div>' + askBtn(o);
    if (o.cust && o.cust.pin) return '<div class="banner b-info">📍 Customer pinned their exact drop point on the map' + (o.drop_km != null ? ' · ' + o.drop_km + ' km from the store' : '') + '. LOCATE CUSTOMER navigates straight to the pin.</div>';
    if (o.cust) return '<div class="banner b-info">📍 Customer shared their exact GPS location · ' + esc(TBBMap.ago(o.cust.at)) + (o.cust.acc ? ' · ±' + Math.round(o.cust.acc) + ' m' : '') + '</div>';
    var why = { declined: 'The customer chose not to share GPS.', stopped: 'The customer stopped sharing GPS.', blocked: 'Location is blocked on the customer’s phone.' }[o.sharing] || 'The customer hasn’t shared GPS yet.';
    return '<div class="banner b-warn">' + why + ' No exact pin on this order, so LOCATE can only use the typed address.</div>' + askBtn(o);
  }
  function askBtn(o) { return '<button type="button" class="btn b-line" data-askloc="' + esc(o.ref) + '" style="width:100%;margin-top:8px;min-height:50px">📍 ASK FOR EXACT LOCATION</button>'; }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-askloc]'); if (!b) return; b.disabled = true;
    api('message', { ref: b.dataset.askloc, body: 'Hello po! Para mahanap ko po kayo agad, paki-tap po ng “SHARE MY LOCATION” sa order page ninyo. Salamat po! 🙏' }).then(function (r) {
      if (r.error) { b.disabled = false; return toast(r.error, true); } b.textContent = '✓ ASKED. WAITING FOR THE CUSTOMER'; toast('Sent po. The pin moves by itself once they share.'); load(true);
    }).catch(function () { b.disabled = false; toast('No connection. Try again.', true); });
  });
  function steps(o) { // where this delivery is, at a glance
    var i = o.picked_at ? 2 : o.to_store_at ? 1 : 0;
    return '<ol aria-label="Delivery steps" style="list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:12px;font-weight:800;text-align:center">' + ['To store', 'Picked up', 'Going'].map(function (t, n) { return '<li style="border-top:5px solid ' + (n < i ? '#3F8A2C' : n === i ? '#B5562B' : '#E8DFCC') + ';padding-top:5px;color:' + (n <= i ? '#182D09' : '#6B5A45') + '">' + (n < i ? '✓ ' : '') + t + '</li>'; }).join('') + '</ol>';
  }
  function telNo(p) { return String(p || '').replace(/[^\d+]/g, ''); }
  // polite, ready-made messages: different ones before and after leaving the store
  function quicks(o) {
    return o.arrived_at ? ['Nandito na po ako sa labas 🙂', 'Pwede po ba kayong lumabas para kunin ang order?', 'Salamat po! Enjoy po kayo sa order ninyo ☕']
      : o.out_at ? ['Papunta na po ako sa inyo 🛵', 'Malapit na po ako', 'Hindi ko po mahanap ang address. Pwede po ba akong tumawag?', 'Pasensya na po, medyo matatagalan nang kaunti dahil sa traffic.']
      : ['Good day po! Ako po ang rider ninyo.', 'Papunta na po ako sa store para kunin ang order ninyo.', 'Hinihintay ko na lang po ang order ninyo sa store.', 'Pwede po ba malaman ang landmark ninyo?'];
  }
  var LINKB = 'border:0;background:none;cursor:pointer;min-height:44px;padding:0 6px;font:700 13.5px Manrope,system-ui,sans-serif;color:#8A2A14;text-decoration:underline';
  var BACKWHY = [['vehicle', '🔧 Motorcycle problem'], ['emergency', '🚨 Emergency'], ['weather', '🌧 Bad weather or unsafe road'], ['far', '📍 Too far or can’t find the area'], ['busy', '🛵 I have another delivery'], ['other', '✏ Other reason']];
  function backOut(o) { // 1) reason  2) are you sure  3) store and customer are told, the next rider is called
    var kind = null, ov = document.createElement('div'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Pass this delivery to another rider');
    ov.style.cssText = 'position:fixed;inset:0;z-index:1700;background:rgba(20,16,10,.72);display:flex;align-items:flex-end;justify-content:center';
    ov.innerHTML = '<div style="background:#fff;border-radius:24px 24px 0 0;width:100%;max-width:560px;max-height:92vh;overflow:auto;padding:22px 18px calc(18px + env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:12px"><div data-a style="display:flex;flex-direction:column;gap:12px"><h2 style="font-size:23px">Why can’t you continue?</h2><p style="font-size:14px;color:#4A3B2C">The store and the customer will be told.</p>' +
      '<div role="radiogroup" aria-label="Reason" style="display:grid;gap:8px">' + BACKWHY.map(function (w) { return '<button type="button" role="radio" aria-checked="false" data-w="' + w[0] + '" class="btn b-soft" style="justify-content:flex-start;text-transform:none;letter-spacing:0;font-size:15.5px;min-height:50px;padding:0 16px">' + w[1] + '</button>'; }).join('') + '</div>' +
      '<label for="bo-note" style="font-weight:700;font-size:14px">Details for the store</label><textarea id="bo-note" rows="2" maxlength="200" placeholder="e.g. Flat tire near the market" style="font:inherit;font-size:16px;border:1px solid #CDBF9F;border-radius:14px;padding:10px 14px;width:100%"></textarea>' +
      (o.picked_at ? '<label style="display:flex;gap:10px;align-items:center;font-weight:700;font-size:15px;background:#FBF3E2;border-radius:14px;padding:12px"><input type="checkbox" id="bo-ret" style="width:24px;height:24px;flex:none;accent-color:#182D09"> I returned the order to the store</label>' : '') +
      '<p data-err role="alert" hidden style="color:#8A2A14;font-weight:700;font-size:14px"></p><button type="button" class="btn b-main" data-next style="width:100%">NEXT</button><button type="button" class="btn b-line" data-x style="width:100%">KEEP THIS DELIVERY</button></div>' +
      '<div data-b hidden style="display:flex;flex-direction:column;gap:12px"><h2 style="font-size:23px">Are you sure po?</h2><p data-sum style="font-size:15.5px"></p><p style="font-size:14px;color:#4A3B2C">You’ll lose this delivery and its pay. The customer’s order isn’t cancelled: another rider will bring it.</p><p data-err2 role="alert" hidden style="color:#8A2A14;font-weight:700;font-size:14px"></p>' +
      '<button type="button" class="btn b-main" data-x style="width:100%;min-height:58px">NO, KEEP THIS DELIVERY</button><button type="button" class="btn" data-yes style="width:100%;background:#B3261E;color:#fff">YES, PASS IT TO ANOTHER RIDER</button></div></div>';
    document.body.appendChild(ov);
    var q = function (s) { return ov.querySelector(s); }, all = function (s, f) { Array.prototype.forEach.call(ov.querySelectorAll(s), f); }, err = function (s, t) { q(s).textContent = t; q(s).hidden = false; };
    q('[data-b]').style.display = 'none';
    all('[data-x]', function (b) { b.onclick = function () { ov.remove(); }; });
    all('[data-w]', function (b) { b.onclick = function () { kind = b.dataset.w; all('[data-w]', function (x) { var on = x === b; x.setAttribute('aria-checked', String(on)); x.className = 'btn ' + (on ? 'b-main' : 'b-soft'); }); q('[data-err]').hidden = true; }; });
    q('[data-next]').onclick = function () {
      var n = q('#bo-note').value.trim(); if (!kind) return err('[data-err]', 'Pick a reason first.'); if (kind === 'other' && n.length < 3) return err('[data-err]', 'Please write the reason.');
      if (o.picked_at && !q('#bo-ret').checked) return err('[data-err]', 'Return the order to the store first, then tick the box.');
      q('[data-sum]').textContent = o.ref + ' for ' + String(o.customer).split(' ')[0] + '. Reason: ' + BACKWHY.filter(function (w) { return w[0] === kind; })[0][1].replace(/^\S+ /, '') + (n ? ' (' + n + ')' : '') + '.';
      q('[data-a]').style.display = 'none'; q('[data-b]').hidden = false; q('[data-b]').style.display = 'flex';
    };
    q('[data-yes]').onclick = function () {
      var b = this; b.disabled = true; b.textContent = 'ONE MOMENT…';
      api('back_out', { ref: o.ref, kind: kind, note: q('#bo-note').value.trim(), returned: !!(q('#bo-ret') && q('#bo-ret').checked) }).then(function (r) {
        if (r.error) { b.disabled = false; b.textContent = 'YES, PASS IT TO ANOTHER RIDER'; return err('[data-err2]', r.error); }
        ov.remove(); hush(o.ref); ping(o, 'status'); open = null; history.replaceState(null, '', '#'); toast('Passed on. The store and the customer were told. Ingat po!'); load(true);
      }).catch(function () { b.disabled = false; b.textContent = 'YES, PASS IT TO ANOTHER RIDER'; err('[data-err2]', 'No connection. You still have this delivery. Please try again.'); });
    };
  }
  function detail(o) {
    var items = (o.items || []).map(function (l) { var m = [l.size, l.bean, l.flavor].filter(Boolean).join(' · '); return '<div>' + l.qty + ' × ' + esc(l.name) + (m ? ' <span style="color:#6B5A45">' + esc(m) + '</span>' : '') + '</div>'; }).join('');
    var act = '';
    var who = esc(String(o.customer).split(' ')[0].toUpperCase()), big = 'style="width:100%;min-height:62px;font-size:16px"';
    if (!o.out_at) act = steps(o) + (!o.accepted ? '' : !o.to_store_at ? (readyWait(o) ? '' : '<div class="banner ' + (o.status === 'ready' ? 'b-info">✅ The order is ready.' : 'b-warn">☕ The store is preparing this. We’ll ring you when it’s ready.') + '</div><button class="btn b-main" data-act="to_store" ' + big + '>🏪 ON MY WAY TO THE STORE</button>')
      : !o.picked_at ? (o.status === 'ready' ? '<button class="btn b-main" data-act="picked_up" ' + big + '>📦 I PICKED UP THE ORDER</button>' : '<div class="banner b-warn">☕ Still being prepared. Pick it up once the store marks it ready.</div>')
      : '<div style="display:flex;flex-direction:column;gap:10px"><label class="btn b-line" style="width:100%;cursor:pointer">' + (o.has_photo ? '✓ PHOTO SENT · TAKE AGAIN' : '📷 TAKE A PHOTO OF THE ORDER') + '<input type="file" accept="image/*" capture="environment" data-photo style="position:absolute;opacity:0;width:1px;height:1px"></label>' + (o.has_photo ? '' : '<p style="font-size:13px;color:#6B5A45;text-align:center">The customer feels at ease when they see their order. You can skip this.</p>') + '</div>' +
        '<button class="btn b-go" data-act="start" style="width:100%;min-height:66px;font-size:17px">🛵 GOING TO ' + who + '</button><p style="font-size:13px;color:#6B5A45;text-align:center">Tap when you leave the store. ' + who.charAt(0) + who.slice(1).toLowerCase() + ' will see you on the map and your delivery time starts.</p>');
    else {
      act = (o.arrive_by && !o.arrived_at ? '<div class="banner b-info">⏱ Arrive by <strong>' + new Date(o.arrive_by).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + '</strong> · the promised time for this trip. Tap I’VE ARRIVED the moment you reach the customer.</div>' : '') +
        (o.arrived_at ? '' : '<button class="btn b-line" data-act="arrived" style="width:100%">📍 I’VE ARRIVED</button>') +
        (o.collect ? '<label style="display:flex;gap:10px;align-items:center;font-weight:700;padding:6px 2px"><input type="checkbox" id="cod-' + esc(o.ref) + '" style="width:24px;height:24px;accent-color:#3F8A2C"> I collected ' + peso(o.collect) + ' cash</label>' : '') +
        '<button class="btn b-ok" data-act="delivered" style="width:100%">✓ DELIVERED</button>';
    }
    return '<div style="border-top:1px solid #F0E8D8">' +
      // backing out sits above the map, far from the big step buttons
      (o.accepted && !o.arrived_at ? '<div style="display:flex;justify-content:flex-end;padding:4px 14px">' + (!o.out_at ? '<button type="button" data-backout style="' + LINKB + '">↩ Pass to another rider</button>' : '<a href="tel:09262886064" style="' + LINKB + ';display:inline-flex;align-items:center">⚠ Problem on the road? Call the store</a>') + '</div>' : '') +
      '<div class="map" id="map-' + esc(o.ref) + '" role="region" aria-label="Delivery map"></div>' +
      '<div class="pad" style="display:flex;flex-direction:column;gap:12px">' +
      '<button class="btn locate" data-act="locate">📍 LOCATE CUSTOMER</button>' +
      '<div id="cl-' + esc(o.ref) + '">' + custLine(o) + '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px"><button class="btn b-main" data-act="call">📞 CALL IN APP</button><a class="btn b-line" href="tel:' + esc(telNo(o.phone)) + '" style="flex-direction:column;gap:0;line-height:1.25"><span>☎ PHONE CALL</span><span style="font-size:12px;letter-spacing:0">' + esc(o.phone) + '</span></a></div>' +
      '<dl class="kv"><dt>Address</dt><dd>' + esc(o.address) + '</dd>' + (o.landmark ? '<dt>Landmark</dt><dd>' + esc(o.landmark) + '</dd>' : '') + (o.notes ? '<dt>Notes</dt><dd>' + esc(o.notes) + '</dd>' : '') + '<dt>Items</dt><dd>' + items + '</dd><dt>Total</dt><dd><strong>' + peso(o.total) + '</strong>' + (o.delivery_fee ? ' (incl. ' + peso(o.delivery_fee) + ' delivery)' : '') + ' · ' + (o.collect ? '<strong style="color:#A3341C">collect cash</strong>' : 'already paid') + '</dd>' + (o.collect && o.cash_tendered > o.collect ? '<dt>Change</dt><dd><strong style="color:#6A4A00">Customer pays ' + peso(o.cash_tendered) + ' → bring ' + peso(o.cash_tendered - o.collect) + ' change</strong></dd>' : '') + '</dl>' +
      act +
      '<section aria-label="Chat with customer" style="border-top:1px solid #F0E8D8;padding-top:12px;display:flex;flex-direction:column;gap:8px"><h3 style="font-size:18px">Chat with ' + esc(String(o.customer).split(' ')[0]) + '</h3><div class="msgs" id="msgs-' + esc(o.ref) + '" aria-live="polite"></div>' +
      '<form class="chatf" data-chat="' + esc(o.ref) + '"><input maxlength="1000" placeholder="Message…" aria-label="Message to customer" enterkeyhint="send"><button class="btn b-main" type="submit" style="min-height:48px">SEND</button></form>' +
      '<div class="chips" style="display:flex;gap:6px;flex-wrap:wrap">' + quicks(o).map(function (q) { return '<button type="button" class="btn b-soft" data-quick="' + esc(q) + '" style="min-height:36px;font-size:12px;letter-spacing:.02em;text-transform:none">' + esc(q) + '</button>'; }).join('') + '</div></section>' +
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
    if (m) { m.setDest(o.cust ? o.cust.lat : null, o.cust ? o.cust.lng : null, o.cust && o.cust.acc, 'Customer location'); var mp = myPos || dutyPos; if (mp) m.setRider(mp.lat, mp.lng); m.invalidate(); }
    drawMsgs(o);
    card.querySelectorAll('[data-act]').forEach(function (b) { b.onclick = function () { act(o, b.dataset.act, b); }; });
    var bo = card.querySelector('[data-backout]'); if (bo) bo.onclick = function () { backOut(o); };
    var pi = card.querySelector('[data-photo]');
    if (pi) pi.onchange = function () {
      var file = pi.files[0]; if (!file) return; toast('Sending the photo…');
      shrink(file).then(function (u) { return api('rider_photo', { ref: o.ref, image: u }); }).then(function (r) { if (r.error) return toast(r.error, true); toast('Photo sent to the customer ✓'); ping(o, 'status'); load(true); }).catch(function () { toast('The photo wasn’t sent. Check your signal and try again, or skip it.', true); });
    };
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
  // another rider took a delivery from the open pool: drop it from this screen right away
  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', function (e) { if (e.data && e.data.refresh) { delete hushed[String(e.data.refresh).replace(/^\w+-/, '')]; try { load(true); } catch (x) {} } if (e.data && e.data.jobTaken) { pool = pool.filter(function (p) { return 'job-' + p.ref !== e.data.jobTaken; }); try { load(true); } catch (x) {} } });
  function act(o, a, btn) {
    if (a === 'locate') {
      btn.disabled = true; btn.textContent = 'LOCATING…';
      // free Google Maps link (no API key, no subscription). Open the window first (pop-up blockers), then point it at the customer
      var w = window.open('about:blank', '_blank');
      api('locate', { ref: o.ref }).then(function (r) {
        btn.disabled = false; btn.textContent = '📍 LOCATE CUSTOMER';
        if (r.error) { if (w) w.close(); return toast(r.error, true); }
        if (r.cust && !r.cust.pin) o.live = r.cust; else if (r.cust && !o.pin) o.pin = r.cust; r.cust = aim(o).cust;
        var url = r.cust ? TBBMap.navUrl(r.cust.lat, r.cust.lng) : 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(r.address + ', Misamis Oriental, Philippines') + '&travelmode=driving&dir_action=navigate';
        if (r.cust) { var c = $('cl-' + o.ref); if (c) c.innerHTML = custLine(o); if (maps[o.ref]) maps[o.ref].setDest(r.cust.lat, r.cust.lng, r.cust.acc); }
        else toast('No exact pin on this order. Google can only guess from the typed address, so please call the customer.', true);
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
    if (a === 'decline') {
      var why = window.prompt('Give it back to the store? Another rider gets it automatically.\nReason (optional):', '');
      if (why === null) return;
      extra.reason = why;
    }
    if (a === 'start') ensureGps();
    btn.disabled = true;
    if (a === 'to_store') hush(o.ref);
    api(a, extra).catch(function (e) { // no signal: keep the tap and send it by itself when the signal is back
      btn.disabled = false; if (QUEUE.indexOf(a) < 0) { toast('No connection. Please try again.', true); throw e; }
      pend = pend.filter(function (p) { return p.ref !== o.ref || p.a !== a; }); pend.push({ ref: o.ref, a: a }); savePend(); toast('Weak signal. Saved, and it will send by itself once you’re back online.', true); throw e;
    }).then(function (r) {
      btn.disabled = false;
      if (r.error) return toast(r.error, true);
      toast(a === 'accept' ? 'Accepted ✓ The customer can see you now.' : a === 'to_store' ? 'Ingat po! The customer knows you’re going to the store.' : a === 'picked_up' ? 'Picked up ✓ Take a photo if you can, then tap GOING.' : a === 'start' ? 'On the way! The customer can follow you live.' : a === 'arrived' ? 'Customer notified that you’re here.' : a === 'decline' ? 'Handed back — the store will reassign it.' : 'Delivered ✓ Thank you!');
      if (a === 'accept') { open = o.ref; history.replaceState(null, '', '#' + o.ref); }
      if (a !== 'decline' && a !== 'accept') ping(o, 'status'); if (a === 'delivered' || a === 'decline') { open = null; history.replaceState(null, '', '#'); }
      load(true);
    }).catch(function () {});
  }
  var QUEUE = ['to_store', 'picked_up', 'start', 'arrived'], pend = [], sending = false;
  try { pend = JSON.parse(localStorage.getItem('tbb_rider_pend') || '[]'); } catch (e) {}
  function savePend() { try { localStorage.setItem('tbb_rider_pend', JSON.stringify(pend)); } catch (e) {} }
  function retryTaps() { // in order, one at a time; a tap the server refuses is dropped
    if (sending || !pend.length || !navigator.onLine) return; sending = true; var p = pend[0];
    api(p.a, { ref: p.ref }).then(function () { pend.shift(); savePend(); sending = false; if (pend.length) retryTaps(); else { toast('Back online ✓ Your updates were sent.'); load(true); } }).catch(function () { sending = false; });
  }
  function shrink(f) { return new Promise(function (ok, no) { var u = URL.createObjectURL(f), im = new Image(); im.onload = function () { var k = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.82)); }; im.onerror = no; im.src = u; }); }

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
  /* instant sync: the server tells every rider the moment a delivery is taken or opens (order number only) */
  var poolLive = false, gone = {}, poolChan = null;
  function dropJob(ref) {
    gone[ref] = Date.now(); // ignore a slower reply that still lists it
    quietJobs(ref); if (!pool.some(function (p) { return p.ref === ref; })) return false;
    pool = pool.filter(function (p) { return p.ref !== ref; }); drawPool(); draw(); return true;
  }
  function livePool() {
    if (poolChan) return;
    sb.auth.getSession().then(function (s) {
      var tok = s.data.session && s.data.session.access_token; if (!tok || poolChan) return;
      try { sb.realtime.setAuth(tok); } catch (e) {}
      poolChan = sb.channel('riders-pool', { config: { private: true } })
        .on('broadcast', { event: 'taken' }, function (m) { var ref = m.payload && m.payload.ref; if (!ref || mineNow === ref) return; if (dropJob(ref)) toast('✓ ' + ref + ' is taken. The next one will ring.'); })
        .on('broadcast', { event: 'open' }, function (m) { if (m.payload) delete gone[m.payload.ref]; load(true); })
        .subscribe(function (st) { poolLive = st === 'SUBSCRIBED'; if (poolLive) load(true); });
    });
    setInterval(function () { if (!poolLive && onDuty && !document.hidden) load(true); }, 4000); // backup while the live line is down
  }
  function live() {
    livePool(); if (rt) return;
    rt = sb.channel('rider-' + me.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_tracks', filter: 'rider_id=eq.' + me.id }, function (p) {
        var t = p.new || {}, o = orders.filter(function (x) { return x.track_key === t.track_key; })[0];
        if (!o) { load(true); return; } // a new assignment
        var had = o.cust;
        o.sharing = t.cust_sharing;
        o.live = t.cust_lat != null ? { lat: t.cust_lat, lng: t.cust_lng, acc: t.cust_acc, at: t.cust_at } : null; aim(o);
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
  window.addEventListener('offline', function () { $('net-banner').hidden = false; pill('📍 GPS ON · NO DATA', 'p-warn'); });

  /* ---------- open deliveries: unassigned orders any rider can accept ---------- */
  function ago(t) { var m = Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; }
  var claiming = false, mineNow = null;
  function quietJobs(ref) { if (navigator.serviceWorker) navigator.serviceWorker.ready.then(function (g) { return g.getNotifications(); }).then(function (l) { l.forEach(function (n) { if (ref ? n.tag === 'job-' + ref : /^job-/.test(n.tag || '')) n.close(); }); }).catch(function () {}); }
  function drawPool() {
    var box = $('pool');
    alarm();
    if (!pool.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<section class="card pad" aria-label="Open deliveries" style="display:flex;flex-direction:column;gap:10px;border:2px solid #B5562B">' +
      '<h2 style="font-size:20px">📦 Open deliveries</h2><p style="font-size:13px;color:#6B5A45">All free riders see this. First to accept gets it. One delivery at a time.</p>' +
      pool.map(function (o) {
        return '<div style="display:flex;flex-direction:column;gap:10px;border-top:1px solid #F0E8D8;padding-top:10px">' +
          '<div style="min-width:0"><div style="font-size:12px;font-weight:800;letter-spacing:.08em;color:#6B5A45">' + esc(o.ref) + ' · ' + esc(ago(o.created_at)) + '</div>' +
          '<div style="font-weight:700">' + esc(o.landmark || o.address) + '</div><div style="font-size:13px;color:#4A3B2C">' + esc(o.items) + ' item' + (o.items === 1 ? '' : 's') + ' · ' + (o.collect ? 'collect ' + peso(o.collect) : 'paid online') + (o.status === 'ready' ? ' · <b style="color:#2B6A1F">ready now</b>' : '') + '</div></div>' +
          '<div style="display:grid;grid-template-columns:2fr 1fr;gap:10px"><button class="btn b-go" data-claim="' + esc(o.ref) + '" style="min-height:56px;width:100%;font-size:16px">✅ ACCEPT DELIVERY</button><button class="btn b-soft" data-pass="' + esc(o.ref) + '" style="min-height:56px">✕ CAN’T</button></div></div>';
      }).join('') + '</section>';
    box.querySelectorAll('[data-pass]').forEach(function (b) {
      b.onclick = function () { b.disabled = true; api('pass', { ref: b.dataset.pass }).then(function (r) { if (r.error) { b.disabled = false; return toast(r.error, true); } pool = pool.filter(function (p) { return p.ref !== b.dataset.pass; }); quietJobs(b.dataset.pass); drawPool(); draw(); toast('Okay po. The other riders can still take it.'); }).catch(function () { b.disabled = false; toast('No connection. Try again.', true); }); };
    });
    box.querySelectorAll('[data-claim]').forEach(function (b) {
      b.onclick = function () {
        if (claiming) return; claiming = true; mineNow = b.dataset.claim; setTimeout(function () { claiming = false; }, 6000);
        b.disabled = true; b.textContent = '…';
        api('claim', { ref: b.dataset.claim }).then(function (r) {
          claiming = false; if (r.error) { mineNow = null; if (/already took/i.test(r.error)) dropJob(b.dataset.claim); toast(r.error, true); load(true); return; }
          pool = []; quietJobs(); toast('It’s yours! ' + b.dataset.claim + ' — check the details below.'); open = b.dataset.claim; history.replaceState(null, '', '#' + open); load(true);
        }).catch(function () { claiming = false; mineNow = null; b.disabled = false; b.textContent = '✅ ACCEPT DELIVERY'; toast('No connection. Try again.', true); });
      };
    });
  }

  /* ---------- duty: On duty = gets deliveries automatically; the store sees where you are (nearest rider is picked) ---------- */
  function setDuty(on, quiet) {
    onDuty = on;
    var b = $('duty-btn'); b.setAttribute('aria-checked', String(on)); b.textContent = on ? 'GO OFF DUTY' : 'GO ON DUTY'; b.className = 'btn ' + (on ? 'b-soft' : 'b-ok');
    $('duty-title').textContent = on ? '🟢 You’re On duty' : 'You’re Off duty';
    $('duty-sub').textContent = on ? 'New deliveries come to you automatically. The store can see your location.' : 'Go On duty to get deliveries automatically.';
    $('duty-card').style.boxShadow = on ? 'inset 0 0 0 2px #3F8A2C' : '';
    if (on) startDuty(); else stopDuty();
    if (!quiet) draw();
  }
  function heartbeat() { var p = myPos || dutyPos; api('here', p ? { lat: p.lat, lng: p.lng } : {}).then(function (r) { if (r && r.on_duty === false && onDuty) setDuty(false); }).catch(function () {}); }
  var ROUGH = 300, roughSaid = 0;
  function roughGps(acc) { pill('📍 ROUGH GPS', 'p-warn'); if (Date.now() - roughSaid > 600000) { roughSaid = Date.now(); toast('Your location is only known to about ' + TBBMap.fmtDist(Math.round(acc)) + '. Use your phone (not a computer), turn on GPS, and set Location to Precise.', true); } }
  function startDuty() {
    clearInterval(beat); beat = setInterval(heartbeat, 120000); // keeps you "available" (15 min without a heartbeat = not picked)
    if (dutyWatch != null || !navigator.geolocation) return;
    dutyWatch = navigator.geolocation.watchPosition(function (p) {
      if (p.coords.accuracy > ROUGH) { roughGps(p.coords.accuracy); return; } // a guess from Wi-Fi or the internet line, not a real position
      var first = !dutyPos; dutyPos = { lat: p.coords.latitude, lng: p.coords.longitude }; if (watchId == null) { pill('📍 GPS ±' + Math.round(p.coords.accuracy) + ' m', 'p-on'); Object.keys(maps).forEach(function (k) { maps[k].setRider(dutyPos.lat, dutyPos.lng); }); }
      if (first) heartbeat();
    }, function (e) { if (e.code === 1) toast('Location is blocked — you still get deliveries, but the store can’t pick the nearest rider. Allow location in your browser settings.', true); }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  }
  function stopDuty() { clearInterval(beat); beat = null; if (dutyWatch != null) { navigator.geolocation.clearWatch(dutyWatch); dutyWatch = null; } dutyPos = null; }
  $('duty-btn').addEventListener('click', function () {
    var b = $('duty-btn'), goOn = !onDuty;
    if (!goOn && orders.some(function (o) { return !o.done; }) && !window.confirm('You still have deliveries. Go Off duty anyway? You keep the ones you have, but get no new ones.')) return;
    b.disabled = true;
    var send = function (p) {
      api('duty', p ? { on: goOn, lat: p.lat, lng: p.lng } : { on: goOn }).then(function (r) {
        b.disabled = false;
        if (r.error) return toast(r.error, true);
        setDuty(goOn); toast(goOn ? 'On duty ✓ Deliveries will come to you automatically.' : 'Off duty. Your location was deleted.');
        load(true);
      }).catch(function () { b.disabled = false; toast('No connection. Try again.', true); });
    };
    if (goOn && navigator.geolocation) navigator.geolocation.getCurrentPosition(function (p) { if (p.coords.accuracy > ROUGH) { roughGps(p.coords.accuracy); return send(null); } dutyPos = { lat: p.coords.latitude, lng: p.coords.longitude }; send(dutyPos); }, function () { send(null); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 });
    else send(null);
  });

  /* ---------- store ↔ rider calls (private channel per rider) ---------- */
  function storeLine() {
    var ph = (prof && prof.store_phone) || '09262886064';
    $('tel-store').href = 'tel:' + ph; $('tel-store').textContent = '☎ PHONE CALL'; $('tel-store').setAttribute('aria-label', 'Phone the store: ' + ph);
    if (storeChan || !prof || !prof.call_key) return;
    storeChan = sb.channel('rdr:' + prof.call_key, { config: { broadcast: { self: false } } });
    storeCall = TBBCall.create({ channel: storeChan, me: 'rider', myName: prof.name ? prof.name.split(' ')[0] + ' (rider)' : 'Rider', them: { name: 'The Brew Box', phone: ph }, log: function () {} });
    storeChan.subscribe();
  }
  $('call-store').addEventListener('click', function () {
    if (!storeCall || !storeCall.supported) { location.href = $('tel-store').href; return; }
    storeCall.call();
  });

  /* ---------- GPS: only while at least one delivery is on the way ---------- */
  function onTheWay() { return orders.filter(function (o) { return !o.done && o.out_at; }); }
  function pill(t, cls) { var p = $('gps-pill'); p.textContent = t; p.className = 'pill ' + cls; }
  function ensureGps() {
    if (!navigator.geolocation) { pill('📍 NO GPS', 'p-bad'); toast('This phone/browser has no GPS access. Customers will see the store map only.', true); return; }
    if (watchId != null) return;
    pill('📍 STARTING…', 'p-warn');
    watchId = navigator.geolocation.watchPosition(function (pos) {
      fixAt = Date.now(); if (pos.coords.accuracy > ROUGH) { roughGps(pos.coords.accuracy); return; }
      myPos = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, heading: pos.coords.heading, speed: pos.coords.speed };
      Object.keys(maps).forEach(function (k) { maps[k].setRider(myPos.lat, myPos.lng); });
      pill('📍 SHARING LIVE', 'p-on'); flushPos(false);
    }, function (err) {
      if (err.code === 1) { pill('📍 GPS BLOCKED', 'p-bad'); toast('Location is blocked. Allow location for this site in your browser settings so customers can follow you.', true); stopGps(); }
      else pill('📍 WEAK GPS', 'p-warn');
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    try { if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (w) { wake = w; }).catch(function () {}); } catch (e) {}
  }
  // GPS or data dropped? Every 15 s: restart a silent GPS, and send the latest position again
  var fixAt = 0, gpsAt = 0;
  setInterval(function () {
    if (!onTheWay().length || document.hidden || watchId == null) return;
    if (Date.now() - Math.max(fixAt, gpsAt) > 30000) { gpsAt = Date.now(); navigator.geolocation.clearWatch(watchId); watchId = null; ensureGps(); }
    else if (navigator.onLine && Date.now() - lastSent > 14000) flushPos(true);
  }, 15000);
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
