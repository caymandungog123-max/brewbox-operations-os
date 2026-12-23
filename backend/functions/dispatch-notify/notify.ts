// Web push (RFC 8291 aes128gcm + VAPID), with WebCrypto only. Compact copy: vapidKeys, pushOrder, pushRider, pushStaff.
import { SupabaseClient } from "jsr:@supabase/supabase-js@2";

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => { const p = s.replace(/-/g, "+").replace(/_/g, "/"); const b = atob(p + "===".slice((p.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

export async function vapidKeys(db: SupabaseClient): Promise<{ pub: string; priv: CryptoKey }> {
  const { data } = await db.from("payment_settings").select("vapid_public, vapid_private_jwk").eq("id", 1).single();
  if (!data?.vapid_public || !data?.vapid_private_jwk) throw new Error("push keys missing");
  const priv = await crypto.subtle.importKey("jwk", data.vapid_private_jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return { pub: data.vapid_public, priv };
}
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}
async function encryptPush(p256dh: string, auth: string, payload: Uint8Array) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), uaPub = unb64u(p256dh);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), shared, cat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(payload, new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, ct);
}
async function vapidHeader(endpoint: string, keys: { pub: string; priv: CryptoKey }) {
  const h = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const p = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:coreteambrewcore@gmail.com" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.priv, enc.encode(h + "." + p));
  return `vapid t=${h}.${p}.${b64u(sig)}, k=${keys.pub}`;
}
export type Msg = { title: string; body: string; url: string; tag: string; cancel?: boolean };
async function sendAll(db: SupabaseClient, subs: any[] | null, msg: Msg, ttl: string) {
  if (!subs || !subs.length) return 0;
  const keys = await vapidKeys(db);
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const body = await encryptPush(s.p256dh, s.auth, enc.encode(JSON.stringify(msg)));
      const r = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidHeader(s.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: ttl, Urgency: "high" }, body });
      if (r.status === 404 || r.status === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
      else if (!r.ok) await db.from("push_subscriptions").update({ last_error: `${r.status} ${(await r.text()).slice(0, 150)}` }).eq("id", s.id);
      else ok++;
    } catch (e) { await db.from("push_subscriptions").update({ last_error: String((e as Error).message).slice(0, 150) }).eq("id", s.id); }
  }));
  return ok;
}
export async function pushOrder(db: SupabaseClient, orderId: string, msg: Msg) {
  const { data } = await db.from("push_subscriptions").select("*").eq("order_id", orderId);
  return sendAll(db, data, msg, "86400");
}
export async function pushRider(db: SupabaseClient, riderId: string, msg: Msg) {
  const { data } = await db.from("push_subscriptions").select("*").eq("rider_id", riderId);
  return sendAll(db, data, msg, "3600");
}
export async function pushStaff(db: SupabaseClient, ids: string[], msg: Msg) {
  if (!ids.length) return 0;
  const { data } = await db.from("push_subscriptions").select("*").in("staff_id", ids);
  return sendAll(db, data, msg, "3600");
}
