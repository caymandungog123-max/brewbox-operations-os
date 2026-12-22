/* The Brew Box back office — KDS screen settings for this device:
   - Big order cards (easy to read from a distance), on by default.
   - Print each new order automatically on the printer set for THIS device (Bluetooth direct, RawBT app, or print dialog).
     Each device remembers its own printer, so the KDS tablet signed in with the KDS account needs its own setup here.
     When a print needs a tap (RawBT without its server app, the print dialog, or a Bluetooth printer after a reload),
     the order waits and one tap on PRINT WAITING (or on GOT IT — STOP ALARM) prints everything waiting. */
(function () {
  'use strict';
  var K_ON = 'tbb-kds-auto', K_SINCE = 'tbb-kds-auto-since', K_DONE = 'tbb-kds-printed', K_WHAT = 'tbb-kds-what', K_BIG = 'tbb-kds-big';
  var $ = function (id) { return document.getElementById(id); };
  var A = null, started = false, queue = [], busy = false, lastErr = '';
  function get(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function on() { return get(K_ON, '0') === '1'; }
  function big() { return get(K_BIG, '1') === '1'; }
  function what() { return get(K_WHAT, 'ticket'); }
  function printed() { try { return JSON.parse(get(K_DONE, '{}')) || {}; } catch (e) { return {}; } }
  function markPrinted(list) {
    var m = printed(), cut = Date.now() - 3 * 864e5;
    Object.keys(m).forEach(function (k) { if (m[k] < cut) delete m[k]; });
    list.forEach(function (o) { m[o.id] = Date.now(); });
    set(K_DONE, JSON.stringify(m));
  }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function hm(iso) { return new Date(iso).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }); }

  /* An order prints once, when it can be worked on: paid or pay at counter, not cancelled or voided, not a past entry.
     Only orders that came in after auto-print was turned on, and in the last 90 minutes. */
  function wanted(o, done) {
    if (done[o.id] || queue.some(function (q) { return q.id === o.id; })) return false;
    if (o.status === 'cancelled' || o.voided_at || o.archived_at || o.entry_source === 'backdated') return false;
    if (['paid', 'pay_at_counter'].indexOf(o.payment_status) < 0) return false;
    var since = get(K_SINCE, ''), t = new Date(o.created_at).getTime();
    return !!since && o.created_at >= since && t > Date.now() - 90 * 60e3;
  }

  /* ---------- kitchen ticket: big items, no prices ---------- */
  function ticketDoc(o) {
    var type = o.order_type === 'dine_in' ? 'DINE-IN' + (o.table_no ? ' - TABLE ' + o.table_no : '') : o.order_type === 'delivery' ? 'DELIVERY' : 'TAKE-OUT';
    var d = [{ s: type, align: 'center', bold: true, big: true }, { s: o.ref + '  ' + hm(o.created_at), align: 'center', bold: true }];
    if (o.customer_name) d.push({ s: o.customer_name, align: 'center' });
    if (o.parent_ref) d.push({ s: 'EXTRA BATCH OF ' + o.parent_ref, align: 'center', bold: true });
    d.push({ t: 'hr', ch: '=' });
    (o.items || []).forEach(function (l) {
      d.push({ s: (l.qty || 1) + 'x ' + (l.name || ''), bold: true, big: true });
      var m = l.kind === 'container' ? 'container' : [l.size, l.bean, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(', ');
      if (m) d.push({ s: '   ' + m, bold: true });
    });
    d.push({ t: 'hr', ch: '=' });
    if (o.notes) d.push({ s: 'NOTE: ' + o.notes, bold: true });
    var pay = o.payment_status === 'paid' ? 'PAID' : 'PAY AT COUNTER - ' + peso(o.total);
    if (o.payment_status !== 'paid' && o.cash_tendered && o.cash_tendered > o.total) pay += ', change ' + peso(o.cash_tendered - o.total);
    d.push({ t: 'row', l: pay, r: (o.items || []).reduce(function (n, l) { return n + (l.kind === 'container' ? 0 : (l.qty || 1)); }, 0) + ' item(s)' });
    d.push({ t: 'row', l: 'Printed', r: hm(new Date().toISOString()) });
    return d;
  }
  function docFor(list) {
    return window.TBBReports.withRS().then(function () {
      var d = [];
      list.forEach(function (o, i) {
        if (i) d.push({ t: 'cut' });
        d = d.concat(what() === 'slip' ? window.TBBReports._slipDoc(o) : ticketDoc(o));
      });
      return d;
    });
  }

  /* ---------- printing ---------- */
  function run() {
    draw();
    if (busy || !queue.length || !on()) return;
    busy = true;
    var batch = queue.slice();
    docFor(batch).then(function (doc) { return TBBPrint.printSilent(doc, { mm: TBBReports.paperMm() }); })
      .then(function () { done(batch); lastErr = ''; A.toast('🖨 Printed ' + batch.map(function (o) { return o.ref; }).join(', ')); })
      .catch(function (e) { lastErr = e && e.name === 'NeedTap' ? '' : ((e && e.message) || 'Could not print.'); })
      .then(function () { busy = false; draw(); });
  }
  function done(batch) { markPrinted(batch); queue = queue.filter(function (q) { return !batch.some(function (b) { return b.id === q.id; }); }); }
  // A tap: print everything waiting (RawBT opens, the Bluetooth picker or the print dialog may show)
  function flush() {
    if (!queue.length || busy) return;
    busy = true; var batch = queue.slice();
    docFor(batch).then(function (doc) { return TBBPrint.print(doc, { mm: TBBReports.paperMm() }); })
      .then(function () { done(batch); lastErr = ''; })
      .catch(function (e) { lastErr = e && e.name === 'NotFoundError' ? 'No printer picked.' : ((e && e.message) || 'Could not print.'); A.toast(lastErr, true); })
      .then(function () { busy = false; draw(); });
  }

  /* ---------- the settings bar on the Orders screen ---------- */
  function draw() {
    if (!$('kds-bar')) return;
    var w = TBBPrint.way();
    $('kds-auto').checked = on(); $('kds-big').checked = big();
    $('kds-way').value = w; $('kds-what').value = what();
    $('kds-print-set').hidden = !on();
    Array.prototype.forEach.call($('kds-way').options, function (op) { op.hidden = (op.value === 'bt' && !TBBPrint.canBluetooth) || (op.value === 'rawbt' && !TBBPrint.android); });
    $('kds-pair').hidden = w !== 'bt';
    $('kds-flush').hidden = !queue.length;
    $('kds-flush').textContent = '🖨 PRINT ' + queue.length + ' WAITING';
    var n = TBBPrint.printerName(), st;
    if (!on()) st = 'Auto-print is off on this device.';
    else if (lastErr) st = '⚠ ' + lastErr;
    else if (queue.length) st = w === 'dialog' ? 'The print dialog needs a tap for each print.' : w === 'rawbt' ? 'Waiting for a tap (RawBT). Install “Server for RawBT” on this device to print with no tap.' : 'Printer not connected yet. Tap PRINT WAITING or PAIR PRINTER.';
    else st = w === 'bt' ? (TBBPrint.connected() ? '✅ Connected: ' + n : n ? 'Printer: ' + n + ' (connects on the next order)' : 'No printer paired yet. Tap PAIR PRINTER.') : w === 'rawbt' ? 'Prints through the RawBT app.' : 'Opens the print dialog.';
    $('kds-st').textContent = st;
    document.body.classList.toggle('kds-big', big());
  }
  function start() {
    if (started) return; started = true;
    A = window.TBBAdmin;
    if (!$('kds-bar') || !A || !A.can('orders')) return;
    $('kds-bar').hidden = false;
    $('kds-big').addEventListener('change', function () { set(K_BIG, this.checked ? '1' : '0'); draw(); });
    $('kds-auto').addEventListener('change', function () {
      set(K_ON, this.checked ? '1' : '0');
      if (this.checked) { set(K_SINCE, new Date().toISOString()); A.toast('🖨 New orders from now on print automatically on this device.'); } else queue = [];
      lastErr = ''; draw();
    });
    $('kds-way').addEventListener('change', function () { TBBPrint.setWay(this.value); lastErr = ''; draw(); var r = document.querySelector('input[name="pr-way"][value="' + this.value + '"]'); if (r) r.checked = true; });
    $('kds-what').addEventListener('change', function () { set(K_WHAT, this.value); });
    $('kds-pair').addEventListener('click', function () { TBBPrint.connect().then(function () { lastErr = ''; A.toast('Printer connected: ' + TBBPrint.printerName()); draw(); run(); }).catch(function (e) { if (!e || e.name !== 'NotFoundError') A.toast((e && e.message) || 'Could not connect.', true); draw(); }); });
    $('kds-test').addEventListener('click', function () {
      var o = { id: 'test', ref: 'TEST', created_at: new Date().toISOString(), order_type: 'take_out', customer_name: 'Test print', payment_status: 'paid', total: 0, items: [{ qty: 1, name: 'Spanish Latte', size: 'Iced 16 oz' }] };
      docFor([o]).then(function (doc) { return TBBPrint.print(doc, { mm: TBBReports.paperMm() }); }).then(function () { lastErr = ''; draw(); }).catch(function (e) { A.toast((e && e.message) || 'Could not print.', true); });
    });
    $('kds-flush').addEventListener('click', flush);
    var stop = $('alarm-stop'); if (stop) stop.addEventListener('click', function () { if (on() && queue.length) flush(); });
    draw();
  }
  // called by admin.js each time the order list loads
  function orders(list) {
    start();
    if (!A || !A.can('orders')) return;
    if (on()) {
      var dn = printed();
      var add = (list || []).filter(function (o) { return wanted(o, dn); }).sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
      // drop waiting orders that got cancelled or voided before printing
      queue = queue.filter(function (q) { var now = (list || []).filter(function (o) { return o.id === q.id; })[0]; return !now || (now.status !== 'cancelled' && !now.voided_at); });
      queue = queue.concat(add);
    }
    run();
  }
  document.body.classList.toggle('kds-big', big());
  window.TBBKds = { orders: orders, flush: flush, _ticketDoc: ticketDoc };
})();
