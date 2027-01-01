// The member edge function's "Delete my account" path against the local delete-account DB (run_delete_account.sh builds it).
// Run: test/run_delete_account.sh (it runs this after the SQL checks when deno is there)
import postgres from "npm:postgres@3.4.5";
import { handle } from "../functions/member/api.ts";

const sql = postgres(Deno.env.get("PGURL") || "postgres://postgres@localhost:55432/tbbdel_fn", { host: "/tmp", max: 2, onnotice: () => {} });
const db = {
  rpc: async (fn: string, args: Record<string, unknown>) => {
    if (fn !== "member_delete_account") throw new Error("unexpected rpc " + fn);
    try {
      const r = await sql.begin(async (t) => { await t`set local role service_role`; return await t`select public.member_delete_account(${t.json(args.p as any)}) as r`; });
      return { data: r[0].r, error: null };
    } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
  },
};
async function call(body: Record<string, unknown>) {
  const res = await handle(new Request("http://x/member", { method: "POST", headers: { origin: "http://localhost:8765", "content-type": "application/json" }, body: JSON.stringify(body) }), db);
  return { status: res.status, body: await res.json() };
}
let fails = 0;
function ok(c: unknown, msg: string) { if (c) console.log("  ok  " + msg); else { fails++; console.log("  FAIL " + msg); } }
try {
  await sql`grant usage on schema public, private to service_role`;
  await sql`grant select, insert, update, delete on all tables in schema public to service_role`;
  const [a] = await sql`insert into public.customers (name, phone, points, wallet_balance) values ('Carla Dee', '09175556666', 80, 1250) returning id, member_token`;
  const [f] = await sql`insert into public.customer_family (customer_id, name, token) values (${a.id}, 'Nonoy', gen_random_uuid()) returning token`;
  await sql`insert into public.orders (ref, customer_name, phone, customer_id, status) values ('TBB-3000', 'Carla Dee', '09175556666', ${a.id}, 'completed')`;

  let r = await call({ action: "delete", token: a.member_token });
  ok(r.status === 400 && r.body.code === "confirm_delete" && /Type DELETE/.test(r.body.error), "asks for the word DELETE");
  r = await call({ action: "delete", token: a.member_token, confirm: "delete " });
  ok(r.status === 409 && r.body.code === "wallet_balance" && r.body.error.includes("₱1,250"), "wallet balance: says the amount in ₱ and stops");
  await sql`update public.customers set wallet_balance = 0 where id = ${a.id}`;
  await sql`insert into public.orders (ref, customer_name, phone, customer_id, status) values ('TBB-3001', 'Carla Dee', '09175556666', ${a.id}, 'ready')`;
  r = await call({ action: "delete", token: a.member_token, confirm: "DELETE" });
  ok(r.status === 409 && r.body.code === "open_order" && /in progress/.test(r.body.error), "order in progress: plain message");
  await sql`update public.orders set status = 'completed' where ref = 'TBB-3001'`;
  r = await call({ action: "delete", token: f.token });
  ok(r.status === 200 && r.body.deleted && r.body.left_card, "family member leaves the card without typing DELETE");
  r = await call({ action: "delete", token: a.member_token, confirm: "delete" });
  ok(r.status === 200 && r.body.deleted, "holder deletes the account (typed lower case is fine)");
  const left = await sql`select count(*)::int n from public.customers where id = ${a.id}`;
  const kept = await sql`select count(*)::int n from public.orders where customer_name = 'Deleted customer' and ref in ('TBB-3000','TBB-3001')`;
  ok(left[0].n === 0 && kept[0].n === 2, "account gone, orders kept as Deleted customer");
  r = await call({ action: "delete", token: a.member_token, confirm: "DELETE" });
  ok(r.status === 404, "old token no longer works");
  r = await call({ action: "delete" });
  ok(r.status === 404, "no token: not found");
} finally {
  await sql.end();
}
console.log(fails ? `${fails} FAILED` : "ALL DELETE-ACCOUNT FUNCTION TESTS PASSED");
if (fails) Deno.exit(1);
