// End-to-end checks for functions/rider-pay (owner) and the new rider-api actions (pay, pay_sign, inbox), run under Node
// against a local Postgres that has the rider pay migration. supabase-js is replaced by test/fake_supabase.mjs and every
// outside call (push, Google) is refused. Run: test/run_rider_pay_fn.sh
import * as esbuild from "esbuild";
import { makeSql, fakeClient, storage } from "./fake_supabase.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const D = path.dirname(fileURLToPath(import.meta.url));
const sql = makeSql(process.env.PGURL);
let fails = 0;
const ok = (c, m) => { if (c) console.log("  ok   " + m); else { fails++; console.log("  FAIL " + m); } };
globalThis.fetch = async (u) => { throw new Error("FAIL: tried to reach " + u); };
const waits = [];
globalThis.EdgeRuntime = { waitUntil: (p) => waits.push(p) };
const handlers = {};
let current = null;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "x" })[k] }, serve: (h) => { handlers[current] = h; } };
globalThis.__fake = fakeClient(sql);

async function load(name) {
  current = name;
  const out = await esbuild.build({
    entryPoints: [path.join(D, "../functions", name, "index.ts")], bundle: true, write: false, format: "esm", platform: "node", logLevel: "error",
    plugins: [{ name: "fake", setup(b) {
      b.onResolve({ filter: /^jsr:@supabase\/supabase-js/ }, () => ({ path: "fake", namespace: "fake" }));
      b.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: "export const createClient = () => globalThis.__fake;", loader: "js" }));
    } }],
  });
  await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));
}
await load("rider-pay"); await load("rider-api");
async function call(fn, who, body) {
  const r = await handlers[fn](new Request("http://local/", { method: "POST", headers: { authorization: "Bearer " + who, origin: "https://rider-tbb.onrender.com", "content-type": "application/json" }, body: JSON.stringify(body) }));
  await Promise.all(waits.splice(0));
  const j = await r.json(); j._status = r.status; j._cors = r.headers.get("access-control-allow-origin"); return j;
}
const OWNER = "00000000-0000-0000-0000-000000000001", CASH = "00000000-0000-0000-0000-000000000002", RICO = "00000000-0000-0000-0000-000000000003", MIA = "00000000-0000-0000-0000-000000000004";
const PNG = "data:image/png;base64," + Buffer.alloc(900, 7).toString("base64");
const JPG = "data:image/jpeg;base64," + Buffer.alloc(5000, 9).toString("base64");

console.log("rider-pay (owner)");
let j = await call("rider-pay", CASH, { action: "overview" });
ok(j._status === 403, "a cashier can't open rider pay");
j = await call("rider-pay", RICO, { action: "overview" });
ok(j._status === 403, "a rider can't open rider pay");
j = await call("rider-pay", OWNER, { action: "overview" });
const rico = () => j.riders.find((r) => r.id === RICO);
ok(j.settings.share_pct === 100 && j.settings.days === 1 && j.settings.time === "13:00", "default rule: 100%, next day 1:00 PM");
ok(rico().ready === 50 && rico().waiting === 0, "Rico: ₱50 ready from the old delivery");

// a new delivery today
await sql`insert into orders (ref, rider_id, delivery_fee, status, delivered_at) values ('N-1', ${RICO}, 60, 'completed', now())`;
j = await call("rider-pay", OWNER, { action: "overview" });
ok(rico().waiting === 60 && rico().next_release, "new delivery: ₱60 waiting with a release time");
const rel = new Date(rico().next_release);
ok(new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", hour12: false }).format(rel) === "13", "release is at 1 PM Manila");

j = await call("rider-pay", OWNER, { action: "settings_save", share_pct: 120, days: 1, time: "13:00" });
ok(j._status === 422, "share over 100% refused");
j = await call("rider-pay", OWNER, { action: "settings_save", share_pct: 80, days: 2, time: "09:30" });
ok(j.ok && j.settings.share_pct === 80 && j.settings.days === 2 && j.settings.time === "09:30", "rule saved: 80%, 2 days, 9:30 AM");

// move waiting pay to the past -> ready
j = await call("rider-pay", OWNER, { action: "move", rider_id: RICO, release_at: new Date(Date.now() - 60000).toISOString() });
ok(j.ok && j.moved === 1, "moved 1 waiting delivery");
j = await call("rider-pay", OWNER, { action: "overview" });
ok(rico().ready === 110 && rico().waiting === 0, "after move: ₱110 ready");

// cash payout needs a signature or ask_rider
j = await call("rider-pay", OWNER, { action: "payout", rider_id: RICO, method: "cash" });
ok(j._status === 422, "cash without signature refused");
j = await call("rider-pay", OWNER, { action: "payout", rider_id: RICO, method: "cash", signature: PNG });
ok(j.ok && j.amount === 110 && j.status === "paid" && j.deliveries === 2, "cash ₱110 signed at the store = paid");
ok(Object.keys(storage["rider-pay"] || {}).some((p) => p.startsWith("signatures/" + RICO)), "signature image saved privately");
j = await call("rider-pay", OWNER, { action: "payout", rider_id: RICO, method: "cash", signature: PNG });
ok(j._status === 409 && /Nothing to pay/.test(j.error), "second payout refused (no double pay)");
ok(Object.keys(storage["rider-pay"]).filter((p) => p.startsWith("signatures/")).length === 1, "refused payout leaves no stray signature");

// GCash
await sql`insert into orders (ref, rider_id, delivery_fee, status, delivered_at) values ('N-2', ${RICO}, 50, 'completed', now())`;
j = await call("rider-pay", OWNER, { action: "payout", rider_id: RICO, method: "gcash", early: true, gcash_ref: "12", receipt: JPG });
ok(j._status === 422, "GCash with a too-short reference refused");
j = await call("rider-pay", OWNER, { action: "payout", rider_id: RICO, method: "gcash", early: true, gcash_ref: "1023 456 789", gcash_number: "0917 123 4567" });
ok(j._status === 422, "GCash without a receipt photo refused");
j = await call("rider-pay", OWNER, { action: "payout", rider_id: RICO, method: "gcash", gcash_ref: "1023456789", receipt: JPG });
ok(j._status === 409, "GCash without early: nothing released yet (₱40 waits)");
j = await call("rider-pay", OWNER, { action: "payout", rider_id: RICO, method: "gcash", early: true, gcash_ref: "1023 456 789", gcash_number: "0917 123 4567", receipt: JPG, note: "Dec 22" });
ok(j.ok && j.amount === 40 && j.status === "paid", "early GCash ₱40 (80% of ₱50) recorded");

// ask rider to sign in the app
await sql`insert into orders (ref, rider_id, delivery_fee, status, delivered_at) values ('M-1', ${MIA}, 70, 'completed', now() - interval '3 days')`;
j = await call("rider-pay", OWNER, { action: "payout", rider_id: MIA, method: "cash", ask_rider: true });
ok(j.ok && j.status === "awaiting_signature" && j.amount === 56, "Mia: ₱56 cash sent to her app to sign");
const miaPay = j.payout_id;

j = await call("rider-pay", OWNER, { action: "rider", rider_id: RICO });
ok(j.payouts.length === 2 && j.payouts.every((p) => (p.signature_url || p.receipt_url) && !("signature_path" in p && p.signature_path)), "Rico's profile: 2 cash-outs with proof links, no storage paths");
ok(j.earnings.length >= 3, "Rico's profile lists each delivery's pay");

console.log("rider-api (rider app)");
j = await call("rider-api", MIA, { action: "pay" });
ok(j.payouts.length === 1 && j.payouts[0].status === "awaiting_signature" && j.ready === 0, "Mia sees ₱56 waiting for her signature");
ok(j.rule.share_pct === 80 && j.rule.time === "09:30", "Mia sees the pay rule");
j = await call("rider-api", RICO, { action: "pay_sign", id: miaPay, signature: PNG });
ok(j._status === 403, "Rico can't sign Mia's cash-out");
j = await call("rider-api", MIA, { action: "pay_sign", id: miaPay, signature: "data:image/png;base64,AAAA" });
ok(j._status === 422, "an empty signature is refused");
j = await call("rider-api", MIA, { action: "pay_sign", id: miaPay, signature: PNG });
ok(j.ok, "Mia signs in her app");
j = await call("rider-api", MIA, { action: "pay_sign", id: miaPay, signature: PNG });
ok(j._status === 409, "signing twice refused");
j = await call("rider-pay", OWNER, { action: "payout_cancel", id: miaPay });
ok(j._status === 409, "a signed cash-out can't be cancelled");
const [p] = await sql`select status, signed_on from rider_payouts where id = ${miaPay}`;
ok(p.status === "paid" && p.signed_on === "rider_app", "payout now paid, signed in the app");

// cancel an unsigned one
await sql`insert into orders (ref, rider_id, delivery_fee, status, delivered_at) values ('M-2', ${MIA}, 10, 'completed', now() - interval '3 days')`;
j = await call("rider-pay", OWNER, { action: "payout", rider_id: MIA, method: "cash", ask_rider: true });
j = await call("rider-pay", OWNER, { action: "payout_cancel", id: j.payout_id, reason: "rider absent" });
ok(j.ok, "unsigned cash-out cancelled");
j = await call("rider-pay", OWNER, { action: "overview" });
ok(j.riders.find((r) => r.id === MIA).ready === 8, "its ₱8 is back to ready to collect");

console.log("messages");
j = await call("rider-pay", OWNER, { action: "msg_send", kind: "memo", title: "Helmet rule", body: "Always wear your helmet.\nNo exceptions." });
ok(j.ok && j.riders === 2, "memo to all riders (2)");
const memo = j.id;
j = await call("rider-pay", OWNER, { action: "msg_send", kind: "announcement", rider_id: MIA, title: "Great job", body: "Thanks for the rush hour." });
ok(j.ok && j.riders === 1, "personal message to Mia");
j = await call("rider-pay", OWNER, { action: "msg_send", kind: "nope", title: "x", body: "y" });
ok(j._status === 422, "unknown type refused");
j = await call("rider-api", RICO, { action: "inbox" });
ok(j.messages.length === 1 && j.unread === 1 && j.to_ack === 1, "Rico sees only the memo (not Mia's), unread, needs confirming");
j = await call("rider-api", RICO, { action: "inbox_read", ids: [memo, 99999] });
j = await call("rider-api", RICO, { action: "inbox" });
ok(j.unread === 0 && j.to_ack === 1, "read, but memo still needs confirming");
j = await call("rider-api", RICO, { action: "inbox_ack", id: memo });
j = await call("rider-api", RICO, { action: "inbox" });
ok(j.to_ack === 0 && j.messages[0].ack_at, "Rico confirmed the memo");
j = await call("rider-api", MIA, { action: "inbox" });
ok(j.messages.length === 2 && j.messages.some((m) => m.personal), "Mia sees both, one marked personal");
j = await call("rider-pay", OWNER, { action: "msg_list" });
const m1 = j.messages.find((m) => m.id === memo);
ok(m1.people.length === 2 && m1.people.find((x) => x.id === RICO).ack_at && !m1.people.find((x) => x.id === MIA).read_at, "owner sees who read and confirmed");
j = await call("rider-pay", OWNER, { action: "msg_delete", id: memo });
j = await call("rider-api", RICO, { action: "inbox" });
ok(j.messages.length === 0, "removed message leaves the rider inbox");
ok(j._cors === "https://rider-tbb.onrender.com", "rider app address allowed by the server (CORS)");

await sql.end();
console.log(fails ? fails + " FAILED" : "all passed");
process.exit(fails ? 1 : 0);
