// Checks for the easy rider sign-in: owner setup link / reset (rider-admin), setup_open + password_login (rider-login),
// consent + password_done (rider-api). Node + local Postgres + test/fake_supabase.mjs. Run: test/run_rider_signin_fn.sh
import * as esbuild from "esbuild";
import { makeSql, fakeClient, auth } from "./fake_supabase.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const D = path.dirname(fileURLToPath(import.meta.url));
const sql = makeSql(process.env.PGURL);
let fails = 0; const ok = (c, m) => { if (c) console.log("  ok   " + m); else { fails++; console.log("  FAIL " + m); } };
globalThis.fetch = async (u) => { throw new Error("FAIL: tried to reach " + u); };
const waits = []; globalThis.EdgeRuntime = { waitUntil: (p) => waits.push(p) };
const handlers = {}; let current = null;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests-only-123456" })[k] }, serve: (h) => { handlers[current] = h; } };
globalThis.__fake = fakeClient(sql);
async function load(name) {
  current = name;
  const out = await esbuild.build({ entryPoints: [path.join(D, "../functions", name, "index.ts")], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error",
    plugins: [{ name: "fake", setup(b) { b.onResolve({ filter: /^jsr:@supabase\/supabase-js/ }, () => ({ path: "fake", namespace: "fake" })); b.onResolve({ filter: /^npm:/ }, () => ({ path: "npm", namespace: "fake" })); b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: "export const createClient = () => globalThis.__fake; export default {};", loader: "js" })); } }] });
  await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
}
for (const f of ["rider-admin", "rider-login", "rider-api"]) await load(f);
async function call(fn, who, body) {
  const h = { origin: "https://rider-tbb.onrender.com", "content-type": "application/json", "x-forwarded-for": "1.2.3.4" }; if (who) h.authorization = "Bearer " + who;
  const r = await handlers[fn](new Request("http://local/", { method: "POST", headers: h, body: JSON.stringify(body) }));
  await Promise.all(waits.splice(0)); const j = await r.json(); j._status = r.status; return j;
}
const OWNER = "00000000-0000-0000-0000-000000000001", RICO = "00000000-0000-0000-0000-000000000003";
await sql`update admins set must_change_password = true where user_id = ${RICO}`;

console.log("owner");
let j = await call("rider-admin", RICO, { action: "reset_login", user_id: RICO });
ok(j._status === 403, "a rider can't reset logins");
j = await call("rider-admin", OWNER, { action: "reset_login", user_id: RICO });
ok(j.ok && /^[a-z]+\d{4}$/.test(j.temp_password), "reset gives an easy temporary password (" + j.temp_password + ")");
ok(/^https:\/\/rider-tbb\.onrender\.com\/rider\.html\?setup=[0-9a-f]{48}$/.test(j.setup_url), "and a setup link on the rider address");
ok(j.phone === "09170000003", "with the rider's mobile number as their sign-in");
const temp = j.temp_password, token1 = j.setup_url.split("setup=")[1];
j = await call("rider-admin", OWNER, { action: "setup_link", email: "rico@x" });
ok(j.ok && j.temp_password === null && j.setup_url, "link only (no password change) by email");
const token2 = j.setup_url.split("setup=")[1];

console.log("rider-login");
j = await call("rider-login", null, { action: "setup_open", token: token1 });
ok(j._status === 410, "older link stops working once a newer one is made");
j = await call("rider-login", null, { action: "setup_open", token: token2 });
ok(j.ok && j.token_hash === "magic:rico@x" && j.login === "09170000003" && j.name === "Rico", "setup link signs Rico in and shows his mobile number");
j = await call("rider-login", null, { action: "password_login", login: "0917 000 0003", password: temp });
ok(j.ok && j.access_token, "mobile number + temporary password signs in (spaces ok)");
j = await call("rider-login", null, { action: "password_login", login: "rico@x", password: temp });
ok(j.ok, "email + password also works");
for (let i = 0; i < 6; i++) j = await call("rider-login", null, { action: "password_login", login: "09170000003", password: "wrong" + i });
ok(j._status === 401 && /don’t match/.test(j.error), "wrong password: plain message");
j = await call("rider-login", null, { action: "password_login", login: "09170000003", password: temp });
ok(j._status === 429, "after 6 wrong tries in 15 minutes it pauses, even with the right password");
j = await call("rider-login", null, { action: "password_login", login: "09179999999", password: "x" });
ok(j._status === 401, "unknown number gets the same answer as a wrong password");
await sql`delete from rider_login_fails`;

console.log("rider-api");
j = await call("rider-api", RICO, { action: "me" });
ok(j.privacy_ok === false && j.must_change_password === true && j.login === "09170000003" && j.privacy_version, "first sign-in: privacy and password steps needed");
j = await call("rider-api", RICO, { action: "consent", agree: false, version: j.privacy_version });
ok(j._status === 422, "must tick I agree");
j = await call("rider-api", RICO, { action: "consent", agree: true, version: "2026-12-22" });
ok(j.ok, "privacy agreed");
j = await call("rider-api", RICO, { action: "password_done" });
j = await call("rider-api", RICO, { action: "me" });
ok(j.privacy_ok === true && j.must_change_password === false, "both steps done");
const [c] = await sql`select privacy_consent_at, privacy_consent_version from admins where user_id = ${RICO}`;
ok(c.privacy_consent_at && c.privacy_consent_version === "2026-12-22", "agreement recorded with date and version");
j = await call("rider-login", null, { action: "setup_open", token: token2 });
ok(j._status === 410, "setup link is used up once the password is set");
await sql`update admins set active = false where user_id = ${RICO}`;
j = await call("rider-login", null, { action: "password_login", login: "09170000003", password: temp });
ok(j._status === 401, "switched-off rider can't sign in");
await sql.end();
console.log(fails ? fails + " FAILED" : "all passed"); process.exit(fails ? 1 : 0);
