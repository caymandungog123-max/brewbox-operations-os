// Checks that a rider the owner deleted can apply again, while a waiting application, an active or switched-off
// rider, and the block list still stop a second application. Node + local Postgres + test/fake_supabase.mjs.
// Run: test/run_rider_reapply_fn.sh
import * as esbuild from "esbuild";
import { makeSql, fakeClient } from "./fake_supabase.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const D = path.dirname(fileURLToPath(import.meta.url));
const sql = makeSql(process.env.PGURL);
let fails = 0; const ok = (c, m) => { if (c) console.log("  ok   " + m); else { fails++; console.log("  FAIL " + m); } };
globalThis.fetch = async (u) => { throw new Error("FAIL: tried to reach " + u); };
const handlers = {}; let current = null;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests-only-123456" })[k] }, serve: (h) => { handlers[current] = h; } };
globalThis.EdgeRuntime = { waitUntil: () => {} };
globalThis.__fake = fakeClient(sql);
current = "rider-apply";
const out = await esbuild.build({ entryPoints: [path.join(D, "../functions/rider-apply/index.ts")], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error",
  plugins: [{ name: "fake", setup(b) { b.onResolve({ filter: /^jsr:@supabase\/supabase-js/ }, () => ({ path: "fake", namespace: "fake" })); b.onResolve({ filter: /^npm:/ }, () => ({ path: "npm", namespace: "fake" })); b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: "export const createClient = () => globalThis.__fake; export default {};", loader: "js" })); } }] });
await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
const JPG = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(16000, 7)]).toString("base64");
let n = 0;
async function pre(phone) {
  const r = await handlers["rider-apply"](new Request("http://local/", { method: "POST", headers: { origin: "https://rider-tbb.onrender.com", "content-type": "application/json" }, body: JSON.stringify({ action: "precheck", phone }) }));
  const j = await r.json(); j._status = r.status; return j;
}
async function apply(phone, plate) {
  const body = { action: "submit", phone, full_name: "Juan Dela Cruz", birthdate: "1995-05-05", address: "Upper Jasaan, Jasaan", id_type: "Driver's license",
    vehicle_model: "Honda Click", vehicle_color: "Red", plate_no: plate || "ABC" + (100 + n++), agree: true, agree_terms: true, id_photo: JPG, license_photo: JPG, selfie: JPG };
  const r = await handlers["rider-apply"](new Request("http://local/", { method: "POST", headers: { origin: "https://rider-tbb.onrender.com", "content-type": "application/json", "x-forwarded-for": "9.9.9." + n }, body: JSON.stringify(body) }));
  const j = await r.json(); j._status = r.status; return j;
}
const RICO = "00000000-0000-0000-0000-000000000003", GONE = "00000000-0000-0000-0000-0000000000aa";
const seed = (ref, phone, status, uid) => sql`insert into rider_applications (ref, full_name, birthdate, phone, address, id_type, vehicle_model, vehicle_color, plate_no, status, rider_user_id, id_path, license_path, selfie_path, consent_version, consent_at)
  values (${ref}, 'Juan Dela Cruz', '1995-05-05', ${phone}, 'Upper Jasaan', 'Driver license', 'Click', 'Red', ${"P" + ref.slice(3)}, ${status}, ${uid}, 'x', 'x', 'x', 'v', now())`;

console.log("re-applying");
await seed("RA-WAIT1", "09171111111", "pending", null);
let j = await apply("09171111111");
ok(j._status === 409 && /already applied \(RA-WAIT1\)/.test(j.error), "a waiting application still stops a second one");
await seed("RA-LIVE1", "09170000003", "approved", RICO);
j = await apply("09170000003");
ok(j._status === 409 && /already an approved rider/.test(j.error), "an active rider is told to sign in instead");
await sql`update admins set active = false where user_id = ${RICO}`;
j = await apply("09170000003");
ok(j._status === 409 && /switched off/.test(j.error), "a switched-off rider is told to call the store");
j = await pre("09170000003");
ok(j._status === 409 && /switched off/.test(j.error), "step 1 tells them too, before the photos");
await seed("RA-GONE1", "09172222222", "approved", GONE); // approved, then deleted in the back office (no account any more)
j = await pre("09172222222");
ok(j._status === 200 && j.ok, "step 1 lets a deleted rider through before the photos");
j = await apply("09172222222");
ok(j._status === 200 && /^RA-/.test(j.ref), "a rider the owner deleted can apply again (" + j.ref + ")");
const [old] = await sql`select status, review_note from rider_applications where ref = 'RA-GONE1'`;
ok(old.status === "withdrawn" && /removed/.test(old.review_note), "the old approval is kept as history, marked withdrawn");
const [nw] = await sql`select status from rider_applications where ref = ${j.ref}`;
ok(nw.status === "pending", "the new application waits for your review");
j = await apply("09172222222");
ok(j._status === 409 && /already applied/.test(j.error), "and can't be sent twice");
await sql`insert into rider_blocklist (phone, reason) values ('09173333333', 'fake ID')`;
j = await apply("09173333333");
ok(j._status === 403, "the block list still stops a blocked number");
await sql`delete from rider_blocklist where phone = '09173333333'`;
j = await apply("09173333333");
ok(j._status === 200, "after UNBLOCK they can apply again");
await sql.end();
console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
