/* The Brew Box back office — Transaction report, printed order slips and voids.
   Report: every app transaction for a day, month, year or any dates (Manila time), paid or not, by payment way and order type.
   Tick what to include; the summary, the list and the printout all follow the ticks.
   Slip: the store's printed order slip (logo, name, address, TIN, VAT lines, footer) from Receipt details below.
   Void: only the Owner, or someone the Owner ticked "Void transactions" for. The database enforces it and the Activity log
   records it. Voiding marks the record and takes it out of sales; it never refunds money. */
(function () {
  'use strict';
  var A, sb, $ = function (id) { return document.getElementById(id); };
  var TZ = 'Asia/Manila', rows = [], RS = null, ready = false, loading = false;
  var STATE = { paid: 'Paid', counter: 'Pay at counter (not paid yet)', pending: 'Awaiting online payment', failed: 'Failed / expired', cancelled: 'Cancelled', voided: 'Voided', refunded: 'Refunded' };
  var STATE_SHORT = { paid: 'PAID', counter: 'PAY AT COUNTER', pending: 'AWAITING PAYMENT', failed: 'FAILED/EXPIRED', cancelled: 'CANCELLED', voided: 'VOIDED', refunded: 'REFUNDED' };
  var TONE = { paid: 'ok', counter: 'wait', pending: 'wait', failed: 'bad', cancelled: 'bad', voided: 'bad', refunded: 'bad' };
  var WAY = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', qrph: 'QR Ph', hitpay: 'HitPay (online)', paymongo: 'PayMongo (online)', card: 'Card', wallet: 'Brew Box wallet', other: 'Other' };
  var TYPE = { dine_in: 'Dine-in', take_out: 'Take-out', delivery: 'Delivery' };
  var DEF_OFF = { state: {}, way: {}, type: {} }; // everything ticked to start
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function esc(s) { return A.esc(s); }

  /* ---------- classify a transaction ---------- */
  function state(o) {
    if (o.voided_at) return 'voided';
    if (o.status === 'cancelled') return 'cancelled';
    var p = o.payment_status;
    if (p === 'paid') return 'paid';
    if (p === 'pay_at_counter') return 'counter';
    if (p === 'pending') return 'pending';
    if (p === 'refunded') return 'refunded';
    return 'failed'; // failed, expired, payment cancelled
  }
  function way(o) {
    var w = o.paid_with;
    if (w === 'debit_card' || w === 'credit_card') return 'card';
    if (w && WAY[w]) return w;
    if (w) return 'other';
    if (o.payment_method === 'online') return o.gateway === 'hitpay' ? 'hitpay' : o.gateway === 'paymongo' ? 'paymongo' : o.gateway === 'xendit' ? 'gcash' : 'maya';
    return 'cash';
  }
  function wayTxt(o) { return WAY[way(o)] || 'Other'; }
  function typeTxt(o) { return TYPE[o.order_type] || 'Take-out'; }

  /* ---------- period ---------- */
  function manilaToday() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
  function at(dateStr) { return new Date(dateStr + 'T00:00:00+08:00'); }
  function addDays(s, n) { var d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function range() {
    var k = $('rp-kind').value, v = $('rp-date').value || manilaToday();
    if (k === 'day') return { from: v, to: addDays(v, 1), label: fmtDay(v) };
    if (k === 'month') { var m = v.slice(0, 7), y = +m.slice(0, 4), mo = +m.slice(5, 7); var nx = mo === 12 ? (y + 1) + '-01' : y + '-' + String(mo + 1).padStart(2, '0'); return { from: m + '-01', to: nx + '-01', label: at(m + '-01').toLocaleDateString('en-PH', { timeZone: TZ, month: 'long', year: 'numeric' }) }; }
    if (k === 'year') { var yy = v.slice(0, 4); return { from: yy + '-01-01', to: (+yy + 1) + '-01-01', label: 'Year ' + yy }; }
    var a = $('rp-from').value || v, b = $('rp-to').value || a; if (b < a) { var t = a; a = b; b = t; }
    return { from: a, to: addDays(b, 1), label: fmtDay(a) + (a === b ? '' : ' to ' + fmtDay(b)) };
  }
  function fmtDay(s) { return at(s).toLocaleDateString('en-PH', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); }
  function step(n) {
    var k = $('rp-kind').value, v = $('rp-date').value || manilaToday();
    if (k === 'day') v = addDays(v, n);
    else if (k === 'month') { var y = +v.slice(0, 4), m = +v.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; v = y + '-' + String(m + 1).padStart(2, '0') + '-01'; }
    else if (k === 'year') v = (+v.slice(0, 4) + n) + v.slice(4);
    else return;
    $('rp-date').value = v; load();
  }
  function stamp(iso, withDate) { return new Date(iso).toLocaleString('en-PH', withDate ? { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' } : { timeZone: TZ, hour: 'numeric', minute: '2-digit' }); }

  /* ---------- filters (what to include and print) ---------- */
  function ticked(group, key) { var b = document.querySelector('#rp-filters input[data-g="' + group + '"][data-k="' + key + '"]'); return b ? b.checked : true; }
  function filtered() {
    var tests = $('rp-tests').checked;
    return rows.filter(function (o) { return (tests || !o.is_test) && ticked('state', state(o)) && ticked('way', way(o)) && ticked('type', o.order_type || 'take_out'); });
  }
  function chips(group, map) {
    return '<fieldset style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:6px"><legend style="font-weight:700;font-size:14px;margin-bottom:4px">' +
      { state: 'Payment status', way: 'Paid with', type: 'Order type' }[group] + '</legend><div style="display:flex;gap:6px;flex-wrap:wrap">' +
      Object.keys(map).map(function (k) { return '<label class="fbtn" style="display:inline-flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" data-g="' + group + '" data-k="' + k + '"' + (DEF_OFF[group][k] ? '' : ' checked') + '> ' + esc(group === 'state' ? STATE_SHORT[k].charAt(0) + STATE_SHORT[k].slice(1).toLowerCase() : map[k]) + '</label>'; }).join('') + '</div></fieldset>';
  }

  /* ---------- totals ---------- */
  function sums(list) {
    var s = { n: list.length, all: 0, sales: 0, salesN: 0, state: {}, way: {}, type: {} };
    list.forEach(function (o) {
      var st = state(o), t = Number(o.total || 0); s.all += t;
      (s.state[st] = s.state[st] || { n: 0, amt: 0 }); s.state[st].n++; s.state[st].amt += t;
      if (st === 'paid') {
        s.sales += t; s.salesN++;
        var w = way(o); (s.way[w] = s.way[w] || { n: 0, amt: 0 }); s.way[w].n++; s.way[w].amt += t;
        var ty = o.order_type || 'take_out'; (s.type[ty] = s.type[ty] || { n: 0, amt: 0 }); s.type[ty].n++; s.type[ty].amt += t;
      }
    });
    return s;
  }

  /* ---------- load + draw ---------- */
  function load() {
    if (loading) return; loading = true;
    var r = range(); $('rp-period').textContent = r.label; $('rp-list').innerHTML = '<p style="color:#6B5A45">Loading…</p>';
    var out = [], page = 1000;
    function next(from) {
      return sb.from('orders').select('*').gte('created_at', at(r.from).toISOString()).lt('created_at', at(r.to).toISOString())
        .order('created_at', { ascending: false }).range(from, from + page - 1).then(function (q) { if (q.error) throw q.error; out = out.concat(q.data); return q.data.length === page ? next(from + page) : out; });
    }
    next(0).then(function (d) { rows = d; draw(); }).catch(function (e) { $('rp-list').innerHTML = '<p style="color:#8A2A14">Could not load: ' + esc(e.message || e) + '</p>'; })
      .then(function () { loading = false; });
  }
  function draw() {
    var list = filtered(), s = sums(list);
    $('rp-kpis').innerHTML =
      '<div class="kpi"><b>' + peso(s.sales) + '</b><span>SALES (PAID) · ' + s.salesN + '</span></div>' +
      '<div class="kpi"><b>' + s.n + '</b><span>TRANSACTIONS SHOWN</span></div>' +
      '<div class="kpi"><b>' + peso(((s.state.counter || {}).amt || 0) + ((s.state.pending || {}).amt || 0)) + '</b><span>NOT PAID YET</span></div>';
    function table(title, map, part) {
      var keys = Object.keys(map).filter(function (k) { return part[k]; });
      return '<div style="flex:1 1 240px"><strong style="font-size:14px">' + title + '</strong><table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:4px"><tbody>' +
        (keys.length ? keys.map(function (k) { return '<tr style="border-top:1px solid #EFE6D3"><td style="padding:4px 0">' + esc(map[k]) + '</td><td style="text-align:right">' + part[k].n + '</td><td style="text-align:right;font-weight:700;padding-left:10px">' + peso(part[k].amt) + '</td></tr>'; }).join('') : '<tr><td style="color:#6B5A45;padding:4px 0">None</td></tr>') + '</tbody></table></div>';
    }
    $('rp-sum').innerHTML = table('By payment status (all shown)', STATE, s.state) + table('Paid sales by way', WAY, s.way) + table('Paid sales by order type', TYPE, s.type);
    $('rp-empty').hidden = list.length > 0;
    var canVoid = A.isOwner();
    $('rp-list').innerHTML = list.length ? '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px;min-width:640px"><thead><tr style="text-align:left;color:#6B5A45;font-size:12px"><th style="padding:6px 6px 6px 0">TIME</th><th>ORDER</th><th>CUSTOMER</th><th>TYPE</th><th>PAID WITH</th><th>STATUS</th><th style="text-align:right">TOTAL</th><th></th></tr></thead><tbody>' +
      list.map(function (o) {
        var st = state(o);
        return '<tr style="border-top:1px solid #EFE6D3;vertical-align:top' + (st === 'voided' || st === 'cancelled' ? ';color:#8A7A66' : '') + '"><td style="padding:8px 6px 8px 0;white-space:nowrap">' + esc(stamp(o.created_at, $('rp-kind').value !== 'day')) + '</td><td><strong>' + esc(o.ref) + '</strong>' + (o.is_test ? ' <span class="pill bad">TEST</span>' : '') + (o.entry_source === 'backdated' ? ' <span class="pill wait">PAST</span>' : '') + '</td><td>' + esc(o.customer_name || '') + '</td><td>' + esc(typeTxt(o)) + '</td><td>' + esc(wayTxt(o)) + '</td><td><span class="pill ' + TONE[st] + '">' + STATE_SHORT[st] + '</span>' +
          (o.voided_at ? '<div style="font-size:12px;margin-top:4px">By ' + esc(o.voided_by_name || 'admin') + ' · ' + esc(stamp(o.voided_at, true)) + '<br>' + esc(o.void_reason || '') + '</div>' : '') + '</td><td style="text-align:right;font-weight:700;white-space:nowrap' + (st === 'voided' ? ';text-decoration:line-through' : '') + '">' + peso(o.total) + '</td><td style="text-align:right;white-space:nowrap"><button class="abtn ghost" type="button" data-slip="' + esc(o.id) + '">🧾 SLIP</button>' +
          (canVoid ? (o.voided_at ? ' <button class="abtn ghost" type="button" data-unvoid="' + esc(o.id) + '">UN-VOID</button>' : ' <button class="abtn ghost" type="button" data-void="' + esc(o.id) + '" style="color:#8A2A14">VOID</button>') : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '';
  }
  function byId(id) { return rows.filter(function (o) { return o.id === id; })[0]; }

  /* ---------- receipt settings ---------- */
  function loadRS() {
    return sb.from('receipt_settings').select('*').eq('id', 1).maybeSingle().then(function (r) {
      RS = (r && r.data) || { business_name: 'THE BREW BOX COFFEE', vat_mode: 'unset', slip_title: 'ORDER SLIP', slip_note: 'THIS IS NOT AN OFFICIAL RECEIPT OR INVOICE. THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX.', paper_mm: 58, show_logo: true, missing: !!(r && r.error) };
      if ($('rs-form')) fillRS();
      return RS;
    });
  }
  function fillRS() {
    ['business_name', 'address', 'tin', 'slip_title', 'slip_note', 'footer'].forEach(function (k) { $('rs-' + k).value = RS[k] || ''; });
    $('rs-vat_mode').value = RS.vat_mode || 'unset'; $('rs-paper_mm').value = String(RS.paper_mm || 58); $('rs-show_logo').checked = RS.show_logo !== false;
    $('rs-warn').hidden = !!RS.tin && RS.vat_mode !== 'unset';
  }
  function saveRS(e) {
    e.preventDefault();
    var tin = $('rs-tin').value.trim();
    if (tin && !/^\d{3}-?\d{3}-?\d{3}(-?\d{3,5})?$/.test(tin)) return A.toast('TIN should look like 123-456-789-00000 (numbers from your BIR certificate).', true);
    var patch = { business_name: $('rs-business_name').value.trim().slice(0, 80) || 'THE BREW BOX COFFEE', address: $('rs-address').value.trim().slice(0, 200) || null, tin: tin || null,
      vat_mode: $('rs-vat_mode').value, slip_title: $('rs-slip_title').value.trim().slice(0, 40) || 'ORDER SLIP', slip_note: $('rs-slip_note').value.trim().slice(0, 300),
      footer: $('rs-footer').value.trim().slice(0, 300) || null, paper_mm: Number($('rs-paper_mm').value) === 80 ? 80 : 58, show_logo: $('rs-show_logo').checked };
    sb.from('receipt_settings').update(patch).eq('id', 1).select().single().then(function (r) {
      if (r.error) return A.toast(r.error.message, true);
      RS = r.data; fillRS(); A.toast('Receipt details saved.');
    });
  }

  /* ---------- the printed slip ---------- */
  function slipDoc(o) {
    var s = RS || {}, d = [], me = A.me ? A.me() : null, st = state(o);
    if (s.show_logo !== false) d.push({ t: 'logo' });
    d.push({ s: s.business_name || 'THE BREW BOX COFFEE', align: 'center', bold: true, big: true });
    if (s.address) d.push({ s: s.address, align: 'center' });
    if (s.tin) d.push({ s: (s.vat_mode === 'vat' ? 'VAT REG TIN: ' : s.vat_mode === 'non_vat' ? 'NON-VAT REG TIN: ' : 'TIN: ') + s.tin, align: 'center' });
    d.push({ t: 'hr' }, { s: s.slip_title || 'ORDER SLIP', align: 'center', bold: true });
    if (st === 'voided') d.push({ s: '*** VOIDED ***', align: 'center', bold: true, big: true });
    else if (st === 'cancelled') d.push({ s: '*** CANCELLED ***', align: 'center', bold: true, big: true });
    d.push({ t: 'row', l: 'Order', r: o.ref }, { t: 'row', l: 'Date', r: stamp(o.created_at, true) },
      { t: 'row', l: 'Type', r: typeTxt(o) + (o.order_type === 'dine_in' && o.table_no ? ' · Table ' + o.table_no : '') });
    if (o.customer_name) d.push({ t: 'row', l: 'Customer', r: o.customer_name });
    d.push({ t: 'hr' });
    (o.items || []).forEach(function (l) {
      d.push({ t: 'row', l: (l.qty || 1) + 'x ' + (l.name || ''), r: peso(l.total) });
      var m = l.kind === 'container' ? 'container' : [l.size, l.bean, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(', ');
      if (m) d.push({ s: '   ' + m });
    });
    d.push({ t: 'hr' });
    if (o.subtotal != null && o.subtotal !== o.total) d.push({ t: 'row', l: 'Subtotal', r: peso(o.subtotal) });
    if (o.delivery_fee) d.push({ t: 'row', l: 'Delivery fee', r: peso(o.delivery_fee) });
    if (o.container_fee) d.push({ t: 'row', l: 'Containers', r: peso(o.container_fee) });
    d.push({ t: 'row', l: 'TOTAL', r: peso(o.total), bold: true, big: true });
    if (s.vat_mode === 'vat') {
      var vatable = Math.round((o.total || 0) / 1.12 * 100) / 100, vat = Math.round(((o.total || 0) - vatable) * 100) / 100;
      d.push({ t: 'row', l: 'VATable sales', r: '₱' + vatable.toFixed(2) }, { t: 'row', l: 'VAT (12%)', r: '₱' + vat.toFixed(2) }, { t: 'row', l: 'VAT-exempt sales', r: '₱0.00' }, { t: 'row', l: 'Zero-rated sales', r: '₱0.00' });
    } else if (s.vat_mode === 'non_vat') d.push({ s: 'Non-VAT registered', align: 'left' });
    if (o.container_due) d.push({ t: 'row', l: 'Still to collect (containers)', r: peso(o.container_due) });
    d.push({ t: 'hr' }, { t: 'row', l: 'Paid with', r: wayTxt(o) }, { t: 'row', l: 'Payment', r: STATE_SHORT[st] });
    if (o.cash_tendered && way(o) === 'cash') { d.push({ t: 'row', l: 'Cash', r: peso(o.cash_tendered) }); if (o.cash_tendered > o.total) d.push({ t: 'row', l: 'Change', r: peso(o.cash_tendered - o.total) }); }
    if (o.pay_ref) d.push({ t: 'row', l: 'Ref no.', r: o.pay_ref });
    if (o.voided_at) d.push({ s: 'Voided by ' + (o.voided_by_name || 'admin') + ', ' + stamp(o.voided_at, true) + (o.void_reason ? ': ' + o.void_reason : '') });
    d.push({ t: 'row', l: 'Printed', r: stamp(new Date().toISOString(), true) });
    if (me && (me.name || me.email)) d.push({ t: 'row', l: 'By', r: me.name || String(me.email).split('@')[0] });
    d.push({ t: 'hr' });
    if (s.slip_note) d.push({ s: s.slip_note, align: 'center', bold: true });
    if (s.footer) d.push({ s: s.footer, align: 'center' });
    return d;
  }
  function reportDoc(list, opts) {
    var s = sums(list), r = range(), d = [], me = A.me ? A.me() : null;
    d.push({ s: (RS && RS.business_name) || 'THE BREW BOX COFFEE', align: 'center', bold: true, big: true });
    if (RS && RS.address) d.push({ s: RS.address, align: 'center' });
    d.push({ t: 'hr' }, { s: 'TRANSACTION REPORT', align: 'center', bold: true }, { s: r.label, align: 'center' });
    var off = [];
    [['state', STATE_SHORT], ['way', WAY], ['type', TYPE]].forEach(function (g) { Object.keys(g[1]).forEach(function (k) { if (!ticked(g[0], k)) off.push(g[1][k]); }); });
    d.push({ s: off.length ? 'Left out: ' + off.join(', ') : 'Includes every transaction', align: 'center' });
    if (!$('rp-tests').checked) d.push({ s: 'Test orders left out', align: 'center' });
    d.push({ t: 'hr' }, { t: 'row', l: 'SALES (PAID)', r: peso(s.sales), bold: true }, { t: 'row', l: 'Paid transactions', r: String(s.salesN) }, { t: 'row', l: 'Transactions listed', r: String(s.n) });
    if (opts.summary) {
      d.push({ t: 'hr' }, { s: 'BY PAYMENT STATUS', bold: true });
      Object.keys(STATE).forEach(function (k) { if (s.state[k]) d.push({ t: 'row', l: STATE_SHORT[k] + ' (' + s.state[k].n + ')', r: peso(s.state[k].amt) }); });
      d.push({ s: 'PAID SALES BY WAY', bold: true });
      Object.keys(WAY).forEach(function (k) { if (s.way[k]) d.push({ t: 'row', l: WAY[k] + ' (' + s.way[k].n + ')', r: peso(s.way[k].amt) }); });
      d.push({ s: 'PAID SALES BY ORDER TYPE', bold: true });
      Object.keys(TYPE).forEach(function (k) { if (s.type[k]) d.push({ t: 'row', l: TYPE[k] + ' (' + s.type[k].n + ')', r: peso(s.type[k].amt) }); });
    }
    if (opts.list) {
      d.push({ t: 'hr' }, { s: 'TRANSACTIONS', bold: true });
      list.slice().reverse().forEach(function (o) {
        var st = state(o);
        d.push({ t: 'row', l: stamp(o.created_at, $('rp-kind').value !== 'day') + ' ' + o.ref, r: (st === 'voided' ? 'VOID ' : '') + peso(o.total) });
        d.push({ s: '   ' + typeTxt(o) + ' · ' + wayTxt(o) + ' · ' + STATE_SHORT[st] + (o.customer_name ? ' · ' + o.customer_name : '') });
      });
    }
    d.push({ t: 'hr' }, { t: 'row', l: 'Printed', r: stamp(new Date().toISOString(), true) });
    if (me && (me.name || me.email)) d.push({ t: 'row', l: 'By', r: me.name || String(me.email).split('@')[0] });
    d.push({ s: 'For internal review. Not an official receipt.', align: 'center' });
    return d;
  }

  /* ---------- printing ---------- */
  function doPrint(doc, page) {
    var w = TBBPrint.way(), mm = (RS && RS.paper_mm) || 58;
    var p = TBBPrint.print(doc, { mm: mm, page: page && w === 'dialog' });
    return p.then(function (how) { if (how === 'bt') A.toast('Sent to ' + (TBBPrint.printerName() || 'the printer') + '.'); })
      .catch(function (e) { if (e && e.name === 'NotFoundError') return A.toast('No printer picked.', true); A.toast((e && e.message) || 'Could not print.', true); drawPrinter(); });
  }
  function slip(o) { return (RS ? Promise.resolve(RS) : loadRS()).then(function () { return doPrint(slipDoc(o), false); }); }
  function drawPrinter() {
    if (!$('pr-way')) return;
    var w = TBBPrint.way();
    Array.prototype.forEach.call(document.querySelectorAll('input[name="pr-way"]'), function (r) { r.checked = r.value === w; });
    $('pr-bt-row').hidden = !TBBPrint.canBluetooth; $('pr-rawbt-row').hidden = !TBBPrint.android;
    $('pr-ios').hidden = !TBBPrint.ios;
    var n = TBBPrint.printerName();
    $('pr-name').textContent = w !== 'bt' ? '' : TBBPrint.connected() ? 'Connected: ' + n : n ? 'Last used: ' + n + ' (connects when you print)' : 'No printer paired yet.';
    $('pr-connect').hidden = w !== 'bt';
  }

  /* ---------- void ---------- */
  // Void: pick a reason. Un-void: the Owner types their own password, checked by the database (5 tries, then a 15-minute wait).
  var VWHY = ['Test / trial order', 'Duplicate order', 'Wrong items or amount'];
  function voidOrder(o, done) {
    if (!A.isOwner()) return A.toast('Only the Owner can do this.', true);
    var un = !!o.voided_at, pick = null, ov = document.createElement('div'); ov.className = 'cxlbox'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', (un ? 'Un-void ' : 'Void ') + o.ref);
    ov.innerHTML = '<form class="card"><h2 style="font-size:24px">' + (un ? '🔒 Un-void ' : 'Void ') + esc(o.ref) + '?</h2><p style="margin:0;font-size:14.5px;color:#4A3B2C">' + esc(o.customer_name || '') + ' · ' + peso(o.total) + '</p>' +
      (un ? '<p style="margin:0;font-size:14px">It goes back into your records as <strong>' + (STATE_SHORT[state(Object.assign({}, o, { voided_at: null }))] || '') + '</strong>, on its original date. The Activity log keeps the void and the un-void.</p><label for="vd-pw" style="font-weight:700;font-size:14px">Your sign-in password</label><input id="vd-pw" type="password" autocomplete="current-password" maxlength="72" style="font-size:16px;min-height:48px;border:1px solid #CDBF9F;border-radius:14px;padding:0 14px;width:100%">'
        : '<p style="margin:0;font-size:14px">It leaves sales and moves to the Voided tab. The customer and riders no longer see it. <strong>No money is refunded by this.</strong></p><strong>Why? (required)</strong><div class="why">' + VWHY.concat('Other').map(function (w) { return '<button type="button" class="fbtn" data-w="' + w + '" aria-pressed="false">' + w + '</button>'; }).join('') + '</div><textarea maxlength="280" aria-label="Details" placeholder="Details (required for Other)"></textarea>') +
      '<span data-err class="err" role="alert" hidden></span><div style="display:flex;gap:10px;flex-wrap:wrap"><button type="submit" class="abtn" style="background:' + (un ? '#182D09' : '#B3261E') + ';color:#fff">' + (un ? 'UN-VOID' : 'YES, VOID IT') + '</button><button type="button" class="abtn ghost" data-x>GO BACK</button></div></form>';
    document.body.appendChild(ov);
    var q = function (s) { return ov.querySelector(s); }, err = function (t) { q('[data-err]').textContent = t; q('[data-err]').hidden = false; }, go = q('[type=submit]');
    q('[data-x]').onclick = function () { ov.remove(); }; if (un) q('#vd-pw').focus();
    ov.querySelectorAll('[data-w]').forEach(function (b) { b.onclick = function () { pick = b.dataset.w; ov.querySelectorAll('[data-w]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); }; });
    q('form').onsubmit = function (e) {
      e.preventDefault(); var job;
      if (un) { if (!q('#vd-pw').value) return err('Type your password.'); job = sb.rpc('unvoid_order', { p_order: o.id, p_password: q('#vd-pw').value }).then(function (r) { return r.error ? { error: r.error } : r.data.error ? { error: { message: r.data.error } } : { data: r.data.order }; }); }
      else {
        var t = q('textarea').value.trim(); if (!pick) return err('Pick a reason first.'); if (pick === 'Other' && t.length < 3) return err('Write the reason for Other.');
        job = sb.from('orders').update({ voided_at: new Date().toISOString(), void_reason: pick === 'Other' ? t : t ? pick + ': ' + t : pick }).eq('id', o.id).select().single();
      }
      go.disabled = true;
      job.then(function (r) {
        go.disabled = false;
        if (r.error) { if (un) { q('#vd-pw').value = ''; q('#vd-pw').focus(); } return err(r.error.message); }
        ov.remove(); rows = rows.map(function (x) { return x.id === o.id ? r.data : x; });
        A.toast(un ? o.ref + ' un-voided.' : o.ref + ' voided. Find it in the Voided tab.');
        if (ready && !$('t-reports').hidden) draw();
        if (done) done(r.data);
      }, function () { go.disabled = false; err('No connection. Please try again.'); });
    };
  }

  /* ---------- set up ---------- */
  function init() {
    if (ready) return; ready = true;
    A = window.TBBAdmin; sb = A.sb;
    $('rp-filters').innerHTML = chips('state', STATE) + chips('way', WAY) + chips('type', TYPE);
    $('rp-filters').addEventListener('change', draw); $('rp-tests').addEventListener('change', draw);
    $('rp-date').value = manilaToday(); $('rp-from').value = manilaToday(); $('rp-to').value = manilaToday();
    $('rp-kind').addEventListener('change', function () { var c = $('rp-kind').value === 'custom'; $('rp-one').hidden = c; $('rp-two').hidden = !c; $('rp-nav').hidden = c; load(); });
    $('rp-date').addEventListener('change', load); $('rp-from').addEventListener('change', load); $('rp-to').addEventListener('change', load);
    $('rp-prev').addEventListener('click', function () { step(-1); }); $('rp-next').addEventListener('click', function () { step(1); });
    $('rp-today').addEventListener('click', function () { $('rp-kind').value = 'day'; $('rp-kind').dispatchEvent(new Event('change')); $('rp-date').value = manilaToday(); load(); });
    $('rp-all').addEventListener('click', function () { Array.prototype.forEach.call(document.querySelectorAll('#rp-filters input'), function (b) { b.checked = true; }); draw(); });
    $('rp-paid').addEventListener('click', function () { Array.prototype.forEach.call(document.querySelectorAll('#rp-filters input[data-g="state"]'), function (b) { b.checked = b.dataset.k === 'paid'; }); draw(); });
    $('rp-print').addEventListener('click', function () {
      var list = filtered(), sm = $('rp-p-sum').checked, ls = $('rp-p-list').checked;
      if (!sm && !ls) return A.toast('Tick Summary, List, or both.', true);
      (RS ? Promise.resolve() : loadRS()).then(function () { doPrint(reportDoc(list, { summary: sm, list: ls }), true); });
    });
    $('rp-list').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var o = byId(b.dataset.slip || b.dataset.void || b.dataset.unvoid); if (!o) return;
      if (b.dataset.slip) slip(o); else voidOrder(o);
    });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="pr-way"]'), function (r) { r.addEventListener('change', function () { TBBPrint.setWay(r.value); drawPrinter(); }); });
    $('pr-connect').addEventListener('click', function () { TBBPrint.connect().then(function () { A.toast('Printer connected: ' + TBBPrint.printerName()); drawPrinter(); }).catch(function (e) { if (!e || e.name !== 'NotFoundError') A.toast((e && e.message) || 'Could not connect.', true); drawPrinter(); }); });
    $('pr-test').addEventListener('click', function () {
      (RS ? Promise.resolve() : loadRS()).then(function () {
        doPrint([{ t: 'logo' }, { s: (RS && RS.business_name) || 'THE BREW BOX COFFEE', align: 'center', bold: true, big: true }, { s: 'Test print', align: 'center' }, { t: 'hr' }, { t: 'row', l: 'Left', r: 'Right' }, { s: new Date().toLocaleString('en-PH', { timeZone: TZ }), align: 'center' }], false);
      });
    });
    $('rs-box').hidden = !A.isOwner();
    if (A.isOwner()) $('rs-form').addEventListener('submit', saveRS);
    drawPrinter(); loadRS();
  }
  function open() { init(); load(); drawPrinter(); }

  // For the KDS auto-print: receipt details loaded once, then the order slips and the paper width.
  function withRS() { if (!ready) init(); return RS ? Promise.resolve(RS) : loadRS().then(function () { return RS; }); }
  window.TBBReports = { withRS: withRS, paperMm: function () { return (RS && RS.paper_mm) || 58; }, init: init, open: open, slip: function (o) { if (!ready) init(); return slip(o); }, voidOrder: function (o, done) { if (!ready) init(); voidOrder(o, done); }, state: state, _slipDoc: slipDoc, _reportDoc: reportDoc, _sums: sums };
})();
