// Run: npm i jsdom@24 --prefix /tmp/tools && node backend/test/reports_jsdom.js .
// jsdom test of the Reports tab: classification, filters, totals, slip and report printouts (ESC/POS bytes and print page), void prompt.
const { JSDOM, VirtualConsole } = require('/tmp/tools/node_modules/jsdom');
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2] || '.';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const html = fs.readFileSync(path.join(ROOT, 'website/admin.html'), 'utf8');
const sec = html.slice(html.indexOf('<section id="t-reports"'), html.indexOf('<!-- Customers (Brew Box Club) -->'));
const vc = new VirtualConsole(); const errs = []; vc.on('jsdomError', e => { if (!/Not implemented/.test(e.message)) errs.push(e.message); });
const dom = new JSDOM('<!doctype html><body><div id="toast"></div>' + sec + '</body>', { url: 'http://localhost/admin.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
const w = dom.window;
const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const t = (h) => new Date(day + 'T' + h + ':00+08:00').toISOString();
const ORD = [
  { id: 'a', ref: 'TBB-A', created_at: t('09:00'), customer_name: 'Ana', order_type: 'dine_in', table_no: '4', items: [{ qty: 2, name: 'Spanish Latte', size: '16oz', total: 300 }], subtotal: 300, total: 300, payment_method: 'cash', paid_with: 'cash', payment_status: 'paid', status: 'completed', cash_tendered: 500 },
  { id: 'b', ref: 'TBB-B', created_at: t('10:00'), customer_name: 'Ben', order_type: 'take_out', items: [], total: 150, payment_method: 'online', gateway: 'hitpay', payment_status: 'paid', status: 'completed' },
  { id: 'c', ref: 'TBB-C', created_at: t('11:00'), customer_name: 'Cy', order_type: 'delivery', items: [], total: 200, delivery_fee: 50, payment_method: 'cash', payment_status: 'pay_at_counter', status: 'new' },
  { id: 'd', ref: 'TBB-D', created_at: t('12:00'), customer_name: 'Di', order_type: 'dine_in', items: [], total: 90, payment_method: 'cash', paid_with: 'gcash', payment_status: 'paid', status: 'cancelled' },
  { id: 'e', ref: 'TBB-E', created_at: t('13:00'), customer_name: 'Ed', order_type: 'take_out', items: [], total: 120, payment_method: 'cash', paid_with: 'cash', payment_status: 'paid', status: 'completed', voided_at: t('13:30'), voided_by_name: 'Cayman', void_reason: 'double entry' },
  { id: 'f', ref: 'TBB-F', created_at: t('14:00'), customer_name: 'Fe', order_type: 'take_out', items: [], total: 80, payment_method: 'online', payment_status: 'expired', status: 'new' },
  { id: 'g', ref: 'TBB-G', created_at: t('15:00'), customer_name: 'Test', order_type: 'take_out', items: [], total: 999, payment_method: 'cash', paid_with: 'cash', payment_status: 'paid', status: 'completed', is_test: true },
];
let lastUpdate = null;
function q(table) {
  const b = { _t: table, select() { return b; }, gte() { return b; }, lt() { return b; }, order() { return b; }, eq() { return b; },
    range() { return Promise.resolve({ data: ORD.slice(), error: null }); },
    maybeSingle() { return Promise.resolve({ data: { id: 1, business_name: 'THE BREW BOX COFFEE', address: 'Del Pilar St, Jasaan', tin: '123-456-789-00000', vat_mode: 'vat', slip_title: 'ORDER SLIP', slip_note: 'NOT AN OFFICIAL RECEIPT', footer: 'Salamat!', paper_mm: 58, show_logo: false }, error: null }); },
    update(p) { lastUpdate = p; return b; }, single() { const o = Object.assign({}, ORD.find(x => x.id === 'a'), lastUpdate, { voided_by_name: 'Cayman' }); return Promise.resolve({ data: o, error: null }); } };
  return b;
}
w.TBBAdmin = { sb: { from: q }, esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])), toast: (m) => { w._toast = m; }, can: () => true, isOwner: () => true, me: () => ({ name: 'Cayman' }) };
w.eval(fs.readFileSync(path.join(ROOT, 'website/assets/btprint.js'), 'utf8'));
w.eval(fs.readFileSync(path.join(ROOT, 'website/assets/reports.js'), 'utf8'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const R = w.TBBReports, $ = (id) => w.document.getElementById(id);
  ok(['paid', 'paid', 'counter', 'cancelled', 'voided', 'failed', 'paid'].join() === ORD.map(R.state).join(), 'each transaction gets the right status');
  R.open(); await sleep(50);
  const kp = $('rp-kpis').textContent;
  ok(/₱450/.test(kp) && /SALES \(PAID\) · 2/.test(kp), 'sales = paid only, not cancelled/voided/test (₱450, 2): ' + kp);
  ok(/6/.test(kp) && /₱200/.test(kp), 'six shown (test left out), ₱200 not paid yet');
  ok(!/TBB-G/.test($('rp-list').textContent) && /TBB-E/.test($('rp-list').textContent), 'test order hidden, voided order listed');
  $('rp-paid').click(); await sleep(10);
  ok($('rp-list').querySelectorAll('tbody tr').length === 2, 'PAID ONLY shows just the 2 paid');
  $('rp-all').click(); const cash = w.document.querySelector('#rp-filters input[data-g="way"][data-k="cash"]'); cash.checked = false; cash.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(10);
  ok(!/TBB-A/.test($('rp-list').textContent) && /TBB-B/.test($('rp-list').textContent), 'unticking Cash removes cash orders');
  const rep = R._reportDoc(ORD.filter(o => !o.is_test), { summary: true, list: true }).map(l => l.s || (l.l + ' ' + l.r)).join('\n');
  ok(/TRANSACTION REPORT/.test(rep) && /Left out: Cash/.test(rep) && /VOID ₱120/.test(rep), 'report printout names what was left out and marks voids');
  const slip = R._slipDoc(ORD[0]).map(l => l.s || (l.l + ' | ' + l.r)).join('\n');
  ok(/VAT REG TIN: 123-456-789-00000/.test(slip) && /VATable sales \| ₱267.86/.test(slip) && /VAT \(12%\) \| ₱32.14/.test(slip), 'slip shows TIN and VAT split of ₱300');
  ok(/Change \| ₱200/.test(slip) && /NOT AN OFFICIAL RECEIPT/.test(slip) && /Salamat!/.test(slip), 'slip shows change, the not-official line and footer');
  ok(/\*\*\* VOIDED \*\*\*/.test(R._slipDoc(ORD[4]).map(l => l.s || '').join('\n')), 'voided slip says VOIDED');
  const bytes = await w.TBBPrint._escpos(R._slipDoc(ORD[0]), 58);
  const txt = Buffer.from(bytes).toString('latin1');
  ok(bytes[0] === 0x1B && bytes[1] === 0x40 && /TOTAL/.test(txt) && /P300/.test(txt) && !/₱/.test(txt), 'ESC/POS bytes: reset, text, peso as P');
  const m = /Order +TBB-A/.exec(txt);
  ok(m && m[0].length === 32, '58 mm rows fit 32 characters');
  const page = w.TBBPrint._html(R._slipDoc(ORD[0]), 58);
  ok(/size:58mm auto/.test(page) && /TBB-A/.test(page), 'print-dialog page is 58 mm wide');
  w.prompt = () => 'customer changed mind'; w.confirm = () => true;
  let got = null; R.voidOrder(ORD[0], (row) => { got = row; }); await sleep(10);
  ok(lastUpdate && lastUpdate.void_reason === 'customer changed mind' && got && got.voided_at, 'VOID asks for a reason and saves it');
  w.prompt = () => 'x'; lastUpdate = null; R.voidOrder(ORD[1]); await sleep(5);
  ok(lastUpdate === null && /reason/.test(w._toast), 'too-short reason is refused');
  w.TBBAdmin.can = (p) => p !== 'void'; lastUpdate = null; R.voidOrder(ORD[1]); await sleep(5);
  ok(lastUpdate === null, 'staff without "Void transactions" cannot void');
  ok(!errs.length, 'no page errors ' + errs.join('; '));
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
