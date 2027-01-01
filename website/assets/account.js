/* The Brew Box — My Brew Box Club page: welcome, TBB card, points, family, fingerprint sign-in */
(function () {
  'use strict';
  var T = window.TBB, P = window.TBBPasskey, $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function tok() { try { return localStorage.getItem('tbb_member'); } catch (e) { return null; } }
  function save(t) { try { localStorage.setItem('tbb_member', t); } catch (e) {} }
  function clear() { try { localStorage.removeItem('tbb_member'); } catch (e) {} }
  function show(el, m) { el.textContent = m || ''; el.hidden = !m; }
  var ME = null;

  /* Code 128-B barcode of the card number, so a counter scanner can read it */
  var C128 = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
  function barcode(text) {
    var codes = [104], sum = 104;
    for (var i = 0; i < text.length; i++) { var v = text.charCodeAt(i) - 32; codes.push(v); sum += v * (i + 1); }
    codes.push(sum % 103); codes.push(106);
    var x = 10, bars = '';
    codes.forEach(function (c) { var p = C128[c]; for (var j = 0; j < p.length; j++) { var w = +p[j]; if (j % 2 === 0) bars += '<rect x="' + x + '" y="0" width="' + w + '" height="40"/>'; x += w; } });
    return '<svg viewBox="0 0 ' + (x + 10) + ' 40" preserveAspectRatio="none" role="img" aria-label="Barcode ' + esc(text) + '" style="width:100%;height:52px">' + bars + '</svg>';
  }
  function greet() { var h = new Date(Date.now() + 8 * 3600e3).getUTCHours(); return h < 12 ? 'MAAYONG BUNTAG' : h < 18 ? 'MAAYONG HAPON' : 'MAAYONG GABII'; }
  var TIERS = { silver: ['Discover the Experience', '#C9CED6', '#1E2430'], gold: ['Enjoy the Privilege', '#E2C27A', '#2A1E05'], platinum: ['Experience Exclusivity', '#E8E4DC', '#1A1A1A'] };
  function club(r) {
    var c = r.club, box = $('a-club');
    box.hidden = !(c && c.enabled); if (box.hidden) return;
    $('a-benefits').hidden = true;
    var t = TIERS[c.tier] || TIERS.silver, peso = function (n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); };
    $('ac-tier').textContent = String(c.label || c.tier).toUpperCase(); $('ac-tier').style.background = t[1]; $('ac-tier').style.color = t[2];
    $('ac-motto').textContent = (c.label || '') + ' — ' + t[0];
    $('ac-worth').textContent = Number(r.points || 0).toLocaleString('en-PH') + ' pts · ' + peso(c.points_value);
    $('ac-mult').textContent = (c.multiplier || 1) + '×';
    if (c.next_tier) {
      $('ac-prog-wrap').hidden = false;
      $('ac-prog-l').textContent = 'Progress to ' + c.next_label + ': ' + peso(c.rolling_spend) + ' / ' + peso(c.next_min_spend);
      $('ac-prog-pct').textContent = (c.progress_pct || 0) + '%';
      $('ac-bar').setAttribute('aria-valuenow', c.progress_pct || 0);
      setTimeout(function () { $('ac-fill').style.width = Math.min(100, c.progress_pct || 0) + '%'; }, 60);
      $('ac-gap').textContent = 'Spend another ' + peso(c.gap) + ' in eligible purchases within ' + c.window_months + ' months to unlock ' + c.next_label + '.';
    } else {
      $('ac-prog-l').textContent = 'You’re at our highest tier'; $('ac-prog-pct').textContent = '★'; $('ac-fill').style.width = '100%';
      $('ac-gap').textContent = 'Keep ' + peso(c.rolling_spend) + ' of spend in the last ' + c.window_months + ' months to stay Platinum.';
    }
    $('ac-down').hidden = !c.down_at;
    if (c.down_at) $('ac-down').textContent = 'Heads up: your tier moves to ' + String(c.down_to || '').replace(/^./, function (x) { return x.toUpperCase(); }) + ' on ' + new Date(c.down_at).toLocaleDateString('en-PH', { month: 'long', day: 'numeric' }) + ' unless your spending reaches the threshold again.';
    var ben = String(r.tier_benefits || '').split(/\n|;/).map(function (x) { return x.trim(); }).filter(Boolean);
    var earnOn = !(r.program && r.program.earn === false);
    ben.unshift((earnOn ? 'Earn ' + (c.multiplier || 1) + '× points · every ' + peso(c.peso_per_point) + ' = 1 point · ' : 'Use your points at the counter · ') + c.redeem_points + ' points = ' + peso(c.redeem_value) + ' off your bill');
    $('ac-ben').innerHTML = ben.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
  }
  /* ---------- verified mobile / email (needed to order take-out, delivery or pay online) ---------- */
  var NEXT = (function () { var m = /[?&]next=([^&]+)/.exec(location.search); var n = m ? decodeURIComponent(m[1]) : ''; return /^[a-z]+\.html([?#][\w=&%#-]*)?$/.test(n) ? n : ''; })();
  function security() {
    var t = tok(); if (!t || !window.TBBVerify) return;
    T.post('member', { action: 'otp_status', token: t }).then(function (st) {
      if (st.error) return;
      var row = function (icon, label, val, ok, ch) {
        return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span>' + icon + ' ' + label + ' <span style="opacity:.8">' + esc(val) + '</span></span>' +
          (ok ? '<span style="color:#C9D9A8;font-weight:800">✓ VERIFIED</span>' : st.is_owner ? '<button type="button" data-ver="' + ch + '" style="min-height:40px;border-radius:999px;border:1px solid #F2B544;background:none;color:#F2D9A6;font:800 12px Manrope,system-ui,sans-serif;letter-spacing:.08em;padding:0 14px;cursor:pointer">VERIFY</button>' : '<span style="opacity:.7">not verified</span>') + '</div>';
      };
      $('a-sec-rows').innerHTML = row('📱', 'Mobile', st.phone, st.phone_verified, 'sms') + (st.email ? row('✉️', 'Email', st.email, st.email_verified, 'email') : '<div style="opacity:.8;font-size:13px">Add an email to your account at the counter or when you next join.</div>');
      Array.prototype.forEach.call($('a-sec-rows').querySelectorAll('[data-ver]'), function (b) {
        b.onclick = function () { $('a-sec-box').hidden = false; TBBVerify.mount($('a-sec-box'), { mode: 'verify', channel: b.dataset.ver, token: t, onDone: function () { $('a-sec-box').hidden = true; security(); } }); };
      });
      var byMail = SS && SS.require_phone_verified === false;
      $('a-next').hidden = !(NEXT && (byMail ? st.email_verified : st.phone_verified)); if (NEXT) $('a-next').href = NEXT;
    });
  }
  function drawQr(text) {
    if (!window.qrcode || !text) return;
    var q = qrcode(0, 'M'); q.addData(text); q.make();
    $('ac-qr').innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }).replace('<svg ', '<svg role="img" aria-label="QR code for card ' + esc(text) + '" style="width:220px;height:220px" ') + '<strong style="letter-spacing:.12em">' + esc(text) + '</strong><span style="font-size:12px;color:#6B5A45">Show this at the counter to earn and use points</span>';
  }

  /* Rewards tab (account.html#rewards): jump to the Privilege Club card, or to joining */
  function toRewards() {
    if (!/rewards/.test(location.hash)) return;
    var el = $('a-club'); if (!el || el.hidden) el = $('a-none') && !$('a-none').hidden ? $('a-none') : null;
    if (el) setTimeout(function () { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120);
  }
  window.addEventListener('hashchange', toRewards);
  function none() {
    $('a-loading').hidden = true; $('a-card').hidden = true; $('a-none').hidden = false;
    if (P) P.platform().then(function (ok) { $('a-pk').hidden = !ok && !P.supported(); });
    toRewards();
  }
  function draw(r) {
    ME = r; $('a-loading').hidden = true; $('a-none').hidden = true; $('a-card').hidden = false;
    $('a-hello').textContent = greet() + ',';
    $('a-name').textContent = r.first_name || r.name;
    $('a-since').textContent = (r.is_owner ? 'Member since ' + new Date(r.since).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' }) + ' · ' + r.phone : 'Family member on ' + r.name + '’s card');
    $('a-tbb').setAttribute('data-tier', r.tier || '');
    $('a-tier').textContent = r.tier_label ? r.tier_label + ' member' : 'Member';
    $('a-points').textContent = Number(r.points || 0).toLocaleString('en-PH');
    $('a-cardname').textContent = r.me_name || r.name; $('a-cardno').textContent = r.card_no || '';
    $('a-bc').innerHTML = r.card_no ? barcode(r.card_no) + '<span>' + esc(r.card_no) + '</span><span style="font-weight:500;letter-spacing:0;color:#6B5A45">Show this at the counter</span>' : '';
    var ben = r.tier_benefits; $('a-benefits').hidden = !r.tier_label;
    setTimeout(function () { club(r); security(); toRewards(); }, 0);
    if (r.tier_label) $('a-benefits').innerHTML = '<strong>' + esc(r.tier_label) + ' benefits</strong><br>' + (ben ? esc(ben) : 'Your benefits will be announced soon.');
    var p = r.program || {};
    $('a-how').innerHTML = p.enabled && p.earn === false ? 'Points on purchases are paused for now. Your points are safe, and you can still use them.' + (p.redeem_note ? '<br>' + esc(p.redeem_note) : '') : p.enabled && p.points_per_peso > 0 ? 'You earn <strong>1 point for every ₱' + Math.round(1 / p.points_per_peso) + '</strong> on paid orders, online and at the counter.' + (p.redeem_note ? '<br>' + esc(p.redeem_note) : '') : 'Points will start soon — we’ll let you know.';
    $('a-hist').innerHTML = r.history.length ? r.history.map(function (h) { return '<div style="display:flex;justify-content:space-between;gap:10px;border-top:1px solid #E6D7BC;padding:8px 0"><span>' + esc(h.reason) + '<br><span style="font-size:12px;color:#6B5A45">' + new Date(h.created_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) + '</span></span><strong style="color:' + (h.delta > 0 ? '#2F4D18' : '#8A2A14') + '">' + (h.delta > 0 ? '+' : '') + h.delta + '</strong></div>'; }).join('') : '<p style="color:#6B5A45">No points activity yet.</p>';
    // family
    var fam = r.family || [], max = r.max_family == null ? 3 : r.max_family;
    $('a-family').hidden = !r.is_owner && !fam.length;
    $('a-famnote').textContent = r.is_owner ? 'Up to ' + max + ' family members can use your card on their own phones. Orders they place earn points on this card.' : 'You share this card with:';
    $('a-famlist').innerHTML = fam.map(function (f) {
      return '<div class="fam"><span><strong>' + esc(f.name) + '</strong>' + (r.is_owner ? '<br><span style="font-size:13px;color:#6B5A45">' + (f.joined ? 'On their phone' : f.invite_open ? 'Invite waiting' : 'Invite expired — remove and add again') + '</span>' : '') + '</span>' +
        (r.is_owner ? '<button class="btn obtn" type="button" data-rm="' + esc(f.id) + '" style="min-height:40px;padding:0 18px">REMOVE</button>' : '') + '</div>';
    }).join('');
    $('a-famadd').hidden = !r.is_owner || fam.length >= max;
    Array.prototype.forEach.call(document.querySelectorAll('[data-rm]'), function (b) {
      b.onclick = function () {
        if (!window.confirm('Remove this family member from your card? They will be signed out.')) return;
        T.post('member', { action: 'family_remove', token: tok(), id: b.getAttribute('data-rm') }).then(function (m) { if (m.token) { $('a-invite').hidden = true; draw(m); } });
      };
    });
    // fingerprint
    var on = r.passkeys > 0;
    $('a-biotext').textContent = on ? 'On. Next time, open the app and sign in with your fingerprint or face — no codes needed. It also works on your other phones signed in to the same Google or Apple account.'
      : 'Sign in next time with your fingerprint or face. Your fingerprint never leaves your phone.';
    $('a-bioon').hidden = on; $('a-biooff').hidden = !on;
    if (P && !P.supported()) { $('a-bioon').hidden = true; if (!on) $('a-biotext').textContent = 'This browser can’t use fingerprint sign-in. Try Chrome on Android or Safari on iPhone.'; }
    if (on && P) P.flag(true);
    // consent and delete
    $('a-mktwrap').hidden = !r.is_owner; $('a-mkt').checked = !!r.marketing;
    $('a-delete').textContent = r.is_owner ? 'DELETE MY ACCOUNT' : 'LEAVE THIS CARD';
    if (wantBio) setTimeout(offerBio, 300);
  }
  function load() {
    var t = tok(); if (!t) return none();
    T.post('member', { action: 'me', token: t }).then(function (r) { if (r.token) draw(r); else { if (r._status === 404) clear(); none(); } })
      .catch(function () { $('a-loading').textContent = 'We couldn’t reach our system. Please refresh.'; });
  }

  // sign in by code: text code, or email code while only email codes are switched on (back office → Verified accounts)
  var SS = null;
  function mountSignin(ch) { if (window.TBBVerify) TBBVerify.mount($('a-otp'), { mode: 'signin', channel: ch, onDone: function (r) { if (r.token) { load(); offerBio(); goNext(); } } }); }
  mountSignin('sms');
  if (T.rest) T.rest('store_settings?select=require_phone_verified,require_email_verified,require_account&id=eq.1').then(function (rows) {
    SS = rows && rows[0] || null; if (SS && SS.require_phone_verified === false) mountSignin('email');
  }).catch(function () {});
  $('a-join').addEventListener('click', function () { if (window.TBBClub) window.TBBClub.join(); });
  var UA = navigator.userAgent || '', BIO = /iPhone|iPad|iPod/.test(UA) ? 'FACE ID' : /Android/.test(UA) ? 'FINGERPRINT' : 'FINGERPRINT OR FACE';
  $('a-pk').textContent = 'SIGN IN WITH ' + BIO;
  function pkGo(b) {
    b.disabled = true; show($('a-pkmsg'), '');
    P.signIn().then(function (m) { draw(m); goNext(); }).catch(function (e) { show($('a-pkmsg'), P.cancelled(e) ? '' : e.message); }).then(function () { b.disabled = false; });
  }
  $('a-pk').addEventListener('click', function () {
    // never set up on this phone → explain instead of opening an empty "No passkeys" sheet
    if (P && !P.flag()) {
      var m = $('a-pkmsg'); m.hidden = false; m.style.color = '#4A3B2C';
      m.innerHTML = 'Face ID / fingerprint isn’t set up on this phone yet. Sign in once ' + (!$('a-gwrap').hidden ? 'with <strong>Google</strong> above' : 'below') + ' — then one tap turns it on. <a href="#" id="a-pktry">Try anyway</a>';
      $('a-pktry').onclick = function (e) { e.preventDefault(); pkGo($('a-pk')); };
      return;
    }
    pkGo(this);
  });

  /* ---------- Continue with Google ---------- */
  var GT = null; // the one-time Google token, kept in memory only while we finish the profile
  function goNext() { var n = /[?&]next=([^&]+)/.exec(location.search), g = null; try { g = sessionStorage.getItem('tbb_after'); sessionStorage.removeItem('tbb_after'); } catch (e) {} var to = n ? decodeURIComponent(n[1]) : g; if (to && /^[a-z]+\.html([?#][\w=&%#-]*)?$/.test(to)) setTimeout(function () { location.href = to; }, 900); }
  function gDone(r) {
    try { localStorage.setItem('tbb_member', r.token); } catch (e) {}
    GT = null; $('a-gform').hidden = true; load(); offerBio(); goNext();
  }
  function gSend(extra) {
    var body = { action: 'google', access_token: GT }; for (var k in (extra || {})) body[k] = extra[k];
    return T.post('member', body).then(function (r) {
      if (r.token) return gDone(r);
      if (r.need_phone) {
        $('a-loading').hidden = true; $('a-card').hidden = true; $('a-none').hidden = false;
        $('a-gform').hidden = false; $('a-gname').value = r.name || ''; $('a-gwho').textContent = 'Signed in with Google as ' + r.email + (r.hint === 'confirm' ? '. Type the mobile number on your Brew Box card to link it.' : '.');
        $('a-gform').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('a-gphone').focus(); return;
      }
      var f = r.fields || {}; Array.prototype.forEach.call($('a-gform').querySelectorAll('[data-e]'), function (x) { show(x, f[x.getAttribute('data-e')] || ''); });
      show($('a-gform').hidden ? $('a-gmsg') : $('a-gerr'), r.error || 'Google sign-in didn’t go through. Please try again.');
      if (r.code === 'google') { GT = null; $('a-gform').hidden = true; }
    }).catch(function () { show($('a-gmsg'), 'No connection. Please try again.'); });
  }
  $('a-gform').addEventListener('submit', function (e) {
    e.preventDefault(); if (!GT) return show($('a-gerr'), 'Please tap Continue with Google again.');
    var b = this.querySelector('[type=submit]'); b.disabled = true;
    gSend({ phone: $('a-gphone').value, name: $('a-gname').value, agree: $('a-gagree').checked }).then(function () { b.disabled = false; });
  });
  if (window.TBBGoogle) {
    var ret = TBBGoogle.takeReturn();
    if (ret && ret.next) try { sessionStorage.setItem('tbb_after', ret.next); } catch (e) {}
    if (ret && ret.error) setTimeout(function () { show($('a-gmsg'), ret.error); }, 300);
    if (ret && ret.token) { GT = ret.token; $('a-loading').hidden = false; $('a-loading').textContent = 'Signing you in with Google…'; gSend(); }
    TBBGoogle.enabled().then(function (ok) {
      if (!ok) return;
      var btn = TBBGoogle.button(); btn.addEventListener('click', function () { var n = /[?&]next=([^&]+)/.exec(location.search); TBBGoogle.start(n ? decodeURIComponent(n[1]) : ''); });
      $('a-gbtn').appendChild(btn); $('a-gwrap').hidden = false;
    });
  }
  $('a-codeform').addEventListener('submit', function (e) {
    e.preventDefault(); var f = this, err = f.querySelector('[data-e=code]'); show(err, '');
    T.post('member', { action: 'code_signin', phone: f.phone.value, code: f.code.value.trim() }).then(function (m) {
      if (m.token) { save(m.token); f.reset(); draw(m); offerBio(); } else show(err, m.error || 'That code didn’t work.');
    }).catch(function () { show(err, 'We couldn’t reach our system. Check your connection.'); });
  });
  $('a-famform').addEventListener('submit', function (e) {
    e.preventDefault(); var f = this, err = f.querySelector('[data-e=fam]'); show(err, '');
    T.post('member', { action: 'family_join', code: f.code.value }).then(function (m) {
      if (m.token) { save(m.token); f.reset(); draw(m); offerBio(); } else show(err, m.error || 'That code didn’t work.');
    }).catch(function () { show(err, 'We couldn’t reach our system. Check your connection.'); });
  });
  var wantBio = false;
  function offerBio() { // right after signing in: put the one-tap Face ID / fingerprint switch in front of them
    wantBio = true; if (!ME) return; wantBio = false;
    if (!(P && P.supported()) || ME.passkeys) return;
    $('a-biomsg').textContent = 'One more tap: turn on ' + (BIO === 'FACE ID' ? 'Face ID' : 'fingerprint') + ' so next time you just ' + (BIO === 'FACE ID' ? 'look at your phone' : 'touch your phone') + '.';
    var on = $('a-bioon'); if (on && !on.hidden) { on.scrollIntoView({ behavior: 'smooth', block: 'center' }); on.animate && on.animate([{ boxShadow: '0 0 0 0 rgba(63,100,33,.6)' }, { boxShadow: '0 0 0 14px rgba(63,100,33,0)' }], { duration: 1200, iterations: 3 }); }
  }
  $('a-famadd').addEventListener('submit', function (e) {
    e.preventDefault(); var f = this;
    T.post('member', { action: 'family_add', token: tok(), name: f.name.value }).then(function (m) {
      if (!m.token) { window.alert(m.error || 'Could not add.'); return; }
      f.reset(); draw(m);
      var c = m.invite_code.slice(0, 4) + '-' + m.invite_code.slice(4), link = location.origin + location.pathname;
      var msg = 'Join my Brew Box Club card! Open ' + link + ', tap “I have a family invite code” and enter ' + c + ' (valid 48 hours).';
      $('a-invite').hidden = false;
      $('a-invite').innerHTML = 'Share this code with them. It works once, for 48 hours:<b>' + esc(c) + '</b><button class="btn obtn" type="button" id="a-share" style="margin-top:8px">SHARE</button>';
      $('a-share').onclick = function () { if (navigator.share) navigator.share({ text: msg }).catch(function () {}); else if (navigator.clipboard) navigator.clipboard.writeText(msg).then(function () { $('a-share').textContent = 'COPIED'; }); };
    });
  });
  $('a-bioon').addEventListener('click', function () {
    var b = this; b.disabled = true; $('a-biomsg').textContent = '';
    P.register(tok()).then(function (m) { draw(m); $('a-biomsg').textContent = 'Fingerprint or face sign-in is on.'; })
      .catch(function (e) { $('a-biomsg').textContent = P.cancelled(e) ? '' : e.message; }).then(function () { b.disabled = false; });
  });
  $('a-biooff').addEventListener('click', function () {
    if (!window.confirm('Turn off fingerprint or face sign-in? You can turn it on again anytime.')) return;
    T.post('member', { action: 'pk_clear', token: tok() }).then(function (m) { if (m.token) { if (P) P.flag(false); draw(m); $('a-biomsg').textContent = 'Turned off. You can also remove the saved passkey in your phone’s password settings.'; } });
  });
  $('a-mkt').addEventListener('change', function () {
    var el = this; el.disabled = true;
    T.post('member', { action: 'marketing', token: tok(), marketing: el.checked }).then(function (r) { el.disabled = false; if (r.token) { draw(r); $('a-msg').textContent = r.marketing ? 'You’ll get our promos.' : 'Promos stopped. You can turn them back on anytime.'; } });
  });
  $('ac-qr-btn').addEventListener('click', function () {
    var open = $('ac-qr').hidden; $('ac-qr').hidden = !open; this.textContent = open ? 'HIDE QR CARD' : 'SHOW MY QR CARD';
    if (open && ME) { drawQr(ME.card_no); try { if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(function () {}); } catch (e) {} }
  });
  $('a-signout').addEventListener('click', function () { if (window.confirm('Sign out on this phone? Your card and points stay safe.')) { clear(); location.href = 'index.html'; } });
  // Delete my account (account holder) / leave this card (family member)
  function gone(own) {
    clear(); try { ['tbb_me', 'tbb_orders', 'tbb_last_order'].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {}
    if (P) P.flag(false);
    $('a-card').innerHTML = '<div class="acard"><p style="font-size:18px">' + (own ? 'Your account has been deleted. Salamat for being with us. You’re always welcome to join again.' : 'You have left the card.') + '</p></div>';
  }
  $('a-delete').addEventListener('click', function () {
    var own = ME && ME.is_owner;
    if (!own) {
      if (!window.confirm('Leave this card? You can be added again by the account holder.')) return;
      T.post('member', { action: 'delete', token: tok() }).then(function (r) { if (r.deleted) gone(false); else $('a-msg').textContent = r.error || 'Something went wrong.'; });
      return;
    }
    var pts = Number(ME.points || 0);
    $('a-delwhat').innerHTML = [
      'Your name, mobile number, email and birthday are removed.',
      'Your TBB card, your level and your ' + pts.toLocaleString('en-PH') + ' points are gone. Points can’t be brought back.',
      'Family members on your card lose access.',
      'Your TBB Wallet must be at ₱0 first.',
      'Past orders stay in our books as “Deleted customer”, with no name, number or address.',
      'This can’t be undone. You can join again anytime as a new member.'
    ].map(function (x) { return '<li>' + x + '</li>'; }).join('');
    $('a-delword').value = ''; $('a-delgo').disabled = true; $('a-delmsg').textContent = '';
    $('a-delbox').hidden = false; $('a-delete').hidden = true; $('a-delword').focus();
  });
  $('a-delword').addEventListener('input', function () { $('a-delgo').disabled = this.value.trim().toUpperCase() !== 'DELETE'; });
  $('a-delno').addEventListener('click', function () { $('a-delbox').hidden = true; $('a-delete').hidden = false; });
  $('a-delgo').addEventListener('click', function () {
    var b = this; b.disabled = true; $('a-delmsg').textContent = 'Deleting…';
    T.post('member', { action: 'delete', token: tok(), confirm: $('a-delword').value.trim().toUpperCase() }).then(function (r) {
      if (r.deleted) { gone(true); return; }
      b.disabled = false; $('a-delmsg').textContent = r.error || 'Something went wrong. Please try again.';
    });
  });
  $('a-privacy').innerHTML = window.TBB_PRIVACY || '';
  if (/[?&]code=1/.test(location.search)) $('a-codebox').open = true;
  if (/[?&]family=1/.test(location.search)) $('a-familybox').open = true;
  load();
})();
