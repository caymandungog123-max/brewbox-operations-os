/* The Brew Box back office — catering prices, chat on each event, the bill and its payments.
   Price book: catering_prices (Store permission). Payment settings (down payment %, bank account, online payments): Owner only.
   Chat + bill: Customers permission. Recording cash/bank money and confirming transfers: Payments permission.
   Customers see all of this on their event page (event.html) through the member function, never straight from the database.
   Catering money is kept apart from orders, so it never lands in "paid today". */
(function () {
  'use strict';
  var A = null, ST = {}, PRICES = [], MSGS = {}, PAYS = {}, OPEN = {}, watching = false;
  var STEXT = { pending: 'Waiting for payment', to_confirm: 'Transfer to confirm', paid: 'Paid', failed: 'Failed', expired: 'Timed out', cancelled: 'Replaced', rejected: 'Not received' };
  var STONE = { pending: 'wait', to_confirm: 'wait', paid: 'ok', failed: 'bad', expired: '', cancelled: '', rejected: 'bad' };
  var METHOD = { hitpay: 'Online (HitPay)', bank: 'Bank transfer', qr: 'Store QR', cash: 'Cash' };
  var KIND = { down: 'Down payment', partial: 'Part payment', balance: 'Balance' };
  var UNIT = { per_pax: 'per guest', flat: 'flat price', per_event: 'per event', per_hour: 'per hour' };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return A.esc(s); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function num(v) { var n = Math.round(Number(String(v == null ? '' : v).replace(/[^\d.]/g, ''))); return isFinite(n) && String(v).trim() !== '' ? n : null; }
  function phDay(d) { return d ? new Date(d + 'T00:00:00+08:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' }) : ''; }
  function when(iso) { return new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function addDays(d, n) { var x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function today() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
  function link(c) { return location.origin + '/event.html?ref=' + encodeURIComponent(c.ref) + '&t=' + encodeURIComponent(c.access_token); }
  function bankOk() { return !!(ST.bank && ST.bank.account_no); }

  /* ================= price book ================= */
  function pricesLoad() {
    return A.sb.from('catering_prices').select('*').order('kind').order('sort').order('name').then(function (r) {
      if (r.error) { $('cpr-err').textContent = r.error.message; return; }
      PRICES = r.data || []; pricesDraw(); calcFill();
    });
  }
  function settingsLoad() {
    return A.sb.from('catering_settings').select('down_pct,balance_days,bank,pay_online,show_prices,price_note,cup_price,auto_bill,pay_qr').eq('id', 1).single().then(function (r) {
      if (r.error) return; ST = r.data || {}; settingsDraw();
    });
  }
  function rowHtml(p) {
    var pk = p.kind === 'package';
    var units = pk ? ['per_pax', 'flat'] : ['per_event', 'per_pax', 'per_hour'];
    function f(k, label, type, extra) { return '<div class="field"><label>' + label + '</label><input data-f="' + k + '" type="' + (type || 'number') + '" ' + (extra || 'min="0" step="1" inputmode="numeric"') + ' value="' + esc(p[k] == null ? '' : p[k]) + '"></div>'; }
    return '<div class="grid2" style="gap:10px">' +
      '<div class="field"><label>Name</label><input data-f="name" maxlength="80" value="' + esc(p.name || '') + '" placeholder="' + (pk ? 'e.g. Classic coffee bar' : 'e.g. Name on every cup') + '"></div>' +
      '<div class="field"><label>How it’s priced</label><select data-f="unit">' + units.map(function (u) { return '<option value="' + u + '"' + (p.unit === u ? ' selected' : '') + '>' + UNIT[u] + '</option>'; }).join('') + '</select></div>' +
      f('price', 'Price (₱)') +
      (pk ? f('base_fee', 'Setup &amp; service fee (₱, once)') + f('min_pax', 'Minimum guests') + f('max_pax', 'Most guests (flat: guests included)') +
        f('extra_pax', 'Each extra guest (₱, flat only)') + f('hours', 'Service hours included', 'number', 'min="0.5" max="24" step="0.5" inputmode="decimal"') + f('extra_hour', 'Each extra hour (₱)') : '') +
      '</div>' +
      '<div class="field"><label>What’s included (customers see this)</label><input data-f="description" maxlength="300" value="' + esc(p.description || '') + '"></div>' +
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" data-f="active"' + (p.active !== false ? ' checked' : '') + '> Show to customers</label>' +
      '<div class="field" style="width:90px"><label>Order</label><input data-f="sort" type="number" min="0" max="999" value="' + esc(p.sort || 0) + '"></div>' +
      '<button type="button" class="abtn primary" data-a="save">SAVE</button>' + (p.id ? '<button type="button" class="abtn ghost" data-a="del" style="color:#8A2A14">DELETE</button>' : '<button type="button" class="abtn ghost" data-a="cancel">CANCEL</button>') +
      '<span data-out style="font-size:13px;font-weight:600"></span></div>';
  }
  function rowEl(p) {
    var el = document.createElement('div'); el.className = 'ccard'; el.style.cssText = 'background:#FBF8F2;gap:10px';
    var title = p.id ? '<strong>' + esc(p.name) + '</strong> · ' + peso(p.price) + ' ' + UNIT[p.unit] + (p.active ? '' : ' · <span class="pill">HIDDEN</span>') : '<strong>New ' + (p.kind === 'package' ? 'package' : 'add-on') + '</strong>';
    el.innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;cursor:pointer" data-a="toggle"><span>' + title + '</span><span style="font-size:12px;color:#6B5A45">' + (p.id ? 'EDIT ▾' : '') + '</span></div><div data-body' + (p.id ? ' hidden' : '') + ' style="display:flex;flex-direction:column;gap:10px">' + rowHtml(p) + '</div>';
    var body = el.querySelector('[data-body]'), out = el.querySelector('[data-out]');
    el.querySelector('[data-a="toggle"]').onclick = function () { if (p.id) body.hidden = !body.hidden; };
    var c = el.querySelector('[data-a="cancel"]'); if (c) c.onclick = function () { el.remove(); };
    var d = el.querySelector('[data-a="del"]'); if (d) d.onclick = function () {
      if (!confirm('Delete “' + p.name + '”? Inquiries that used it keep their saved estimate.')) return;
      A.sb.from('catering_prices').delete().eq('id', p.id).then(function (r) { if (r.error) A.toast(r.error.message, true); else { A.toast('Deleted.'); pricesLoad(); } });
    };
    el.querySelector('[data-a="save"]').onclick = function () {
      var g = function (k) { var i = el.querySelector('[data-f="' + k + '"]'); return i ? (i.type === 'checkbox' ? i.checked : i.value.trim()) : undefined; };
      var row = { kind: p.kind, name: g('name'), unit: g('unit'), price: num(g('price')), description: g('description') || null, active: g('active'), sort: num(g('sort')) || 0 };
      if (p.kind === 'package') {
        row.base_fee = num(g('base_fee')) || 0; row.min_pax = num(g('min_pax')); row.max_pax = num(g('max_pax')); row.extra_pax = num(g('extra_pax'));
        row.hours = g('hours') === '' ? null : Number(g('hours')); row.extra_hour = num(g('extra_hour'));
      }
      var bad = !row.name || row.name.length < 2 ? 'Add a name.' : row.price == null ? 'Add the price in pesos.' :
        row.unit === 'flat' && !row.max_pax ? 'A flat price needs “Most guests” — how many guests it covers.' :
        row.min_pax && row.max_pax && row.min_pax > row.max_pax ? 'Minimum guests is more than the most guests.' : '';
      if (bad) { out.style.color = '#8A2A14'; out.textContent = bad; return; }
      var q = p.id ? A.sb.from('catering_prices').update(row).eq('id', p.id) : A.sb.from('catering_prices').insert(row);
      q.select().single().then(function (r) {
        if (r.error) { out.style.color = '#8A2A14'; out.textContent = 'Could not save: ' + r.error.message; return; }
        A.toast('Saved — the Catering page uses this price now.'); pricesLoad();
      });
    };
    return el;
  }
  function pricesDraw() {
    var can = A.can('store');
    ['package', 'addon'].forEach(function (k) {
      var box = $(k === 'package' ? 'cpr-packages' : 'cpr-addons'); box.innerHTML = '';
      var list = PRICES.filter(function (p) { return p.kind === k; });
      if (!list.length) box.innerHTML = '<p style="color:#6B5A45;font-size:13.5px;margin:0">' + (k === 'package' ? 'No packages yet. Add one to show prices and a live total on the Catering page.' : 'No add-ons yet (e.g. name on cups, extra barista, travel fee).') + '</p>';
      list.forEach(function (p) { var el = rowEl(p); if (!can) Array.prototype.forEach.call(el.querySelectorAll('input,select,button[data-a="save"],button[data-a="del"]'), function (x) { x.disabled = true; }); box.appendChild(el); });
    });
  }
  /* try-out calculator: the exact formula customers get */
  function calcFill() {
    var sel = $('cpr-c-pkg'), was = sel.value;
    sel.innerHTML = PRICES.filter(function (p) { return p.kind === 'package' && p.active; }).map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('') || '<option value="">Add a package first</option>';
    if (was) sel.value = was;
    $('cpr-c-adds').innerHTML = PRICES.filter(function (p) { return p.kind === 'addon' && p.active; }).map(function (p) { return '<label class="ctag" style="gap:6px;cursor:pointer"><input type="checkbox" value="' + esc(p.id) + '">' + esc(p.name) + '</label>'; }).join('');
    calc();
  }
  var calcT = null;
  function calc() {
    clearTimeout(calcT);
    calcT = setTimeout(function () {
      var pkg = $('cpr-c-pkg').value, out = $('cpr-c-out');
      if (!pkg) { out.textContent = ''; return; }
      var adds = Array.prototype.map.call($('cpr-c-adds').querySelectorAll('input:checked'), function (x) { return { id: x.value }; });
      A.sb.rpc('catering_quote', { p_package: pkg, p_pax: num($('cpr-c-pax').value) || 0, p_hours: $('cpr-c-hrs').value === '' ? null : Number($('cpr-c-hrs').value), p_addons: adds, p_budget: num($('cpr-c-budget').value) })
        .then(function (r) { out.innerHTML = r.error ? esc(r.error.message) : quoteHtml(r.data); });
    }, 250);
  }
  function quoteHtml(q) {
    if (!q || !q.ok) return '<span style="color:#8A2A14">' + (q && q.error === 'bad_pax' ? 'Enter the number of guests.' : 'Pick a package.') + '</span>';
    var w = (q.warnings || []).map(function (x) { var p = x.split(':'); return p[0] === 'min_pax' ? 'Below the ' + p[1] + '-guest minimum' : p[0] === 'max_pax' ? 'More than ' + p[1] + ' guests' : 'More than ' + p[1] + ' hours'; });
    return '<table style="width:100%;border-collapse:collapse;font-size:13.5px">' + q.lines.map(function (l) { return '<tr><td style="padding:3px 0">' + esc(l.label) + (l.qty > 1 || l.unit === 'guest' ? ' <span style="color:#6B5A45">× ' + esc(l.qty) + ' @ ' + peso(l.each) + '</span>' : '') + '</td><td style="text-align:right">' + peso(l.amount) + '</td></tr>'; }).join('') +
      '<tr><td style="padding-top:6px;border-top:1px solid #E6D7BC"><strong>Total</strong> <span style="color:#6B5A45">(about ' + peso(q.per_guest) + ' a guest)</span></td><td style="text-align:right;padding-top:6px;border-top:1px solid #E6D7BC"><strong>' + peso(q.total) + '</strong></td></tr></table>' +
      (q.budget ? '<div style="margin-top:6px;font-weight:600;color:' + (q.within_budget ? '#3F6421' : '#8A2A14') + '">' + (q.within_budget ? 'Within the ' + peso(q.budget) + ' budget' : peso(q.total - q.budget) + ' over the ' + peso(q.budget) + ' budget') + (q.budget_pax != null ? ' · the budget covers up to ' + q.budget_pax + ' guests' : '') + '</div>' : '') +
      (w.length ? '<div style="color:#B5562B;font-weight:600;margin-top:4px">⚠ ' + w.join(' · ') + '</div>' : '');
  }
  /* payment settings (Owner) */
  function settingsDraw() {
    var own = A.isOwner(), b = ST.bank || {};
    $('cpr-down').value = ST.down_pct == null ? 50 : ST.down_pct; $('cpr-days').value = ST.balance_days == null ? 3 : ST.balance_days;
    $('cpr-bank').value = b.bank || ''; $('cpr-bname').value = b.account_name || ''; $('cpr-bno').value = b.account_no || ''; $('cpr-bnote').value = b.note || '';
    $('cpr-cup').value = ST.cup_price || ''; $('cpr-auto').checked = !!ST.auto_bill; $('cpr-qr').checked = !!ST.pay_qr; cupTry();
    $('cpr-online').checked = !!ST.pay_online; $('cpr-show').checked = ST.show_prices !== false; $('cpr-pnote').value = ST.price_note || '';
    Array.prototype.forEach.call($('cpr-pay').querySelectorAll('input,textarea,button'), function (x) { x.disabled = !own && x.id !== 'cpr-show' && x.id !== 'cpr-pnote'; });
    $('cpr-pay-who').textContent = own ? '' : 'Only the Owner can change the down payment, bank account and online payments.';
  }
  function cupTry() { // live preview of what the customer will see
    var p = num($('cpr-cup').value), n = num($('cpr-try').value) || 0, d = num($('cpr-down').value), t = p ? p * n : 0;
    $('cpr-try-out').innerHTML = !p ? 'No cup price: customers wait for your quote, or use the packages below.' : '<strong>' + n + ' cups × ' + peso(p) + ' = ' + peso(t) + '</strong> · down payment ' + peso(Math.round(t * (d == null ? 50 : d) / 100)) + ' · balance ' + peso(t - Math.round(t * (d == null ? 50 : d) / 100));
  }
  function settingsSave(e) {
    e.preventDefault(); var out = $('cpr-pay-out');
    var patch = { show_prices: $('cpr-show').checked, price_note: $('cpr-pnote').value.trim() || null, updated_at: new Date().toISOString() };
    if (A.isOwner()) {
      var bank = { bank: $('cpr-bank').value.trim().slice(0, 60), account_name: $('cpr-bname').value.trim().slice(0, 80), account_no: $('cpr-bno').value.trim().slice(0, 40), note: $('cpr-bnote').value.trim().slice(0, 200) };
      Object.keys(bank).forEach(function (k) { if (!bank[k]) delete bank[k]; });
      if (bank.account_no && !/^[0-9 -]{6,40}$/.test(bank.account_no)) { out.style.color = '#8A2A14'; out.textContent = 'The account number should be digits (spaces or dashes are fine).'; return; }
      if (bank.account_no && (!bank.bank || !bank.account_name)) { out.style.color = '#8A2A14'; out.textContent = 'Add the bank name and account name too.'; return; }
      var down = num($('cpr-down').value), days = num($('cpr-days').value);
      if (down == null || down > 100) { out.style.color = '#8A2A14'; out.textContent = 'Down payment is a percent from 0 to 100.'; return; }
      var cup = num($('cpr-cup').value);
      if (cup != null && (cup < 1 || cup > 100000)) { out.style.color = '#8A2A14'; out.textContent = 'Enter the price per cup in pesos, or leave it blank.'; return; }
      if ($('cpr-auto').checked && !cup) { out.style.color = '#8A2A14'; out.textContent = 'Add the price per cup first, so the bill can be made automatically.'; return; }
      patch.cup_price = cup; patch.auto_bill = $('cpr-auto').checked; patch.pay_qr = $('cpr-qr').checked;
      patch.down_pct = down; patch.balance_days = Math.min(days == null ? 3 : days, 60); patch.bank = bank; patch.pay_online = $('cpr-online').checked;
      if (patch.pay_online && !ST.pay_online && !confirm('Turn on online payments for catering? Customers can then pay their bill through HitPay (GCash, Maya, cards, QR Ph) from their event page. HitPay must be in LIVE mode under Payments.')) return;
    }
    A.sb.from('catering_settings').update(patch).eq('id', 1).select('down_pct,balance_days,bank,pay_online,show_prices,price_note,cup_price,auto_bill,pay_qr').single().then(function (r) {
      if (r.error) { out.style.color = '#8A2A14'; out.textContent = 'Could not save: ' + r.error.message; return; }
      ST = r.data; settingsDraw(); out.style.color = '#3F6421'; out.textContent = 'Saved.';
    });
  }

  /* ================= each inquiry: estimate, chat, bill, payments ================= */
  function loadFor(list) {
    var ids = list.map(function (c) { return c.id; }).slice(0, 300);
    if (!ids.length) return Promise.resolve();
    return Promise.all([
      A.sb.from('catering_messages').select('*').in('inquiry_id', ids).order('created_at').limit(3000),
      A.can('customers') || A.can('payments') ? A.sb.from('catering_payments').select('*').in('inquiry_id', ids).order('created_at') : Promise.resolve({ data: [] })
    ]).then(function (rs) {
      MSGS = {}; PAYS = {};
      (rs[0].data || []).forEach(function (m) { (MSGS[m.inquiry_id] = MSGS[m.inquiry_id] || []).push(m); });
      (rs[1].data || []).forEach(function (p) { (PAYS[p.inquiry_id] = PAYS[p.inquiry_id] || []).push(p); });
    });
  }
  function unread(c) { return (MSGS[c.id] || []).filter(function (m) { return m.sender === 'customer' && !m.read_by_store_at; }).length; }
  function toConfirm(c) { return (PAYS[c.id] || []).filter(function (p) { return p.status === 'to_confirm'; }).length; }
  function moneyLine(c) {
    if (!c.bill_sent_at) return c.estimate_total ? '<span class="pill">NO BILL YET</span>' : '';
    var bal = Math.max(c.bill_total - c.paid_total, 0);
    return '<span class="pill ' + (bal === 0 ? 'ok' : c.paid_total > 0 ? 'wait' : '') + '">' + (bal === 0 ? 'FULLY PAID ' + peso(c.paid_total) : 'PAID ' + peso(c.paid_total) + ' OF ' + peso(c.bill_total)) + '</span>' +
      (bal > 0 && c.bill_due ? ' <span style="font-size:12.5px;color:#6B5A45">balance ' + peso(bal) + ' due ' + esc(phDay(c.bill_due)) + '</span>' : '');
  }
  function estimateHtml(c) {
    var q = c.estimate;
    if (!q && !c.budget) return '';
    return '<div style="background:#FBF8F2;border-radius:14px;padding:10px 12px;font-size:13.5px;display:flex;flex-direction:column;gap:4px">' +
      (q ? '<div><strong>Website estimate ' + peso(c.estimate_total) + '</strong> · ' + esc(q.package) + ' · ' + esc(q.pax) + (c.cup_price ? ' cups' : ' guests') + (q.hours ? ' · ' + esc(q.hours) + ' hrs' : '') + '</div>' +
        '<div style="color:#6B5A45">' + (q.lines || []).map(function (l) { return esc(l.label) + ' ' + peso(l.amount); }).join(' · ') + '</div>' : '') +
      (c.budget ? '<div>Customer’s budget: <strong>' + peso(c.budget) + '</strong>' + (q && q.budget_pax != null ? ' — covers up to ' + esc(q.budget_pax) + ' guests on this package' : '') + '</div>' : '') + '</div>';
  }
  // called by admin.js for every inquiry card it draws
  function card(el, c) {
    var top = document.createElement('div'); top.style.cssText = 'display:flex;flex-direction:column;gap:8px';
    var un = unread(c), tc = toConfirm(c);
    top.innerHTML = estimateHtml(c) + '<div>' + moneyLine(c) + (tc ? ' <span class="pill wait">' + tc + ' TRANSFER' + (tc > 1 ? 'S' : '') + ' TO CONFIRM</span>' : '') + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="abtn" data-x="chat">💬 CHAT' + (un ? ' <span class="pill st-new" style="padding:1px 7px;margin-left:4px">' + un + ' NEW</span>' : '') + '</button>' +
      '<button type="button" class="abtn" data-x="bill">🧾 ' + (c.bill_sent_at ? 'BILL &amp; PAYMENTS' : 'MAKE THE BILL') + '</button>' +
      '<button type="button" class="abtn ghost" data-x="link">🔗 COPY CUSTOMER LINK</button></div>' +
      '<div data-p="chat" class="ochat"' + (OPEN[c.id] === 'chat' ? '' : ' hidden') + '></div><div data-p="bill"' + (OPEN[c.id] === 'bill' ? '' : ' hidden') + ' style="border-top:1px solid #EFE6D3;padding-top:10px;display:flex;flex-direction:column;gap:10px"></div>';
    var anchor = el.querySelector('.grid2'); el.insertBefore(top, anchor);
    top.querySelector('[data-x="link"]').onclick = function () {
      var u = link(c);
      (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { A.toast('Customer link copied. Send it by text or Messenger — it opens their event page with the chat and bill.'); })
        .catch(function () { prompt('Copy this link for the customer:', u); });
    };
    top.querySelector('[data-x="chat"]').onclick = function () { OPEN[c.id] = OPEN[c.id] === 'chat' ? null : 'chat'; panels(top, c); };
    top.querySelector('[data-x="bill"]').onclick = function () { OPEN[c.id] = OPEN[c.id] === 'bill' ? null : 'bill'; panels(top, c); };
    panels(top, c);
  }
  function panels(top, c) {
    var ch = top.querySelector('[data-p="chat"]'), bi = top.querySelector('[data-p="bill"]');
    ch.hidden = OPEN[c.id] !== 'chat'; bi.hidden = OPEN[c.id] !== 'bill';
    if (!ch.hidden) chat(ch, c);
    if (!bi.hidden) bill(bi, c);
  }
  function chat(box, c) {
    var list = MSGS[c.id] || [];
    box.innerHTML = '<div class="msgs">' + (list.length ? list.map(function (m) {
      if (m.sender === 'system') return '<div style="align-self:center;max-width:95%;text-align:center;font-size:12.5px;color:#4A3B2C;background:#EFE6D3;border-radius:12px;padding:6px 10px">' + esc(m.body) + '<div style="font-size:11px;opacity:.65">' + esc(when(m.created_at)) + '</div></div>';
      return '<div class="m ' + (m.sender === 'customer' ? 'c' : 's') + '">' + esc(m.body) + '<div style="font-size:11px;opacity:.65;text-align:right">' + esc(when(m.created_at)) + '</div></div>';
    }).join('') : '<span style="color:#6B5A45;font-size:13px">No messages yet. Write to ' + esc(String(c.name || '').split(' ')[0]) + ' — they read and answer on their event page (copy the customer link and send it to them).</span>') + '</div>' +
      '<form style="display:flex;gap:6px"><input maxlength="1000" placeholder="Reply to ' + esc(String(c.name || '').split(' ')[0]) + '…" style="flex:1;min-height:42px;border:1px solid #CDBF9F;border-radius:999px;padding:6px 14px;font:inherit"><button class="abtn primary" type="submit">SEND</button></form>';
    var msgs = box.querySelector('.msgs'); msgs.scrollTop = msgs.scrollHeight;
    var un = list.filter(function (m) { return m.sender === 'customer' && !m.read_by_store_at; });
    if (un.length) A.sb.from('catering_messages').update({ read_by_store_at: new Date().toISOString() }).eq('inquiry_id', c.id).eq('sender', 'customer').is('read_by_store_at', null)
      .then(function () { un.forEach(function (m) { m.read_by_store_at = new Date().toISOString(); }); });
    box.querySelector('form').onsubmit = function (e) {
      e.preventDefault();
      var inp = box.querySelector('input'), body = inp.value.trim(), b = box.querySelector('button'); if (!body) return;
      b.disabled = true;
      A.sb.auth.getUser().then(function (u) { return A.sb.from('catering_messages').insert({ inquiry_id: c.id, sender: 'store', staff_id: u.data.user.id, body: body }).select().single(); })
        .then(function (r) { b.disabled = false; if (r.error) return A.toast('Could not send: ' + r.error.message, true); (MSGS[c.id] = MSGS[c.id] || []).push(r.data); chat(box, c); });
    };
  }
  function bill(box, c) {
    var total = c.bill_total || (c.quote_amount != null ? Math.round(c.quote_amount) : null) || c.estimate_total || (ST.cup_price && c.pax ? ST.cup_price * c.pax : '');
    var pct = ST.down_pct == null ? 50 : ST.down_pct;
    var down = c.bill_down != null ? c.bill_down : total ? Math.round(total * pct / 100) : '';
    var due = c.bill_due || (c.event_date ? addDays(c.event_date, -(ST.balance_days == null ? 3 : ST.balance_days)) : '');
    if (due && due < today()) due = today();
    var canBill = A.can('customers'), canMoney = A.can('payments') || A.isOwner();
    var pays = (PAYS[c.id] || []).filter(function (p) { return p.status !== 'cancelled' && !(p.method === 'hitpay' && p.status !== 'paid' && Date.now() - new Date(p.created_at) > 864e5); });
    var bal = c.bill_sent_at ? Math.max(c.bill_total - c.paid_total, 0) : null;
    box.innerHTML =
      '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><strong>' + (c.bill_sent_at ? 'Bill sent ' + esc(when(c.bill_sent_at)) : 'Prebuilt bill') + '</strong>' + (c.bill_sent_at ? '<span>' + moneyLine(c) + '</span>' : '') + '</div>' +
      '<div class="grid2" style="gap:10px">' +
      '<div class="field"><label>Total for the event (₱)</label><input data-b="total" type="number" min="1" step="1" inputmode="numeric" value="' + esc(total) + '"></div>' +
      '<div class="field"><label>Down payment</label><div style="display:flex;gap:6px"><select data-b="pct" style="width:96px">' + [0, 20, 30, 50, 100].concat([pct]).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; }).map(function (v) { return '<option value="' + v + '"' + (total && Math.round(total * v / 100) === down ? ' selected' : '') + '>' + v + '%</option>'; }).join('') + '<option value="x"' + (total && [0, 20, 30, 50, 100, pct].every(function (v) { return Math.round(total * v / 100) !== down; }) ? ' selected' : '') + '>other</option></select><input data-b="down" type="number" min="0" step="1" inputmode="numeric" value="' + esc(down) + '" style="flex:1"></div></div>' +
      '<div class="field"><label>Balance due by</label><input data-b="due" type="date" value="' + esc(due) + '" min="' + today() + '"' + (c.event_date ? ' max="' + esc(addDays(c.event_date, 30)) + '"' : '') + '></div>' +
      '</div>' +
      '<div class="field"><label>Note on the bill (optional, the customer sees it)</label><input data-b="note" maxlength="600" value="' + esc(c.bill_note || '') + '" placeholder="e.g. Includes oat milk for 20 cups. Travel fee waived."></div>' +
      '<div style="font-size:13px;color:#4A3B2C;background:#FBF8F2;border-radius:12px;padding:8px 12px">' + (bankOk() ? 'Bank transfer details on the bill: <strong>' + esc(ST.bank.bank) + ' · ' + esc(ST.bank.account_name) + ' · ' + esc(ST.bank.account_no) + '</strong>' : '⚠ No bank details yet — the Owner adds them under “Catering prices → Payment settings”. Customers can still pay with ' + (ST.pay_qr ? 'the store QR.' : 'other methods you turn on.')) +
      (ST.pay_online ? ' · Online payment (HitPay) is <strong>ON</strong>.' : ' · Online payment (HitPay) is <strong>OFF</strong>.') + '</div>' +
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button type="button" class="abtn primary" data-b="send"' + (canBill ? '' : ' disabled') + '>' + (c.bill_sent_at ? 'UPDATE THE BILL' : 'SEND BILL TO CUSTOMER') + '</button><span data-b="out" style="font-size:13px;font-weight:600"></span></div>' +
      (pays.length ? '<div><strong style="font-size:14px">Payments</strong>' + pays.map(function (p) {
        return '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;border-top:1px solid #EFE6D3;padding:8px 0;font-size:13.5px"><span><strong>' + peso(p.amount) + '</strong> · ' + esc(KIND[p.kind] || p.kind) + ' · ' + esc(METHOD[p.method] || p.method) + (p.paid_with ? ' (' + esc(p.paid_with) + ')' : '') + (p.bank_ref ? ' · ref ' + esc(p.bank_ref) : '') + (p.is_test ? ' <span class="pill wait">TEST — not counted</span>' : '') + '<br><span style="color:#6B5A45">' + esc(p.ref) + ' · ' + esc(when(p.paid_at || p.created_at)) + (p.note ? ' · ' + esc(p.note) : '') + '</span></span>' +
          '<span style="display:flex;gap:6px;align-items:center"><span class="pill ' + (STONE[p.status] || '') + '">' + esc(STEXT[p.status] || p.status).toUpperCase() + '</span>' +
          (p.status === 'to_confirm' && canMoney ? '<button type="button" class="abtn primary" data-ok="' + esc(p.id) + '">RECEIVED</button><button type="button" class="abtn ghost" data-no="' + esc(p.id) + '">NOT IN ACCOUNT</button>' : '') + '</span></div>';
      }).join('') + '</div>' : '') +
      (canMoney && c.bill_sent_at && bal > 0 ? '<details><summary style="cursor:pointer;font-weight:700;font-size:13.5px">+ Record cash or bank money received</summary><div class="grid2" style="gap:10px;margin-top:8px">' +
        '<div class="field"><label>Amount (₱)</label><input data-r="amount" type="number" min="1" max="' + bal + '" step="1" value="' + bal + '"></div>' +
        '<div class="field"><label>How</label><select data-r="method"><option value="cash">Cash</option><option value="bank">Bank transfer</option></select></div>' +
        '<div class="field"><label>Reference (optional)</label><input data-r="ref" maxlength="60"></div><div class="field"><label>Note (optional)</label><input data-r="note" maxlength="300"></div></div>' +
        '<button type="button" class="abtn primary" data-r="save" style="margin-top:8px">RECORD PAYMENT</button></details>' : '') +
      (!canMoney && pays.some(function (p) { return p.status === 'to_confirm'; }) ? '<p style="font-size:13px;color:#6B5A45;margin:0">Someone with the Payments permission confirms bank transfers.</p>' : '');
    var g = function (k) { return box.querySelector('[data-b="' + k + '"]'); };
    function syncDown() { var t = num(g('total').value), v = g('pct').value; if (t && v !== 'x') g('down').value = Math.round(t * Number(v) / 100); }
    g('total').oninput = syncDown; g('pct').onchange = syncDown; g('down').oninput = function () { g('pct').value = 'x'; };
    g('send').onclick = function () {
      var t = num(g('total').value), d = num(g('down').value), out = g('out'), dueV = g('due').value || null;
      var bad = !t ? 'Enter the total.' : d == null ? 'Enter the down payment (0 for none).' : d > t ? 'The down payment is more than the total.' : t < c.paid_total ? 'The total can’t be less than the ' + peso(c.paid_total) + ' already paid.' : '';
      if (bad) { out.style.color = '#8A2A14'; out.textContent = bad; return; }
      if (!confirm((c.bill_sent_at ? 'Update' : 'Send') + ' the bill to ' + c.name + '?\n\nTotal ' + peso(t) + (d ? ', down payment ' + peso(d) : '') + (dueV ? ', balance due ' + phDay(dueV) : '') + '.\nIt shows on their event page and in the chat.')) return;
      this.disabled = true; var self = this;
      A.sb.rpc('catering_send_bill', { p_id: c.id, p_total: t, p_down: d, p_due: dueV, p_note: g('note').value.trim() || null }).then(function (r) {
        self.disabled = false;
        var err = r.error ? r.error.message : r.data && r.data.error ? ({ closed: 'This event is declined or cancelled.', below_paid: 'The total is less than what was already paid.', bad_due: 'Pick a due date between today and 30 days after the event.', bad_down: 'Check the down payment.', bad_total: 'Check the total.' }[r.data.error] || r.data.error) : '';
        if (err) { out.style.color = '#8A2A14'; out.textContent = err; return; }
        A.toast('Bill ' + (c.bill_sent_at ? 'updated' : 'sent') + '. Copy the customer link if they don’t have it yet.'); reload();
      });
    };
    Array.prototype.forEach.call(box.querySelectorAll('[data-ok],[data-no]'), function (b) {
      b.onclick = function () {
        var okk = !!b.dataset.ok, p = pays.filter(function (x) { return x.id === (b.dataset.ok || b.dataset.no); })[0];
        if (!confirm(okk ? 'Confirm you see ' + peso(p.amount) + (p.bank_ref ? ' (ref ' + p.bank_ref + ')' : '') + ' in the bank account?' : 'Mark this transfer as not received? The customer sees a note asking them to check with their bank.')) return;
        A.sb.rpc('catering_payment_staff', { p: { action: okk ? 'confirm' : 'reject', payment_id: p.id } }).then(function (r) {
          if (r.error || (r.data && r.data.error)) return A.toast('Could not save: ' + (r.error ? r.error.message : r.data.error), true);
          A.toast(okk ? 'Payment confirmed.' : 'Marked not received.'); reload();
        });
      };
    });
    var rs = box.querySelector('[data-r="save"]');
    if (rs) rs.onclick = function () {
      var r = function (k) { return box.querySelector('[data-r="' + k + '"]').value.trim(); }, amt = num(r('amount'));
      if (!amt) return A.toast('Enter the amount.', true);
      if (amt > bal && !confirm(peso(amt) + ' is more than the ' + peso(bal) + ' balance. Record it anyway?')) return;
      if (!confirm('Record ' + peso(amt) + ' ' + (r('method') === 'cash' ? 'cash' : 'bank transfer') + ' received from ' + c.name + '?')) return;
      A.sb.rpc('catering_payment_staff', { p: { action: 'record', inquiry_id: c.id, amount: amt, method: r('method'), bank_ref: r('ref'), note: r('note') } }).then(function (x) {
        if (x.error || (x.data && x.data.error)) return A.toast('Could not record: ' + (x.error ? x.error.message : x.data.error), true);
        A.toast('Payment recorded.'); reload();
      });
    };
  }
  var hooks = { reload: function () {} };
  function reload() { hooks.reload(); }
  /* live: new customer messages and reported transfers ring the back office */
  function watch() {
    if (watching) return; watching = true;
    A.sb.channel('catering-chat').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'catering_messages' }, function (p) {
      var m = p.new || {}; if (m.sender === 'customer') { if (A.ring) A.ring(); A.toast('💬 New catering message: ' + String(m.body || '').slice(0, 80)); if (A.note) A.note('💬 Catering message', String(m.body || '').slice(0, 120), 'catmsg-' + m.id); }
      reload();
    }).on('postgres_changes', { event: '*', schema: 'public', table: 'catering_payments' }, function (p) {
      var x = p.new || {}; if (x.status === 'to_confirm' || (x.status === 'paid' && x.method === 'hitpay')) { if (A.ring) A.ring(); A.toast(x.status === 'paid' ? '💸 Catering payment received online: ' + peso(x.amount) : '🏦 Bank transfer to confirm: ' + peso(x.amount)); }
      reload();
    }).subscribe();
  }

  window.TBBCateringAdmin = {
    // admin.js calls init once it knows who is signed in, before drawing the Catering tab
    init: function (reloadFn) {
      A = window.TBBAdmin; hooks.reload = reloadFn || hooks.reload;
      var box = $('cat-prices'); if (!box) return;
      box.hidden = !(A.can('store') || A.isOwner());
      if (!box.hidden && !box.dataset.wired) {
        box.dataset.wired = '1';
        $('cpr-addpkg').onclick = function () { $('cpr-packages').insertBefore(rowEl({ kind: 'package', unit: 'per_pax', active: true }), $('cpr-packages').firstChild); };
        $('cpr-addon').onclick = function () { $('cpr-addons').insertBefore(rowEl({ kind: 'addon', unit: 'per_event', active: true }), $('cpr-addons').firstChild); };
        ['cpr-c-pkg', 'cpr-c-pax', 'cpr-c-hrs', 'cpr-c-budget'].forEach(function (id) { $(id).addEventListener('input', calc); });
        $('cpr-c-adds').addEventListener('change', calc);
        $('cpr-pay').addEventListener('submit', settingsSave); ['cpr-cup', 'cpr-try', 'cpr-down'].forEach(function (id) { $(id).addEventListener('input', cupTry); });
        pricesLoad();
      }
      settingsLoad();
      if (A.can('customers')) watch();
    },
    loadFor: function (list) { return loadFor(list); },
    card: card
  };
})();
