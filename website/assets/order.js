/* The Brew Box — order status page */
(function () {
  'use strict';
  var T = window.TBB, q = new URLSearchParams(location.search);
  var ref = q.get('ref'), token = q.get('t'), ret = q.get('r');
  if (!ref || !token) { try { var last = JSON.parse(localStorage.getItem('tbb_last_order') || '{}'); ref = ref || last.ref; token = token || last.token; } catch (e) {} }
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var STEPS = [['new', 'Order received'], ['preparing', 'Preparing'], ['ready', 'Ready'], ['completed', 'Enjoy!']];
  var tries = 0, timer = null;

  function show(o) {
    $('loading').hidden = true; $('content').hidden = false;
    $('o-ref').textContent = o.ref;
    $('o-name').textContent = o.name;
    $('o-test').hidden = !o.is_test;
    $('o-type').textContent = o.order_type === 'dine_in' ? 'Dine-in' + (o.table_no ? ' · Table ' + o.table_no : '') : 'Take-out';
    $('o-items').innerHTML = (o.items || []).map(function (l) {
      var meta = [l.size, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(' · ');
      return '<div style="display: flex; justify-content: space-between; gap: 12px; padding: 6px 0"><span>' + l.qty + ' × ' + esc(l.name) + (meta ? '<br><span style="font-size: 13px; color: #6B5A45">' + esc(meta) + '</span>' : '') + '</span><span style="font-weight: 700">' + T.peso(l.total) + '</span></div>';
    }).join('');
    $('o-total').textContent = T.peso(o.total);

    var ps = o.payment_status, pill = $('o-pay'), head = $('o-head'), sub = $('o-sub'), retry = $('o-retry');
    retry.hidden = true; if (!o.can_retry) retry.removeAttribute('data-k');
    var tone = { ok: 'background:#E4ECD5;color:#2F4D18', wait: 'background:#F4E2C4;color:#7A4A12', bad: 'background:#F3D9D2;color:#8A2A14' };
    if (ps === 'paid') { pill.textContent = 'PAID'; pill.style.cssText = tone.ok; head.textContent = 'Salamat, ' + o.name + '! You’re all paid.'; sub.textContent = 'We’re on it. Show this reference at the counter.'; }
    else if (ps === 'pay_at_counter' && o.qr_ref) { pill.textContent = 'CHECKING QR PAYMENT'; pill.style.cssText = tone.wait; head.textContent = 'Salamat, ' + o.name + '! Your order is in.'; sub.textContent = 'We’re checking your QR payment. If it doesn’t match, our team will ask you at the counter.'; }
    else if (ps === 'pay_at_counter') { pill.textContent = 'PAY AT COUNTER'; pill.style.cssText = tone.wait; head.textContent = 'Salamat, ' + o.name + '! Your order is in.'; sub.textContent = 'Please pay at the counter — just give them your order reference.'; }
    else if (ps === 'pending') { pill.textContent = 'CHECKING PAYMENT'; pill.style.cssText = tone.wait; head.textContent = 'Confirming your payment…'; sub.textContent = ret === 'success' ? 'Maya is confirming your payment. This usually takes a few seconds.' : 'Waiting for your payment to be confirmed by Maya.'; }
    else { pill.textContent = ps === 'expired' ? 'EXPIRED' : ps === 'cancelled' ? 'CANCELLED' : ps === 'refunded' ? 'REFUNDED' : 'NOT PAID'; pill.style.cssText = tone.bad;
      head.textContent = ps === 'refunded' ? 'This order was refunded.' : 'Your payment didn’t go through.';
      sub.textContent = ps === 'refunded' ? '' : (o.payment_error ? o.payment_error + ' ' : '') + 'You were not charged.'; retry.hidden = ps === 'refunded'; }
    if (o.can_retry && retry.getAttribute('data-k') !== ps) {
      retry.setAttribute('data-k', ps);
      retry.innerHTML = '<div style="display:flex;flex-wrap:wrap;gap:10px"><button type="button" class="btn" id="o-again" style="background:#182D09;color:#F5EEDF;border:0;cursor:pointer">' + (ps === 'pending' ? (o.gateway === 'xendit' ? 'FINISH PAYING WITH GCASH' : 'FINISH PAYING WITH MAYA') : 'TRY PAYING AGAIN') + '</button>' +
        '<button type="button" class="btn" id="o-counter" style="background:transparent;color:#182D09;box-shadow:inset 0 0 0 1px #182D09;border:0;cursor:pointer">PAY AT THE COUNTER INSTEAD</button></div>' +
        (o.is_test ? '<p style="margin-top:12px;background:#F4E2C4;color:#5B3A24;border-radius:12px;padding:10px 12px;font-size:13.5px;line-height:1.5">' + (o.gateway === 'xendit' ? '<strong>Test mode:</strong> Xendit shows a practice GCash page — no real money moves.' : '<strong>Test mode: real cards are always declined.</strong> Use test card 4123 4501 3100 0508 · 12/30 · CVV 111, or Maya wallet 09900100900 · Password@1 · OTP 123456.') + '</p>' : '') +
        '<p id="o-act-err" hidden style="margin-top:10px;color:#8A2A14;font-weight:600"></p>';
      $('o-again').onclick = function () { act('retry', this); };
      $('o-counter').onclick = function () { act('pay_at_counter', this); };
    }
    if (o.can_retry) retry.hidden = false;
    else if (!retry.hidden) retry.innerHTML = '<a class="btn" href="menu.html" style="background: #182D09; color: #F5EEDF">ORDER AGAIN</a>';
    pill.style.cssText += ';font-size:12px;font-weight:700;letter-spacing:.08em;padding:5px 12px;border-radius:999px';

    var idx = Math.max(0, STEPS.map(function (s) { return s[0]; }).indexOf(o.status));
    var cancelled = o.status === 'cancelled';
    $('o-steps').innerHTML = cancelled ? '<div style="color:#8A2A14;font-weight:700">This order was cancelled by the store. Please talk to our team at the counter or call 0926 288 6064.</div>' :
      STEPS.map(function (s, i) {
        var on = i <= idx && (ps === 'paid' || ps === 'pay_at_counter');
        return '<div style="flex:1;min-width:70px;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center"><span style="width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-weight:700;' + (on ? 'background:#182D09;color:#F5EEDF' : 'background:#EFE6D3;color:#6B5A45') + '">' + (i + 1) + '</span><span style="font-size:13px;font-weight:' + (i === idx && on ? '700' : '500') + '">' + s[1] + '</span></div>';
      }).join('');
    $('o-steps-wrap').hidden = !(ps === 'paid' || ps === 'pay_at_counter' || cancelled);

    clearTimeout(timer);
    if (ps === 'pending' && tries < 40) timer = setTimeout(poll, tries < 10 ? 3000 : 8000);
    else if ((ps === 'paid' || ps === 'pay_at_counter') && o.status !== 'completed' && !cancelled) timer = setTimeout(poll, 15000);
  }
  function act(action, btn) {
    btn.disabled = true; var label = btn.textContent; btn.textContent = 'ONE MOMENT…';
    T.post('order-status', { ref: ref, token: token, action: action }).then(function (r) {
      if (r.redirectUrl) { location.href = r.redirectUrl; return; }
      if (r.error) { var e = $('o-act-err'); e.textContent = r.error; e.hidden = false; btn.disabled = false; btn.textContent = label; return; }
      ret = null; show(r);
    }).catch(function () { var e = $('o-act-err'); e.textContent = 'We couldn’t reach our ordering system. Please try again.'; e.hidden = false; btn.disabled = false; btn.textContent = label; });
  }
  function fail(msg) { $('loading').hidden = true; $('content').hidden = true; $('error').hidden = false; $('error-text').textContent = msg; }
  function poll() {
    tries++;
    T.post('order-status', { ref: ref, token: token }).then(function (o) {
      if (o.error) return fail(o.error === 'Order not found.' ? 'We couldn’t find that order. Please check your link, or ask our team at the counter.' : o.error);
      show(o);
    }).catch(function () {
      if (tries < 5) timer = setTimeout(poll, 3000); else fail('We couldn’t reach our ordering system. Please check your connection and refresh this page.');
    });
  }
  if (!ref || !token) fail('No order to show. Place an order from our menu first.'); else poll();
})();
