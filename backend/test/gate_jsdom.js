// Run: npm i jsdom@24 --prefix /tmp/tools && node backend/test/gate_jsdom.js .
// jsdom test of the checkout gate: new customer join -> code texted automatically -> verified; unknown mobile -> sign-up opens.
const { JSDOM, VirtualConsole } = require('/tmp/tools/node_modules/jsdom');
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2];
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function run(scn) {
  const html = fs.readFileSync(path.join(ROOT, 'website/menu.html'), 'utf8');
  const calls = []; const db = { acct: null, verified: false };
  const vc = new VirtualConsole(); const errs = [];
  vc.on('jsdomError', e => { if (!/Not implemented|Could not load|scrollIntoView|matchMedia|IntersectionObserver/.test(e.message)) errs.push(e.message); });
  const dom = new JSDOM(html, { url: 'http://localhost:8765/menu.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.scrollTo = () => {}; w.Element.prototype.scrollTo = function () {}; w.Element.prototype.scrollBy = function () {}; w.HTMLElement.prototype.scrollIntoView = function () {}; w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
  for (const n of ['name','phone','email','birthday','agree','marketing']) Object.defineProperty(w.HTMLFormElement.prototype, n, { configurable: true, get() { return this.elements.namedItem(n); } });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
  const S = { id: 1, ordering_open: true, dine_in: true, take_out: true, delivery: false, accept_cash: true, accept_qr: false, require_account: true, require_email_verified: false };
  const resp = (o, st = 200) => Promise.resolve({ ok: st < 300, status: st, json: () => Promise.resolve(o) });
  w.fetch = (url, opt) => {
    url = String(url);
    if (url.includes('/rest/v1/store_settings')) return resp([S]);
    if (url.includes('/rest/v1/')) return resp([]);
    if (url.includes('/auth/v1/settings')) return resp({ external: { google: scn.google } });
    if (url.includes('/functions/v1/')) {
      const fn = url.split('/functions/v1/')[1]; const b = JSON.parse(opt.body || '{}'); calls.push(fn + ':' + b.action);
      if (fn === 'member' && b.action === 'join') { db.acct = { name: b.name, email: b.email, phone: b.phone.replace(/\s/g, '') }; return resp({ token: '11111111-1111-1111-1111-111111111111', name: b.name, points: 0 }); }
      if (fn === 'member' && b.action === 'otp_status') return db.acct ? resp({ ...db.acct, phone_verified: db.verified, email_verified: false, is_owner: true }) : resp({ error: 'x' }, 404);
      if (fn === 'otp' && b.action === 'otp_send') { if (b.purpose === 'signin' && !db.acct) return resp({ error: 'Membership not found.', code: 'not_found' }, 404); return resp({ id: '22222222-2222-2222-2222-222222222222', sent_to: '0917•••4567', channel: 'sms' }); }
      if (fn === 'member' && b.action === 'otp_check') { db.verified = true; return resp({ ok: true }); }
      return resp({});
    }
    return resp({});
  };
  w.localStorage.setItem('tbb_cart', JSON.stringify([{ id: 'americano', size: 0, qty: 1 }]));
  const srcs = [...html.matchAll(/<script(?: [^>]*)?src="assets\/([^"?]+)[^"]*"/g)].map(m => m[1]).filter(f => !/receipt|passkey|app\.js|appnav/.test(f));
  // inline scripts run in order too (fallback menu)
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  for (const f of ['site.js', 'config.js']) w.eval(fs.readFileSync(path.join(ROOT, 'website/assets', f), 'utf8'));
  for (const s of inline) { try { w.eval(s); } catch (e) {} }
  for (const f of srcs.filter(f => !['site.js', 'config.js'].includes(f))) { try { w.eval(fs.readFileSync(path.join(ROOT, 'website/assets', f), 'utf8')); } catch (e) { errs.push(f + ': ' + e.message); } }
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  return { w, calls, db, errs };
}
(async () => {
  console.log('Scenario 1: new customer taps sign-up');
  let { w, calls, db, errs } = run({ google: false }); const $ = (id) => w.document.getElementById(id);
  await sleep(300); $('go-checkout').click(); await sleep(300);
  ok(!$('acct-gate').hidden, 'gate shown at checkout');
  ok(/Every order needs a verified/.test($('ag-sub').textContent), 'gate says every order needs a verified account');
  ok($('ag-priv').innerHTML.includes('Data Privacy Act'), 'privacy notice inline in the gate');
  ok(!$('ag-g').querySelector('button'), 'Google button hidden while Google is off');
  $('ag-join').click(); await sleep(50);
  const f = w.document.querySelector('.club-dlg');
  ok(!!f && f.email.required, 'sign-up opens with email required');
  f.name.value = 'Juan Dela Cruz'; f.phone.value = '0917 123 4567'; f.agree.checked = true; f.agree.dispatchEvent(new w.Event('change'));
  f.querySelector('button[type=submit]').click(); await sleep(50);
  ok(!!w.document.querySelector('.club-dlg') && !calls.includes('member:join'), 'empty email refused before joining');
  f.email.value = 'juan@example.com'; f.querySelector('button[type=submit]').click(); await sleep(400);
  ok(calls.includes('member:join') && !w.document.querySelector('.club-dlg'), 'joined; dialog closed (no welcome detour)');
  ok(calls.includes('otp:otp_send'), 'code texted automatically right after sign-up');
  ok(/6-digit code/.test($('ag-sub').textContent) && !$('ag-box').querySelector('[data-v="step2"]').hidden, 'code box shown');
  const c = $('ag-box').querySelector('[data-v="code"]'); c.value = '123456'; c.dispatchEvent(new w.Event('input')); await sleep(400);
  ok(db.verified && $('acct-gate').hidden, 'verified: gate gone, can place order');
  ok(errs.length === 0, 'no script errors ' + errs.slice(0, 3).join(' | '));

  console.log('Scenario 2: unknown mobile at sign-in opens sign-up with it filled; Google on shows the button');
  ({ w, calls, db, errs } = run({ google: true }));
  await sleep(300); w.document.getElementById('go-checkout').click(); await sleep(300);
  ok(!!w.document.getElementById('ag-g').querySelector('button.gbtn'), 'Continue with Google shown when Google is on');
  const ph = w.document.getElementById('ag-box').querySelector('[data-v="phone"]'); ph.value = '0918 765 4321';
  w.document.getElementById('ag-box').querySelector('[data-v="send"]').click(); await sleep(200);
  const f2 = w.document.querySelector('.club-dlg');
  ok(!!f2 && f2.phone.value === '0918 765 4321', 'not-a-member number opens sign-up with the number filled');
  ok(errs.length === 0, 'no script errors ' + errs.slice(0, 3).join(' | '));
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
