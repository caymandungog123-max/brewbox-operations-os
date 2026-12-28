// Delivery fee by the customer's live GPS pin: place-order charges the rate of the official barangay the pin is in, ignores the
// customer's tap, and refuses a pin far from the phone's GPS. Node + local Postgres (rates and map from the migration).
// Run: test/run_zone_gps.sh
import * as esbuild from "esbuild";
import postgres from "postgres";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
const D = path.dirname(fileURLToPath(import.meta.url));
const sql = postgres(process.env.PGURL, { host: "/tmp", port: Number(new URL(process.env.PGURL).port) || 55432, max: 1, onnotice: () => {}, types: { numeric: { to: 1700, from: [1700], parse: Number, serialize: String }, int8: { to: 20, from: [20], parse: Number, serialize: String } } });
let fails = 0; const ok = (c, m) => { if (c) console.log("  ok   " + m); else { fails++; console.log("  FAIL " + m); } };

const ZONES = await sql`select * from delivery_zones where active order by sort, fee`;
const AREAS = await sql`select * from barangay_areas`;
const ST0 = (await sql`select * from store_settings where id = 1`)[0];
let ST = { ...ST0, ordering_open: true, delivery: true, store_lat: 8.652959, store_lng: 124.755368, accept_cash: true, require_account: false };
const TABLES = () => ({ store_settings: [ST], delivery_zones: ZONES, barangay_areas: AREAS, payment_settings: [{ id: 1, env: "production" }],
  products: [{ id: "americano", name: "Americano", available: true, sizes: [{ label: "Hot 8 oz", price: 160 }] }] });
function from(t) {
  let rows = TABLES()[t] || []; const q = {
    select() { return q; }, eq(k, v) { rows = rows.filter((r) => r[k] === v || String(r[k]) === String(v)); return q; }, in(k, vs) { rows = rows.filter((r) => vs.includes(r[k])); return q; },
    order() { return q; }, limit() { return q; }, single: async () => ({ data: rows[0] ?? null, error: rows[0] ? null : { message: "none" } }), maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then(res, rej) { return Promise.resolve({ data: rows, error: null }).then(res, rej); },
    insert() { throw new Error("FAIL: test tried to save an order"); },
  }; return q;
}
globalThis.__fake = { from, rpc: async () => ({ data: null }) };
globalThis.fetch = async (u) => { throw new Error("FAIL: tried to reach " + u); };
let handler = null;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "x" })[k] }, serve: (h) => { handler = h; } };
globalThis.EdgeRuntime = { waitUntil: () => {} };
const out = await esbuild.build({ entryPoints: [path.join(D, "../functions/place-order/index.ts")], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error",
  plugins: [{ name: "fake", setup(b) { b.onResolve({ filter: /^(jsr:|npm:)/ }, () => ({ path: "fake", namespace: "fake" })); b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: "export const createClient = () => globalThis.__fake; export default {};", loader: "js" })); } }] });
await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
const G = createRequire(import.meta.url)(path.join(D, "../../website/assets/zonegeo.js"));

// What does the server charge? A wrong delivery_fee makes place-order answer with its own fee (409) before anything is saved.
async function order(pinAt, gpsAt, extra = {}) {
  const body = { name: "Juan Dela Cruz", phone: "09171234567", order_type: "delivery", delivery_consent: "dlv-2026-12-14.2", payment: "cash", delivery_landmark: "blue gate",
    items: [{ id: "americano", size: 0, qty: 1 }], delivery_fee: -1, drop: pinAt ? { ...pinAt, acc: 8 } : undefined, gps: gpsAt === undefined ? (pinAt ? { ...pinAt, acc: 12, age: 4000 } : undefined) : gpsAt, ...extra };
  const r = await handler(new Request("http://local/", { method: "POST", headers: { origin: "https://thebrewbox.onrender.com", "content-type": "application/json" }, body: JSON.stringify(body) }));
  const j = await r.json(); const m = /delivery fee is now ₱(\d+)/.exec(j.error || ""); return { status: r.status, fee: m ? +m[1] : null, j };
}
const zoneBy = (n) => ZONES.find((z) => z.name === n);
const areaBy = (n, t = "Jasaan") => AREAS.find((a) => a.name === n && a.town === t);
function inner(a) { // a point well inside the barangay: the grid point farthest from its edge
  let best = null;
  for (let i = 1; i < 40; i++) for (let j = 1; j < 40; j++) {
    const p = { lat: a.min_lat + (a.max_lat - a.min_lat) * i / 40, lng: a.min_lng + (a.max_lng - a.min_lng) * j / 40 };
    if (!G.inArea(a, p)) continue;
    let d = 1e9; for (const poly of a.geom) for (const ring of poly) for (const c of ring) d = Math.min(d, G.meters(p, { lat: c[1], lng: c[0] }));
    if (!best || d > best.d) best = { p, d };
  }
  return best.p;
}
const move = (p, mN, mE) => ({ lat: p.lat + mN / 110570, lng: p.lng + mE / (111320 * Math.cos(p.lat * Math.PI / 180)) });

console.log("fee comes from where the pin is");
const STORE = { lat: 8.652959, lng: 124.755368 };
let r = await order(STORE, undefined, { zone: zoneBy("Kimaya").id });
ok(r.status === 409 && r.fee === 25, `at the store (Upper Jasaan), even after tapping Kimaya: ₱${r.fee} (₱25)`);
r = await order({ lat: 8.65365604718287, lng: 124.747844004937 }, undefined, { zone: zoneBy("Upper Jasaan").id });
ok(r.fee === 30, `in Lower Jasaan, even after tapping Upper Jasaan: ₱${r.fee} (₱30)`);
for (const z of ZONES) {
  for (const ps of z.areas) {
    const a = AREAS.find((x) => x.psgc === ps), p = inner(a); r = await order(p);
    if (z.name !== "Villanueva" || ps === z.areas[0]) ok(r.fee === z.fee, `pin inside ${a.name}, ${a.town}: ₱${r.fee} (${z.name} ₱${z.fee})`);
    else if (r.fee !== z.fee) ok(false, `pin inside ${a.name}, Villanueva: ₱${r.fee}`);
  }
}
const vill = zoneBy("Villanueva").areas.length; let vOk = 0;
for (const ps of zoneBy("Villanueva").areas) { const rr = await order(inner(AREAS.find((x) => x.psgc === ps))); if (rr.fee === 155) vOk++; }
ok(vOk === vill, `all ${vill} Villanueva barangays charge ₱155 (${vOk}/${vill})`);
for (const [n, z] of [["Lower Jasaan", 30], ["Kimaya", 40], ["Aplaya", 80], ["SOLANA", 65], ["LUZ BANSON", 60]]) {
  const zz = zoneBy(n); if (zz.lat == null) continue; r = await order({ lat: zz.lat, lng: zz.lng }); ok(r.fee === z, `at ${n}'s learned delivery point: ₱${r.fee} (₱${z})`);
}

console.log("places we don't deliver to");
r = await order(inner(areaBy("Corrales")));
ok(r.status === 422 && /We don’t deliver to Corrales, Jasaan yet/.test(r.j.fields?.delivery_pin || ""), "Corrales (no rate) is refused by name: " + (r.j.fields?.delivery_pin || r.j.error));
r = await order({ lat: 8.75, lng: 124.70 });
ok(r.status === 422 && /outside our delivery area/.test(r.j.fields?.delivery_pin || ""), "a pin outside Jasaan and Villanueva is refused");

console.log("the pin has to stay near the phone");
const lowJ = { lat: 8.65365604718287, lng: 124.747844004937 };
r = await order(STORE, { ...lowJ, acc: 10, age: 3000 });
ok(r.status === 422 && /m from where your phone is/.test(r.j.fields?.delivery_pin || ""), "phone in Lower Jasaan, pin dragged to the store 830 m away: refused");
r = await order(move(STORE, 120, 0), { ...STORE, acc: 10, age: 3000 });
ok(r.fee === 25, "pin moved 120 m (within 150 m) is fine: ₱" + r.fee);
r = await order(move(STORE, 200, 0), { ...STORE, acc: 10, age: 3000 });
ok(r.status === 422, "pin moved 200 m is refused");
r = await order(STORE, null);
ok(r.status === 422 && /Use my location/.test(r.j.fields?.delivery_pin || ""), "no GPS reading: refused, asks to tap Use my location");
r = await order(STORE, { ...STORE, acc: 650, age: 1000 });
ok(r.status === 422 && /too rough/.test(r.j.fields?.delivery_pin || ""), "GPS ±650 m: refused as too rough");
r = await order(STORE, { ...STORE, acc: 10, age: 30 * 60e3 });
ok(r.status === 422 && /a while ago/.test(r.j.fields?.delivery_pin || ""), "GPS reading 30 min old: refused");
r = await order(null, { ...lowJ, acc: 15, age: 1000 });
ok(r.fee === 30, "GPS only (no pin moved): the phone's spot is used: ₱" + r.fee);

console.log("owner switch OFF = the old way (customer taps)");
ST = { ...ST, zone_by_gps: false };
r = await order(lowJ, null, { zone: zoneBy("Upper Jasaan").id });
ok(r.fee === 25, "switch OFF: the tapped Upper Jasaan rate is used (₱" + r.fee + ")");
ST = { ...ST, zone_by_gps: true };

console.log("customer app and server agree");
const { matchZone } = await import("data:text/javascript;base64," + Buffer.from((await esbuild.build({ entryPoints: [path.join(D, "../functions/place-order/zones.ts")], bundle: true, write: false, format: "esm", logLevel: "error" })).outputFiles[0].text).toString("base64"));
let same = 0, N = 3000, lo = { lat: 8.54, lng: 124.73 }, hi = { lat: 8.71, lng: 124.84 };
for (let i = 0; i < N; i++) { const p = { lat: lo.lat + Math.random() * (hi.lat - lo.lat), lng: lo.lng + Math.random() * (hi.lng - lo.lng) }; const a = G.match(ZONES, AREAS, p), b = matchZone(ZONES, AREAS, p); if ((a.zone?.id ?? null) === (b.zone?.id ?? null) && (a.area?.psgc ?? null) === (b.area?.psgc ?? null)) same++; }
ok(same === N, `same barangay and rate for ${same}/${N} random pins`);
ok(!ZONES.some((z) => z.name === "Nahalinan" && (z.areas.length || z.lat != null)), "Nahalinan has no map area or point yet, so no pin can land on it");

await sql.end();
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
process.exit(fails ? 1 : 0);
