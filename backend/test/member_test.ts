// End-to-end test of the `member` edge function logic against a local Postgres (stub.sql + the migration),
// including fingerprint/face sign-in with a software passkey that behaves like a phone's.
// Run: test/run_member.sh
import postgres from "npm:postgres@3.4.5";
import { isoBase64URL, isoCBOR } from "npm:@simplewebauthn/server@13.3.3/helpers";
import { handle } from "../functions/member/api.ts";

const sql = postgres(Deno.env.get("PGURL") || "postgres://postgres@localhost:55432/tbb", { host: "/tmp", max: 2, onnotice: () => {} });
const db = {
  rpc: async (fn: string, args: Record<string, unknown>) => {
    if (fn !== "member_api") throw new Error("unexpected rpc " + fn);
    try {
      const r = await sql.begin(async (t) => { await t`set local role service_role`; return await t`select public.member_api(${t.json(args.p as any)}) as r`; });
      return { data: r[0].r, error: null };
    } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
  },
};
const ORIGIN = "http://localhost:8765";
async function call(body: Record<string, unknown>, origin = ORIGIN) {
  const res = await handle(new Request("http://x/member", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }), db);
  return { status: res.status, body: await res.json() };
}
let fails = 0;
function ok(c: unknown, msg: string) { if (c) console.log("  ok  " + msg); else { fails++; console.log("  FAIL " + msg); } }

// ---- a software passkey (P-256), like the one a phone keeps behind its fingerprint ----
const enc = new TextEncoder();
const sha = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
function der(raw: Uint8Array) {
  const int = (x: Uint8Array) => { let i = 0; while (i < x.length - 1 && x[i] === 0) i++; x = x.slice(i); if (x[0] & 0x80) x = cat(new Uint8Array([0]), x); return cat(new Uint8Array([2, x.length]), x); };
  const body = cat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return cat(new Uint8Array([0x30, body.length]), body);
}
class Phone {
  keys!: CryptoKeyPair; credId = crypto.getRandomValues(new Uint8Array(16)); count = 0; uv = true;
  async init() { this.keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair; return this; }
  async create(o: any, origin = ORIGIN) {
    const jwk = await crypto.subtle.exportKey("jwk", this.keys.publicKey);
    const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, isoBase64URL.toBuffer(jwk.x!)], [-3, isoBase64URL.toBuffer(jwk.y!)]]));
    const authData = cat(await sha(enc.encode(o.rp.id)), new Uint8Array([0x41 | (this.uv ? 4 : 0)]), new Uint8Array(4), new Uint8Array(16),
      new Uint8Array([0, this.credId.length]), this.credId, cose);
    const att = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    const cdj = enc.encode(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin, crossOrigin: false }));
    const id = isoBase64URL.fromBuffer(this.credId);
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: isoBase64URL.fromBuffer(cdj), attestationObject: isoBase64URL.fromBuffer(att), transports: ["internal"] } };
  }
  async get(o: any, origin = ORIGIN, key = this.keys.privateKey) {
    this.count++;
    const cnt = new Uint8Array(4); new DataView(cnt.buffer).setUint32(0, this.count);
    const authData = cat(await sha(enc.encode(o.rpId)), new Uint8Array([0x01 | (this.uv ? 4 : 0)]), cnt);
    const cdj = enc.encode(JSON.stringify({ type: "webauthn.get", challenge: o.challenge, origin, crossOrigin: false }));
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, cat(authData, await sha(cdj))));
    const id = isoBase64URL.fromBuffer(this.credId);
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: isoBase64URL.fromBuffer(cdj), authenticatorData: isoBase64URL.fromBuffer(authData), signature: isoBase64URL.fromBuffer(der(sig)), userHandle: null } };
  }
}

try {
  // join → welcome, card
  let r = await call({ action: "join", name: "Cayman Dungog", phone: "0916 866 6707", agree: true, marketing: true });
  ok(r.status === 200 && r.body.first_name === "Cayman" && /^TBB-/.test(r.body.card_no), "join: welcome name and TBB card number");
  const owner = r.body.token;
  r = await call({ action: "join", name: "Again", phone: "09168666707", agree: true });
  ok(r.status === 409 && r.body.fields?.phone, "join twice: friendly 'already a member'");
  r = await call({ action: "join", name: "A", phone: "123", agree: false });
  ok(r.status === 422 && r.body.fields.name && r.body.fields.phone && r.body.fields.agree, "join: field checks unchanged");
  r = await call({ action: "me", token: "not-a-token" });
  ok(r.status === 404, "me with a bad token: 404 (as before)");

  // family
  r = await call({ action: "family_add", token: owner, name: "Ana Dungog" });
  ok(r.status === 200 && /^[A-Z2-9]{8}$/.test(r.body.invite_code), "holder adds a family member and gets an invite code");
  const code = r.body.invite_code;
  r = await call({ action: "family_join", code: code.slice(0, 4) + "-" + code.slice(4).toLowerCase() });
  ok(r.status === 200 && r.body.me_name === "Ana Dungog" && r.body.is_owner === false, "family member joins with the code (dash and lowercase ok)");
  const ana = r.body.token;
  r = await call({ action: "marketing", token: ana, marketing: false });
  ok(r.status === 403, "family member cannot change promo consent");

  // passkey: register on Ana's phone, then sign in with it
  const phone = await new Phone().init();
  r = await call({ action: "pk_reg_options", token: ana });
  ok(r.status === 200 && r.body.options.rp.id === "localhost" && r.body.options.authenticatorSelection.userVerification === "required", "fingerprint setup: options for this site");
  let att = await phone.create(r.body.options);
  let v = await call({ action: "pk_reg_verify", token: ana, cid: r.body.cid, response: att, label: "Ana's phone" });
  ok(v.status === 200 && v.body.passkeys === 1, "fingerprint sign-in turned on");
  v = await call({ action: "pk_reg_verify", token: ana, cid: r.body.cid, response: att });
  ok(v.status === 400, "same setup challenge cannot be reused");

  r = await call({ action: "pk_auth_options" });
  ok(r.status === 200 && r.body.options.rpId === "localhost" && r.body.options.userVerification === "required", "fingerprint sign-in: options");
  let as = await phone.get(r.body.options);
  v = await call({ action: "pk_auth_verify", cid: r.body.cid, response: as });
  ok(v.status === 200 && v.body.token === ana && v.body.first_name === "Ana", "fingerprint sign-in returns Ana's own account");

  r = await call({ action: "pk_auth_options" });
  as = await phone.get(r.body.options, "https://evil.example");
  v = await call({ action: "pk_auth_verify", cid: r.body.cid, response: as });
  ok(v.status === 401, "passkey answer made for another website is refused");

  r = await call({ action: "pk_auth_options" });
  const stranger = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  as = await phone.get(r.body.options, ORIGIN, stranger.privateKey);
  v = await call({ action: "pk_auth_verify", cid: r.body.cid, response: as });
  ok(v.status === 401, "wrong key (forged signature) is refused");

  r = await call({ action: "pk_auth_options" });
  phone.uv = false; as = await phone.get(r.body.options); phone.uv = true;
  v = await call({ action: "pk_auth_verify", cid: r.body.cid, response: as });
  ok(v.status === 401, "without fingerprint/face check (no user verification) is refused");

  r = await call({ action: "pk_auth_options" });
  as = await phone.get(r.body.options);
  v = await call({ action: "pk_auth_verify", cid: r.body.cid, response: as });
  ok(v.status === 200, "signs in again (counter moves on)");
  v = await call({ action: "pk_auth_verify", cid: r.body.cid, response: as });
  ok(v.status === 400, "a sign-in answer cannot be replayed");

  // counter code for a new phone
  await sql`insert into public.admins (user_id, email) values ('00000000-0000-0000-0000-0000000000aa', 'o@t') on conflict do nothing`;
  const made = await sql.begin(async (t) => {
    await t`set local role authenticated`; await t`select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000aa', true)`;
    await t`update public.customers set tier = 'platinum' where phone = '09168666707'`;
    await t`update public.loyalty_settings set tiers = jsonb_set(tiers, '{platinum,benefits}', '"Sample benefit text"') where id = 1`;
    return await t`select public.admin_signin_code((select id from public.customers where phone = '09168666707')) c`;
  });
  r = await call({ action: "code_signin", phone: "0916-866-6707", code: "12345" });
  ok(r.status === 400, "bad counter code format refused");
  r = await call({ action: "code_signin", phone: "09168666707", code: made[0].c });
  ok(r.status === 200 && r.body.token === owner && r.body.tier_label === "Platinum" && r.body.tier_benefits === "Sample benefit text", "counter code signs the holder in; Platinum card with the Owner's benefit text");

  // support
  r = await call({ action: "support", name: "Cayman", phone: "09168666707", topic: "order", message: "My order is late", order_ref: "tbb-261207-ab12", token: owner });
  ok(r.status === 200 && r.body.ok, "Help & Support request sent");
  r = await call({ action: "support", name: "", phone: "1", topic: "x", message: "" });
  ok(r.status === 422 && Object.keys(r.body.fields).length === 4, "support form checks");

  // delete
  r = await call({ action: "delete", token: owner });
  ok(r.status === 200 && r.body.deleted, "holder deletes membership");
  r = await call({ action: "me", token: ana });
  ok(r.status === 404, "family sign-in ends with it");
} finally {
  await sql.end();
}
console.log(fails ? `${fails} FAILED` : "ALL MEMBER TESTS PASSED");
if (fails) Deno.exit(1);
