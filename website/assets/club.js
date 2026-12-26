/* The Brew Box — Brew Box Club: join invite, privacy consent, points chip */
(function () {
  'use strict';
  var T = window.TBB; if (!T) return;
  var KEY = 'tbb_member', DISMISS = 'tbb_club_dismissed';
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var PROG = null;
  var PRIVACY = '<h3 style="font-family:Fraunces,Georgia,serif;font-weight:500;font-size:20px;margin:0 0 8px">Privacy notice · Brew Box Club</h3>' +
    '<p><strong>Who we are.</strong> The Brew Box, Del Pilar Street, Upper Jasaan, Jasaan, Misamis Oriental.</p>' +
    '<p><strong>What we collect.</strong> Your name and mobile number, and your email and birthday if you give them. We also keep a record of what you order, when, and how you pay, online and at our store.</p>' +
    '<p><strong>Why.</strong> To run your membership and points, recognise you at the counter, and learn what our customers love so we can improve our menu and service. We send you promos by SMS or email <em>only</em> if you tick the promo box.</p>' +
    '<p><strong>Who sees it.</strong> Only our team and the services that run this website (hosting, database and messaging), and only for the reasons above. We never sell your information. Card details are handled by Maya and never reach us. Fingerprint or face sign-in happens on your phone: we never receive your fingerprint or face, only a security key your phone makes for our website.</p>' +
    '<p><strong>How long.</strong> While you are a member. You can stop promos or delete your membership anytime on the <a href="account.html">My Brew Box Club</a> page. Order records may be kept as long as the law requires for our books.</p>' +
    '<p><strong>Your rights.</strong> Under the Data Privacy Act of 2012 (RA 10173) you can be informed, access, correct or erase your data, object to its use, and complain to the National Privacy Commission. Questions: call 0926 288 6064 or ask us at the counter.</p>';
  window.TBB_PRIVACY = PRIVACY;

  var css = document.createElement('style');
  css.textContent = '.club-card,.club-dlg,.club-dlg *{box-sizing:border-box}.club-card{position:fixed;left:16px;bottom:16px;z-index:60;width:min(360px,calc(100% - 32px));background:#182D09;color:#F5EEDF;border-radius:22px;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:10px;font-family:Manrope,system-ui,sans-serif;animation:clubIn .45s ease}' +
    '@media (min-width:700px){.club-card{left:auto;right:24px;bottom:24px}}' +
    '@keyframes clubIn{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}' +
    '.club-x{position:absolute;top:10px;right:12px;background:transparent;border:0;color:#F5EEDF;font-size:22px;cursor:pointer;width:36px;height:36px;border-radius:50%}' +
    '.club-btn{font:inherit;font-weight:700;letter-spacing:.08em;font-size:12.5px;border:0;border-radius:999px;min-height:46px;padding:0 22px;cursor:pointer}' +
    '.club-ov{position:fixed;inset:0;z-index:70;background:rgba(14,24,6,.6);display:grid;place-items:center;padding:16px;font-family:Manrope,system-ui,sans-serif}' +
    '.club-dlg{background:#FBF8F2;color:#182D09;border-radius:26px;width:min(520px,100%);max-height:calc(100vh - 32px);overflow:auto;padding:clamp(20px,4vw,32px);display:flex;flex-direction:column;gap:12px;position:relative}' +
    '.club-dlg label{font-size:13px;font-weight:700;display:flex;flex-direction:column;gap:5px}' +
    '.club-dlg input[type=text],.club-dlg input[type=tel],.club-dlg input[type=email],.club-dlg input[type=date]{font:inherit;font-size:16px;min-height:46px;padding:10px 14px;border-radius:12px;border:1px solid #CDBF9F;background:#fff;color:#182D09;font-weight:500}' +
    '.club-check{flex-direction:row !important;align-items:flex-start;gap:10px !important;font-weight:500 !important;font-size:14px !important;cursor:pointer}' +
    '.club-check input{width:22px;height:22px;accent-color:#182D09;flex:none;margin-top:1px}' +
    '.club-priv{background:#fff;border:1px solid #E6D7BC;border-radius:14px;padding:4px 16px;font-size:13.5px;line-height:1.55;color:#4A3B2C}' +
    '.club-priv p{margin:8px 0}.club-err{color:#A3341C;font-size:13px;font-weight:600}' +
    '@media (min-width:700px){.club-chip{left:auto !important;right:24px;bottom:24px !important}}' +
    '.club-hello{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;background:#F5EEDF;color:#182D09;padding:12px clamp(16px,5vw,72px);font:500 15px/1.45 Manrope,system-ui,sans-serif;border-bottom:1px solid #E6D7BC}' +
    '.club-hello a{color:inherit}' +
    '.club-chip{position:fixed;left:16px;bottom:16px;z-index:55;background:#182D09;color:#F5EEDF;border-radius:999px;padding:10px 16px;font:700 13px Manrope,system-ui,sans-serif;text-decoration:none;box-shadow:0 10px 30px rgba(0,0,0,.25)}' +
    'body.club-open{overflow:hidden}';
  document.head.appendChild(css);

  function perk() {
    if (PROG && PROG.enabled && PROG.welcome_points > 0) return 'Join free and get <strong>' + PROG.welcome_points + ' welcome points</strong>, plus points on every order.';
    if (PROG && PROG.enabled) return 'Join free and earn <strong>points on every order</strong>' + (PROG.redeem_note ? ' — ' + esc(PROG.redeem_note) : '') + '.';
    return 'Join free to get your TBB card, member perks and be first to hear about our promos.';
  }

  function invite() {
    if (get(KEY) || document.querySelector('.club-card') || document.querySelector('.club-ov')) return;
    var c = document.createElement('div'); c.className = 'club-card'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', 'Join the Brew Box Club');
    c.innerHTML = '<button class="club-x" type="button" aria-label="Close">×</button>' +
      '<span style="font-size:11px;font-weight:700;letter-spacing:.2em;color:#C9D9A8">BREW BOX CLUB</span>' +
      '<strong style="font-family:Fraunces,Georgia,serif;font-weight:500;font-size:24px;line-height:1.15">Maayong pag-abot! Be a member.</strong>' +
      '<p style="margin:0;font-size:14.5px;line-height:1.5;opacity:.92">' + perk() + '</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="club-btn club-join" type="button" style="background:#F5EEDF;color:#182D09">JOIN FREE</button><button class="club-btn club-later" type="button" style="background:transparent;color:#F5EEDF;box-shadow:inset 0 0 0 1px rgba(245,238,223,.4)">NOT NOW</button></div>';
    document.body.appendChild(c);
    function close() { set(DISMISS, String(Date.now())); c.remove(); }
    c.querySelector('.club-x').onclick = close; c.querySelector('.club-later').onclick = close;
    c.querySelector('.club-join').onclick = function () { c.remove(); join(); };
  }

  // opts (checkout gate): { phone, requireEmail, onJoined(r) } — prefill the mobile, ask the email as required, hand back instead of the welcome screen
  function join(opts) {
    opts = opts || {};
    var ov = document.createElement('div'); ov.className = 'club-ov';
    ov.innerHTML = '<form class="club-dlg" novalidate>' +
      '<button class="club-x" type="button" aria-label="Close" style="color:#182D09">×</button>' +
      '<span style="font-size:11px;font-weight:700;letter-spacing:.2em;color:#5B3A24">BREW BOX CLUB · FREE</span>' +
      '<h2 style="font-family:Fraunces,Georgia,serif;font-weight:500;font-size:28px;margin:0;line-height:1.15">Join in one minute</h2>' +
      '<p style="margin:0;color:#4A3B2C;font-size:14.5px">' + perk() + '</p>' +
      '<label>Your name<input type="text" name="name" maxlength="60" autocomplete="name" required></label><span class="club-err" data-e="name" hidden></span>' +
      '<label>Mobile number<input type="tel" name="phone" placeholder="0917 123 4567" autocomplete="tel" inputmode="tel" required></label><span class="club-err" data-e="phone" hidden></span>' +
      '<label>Email ' + (opts.requireEmail ? '<span style="font-weight:500;color:#6B5A45">(for your receipts)</span><input type="email" name="email" autocomplete="email" inputmode="email" required>' : '<span style="font-weight:500;color:#6B5A45">(optional — for your receipts and offers)</span><input type="email" name="email" autocomplete="email">') + '</label><span class="club-err" data-e="email" hidden></span>' +
      (opts.requireEmail ? '<p style="margin:0;font-size:13px;color:#4A3B2C">' + (opts.codeBy === 'email' ? 'Next we email you a 6-digit security code to confirm it’s you. No order goes through without it.' : 'Next we text a 6-digit code to your mobile to confirm it’s you.') + '</p>' : '') +
      '<label>Birthday <span style="font-weight:500;color:#6B5A45">(optional — for a birthday treat)</span><input type="date" name="birthday"></label>' +
      '<details class="club-priv"><summary style="cursor:pointer;font-weight:700;padding:10px 0">Read the privacy notice (Data Privacy Act)</summary>' + PRIVACY + '</details>' +
      '<label class="club-check"><input type="checkbox" name="agree"><span>I have read the privacy notice and I agree to The Brew Box using my information as described. <strong>(Required)</strong></span></label><span class="club-err" data-e="agree" hidden></span>' +
      '<label class="club-check"><input type="checkbox" name="marketing"><span>Send me promos and member offers by SMS or email. I can stop these anytime. (Optional)</span></label>' +
      '<p class="club-err" data-e="form" hidden></p>' +
      '<button class="club-btn" type="submit" style="background:#182D09;color:#F5EEDF;min-height:52px" disabled>CONFIRM & JOIN</button>' +
      '</form>';
    document.body.appendChild(ov); document.body.classList.add('club-open');
    var f = ov.querySelector('form'), btn = f.querySelector('button[type=submit]');
    function close() { ov.remove(); document.body.classList.remove('club-open'); }
    f.querySelector('.club-x').onclick = close;
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.addEventListener('keydown', function k(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', k); } });
    f.agree.addEventListener('change', function () { btn.disabled = !f.agree.checked; });
    function err(k, m) { var el = f.querySelector('[data-e="' + k + '"]'); if (el) { el.textContent = m || ''; el.hidden = !m; } }
    if (opts.phone) f.phone.value = String(opts.phone).trim();
    if (opts.email && f.email) f.email.value = String(opts.email).trim();
    setTimeout(function () { f.name.focus(); }, 50);
    f.addEventListener('submit', function (e) {
      e.preventDefault(); ['name', 'phone', 'email', 'agree', 'form'].forEach(function (k) { err(k, ''); });
      if (!f.agree.checked) { err('agree', 'Please read and agree to the privacy notice to join.'); return; }
      if (opts.requireEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.value.trim())) { err('email', 'Please type your email.'); return; }
      btn.disabled = true; btn.textContent = 'JOINING…';
      T.post('member', { action: 'join', name: f.name.value, phone: f.phone.value, email: f.email.value, birthday: f.birthday.value, agree: true, marketing: f.marketing.checked }).then(function (r) {
        if (r.token) { set(KEY, r.token); try { localStorage.setItem('tbb_me', JSON.stringify({ name: f.name.value.trim(), phone: f.phone.value.trim() })); } catch (x) {}
          if (opts.onJoined) { close(); chip(r); opts.onJoined(r); return; }
          welcome(f, r); chip(r); return; }
        if (r.fields) Object.keys(r.fields).forEach(function (k) { err(k, r.fields[k]); });
        err('form', r.error || 'Something went wrong. Please try again.');
        btn.disabled = false; btn.textContent = 'CONFIRM & JOIN';
      }).catch(function () { err('form', 'We couldn’t reach our system. Check your connection and try again.'); btn.disabled = false; btn.textContent = 'CONFIRM & JOIN'; });
    });
  }
  function welcome(f, r) {
    setTimeout(function () { var x = f.querySelector('.club-x'); if (x) x.onclick = function () { var ov = f.parentNode; ov.remove(); document.body.classList.remove('club-open'); }; }, 0);
    f.innerHTML = '<button class="club-x" type="button" aria-label="Close" style="color:#182D09">×</button><span style="font-size:11px;font-weight:700;letter-spacing:.2em;color:#5B3A24">YOU’RE IN</span>' +
      '<h2 style="font-family:Fraunces,Georgia,serif;font-weight:500;font-size:30px;margin:0">Salamat, ' + esc(r.name.split(' ')[0]) + '!</h2>' +
      '<p style="margin:0;color:#4A3B2C">Welcome to the Brew Box Club.' + (r.points > 0 ? ' You already have <strong>' + r.points + ' points</strong>.' : '') + ' Your orders on this phone now count toward your membership — at the counter, just give your mobile number.</p>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="club-btn" href="menu.html" style="background:#182D09;color:#F5EEDF;display:inline-flex;align-items:center;text-decoration:none">ORDER NOW</a><a class="club-btn" href="account.html" style="background:transparent;color:#182D09;box-shadow:inset 0 0 0 1px #182D09;display:inline-flex;align-items:center;text-decoration:none">MY POINTS</a></div>';
  }
  function chip(r) {
    try { window.TBBClub.me = r; window.dispatchEvent(new CustomEvent('tbb:member', { detail: r })); } catch (e) {}
    if (/account\.html/.test(location.pathname) || document.body.classList.contains('has-tabs')) return;
    var c = document.querySelector('.club-chip') || document.createElement('a');
    c.className = 'club-chip'; if (/menu\.html/.test(location.pathname)) c.style.bottom = '92px'; c.href = 'account.html'; c.textContent = '★ ' + (r.tier_label ? r.tier_label + ' · ' : '') + (r.points || 0) + ' pts · My Club';
    document.body.appendChild(c);
    hello(r);
  }
  /* Front page: greet the signed-in member by name (once per visit) */
  function isHome() { return /(^\/$|index\.html$|app\.html$|menu\.html$)/.test(location.pathname); }
  function bar(html) {
    if (!isHome() || document.querySelector('.club-hello')) return null;
    var b = document.createElement('div'); b.className = 'club-hello'; b.setAttribute('role', 'status');
    b.innerHTML = html + '<button class="club-x" type="button" aria-label="Close" style="position:static;color:#182D09">×</button>';
    var h = document.querySelector('.tbbhead'); if (h && h.parentNode) h.parentNode.insertBefore(b, h.nextSibling); else document.body.insertBefore(b, document.body.firstChild);
    b.querySelector('.club-x').onclick = function () { try { sessionStorage.setItem('tbb_hello', '1'); } catch (e) {} b.remove(); };
    return b;
  }
  function hello(r) {
    try { if (sessionStorage.getItem('tbb_hello')) return; } catch (e) {}
    var hr = new Date(Date.now() + 8 * 3600e3).getUTCHours(), g = hr < 12 ? 'Maayong buntag' : hr < 18 ? 'Maayong hapon' : 'Maayong gabii';
    bar('<span><strong>' + g + ', ' + esc(r.first_name || String(r.name || '').split(' ')[0]) + '!</strong> ' + (r.tier_label ? esc(r.tier_label) + ' member · ' : '') + (r.points || 0) + ' points on your TBB card.</span>' +
      '<span style="display:flex;gap:8px;flex-wrap:wrap"><a class="club-btn" href="menu.html" style="background:#182D09;color:#F5EEDF;text-decoration:none;display:inline-flex;align-items:center;min-height:40px">ORDER</a><a class="club-btn" href="account.html" style="background:transparent;color:#182D09;box-shadow:inset 0 0 0 1px #182D09;text-decoration:none;display:inline-flex;align-items:center;min-height:40px">MY CARD</a></span>');
  }
  /* Signed out, but this phone used fingerprint sign-in before: offer it on the front page */
  function welcomeBack() {
    var P = window.TBBPasskey; if (!P || !P.flag() || !P.supported()) return false;
    var b = bar('<span><strong>Welcome back!</strong> Sign in with your fingerprint or face.</span><span style="display:flex;gap:8px"><button class="club-btn club-pk" type="button" style="background:#182D09;color:#F5EEDF;min-height:40px">SIGN IN</button></span>');
    if (!b) return true;
    b.querySelector('.club-pk').onclick = function () {
      var btn = this; btn.disabled = true;
      P.signIn().then(function (m) { b.remove(); try { localStorage.setItem('tbb_me', JSON.stringify({ name: m.me_name || m.name })); } catch (x) {} chip(m); })
        .catch(function (e) { btn.disabled = false; if (!P.cancelled(e)) { var sp = b.querySelector('span'); sp.innerHTML = esc(e.message) + ' <a href="account.html?code=1">Use a code from the counter</a>'; } });
    };
    return true;
  }

  window.TBBClub = { token: function () { return get(KEY); }, join: join, privacy: PRIVACY };

  T.rest('loyalty_settings?select=enabled,points_per_peso,welcome_points,redeem_note,popup_enabled,popup_delay_s&id=eq.1').then(function (rows) {
    PROG = rows[0] || null;
    var tok = get(KEY);
    if (tok) {
      T.post('member', { action: 'me', token: tok }).then(function (r) { if (r.token) chip(r); else if (r._status === 404) set(KEY, null); });
      return;
    }
    if (welcomeBack()) return;
    var d = Number(get(DISMISS) || 0);
    if (!PROG || !PROG.popup_enabled || /account\.html|order\.html/.test(location.pathname) || Date.now() - d < 3 * 864e5) return;
    setTimeout(invite, (PROG.popup_delay_s || 8) * 1000);
  }).catch(function () {});
})();
