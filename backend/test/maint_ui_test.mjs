// Customer maintenance card (website/assets/maint.js) and the back-office time helpers, in Node 22 with a tiny fake page. Nothing to install:
//   node backend/test/maint_ui_test.mjs
import fs from "node:fs"; import vm from "node:vm"; import path from "node:path"; import { fileURLToPath } from "node:url";
const D = path.dirname(fileURLToPath(import.meta.url)), WEB = path.join(D, "../../website/assets");
let fails = 0; const ok = (c, m) => { if (c) console.log("  ok   " + m); else { fails++; console.log("  FAIL " + m); } };
const H = 36e5, now = Date.now(), iso = (ms) => new Date(now + ms).toISOString();

function page(rows) {
  const el = (attr) => ({ attrs: { "data-tbb-maint": attr }, hidden: true, innerHTML: "", getAttribute(k) { return this.attrs[k]; },
    querySelector(sel) { const self = this; if (sel === ".tbm-foot" && self.innerHTML.includes("tbm-foot")) return { insertAdjacentHTML(_, h) { self.innerHTML = self.innerHTML.replace('<div class="tbm-foot">', '<div class="tbm-foot">' + h); } }; return null; } });
  const compact = el(""), full = el("full"), events = [], store = {};
  const doc = { hidden: false, head: { appendChild() {} }, createElement: () => ({}), addEventListener() {},
    querySelectorAll: (s) => s === "[data-tbb-maint]" ? [compact, full] : [], dispatchEvent: (e) => events.push(e) };
  const ctx = { window: {}, document: doc, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    setInterval() {}, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } }, Date, Math, JSON, String, Number, Array, Object, isFinite, encodeURIComponent,
    fetch: async (url) => ({ ok: true, headers: { get: () => null }, json: async () => rows, url }) };
  ctx.window.TBB = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_KEY: "k" };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(WEB, "maint.js"), "utf8"), ctx);
  return { ctx, compact, full, events };
}
const tick = () => new Promise((r) => setTimeout(r, 20));
const base = { pause_orders: true, finished_at: null, progress: [], updated_at: iso(0) };

// 1. nothing scheduled
let p = page([]); await tick();
ok(p.compact.hidden && p.compact.innerHTML === "", "no maintenance: nothing on home/menu");
ok(/All systems normal/.test(p.full.innerHTML), "status page says all normal");

// 2. upcoming
p = page([{ ...base, id: 1, title: "Payment upgrade", details: "New checkout\n- Faster menu", starts_at: iso(2 * H + 6e4), ends_at: iso(4 * H) }]); await tick();
ok(!p.compact.hidden && /SCHEDULED/.test(p.compact.innerHTML) && /Payment upgrade/.test(p.compact.innerHTML), "upcoming: scheduled card with title");
ok(/2 hr \d+ min/.test(p.compact.innerHTML) && /until it starts/.test(p.compact.innerHTML), "upcoming: countdown to start");
ok(/Online ordering pauses/.test(p.compact.innerHTML), "upcoming: says ordering will pause");
ok(/<li>New checkout<\/li><li>Faster menu<\/li>/.test(p.compact.innerHTML), "what we're updating listed, bullets cleaned");
ok(/Philippine time/.test(p.compact.innerHTML) && /data-tbm-x/.test(p.compact.innerHTML), "time zone shown, Got it button");
ok(!p.ctx.window.TBBMaint.paused(), "not paused before it starts");

// 3. running, with progress notes, and a second one scheduled
p = page([{ ...base, id: 2, title: "Server move", details: "", starts_at: iso(-30 * 6e4), ends_at: iso(30 * 6e4),
  progress: [{ at: iso(-20 * 6e4), text: "Started" }, { at: iso(-5 * 6e4), text: "Halfway <b>done</b>" }] },
  { ...base, id: 3, title: "Later work", details: null, starts_at: iso(30 * H), ends_at: iso(31 * H) }]); await tick();
ok(/HAPPENING NOW/.test(p.compact.innerHTML) && /until we’re back/.test(p.compact.innerHTML), "running: happening-now card");
ok(/Online ordering is paused/.test(p.compact.innerHTML) && /progressbar/.test(p.compact.innerHTML), "running: ordering paused + progress bar");
ok(/Halfway &lt;b&gt;done&lt;\/b&gt;/.test(p.compact.innerHTML) && !/>Started</.test(p.compact.innerHTML), "running: latest note only, safely escaped");
ok(!/data-tbm-x/.test(p.compact.innerHTML), "running: cannot be dismissed");
ok(/\+ 1 more scheduled/.test(p.compact.innerHTML), "running: mentions the other scheduled one");
ok(p.ctx.window.TBBMaint.paused(), "paused while running");
ok((p.full.innerHTML.match(/class="tbm /g) || []).length === 2 && p.full.innerHTML.indexOf("Server move") < p.full.innerHTML.indexOf("Later work"), "status page: both, running first");
ok(/Started/.test(p.full.innerHTML), "status page: all notes");

// 4. notice only
p = page([{ ...base, id: 4, pause_orders: false, title: "New menu photos", details: "", starts_at: iso(-6e4), ends_at: iso(H) }]); await tick();
ok(/keep ordering/.test(p.compact.innerHTML) && !p.ctx.window.TBBMaint.paused(), "notice-only: ordering stays open");

// 5. finished early, still shown for a day; older ones not on home
p = page([{ ...base, id: 5, title: "Done job", details: "", starts_at: iso(-3 * H), ends_at: iso(H), finished_at: iso(-H) },
  { ...base, id: 6, title: "Old job", details: "", starts_at: iso(-80 * H), ends_at: iso(-79 * H) }]); await tick();
ok(/COMPLETED/.test(p.compact.innerHTML) && /Done job/.test(p.compact.innerHTML) && /open again/.test(p.compact.innerHTML), "finished: completed card, ordering open again");
ok(!/Old job/.test(p.compact.innerHTML) && /Old job/.test(p.full.innerHTML), "older than a day: only on the status page");
ok(!p.ctx.window.TBBMaint.paused(), "not paused after finishing");

// 6. back office: Manila wall time <-> instant, store-hours count
const a = fs.readFileSync(path.join(WEB, "admin.js"), "utf8");
const grab = (n) => { const i = a.indexOf("  function " + n + "("); return a.slice(i, a.indexOf("\n  function ", i + 5) + 1); };
const h = {}; vm.createContext(h); vm.runInContext([grab("mtParts"), grab("mtIso"), grab("mtOpenMins")].join("") + "this.p=mtParts;this.i=mtIso;this.o=mtOpenMins;", h);
ok(h.i("2026-12-31", "02:00").toISOString() === "2026-12-30T18:00:00.000Z", "2:00 AM Dec 31 Manila = 6 PM Dec 30 UTC");
ok(JSON.stringify(h.p("2026-12-30T18:00:00.000Z")) === '{"d":"2026-12-31","t":"02:00"}', "shown back as Dec 31, 02:00");
ok(h.o(h.i("2026-12-31", "22:00"), h.i("2027-01-01", "01:00")) === 60, "10 PM – 1 AM: 1 hr inside store hours");
ok(h.o(h.i("2026-12-31", "23:00"), h.i("2027-01-01", "06:00")) === 0, "11 PM – 6 AM: all outside store hours");
console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
