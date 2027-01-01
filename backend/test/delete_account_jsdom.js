// Run: npm i jsdom@24 --prefix /tmp/tools && node backend/test/delete_account_jsdom.js .
// jsdom test of "Delete my account" on My Brew Box Club (account.html): panel opens, needs DELETE, shows server messages, clears the phone.
const { JSDOM, VirtualConsole } = require('/tmp/tools/node_modules/jsdom');
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2];
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function page(owner, answers) {
  const html = fs.readFileSync(path.join(ROOT, 'website/account.html'), 'utf8');
  const vc = new VirtualConsole(); const errs = [];
  vc.on('jsdomError', e => { if (!/Not implemented|Could not load|scrollIntoView|matchMedia|IntersectionObserver|qrcode|QRCode/i.test(e.message)) errs.push(e.message); });
  const dom = new JSDOM(html, { url: 'http://localhost:8765/account.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window; const calls = [];
  w.scrollTo = () => {}; w.HTMLElement.prototype.scrollIntoView = function () {}; w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.confirm = () => true;
  w.localStorage.setItem('tbb_member', '11111111-1111-1111-1111-111111111111');
  w.localStorage.setItem('tbb_me', '{"name":"Ana"}'); w.localStorage.setItem('tbb_orders', '[]');
  const me = { token: '11111111-1111-1111-1111-111111111111', is_owner: owner, name: 'Ana Cruz', me_name: owner ? 'Ana Cruz' : 'Lito', points: 340, card_no: 'TBB-0001', tier: 'gold', tier_label: 'Gold', history: [], family: [], passkeys: 0, marketing: false, since: '2026-12-10T00:00:00Z' };
  const resp = (o, st = 200) => Promise.resolve({ ok: st < 300, status: st, json: () => Promise.resolve(o) });
  w.fetch = (url, opt) => {
    url = String(url);
    if (url.includes('/functions/v1/member')) {
      const b = JSON.parse(opt.body || '{}'); calls.push(b);
      if (b.action === 'me') return resp(me);
      if (b.action === 'delete') { const a = answers.shift(); return resp(a[0], a[1]); }
      return resp({});
    }
    if (url.includes('/functions/v1/')) return resp({});
    if (url.includes('/rest/v1/')) return resp([{ require_phone_verified: true, require_email_verified: false, require_account: false }]);
    return resp({});
  };
  for (const m of html.matchAll(/<script src="([^"?]+)[^"]*"><\/script>/g)) {
    const f = path.join(ROOT, 'website', m[1]); if (!fs.existsSync(f)) continue;
    try { w.eval(fs.readFileSync(f, 'utf8')); } catch (e) { errs.push(m[1] + ': ' + e.message); }
  }
  w.document.dispatchEvent(new w.Event('DOMContentLoaded')); await sleep(150);
  return { w, d: w.document, calls, errs };
}
(async () => {
  // account holder
  let p = await page(true, [[{ error: 'Your TBB Wallet still has ₱150. Use it on an order first, or tap Help & Support and we’ll sort it out with you. Then you can delete your account.', code: 'wallet_balance' }, 409], [{ deleted: true }, 200]]);
  const $ = (id) => p.d.getElementById(id);
  ok($('a-delete').textContent === 'DELETE MY ACCOUNT', 'button reads DELETE MY ACCOUNT for the account holder');
  ok($('a-delbox').hidden, 'confirm panel starts hidden');
  $('a-delete').click(); await sleep(20);
  ok(!$('a-delbox').hidden && $('a-delete').hidden, 'tap opens the confirm panel');
  ok(/340 points/.test($('a-delwhat').textContent) && /₱0/.test($('a-delwhat').textContent) && /Deleted customer/.test($('a-delwhat').textContent), 'panel says what goes (340 points), wallet at ₱0, orders kept');
  ok($('a-delgo').disabled, 'delete button locked until DELETE is typed');
  $('a-delword').value = 'delet'; $('a-delword').dispatchEvent(new p.w.Event('input'));
  ok($('a-delgo').disabled, 'still locked with a typo');
  $('a-delno').click(); ok($('a-delbox').hidden && !$('a-delete').hidden, 'KEEP MY ACCOUNT closes the panel');
  $('a-delete').click(); $('a-delword').value = 'delete'; $('a-delword').dispatchEvent(new p.w.Event('input'));
  ok(!$('a-delgo').disabled, 'unlocks when DELETE is typed (any case)');
  $('a-delgo').click(); await sleep(50);
  const dcall = p.calls.filter(c => c.action === 'delete');
  ok(dcall.length === 1 && dcall[0].confirm === 'DELETE', 'sends delete with confirm DELETE');
  ok(/₱150/.test($('a-delmsg').textContent) && !$('a-delgo').disabled, 'wallet message shown; can try again later');
  ok(p.w.localStorage.getItem('tbb_member'), 'still signed in after a refused delete');
  $('a-delgo').click(); await sleep(50);
  ok(/has been deleted/.test($('a-card').textContent), 'shows the account was deleted');
  ok(!p.w.localStorage.getItem('tbb_member') && !p.w.localStorage.getItem('tbb_me') && !p.w.localStorage.getItem('tbb_orders'), 'sign-in and saved details cleared from this phone');
  ok(p.errs.length === 0, 'no script errors' + (p.errs.length ? ': ' + p.errs.join(' | ') : ''));
  // family member
  p = await page(false, [[{ deleted: true, left_card: true }, 200]]);
  ok(p.d.getElementById('a-delete').textContent === 'LEAVE THIS CARD', 'family member sees LEAVE THIS CARD');
  p.d.getElementById('a-delete').click(); await sleep(50);
  ok(/left the card/.test(p.d.getElementById('a-card').textContent), 'family member leaves with one confirm, no DELETE typing');
  console.log(fails ? fails + ' FAILED' : 'ALL DELETE-ACCOUNT PAGE TESTS PASSED'); process.exit(fails ? 1 : 0);
})();
