// PayMongo server code with a fake PayMongo and a fake database (no network, no money). Node 22, nothing to install:
//   node --experimental-strip-types --import ./backend/test/paymongo_reg.mjs backend/test/paymongo_fn_test.mjs
import * as pm from "../functions/paymongo-webhook/paymongo.ts";
import { openPaymongoTopup, settlePaymongoTopup } from "../functions/paymongo-webhook/pmtopup.ts";
import { openCateringPay, settleCateringPay, catGateway, catSandbox } from "../functions/paymongo-webhook/catpay.ts";
import { createPaymongo, syncPaymongo, closePaymongo, syncOrder } from "../functions/paymongo-webhook/shared.ts";
let fails = 0; const ok = (c, m) => { if (c) console.log("  ok   " + m); else { fails++; console.log("  FAIL " + m); } };

// ---- fake PayMongo ----
const calls = []; const sessions = {}; let n = 0; let webhooks = [];
globalThis.fetch = async (url, init = {}) => {
  url = String(url); const method = init.method || "GET"; calls.push({ url, method, init });
  const authOk = /^Basic /.test(init.headers?.Authorization || "") && atob(init.headers.Authorization.slice(6)).startsWith("sk_");
  if (!authOk) return new Response(JSON.stringify({ errors: [{ code: "unauthorized" }] }), { status: 401 });
  if (url.endsWith("/v1/checkout_sessions") && method === "POST") {
    const a = JSON.parse(init.body).data.attributes; const id = "cs_t" + (++n);
    sessions[id] = { id, type: "checkout_session", attributes: { ...a, status: "active", payments: [], livemode: false, checkout_url: "https://checkout.paymongo.com/" + id } };
    return new Response(JSON.stringify({ data: { id, attributes: { checkout_url: sessions[id].attributes.checkout_url, livemode: false } } }), { status: 200 });
  }
  let m = /\/v1\/checkout_sessions\/(cs_\w+)\/expire$/.exec(url);
  if (m && method === "POST") { const s = sessions[m[1]]; if (!s || s.attributes.payments.length) return new Response("{}", { status: 400 }); s.attributes.status = "expired"; return new Response("{}", { status: 200 }); }
  m = /\/v1\/checkout_sessions\/(cs_\w+)$/.exec(url);
  if (m) return sessions[m[1]] ? new Response(JSON.stringify({ data: sessions[m[1]] }), { status: 200 }) : new Response("{}", { status: 404 });
  if (url.endsWith("/v1/webhooks") && method === "GET") return new Response(JSON.stringify({ data: webhooks }), { status: 200 });
  if (url.endsWith("/v1/webhooks") && method === "POST") { const a = JSON.parse(init.body).data.attributes; const w = { id: "hook_1", attributes: { ...a, secret_key: "whsk_secret123", livemode: false } }; webhooks.push(w); return new Response(JSON.stringify({ data: w }), { status: 200 }); }
  if (url.endsWith("/merchants/capabilities/payment_methods")) return new Response(JSON.stringify(["qrph", "card"]), { status: 200 });
  return new Response("{}", { status: 404 });
};
const pay = (id, amount, type = "gcash") => sessions[id].attributes.payments.push({ id: "pay_" + id, type: "payment", attributes: { amount, status: "paid", source: { type } } });

// ---- fake database (only what these helpers call) ----
const PS = { id: 1, paymongo_secret_key: "sk_test_abcdefghijklmnop1234", paymongo_webhook_secret: "whsk_secret123", paymongo_methods: ["qrph", "gcash"], hitpay_env: "sandbox", hitpay_api_key: "hp" };
const T = { payment_settings: [PS], orders: [] }; const rpcs = [];
function from(t) {
  const st = { filt: [], upd: null };
  const rows = () => (T[t] || []).filter((r) => st.filt.every(([k, v]) => r[k] === v));
  const q = {
    select() { return q; }, eq(k, v) { st.filt.push([k, v]); return q; }, update(u) { st.upd = u; return q; },
    single() { if (st.upd) rows().forEach((r) => Object.assign(r, st.upd)); const r = rows()[0]; return Promise.resolve({ data: r ? { ...r } : null, error: r ? null : { message: "none" } }); },
    maybeSingle() { return q.single(); },
    then(res, rej) { if (st.upd) rows().forEach((r) => Object.assign(r, st.upd)); return Promise.resolve({ data: rows(), error: null }).then(res, rej); },
  };
  return q;
}
const db = { from, rpc: async (fn, a) => { rpcs.push({ fn, p: a.p }); return { data: fn === "wallet_api" ? { ok: true } : { ok: true, status: a.p.status }, error: null }; } };

// ---- unit pieces ----
ok(pm.pmLive("sk_live_x") && !pm.pmLive("sk_test_x") && pm.pmTest(null), "live only for sk_live_ keys");
ok(pm.pmKeyOk("sk_test_abcdefghijklmnop1234") && !pm.pmKeyOk("pk_test_abcdefghijklmnop1234") && !pm.pmKeyOk("sk_test_short"), "secret key format");
ok(JSON.stringify(pm.pmMethods({ paymongo_methods: ["evil", "card"] })) === '["card"]' && JSON.stringify(pm.pmMethods({})) === '["qrph"]', "methods: only known ones, QR Ph by default");
const raw = JSON.stringify({ data: { attributes: { type: "checkout_session.payment.paid" } } });
const sigOf = async (t, body, key) => { const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(t + "." + body))), (b) => b.toString(16).padStart(2, "0")).join(""); };
const s1 = await sigOf("1767225600", raw, "whsk_secret123");
ok(await pm.pmSignatureOk(raw, `t=1767225600,te=${s1},li=`, "whsk_secret123", false), "test-mode signature accepted");
ok(!(await pm.pmSignatureOk(raw, `t=1767225600,te=${s1},li=`, "whsk_secret123", true)), "test signature refused when our key is live");
ok(!(await pm.pmSignatureOk(raw + " ", `t=1767225600,te=${s1},li=`, "whsk_secret123", false)), "changed body refused");
ok(!(await pm.pmSignatureOk(raw, `t=1767225601,te=${s1},li=`, "whsk_secret123", false)), "changed time refused");
ok(!(await pm.pmSignatureOk(raw, `t=1767225600,te=${s1}`, "whsk_other", false)) && !(await pm.pmSignatureOk(raw, null, "whsk_secret123", false)), "wrong secret or no header refused");
ok(pm.pmPaidWith("gcash") === "gcash" && pm.pmPaidWith("qrph") === "qrph" && pm.pmPaidWith("paymaya") === "maya" && pm.pmPaidWith("card") === "card", "paid-with names");

// ---- orders ----
const o = { id: "o1", ref: "TBB-261230-ABCD", access_token: "11111111-1111-1111-1111-111111111111", total: 315, delivery_fee: 30, customer_name: "Ana Cruz", phone: "09170000001",
  items: [{ name: "Americano", size: "Hot 8 oz", qty: 1 }, { name: "Spanish Latte", qty: 1 }], payment_method: "online", gateway: "paymongo", payment_status: "pending" };
T.orders.push(o);
const c1 = await createPaymongo(db, o, "https://thebrewbox.onrender.com");
const body = JSON.parse(calls.find((c) => c.url.endsWith("/checkout_sessions") && c.method === "POST").init.body).data.attributes;
ok(c1.redirectUrl === "https://checkout.paymongo.com/cs_t1" && c1.test === true, "order opens a PayMongo page (test key = test mode)");
ok(body.line_items.length === 1 && body.line_items[0].amount === 31500 && body.line_items[0].currency === "PHP", "one line for exactly the order total, in centavos");
ok(body.reference_number === o.ref && JSON.stringify(body.payment_method_types) === '["qrph","gcash"]', "reference = order ref; methods from the back office ticks");
ok(body.success_url.includes("order.html?ref=TBB-261230-ABCD&t=11111111-1111-1111-1111-111111111111&r=success") && body.cancel_url.endsWith("&r=cancel"), "returns to the order page");
ok(T.orders[0].paymongo_session_id === "cs_t1" && T.orders[0].gateway === "paymongo", "order remembers its session");
let r = await syncPaymongo(db, { ...T.orders[0] });
ok(r.payment_status === "pending", "unpaid session leaves the order pending");
pay("cs_t1", 20000);
r = await syncPaymongo(db, { ...T.orders[0] });
ok(r.payment_status === "pending" && /₱200 of ₱315/.test(r.maya_error || ""), "short payment is NOT marked paid");
sessions.cs_t1.attributes.payments = []; pay("cs_t1", 31500, "qrph");
r = await syncPaymongo(db, { ...T.orders[0] });
ok(r.payment_status === "paid" && r.paid_amount === 315 && r.paid_with === "qrph" && r.paymongo_payment_id === "pay_cs_t1" && r.paid_at, "full payment marks the order paid with its payment id");
// a session that belongs to another order is never trusted
T.orders.push({ id: "o2", ref: "TBB-261230-OTHR", access_token: "x", total: 315, payment_method: "online", gateway: "paymongo", payment_status: "pending", paymongo_session_id: "cs_t1" });
r = await syncPaymongo(db, { ...T.orders[1] });
ok(r.payment_status === "pending", "another order's paid session doesn't mark this order paid");
// retry: an open unpaid page is closed before a new one; a paid page blocks the retry
const o3 = { id: "o3", ref: "TBB-261230-RTRY", access_token: "y", total: 200, items: [], payment_method: "online", gateway: "paymongo", payment_status: "pending" };
T.orders.push(o3);
await createPaymongo(db, o3, "https://x"); const firstId = T.orders[2].paymongo_session_id;
await createPaymongo(db, { ...T.orders[2] }, "https://x");
ok(sessions[firstId].attributes.status === "expired" && T.orders[2].paymongo_session_id !== firstId, "retry closes the old page, then opens a new one");
pay(T.orders[2].paymongo_session_id, 20000);
let threw = ""; try { await createPaymongo(db, { ...T.orders[2] }, "https://x"); } catch (e) { threw = e.message; }
ok(/already paid/.test(threw) && T.orders[2].payment_status === "paid", "a page that was paid meanwhile is never replaced; the order is marked paid");
ok((await closePaymongo(db, { ...T.orders[0], payment_status: "pending" })) === false, "pay-at-counter switch refused when PayMongo shows it paid");
let tooSmall = ""; try { await pm.pmCreate(PS, { ref: "TBB-1", amount: 15, title: "x", success: "s", cancel: "c", kind: "order" }); } catch (e) { tooSmall = e.message; }
ok(/₱20/.test(tooSmall), "under ₱20 is refused before calling PayMongo");

// ---- wallet top-ups ----
rpcs.length = 0;
const tp = await openPaymongoTopup(db, PS, "https://thebrewbox.onrender.com", { id: "t1", ref: "TOP-261230-A1B2C", amount: 500, name: "Ana" });
const tid = Object.keys(sessions).pop();
ok(tp.url.endsWith(tid) && rpcs[0].p.action === "topup_link" && rpcs[0].p.gateway === "paymongo" && rpcs[0].p.checkout_id === tid, "top-up opens PayMongo and links the session");
ok(sessions[tid].attributes.success_url === "https://thebrewbox.onrender.com/rewards.html?topup=TOP-261230-A1B2C" && sessions[tid].attributes.line_items[0].amount === 50000, "top-up page: exact amount, back to Rewards");
rpcs.length = 0; await settlePaymongoTopup(db, PS, { ref: "TOP-261230-A1B2C", paymongo_session_id: tid });
ok(rpcs.length === 0, "unpaid top-up adds nothing");
pay(tid, 50000, "gcash"); await settlePaymongoTopup(db, PS, { ref: "TOP-261230-A1B2C", paymongo_session_id: tid });
ok(rpcs[0]?.p.action === "topup_paid" && rpcs[0].p.amount === 500 && rpcs[0].p.paid_with === "gcash" && rpcs[0].p.payment_id === "pay_" + tid, "paid top-up goes to the database with what PayMongo received");
rpcs.length = 0; await settlePaymongoTopup(db, PS, { ref: "TOP-261230-XXXXX", paymongo_session_id: tid });
ok(rpcs.length === 0, "a session for another top-up adds nothing");

// ---- catering ----
ok(catGateway(PS) === "paymongo" && catSandbox(PS) === true && catGateway({ hitpay_api_key: "hp", hitpay_env: "production" }) === "hitpay" && catGateway({}) === null, "catering uses PayMongo when its key is saved");
rpcs.length = 0;
const cp = await openCateringPay(db, PS, "https://thebrewbox.onrender.com", { ref: "CP-261230-AB12C", amount: 6000, name: "Bea", event_ref: "CAT-261230-AAAA", token: "tok" });
const cid = Object.keys(sessions).pop();
ok(cp.request_id === cid && rpcs[0].p.action === "pay_request" && rpcs[0].p.request_id === cid && sessions[cid].attributes.line_items[0].amount === 600000, "catering bill opens PayMongo and saves the session as its request id");
pay(cid, 600000, "card"); rpcs.length = 0;
const cr = await settleCateringPay(db, PS, "CP-261230-AB12C", cid);
ok(cr.status === "paid" && rpcs[0].fn === "catering_pay_result" && rpcs[0].p.amount === 6000 && rpcs[0].p.paid_with === "card" && rpcs[0].p.request_id === cid, "paid catering bill is recorded by the database");

// ---- webhook set-up + key check ----
const w = await pm.pmRegisterWebhook(PS, "https://x.supabase.co/functions/v1/paymongo-webhook");
ok(w.secret === "whsk_secret123" && JSON.stringify(webhooks[0].attributes.events) === '["checkout_session.payment.paid"]', "webhook created for checkout payments; secret returned");
const w2 = await pm.pmRegisterWebhook(PS, "https://x.supabase.co/functions/v1/paymongo-webhook");
ok(w2.error && w2.exists && webhooks.length === 1, "a second set-up doesn't make a duplicate webhook");
const ck = await pm.pmCheckKey(PS);
ok(ck.ok && JSON.stringify(ck.methods) === '["qrph","card"]', "key check lists the methods PayMongo has on");
const bad = await pm.pmCheckKey({ paymongo_secret_key: "pk_bad" });
ok(!bad.ok && bad.status === 401, "a wrong key is reported");
ok(!calls.some((c) => /refund/i.test(c.url)), "nothing ever calls a refund");
console.log(fails ? fails + " FAILED" : "PASSED PayMongo server checks");
process.exit(fails ? 1 : 0);
