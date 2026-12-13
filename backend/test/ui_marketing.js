// Browser test of Phase 4 pages (marketing tab, promos/ads on the site, unsubscribe, rider card + rating)
// with the Supabase network stubbed in the browser. Needs Playwright + Chrome and a static server:
//   (cd website && python3 -m http.server 8790 &) ; node backend/test/ui_marketing.js
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const B = process.env.BASE || 'http://localhost:8790', OUT = process.env.OUT || '/tmp/tbb-screens/';
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
const SB = 'https://ebvwhzchflwdrkgwshsl.supabase.co';
const UID = '00000000-0000-4000-8000-0000000000aa';
const json = (route, body, status) => route.fulfill({ status: status || 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

async function newPage(browser, w) {
  const ctx = await browser.newContext({ viewport: { width: w || 390, height: 844 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|fonts\.g|Failed to load resource|WebSocket|realtime|navigator\.vibrate/i.test(m.text())) errs.push(m.text()); });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, body: '' }));
  return { ctx, page, errs };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });

  /* 1. home + menu show live ads and promos, escaped */
  {
    const { ctx, page, errs } = await newPage(browser, 1280);
    await ctx.route(SB + '/**', r => {
      const u = r.request().url();
      if (u.includes('/rest/v1/ads')) return json(r, [{ id: 'a1', title: 'Payday <b>treat</b>', media_path: 'ads/x.jpg', media_kind: 'image', link_url: 'javascript:alert(1)', placement: 'home' }]);
      if (u.includes('/rest/v1/promos')) return json(r, [{ id: 'p1', kind: 'bundle', title: 'Barkada <img src=x onerror=alert(1)>', body: '4 drinks', price: 399, was_price: 480, photo_path: null, audience: 'gold', ends_at: '2026-12-31T15:00:00Z' }]);
      if (u.includes('/storage/')) return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' });
      return json(r, []);
    });
    await page.goto(B + '/index.html'); await page.waitForSelector('#tbb-promos:not([hidden])', { timeout: 10000 });
    const t = await page.textContent('#tbb-promos');
    ok(t.includes('Promos & bundles') && t.includes('₱399') && t.includes('GOLD & UP'), 'home: bundle card with price and tier label');
    ok(await page.locator('#tbb-promos img[onerror]').count() === 0 && t.includes('<img src=x'), 'home: promo title is shown as text, not HTML');
    ok(await page.locator('#tbb-promos a[href^="javascript"]').count() === 0, 'home: unsafe ad link is dropped');
    await page.locator('#tbb-promos').screenshot({ path: OUT + 'm1-home-promos.png' });
    await page.goto(B + '/menu.html'); await page.waitForSelector('#tbb-promos:not([hidden])', { timeout: 10000 });
    ok(true, 'menu: promos section shown');
    ok(errs.length === 0, 'home/menu: no script errors ' + errs.join(' | '));
    await ctx.close();
  }

  /* 2. nothing live: the section stays hidden */
  {
    const { ctx, page } = await newPage(browser, 1280);
    await ctx.route(SB + '/**', r => json(r, []));
    await page.goto(B + '/index.html'); await page.waitForTimeout(1200);
    ok(await page.locator('#tbb-promos').isHidden(), 'home: no promos → nothing shown');
    await ctx.close();
  }

  /* 3. unsubscribe */
  {
    const { ctx, page, errs } = await newPage(browser);
    let body = null;
    await ctx.route(SB + '/**', r => { if (r.request().url().includes('/rpc/marketing_unsubscribe')) { body = r.request().postDataJSON(); return json(r, true); } return json(r, []); });
    await page.goto(B + '/unsubscribe.html#3f2b6a1e-7c55-4b1a-9d0e-2a1b3c4d5e6f');
    await page.click('#u-go'); await page.waitForSelector('text=You’re unsubscribed');
    ok(body && body.p_token === '3f2b6a1e-7c55-4b1a-9d0e-2a1b3c4d5e6f', 'unsubscribe: token sent to marketing_unsubscribe');
    await page.screenshot({ path: OUT + 'm2-unsubscribed.png' });
    await page.goto(B + '/unsubscribe.html#bad'); await page.reload();
    ok(await page.locator('#u-go').isHidden() && (await page.textContent('#u-msg')).includes('incomplete'), 'unsubscribe: broken link explained, no button');
    ok(errs.length === 0, 'unsubscribe: no script errors ' + errs.join(' | '));
    await ctx.close();
  }

  /* 4. order page: rider card, then rating after delivery */
  {
    const { ctx, page, errs } = await newPage(browser);
    let delivered = false, rated = null;
    const order = () => ({
      ref: 'TBB-1234', status: delivered ? 'completed' : 'ready', order_type: 'delivery', payment_status: 'paid', total: 300, created_at: new Date().toISOString(), name: 'Ana', items: [], messages: [],
      delivery: { address: 'Purok 1', out_at: delivered ? null : new Date().toISOString(), delivered_at: delivered ? new Date().toISOString() : null, ended: delivered, sharing: 'declined',
        rider: { name: 'Rhoyd', phone: delivered ? null : '09171234567', vehicle: 'old text', model: 'Honda Click 125', color: 'Red', plate: delivered ? null : 'ABC 1234', photo: null, stars: 4.6, ratings: 12 },
        my_rating: rated, can_rate: delivered && !rated }
    });
    await ctx.route(SB + '/**', r => {
      const u = r.request().url();
      if (u.includes('/functions/v1/order-status')) { const b = r.request().postDataJSON(); if (b.action === 'rate_rider') { rated = b.stars; } return json(r, order()); }
      return json(r, []);
    });
    await ctx.route(/leaflet|tbbmap|tbbcall|supabase-2/, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: 'window.TBBMap={create:function(){return{setStore(){},setDest(){},setRider(){},invalidate(){},recenter(){}}},ago:function(){return "now"},fmtDist:function(){return ""}};window.TBBCall={create:function(){return{}}};window.supabase={createClient:function(){return{channel:function(){var c={on:function(){return c},subscribe:function(){return c},send:function(){}};return c},removeChannel(){}}}};' }));
    await page.goto(B + '/order.html?ref=TBB-1234&t=tok'); await page.waitForSelector('#dlv-card:not([hidden])', { timeout: 10000 });
    const card = await page.textContent('#dlv-card');
    ok(card.includes('Rhoyd') && card.includes('★ 4.6 (12)') && card.includes('Red Honda Click 125') && card.includes('ABC 1234'), 'order: rider card shows name, stars, motorbike and plate');
    ok(await page.locator('#dlv-rate').isHidden(), 'order: no rating box before delivery');
    await page.locator('#dlv').screenshot({ path: OUT + 'm3-rider-card.png' });
    delivered = true; await page.evaluate(() => window.TBBOrderPoll()); await page.waitForSelector('#dlv-rate:not([hidden])');
    ok(await page.locator('#dlv-card').isHidden(), 'order: rider card hidden once delivered');
    ok(await page.isDisabled('#dlv-rate-send'), 'order: send disabled until stars picked');
    await page.click('#dlv-rate-stars button:nth-child(4)'); await page.fill('#dlv-rate-note', 'Fast and polite');
    await page.locator('#dlv-rate').screenshot({ path: OUT + 'm4-rate-rider.png' });
    await page.click('#dlv-rate-send'); await page.waitForSelector('#dlv-rated:not([hidden])');
    ok(rated === 4 && (await page.textContent('#dlv-rated')).includes('★★★★'), 'order: 4-star rating sent and thanked');
    ok(errs.length === 0, 'order: no script errors ' + errs.join(' | '));
    await ctx.close();
  }

  /* 5. back office Marketing tab as a Marketing account */
  {
    const { ctx, page, errs } = await newPage(browser, 1280);
    const db = { promos: [], ads: [], campaigns: [] }; const calls = []; let uploads = [];
    await ctx.addInitScript(([uid]) => {
      const s = { access_token: 'x.eyJzdWIiOiJ1In0.x', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id: uid, email: 'mk@test', aud: 'authenticated', role: 'authenticated' } };
      localStorage.setItem('sb-ebvwhzchflwdrkgwshsl-auth-token', JSON.stringify(s));
    }, [UID]);
    await ctx.route(SB + '/**', async r => {
      const req = r.request(), u = new URL(req.url()), m = req.method(), path = u.pathname;
      if (path.startsWith('/storage/v1/object/marketing/')) { uploads.push(path); return json(r, { Key: path }); }
      if (path.startsWith('/storage/')) return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' });
      if (path === '/functions/v1/admin-api') { const b = req.postDataJSON(); calls.push(b); if (b.action === 'marketing_sender') return json(r, { has_key: true, marketing_from: 'The Brew Box <promos@brewbox.ph>' }); if (b.action === 'campaign_send') { db.campaigns[0].status = 'sent'; db.campaigns[0].sent_count = 5; db.campaigns[0].recipients = 5; return json(r, { ok: true, sent: 5, failed: 0 }); } return json(r, {}); }
      if (path === '/rest/v1/rpc/campaign_count') { const b = req.postDataJSON(); calls.push({ count: b }); return json(r, b.p_aud && b.p_aud.tier === 'gold' ? 2 : 5); }
      const t = path.replace('/rest/v1/', '');
      if (t === 'admins') return json(r, { user_id: UID, role: 'marketing', perms: ['customers', 'exports', 'marketing'], active: true });
      if (db[t]) {
        if (m === 'POST') { const row = Object.assign({ id: t + db[t].length, created_at: new Date().toISOString(), active: true, status: 'draft', sort: 0 }, req.postDataJSON()); db[t].unshift(row); return json(r, [row], 201); }
        if (m === 'PATCH') { const id = (u.searchParams.get('id') || '').replace('eq.', ''); db[t].forEach(x => { if (x.id === id) Object.assign(x, req.postDataJSON()); }); return json(r, [], 200); }
        if (m === 'DELETE') { const id = (u.searchParams.get('id') || '').replace('eq.', ''); db[t] = db[t].filter(x => x.id !== id); return json(r, [], 200); }
        return json(r, db[t]);
      }
      return json(r, /vnd\.pgrst\.object/.test(req.headers()['accept'] || '') ? {} : []);
    });
    await page.goto(B + '/admin.html#marketing'); await page.waitForSelector('#t-marketing:not([hidden])', { timeout: 15000 });
    ok(await page.isVisible('.tabbtn[data-tab=marketing]') && await page.locator('.tabbtn[data-tab=team]').isHidden(), 'admin: Marketing tab shown for a Marketing login (Team stays owner-only)');
    // promo with picture
    await page.fill('#mk-ptitle', 'Barkada Bundle'); await page.selectOption('#mk-pkind', 'bundle'); await page.fill('#mk-pprice', '399'); await page.fill('#mk-pwas', '480');
    await page.setInputFiles('#mk-pphoto', { name: 'p.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    await page.click('#mk-psave'); await page.waitForSelector('#mk-plist >> text=Barkada Bundle');
    ok(db.promos[0].kind === 'bundle' && db.promos[0].price === 399 && /^promos\/[0-9a-f]{18}\.jpg$/.test(db.promos[0].photo_path) && uploads.some(p => p.endsWith(db.promos[0].photo_path)), 'admin: bundle saved with uploaded picture');
    // ad video
    await page.fill('#mk-atitle', 'Holiday video'); await page.setInputFiles('#mk-afile', { name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048) }); await page.selectOption('#mk-aplace', 'both');
    await page.click('#mk-asave'); await page.waitForSelector('#mk-alist >> text=Holiday video');
    ok(db.ads[0].media_kind === 'video' && /\.mp4$/.test(db.ads[0].media_path) && db.ads[0].placement === 'both', 'admin: video ad uploaded');
    // campaign count + draft + send
    await page.selectOption('#mk-ctier', 'gold'); await page.waitForFunction(() => /reaches 2 customers/.test(document.getElementById('mk-count').textContent));
    ok(true, 'admin: live recipient count updates with the audience (Gold → 2)');
    await page.selectOption('#mk-ctier', 'all'); await page.selectOption('#mk-cchan', 'sms'); await page.fill('#mk-cbody', 'x'.repeat(170));
    ok((await page.textContent('#mk-clen')).includes('2 texts'), 'admin: SMS length shows 2 texts for 170 characters');
    await page.fill('#mk-cname', 'SMS promo'); await page.click('#mk-csave'); await page.waitForSelector('#mk-clist >> text=SMS promo');
    ok(await page.locator('#mk-clist [data-csend]').count() === 0 && (await page.textContent('#mk-clist')).includes('SMS provider is connected'), 'admin: SMS draft has no send button, explains why');
    await page.selectOption('#mk-cchan', 'email'); await page.fill('#mk-cname', 'Payday email'); await page.fill('#mk-csubj', 'Payday treat'); await page.fill('#mk-cbody', 'Hello!'); await page.selectOption('#mk-cpromo', db.promos[0].id);
    await page.click('#mk-csave'); await page.waitForSelector('#mk-clist >> text=Payday email');
    await page.click('#mk-clist [data-csend]'); await page.waitForSelector('[data-cgo]');
    await page.screenshot({ path: OUT + 'm5-marketing-tab.png', fullPage: true });
    await page.click('[data-cgo]'); await page.waitForSelector('#mk-clist >> text=SENT');
    const send = calls.filter(c => c.action === 'campaign_send')[0];
    ok(send && send.expect === 5 && send.id === db.campaigns[0].id, 'admin: send passes the confirmed count (5) to the server');
    ok(errs.length === 0, 'admin: no script errors ' + errs.join(' | '));
    await ctx.close();
  }

  /* 6. owner edits a rider's profile: motorbike, plate and photo */
  {
    const { ctx, page, errs } = await newPage(browser, 1280);
    const RID = '00000000-0000-4000-8000-0000000000bb'; let upd = null, up = null;
    await ctx.addInitScript(([uid]) => {
      const s = { access_token: 'x.eyJzdWIiOiJ1In0.x', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id: uid, email: 'o@test', aud: 'authenticated', role: 'authenticated' } };
      localStorage.setItem('sb-ebvwhzchflwdrkgwshsl-auth-token', JSON.stringify(s));
    }, [UID]);
    await ctx.route(SB + '/**', r => {
      const req = r.request(), u = new URL(req.url()), path = u.pathname;
      if (path.startsWith('/storage/v1/object/team/')) { up = path; return json(r, { Key: path }); }
      if (path === '/functions/v1/admin-api') { const b = req.postDataJSON(); if (b.action === 'team_list') return json(r, { team: [{ user_id: RID, name: 'Rhoyd', email: 'r@t', role: 'rider', perms: ['deliver'], phone: '09171234567', active: true }] }); if (b.action === 'team_update') { upd = b; return json(r, { ok: true }); } return json(r, {}); }
      if (path === '/rest/v1/admins') return json(r, { user_id: UID, role: 'owner', perms: [], active: true });
      return json(r, /vnd\.pgrst\.object/.test(req.headers()['accept'] || '') ? {} : []);
    });
    await page.goto(B + '/admin.html#team'); await page.waitForSelector('#tm-list .tm[data-id]', { timeout: 15000 });
    await page.click('#tm-list [data-act=edit]');
    await page.fill('#tm-list [data-f=vehicle_model]', 'Honda Click 125'); await page.fill('#tm-list [data-f=vehicle_color]', 'Red'); await page.fill('#tm-list [data-f=plate]', 'abc 1234');
    await page.setInputFiles('#tm-list [data-f=photo]', { name: 'r.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    await page.click('#tm-list [data-act=save]'); await page.waitForFunction(() => document.getElementById('toast') && !document.getElementById('toast').hidden);
    ok(upd && upd.vehicle_model === 'Honda Click 125' && upd.vehicle_color === 'Red' && upd.plate === 'abc 1234' && new RegExp('^riders/' + RID + '/[0-9a-f]{18}\\.jpg$').test(upd.photo_path) && up && up.endsWith(upd.photo_path), 'team: rider motorbike, plate and photo saved (photo in private team storage)');
    ok(errs.length === 0, 'team: no script errors ' + errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
