// deno test -A backend/test/hitpay_test.ts — HitPay helpers with a fake HitPay and a fake database (nothing real is called).
import { hitpaySignatureOk, hitpayRead, hitpayPaidWith, syncHitpay, createHitpay } from "../functions/shared.ts";

const eq = (a: unknown, b: unknown, m: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };

async function hmacHex(raw: string, salt: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(raw))), (b) => b.toString(16).padStart(2, "0")).join("");
}

// A fake Supabase client: payment_settings row + one order, records updates.
function fakeDb(order: any, ps: any) {
  const updates: any[] = [];
  const db: any = {
    from(t: string) {
      const q: any = { t, patch: null as any };
      q.select = () => q; q.eq = () => q; q.maybeSingle = () => q.single();
      q.update = (p: any) => { q.patch = p; updates.push({ t, p }); if (t === "orders") Object.assign(order, p); return q; };
      q.single = async () => {
        if (t === "payment_settings") return { data: ps, error: null };
        if (t === "orders") return { data: { ...order }, error: null };
        return { data: null, error: null };
      };
      return q;
    },
  };
  return { db, updates };
}
const REQ = "11111111-2222-4333-8444-555555555555", OLD = "99999999-2222-4333-8444-555555555555";
function fakeHitpay(byId: Record<string, any>, calls: any[]) {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const m = String(url).match(/payment-requests\/([0-9a-f-]{36})$/);
    if (m) return byId[m[1]] ? new Response(JSON.stringify(byId[m[1]]), { status: 200 }) : new Response("{}", { status: 404 });
    if (String(url).endsWith("/payment-requests")) return new Response(JSON.stringify({ id: REQ, url: "https://securecheckout.sandbox.hit-pay.com/x" }), { status: 201 });
    return new Response("{}", { status: 500 });
  }) as typeof fetch;
}
const PS = { hitpay_env: "sandbox", hitpay_api_key: "test_key_abcdefghijklmnopqrstuvwxyz", hitpay_salt: "salt_abcdefghijklmnop" };

Deno.test("webhook signature: right salt passes, wrong salt or edited body fails", async () => {
  const raw = JSON.stringify({ id: REQ, reference_number: "TBB-261213-AAAA", status: "completed" });
  const sig = await hmacHex(raw, PS.hitpay_salt);
  eq(await hitpaySignatureOk(raw, sig, PS.hitpay_salt), true, "good");
  eq(await hitpaySignatureOk(raw, sig.toUpperCase(), PS.hitpay_salt), true, "upper-case hex");
  eq(await hitpaySignatureOk(raw, sig, "other_salt_123456"), false, "wrong salt");
  eq(await hitpaySignatureOk(raw.replace("completed", "pending"), sig, PS.hitpay_salt), false, "edited body");
  eq(await hitpaySignatureOk(raw, "", PS.hitpay_salt), false, "no header");
});

Deno.test("reading payments and what the customer paid with", () => {
  eq(hitpayRead({ payments: [{ id: "p1", status: "failed", amount: "250.00", payment_type: "card_cybersource" }, { id: "p2", status: "succeeded", amount: "250.00", payment_type: "gcash" }] }),
    { paid: true, amount: 250, receipt: "p2", type: "gcash" }, "succeeded gcash");
  eq(hitpayRead({ payments: [] }).paid, false, "no payments");
  eq([hitpayPaidWith("gcash_qr"), hitpayPaidWith("qrph_netbank"), hitpayPaidWith("card_cybersource"), hitpayPaidWith("shopee_pay")], ["gcash", "qrph", "card", "other"], "paid_with");
});

Deno.test("sync: completed and paid in full marks the order paid", async () => {
  const o: any = { id: "o1", ref: "TBB-261213-AAAA", total: 250, payment_status: "pending", hitpay_request_id: REQ };
  fakeHitpay({ [REQ]: { id: REQ, reference_number: o.ref, status: "completed", payments: [{ id: "pay1", status: "succeeded", amount: "250.00", payment_type: "qrph_netbank" }] } }, []);
  const { db } = fakeDb(o, PS);
  const r = await syncHitpay(db, o);
  eq([r.payment_status, r.paid_with, r.paid_amount, r.gateway_receipt], ["paid", "qrph", 250, "pay1"], "paid");
});

Deno.test("sync: short payment stays pending; another order's request is ignored", async () => {
  const o: any = { id: "o1", ref: "TBB-261213-AAAA", total: 250, payment_status: "pending", hitpay_request_id: REQ };
  fakeHitpay({ [REQ]: { id: REQ, reference_number: o.ref, status: "completed", payments: [{ id: "pay1", status: "succeeded", amount: "200.00", payment_type: "gcash" }] } }, []);
  eq((await syncHitpay(fakeDb(o, PS).db, o)).payment_status, "pending", "short");
  const o2: any = { id: "o2", ref: "TBB-261213-BBBB", total: 250, payment_status: "pending", hitpay_request_id: REQ };
  fakeHitpay({ [REQ]: { id: REQ, reference_number: "TBB-261213-ZZZZ", status: "completed", payments: [{ id: "x", status: "succeeded", amount: "250.00" }] } }, []);
  const f = fakeDb(o2, PS);
  await syncHitpay(f.db, o2);
  eq(f.updates.length, 0, "no update for a mismatched reference");
});

Deno.test("sync: an older unpaid attempt never changes a newer one; an older paid attempt counts", async () => {
  const o: any = { id: "o1", ref: "TBB-261213-AAAA", total: 250, payment_status: "pending", hitpay_request_id: REQ };
  fakeHitpay({ [OLD]: { id: OLD, reference_number: o.ref, status: "expired", payments: [] } }, []);
  const f = fakeDb(o, PS); await syncHitpay(f.db, o, OLD);
  eq(f.updates.length, 0, "old expired attempt ignored");
  fakeHitpay({ [OLD]: { id: OLD, reference_number: o.ref, status: "completed", payments: [{ id: "p9", status: "succeeded", amount: "250.00", payment_type: "gcash" }] } }, []);
  const r = await syncHitpay(fakeDb(o, PS).db, o, OLD);
  eq([r.payment_status, r.hitpay_request_id], ["paid", OLD], "old paid attempt marks paid");
});

Deno.test("sync: expired request on the current attempt marks expired", async () => {
  const o: any = { id: "o1", ref: "TBB-261213-AAAA", total: 250, payment_status: "pending", hitpay_request_id: REQ };
  fakeHitpay({ [REQ]: { id: REQ, reference_number: o.ref, status: "expired", payments: [] } }, []);
  eq((await syncHitpay(fakeDb(o, PS).db, o)).payment_status, "expired", "expired");
});

Deno.test("create: sends amount, PHP, order ref and return link with the API key; saves the request id", async () => {
  const o: any = { id: "o1", ref: "TBB-261213-AAAA", total: 250, access_token: "tok", customer_name: "Juan Dela Cruz", phone: "09171234567" };
  const calls: any[] = []; fakeHitpay({}, calls);
  const r = await createHitpay(fakeDb(o, PS).db, o, "https://thebrewbox.onrender.com");
  const body = new URLSearchParams(String(calls[0].init.body));
  eq([calls[0].url, (calls[0].init.headers as any)["X-BUSINESS-API-KEY"], body.get("amount"), body.get("currency"), body.get("reference_number")],
    ["https://api.sandbox.hit-pay.com/v1/payment-requests", PS.hitpay_api_key, "250.00", "PHP", o.ref], "request");
  eq(body.get("redirect_url"), "https://thebrewbox.onrender.com/order.html?ref=TBB-261213-AAAA&t=tok&r=hitpay", "return link");
  eq([r.test, o.hitpay_request_id, o.gateway, o.payment_status], [true, REQ, "hitpay", "pending"], "saved");
});
