// Browser test of the customer pages on the local test copy (devserver.ts on :8765). Needs Playwright + Chrome.
// mkdir -p /tmp/tbb-screens && node backend/test/browser_flow.js
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const B = 'http://localhost:8765', OUT = '/tmp/tbb-screens/';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
async function phone(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|fonts\.g|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const cdp = await ctx.newCDPSession(page); await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  return { ctx, page, errs, cdp, authenticatorId };
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const A = await phone(browser), p = A.page;
  await p.goto(B + '/account.html'); await p.waitForSelector('#a-none:not([hidden])');
  ok(await p.isVisible('#a-pk'), 'signed out: fingerprint sign-in button shown');
  await p.screenshot({ path: OUT + '1-signed-out.png', fullPage: true });
  await p.click('#a-join'); await p.fill('.club-dlg [name=name]', 'Cayman Dungog'); await p.fill('.club-dlg [name=phone]', '0916 866 6707');
  await p.check('.club-dlg [name=agree]'); await p.click('.club-dlg button[type=submit]');
  await p.waitForSelector('text=Salamat, Cayman!'); await p.goto(B + '/account.html'); await p.waitForSelector('#a-card:not([hidden])');
  ok(/^GOOD (MORNING|AFTERNOON|EVENING),$/.test(await p.textContent('#a-hello')) && (await p.textContent('#a-name')) === 'Cayman', 'welcome greeting with first name');
  ok(/^TBB-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(await p.textContent('#a-cardno')) && await p.locator('#a-bc svg rect').count() > 20, 'TBB card number and barcode shown');
  await p.click('#a-bioon'); await p.waitForSelector('#a-biooff:not([hidden])');
  ok((await p.textContent('#a-biomsg')).includes('is on'), 'fingerprint sign-in turned on (virtual phone authenticator)');
  await p.fill('#a-famadd [name=name]', 'Ana Dungog'); await p.click('#a-famadd button'); await p.waitForSelector('#a-invite:not([hidden])');
  const code = (await p.textContent('#a-invite b')).trim(); ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code), 'family invite code shown: ' + code);
  await p.screenshot({ path: OUT + '2-my-card-family.png', fullPage: true });
  // Owner sets Gold in the back office (simulated with the same SQL the back office sends, as an admin)
  const { execSync } = require('child_process');
  execSync(`psql -h /tmp -p 55432 -U postgres -d tbb -qc "insert into admins(user_id,email) values ('00000000-0000-0000-0000-0000000000aa','o@t') on conflict do nothing; set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false); update customers set tier='gold' where phone='09168666707';"`);
  await p.reload(); await p.waitForSelector('#a-card:not([hidden])');
  ok((await p.getAttribute('#a-tbb', 'data-tier')) === 'gold' && (await p.textContent('#a-tier')) === 'Gold member' && (await p.textContent('#a-benefits')).includes('10% off'), 'Gold card with the Owner’s benefit text');
  await p.screenshot({ path: OUT + '3-gold-card.png' });
  // sign out, then front page offers fingerprint sign-in
  p.on('dialog', d => d.accept()); await p.click('#a-signout'); await p.waitForURL(/index\.html/);
  await p.waitForSelector('.club-hello .club-pk', { timeout: 15000 });
  ok(true, 'front page: "Welcome back! Sign in with your fingerprint or face"');
  await p.screenshot({ path: OUT + '4-front-welcome-back.png' });
  await p.click('.club-hello .club-pk'); await p.waitForSelector('.club-chip');
  ok((await p.textContent('.club-chip')).includes('Gold'), 'signed in with fingerprint; chip shows Gold');
  await p.evaluate(() => sessionStorage.removeItem('tbb_hello')); await p.reload(); await p.waitForSelector('.club-hello');
  ok(/Good (morning|afternoon|evening), Cayman!/.test(await p.textContent('.club-hello')), 'front page greets Cayman by name');
  await p.screenshot({ path: OUT + '5-front-hello.png' });
  // family member on a second phone
  const F = await phone(browser), q = F.page;
  await q.goto(B + '/account.html?family=1'); await q.waitForSelector('#a-famform');
  await q.fill('#a-famform [name=code]', code.toLowerCase()); await q.click('#a-famform button');
  await q.waitForSelector('#a-card:not([hidden])');
  ok((await q.textContent('#a-name')) === 'Ana' && (await q.textContent('#a-since')).includes('Cayman Dungog’s card') && (await q.getAttribute('#a-tbb', 'data-tier')) === 'gold', 'family member on own phone sees the shared Gold card');
  ok(await q.isHidden('#a-mktwrap') && (await q.textContent('#a-delete')) === 'LEAVE THIS CARD', 'family member cannot change promos; can only leave');
  // counter code on a third phone
  const C = await phone(browser), r = C.page;
  const out = execSync(`psql -h /tmp -p 55432 -U postgres -d tbb -Atqc "set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000aa',false); select public.admin_signin_code((select id from customers where phone='09168666707'));"`).toString().trim().split('\n').pop();
  await r.goto(B + '/account.html?code=1'); await r.fill('#a-codeform [name=phone]', '09168666707'); await r.fill('#a-codeform [name=code]', '000000'); await r.click('#a-codeform button');
  await r.waitForSelector('[data-e=code]:not([hidden])'); ok(true, 'wrong counter code shows an error');
  await r.fill('#a-codeform [name=code]', out); await r.click('#a-codeform button'); await r.waitForSelector('#a-card:not([hidden])');
  ok((await r.textContent('#a-name')) === 'Cayman', 'counter code signs the holder in on a new phone');
  // help & support
  await r.goto(B + '/help.html'); await r.selectOption('#ask [name=topic]', 'order'); await r.fill('#ask [name=name]', 'Cayman'); await r.fill('#ask [name=phone]', '09168666707');
  await r.fill('#ask [name=order_ref]', 'TBB-261207-AB12'); await r.fill('#ask [name=message]', 'Testing the help form'); await r.click('#ask button[type=submit]');
  await r.waitForSelector('#h-done:not([hidden])'); ok((await r.textContent('#h-done')).startsWith('Salamat!'), 'Help & Support request sent');
  await r.screenshot({ path: OUT + '6-help.png', fullPage: true });
  // installable app pieces
  const man = await (await r.request.get(B + '/manifest.webmanifest')).json();
  ok(man.display === 'standalone' && man.icons.length === 3 && man.start_url, 'app manifest valid');
  for (const x of [A, F, C]) ok(!x.errs.length, 'no page errors' + (x.errs.length ? ': ' + x.errs.join(' | ') : ''));
  await browser.close();
  console.log(fails ? fails + ' FAILED' : 'ALL BROWSER TESTS PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
