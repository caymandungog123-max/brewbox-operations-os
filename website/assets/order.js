/* The Brew Box — order status page */
(function () {
  'use strict';
  var T = window.TBB, q = new URLSearchParams(location.search);
  var ref = q.get('ref'), token = q.get('t'), ret = q.get('r');
  if (!ref || !token) { try { var last = JSON.parse(localStorage.getItem('tbb_last_order') || '{}'); ref = ref || last.ref; token = token || last.token; } catch (e) {} }
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var STEPS = [['new', 'Order received'], ['preparing', 'Preparing'], ['ready', 'Ready'], ['completed', 'Enjoy!']];
  var tries = 0, timer = null, last = null, sentReceipt = null;
  function unreadOpen() { return false; }

  /* "Order another batch": more food, a container, anything — a new order linked to this one (no editing, no confusion) */
  function drawBatch(o) {
    var due = $('o-due'), isD = o.order_type === 'delivery';
    due.hidden = !(o.container_due > 0) || o.status === 'cancelled';
    due.textContent = '📦 Our team added containers to your order. Please pay ' + T.peso(o.container_due) + ' more ' + (isD ? 'to your rider.' : 'at the counter.');
    var b = o.batch || {}, box = $('o-batch'), list = b.list || [], html = '';
    if (b.of) html += '<div style="font-size: 13px; font-weight: 800; letter-spacing: .08em; color: #6A4A00">BATCH ' + esc(b.no) + ' OF ORDER ' + esc(b.of) + '</div>';
    if (list.length) html += '<div style="display: flex; flex-direction: column; gap: 4px; font-size: 14px">' + list.map(function (k) {
      return '<div style="display: flex; justify-content: space-between; gap: 10px"><span>' + (k.mine ? '<strong>' : '') + 'Batch ' + esc(k.no) + ' · ' + esc(k.ref) + (k.mine ? ' (this one)</strong>' : '') + '</span><span style="color: #6B5A45">' + (k.status === 'cancelled' ? 'cancelled' : T.peso(k.total) + (k.paid ? ' · paid' : '')) + '</span></div>';
    }).join('') + '</div>';
    if (b.can_add && o.status !== 'cancelled') {
      var how = o.order_type === 'dine_in' ? 'Same table' + (o.table_no ? ' (' + esc(o.table_no) + ')' : '') + ' — we’ll bring it to you.' : isD ? 'Same rider, same address — no extra delivery fee.' : 'Same pickup — we’ll hand it over with your order.';
      html += '<div><strong style="font-size: 17px">Want something more?</strong><div style="font-size: 14px; color: #4A3B2C">' + how + '</div></div>' +
        '<a class="btn" href="menu.html?batch=' + encodeURIComponent(o.ref) + '&bt=' + encodeURIComponent(token) + '" style="background: #182D09; color: #F5EEDF; text-align: center">➕ ORDER ANOTHER BATCH</a>';
    }
    box.innerHTML = html; box.hidden = !html;
  }

  var stopped = false; window.TBBOrderStop = function () { stopped = true; clearTimeout(timer); }; // the order was cancelled or voided
  function show(o) {
    if (stopped) return;
    $('loading').hidden = true; $('content').hidden = false;
    $('o-ref').textContent = o.ref;
    $('o-name').textContent = o.name;
    $('o-test').hidden = !o.is_test;
    var isD = o.order_type === 'delivery';
    $('o-type').textContent = o.order_type === 'dine_in' ? 'Dine-in' + (o.table_no ? ' · Table ' + o.table_no : '') : isD ? 'Delivery' + (o.delivery && o.delivery.fee ? ' · fee ' + T.peso(o.delivery.fee) : '') : 'Take-out';
    var CTM = T.SUPABASE_URL + '/storage/v1/object/public/site-media/';
    $('o-items').innerHTML = (o.items || []).map(function (l) {
      if (l.kind === 'container') return '<div style="display: flex; align-items: center; gap: 10px; padding: 6px 0">' + (l.img ? '<img src="' + CTM + esc(l.img) + '" alt="" style="width: 40px; height: 40px; border-radius: 10px; object-fit: cover; flex: none; background: #EFE6D3">' : '<span aria-hidden="true" style="width: 40px; height: 40px; border-radius: 10px; flex: none; background: #EFE6D3; display: grid; place-items: center">📦</span>') + '<span style="flex: 1">' + l.qty + ' × ' + esc(l.name) + '<br><span style="font-size: 13px; color: #6B5A45">' + T.peso(l.unit) + ' each · ' + (l.source === 'team' ? 'added by our team' : 'container' + (l.for && l.for.length ? ' for ' + esc(l.for.join(', ')) : '')) + '</span></span><span style="font-weight: 700">' + T.peso(l.total) + '</span></div>';
      var meta = [l.size, l.bean, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(' · ');
      return '<div style="display: flex; justify-content: space-between; gap: 12px; padding: 6px 0"><span>' + l.qty + ' × ' + esc(l.name) + (meta ? '<br><span style="font-size: 13px; color: #6B5A45">' + esc(meta) + '</span>' : '') + '</span><span style="font-weight: 700">' + T.peso(l.total) + '</span></div>';
    }).join('');
    $('o-total').textContent = T.peso(o.total);
    drawBatch(o);

    var ps = o.payment_status, pill = $('o-pay'), head = $('o-head'), sub = $('o-sub'), retry = $('o-retry');
    retry.hidden = true; if (!o.can_retry) retry.removeAttribute('data-k');
    var tone = { ok: 'background:#E4ECD5;color:#2F4D18', wait: 'background:#F4E2C4;color:#7A4A12', bad: 'background:#F3D9D2;color:#8A2A14' };
    if (ps === 'paid') { pill.textContent = 'PAID'; pill.style.cssText = tone.ok; head.textContent = 'Salamat, ' + o.name + '! You’re all paid.'; sub.textContent = 'We’re on it. Show this reference at the counter.'; }
    else if (ps === 'pay_at_counter' && o.qr_ref) { pill.textContent = 'CHECKING QR PAYMENT'; pill.style.cssText = tone.wait; head.textContent = 'Salamat, ' + o.name + '! Your order is in.'; sub.textContent = 'We’re checking your QR payment. If it doesn’t match, our team will ask you at the counter.'; }
    else if (ps === 'pay_at_counter' && isD) { pill.textContent = 'CASH ON DELIVERY'; pill.style.cssText = tone.wait; head.textContent = 'Salamat, ' + o.name + '! Your order is in.'; sub.textContent = 'Please prepare ' + T.peso(o.total) + ' for your rider.'; }
    else if (ps === 'pay_at_counter') { pill.textContent = 'PAY AT COUNTER'; pill.style.cssText = tone.wait; head.textContent = 'Salamat, ' + o.name + '! Your order is in.'; sub.textContent = 'Please pay at the counter — just give them your order reference.'; }
    else if (ps === 'pending') { pill.textContent = 'CHECKING PAYMENT'; pill.style.cssText = tone.wait; head.textContent = 'Confirming your payment…'; var gn = o.gateway === 'paymongo' ? 'PayMongo' : o.gateway === 'hitpay' ? 'HitPay' : o.gateway === 'xendit' ? 'GCash' : 'Maya'; sub.textContent = ret === 'success' ? gn + ' is confirming your payment. This usually takes a few seconds.' : 'Waiting for your payment to be confirmed by ' + gn + '.'; }
    else { pill.textContent = ps === 'expired' ? 'EXPIRED' : ps === 'cancelled' ? 'CANCELLED' : ps === 'refunded' ? 'REFUNDED' : 'NOT PAID'; pill.style.cssText = tone.bad;
      head.textContent = ps === 'refunded' ? 'This order was refunded.' : 'Your payment didn’t go through.';
      sub.textContent = ps === 'refunded' ? '' : (o.payment_error ? o.payment_error + ' ' : '') + 'You were not charged.'; retry.hidden = ps === 'refunded'; }
    if (o.can_retry && retry.getAttribute('data-k') !== ps) {
      retry.setAttribute('data-k', ps);
      retry.innerHTML = '<div style="display:flex;flex-wrap:wrap;gap:10px"><button type="button" class="btn" id="o-again" style="background:#182D09;color:#F5EEDF;border:0;cursor:pointer">' + (ps === 'pending' ? (o.gateway === 'xendit' ? 'FINISH PAYING WITH GCASH' : o.gateway === 'paymongo' || o.gateway === 'hitpay' ? 'FINISH PAYING ONLINE' : 'FINISH PAYING WITH MAYA') : 'TRY PAYING AGAIN') + '</button>' +
        '<button type="button" class="btn" id="o-counter" style="background:transparent;color:#182D09;box-shadow:inset 0 0 0 1px #182D09;border:0;cursor:pointer">PAY AT THE COUNTER INSTEAD</button></div>' +
        (o.is_test ? '<p style="margin-top:12px;background:#F4E2C4;color:#5B3A24;border-radius:12px;padding:10px 12px;font-size:13.5px;line-height:1.5">' + (o.gateway === 'xendit' ? '<strong>Test mode:</strong> Xendit shows a practice GCash page — no real money moves.' : o.gateway === 'paymongo' ? '<strong>Test mode:</strong> PayMongo shows a practice payment page — no real money moves.' : '<strong>Test mode: real cards are always declined.</strong> Use test card 4123 4501 3100 0508 · 12/30 · CVV 111, or Maya wallet 09900100900 · Password@1 · OTP 123456.') + '</p>' : '') +
        '<p id="o-act-err" hidden style="margin-top:10px;color:#8A2A14;font-weight:600"></p>';
      $('o-again').onclick = function () { act('retry', this); };
      $('o-counter').onclick = function () { act('pay_at_counter', this); };
    }
    if (o.can_retry) retry.hidden = false;
    else if (!retry.hidden) retry.innerHTML = '<a class="btn" href="menu.html" style="background: #182D09; color: #F5EEDF">ORDER AGAIN</a>';
    pill.style.cssText += ';font-size:12px;font-weight:700;letter-spacing:.08em;padding:5px 12px;border-radius:999px';

    var steps = STEPS, idx = Math.max(0, STEPS.map(function (s) { return s[0]; }).indexOf(o.status));
    if (isD && o.delivery) { // delivery steps follow real events only
      var dv = o.delivery, cd = (window.TBBCare && TBBCare.data()) || {};
      steps = [['', 'Confirmed'], ['', 'Preparing'], ['', cd.picked_at ? 'Picked up' : cd.to_store_at ? 'Rider going to store' : cd.store_team === 'Our store team' ? 'Store will deliver' : dv.rider || cd.store_team ? 'Rider assigned' : 'Waiting for rider'], ['', 'On the way'], ['', 'Delivered']];
      idx = dv.delivered_at || o.status === 'completed' ? 4 : dv.out_at ? 3 : (dv.assigned_at || o.status === 'ready') ? 2 : o.status === 'preparing' ? 1 : 0;
    }
    var cancelled = o.status === 'cancelled';
    $('o-steps').innerHTML = cancelled ? '<div style="color:#8A2A14;font-weight:700">' + (o.cancelled_by === 'customer' ? 'You cancelled this order. Nothing to pay. Hope to see you soon!' : 'This order was cancelled by the store. Please talk to our team at the counter or call 0926 288 6064.') + '</div>' :
      steps.map(function (s, i) {
        var on = i <= idx && (ps === 'paid' || ps === 'pay_at_counter');
        return '<div style="flex:1;min-width:70px;display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center"><span style="width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-weight:700;' + (on ? 'background:#182D09;color:#F5EEDF' : 'background:#EFE6D3;color:#6B5A45') + '">' + (i + 1) + '</span><span style="font-size:13px;font-weight:' + (i === idx && on ? '700' : '500') + '">' + s[1] + '</span></div>';
      }).join('');
    $('o-steps-wrap').hidden = !(ps === 'paid' || ps === 'pay_at_counter' || cancelled);

    clearTimeout(timer);
    if (ps === 'pending' && tries < 40) timer = setTimeout(poll, tries < 10 ? 3000 : 8000);
    else if (!cancelled && !o.picked_up_at && (o.status !== 'completed' || unreadOpen())) timer = setTimeout(poll, document.hidden ? 15000 : (isD && window.TBBDelivery && TBBDelivery.live() ? 10000 : 4000));
    live(o);
  }
  function act(action, btn) {
    btn.disabled = true; var label = btn.textContent; btn.textContent = 'ONE MOMENT…';
    T.post('order-status', { ref: ref, token: token, action: action }).then(function (r) {
      if (r.redirectUrl) { location.href = r.redirectUrl; return; }
      if (r.error) { var e = $('o-act-err'); e.textContent = r.error; e.hidden = false; btn.disabled = false; btn.textContent = label; return; }
      ret = null; show(r);
    }).catch(function () { var e = $('o-act-err'); e.textContent = 'We couldn’t reach our ordering system. Please try again.'; e.hidden = false; btn.disabled = false; btn.textContent = label; });
  }

  /* ---------- live extras: ready alert, push, chat, receipt, my orders, picked up ---------- */
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function myOrders() { try { return JSON.parse(ls('tbb_orders') || '[]'); } catch (e) { return []; } }
  function saveMine(list) { ls('tbb_orders', JSON.stringify(list.slice(0, 10))); }
  function remember(o) {
    var list = myOrders().filter(function (x) { return x.ref !== o.ref; });
    if (!o.picked_up_at && o.status !== 'cancelled') list.unshift({ ref: o.ref, token: token, at: o.created_at, total: o.total });
    saveMine(list);
  }
  var actx = null;
  function ding(kind) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var notes = kind === 'ready' ? [523, 659, 784, 1046] : [880, 1175];
      notes.forEach(function (f, i) { var t = actx.currentTime + i * 0.16, o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3); o.start(t); o.stop(t + 0.32); });
    } catch (e) {}
    try { if (navigator.vibrate) navigator.vibrate(kind === 'ready' ? [400, 150, 400, 150, 800] : [200, 100, 200]); } catch (e) {}
  }
  function localNote(title, body, tag) {
    try { if (window.Notification && Notification.permission === 'granted' && navigator.serviceWorker) navigator.serviceWorker.ready.then(function (r) { r.showNotification(title, { body: body, tag: tag, icon: '/assets/img/icon-192.png?v=3', badge: '/assets/img/badge-96.png?v=1', vibrate: [400, 150, 400] }); }); } catch (e) {}
  }
  function mins(a, b) { return Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000)); }
  function live(o) {
    remember(o);
    var paidish = o.payment_status === 'paid' || o.payment_status === 'pay_at_counter';
    // ready banner + alert when it changes
    var isD = o.order_type === 'delivery';
    if (window.TBBCare) TBBCare.update(o, ref, token);
    if (stopped) return;
    if (isD && window.TBBDelivery) TBBDelivery.update(o, ref, token);
    var ready = o.status === 'ready' && !isD;
    $('o-ready').hidden = !ready;
    if (ready) $('o-ready-sub').textContent = o.order_type === 'dine_in' ? (o.table_no ? 'We’re bringing it to table ' + o.table_no + '.' : 'We’ll call your name.') : 'Show ' + o.ref + ' at the counter.';
    if (last && last.status !== o.status) {
      if (o.status === 'ready' && document.hidden) localNote('Your order is ready!', o.ref + ' is ready.', 'ready-' + o.ref);
      else if (o.status === 'preparing') { ding('msg'); }
    }
    var eta = $('o-eta');
    if (o.status === 'preparing' && o.preparing_at) { eta.hidden = false; eta.textContent = 'Our team started your order ' + (mins(o.preparing_at, Date.now()) || 'just now') + (mins(o.preparing_at, Date.now()) ? ' min ago' : '') + '.'; }
    else if (o.status === 'new' && paidish) { eta.hidden = false; eta.textContent = 'Order received ' + (mins(o.created_at, Date.now()) ? mins(o.created_at, Date.now()) + ' min ago' : 'just now') + ' · waiting for our team to start.'; }
    else eta.hidden = true;
    // notify-me
    var canPush = 'serviceWorker' in navigator && 'PushManager' in window && window.Notification && o.vapid;
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
    var iOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    var showNotify = paidish && ['new', 'preparing'].indexOf(o.status) > -1 && ls('tbb_push_' + o.ref) !== '1';
    $('o-notify').hidden = !showNotify;
    if (showNotify) {
      if (iOS && !standalone) { $('o-notify-sub').textContent = 'On iPhone, add this app to your Home Screen first (Share → Add to Home Screen), then open it from there.'; $('o-notify-btn').textContent = 'HOW?'; $('o-notify-btn').onclick = function () { if (window.TBBInstall && TBBInstall.open) TBBInstall.open(); else location.href = '/app.html'; }; }
      else if (!canPush) { $('o-notify').hidden = true; }
      else $('o-notify-btn').onclick = function () { subscribe(o.vapid, this); };
    }
    // chat
    drawMsgs(o.messages || []);
    if (last && (o.messages || []).length > (last.messages || []).length) {
      var newest = o.messages[o.messages.length - 1];
      if (newest && newest.from !== 'customer') { ding('msg'); localNote(newest.from === 'rider' ? 'Your rider sent a message' : 'The Brew Box replied', newest.body.slice(0, 100), 'msg-' + o.ref); }
    }
    if ((o.messages || []).some(function (m) { return m.unread; }) && (location.hash === '#chat' || isD) && !document.hidden) T.post('order-status', { ref: ref, token: token, action: 'read' }).catch(function () {});
    // receipt
    $('o-receipt-btn').hidden = o.status === 'cancelled';
    if (o.receipt_sent) $('o-receipt-btn').textContent = '🧾 SEND ANOTHER RECEIPT';
    // pager: buzz until the customer taps "Got it"
    var pageNow = isD ? (window.TBBDelivery && TBBDelivery.riderHere()) : o.status === 'ready';
    if (pageNow && !o.ready_seen && !pagerAcked) startPager(o); else if (!pageNow || o.ready_seen) stopPager(false);
    // cancel (only before payment and before we start)
    $('o-cancel-wrap').hidden = !o.can_cancel;
    // picked up
    $('o-picked').hidden = isD || !(paidish && (o.status === 'ready' || o.status === 'completed') && !o.picked_up_at);
    if (isD && o.status === 'completed' && !o.picked_up_at && !last) saveMine(myOrders().filter(function (x) { return x.ref !== o.ref; }));
    last = o;
  }
  var pagerTimer = null, pagerAcked = false;
  function buzz() { ding('ready'); try { if (navigator.vibrate) navigator.vibrate([700, 250, 700, 250, 700]); } catch (e) {} }
  function startPager(o) {
    $('o-pager-ref').textContent = o.ref;
    $('o-pager-h').innerHTML = o.order_type === 'delivery' ? 'Your rider<br>is here!' : 'Your order<br>is ready!';
    $('o-pager-sub').textContent = o.order_type === 'delivery' ? 'Please meet ' + ((o.delivery && o.delivery.rider && o.delivery.rider.name) || 'your rider') + ' at your door.' + (o.payment_status === 'pay_at_counter' ? ' Prepare ' + T.peso(o.total) + ' cash.' : '') : o.order_type === 'dine_in' ? (o.table_no ? 'We’re bringing it to table ' + o.table_no + '.' : 'Please come to the counter — we’ll call your name.') : 'Show this number at the counter.';
    if (!$('o-pager').hidden) return;
    $('o-pager').hidden = false; buzz(); clearInterval(pagerTimer); pagerTimer = setInterval(buzz, 2600);
    setTimeout(function () { try { $('o-pager-ok').focus(); } catch (e) {} }, 50);
  }
  function stopPager(ack) {
    clearInterval(pagerTimer); pagerTimer = null; $('o-pager').hidden = true;
    try { if (navigator.vibrate) navigator.vibrate(0); } catch (e) {}
    if (!ack) return;
    pagerAcked = true;
    try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ stop: 'ready-' + ref }); } catch (e) {}
    T.post('order-status', { ref: ref, token: token, action: 'ready_seen' }).catch(function () {});
  }
  $('o-pager-ok').addEventListener('click', function () { stopPager(true); });
  $('o-cancel-btn').addEventListener('click', function () { $('o-cancel-box').hidden = false; this.hidden = true; });
  $('o-cancel-no').addEventListener('click', function () { $('o-cancel-box').hidden = true; $('o-cancel-btn').hidden = false; $('o-cancel-err').hidden = true; });
  $('o-cancel-yes').addEventListener('click', function () {
    var b = this; b.disabled = true; b.textContent = 'CANCELLING…'; $('o-cancel-err').hidden = true;
    T.post('order-status', { ref: ref, token: token, action: 'cancel', reason: $('o-cancel-reason').value }).then(function (r) {
      b.disabled = false; b.textContent = 'YES, CANCEL ORDER';
      if (r.error) { $('o-cancel-err').textContent = r.error; $('o-cancel-err').hidden = false; return; }
      $('o-cancel-box').hidden = true; show(r);
    }).catch(function () { b.disabled = false; b.textContent = 'YES, CANCEL ORDER'; $('o-cancel-err').textContent = 'We couldn’t reach our ordering system. Please try again or call 0926 288 6064.'; $('o-cancel-err').hidden = false; });
  });
  function drawMsgs(list) {
    var box = $('o-msgs');
    var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = list.length ? list.map(function (m) {
      var me = m.from === 'customer';
      return '<div style="align-self:' + (me ? 'flex-end' : 'flex-start') + ';max-width:82%;background:' + (me ? '#182D09;color:#F5EEDF' : '#F5EEDF;color:#2E2418') + ';border-radius:16px;padding:8px 12px">' +
        (me ? (m.ch === 'rider' ? '<div style="font-size:10.5px;font-weight:700;opacity:.75">TO YOUR RIDER</div>' : '') : '<div style="font-size:11px;font-weight:700;color:#5B3A24">' + (m.from === 'rider' ? '🛵 YOUR RIDER' : 'THE BREW BOX') + '</div>') + esc(m.body) +
        '<div style="font-size:11px;opacity:.7;margin-top:2px;text-align:right">' + new Date(m.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + (me ? (m.seen ? ' · ✓✓ Seen' : ' · ✓ Sent') : '') + '</div></div>';
    }).join('') : '<p style="color:#6B5A45;font-size:13px;margin:0">Questions about your order? Send us a message. You’ll get our reply here.</p>';
    if (atBottom) box.scrollTop = box.scrollHeight;
  }
  $('o-msg-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var inp = $('o-msg'), body = inp.value.trim(), er = $('o-msg-err'); er.hidden = true;
    if (!body) return;
    var btn = this.querySelector('button'); btn.disabled = true;
    var chan = window.TBBDelivery ? TBBDelivery.channel() : 'store';
    T.post('order-status', { ref: ref, token: token, action: 'message', body: body, channel: chan }).then(function (r) {
      btn.disabled = false;
      if (r.error) { er.textContent = r.error; er.hidden = false; return; }
      if (chan === 'rider' && window.TBBDelivery) TBBDelivery.ping();
      inp.value = ''; show(r); var box = $('o-msgs'); box.scrollTop = box.scrollHeight;
    }).catch(function () { btn.disabled = false; er.textContent = 'Couldn’t send. Check your connection and try again.'; er.hidden = false; });
  });
  function urlB64(s) { var p = (s + '===='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/'), raw = atob(p), a = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i); return a; }
  function subscribe(vapid, btn) {
    btn.disabled = true; btn.textContent = 'ONE MOMENT…';
    var done = function (ok, msg) { btn.disabled = false; btn.textContent = ok ? 'ON ✓' : 'NOTIFY ME'; if (ok) { ls('tbb_push_' + ref, '1'); setTimeout(function () { $('o-notify').hidden = true; }, 1500); } else if (msg) $('o-notify-sub').textContent = msg; };
    Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') return done(false, 'Notifications are blocked for this site. Allow them in your browser settings, or keep this page open.');
      return navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
        return reg.pushManager.getSubscription().then(function (sub) { return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(vapid) }); });
      }).then(function (sub) {
        return T.post('order-status', { ref: ref, token: token, action: 'push_subscribe', sub: sub.toJSON() });
      }).then(function (r) { if (r && r.error) done(false, r.error); else done(true); });
    }).catch(function () { done(false, 'This phone couldn’t turn on notifications. Keep this page open and it will buzz when ready.'); });
  }
  // receipt screenshot: shrink it, read the reference number on the phone, then send
  var shot = null;
  $('o-receipt-btn').addEventListener('click', function () { $('o-receipt-file').click(); });
  $('o-receipt-cancel').addEventListener('click', function () { shot = null; $('o-receipt-box').hidden = true; $('o-receipt-file').value = ''; });
  $('o-receipt-file').addEventListener('change', function () {
    var f = this.files && this.files[0]; if (!f) return;
    var box = $('o-receipt-box'), er = $('o-receipt-err'); er.hidden = true; box.hidden = false;
    $('o-receipt-head').textContent = 'Reading your receipt…'; $('o-receipt-sub').textContent = ''; $('o-ref-field').hidden = true;
    shrink(f).then(function (data) {
      shot = data; $('o-receipt-img').src = data;
      var needRef = last && last.paid_with === 'qrph' && last.payment_status !== 'paid';
      if (!needRef) { $('o-receipt-head').textContent = 'Ready to send'; $('o-receipt-sub').textContent = 'Our team will see it with your order.'; return; }
      $('o-ref-field').hidden = false;
      return window.TBBReceipt.read(data).then(function (refNo) {
        $('o-ref-input').value = refNo || '';
        $('o-receipt-head').textContent = refNo ? 'We found your reference number' : 'Type the reference number';
        $('o-receipt-sub').textContent = refNo ? 'Check that it matches your receipt, then send.' : 'We couldn’t read it clearly. Please type it from your receipt.';
      });
    }).catch(function () { er.textContent = 'We couldn’t open that picture. Try a screenshot (JPG or PNG).'; er.hidden = false; });
  });
  $('o-receipt-send').addEventListener('click', function () {
    if (!shot) return;
    var btn = this, er = $('o-receipt-err'); er.hidden = true; btn.disabled = true; btn.textContent = 'SENDING…';
    T.post('order-status', { ref: ref, token: token, action: 'receipt', image: shot, pay_ref: $('o-ref-field').hidden ? undefined : $('o-ref-input').value.trim() }).then(function (r) {
      btn.disabled = false; btn.textContent = 'SEND TO THE STORE';
      if (r.error) { er.textContent = r.error; er.hidden = false; return; }
      shot = null; $('o-receipt-box').hidden = true; $('o-receipt-file').value = ''; show(r);
      $('o-receipt-btn').textContent = '✓ RECEIPT SENT · SEND ANOTHER';
    }).catch(function () { btn.disabled = false; btn.textContent = 'SEND TO THE STORE'; er.textContent = 'Couldn’t send. Check your connection and try again.'; er.hidden = false; });
  });
  function shrink(file) {
    return new Promise(function (res, rej) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () { var m = 1600, w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, m / Math.max(w, h)); var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.85)); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(); };
      img.src = url;
    });
  }
  $('o-picked').addEventListener('click', function () {
    var btn = this; btn.disabled = true;
    T.post('order-status', { ref: ref, token: token, action: 'picked_up' }).then(function (r) {
      btn.disabled = false; if (r.error) return;
      saveMine(myOrders().filter(function (x) { return x.ref !== ref; }));
      show(r); btn.hidden = true;
      $('o-head').textContent = 'Enjoy, ' + r.name + '! ☕'; $('o-sub').innerHTML = 'Thanks for choosing The Brew Box. Loved it? <a href="https://www.facebook.com/profile.php?id=100087053355763&sk=reviews" target="_blank" rel="noopener" style="color:#182D09;font-weight:700">Leave us a review</a>.';
    }).catch(function () { btn.disabled = false; });
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && last && !last.picked_up_at) { clearTimeout(timer); poll(); } });
  function fail(msg) { $('loading').hidden = true; $('content').hidden = true; $('error').hidden = false; $('error-text').textContent = msg; }
  function poll() {
    if (stopped) return;
    tries++;
    T.post('order-status', { ref: ref, token: token }).then(function (o) {
      if (o.error) return fail(o.error === 'Order not found.' ? 'We couldn’t find that order. Please check your link, or ask our team at the counter.' : o.error);
      show(o);
    }).catch(function () {
      if (tries < 5) timer = setTimeout(poll, 3000); else fail('We couldn’t reach our ordering system. Please check your connection and refresh this page.');
    });
  }
  window.TBBOrderPoll = function () { clearTimeout(timer); poll(); };
  if (!ref || !token) fail('No order to show. Place an order from our menu first.'); else poll();
})();
