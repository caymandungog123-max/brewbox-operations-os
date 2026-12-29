// Catering page at phone width (jsdom): Iced 12 oz and Iced 16 oz can't be picked together. Serve website/ on :8799 first:
//   npx http-server website -p 8799 -a 127.0.0.1 -s -c-1 &  then  NODE_PATH=<folder with jsdom> node backend/test/size_clash_jsdom.js
const { JSDOM, ResourceLoader, VirtualConsole } = require('jsdom');
let fails = 0; const ok = (c, m) => { console.log((c ? '  ok  ' : '  FAIL ') + m); if (!c) fails++; };
class L extends ResourceLoader { fetch(url, o) { return /^http:\/\/127\.0\.0\.1/.test(url) ? super.fetch(url, o) : Promise.resolve(Buffer.from('')); } }
const errs = [], vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/Not implemented|scrollIntoView|matchMedia/.test(e.message)) errs.push(e.message); });
let sent = null;
const res = (x) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(x) });
function fakeFetch(u, o) {
  u = String(u);
  if (u.includes('catering_settings')) return res([{ accepting: true, min_pax: 50, lead_days: 0, cup_price: 175, show_prices: true, auto_bill: true, event_types: ['Birthday'] }]);
  if (u.includes('/products')) return res([{ id: 'p1', name: 'Spanish Latte', category: 'Coffee', available: true, sizes: [{ label: 'Hot 8 oz' }, { label: 'Iced 12 oz' }, { label: 'Iced 16 oz' }] }]);
  if (u.includes('catering_sizes')) return res([{ label: 'Hot 8 oz', canon: 'hot 8 oz' }, { label: 'Iced 12 oz', canon: 'iced 12 oz' }, { label: 'Iced 16 oz', canon: 'iced 16 oz' }]);
  if (u.includes('catering_size_clashes')) return res([['iced 12 oz', 'iced 16 oz']]);
  if (u.includes('/functions/v1/catering')) { sent = JSON.parse(o.body); return res({ error: 'x' }); }
  return res([]);
}
(async () => {
  const dom = await JSDOM.fromURL('http://127.0.0.1:8799/catering.html', { runScripts: 'dangerously', resources: new L(), pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) { w.fetch = fakeFetch; w.innerWidth = 390; w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {} }); w.Element.prototype.scrollIntoView = function () {}; w.scrollTo = () => {}; w.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} }; } });
  const w = dom.window, d = w.document; await new Promise(r => setTimeout(r, 1500));
  const chip = l => Array.from(d.querySelectorAll('#ct-sizes .chip')).find(b => b.textContent === l);
  const dis = l => chip(l).disabled, tap = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  ok(!!chip('Iced 16 oz'), 'three sizes shown');
  tap(Array.from(d.querySelectorAll('#ct-drinks .chip')).find(b => b.textContent === 'Spanish Latte'));
  ok(!dis('Hot 8 oz') && !dis('Iced 12 oz') && !dis('Iced 16 oz'), 'nothing picked: all three can be tapped');
  tap(chip('Hot 8 oz')); tap(chip('Iced 12 oz'));
  ok(dis('Iced 16 oz') && !dis('Hot 8 oz'), '8 oz + 12 oz picked: 16 oz iced greyed out');
  ok(!d.getElementById('ct-sizes-x').hidden, 'note: ' + d.getElementById('ct-sizes-x').textContent);
  chip('Iced 16 oz').click(); // a disabled button ignores taps
  ok(chip('Iced 16 oz').getAttribute('aria-pressed') === 'false', 'tapping greyed 16 oz does nothing');
  tap(chip('Iced 12 oz'));
  ok(!dis('Iced 16 oz') && !dis('Iced 12 oz') && d.getElementById('ct-sizes-x').hidden, '12 oz untapped: 16 oz free again, note gone');
  tap(chip('Iced 16 oz'));
  ok(dis('Iced 12 oz') && !dis('Hot 8 oz'), '8 oz + 16 oz picked: 12 oz greyed out');
  tap(chip('Hot 8 oz'));
  ok(dis('Iced 12 oz') && !dis('Hot 8 oz'), '16 oz alone: 12 oz still greyed, 8 oz free');
  d.querySelectorAll('#ct-sizes .chip').forEach(b => { b.disabled = false; b.setAttribute('aria-pressed', 'true'); });
  d.getElementById('ct-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
  const e = d.getElementById('e-sizes');
  ok(!e.hidden && e.textContent.includes('can’t be in the same order'), 'forced 12 + 16: form refuses: ' + e.textContent);
  ok(sent === null, 'nothing sent');
  ok(errs.length === 0, 'no page errors ' + errs.join(' | '));
  console.log(fails ? fails + ' FAILED' : 'PASSED'); process.exit(fails ? 1 : 0);
})();
