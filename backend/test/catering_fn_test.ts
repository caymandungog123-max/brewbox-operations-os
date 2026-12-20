// End-to-end test of the catering event page actions in the `member` edge function and the HitPay webhook helper,
// against a local Postgres (stub_catering.sql + the migration) and a fake HitPay. No live project or real payment.
// Run: test/run_catering_fn.sh
import postgres from "npm:postgres@3.4.5";
import { handle } from "../functions/member/api.ts";
import { settleCateringPay } from "../functions/hitpay-webhook/catpay.ts";

const sql = postgres(Deno.env.get("PGURL") || "postgres://postgres@localhost:55432/tbbcatfn", { host: "/tmp", max: 2, onnotice: () => {} });

// a tiny stand-in for supabase-js: rpc + the few table reads/writes the code makes (service role)
function from(table: string) {
  const where: [string, string, unknown][] = []; let cols = "*", head = false, ins: Record<string, unknown> | null = null, one = false;
  const q: any = {
    select(c = "*", o?: { head?: boolean }) { cols = c; head = !!o?.head; return q; },
    eq(c: string, v: unknown) { where.push([c, "=", v]); return q; },
    gte(c: string, v: unknown) { where.push([c, ">=", v]); return q; },
    insert(r: Record<string, unknown>) { ins = r; return q; },
    single() { one = true; return q; }, maybeSingle() { one = true; return q; },
    then(res: any, rej: any) { return run().then(res, rej); },
  };
  async function run() {
    try {
      if (ins) {
        const keys = Object.keys(ins);
        const isJson = (v: unknown) => v !== null && typeof v === "object" && (!Array.isArray(v) || (v.length > 0 && typeof v[0] === "object") || false);
        const jsonCols = ["addons", "estimate"];
        const vals = keys.map((k) => { const v = (ins as any)[k]; return isJson(v) || (jsonCols.includes(k) && Array.isArray(v)) ? JSON.stringify(v) : v; });
        const rows = await sql.unsafe(`insert into public.${table} (${keys.join(",")}) values (${keys.map((k, i) => "$" + (i + 1) + (jsonCols.includes(k) ? "::text::jsonb" : "")).join(",")}) returning ${cols}`, vals as any);
        return { data: one ? rows[0] : rows, error: null };
      }
      const w = where.length ? " where " + where.map(([c, op], i) => `${c} ${op} $${i + 1}`).join(" and ") : "";
      if (head) { const r = await sql.unsafe(`select count(*)::int n from public.${table}${w}`, where.map((x) => x[2]) as any); return { count: r[0].n, error: null }; }
      const rows = await sql.unsafe(`select ${cols} from public.${table}${w}`, where.map((x) => x[2]) as any);
      return { data: one ? rows[0] ?? null : rows, error: null };
    } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
  }
  return q;
}
const db: any = {
  from,
  rpc: async (fn: string, args: Record<string, unknown>) => {
    try {
      const names = Object.keys(args);
      const r = await sql.begin(async (t) => {
        await t`set local role service_role`;
        return await t.unsafe(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}${args[n] !== null && typeof args[n] === "object" ? "::text::jsonb" : ""}`).join(",")}) as r`, names.map((n) => { const v = args[n]; return v !== null && typeof v === "object" ? JSON.stringify(v) : v; }) as any);
      });
      return { data: r[0].r, error: null };
    } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
  },
};

// fake HitPay
const hp = { requests: new Map<string, any>(), calls: [] as string[] };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (!u.includes("hit-pay.com")) return realFetch(url, init);
  hp.calls.push((init?.method || "GET") + " " + u.replace(/^https:\/\/api\.(sandbox\.)?hit-pay\.com\/v1/, ""));
  if (init?.method === "POST") {
    const f = new URLSearchParams(String(init.body));
    const id = "hp-" + (hp.requests.size + 1);
    hp.requests.set(id, { id, reference_number: f.get("reference_number"), amount: f.get("amount"), redirect: f.get("redirect_url"), status: "pending", payments: [] });
    return new Response(JSON.stringify({ id, url: "https://securecheckout.sandbox.hit-pay.com/" + id }), { status: 201 });
  }
  const id = decodeURIComponent(u.split("/").pop()!);
  const r = hp.requests.get(id);
  return r ? new Response(JSON.stringify(r)) : new Response("{}", { status: 404 });
}) as typeof fetch;

const ORIGIN = "http://localhost:8765";
async function call(body: Record<string, unknown>) {
  const res = await handle(new Request("http://x/member", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }), db);
  return { status: res.status, body: await res.json() };
}
let fails = 0;
function ok(c: unknown, msg: string) { if (c) console.log("  ok  " + msg); else { fails++; console.log("  FAIL " + msg); } }

try {
  await sql`insert into public.admins (user_id, role) values ('00000000-0000-0000-0000-00000000000a', 'owner')`;
  await sql`insert into public.catering_prices (id, kind, name, unit, price, base_fee, min_pax, hours, extra_hour) values ('10000000-0000-0000-0000-000000000001', 'package', 'Classic coffee bar', 'per_pax', 120, 2000, 50, 3, 1500)`;
  await sql`insert into public.catering_prices (id, kind, name, unit, price) values ('20000000-0000-0000-0000-000000000001', 'addon', 'Name on every cup', 'per_pax', 10)`;
  await sql`update public.catering_settings set bank = '{"bank":"BDO","account_name":"The Brew Box Coffee","account_no":"0012-3456-7890"}', pay_online = true`;
  await sql`create table if not exists public.payment_settings (id int primary key, hitpay_env text, hitpay_api_key text, resend_api_key text, notify_email text)`;
  await sql`insert into public.payment_settings values (1, 'sandbox', 'test_key_0123456789abcdefghij', null, null) on conflict (id) do nothing`;

  const date = new Date(Date.now() + 8 * 3600e3 + 40 * 864e5).toISOString().slice(0, 10);
  const base = { action: "catering", name: "Maria Santos", phone: "0917 123 4567", event_type: "Wedding", event_date: date, venue: "Jasaan Gym", pax: 80, hours: 4, agree: true };

  // inquiry with a package: the price is worked out on the server, not taken from the page
  let r = await call({ ...base, package_id: "10000000-0000-0000-0000-000000000001", addons: [{ id: "20000000-0000-0000-0000-000000000001" }], budget: 15000, estimate_total: 1 });
  ok(r.status === 200 && r.body.ok && /^CAT-/.test(r.body.ref) && r.body.token, "inquiry saved, event link token returned");
  ok(r.body.estimate_total === 80 * 120 + 2000 + 1500 + 800, "server estimate ₱13,900 (got " + r.body.estimate_total + ")");
  const ref = r.body.ref, t = r.body.token;
  const [row] = await sql`select package, budget, estimate_total, estimate from public.catering_inquiries where ref = ${ref}`;
  ok(row.package === "Classic coffee bar" && row.budget === 15000 && row.estimate?.budget_pax === 88, "package, budget and budget fit (88 guests at ₱130 each after ₱3,500 fixed) saved");
  r = await call({ ...base, phone: "09181112222", budget: -5 });
  ok(r.status === 422 && r.body.fields?.budget, "a broken budget is refused");
  r = await call({ ...base, phone: "09181112223" });
  ok(r.status === 200 && r.body.estimate_total === null, "inquiry without a package still works (quoted by hand)");

  // event page
  r = await call({ action: "cat_view", ref, t: crypto.randomUUID() });
  ok(r.status === 404, "wrong link sees nothing");
  r = await call({ action: "cat_view", ref: ref.toLowerCase(), t });
  ok(r.status === 200 && r.body.event?.pax === 80 && r.body.bill === null, "event page loads, no bill yet");
  r = await call({ action: "cat_send", ref, t, body: "  Hello! Oat milk please.  " });
  ok(r.body.ok, "customer sends a chat message");
  r = await call({ action: "cat_send", ref, t, body: "   " });
  ok(r.status === 422, "empty message refused");
  r = await call({ action: "cat_pay", ref, t, kind: "down" });
  ok(r.status === 409 && r.body.code === "no_bill", "no paying before the bill: " + r.body.error);

  // staff send the bill (as the owner, through the same function the back office calls)
  const [{ id: iid }] = await sql`select id from public.catering_inquiries where ref = ${ref}`;
  await sql.begin(async (x) => { await x`select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true)`; await x`set local role authenticated`; await x`select public.catering_send_bill(${iid}, 13900, 7000, ${date}::date - 3)`; });
  r = await call({ action: "cat_view", ref, t, read: true });
  ok(r.body.bill?.total === 13900 && r.body.bill?.down_left === 7000 && r.body.bill?.bank?.bank === "BDO" && r.body.can_pay_online, "bill with bank details shows on the page");
  ok(r.body.messages.length === 2 && r.body.messages[1].from === "system", "chat shows the customer message and the bill note");

  // online down payment through (fake) HitPay sandbox
  r = await call({ action: "cat_pay", ref, t, kind: "down", test: true });
  ok(r.status === 200 && r.body.redirectUrl?.includes("hit-pay.com") && r.body.amount === 7000 && r.body.test === true, "down payment opens HitPay for ₱7,000 (sandbox = test)");
  const payRef = r.body.pay_ref, req1 = hp.requests.get("hp-1");
  ok(req1?.reference_number === payRef && req1.amount === "7000.00" && req1.redirect.includes(`/event.html?ref=${ref}&t=${t}&p=${payRef}`), "HitPay request carries our ref, amount and return link");
  r = await call({ action: "cat_check", ref, t, pay_ref: payRef });
  ok(r.body.status === "pending", "before paying: still pending");
  req1.status = "completed"; req1.payments = [{ id: "pay-1", status: "succeeded", amount: "7000.00", payment_type: "gcash" }];
  r = await call({ action: "cat_check", ref, t, pay_ref: payRef });
  ok(r.body.status === "paid", "back from HitPay: paid, after asking HitPay");
  let [ci] = await sql`select paid_total, status from public.catering_inquiries where ref = ${ref}`;
  ok(ci.paid_total === 0, "a sandbox payment is a TEST and never counts as money");

  // live-mode payment (fake HitPay still answers) settled by the webhook helper
  await sql`update public.payment_settings set hitpay_env = 'production'`;
  r = await call({ action: "cat_pay", ref, t, kind: "partial", amount: 3000, test: true });
  ok(r.status === 200 && r.body.test === false, "in live mode a page cannot ask for a TEST payment");
  r = await call({ action: "cat_pay", ref, t, kind: "partial", amount: 3000 });
  ok(r.status === 200 && r.body.test === false && r.body.amount === 3000, "partial payment of ₱3,000 opened");
  const pr2 = r.body.pay_ref, req2 = hp.requests.get("hp-3");
  req2.status = "completed"; req2.payments = [{ id: "pay-2", status: "succeeded", amount: "2999.00", payment_type: "card" }];
  let s = await settleCateringPay(db, { hitpay_env: "sandbox", hitpay_api_key: "k" }, pr2, "hp-3");
  ok(s.status === "pending", "short HitPay amount is not marked paid");
  req2.payments = [{ id: "pay-2", status: "succeeded", amount: "3000.00", payment_type: "card" }];
  s = await settleCateringPay(db, { hitpay_env: "sandbox", hitpay_api_key: "k" }, pr2, "hp-1");
  ok(s.status === "unknown", "webhook with another request's id is ignored");
  s = await settleCateringPay(db, { hitpay_env: "sandbox", hitpay_api_key: "k" }, pr2, "hp-3");
  ok(s.status === "paid", "webhook: HitPay confirms → paid");
  [ci] = await sql`select paid_total, status from public.catering_inquiries where ref = ${ref}`;
  ok(ci.paid_total === 3000 && ci.status === "confirmed", "paid ₱3,000, event confirmed");
  const [pw] = await sql`select paid_with, hitpay_payment_id from public.catering_payments where ref = ${pr2}`;
  ok(pw.paid_with === "card" && pw.hitpay_payment_id === "pay-2", "payment method and HitPay id kept");

  r = await call({ action: "cat_pay", ref, t, kind: "partial", amount: 999999 });
  ok(r.status === 422 && r.body.error.includes("₱10,900"), "over the balance: " + r.body.error);
  r = await call({ action: "cat_bank", ref, t, amount: 10900, bank_ref: "BDO 55123" });
  ok(r.body.ok, "customer reports a bank transfer for the balance");
  r = await call({ action: "cat_view", ref, t });
  ok(r.body.bill.balance === 10900 && r.body.payments.some((p: any) => p.status === "to_confirm"), "transfer waits for staff to confirm");

  await sql`update public.catering_settings set pay_online = false`;
  r = await call({ action: "cat_pay", ref, t, kind: "balance" });
  ok(r.status === 409 && r.body.code === "pay_off", "online pay switched off → refused");
  ok(!hp.calls.some((c) => c.startsWith("POST") && c.includes("hp-4")), "no extra HitPay request made");
} catch (e) {
  fails++; console.log("  FAIL crashed: " + (e as Error).stack);
} finally {
  await sql.end();
}
console.log(fails ? `${fails} FAILED` : "PASSED catering function checks");
if (fails) Deno.exit(1);
