// Checks for functions/crm/index.ts with an in-memory database and a fake Semaphore. Nothing leaves this machine:
// global fetch is replaced, and any call to a real host fails the test.  Run: deno run -A test/crm_fn_test.ts
const sent: { url: string; number: string; message: string }[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith("http://fake-semaphore/") && !url.startsWith("http://fake-resend/")) throw new Error("FAIL: tried to reach " + url);
  if (url.includes("/messages")) {
    const f = init!.body as FormData;
    sent.push({ url, number: String(f.get("number")), message: String(f.get("message")) });
    return new Response(JSON.stringify([{ message_id: 9000 + sent.length, status: "Pending", recipient: f.get("number") }]), { status: 200 });
  }
  if (url.includes("/account")) return new Response(JSON.stringify({ account_name: "Brew Box", credit_balance: 321 }), { status: 200 });
  if (url.includes("/emails")) return new Response(JSON.stringify({ id: "e1" }), { status: 200 });
  return new Response("nf", { status: 404 });
}) as typeof fetch;
Deno.env.set("SEMAPHORE_BASE", "http://fake-semaphore/api/v4");
Deno.env.set("RESEND_BASE", "http://fake-resend");
const { handle, smsParts, toCsv } = await import("../functions/crm/index.ts");

// ---- tiny in-memory stand-in for the supabase client (only what the function uses) ----
type R = Record<string, any>;
const T: Record<string, R[]> = {};
function q(table: string) {
  const f: ((r: R) => boolean)[] = []; let op = "select", patch: R | R[] | null = null, single = false, maybe = false, head = false, ret = false;
  const api: any = {
    select(_c?: string, o?: R) { if (op === "select") op = "select"; else ret = true; if (o?.head) head = true; return api; },
    update(p: R) { op = "update"; patch = p; return api; },
    insert(p: R | R[]) { op = "insert"; patch = p; return api; },
    eq(k: string, v: any) { f.push((r) => r[k] === v); return api; },
    in(k: string, v: any[]) { f.push((r) => v.includes(r[k])); return api; },
    gte(k: string, v: any) { f.push((r) => r[k] >= v); return api; },
    lt(k: string, v: any) { f.push((r) => r[k] < v); return api; },
    order() { return api; }, limit() { return api; },
    single() { single = true; return api; }, maybeSingle() { maybe = true; return api; },
    then(res: (x: any) => any, rej: (e: any) => any) {
      try {
        const rows = (T[table] ||= []);
        let out: R[] = [];
        if (op === "insert") { const list = Array.isArray(patch) ? patch : [patch!]; out = list.map((p) => ({ id: rows.length + 1, created_at: new Date().toISOString(), ...(table === "support_calls" ? { key: crypto.randomUUID().replace(/-/g, ""), status: "ringing" } : {}), ...p })); rows.push(...out); }
        else { out = rows.filter((r) => f.every((fn) => fn(r))); if (op === "update") out.forEach((r) => Object.assign(r, patch)); }
        if (head) return Promise.resolve({ count: out.length, data: null, error: null }).then(res, rej);
        const copy = out.map((x) => structuredClone(x)); const data = single || maybe ? (copy[0] ?? null) : copy;
        return Promise.resolve({ data: op !== "select" && !ret && !single ? null : data, error: null }).then(res, rej);
      } catch (e) { return Promise.reject(e).then(res, rej); }
    },
  };
  return api;
}
const db: any = {
  from: q,
  rpc(fn: string, args: R) {
    if (fn === "sms_month_spend") return Promise.resolve({ data: (T.sms_log || []).filter((l) => l.status === "sent").reduce((t, l) => t + l.cost_centavos, 0), error: null });
    if (fn === "sms_claim") { const due = (T.sms_log || []).filter((l) => l.status === "queued").slice(0, args.p_limit); due.forEach((l) => l.status = "sending"); return Promise.resolve({ data: due, error: null }); }
    return Promise.resolve({ data: null, error: { message: "no rpc " + fn } });
  },
  auth: { getUser: (jwt: string) => Promise.resolve({ data: { user: jwt === "owner" ? { id: "u-owner" } : jwt === "cashier" ? { id: "u-cash" } : null } }) },
};
T.admins = [{ user_id: "u-owner", name: "Cayman", role: "owner", perms: [], active: true }, { user_id: "u-cash", name: "Bryan", role: "cashier", perms: ["orders"], active: true }];
T.payment_settings = [{ id: 1, semaphore_api_key: "fakekey0123456789abcdef", semaphore_sender: "THE BREW BO" }];
T.crm_settings = [{ id: 1, sms_on: true, sms_mode: "test", cost_centavos: 56, monthly_budget_centavos: 200 }];
T.crm_activity = []; T.support_calls = []; T.store_settings = [{ id: 1, ordering_open: true }];
const queue = (phone: string, message: string) => T.sms_log.push({ id: T.sms_log.length + 1, phone, message, parts: smsParts(message), kind: "welcome", status: "queued", cost_centavos: 0, created_at: new Date().toISOString() });
T.sms_log = [];

let n = 0; const ok = (c: boolean, what: string) => { if (!c) throw new Error("FAIL: " + what); n++; console.log("  ok  " + what); };
const call = async (body: R, who?: string) => (await handle(new Request("http://x/", { method: "POST", headers: who ? { authorization: "Bearer " + who } : {}, body: JSON.stringify(body) }), db)).json();

// 1. TEST mode: nothing reaches Semaphore, cost of what it WOULD be is recorded.
queue("09170000001", "Hi Ana! Welcome."); queue("09170000002", "x".repeat(200));
let r = await call({ action: "run" });
ok(r.test === 2 && sent.length === 0, "TEST mode: 2 texts recorded, none sent to Semaphore");
ok(T.sms_log[0].status === "test" && T.sms_log[0].cost_centavos === 56 && T.sms_log[1].cost_centavos === 112, "would-be cost recorded: P0.56 for 1 part, P1.12 for a 200-character text (2 parts)");

// 2. LIVE mode: sent through Semaphore with the sender name, cost saved per text, budget respected.
T.crm_settings[0].sms_mode = "live";
queue("09170000003", "Hi Cara!"); queue("09170000004", "Hi Dan!"); queue("09170000005", "Hi Eve!"); queue("09170000006", "Hi Fe!");
r = await call({ action: "run" });
ok(sent.length === 3 && sent[0].number === "09170000003" && sent[0].message === "Hi Cara!", "LIVE mode: texts go to Semaphore one by one, own words each");
ok(r.sent === 3 && r.held === 1, "P2.00 budget: 3 texts sent (P1.68), the 4th waits");
ok(T.sms_log.filter((l) => l.status === "sent").every((l) => l.cost_centavos === 56 && l.provider_id && l.sent_at), "each sent text keeps its cost, Semaphore id and time");
ok(T.crm_activity.some((a) => /budget is used up/.test(a.line)), "budget stop is narrated");

// 3. Master switch off: queued texts are skipped, not sent later by surprise.
T.crm_settings[0].sms_on = false; T.crm_settings[0].monthly_budget_centavos = 100000;
queue("09170000007", "Hi Gil!");
r = await call({ action: "run" });
ok(r.skipped === 1 && sent.length === 3, "switch OFF: queued text skipped, nothing sent");

// 4. Staff actions need the right area.
r = await call({ action: "test_sms", phone: "09171234567", message: "Test" }, "cashier");
ok(r.error && /access/.test(r.error), "a cashier cannot send test texts");
r = await call({ action: "test_sms", phone: "09171234567", message: "Test from the back office" }, "owner");
ok(r.result === "sent" && sent.length === 4, "Owner test text goes out in LIVE mode");
T.crm_settings[0].sms_mode = "test";
r = await call({ action: "test_sms", phone: "09171234567", message: "Test again" }, "owner");
ok(r.result === "test" && sent.length === 4 && /nothing was sent/.test(r.note), "in TEST mode a test text is only logged");
r = await call({ action: "balance" }, "owner");
ok(r.credits === 321, "Semaphore credit balance shown");
r = await call({ action: "export_now" }, "cashier");
ok(/access/.test(r.error || ""), "data email needs the Data emails area");
r = await call({ action: "run" }, undefined); ok(r.ok, "the minute run needs no sign-in (it only sends what is already due)");

// 5. Customer calls the store.
r = await call({ action: "call_store", name: "Hana Santos", phone: "0917 555 0001" });
ok(r.ok && /^[0-9a-f]{32}$/.test(r.key) && T.support_calls[0].phone === "09175550001", "call starts, returns a private line key, number cleaned");
r = await call({ action: "call_end", key: r.key, status: "missed" });
ok(T.support_calls[0].status === "missed" && T.crm_activity.some((a) => /Missed in-app call from Hana/.test(a.line)), "missed call saved and narrated for a call back");
r = await call({ action: "call_store", name: "X", phone: "123" });
ok(r.error && /valid/.test(r.error), "bad mobile number refused");

// 6. CSV and SMS parts.
ok(toCsv(["a", "b"], [["x,y", 'say "hi"']]) === 'a,b\r\n"x,y","say ""hi"""\r\n', "CSV quotes commas and quote marks");
ok(smsParts("x".repeat(160)) === 1 && smsParts("x".repeat(161)) === 2 && smsParts("₱".repeat(71)) === 2, "SMS parts match the database rule");
console.log(`  PASSED (${n} checks)`);
