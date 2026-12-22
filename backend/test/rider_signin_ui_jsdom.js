// Run: npm i jsdom@25 --prefix /tmp/tools && node backend/test/rider_signin_ui_jsdom.js .
// jsdom test of the easy rider sign-in screens in rider.html: setup link -> I agree -> easy password, mobile number sign-in, weak password check.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || '/tmp/tools/node_modules/jsdom');
const fs = require('fs'), path = require('path');
const ROOT = process.argv[2] || '.';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const tick = (n) => new Promise((r) => setTimeout(r, n || 40));
const html = fs.readFileSync(path.join(ROOT, 'website/rider.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'website/assets/rider.js'), 'utf8');
function mk(url, me) {
  const vc = new VirtualConsole(), errs = []; vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e.message)) errs.push(e.message); });
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window, calls = []; let session = null;
  w.TBB = { SUPABASE_URL: 'https://p.supabase.co', SUPABASE_KEY: 'anon', fn: (n) => 'https://p.supabase.co/functions/v1/' + n };
  w.supabase = { createClient: () => ({ auth: {
    getSession: async () => ({ data: { session } }),
    setSession: async (s) => { calls.push(['setSession', s]); session = { access_token: s.access_token, user: { id: 'u3' } }; return {}; },
    verifyOtp: async (o) => { calls.push(['verifyOtp', o]); session = { access_token: 't', user: { id: 'u3' } }; return {}; },
    updateUser: async (o) => { calls.push(['updateUser', o]); return {}; },
    signInWithPassword: async () => ({ error: { message: 'x' } }), signOut: async () => ({}), onAuthStateChange: () => ({ data: { subscription: {} } }),
  }, channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {} }) };
  w.fetch = async (u, o) => {
    const b = JSON.parse(o.body); calls.push([b.action, b]);
    const r = me(b.action, b) || {};
    return { status: 200, json: async () => r };
  };
  w.Notification = undefined; w.confirm = () => true;
  try { w.eval(js); } catch (e) { errs.push('load: ' + e.message); }
  return { w, d: w.document, calls, errs };
}
const vis = (d, id) => !d.getElementById(id).hidden;

(async () => {
  console.log('new rider opens the setup link');
  {
    let st = { privacy_ok: false, must_change_password: true };
    const { w, d, calls, errs } = mk('https://rider-tbb.onrender.com/rider.html?setup=abc123', (a) => {
      if (a === 'setup_open') return { ok: true, token_hash: 'h1', name: 'Rico', login: '09170000003' };
      if (a === 'me') return { name: 'Rico Santos', login: '09170000003', privacy_version: '2026-12-22', ...st };
      if (a === 'consent') { st.privacy_ok = true; return { ok: true }; }
      if (a === 'password_done') { st.must_change_password = false; return { ok: true }; }
      if (a === 'list') return { orders: [], pool: [] };
      return {};
    });
    await tick(80);
    ok(!/setup=/.test(w.location.href), 'the link code is removed from the address bar');
    ok(calls.some((c) => c[0] === 'verifyOtp' && c[1].token_hash === 'h1'), 'signed in from the link with no typing');
    ok(vis(d, 'v-pass') && vis(d, 'ob-privacy') && d.getElementById('pass-form').hidden, 'step 1 is the privacy notice');
    ok(/10173/.test(d.getElementById('ob-privacy').textContent), 'privacy notice names the Data Privacy Act');
    d.getElementById('ob-p-next').click(); await tick();
    ok(vis(d, 'ob-p-err') && !calls.some((c) => c[0] === 'consent'), 'must tick I agree first');
    d.getElementById('ob-agree').checked = true; d.getElementById('ob-p-next').click(); await tick(80);
    ok(calls.some((c) => c[0] === 'consent' && c[1].agree === true && c[1].version === '2026-12-22'), 'agreement sent with the notice version');
    ok(vis(d, 'pass-form') && !vis(d, 'ob-privacy'), 'step 2 is the password');
    ok(d.getElementById('ob-w-step').textContent === 'STEP 2 OF 2', 'labelled step 2 of 2');
    ok(d.getElementById('ob-login').textContent === '09170000003', 'shows the mobile number they sign in with');
    const pw = d.getElementById('ob-sugg-pw').textContent;
    ok(/^[a-z]+\d{4}$/.test(pw), 'an easy password is suggested (' + pw + ')');
    d.getElementById('ob-another').click(); ok(/^[a-z]+\d{4}$/.test(d.getElementById('ob-sugg-pw').textContent), 'ANOTHER ONE gives a new easy password');
    const pw2 = d.getElementById('ob-sugg-pw').textContent;
    d.getElementById('ob-use').click(); await tick(120);
    ok(calls.some((c) => c[0] === 'updateUser' && c[1].password === pw2), 'USE THIS PASSWORD saves it in one tap');
    ok(calls.some((c) => c[0] === 'password_done'), 'and tells the store the password is set');
    ok(vis(d, 'v-app'), 'then the rider app opens');
    ok(w.localStorage.getItem('tbb-rider-login') === '09170000003', 'mobile number remembered for next sign-in');
    ok(!errs.length, 'no page errors ' + errs.join(' | '));
  }
  console.log('rider signs in with mobile number + password');
  {
    const { w, d, calls, errs } = mk('https://rider-tbb.onrender.com/rider.html', (a) => {
      if (a === 'password_login') return { ok: true, access_token: 'at', refresh_token: 'rt' };
      if (a === 'me') return { name: 'Rico', login: '09170000003', privacy_ok: true, must_change_password: false, privacy_version: '2026-12-22' };
      if (a === 'list') return { orders: [], pool: [] };
      return {};
    });
    await tick(60);
    ok(vis(d, 'v-login') && vis(d, 'pl-form'), 'sign-in screen shows mobile number + password first');
    d.getElementById('pl-login').value = '0917 000 0003'; d.getElementById('pl-pass').value = 'kape1234';
    d.querySelector('[data-show="pl-pass"]').click(); ok(d.getElementById('pl-pass').type === 'text', 'SHOW reveals the password');
    d.getElementById('pl-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick(100);
    ok(calls.some((c) => c[0] === 'password_login' && c[1].login === '0917 000 0003'), 'sent to the sign-in service');
    ok(calls.some((c) => c[0] === 'setSession') && vis(d, 'v-app'), 'signed in, app opens');
    ok(!errs.length, 'no page errors ' + errs.join(' | '));
  }
  console.log('wrong password and weak password');
  {
    const { w, d, calls } = mk('https://rider-tbb.onrender.com/rider.html', (a) => {
      if (a === 'password_login') return { error: 'That mobile number and password don’t match.' };
      if (a === 'me') return { name: 'Rico', login: '09170000003', privacy_ok: true, must_change_password: true, privacy_version: '2026-12-22' };
      return {};
    });
    await tick(60);
    d.getElementById('pl-login').value = '09170000003'; d.getElementById('pl-pass').value = 'nope';
    d.getElementById('pl-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick(80);
    ok(vis(d, 'pl-err') && /don’t match/.test(d.getElementById('pl-err').textContent), 'plain message on a wrong password');
    ok(/Forgot password/i.test(d.getElementById('forgot-box').textContent), 'forgot password option is right there');
  }
  {
    const { w, d, calls } = mk('https://rider-tbb.onrender.com/rider.html?setup=x', (a) => {
      if (a === 'setup_open') return { ok: true, token_hash: 'h', login: '09170000003' };
      if (a === 'me') return { name: 'Rico', login: '09170000003', privacy_ok: true, must_change_password: true, privacy_version: '2026-12-22' };
      return {};
    });
    await tick(80);
    ok(vis(d, 'pass-form') && d.getElementById('ob-w-step').textContent === 'ONE QUICK STEP', 'already agreed: only the password step');
    d.getElementById('ob-own').click(); d.getElementById('pass-new').value = '12345678';
    d.getElementById('pass-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick();
    ok(vis(d, 'pass-err') && !calls.some((c) => c[0] === 'updateUser'), '12345678 is refused as too easy');
    d.getElementById('pass-new').value = '09170000003';
    d.getElementById('pass-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick();
    ok(!calls.some((c) => c[0] === 'updateUser'), 'their own mobile number is refused');
    d.getElementById('pass-new').value = 'short';
    d.getElementById('pass-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick();
    ok(/8/.test(d.getElementById('pass-err').textContent), 'under 8 characters is refused');
    d.getElementById('pass-new').value = 'motor2024ok';
    d.getElementById('pass-form').dispatchEvent(new w.Event('submit', { cancelable: true })); await tick(60);
    ok(calls.some((c) => c[0] === 'updateUser' && c[1].password === 'motor2024ok'), 'their own good password is saved');
  }
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
