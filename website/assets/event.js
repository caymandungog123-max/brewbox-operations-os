/* The customer's catering event page: event details, estimate, the bill, payments and a chat with the team.
   Everything goes through the member function with the event's private link (ref + t); nothing reads the database directly.
   A payment shows as paid only after the server has asked HitPay itself (or the team confirmed a bank transfer). */
(function () {
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var q = new URLSearchParams(location.search), ref = (q.get('ref') || '').toUpperCase(), tok = q.get('t') || '', payRef = (q.get('p') || '').toUpperCase();
  var data = null, timer = null, sending = false, lastCount = -1;
  var STAT = { new: ['Received', ''], contacted: ['We’re in touch', 'wait'], quoted: ['Bill sent', 'wait'], confirmed: ['Confirmed', 'ok'], completed: ['Done — thank you!', 'ok'], declined: ['Not booked', 'bad'], cancelled: ['Cancelled', 'bad'] };
  var PST = { pending: ['Waiting for payment', 'wait'], to_confirm: ['Checking our account', 'wait'], paid: ['Paid', 'ok'], failed: ['Didn’t go through', 'bad'], expired: ['Timed out', ''], rejected: ['Not found in our account', 'bad'] };
  var METHOD = { hitpay: 'online', bank: 'bank transfer', qr: 'QR', cash: 'cash' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function day(d) { return d ? new Date(d + 'T00:00:00+08:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' }) : ''; }
  function when(iso) { return new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }); }
  function time(t) { if (!t) return ''; var h = +t.slice(0, 2), m = t.slice(3, 5); return ((h % 12) || 12) + ':' + m + (h < 12 ? ' AM' : ' PM'); }
  function toast(m) { var e = $('ev-toast'); e.textContent = m; e.hidden = false; clearTimeout(e._t); e._t = setTimeout(function () { e.hidden = true; }, 4500); }
  function call(action, extra) { return T.post('member', Object.assign({ action: action, ref: ref, t: tok }, extra || {})); }
  function payErr(m) { var e = $('ev-pay-err'); e.textContent = m || ''; e.hidden = !m; }

  function missing() {
    $('ev-title').textContent = 'Your event'; $('ev-missing').hidden = false; $('ev-main').hidden = true;
    var saved = []; try { saved = JSON.parse(localStorage.getItem('tbb_events') || '[]'); } catch (e) {}
    if (saved.length) $('ev-saved').innerHTML = '<p style="margin-top:10px;font-weight:700">Events saved on this phone:</p>' + saved.map(function (e) { return '<p><a href="event.html?ref=' + encodeURIComponent(e.ref) + '&t=' + encodeURIComponent(e.t) + '">' + esc(e.type || 'Event') + ' · ' + esc(day(e.date)) + ' (' + esc(e.ref) + ')</a></p>'; }).join('');
  }
  function remember(ev) {
    try { var keep = JSON.parse(localStorage.getItem('tbb_events') || '[]').filter(function (e) { return e && e.ref !== ev.ref; }); keep.unshift({ ref: ev.ref, t: tok, type: ev.event_type, date: ev.event_date }); localStorage.setItem('tbb_events', JSON.stringify(keep.slice(0, 10))); } catch (e) {}
  }

  function draw(d) {
    data = d; var ev = d.event, b = d.bill;
    remember(ev);
    $('ev-missing').hidden = true; $('ev-main').hidden = false;
    $('ev-title').textContent = ev.event_type + (ev.celebrants ? ' — ' + ev.celebrants : '');
    $('ev-sub').textContent = day(ev.event_date) + ' · ' + ev.venue + (ev.city ? ', ' + ev.city : '') + ' · Ref ' + ev.ref;
    document.title = ev.event_type + ' · ' + day(ev.event_date) + ' · The Brew Box catering';
    var s = STAT[ev.status] || [ev.status, '']; $('ev-status').textContent = s[0].toUpperCase(); $('ev-status').className = 'pill ' + s[1];
    $('ev-details').innerHTML = '<dt>Date</dt><dd>' + esc(day(ev.event_date)) + (ev.start_time ? ', from ' + esc(time(ev.start_time)) : '') + (ev.hours ? ' · ' + esc(ev.hours) + ' hours' : '') + '</dd>' +
      '<dt>Venue</dt><dd>' + esc(ev.venue) + (ev.city ? ', ' + esc(ev.city) : '') + '</dd><dt>' + (ev.cup_price ? 'Cups' : 'Guests') + '</dt><dd>' + esc(ev.pax) + (ev.cup_price ? ' × ' + peso(ev.cup_price) : '') + '</dd>' + ((ev.drinks || []).length ? '<dt>Flavors</dt><dd>' + esc(ev.drinks.join(', ')) + '</dd>' : '') + ((ev.sizes || []).length ? '<dt>Sizes</dt><dd>' + esc(ev.sizes.join(', ')) + '</dd>' : '') +
      (ev.package ? '<dt>Package</dt><dd>' + esc(ev.package) + '</dd>' : '') + (ev.budget ? '<dt>Your budget</dt><dd>' + peso(ev.budget) + '</dd>' : '') + '<dt>Name</dt><dd>' + esc(ev.name) + '</dd>';
    // estimate (before the bill)
    $('ev-nobill').hidden = !!b; $('ev-bill').hidden = !b;
    if (!b) {
      var e = ev.estimate;
      $('ev-estimate').innerHTML = e && e.lines ? '<div style="background:#FBF8F2;border-radius:16px;padding:12px 16px;font-size:14.5px"><div style="font-size:12px;font-weight:800;letter-spacing:.14em;color:#5B3A24">YOUR ESTIMATE</div>' +
        e.lines.map(function (l) { return '<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0"><span>' + esc(l.label) + '</span><span>' + peso(l.amount) + '</span></div>'; }).join('') +
        '<div style="display:flex;justify-content:space-between;gap:10px;border-top:1px solid #E6D7BC;margin-top:6px;padding-top:6px;font-weight:800"><span>Total</span><span>' + peso(ev.estimate_total) + '</span></div></div>' : '';
    } else {
      var bal = b.balance, paid = b.paid, pct = b.total ? Math.min(100, Math.round(paid / b.total * 100)) : 0;
      $('ev-balance').textContent = peso(bal); $('ev-bar').style.width = pct + '%';
      $('ev-paidof').innerHTML = 'Paid <strong>' + peso(paid) + '</strong> of ' + peso(b.total);
      $('ev-billkv').innerHTML = '<dt>Total</dt><dd>' + peso(b.total) + '</dd>' + (b.down ? '<dt>Down payment</dt><dd>' + peso(b.down) + (b.down_left > 0 ? ' — to confirm your booking' : ' ✓') + '</dd>' : '') +
        (b.due && bal > 0 ? '<dt>Balance due</dt><dd>' + esc(day(b.due)) + '</dd>' : '') + '<dt>Bill sent</dt><dd>' + esc(when(b.sent_at)) + '</dd>';
      $('ev-billnote').hidden = !b.note; $('ev-billnote').textContent = b.note || '';
      $('ev-paid-all').hidden = bal > 0;
      var online = d.can_pay_online && bal > 0;
      $('ev-pay').hidden = !online;
      if (online) {
        $('ev-pay-down').hidden = !(b.down_left > 0 && b.down_left < bal); $('ev-pay-down').textContent = 'PAY DOWN PAYMENT ' + peso(b.down_left);
        $('ev-pay-bal').textContent = (b.down_left > 0 && b.down_left < bal ? 'PAY THE FULL ' : 'PAY ') + peso(bal);
        $('ev-part-amt').max = bal; $('ev-part-amt').min = Math.min(100, bal); $('ev-pay-part').hidden = bal <= 100;
      }
      $('ev-qrbox').hidden = !d.pay_qr || bal <= 0;
      if (d.pay_qr && bal > 0) {
        var due1 = b.down_left > 0 ? b.down_left : bal;
        $('ev-qr-amt-t').textContent = (b.down_left > 0 && b.down_left < bal ? 'Down payment: ' : 'To pay: ') + peso(due1); $('ev-qr-full').hidden = !(b.down_left > 0 && b.down_left < bal); $('ev-qr-full').textContent = 'or pay the full ' + peso(bal);
        if (!$('ev-qr-amt').value) $('ev-qr-amt').value = due1;
      }
      var bk = b.bank;
      $('ev-bankbox').hidden = !(bk && bk.account_no) || bal <= 0;
      if (bk && bk.account_no) {
        $('ev-bankinfo').innerHTML = '<span>' + esc(bk.bank || 'Bank') + '</span><b>' + esc(bk.account_no) + '</b><span>' + esc(bk.account_name || '') + '</span>' +
          '<span class="hint" style="font-size:13px;color:#6B5A45">Put <strong>' + esc(ev.ref) + '</strong> in the transfer remarks.' + (bk.note ? ' ' + esc(bk.note) : '') + '</span>' +
          '<button type="button" class="btn" id="ev-copy" style="background:#EFE6D3;color:#182D09;align-self:flex-start;min-height:40px">COPY ACCOUNT NUMBER</button>';
        $('ev-copy').onclick = function () { (navigator.clipboard ? navigator.clipboard.writeText(String(bk.account_no).replace(/[\s-]/g, '')) : Promise.reject()).then(function () { toast('Account number copied.'); }).catch(function () { toast(bk.account_no); }); };
        if (!$('ev-bank-amt').value) $('ev-bank-amt').value = b.down_left > 0 ? b.down_left : bal;
      }
      var ps = d.payments || [];
      $('ev-pays').innerHTML = ps.length ? '<h3 style="font-size:17px;margin-bottom:4px">Payments</h3>' + ps.map(function (p) {
        var st = PST[p.status] || [p.status, ''];
        return '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;border-top:1px solid #EFE6D3;padding:8px 0;font-size:14.5px"><span><strong>' + peso(p.amount) + '</strong> ' + esc(METHOD[p.method] || p.method) + (p.paid_with ? ' (' + esc(p.paid_with) + ')' : '') + (p.bank_ref ? ' · ref ' + esc(p.bank_ref) : '') + (p.test ? ' · TEST' : '') + '<br><span class="hint" style="font-size:12.5px;color:#6B5A45">' + esc(when(p.at)) + ' · ' + esc(p.ref) + '</span></span><span class="pill ' + st[1] + '">' + esc(st[0]).toUpperCase() + '</span></div>';
      }).join('') : '';
    }
    drawChat(d.messages || []);
  }
  function drawChat(list) {
    var box = $('ev-msgs'), atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    box.innerHTML = list.length ? list.map(function (m) {
      var cls = m.from === 'customer' ? 'c' : m.from === 'system' ? 'sys' : 's';
      return '<div class="m ' + cls + '">' + (m.from === 'store' ? '<strong style="font-size:12px;display:block">The Brew Box</strong>' : '') + esc(m.body) + '<small>' + esc(when(m.at)) + '</small></div>';
    }).join('') : '<p class="hint" style="color:#6B5A45;font-size:14px">Ask us anything about your event — menu, setup, timing, payment. We usually reply within store hours (8 AM–11 PM).</p>';
    if (atEnd || lastCount < 0) box.scrollTop = box.scrollHeight;
    if (lastCount >= 0 && list.length > lastCount && list[list.length - 1].from !== 'customer') toast(list[list.length - 1].from === 'system' ? 'Your event was updated.' : 'New message from The Brew Box');
    lastCount = list.length;
  }
  function load(read) {
    return call('cat_view', { read: !!read && !document.hidden }).then(function (r) {
      if (r && r.ok) draw(r); else if (!data) missing();
    }).catch(function () { if (!data) $('ev-sub').textContent = 'No connection. Pull down to try again.'; });
  }
  function poll() { clearInterval(timer); timer = setInterval(function () { if (!document.hidden) load(true); }, 10000); }

  function pay(kind, amount) {
    payErr('');
    var btns = document.querySelectorAll('#ev-pay .btn'); Array.prototype.forEach.call(btns, function (b) { b.disabled = true; });
    call('cat_pay', { kind: kind, amount: amount }).then(function (r) {
      Array.prototype.forEach.call(btns, function (b) { b.disabled = false; });
      if (r && r.redirectUrl && /^https:\/\/[a-z0-9.-]*hit-pay\.com\//i.test(r.redirectUrl)) { location.href = r.redirectUrl; return; }
      payErr((r && r.error) || 'We couldn’t open the payment page. Please try again, or pay by bank transfer.');
    }).catch(function () { Array.prototype.forEach.call(btns, function (b) { b.disabled = false; }); payErr('No connection. Please try again.'); });
  }
  $('ev-pay-down').addEventListener('click', function () { pay('down'); });
  $('ev-pay-bal').addEventListener('click', function () { pay('balance'); });
  $('ev-part-form').addEventListener('submit', function (e) {
    e.preventDefault(); var a = Math.round(Number($('ev-part-amt').value)), bal = data && data.bill ? data.bill.balance : 0;
    if (!(a >= Math.min(100, bal))) return payErr('Enter at least ' + peso(Math.min(100, bal)) + '.');
    if (a > bal) return payErr('That’s more than your ' + peso(bal) + ' balance.');
    pay(a === bal ? 'balance' : 'partial', a);
  });
  function sent(form, amtId, refId, qr) { form.addEventListener('submit', function (e) {
    e.preventDefault(); payErr('');
    var a = Math.round(Number($(amtId).value)), rf = $(refId).value.trim();
    if (!(a >= 1)) return payErr('Enter the amount you sent.');
    if (rf.length < 4) return payErr('Add the reference number from your bank or app so we can find it.');
    var b = this.querySelector('button'); b.disabled = true;
    call('cat_bank', { amount: a, bank_ref: (qr ? 'QR ' : '') + rf }) // "QR " in front tells the server it came through our QR, not the bank account
    .then(function (r) {
      b.disabled = false;
      if (r && r.ok) { $(refId).value = $(amtId).value = ''; if (!qr) $('ev-bank-sent').open = false; toast('Thanks! Our team will confirm it here.'); load(); return; }
      payErr((r && r.error) || 'Please try again.');
    }).catch(function () { b.disabled = false; payErr('No connection. Please try again.'); });
  }); }
  sent($('ev-qr-form'), 'ev-qr-amt', 'ev-qr-ref', true); sent($('ev-bank-form'), 'ev-bank-amt', 'ev-bank-ref', false);
  $('ev-msg-form').addEventListener('submit', function (e) {
    e.preventDefault(); if (sending) return;
    var inp = $('ev-msg'), body = inp.value.trim(), er = $('ev-msg-err'); er.hidden = true; if (!body) return;
    sending = true;
    call('cat_send', { body: body }).then(function (r) {
      sending = false;
      if (r && r.ok) { inp.value = ''; load(true); return; }
      er.textContent = (r && r.error) || 'Please try again.'; er.hidden = false;
    }).catch(function () { sending = false; er.textContent = 'No connection. Please try again.'; er.hidden = false; });
  });
  $('ev-msg').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); $('ev-msg-form').requestSubmit(); } });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && data) load(true); });

  if (!/^CAT-\d{6}-[A-Z0-9]{4}$/.test(ref) || !/^[0-9a-f-]{36}$/i.test(tok)) { missing(); return; }
  // back from HitPay: check the payment with HitPay (through our server) before showing it
  var first = payRef ? call('cat_check', { pay_ref: payRef }).then(function (r) {
    history.replaceState(null, '', location.pathname + '?ref=' + encodeURIComponent(ref) + '&t=' + encodeURIComponent(tok));
    if (r && r.status === 'paid') toast('✓ Payment received — ' + peso(r.amount) + '. Thank you!');
    else if (r && r.status === 'pending') { toast('We’re waiting for HitPay to confirm your payment. This page updates by itself.'); setTimeout(function () { call('cat_check', { pay_ref: payRef }).then(function () { load(); }); }, 8000); }
    else if (r && (r.status === 'failed' || r.status === 'expired')) toast('The payment didn’t go through. You can try again.');
  }).catch(function () {}) : Promise.resolve();
  first.then(function () { return load(true); }).then(poll);
})();
