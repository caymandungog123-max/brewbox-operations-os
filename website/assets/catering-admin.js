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
  var METHOD = { hitpay: 'Online', bank: 'Bank transfer', qr: 'Store QR', cash: 'Cash' };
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
  var SITE = 'https://thebrewbox.onrender.com'; // always the customer site: the event page can't load from the back office address
  function link(c) { return SITE + '/event.html?ref=' + encodeURIComponent(c.ref) + '&t=' + encodeURIComponent(c.access_token); }
  var DRAFT = {};
  var ART = { aggressive: ['Aggressive', 'Lowest price that still makes money. For winning a big or repeat client.'], normal: ['Normal', 'Standard catering margin. The everyday choice.'], protective: ['Protective', 'Highest margin. For rush orders or far venues.'] };
  var TIERS = ['aggressive', 'normal', 'protective'];
  /* Quick replies: only the team sees this list. A tap puts the words in the box, so they can be read and changed before sending. */
  function quick(c) {
    var n = String(c.name || '').split(' ')[0], d = phDay(c.event_date), ev = c.event_type || 'event', bal = Math.max((c.bill_total || 0) - (c.paid_total || 0), 0);
    return [
      ['Hello', 'Kamusta po, ' + n + '! Thank you for choosing The Brew Box for your ' + ev + '. We’re happy to help you plan it. ☕'],
      ['Planning help', 'Kamusta po, ' + n + '! Are you still planning your event? Tell us what you have in mind and we’ll help you choose the best drinks and number of cups.'],
      ['Ask details', 'May we ask a few details po? What time will your guests arrive, is the venue indoor or outdoor, and is there a power outlet near our setup area?'],
      ['Venue address', 'May we ask for the complete venue address and a nearby landmark po? It helps our team arrive early.'],
      ['Flavors & sizes', 'Would you like to keep the same flavors and sizes, or change the mix po? We can adjust it for you.'],
      ['Theme', 'Do you have a color or theme for your event po? We’d love our coffee bar to match it.']
    ].concat(c.bill_sent_at ? [
      ['Bill is ready', 'Your bill is ready po on this page. Total is ' + peso(c.bill_total) + (c.bill_down ? ', and the down payment is ' + peso(c.bill_down) + ' to reserve ' + d : '') + '. After paying, please add your receipt here so we can confirm it right away.'],
      ['Down payment reminder', 'Hello po, ' + n + '! A gentle reminder that your date is reserved once your down payment is confirmed. Let us know if you need any help with it. Salamat po!'],
      ['Balance reminder', 'Hello po, ' + n + '! Your balance is ' + peso(bal) + (c.bill_due ? ', due on ' + phDay(c.bill_due) : '') + '. You can pay it on this page. Salamat po!']
    ] : []).concat([
      ['Checking payment', 'Salamat po! We received your message and we’re checking your payment now. We’ll confirm it here shortly.'],
      ['Final check', 'Excited na po kami for your ' + ev + ' on ' + d + '! May we confirm the final number of cups, the flavors, and the start time?'],
      ['One moment', 'Salamat po for your message. Please give us a few minutes while we check this for you.'],
      ['Thank you', 'Maraming salamat po, ' + n + '! It was an honor to be part of your ' + ev + '. We hope to serve you again soon. ☕']
    ]);
  }
  /* Receipt pictures: a small photo on each payment, tap it for the full size. Links are private (signed, 10 minutes) and kept for 8 minutes so a redraw doesn't ask again. */
  var RURL = {};
  function rthumb(p, big) {
    var w = big ? 80 : 72;
    return '<button type="button" class="abtn" data-rc="' + esc(p.id) + '" title="Open the receipt" aria-label="Open the receipt for ' + esc(peso(p.amount)) + '" style="padding:4px 10px 4px 4px;gap:8px;display:inline-flex;align-items:center;min-height:0;border-radius:14px">' +
      '<img data-rp="' + esc(p.receipt_path) + '" alt="" style="width:' + w + 'px;height:' + w + 'px;object-fit:cover;object-position:top;border-radius:10px;background:#EFE6D3;display:block"><span style="font-size:11px;line-height:1.2;text-align:left">🧾 RECEIPT<br><span style="font-weight:600;opacity:.75">TAP TO VIEW</span></span></button>';
  }
  function signed(paths) {
    var now = Date.now(), need = paths.filter(function (x, i) { return paths.indexOf(x) === i && !(RURL[x] && RURL[x].t > now); });
    if (!need.length) return Promise.resolve();
    return A.sb.storage.from('receipts').createSignedUrls(need, 600).then(function (r) {
      (r.data || []).forEach(function (d) { if (d && d.signedUrl && d.path) RURL[d.path] = { u: d.signedUrl, t: now + 48e4 }; });
    }, function () {});
  }
  function fillThumbs(box) {
    var imgs = Array.prototype.slice.call(box.querySelectorAll('img[data-rp]')); if (!imgs.length) return;
    signed(imgs.map(function (i) { return i.dataset.rp; })).then(function () {
      imgs.forEach(function (i) { var x = RURL[i.dataset.rp]; i.onerror = function () { i.style.display = 'none'; }; if (x) i.src = x.u; else i.style.display = 'none'; });
    });
  }
  function receipt(path, title) {
    var x = RURL[path];
    (x && x.t > Date.now() ? Promise.resolve({ data: { signedUrl: x.u } }) : A.sb.storage.from('receipts').createSignedUrl(path, 600)).then(function (r) {
      if (r.error) return A.toast('Could not open the receipt: ' + r.error.message, true);
      var o = document.createElement('div'); o.setAttribute('role', 'dialog'); o.setAttribute('aria-label', 'Receipt'); o.style.cssText = 'position:fixed;inset:0;z-index:200;background:rgba(16,32,10,.86);display:flex;flex-direction:column;align-items:center;gap:12px;padding:18px;overflow:auto';
      o.innerHTML = '<div style="color:#F5EEDF;font-weight:700">' + esc(title) + '</div><img alt="Payment receipt" src="' + esc(r.data.signedUrl) + '" style="max-width:min(560px,100%);border-radius:14px;background:#fff"><button type="button" class="abtn">CLOSE</button>';
      function shut() { o.remove(); document.removeEventListener('keydown', k); } function k(e) { if (e.key === 'Escape') shut(); }
      o.onclick = function (e) { if (e.target.tagName !== 'IMG') shut(); }; document.addEventListener('keydown', k); document.body.appendChild(o); o.querySelector('button').focus();
    });
  }
  function settle(p, okk) {
    if (!confirm(okk ? 'Confirm you see ' + peso(p.amount) + (p.bank_ref ? ' (ref ' + p.bank_ref + ')' : '') + ' in your account? The customer is told right away that the payment is confirmed.' : 'Mark this payment as not received? The customer sees a note asking them to check with their bank.')) return;
    A.sb.rpc('catering_payment_staff', { p: { action: okk ? 'confirm' : 'reject', payment_id: p.id } }).then(function (r) {
      if (r.error || (r.data && r.data.error)) return A.toast('Could not save: ' + (r.error ? r.error.message : r.data.error), true);
      A.toast(okk ? 'Payment confirmed. The customer has been told.' : 'Marked not received.'); reload();
    });
  }
  function bankOk() { return !!(ST.bank && ST.bank.account_no); }

  /* ================= price book ================= */
  function pricesLoad() {
    return A.sb.from('catering_prices').select('*').order('kind').order('sort').order('name').then(function (r) {
      if (r.error) { $('cpr-err').textContent = r.error.message; return; }
      PRICES = r.data || []; pricesDraw(); calcFill();
    });
  }
  function settingsLoad() {
    return A.sb.from('catering_settings').select('down_pct,balance_days,bank,pay_online,show_prices,price_note,cup_price,cup_sets,auto_bill,pay_qr').eq('id', 1).single().then(function (r) {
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
    SETS = (Array.isArray(ST.cup_sets) && ST.cup_sets.length ? ST.cup_sets : [{ sizes: [], price: ST.cup_price }]).map(function (x) { return { sizes: (x.sizes || []).slice(), price: x.price == null ? null : Number(x.price) }; }); $('cpr-auto').checked = !!ST.auto_bill; $('cpr-qr').checked = !!ST.pay_qr;
    $('cpr-online').checked = !!ST.pay_online; $('cpr-show').checked = ST.show_prices !== false; $('cpr-pnote').value = ST.price_note || '';
    Array.prototype.forEach.call($('cpr-pay').querySelectorAll('input,textarea,button'), function (x) { x.disabled = !own && x.id !== 'cpr-show' && x.id !== 'cpr-pnote'; });
    setsDraw();
    $('cpr-pay-who').textContent = own ? '' : 'Only the Owner can change the down payment, bank account and online payments.';
  }
  /* Price per cup by size: each box has its own sizes and price. The sizes a customer picks decide which box is used. */
  var SETS = [];
  function sizeLabels() { var l = AP ? AP.sizes.filter(function (z) { return z.active; }).map(function (z) { return z.label; }) : []; SETS.forEach(function (x) { if (!AP) x.sizes.forEach(function (z) { if (l.indexOf(z) < 0) l.push(z); }); }); return l; }
  function setsDraw() {
    var box = $('cpr-sets'), own = A.isOwner(), labels = sizeLabels(); box.innerHTML = '';
    SETS.forEach(function (x, i) {
      var d = document.createElement('div'); d.className = 'cset';
      d.innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><strong style="font-size:16px">☕ ' + esc(x.sizes.length ? x.sizes.join(' + ') : 'Pick the sizes') + '</strong><span style="display:flex;gap:6px"><button type="button" class="abtn" data-dup>DUPLICATE</button>' + (SETS.length > 1 ? '<button type="button" class="abtn ghost" data-del aria-label="Remove this price">✕</button>' : '') + '</span></div>' +
        '<div class="cset-z" role="group" aria-label="Sizes for this price">' + labels.map(function (l) { return '<button type="button" data-z="' + esc(l) + '" aria-pressed="' + (x.sizes.indexOf(l) > -1) + '">' + esc(l) + '</button>'; }).join('') + '</div>' +
        '<div class="grid2" style="gap:10px"><div class="field"><label for="cset-p' + i + '">Price per cup (₱), any flavor</label><input id="cset-p' + i + '" data-p type="number" min="1" step="1" inputmode="numeric" placeholder="' + (i && SETS[0].price ? 'not set, using ' + SETS[0].price : 'e.g. 175') + '" value="' + esc(x.price == null ? '' : x.price) + '"></div><div class="field"><label for="cset-n' + i + '">Try it: number of cups</label><input id="cset-n' + i + '" data-n type="number" min="1" step="1" inputmode="numeric" value="' + esc(x.n || 50) + '"></div></div><div data-out style="font-size:14.5px" aria-live="polite"></div>';
      function out() { // what the customer will see
        var p = x.price || (i ? SETS[0].price : null), n = x.n || 50, dn = num($('cpr-down').value), t = p ? p * n : 0, w = Math.round(t * (dn == null ? 50 : dn) / 100);
        d.querySelector('[data-out]').innerHTML = !p ? 'No price yet: customers wait for your quote.' : '<strong>' + n + ' cups × ' + peso(p) + ' = ' + peso(t) + '</strong> · down payment ' + peso(w) + ' · balance ' + peso(t - w) + (x.price ? '' : '<br><span style="color:#8A2A14;font-weight:700">Type this price. Until then it uses the first one.</span>');
      }
      x.out = out;
      d.querySelector('[data-p]').oninput = function () { x.price = num(this.value); SETS.forEach(function (y) { y.out(); }); };
      d.querySelector('[data-n]').oninput = function () { x.n = num(this.value) || 0; out(); };
      Array.prototype.forEach.call(d.querySelectorAll('[data-z]'), function (b) { b.onclick = function () { var z = b.dataset.z, k = x.sizes.indexOf(z); if (k > -1) x.sizes.splice(k, 1); else x.sizes = labels.filter(function (l) { return l === z || x.sizes.indexOf(l) > -1; }); setsDraw(); }; });
      d.querySelector('[data-dup]').onclick = function () { if (SETS.length >= 12) return; SETS.splice(i + 1, 0, { sizes: x.sizes.slice(), price: x.price, n: x.n }); setsDraw(); };
      if (d.querySelector('[data-del]')) d.querySelector('[data-del]').onclick = function () { SETS.splice(i, 1); setsDraw(); };
      box.appendChild(d); out();
      if (!own) Array.prototype.forEach.call(d.querySelectorAll('input,button'), function (y) { y.disabled = true; });
    });
    var miss = AP ? labels.filter(function (l) { return !SETS.some(function (x) { return x.sizes.indexOf(l) > -1; }); }) : [];
    $('cpr-sets-note').textContent = miss.length ? miss.join(', ') + (miss.length > 1 ? ' aren’t' : ' isn’t') + ' in any box, so the first price is used.' : '';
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
      var cup = SETS[0].price || null;
      if (SETS.length > 1 && !cup) { out.style.color = '#8A2A14'; out.textContent = 'Add the price of the first box.'; return; }
      if (SETS.length > 1 && SETS.some(function (x) { return !x.sizes.length; })) { out.style.color = '#8A2A14'; out.textContent = 'Pick the sizes for every price.'; return; }
      if (SETS.map(function (x) { return x.sizes.join(); }).some(function (k, i, l) { return l.indexOf(k) !== i; })) { out.style.color = '#8A2A14'; out.textContent = 'Two prices have the same sizes. Change the sizes of one, or remove it.'; return; }
      if (SETS.some(function (x) { return x.price != null && (x.price < 1 || x.price > 100000 || x.price % 1); })) { out.style.color = '#8A2A14'; out.textContent = 'Enter the price per cup in pesos, or leave it blank.'; return; }
      if ($('cpr-auto').checked && !cup) { out.style.color = '#8A2A14'; out.textContent = 'Add the price per cup first, so the bill can be made automatically.'; return; }
      patch.cup_price = cup; patch.cup_sets = SETS.map(function (x) { return { sizes: x.sizes, price: x.price || null }; }); patch.auto_bill = $('cpr-auto').checked; patch.pay_qr = $('cpr-qr').checked;
      patch.down_pct = down; patch.balance_days = Math.min(days == null ? 3 : days, 60); patch.bank = bank; patch.pay_online = $('cpr-online').checked;
      if (patch.pay_online && !ST.pay_online && !confirm('Turn on online payments for catering? Customers can then pay their bill online (PayMongo, or HitPay) from their event page. PayMongo must be on in LIVE mode under Payments.')) return;
    }
    A.sb.from('catering_settings').update(patch).eq('id', 1).select('down_pct,balance_days,bank,pay_online,show_prices,price_note,cup_price,cup_sets,auto_bill,pay_qr').single().then(function (r) {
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
      (q && q.cups ? '<div style="display:flex;justify-content:space-between;gap:8px"><strong>Automatic price' + (c.price_mode && ART[c.price_mode] ? ' · ' + ART[c.price_mode][0] : '') + '</strong><strong>' + peso(c.estimate_total) + '</strong></div>' + (q.lines || []).map(function (l) { return '<div style="display:flex;justify-content:space-between;gap:8px;color:#4A3B2C"><span>' + esc(l.label) + (l.unit === 'travel' ? (l.km != null ? ' (' + esc(l.km) + ' km)' : '') : ' × ' + esc(l.qty) + ' @ ' + peso(l.each)) + '</span><span>' + (l.free ? 'free' : l.amount == null ? '<b style="color:#8A2A14">add the fee</b>' : peso(l.amount)) + '</span></div>'; }).join('') : q ? '<div><strong>Website estimate ' + peso(c.estimate_total) + '</strong> · ' + esc(q.package) + ' · ' + esc(q.pax) + (c.cup_price ? ' cups' : ' guests') + (q.hours ? ' · ' + esc(q.hours) + ' hrs' : '') + '</div>' +
        '<div style="color:#6B5A45">' + (q.lines || []).map(function (l) { return esc(l.label) + ' ' + peso(l.amount); }).join(' · ') + '</div>' : '') +
      (c.budget ? '<div>Customer’s budget: <strong>' + peso(c.budget) + '</strong>' + (q && q.budget_pax != null ? ' — covers up to ' + esc(q.budget_pax) + ' guests on this package' : '') + '</div>' : '') + '</div>';
  }
  // a price typed on the card that the customer can't see yet
  function unsent(c) { return c.quote_amount > 0 && Math.round(c.quote_amount) !== c.bill_total && ['declined', 'cancelled', 'completed'].indexOf(c.status) < 0; }
  // Sends one price as the customer's bill (usual down payment and due date). Resolves true when it was sent.
  function sendPrice(c) {
    var t = Math.round(c.quote_amount), pct = ST.down_pct == null ? 50 : ST.down_pct, d = c.bill_total && c.bill_down != null ? Math.round(t * c.bill_down / c.bill_total) : Math.round(t * pct / 100);
    var due = c.bill_due || (c.event_date ? addDays(c.event_date, -(ST.balance_days == null ? 3 : ST.balance_days)) : null); if (due && due < today()) due = today();
    if (c.slot_state === 'waiting') { A.toast('Saved. Decide on the time slot first, then the customer can get the price.', true); return Promise.resolve(false); }
    if (t < c.paid_total) { A.toast('That is less than the ' + peso(c.paid_total) + ' already paid, so it was not sent.', true); return Promise.resolve(false); }
    if (!confirm('Send this price to ' + c.name + ' now?\n\nTotal ' + peso(t) + (d ? ', down payment ' + peso(d) : '') + (due ? ', balance due ' + phDay(due) : '') + '.\nIt shows on their event page right away. To change the down payment or date, tap Cancel and use the bill button.')) return Promise.resolve(false);
    return A.sb.rpc('catering_send_bill', { p_id: c.id, p_total: t, p_down: d, p_due: due, p_note: c.bill_note || null }).then(function (r) {
      var e = r.error ? r.error.message : r.data && r.data.error; if (e) { A.toast('The price was not sent: ' + e, true); return false; }
      A.toast('Sent. ' + String(c.name || '').split(' ')[0] + ' sees it on the event page now.'); reload(); return true;
    });
  }
  function linkMsg(c) { return 'Hi ' + String(c.name || '').split(' ')[0] + '! This is The Brew Box. Your ' + (c.event_type || 'event') + ' page is ready: see ' + (c.bill_sent_at ? 'your bill, ' : '') + 'our updates and chat with us here: ' + link(c); }
  // called by admin.js for every inquiry card it draws
  function card(el, c) {
    var top = document.createElement('div'); top.style.cssText = 'display:flex;flex-direction:column;gap:8px';
    var un = unread(c), tc = toConfirm(c);
    top.innerHTML = (c.slot_state === 'waiting' && ['declined', 'cancelled', 'completed'].indexOf(c.status) < 0 ? '<div style="background:#F4E2C4;color:#5B3A24;border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:8px"><strong>⏳ Waiting for your decision</strong><span style="font-size:13.5px">Another booking already holds this time. The customer asked to wait and can’t pay until you decide.</span><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="abtn primary" data-x="take">WE CAN TAKE IT</button><button type="button" class="abtn ghost" data-x="skip">WE CAN’T</button></div></div>' : '') + estimateHtml(c) + '<div>' + moneyLine(c) + (tc ? ' <span class="pill wait">' + tc + ' PAYMENT' + (tc > 1 ? 'S' : '') + ' TO CONFIRM</span>' : '') + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="abtn" data-x="chat">💬 CHAT' + (un ? ' <span class="pill st-new" style="padding:1px 7px;margin-left:4px">' + un + ' NEW</span>' : '') + '</button>' +
      '<button type="button" class="abtn" data-x="bill">🧾 ' + (c.bill_sent_at ? 'BILL &amp; PAYMENTS' : 'MAKE THE BILL') + '</button>' +
      '<button type="button" class="abtn ghost" data-x="link">🔗 COPY CUSTOMER LINK</button>' +
      (c.phone ? '<a class="abtn ghost" style="text-decoration:none;display:inline-flex;align-items:center" href="sms:' + esc(c.phone) + '?body=' + encodeURIComponent(linkMsg(c)) + '">📱 TEXT THE LINK</a>' : '') +
      (c.email ? '<a class="abtn ghost" style="text-decoration:none;display:inline-flex;align-items:center" target="_blank" rel="noopener" href="mailto:' + esc(c.email) + '?subject=' + encodeURIComponent('Your Brew Box event ' + c.ref) + '&body=' + encodeURIComponent(linkMsg(c)) + '">✉ EMAIL THE LINK</a>' : '') + '</div>' +
      (unsent(c) ? '<div style="background:#F4E2C4;color:#5B3A24;border-radius:14px;padding:10px 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:13.5px"><span style="flex:1 1 180px"><strong>The customer can’t see ' + peso(c.quote_amount) + ' yet.</strong></span><button type="button" class="abtn primary" data-x="price">SEND THIS PRICE</button></div>' : '') +
      '<div data-p="chat" class="ochat"' + (OPEN[c.id] === 'chat' ? '' : ' hidden') + '></div><div data-p="bill"' + (OPEN[c.id] === 'bill' ? '' : ' hidden') + ' style="border-top:1px solid #EFE6D3;padding-top:10px;display:flex;flex-direction:column;gap:10px"></div>';
    var anchor = el.querySelector('.grid2'); el.insertBefore(top, anchor);
    var sp = top.querySelector('[data-x="price"]'); if (sp) sp.onclick = function () { sendPrice(c); };
    top.querySelector('[data-x="link"]').onclick = function () {
      var u = link(c);
      (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { A.toast('Customer link copied. Send it by text or Messenger — it opens their event page with the chat and bill.'); })
        .catch(function () { prompt('Copy this link for the customer:', u); });
    };
    ['take', 'skip'].forEach(function (k) {
      var b = top.querySelector('[data-x="' + k + '"]'); if (b) b.onclick = function () {
        if (!confirm(k === 'take' ? 'Take this event too? ' + c.name + ' gets the good news and the bill right away.' : 'Tell ' + c.name + ' we can’t take this time? They can still message you for another date.')) return;
        A.sb.rpc('catering_slot_staff', { p_id: c.id, p_ok: k === 'take' }).then(function (r) { if (r.error || (r.data && r.data.error)) return A.toast('Could not save: ' + (r.error ? r.error.message : 'already decided'), true); A.toast(k === 'take' ? 'Approved. The customer has been told.' : 'Done. The customer has been told.'); reload(); });
      };
    });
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
    var list = MSGS[c.id] || [], canMoney = A.can('payments') || A.isOwner(), wait = (PAYS[c.id] || []).filter(function (p) { return p.status === 'to_confirm'; }), QR = quick(c);
    box.innerHTML = '<div class="msgs">' + (list.length ? list.map(function (m) {
      if (m.sender === 'system') return '<div style="align-self:center;max-width:95%;text-align:center;font-size:12.5px;color:#4A3B2C;background:#EFE6D3;border-radius:12px;padding:6px 10px">' + esc(m.body) + '<div style="font-size:11px;opacity:.65">' + esc(when(m.created_at)) + '</div></div>';
      return '<div class="m ' + (m.sender === 'customer' ? 'c' : 's') + '">' + esc(m.body) + '<div style="font-size:11px;opacity:.65;text-align:right">' + esc(when(m.created_at)) + '</div></div>';
    }).join('') : '<span style="color:#6B5A45;font-size:13px">No messages yet. Write to ' + esc(String(c.name || '').split(' ')[0]) + ' — they read and answer on their event page (copy the customer link and send it to them).</span>') + '</div>' +
      wait.map(function (p) { return '<div style="background:#F4E2C4;border-radius:14px;padding:10px 12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:13.5px"><span style="flex:1 1 150px"><strong>' + peso(p.amount) + '</strong> ' + esc(METHOD[p.method] || p.method) + (p.bank_ref ? ' · ref ' + esc(p.bank_ref) : '') + '</span>' + (p.receipt_path ? rthumb(p, true) : '') + (canMoney ? '<button type="button" class="abtn primary" data-ok="' + esc(p.id) + '">CONFIRM</button><button type="button" class="abtn ghost" data-no="' + esc(p.id) + '">NOT RECEIVED</button>' : '<span>Someone with the Payments permission confirms it.</span>') + '</div>'; }).join('') +
      '<details' + (OPEN['q' + c.id] ? ' open' : '') + '><summary style="cursor:pointer;font-weight:700;font-size:13.5px">⚡ Quick replies</summary><div class="qr-g">' + QR.map(function (q, i) { return '<button type="button" data-q="' + i + '" title="' + esc(q[1]) + '">' + esc(q[0]) + '</button>'; }).join('') + '</div></details>' +
      '<form style="display:flex;gap:6px;align-items:flex-end"><textarea maxlength="1000" rows="3" placeholder="Reply to ' + esc(String(c.name || '').split(' ')[0]) + '…" style="flex:1;min-height:46px;border:1px solid #CDBF9F;border-radius:16px;padding:10px 14px;font:inherit;resize:vertical"></textarea><button class="abtn primary" type="submit">SEND</button></form>';
    var msgs = box.querySelector('.msgs'); msgs.scrollTop = msgs.scrollHeight;
    var un = list.filter(function (m) { return m.sender === 'customer' && !m.read_by_store_at; });
    if (un.length) A.sb.from('catering_messages').update({ read_by_store_at: new Date().toISOString() }).eq('inquiry_id', c.id).eq('sender', 'customer').is('read_by_store_at', null)
      .then(function () { un.forEach(function (m) { m.read_by_store_at = new Date().toISOString(); }); });
    var ta = box.querySelector('textarea'); ta.value = DRAFT[c.id] || ''; ta.oninput = function () { DRAFT[c.id] = ta.value; };
    ta.onkeydown = function (e) { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); box.querySelector('form').requestSubmit(); } };
    box.querySelector('details').ontoggle = function () { OPEN['q' + c.id] = this.open; };
    Array.prototype.forEach.call(box.querySelectorAll('[data-q]'), function (b) { b.onclick = function () { ta.value = DRAFT[c.id] = QR[+b.dataset.q][1]; ta.focus(); }; });
    fillThumbs(box);
    Array.prototype.forEach.call(box.querySelectorAll('[data-rc],[data-ok],[data-no]'), function (b) { var id = b.dataset.rc || b.dataset.ok || b.dataset.no, p = wait.filter(function (x) { return x.id === id; })[0]; b.onclick = function () { if (b.dataset.rc) receipt(p.receipt_path, peso(p.amount) + ' · ' + c.name); else settle(p, !!b.dataset.ok); }; });
    box.querySelector('form').onsubmit = function (e) {
      e.preventDefault();
      var body = ta.value.trim(), b = box.querySelector('form button'); if (!body) return;
      b.disabled = true;
      A.sb.auth.getUser().then(function (u) { return A.sb.from('catering_messages').insert({ inquiry_id: c.id, sender: 'store', staff_id: u.data.user.id, body: body }).select().single(); })
        .then(function (r) { b.disabled = false; if (r.error) return A.toast('Could not send: ' + r.error.message, true); DRAFT[c.id] = ''; if (!(MSGS[c.id] = MSGS[c.id] || []).some(function (m) { return m.id === r.data.id; })) MSGS[c.id].push(r.data); chat(box, c); });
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
      (c.package_id ? '' : '<div data-b="tiers"></div>') +
      '<div class="grid2" style="gap:10px">' +
      '<div class="field"><label>Total for the event (₱)</label><input data-b="total" type="number" min="1" step="1" inputmode="numeric" value="' + esc(total) + '"></div>' +
      '<div class="field"><label>Down payment</label><div style="display:flex;gap:6px"><select data-b="pct" style="width:96px">' + [0, 20, 30, 50, 100].concat([pct]).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return a - b; }).map(function (v) { return '<option value="' + v + '"' + (total && Math.round(total * v / 100) === down ? ' selected' : '') + '>' + v + '%</option>'; }).join('') + '<option value="x"' + (total && [0, 20, 30, 50, 100, pct].every(function (v) { return Math.round(total * v / 100) !== down; }) ? ' selected' : '') + '>other</option></select><input data-b="down" type="number" min="0" step="1" inputmode="numeric" value="' + esc(down) + '" style="flex:1"></div></div>' +
      '<div class="field"><label>Balance due by</label><input data-b="due" type="date" value="' + esc(due) + '" min="' + today() + '"' + (c.event_date ? ' max="' + esc(addDays(c.event_date, 30)) + '"' : '') + '></div>' +
      '</div>' +
      '<div class="field"><label>Note on the bill (optional, the customer sees it)</label><input data-b="note" maxlength="600" value="' + esc(c.bill_note || '') + '" placeholder="e.g. Includes oat milk for 20 cups. Travel fee waived."></div>' +
      '<div style="font-size:13px;color:#4A3B2C;background:#FBF8F2;border-radius:12px;padding:8px 12px">' + (bankOk() ? 'Bank transfer details on the bill: <strong>' + esc(ST.bank.bank) + ' · ' + esc(ST.bank.account_name) + ' · ' + esc(ST.bank.account_no) + '</strong>' : '⚠ No bank details yet — the Owner adds them under “Catering prices → Payment settings”. Customers can still pay with ' + (ST.pay_qr ? 'the store QR.' : 'other methods you turn on.')) +
      (ST.pay_online ? ' · Online payment is <strong>ON</strong>.' : ' · Online payment is <strong>OFF</strong>.') + '</div>' +
      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button type="button" class="abtn primary" data-b="send"' + (canBill ? '' : ' disabled') + '>' + (c.bill_sent_at ? 'UPDATE THE BILL' : 'SEND BILL TO CUSTOMER') + '</button><span data-b="out" style="font-size:13px;font-weight:600"></span></div>' +
      (pays.length ? '<div><strong style="font-size:14px">Payments</strong>' + pays.map(function (p) {
        return '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;border-top:1px solid #EFE6D3;padding:8px 0;font-size:13.5px"><span><strong>' + peso(p.amount) + '</strong> · ' + esc(KIND[p.kind] || p.kind) + ' · ' + esc(METHOD[p.method] || p.method) + (p.paid_with ? ' (' + esc(p.paid_with) + ')' : '') + (p.bank_ref ? ' · ref ' + esc(p.bank_ref) : '') + (p.is_test ? ' <span class="pill wait">TEST — not counted</span>' : '') + '<br><span style="color:#6B5A45">' + esc(p.ref) + ' · ' + esc(when(p.paid_at || p.created_at)) + (p.note ? ' · ' + esc(p.note) : '') + '</span></span>' +
          '<span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><span class="pill ' + (STONE[p.status] || '') + '">' + esc(STEXT[p.status] || p.status).toUpperCase() + '</span>' +
          (p.receipt_path ? rthumb(p) : '') + (p.status === 'to_confirm' && canMoney ? '<button type="button" class="abtn primary" data-ok="' + esc(p.id) + '">RECEIVED</button><button type="button" class="abtn ghost" data-no="' + esc(p.id) + '">NOT IN ACCOUNT</button>' : '') + '</span></div>';
      }).join('') + '</div>' : '') +
      (canMoney && c.bill_sent_at && bal > 0 ? '<details><summary style="cursor:pointer;font-weight:700;font-size:13.5px">+ Record cash or bank money received</summary><div class="grid2" style="gap:10px;margin-top:8px">' +
        '<div class="field"><label>Amount (₱)</label><input data-r="amount" type="number" min="1" max="' + bal + '" step="1" value="' + bal + '"></div>' +
        '<div class="field"><label>How</label><select data-r="method"><option value="cash">Cash</option><option value="bank">Bank transfer</option></select></div>' +
        '<div class="field"><label>Reference (optional)</label><input data-r="ref" maxlength="60"></div><div class="field"><label>Note (optional)</label><input data-r="note" maxlength="300"></div></div>' +
        '<button type="button" class="abtn primary" data-r="save" style="margin-top:8px">RECORD PAYMENT</button></details>' : '') +
      (!canMoney && pays.some(function (p) { return p.status === 'to_confirm'; }) ? '<p style="font-size:13px;color:#6B5A45;margin:0">Someone with the Payments permission confirms bank transfers.</p>' : '');
    var g = function (k) { return box.querySelector('[data-b="' + k + '"]'); };
    function syncDown() { var t = num(g('total').value), v = g('pct').value; if (t && v !== 'x') g('down').value = Math.round(t * Number(v) / 100); }
    var tb = g('tiers');
    if (tb && canBill && ['declined', 'cancelled'].indexOf(c.status) < 0) A.sb.rpc('catering_reprice', { p_id: c.id }).then(function (r) {
      var x = r.data; if (r.error || !x || !x.totals || !x.totals.normal || (AP && AP.mode === 'cup')) return; // ERP prices are on hold
      tb.innerHTML = '<div style="font-size:13px;font-weight:700;margin-bottom:6px">Price it: tap one to use it on the bill</div><div class="tiers">' + TIERS.map(function (k) { return '<button type="button" data-t="' + k + '" aria-pressed="' + (x.mode === k) + '" title="' + esc(ART[k][1]) + '"><span>' + ART[k][0] + '</span><strong>' + peso(x.totals[k]) + '</strong></button>'; }).join('') + '</div>' +
        (x.travel && !x.travel.free && x.travel.fee == null ? '<div style="font-size:13px;color:#8A2A14;margin-top:6px">Travel to ' + esc(x.travel.place) + (x.travel.km != null ? ' (' + esc(x.travel.km) + ' km)' : '') + ' isn’t in these totals. Set the travel charge under “ERP prices, sizes and travel”, or add it to the total below.</div>' : '');
      Array.prototype.forEach.call(tb.querySelectorAll('[data-t]'), function (b) { b.onclick = function () {
        if (!confirm('Use the ' + ART[b.dataset.t][0] + ' price for ' + c.name + '?\n\nTotal ' + peso(x.totals[b.dataset.t]) + '. The customer’s bill updates right away.')) return;
        A.sb.rpc('catering_reprice', { p_id: c.id, p_mode: b.dataset.t }).then(function (z) { var e = z.error ? z.error.message : z.data && z.data.error; if (e) return A.toast(e === 'below_paid' ? 'That is less than what the customer already paid.' : e === 'slot_wait' ? 'Decide on the time slot first.' : 'Could not change the price: ' + e, true); A.toast('Bill updated.'); reload(); });
      }; });
    });
    fillThumbs(box);
    Array.prototype.forEach.call(box.querySelectorAll('[data-rc]'), function (b) { b.onclick = function () { var p = pays.filter(function (x) { return x.id === b.dataset.rc; })[0]; receipt(p.receipt_path, peso(p.amount) + ' · ' + c.name); }; });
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
    Array.prototype.forEach.call(box.querySelectorAll('[data-ok],[data-no]'), function (b) { b.onclick = function () { settle(pays.filter(function (x) { return x.id === (b.dataset.ok || b.dataset.no); })[0], !!b.dataset.ok); }; });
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
  /* ================= automatic price: the ERP's three margins, cup sizes, travel ================= */
  var AP = null;
  function autoLoad() { return A.sb.rpc('catering_pricing_admin').then(function (r) { if (r.error) { $('cau-msg').textContent = 'Could not load: ' + r.error.message; return; } var k = JSON.stringify(r.data.sizes), ch = AP && JSON.stringify(AP.sizes) !== k; var first = !AP; AP = r.data; autoDraw(); if (ST && (ch || first)) setsDraw(); if (ch) window.dispatchEvent(new Event('tbb-cat-sizes')); }); }
  window.addEventListener('tbb-cat-saved', function () { if (AP) autoLoad(); });
  function autoInit() {
    var box = $('cat-auto'); if (!box) return; box.hidden = !(A.can('store') || A.isOwner()); if (box.hidden) return;
    if (!box.dataset.wired) {
      box.dataset.wired = '1';
      $('cau-margins').addEventListener('submit', function (e) { e.preventDefault(); var p = {}; TIERS.forEach(function (k) { var v = $('cau-m-' + k).value.trim(), erp = AP.erp_margins && AP.erp_margins[k]; p['m_' + k] = v === '' || (erp != null && Number(v) === Number(erp)) ? null : Number(v); }); autoSave(p, 'Margins saved.'); });
      $('cau-travel').addEventListener('submit', function (e) {
        e.preventDefault(); var bands = [], bad = false;
        Array.prototype.forEach.call($('cau-bands').children, function (r) { var k = r.querySelector('[data-k]').value.trim(), f = r.querySelector('[data-f]').value.trim(); if (!k && !f) return; if (!(Number(k) > 0) || f === '' || !(Number(f) >= 0)) bad = true; else bands.push({ km: Number(k), fee: Math.round(Number(f)) }); });
        if (bad) return A.toast('Each distance step needs the km and the fee.', true);
        bands.sort(function (x, y) { return x.km - y.km; });
        autoSave({ free_km: Number($('cau-free').value) || 0, travel_base: num($('cau-base').value), per_km: num($('cau-km').value), slot_hours: Number($('cau-slot').value) || 3, bands: bands }, 'Travel charge saved.');
      });
      $('cau-addband').onclick = function () { $('cau-bands').appendChild(bandEl({})); };
      $('cau-try').addEventListener('change', tryTravel);
      $('cau-size-form').addEventListener('submit', function (e) {
        e.preventDefault(); var l = $('cau-size').value.trim(), like = $('cau-like').value, x = Number($('cau-extra').value) || 0; if (!l) return A.toast('Type the size, e.g. Iced 22 oz.', true);
        A.sb.from('catering_sizes').insert({ label: l, like_label: like || null, extra_cost: x, sort: 1 + Math.max.apply(null, [0].concat(AP.sizes.map(function (z) { return z.sort; }))) }).then(function (r) { if (r.error) return A.toast(/duplicate/.test(r.error.message) ? 'That size is already here.' : r.error.message, true); $('cau-size').value = ''; $('cau-extra').value = ''; A.toast('Size added. Customers can pick it now.'); autoLoad(); });
      });
    }
    return autoLoad();
  }
  function autoSave(p, ok) { A.sb.from('catering_pricing').update(p).eq('id', 1).select('id').then(function (r) { if (r.error || !r.data.length) return A.toast('Could not save: ' + (r.error ? r.error.message : 'only the Owner can change this'), true); A.toast(ok); autoLoad(); }); }
  function bandEl(b) {
    var d = document.createElement('div'); d.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:14px';
    d.innerHTML = 'Up to <input data-k type="number" min="1" step="1" inputmode="numeric" aria-label="Up to how many km" value="' + esc(b.km == null ? '' : b.km) + '"> km <span>→ ₱</span><input data-f type="number" min="0" step="1" inputmode="numeric" aria-label="Fee in pesos" value="' + esc(b.fee == null ? '' : b.fee) + '"><button type="button" class="abtn ghost" aria-label="Remove this step">✕</button>';
    d.querySelector('button').onclick = function () { d.remove(); }; return d;
  }
  function tryTravel() {
    var v = $('cau-try').value.trim(), out = $('cau-try-out'); if (!v) { out.textContent = ''; return; }
    A.sb.rpc('catering_travel_try', { p_city: v }).then(function (r) { var t = r.data; out.innerHTML = r.error ? esc(r.error.message) : '<strong>' + esc(t.place) + '</strong>' + (t.km != null ? ' · ' + esc(t.km) + ' km' : ' · distance not known, your team confirms') + ' · <strong>' + (t.free ? 'FREE' : t.fee == null ? 'no fee set yet' : peso(t.fee)) + '</strong>'; });
  }
  function autoDraw() {
    var own = A.isOwner(), on = AP.mode, g = AP.grid || [], miss = g.filter(function (x) { return x.normal == null; }).length;
    $('cau-msg').innerHTML = AP.erp_at ? '<span class="pill ok">SYNCED WITH THE ERP</span> ' + esc(when(AP.erp_at)) + (miss ? ' · <strong style="color:#8A2A14">' + miss + ' without a cost</strong>' + (on === 'cup' ? '' : ', using your own price for now') : '') : '<span class="pill wait">WAITING FOR THE ERP</span> The costs haven’t arrived yet.';
    if (on === 'cup') $('cau-msg').innerHTML = '<strong>On hold, for your review only.</strong> New bills use your prices in Payment settings.<br>' + $('cau-msg').innerHTML;
    $('cau-modes').innerHTML = TIERS.map(function (k) {
      return '<button type="button" data-m="' + k + '" aria-pressed="' + (on === k) + '"' + (own ? '' : ' disabled') + '><span>' + ART[k][0] + '</span><strong>' + esc(+Number(AP.margins[k]).toFixed(2)) + '%</strong><small>' + ART[k][1] + '</small></button>';
    }).join('') + '<button type="button" data-m="cup" aria-pressed="' + (on === 'cup') + '"' + (own ? '' : ' disabled') + '><span>My own prices</span><strong>By size</strong><small>The prices you typed in Payment settings.</small></button>';
    Array.prototype.forEach.call($('cau-modes').children, function (b) { b.onclick = function () { if (b.dataset.m === on || (on === 'cup' && !confirm('Use the ERP’s ' + ART[b.dataset.m][0] + ' price for new bills, instead of your own prices?'))) return; autoSave({ mode: b.dataset.m }, b.dataset.m === 'cup' ? 'New bills use your own prices by size.' : 'New bills use the ' + ART[b.dataset.m][0] + ' price.'); }; });
    TIERS.forEach(function (k) { var i = $('cau-m-' + k); i.value = AP.margins[k]; i.disabled = !own; $('cau-e-' + k).textContent = AP.erp_margins && AP.erp_margins[k] != null ? 'ERP: ' + AP.erp_margins[k] + '%' : ''; });
    // price list: a row per drink, a column per size
    var sizes = AP.sizes.filter(function (z) { return z.active; }), names = []; g.forEach(function (x) { if (names.indexOf(x.product) < 0) names.push(x.product); });
    var key = on === 'cup' ? 'normal' : on;
    $('cau-grid').innerHTML = '<table><thead><tr><th>Drink</th>' + sizes.map(function (z) { return '<th>' + esc(z.label) + '</th>'; }).join('') + '</tr></thead><tbody>' + names.map(function (id) {
      var row = g.filter(function (x) { return x.product === id; }), f = row[0];
      return '<tr><th>' + (f.media && f.media.slug ? '<img src="' + esc(window.TBB.media(f.media.slug).img) + '" alt="" loading="lazy">' : '') + '<span>' + esc(f.name) + '</span></th>' + sizes.map(function (z) {
        var x = row.filter(function (y) { return y.size === z.label; })[0]; if (!x) return '<td class="no">—</td>';
        var t = (x[key] == null ? '—' : peso(x[key])) + (own && x.cost != null ? '<small>cost ' + peso(x.cost) + '</small>' : x[key] == null ? '<small class="bad">no cost</small>' : '');
        return '<td>' + (own ? '<button type="button" data-p="' + esc(x.product) + '" data-c="' + esc(x.canon) + '" data-z="' + esc(z.label) + '">' + t + '</button>' : t) + '</td>';
      }).join('') + '</tr>';
    }).join('') + '</tbody></table>';
    Array.prototype.forEach.call($('cau-grid').querySelectorAll('[data-p]'), function (b) { b.onclick = function () { costEdit(g.filter(function (x) { return x.product === b.dataset.p && x.canon === b.dataset.c && x.size === b.dataset.z; })[0]); }; });
    // sizes
    $('cau-sizes').innerHTML = AP.sizes.map(function (z) { return '<span class="szc' + (z.active ? '' : ' off') + '"><label><input type="checkbox" data-s="' + esc(z.id) + '"' + (z.active ? ' checked' : '') + '>' + esc(z.label) + (Number(z.extra_cost) ? ' <small>+' + peso(z.extra_cost) + ' cost</small>' : '') + '</label><button type="button" data-d="' + esc(z.id) + '" aria-label="Remove ' + esc(z.label) + '">✕</button></span>'; }).join('');
    Array.prototype.forEach.call($('cau-sizes').querySelectorAll('[data-s]'), function (i) { i.onchange = function () { A.sb.from('catering_sizes').update({ active: i.checked }).eq('id', i.dataset.s).then(function (r) { if (r.error) A.toast(r.error.message, true); autoLoad(); }); }; });
    Array.prototype.forEach.call($('cau-sizes').querySelectorAll('[data-d]'), function (b) { b.onclick = function () { if (confirm('Remove this size from catering?')) A.sb.from('catering_sizes').delete().eq('id', b.dataset.d).then(function (r) { if (r.error) A.toast(r.error.message, true); autoLoad(); }); }; });
    $('cau-like').innerHTML = '<option value="">Same as its name</option>' + (AP.menu_sizes || []).map(function (l) { return '<option>' + esc(l) + '</option>'; }).join('');
    // travel
    $('cau-free').value = AP.free_km || 0; $('cau-base').value = AP.travel_base == null ? '' : AP.travel_base; $('cau-km').value = AP.per_km == null ? '' : AP.per_km; $('cau-slot').value = AP.slot_hours;
    $('cau-bands').innerHTML = ''; (AP.bands || []).forEach(function (b) { $('cau-bands').appendChild(bandEl(b)); });
    Array.prototype.forEach.call(document.querySelectorAll('#cau-travel input:not(#cau-try),#cau-travel button,#cau-margins button'), function (x) { x.disabled = !own; });
    $('cau-unset').hidden = AP.per_km != null || (AP.bands || []).length > 0;
    tryTravel();
  }
  function costEdit(x) { // which ERP recipe this cup uses, or a cost typed by the Owner
    var d = $('cau-cost'); d.hidden = false;
    d.innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px"><strong>' + esc(x.name) + ' · ' + esc(x.size) + '</strong><button type="button" class="abtn ghost" data-x>CLOSE</button></div><div style="font-size:14px">' + TIERS.map(function (k) { return ART[k][0] + ' <strong>' + (x[k] == null ? '—' : peso(x[k])) + '</strong>'; }).join(' · ') + '</div>' +
      '<div class="grid2" style="gap:10px"><div class="field"><label for="cau-erp">ERP recipe</label><select id="cau-erp"><option value="">None</option>' + AP.erp.map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === x.erp_id ? ' selected' : '') + '>' + esc(e.name) + (e.cost ? ' · ' + peso(e.cost) : ' · no cost') + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="cau-man">Or type the cost per cup (₱)</label><input id="cau-man" type="number" min="0.01" step="0.01" inputmode="decimal" value="' + esc(x.manual == null ? '' : x.manual) + '" placeholder="blank = use the recipe"></div></div><button type="button" class="abtn primary" data-s style="align-self:flex-start">SAVE</button>';
    d.querySelector('[data-x]').onclick = function () { d.hidden = true; };
    d.querySelector('[data-s]').onclick = function () {
      var e = $('cau-erp').value || null, m = $('cau-man').value === '' ? null : Number($('cau-man').value); if (m != null && !(m > 0)) return A.toast('The cost must be more than 0.', true);
      A.sb.from('catering_costs').upsert({ product_id: x.product, canon: x.canon, erp_id: e, manual_cost: m, locked: !!(e || m) }, { onConflict: 'product_id,canon' }).then(function (r) { if (r.error) return A.toast(r.error.message, true); d.hidden = true; A.toast('Saved. New bills use it now.'); autoLoad(); });
    };
    d.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  var hooks = { reload: function () {} };
  function reload() { hooks.reload(); }
  /* live: new customer messages and reported transfers ring the back office */
  function watch() {
    if (watching) return; watching = true;
    A.sb.channel('catering-chat').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'catering_messages' }, function (p) {
      var m = p.new || {}; if (m.sender === 'customer') { if (A.alarm) A.alarm('💬 New catering message'); A.toast('💬 New catering message: ' + String(m.body || '').slice(0, 80)); if (A.note) A.note('💬 Catering message', String(m.body || '').slice(0, 120), 'catmsg-' + m.id); }
      reload();
    }).on('postgres_changes', { event: '*', schema: 'public', table: 'catering_payments' }, function (p) {
      var x = p.new || {}; if (x.status === 'to_confirm' || (x.status === 'paid' && x.method === 'hitpay')) { var tx = (x.status === 'paid' ? '💸 Catering payment received online: ' : '💸 Catering payment to confirm: ') + peso(x.amount); if (A.alarm) A.alarm(tx); A.toast(tx); if (A.note) A.note('💸 Catering payment', tx, 'catpay-' + x.id); }
      reload();
    }).subscribe();
  }

  window.TBBCateringAdmin = {
    unsent: unsent, sendPrice: sendPrice,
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
        $('cpr-pay').addEventListener('submit', settingsSave); $('cpr-down').addEventListener('input', function () { SETS.forEach(function (x) { x.out(); }); });
        pricesLoad();
      }
      settingsLoad(); autoInit();
      if (A.can('customers')) watch();
    },
    loadFor: function (list) { return loadFor(list); },
    card: card
  };
})();
