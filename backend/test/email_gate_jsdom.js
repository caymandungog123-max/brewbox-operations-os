// Run: npm i jsdom@24 --prefix /tmp/tools && node backend/test/gate_jsdom.js .
// jsdom test of the checkout gate in EMAIL-CODE mode (require_phone_verified false): join -> code emailed automatically -> verified; unknown email -> sign-up opens with it.
const { JSDOM, VirtualConsole } = require('/tmp/tools/node_modules/jsdom');
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2];
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function run(scn) {
  const html = fs.readFileSync(path.join(ROOT, 'website/menu.html'), 'utf8');
  const calls = []; const db = { acct: null, verified: false, sends: [] };
  const vc = new VirtualConsole(); const errs = [];
  vc.on('jsdomError', e => { if (!/Not implemented|Could not load|scrollIntoView|matchMedia|IntersectionObserver/.test(e.message)) errs.push(e.message); });
  const dom = new JSDOM(html, { url: 'http://localhost:8765/menu.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.scrollTo = () => {}; w.Element.prototype.scrollTo = function () {}; w.Element.prototype.scrollBy = function () {}; w.HTMLElement.prototype.scrollIntoView = function () {}; w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
  for (const n of ['name','phone','email','birthday','agree','marketing']) Object.defineProperty(w.HTMLFormElement.prototype, n, { configurable: true, get() { return this.elements.namedItem(n); } });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
  const S = { id: 1, ordering_open: true, dine_in: true, take_out: true, delivery: false, accept_cash: true, accept_qr: false, require_account: true, require_email_verified: true, require_phone_verified: false };
  const resp = (o, st = 200) => Promise.resolve({ ok: st < 300, status: st, json: () => Promise.resolve(o) });
  w.fetch = (url, opt) => {
    url = String(url);
    if (url.includes('/rest/v1/store_settings')) return resp([S]);
    if (url.includes('/rest/v1/')) return resp([]);
    if (url.includes('/auth/v1/settings')) return resp({ external: { google: scn.google } });
    if (url.includes('/functions/v1/')) {
      const fn = url.split('/functions/v1/')[1]; const b = JSON.parse(opt.body || '{}'); calls.push(fn + ':' + b.action);
      if (fn === 'member' && b.action === 'join') { db.acct = { name: b.name, email: b.email, phone: b.phone.replace(/\s/g, '') }; return resp({ token: '11111111-1111-1111-1111-111111111111', name: b.name, points: 0 }); }
      if (fn === 'member' && b.action === 'otp_status') return db.acct ? resp({ ...db.acct, phone_verified: false, email_verified: db.verified, is_owner: true }) : resp({ error: 'x' }, 404);
      if (fn === 'otp' && b.action === 'otp_send') { db.sends.push(b); if (b.purpose === 'signin' && !db.acct) return resp({ error: 'Membership not found.', code: 'not_found' }, 404); return resp({ id: '22222222-2222-2222-2222-222222222222', sent_to: 'j•••@example.com', channel: b.channel }); }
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
  console.log('Email mode 1: new customer signs up, gets the code by email, then can order');
  let { w, calls, db, errs } = run({ google: false }); const $ = (id) => w.document.getElementById(id);
  await sleep(300); $('go-checkout').click(); await sleep(300);
  ok(!$('acct-gate').hidden, 'gate shown at checkout');
  ok(!!$('ag-box').querySelector('[data-v="email"]') && !$('ag-box').querySelector('[data-v="phone"]'), 'sign-in asks for email, not mobile');
  ok(/EMAIL ME A CODE/.test($('ag-box').querySelector('[data-v="send"]').textContent), 'button says EMAIL ME A CODE');
  $('ag-join').click(); await sleep(50);
  const f = w.document.querySelector('.club-dlg');
  ok(!!f && f.email.required && /email you a 6-digit security code/.test(f.textContent), 'sign-up says the code comes by email');
  f.name.value = 'Juan Dela Cruz'; f.phone.value = '0917 123 4567'; f.email.value = 'juan@example.com'; f.agree.checked = true; f.agree.dispatchEvent(new w.Event('change'));
  f.querySelector('button[type=submit]').click(); await sleep(400);
  ok(calls.includes('member:join'), 'joined');
  ok(db.sends.length === 1 && db.sends[0].channel === 'email' && db.sends[0].purpose === 'verify', 'code emailed automatically (channel email, verify)');
  ok(/security code we email you/.test($('ag-sub').textContent) && !$('acct-gate').hidden, 'gate still up until the code is typed');
  const c = $('ag-box').querySelector('[data-v="code"]'); c.value = '123456'; c.dispatchEvent(new w.Event('input')); await sleep(400);
  ok(db.verified && $('acct-gate').hidden, 'email verified: gate gone');
  ok(errs.length === 0, 'no script errors ' + errs.slice(0, 3).join(' | '));

  console.log('Email mode 2: unknown email at sign-in opens sign-up with the email filled');
  ({ w, calls, db, errs } = run({ google: false }));
  await sleep(300); w.document.getElementById('go-checkout').click(); await sleep(300);
  const em = w.document.getElementById('ag-box').querySelector('[data-v="email"]'); em.value = 'new@example.com';
  w.document.getElementById('ag-box').querySelector('[data-v="send"]').click(); await sleep(200);
  ok(db.sends[0] && db.sends[0].purpose === 'signin' && db.sends[0].channel === 'email' && db.sends[0].email === 'new@example.com', 'sign-in sends email + channel email');
  const f2 = w.document.querySelector('.club-dlg');
  ok(!!f2 && f2.email.value === 'new@example.com', 'not-a-member email opens sign-up with the email filled');
  ok(errs.length === 0, 'no script errors ' + errs.slice(0, 3).join(' | '));
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
