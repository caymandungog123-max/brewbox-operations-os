/* The Brew Box — one-time codes by text (or email): sign in on a new phone, or verify the mobile/email on an account.
   TBBVerify.mount(el, { mode: 'signin' | 'verify', channel: 'sms' | 'email', token, phone, email, onDone(result), onNotFound(phoneOrEmail), autoSend }) */
(function () {
  var T = window.TBB;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var CSS = 'display:flex;flex-direction:column;gap:10px';
  var INP = 'min-height:48px;border:1px solid #CDBF9F;border-radius:12px;padding:0 14px;font:inherit;font-size:16px;background:#fff;color:#182D09;width:100%;box-sizing:border-box';
  var BTN = 'min-height:48px;border:0;border-radius:999px;background:#182D09;color:#F5EEDF;font:800 13px Manrope,system-ui,sans-serif;letter-spacing:.1em;cursor:pointer;padding:0 20px';
  function mount(el, o) {
    o = o || {}; var ch = o.channel === 'email' ? 'email' : 'sms', id = null, timer = null;
    el.innerHTML = '<div style="' + CSS + '">' +
      (o.mode === 'signin' && ch === 'sms' ? '<label style="font-size:13px;font-weight:700">Mobile number<input data-v="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="09XX XXX XXXX" value="' + esc(o.phone || '') + '" style="' + INP + ';margin-top:4px"></label>' : '') +
      (o.mode === 'signin' && ch === 'email' ? '<label style="font-size:13px;font-weight:700">Email<input data-v="email" type="email" autocomplete="email" inputmode="email" placeholder="juan@gmail.com" value="' + esc(o.email || '') + '" style="' + INP + ';margin-top:4px"></label>' : '') +
      '<button type="button" data-v="send" style="' + BTN + '">' + (ch === 'sms' ? 'TEXT ME A CODE' : 'EMAIL ME A CODE') + '</button>' +
      '<div data-v="step2" hidden style="' + CSS + '"><span data-v="sent" style="font-size:13.5px;color:#3F6421;font-weight:700"></span>' +
      '<label style="font-size:13px;font-weight:700">6-digit code<input data-v="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" placeholder="••••••" style="' + INP + ';margin-top:4px;letter-spacing:.4em;font-size:22px;text-align:center"></label>' +
      '<button type="button" data-v="check" style="' + BTN + '">CONFIRM</button></div>' +
      '<span data-v="err" role="alert" style="font-size:13.5px;color:#A12B1F;font-weight:700" hidden></span></div>';
    var q = function (k) { return el.querySelector('[data-v="' + k + '"]'); };
    function err(m) { q('err').hidden = !m; q('err').textContent = m || ''; }
    function cool(sec) {
      var b = q('send'); clearInterval(timer); b.disabled = true;
      timer = setInterval(function () { sec--; b.textContent = sec > 0 ? 'SEND AGAIN IN ' + sec + 's' : 'SEND A NEW CODE'; if (sec <= 0) { clearInterval(timer); b.disabled = false; } }, 1000);
    }
    q('send').onclick = function () {
      err(''); var b = this, body = { action: 'otp_send', channel: ch, purpose: o.mode === 'signin' ? 'signin' : 'verify' };
      if (o.mode === 'signin') { if (ch === 'sms') body.phone = q('phone').value; else body.email = q('email').value.trim(); } else body.token = o.token;
      b.disabled = true; b.textContent = 'SENDING…';
      T.post('otp', body).then(function (r) {
        if (r.error || !r.id) {
          b.disabled = false; b.textContent = ch === 'sms' ? 'TEXT ME A CODE' : 'EMAIL ME A CODE';
          // a new mobile number: go straight to the short sign-up instead of a dead end
          if (o.mode === 'signin' && r.code === 'not_found' && o.onNotFound) return o.onNotFound(ch === 'sms' ? q('phone').value : q('email').value.trim());
          return err(r.error || 'We couldn’t send the code.');
        }
        id = r.id; q('step2').hidden = false; q('sent').textContent = 'Code sent to ' + r.sent_to + '. It expires in 10 minutes.' + (ch === 'email' ? ' Not there? Check Spam or Promotions.' : ''); q('code').focus(); cool(45);
        if (ch === 'sms') autoFill();
      }).catch(function () { b.disabled = false; b.textContent = 'TRY AGAIN'; err('No connection. Please try again.'); });
    };
    // Android Chrome: read the code from the text by itself (the text ends with "@site #code"). iPhone: the keyboard offers it (autocomplete="one-time-code").
    var ac = null;
    function autoFill() {
      if (!('OTPCredential' in window) || !navigator.credentials) return;
      try { if (ac) ac.abort(); } catch (e) {}
      ac = new AbortController(); var mine = ac; setTimeout(function () { try { mine.abort(); } catch (e) {} }, 600000);
      navigator.credentials.get({ otp: { transport: ['sms'] }, signal: ac.signal }).then(function (c) {
        if (!c || !c.code || !document.body.contains(el)) return;
        q('code').value = String(c.code).replace(/\D/g, '').slice(0, 6); check();
      }).catch(function () {});
    }
    function check() {
      try { if (ac) ac.abort(); } catch (e) {}
      err(''); var c = q('code').value.replace(/\D/g, ''); if (c.length !== 6) return err('Type the 6-digit code.');
      q('check').disabled = true;
      T.post('member', { action: 'otp_check', id: id, code: c }).then(function (r) {
        q('check').disabled = false;
        if (r.error) return err(r.error);
        if (r.token) { try { localStorage.setItem('tbb_member', r.token); } catch (e) {} }
        if (o.onDone) o.onDone(r);
      }).catch(function () { q('check').disabled = false; err('No connection. Please try again.'); });
    }
    q('check').onclick = check;
    if (o.autoSend && o.mode !== 'signin') setTimeout(function () { q('send').click(); }, 0); // just joined: text the code right away
    q('code').addEventListener('input', function () { if (this.value.replace(/\D/g, '').length === 6) check(); });
  }
  window.TBBVerify = { mount: mount };
})();
