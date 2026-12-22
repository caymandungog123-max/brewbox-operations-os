// Run: npm i jsdom@25 --prefix /tmp/tools && node backend/test/rider_pay_ui_jsdom.js .
// jsdom test of the rider pay screens: the rider app cards (pay, sign, messages) and the back office (pay table, cash-out dialog, messages).
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || '/tmp/tools/node_modules/jsdom');
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2] || '.';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const src = (f) => fs.readFileSync(path.join(ROOT, 'website/assets', f), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 30));
function mk(body) {
  const vc = new VirtualConsole(), errs = []; vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) errs.push(e.message); });
  const dom = new JSDOM('<!doctype html><body><div id="toast"></div>' + body + '</body>', { url: 'https://rider-tbb.onrender.com/rider.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  // a canvas that records strokes, so the signature pad works without a real browser
  w.HTMLCanvasElement.prototype.getContext = function () { return { setTransform() {}, beginPath() {}, arc() {}, fill() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {}, fillRect() {}, drawImage() {} }; };
  w.HTMLCanvasElement.prototype.toDataURL = function () { return 'data:image/png;base64,' + 'A'.repeat(1200); };
  w.HTMLCanvasElement.prototype.getBoundingClientRect = function () { return { left: 0, top: 0, width: 300, height: 180 }; };
  if (!w.PointerEvent) w.PointerEvent = class extends w.MouseEvent { constructor(t, o) { super(t, o); this.pointerId = 1; } };
  w.confirm = () => true;
  return { w, errs };
}
function draw(w, el) { // a finger stroke across the box
  const c = el.querySelector('canvas'), ev = (t, x, y) => c.dispatchEvent(new w.PointerEvent(t, { clientX: x, clientY: y, bubbles: true }));
  ev('pointerdown', 10, 10); for (let i = 1; i < 20; i++) ev('pointermove', 10 + i * 10, 10 + (i % 3) * 20); ev('pointerup', 200, 50);
}

(async () => {
  console.log('rider app');
  {
    const { w, errs } = mk('<section id="inbox-card" hidden></section><section id="pay-card" hidden></section>');
    const calls = [], soon = new Date(Date.now() + 864e5).toISOString(), past = new Date(Date.now() - 864e5).toISOString();
    let signed = false;
    w.TBBRider = {
      esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]),
      toast: (m) => calls.push(['toast', m]),
      api: (a, x) => {
        calls.push([a, x]);
        if (a === 'inbox') return Promise.resolve({ unread: 1, to_ack: 1, messages: [{ id: 7, kind: 'memo', personal: false, title: 'Helmet <rule>', body: 'Wear it.', needs_ack: true, at: past, from: 'Cayman', read: false, ack_at: null }] });
        if (a === 'pay') return Promise.resolve({ ready: 110, waiting: 40, next_release: soon, rule: { share_pct: 100, days: 1, time: '13:00' },
          earnings: [{ ref: 'TBB-1', fee: 60, pct: 100, amount: 60, at: past, release_at: past, paid: false }],
          payouts: signed ? [] : [{ id: 3, amount: 56, method: 'cash', status: 'awaiting_signature', created_at: past }, { id: 2, amount: 40, method: 'gcash', status: 'paid', gcash_ref: '1023', receipt_url: 'https://signed/r.jpg', paid_at: past }] });
        if (a === 'pay_sign') { signed = true; return Promise.resolve({ ok: true }); }
        return Promise.resolve({ ok: true });
      },
    };
    w.eval(src('sigpad.js')); w.eval(src('rider-pay-app.js'));
    w.document.dispatchEvent(new w.CustomEvent('tbb-rider-ready'));
    await tick(); await tick();
    const pay = w.document.getElementById('pay-card'), inbox = w.document.getElementById('inbox-card');
    ok(!pay.hidden && /₱110/.test(pay.textContent) && /₱40/.test(pay.textContent), 'pay card shows ₱110 ready and ₱40 waiting');
    ok(/100% of each delivery fee/.test(pay.textContent) && /next day at 1:00 PM/.test(pay.textContent), 'pay rule in plain words');
    ok(/Sign for ₱56 cash/.test(pay.textContent) && pay.querySelector('#psig-3 canvas'), 'cash-out to sign has a signature box');
    ok(/GCash ref 1023/.test(pay.textContent) && pay.querySelector('a[href="https://signed/r.jpg"]'), 'GCash cash-out shows ref and receipt link');
    ok(!inbox.hidden && /Helmet <rule>/.test(inbox.textContent) && !inbox.innerHTML.includes('<rule>'), 'message shown, text escaped');
    ok(calls.some((c) => c[0] === 'inbox_read' && c[1].ids[0] === 7), 'opening marks the message read');
    pay.querySelector('[data-sign="3"]').click(); await tick();
    ok(!calls.some((c) => c[0] === 'pay_sign'), 'empty signature not sent');
    draw(w, w.document.getElementById('psig-3'));
    pay.querySelector('[data-sign="3"]').click(); await tick(); await tick();
    const s = calls.find((c) => c[0] === 'pay_sign');
    ok(s && s[1].id === 3 && /^data:image\/png;base64,/.test(s[1].signature), 'signature sent as PNG for cash-out 3');
    ok(!w.document.getElementById('psig-3'), 'after signing the box is gone');
    inbox.querySelector('[data-ack="7"]').click(); await tick();
    ok(calls.some((c) => c[0] === 'inbox_ack' && c[1].id === 7), 'I’VE READ THIS MEMO confirms');
    ok(!errs.length, 'no script errors ' + errs.join(' | '));
  }

  console.log('back office');
  {
    const html = fs.readFileSync(path.join(ROOT, 'website/admin.html'), 'utf8');
    ok(html.includes('id="rpay"') && html.includes('rider-pay-admin.js') && html.includes('sigpad.js'), 'admin.html has the card and scripts');
    const { w, errs } = mk('<div id="rpay" hidden></div><div id="rp-pay"></div>');
    const sent = [], soon = new Date(Date.now() + 864e5).toISOString();
    const R = [{ id: 'r1', name: 'Rico Santos', phone: '09170000003', active: true, ready: 110, ready_n: 2, waiting: 40, waiting_n: 1, next_release: soon, paid: 0, to_sign: 0 },
      { id: 'r2', name: 'Mia Cruz', phone: '09170000004', active: true, ready: 0, ready_n: 0, waiting: 0, waiting_n: 0, paid: 56, to_sign: 0 }];
    w.TBB = { fn: (n) => 'https://x/functions/v1/' + n, SUPABASE_KEY: 'k' };
    w.fetch = (u, o) => {
      const b = JSON.parse(o.body); sent.push(b);
      const r = { overview: { settings: { share_pct: 100, days: 1, time: '13:00' }, riders: R }, msg_list: { riders: R.map((r) => ({ id: r.id, name: r.name, active: true })), messages: [{ id: 5, kind: 'memo', title: 'Helmet', body: 'Wear it', needs_ack: true, to: null, created_at: soon, pushed: 1, people: [{ id: 'r1', name: 'Rico Santos', read_at: soon, ack_at: soon }, { id: 'r2', name: 'Mia Cruz' }] }] },
        payout: { ok: true, amount: 150, status: 'paid' }, msg_send: { ok: true, riders: 2 }, settings_save: { ok: true, settings: { share_pct: 80, days: 2, time: '09:30' } },
        rider: { payouts: [{ id: 9, amount: 56, method: 'cash', status: 'awaiting_signature', created_at: soon, created_by_name: 'Cayman' }], earnings: [{ ref: 'TBB-1', delivery_fee: 60, share_pct: 100, amount: 60, earned_at: soon, release_at: soon }] } }[b.action] || { ok: true };
      return Promise.resolve({ json: () => Promise.resolve(r), status: 200 });
    };
    let toast = '';
    w.TBBAdmin = { sb: { auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }) } }, esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]), toast: (m) => { toast = m; }, isOwner: () => true };
    w.eval(src('sigpad.js')); w.eval(src('rider-pay-admin.js'));
    w.TBBRiderPay.load(); await tick(); await tick();
    const box = w.document.getElementById('rpay');
    ok(!box.hidden && /Rico Santos/.test(box.textContent) && /₱110/.test(box.textContent), 'pay table lists riders with ready pay');
    ok(box.querySelector('[data-pay="r2"]').disabled, 'nothing to pay: PAY OUT disabled');
    box.querySelector('[data-pay="r1"]').click(); await tick();
    const m = w.document.getElementById('rpay-modal');
    ok(m && /Cash-out for Rico Santos/.test(m.textContent) && /doesn’t send money/.test(m.textContent), 'cash-out dialog opens and says it only records');
    w.document.getElementById('pd-early').checked = true; w.document.getElementById('pd-early').dispatchEvent(new w.Event('change'));
    ok(w.document.getElementById('pd-amt').textContent === '₱150', 'paying early adds the waiting ₱40');
    w.document.getElementById('pd-go').click(); await tick();
    ok(!sent.some((b) => b.action === 'payout'), 'no payout without a signature');
    draw(w, w.document.getElementById('pd-sig'));
    w.document.getElementById('pd-go').click(); await tick(); await tick();
    const p = sent.find((b) => b.action === 'payout');
    ok(p && p.method === 'cash' && p.early === true && /^data:image\/png/.test(p.signature) && p.rider_id === 'r1', 'cash payout sent with signature, early');
    ok(/cash-out recorded/.test(toast), 'confirmation shown');
    // GCash path
    box.querySelector('[data-pay="r1"]').click(); await tick();
    w.document.querySelector('input[name="pd-m"][value="gcash"]').checked = true; w.document.querySelector('input[name="pd-m"][value="gcash"]').dispatchEvent(new w.Event('change'));
    ok(!w.document.getElementById('pd-gcash').hidden && w.document.getElementById('pd-cash').hidden, 'GCash fields shown');
    w.document.getElementById('pd-go').click(); await tick();
    ok(/receipt/.test(w.document.getElementById('pd-err').textContent), 'GCash needs a receipt photo');
    w.document.getElementById('pd-x').click();
    // messages
    box.querySelector('[data-rpv="msg"]').click(); await tick();
    ok(/Read by 1 of 2 · confirmed by 1/.test(box.textContent), 'sent message shows read and confirmed counts');
    w.document.getElementById('rm-kind').value = 'memo'; w.document.getElementById('rm-title').value = 'Xmas Eve'; w.document.getElementById('rm-body').value = 'Report at 3 PM.';
    w.document.getElementById('rm-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick(); await tick();
    const ms = sent.find((b) => b.action === 'msg_send');
    ok(ms && ms.kind === 'memo' && ms.rider_id === null && ms.title === 'Xmas Eve', 'memo to all riders sent');
    // rider profile block
    w.TBBRiderPay.profile('r1', w.document.getElementById('rp-pay')); await tick(); await tick();
    const pp = w.document.getElementById('rp-pay');
    ok(/Pay and cash-outs/.test(pp.textContent) && /WAITING FOR SIGNATURE/.test(pp.textContent) && pp.querySelector('[data-cancel="9"]'), 'rider profile shows cash-outs and a cancel for unsigned cash');
    ok(!errs.length, 'no script errors ' + errs.join(' | '));
  }
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
