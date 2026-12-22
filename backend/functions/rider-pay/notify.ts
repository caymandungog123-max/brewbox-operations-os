// Web push (RFC 8291 aes128gcm + VAPID) and email (Resend), with WebCrypto only — no extra libraries.
// The VAPID private key is created on the server the first time it's needed and never leaves the database.
import { SupabaseClient } from "jsr:@supabase/supabase-js@2";

const enc = new TextEncoder();
export const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (s: string) => { const p = s.replace(/-/g, "+").replace(/_/g, "/"); const b = atob(p + "===".slice((p.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

export async function vapidKeys(db: SupabaseClient): Promise<{ pub: string; priv: CryptoKey }> {
  const { data } = await db.from("payment_settings").select("vapid_public, vapid_private_jwk").eq("id", 1).single();
  if (data?.vapid_public && data?.vapid_private_jwk) {
    const priv = await crypto.subtle.importKey("jwk", data.vapid_private_jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    return { pub: data.vapid_public, priv };
  }
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const pub = b64u(await crypto.subtle.exportKey("raw", kp.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  // Only store if still empty, so two first calls at once can't leave mismatched keys.
  const { data: won } = await db.from("payment_settings").update({ vapid_public: pub, vapid_private_jwk: jwk }).eq("id", 1).is("vapid_public", null).select("id");
  if (!won || !won.length) return vapidKeys(db);
  return { pub, priv: kp.privateKey };
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}

// Encrypts one push message for a browser subscription (RFC 8291, single record).
export async function encryptPush(p256dh: string, auth: string, payload: Uint8Array, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const uaPub = unb64u(p256dh), authSecret = unb64u(auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, cat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

async function vapidHeader(endpoint: string, keys: { pub: string; priv: CryptoKey }) {
  const aud = new URL(endpoint).origin;
  const h = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const p = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:coreteambrewcore@gmail.com" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.priv, enc.encode(h + "." + p));
  return `vapid t=${h}.${p}.${b64u(sig)}, k=${keys.pub}`;
}

// Sends a notification to every phone that subscribed to this order. Returns how many were delivered.
export async function pushOrder(db: SupabaseClient, orderId: string, msg: { title: string; body: string; url: string; tag: string }) {
  const { data: subs } = await db.from("push_subscriptions").select("*").eq("order_id", orderId);
  if (!subs || !subs.length) return 0;
  const keys = await vapidKeys(db);
  let ok = 0;
  for (const s of subs) {
    try {
      const body = await encryptPush(s.p256dh, s.auth, enc.encode(JSON.stringify(msg)));
      const r = await fetch(s.endpoint, {
        method: "POST",
        headers: { Authorization: await vapidHeader(s.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" },
        body,
      });
      if (r.status === 404 || r.status === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
      else if (!r.ok) await db.from("push_subscriptions").update({ last_error: `${r.status} ${(await r.text()).slice(0, 150)}` }).eq("id", s.id);
      else ok++;
    } catch (e) {
      await db.from("push_subscriptions").update({ last_error: String((e as Error).message).slice(0, 150) }).eq("id", s.id);
    }
  }
  return ok;
}

// Same as pushOrder, for a rider's phone (new assignment, customer message, incoming call).
export async function pushRider(db: SupabaseClient, riderId: string, msg: { title: string; body: string; url: string; tag: string }) {
  const { data: subs } = await db.from("push_subscriptions").select("*").eq("rider_id", riderId);
  if (!subs || !subs.length) return 0;
  const keys = await vapidKeys(db);
  let ok = 0;
  for (const s of subs) {
    try {
      const body = await encryptPush(s.p256dh, s.auth, enc.encode(JSON.stringify(msg)));
      const r = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidHeader(s.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600", Urgency: "high" }, body });
      if (r.status === 404 || r.status === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
      else if (!r.ok) await db.from("push_subscriptions").update({ last_error: `${r.status} ${(await r.text()).slice(0, 150)}` }).eq("id", s.id);
      else ok++;
    } catch (e) { await db.from("push_subscriptions").update({ last_error: String((e as Error).message).slice(0, 150) }).eq("id", s.id); }
  }
  return ok;
}

// Every staff phone that turned on order alerts (owner + Orders permission).
export async function pushStaff(db: SupabaseClient, staffIds: string[], msg: { title: string; body: string; url: string; tag: string }) {
  if (!staffIds.length) return 0;
  const { data: subs } = await db.from("push_subscriptions").select("*").in("staff_id", staffIds);
  if (!subs || !subs.length) return 0;
  const keys = await vapidKeys(db);
  let ok = 0;
  for (const s of subs) {
    try {
      const body = await encryptPush(s.p256dh, s.auth, enc.encode(JSON.stringify(msg)));
      const r = await fetch(s.endpoint, { method: "POST", headers: { Authorization: await vapidHeader(s.endpoint, keys), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "1800", Urgency: "high" }, body });
      if (r.status === 404 || r.status === 410) await db.from("push_subscriptions").delete().eq("id", s.id);
      else if (!r.ok) await db.from("push_subscriptions").update({ last_error: `${r.status} ${(await r.text()).slice(0, 150)}` }).eq("id", s.id);
      else ok++;
    } catch (e) { await db.from("push_subscriptions").update({ last_error: String((e as Error).message).slice(0, 150) }).eq("id", s.id); }
  }
  return ok;
}

// Straight-line distance in metres (no routing service is used, so no ETA is invented).
export function metres(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000, r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

const escHtml = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// Emails the store team (coreteambrewcore@gmail.com by default). Quietly does nothing until a Resend key is saved.
export async function emailTeam(db: SupabaseClient, subject: string, lines: [string, string][], replyTo?: string | null) {
  const { data } = await db.from("payment_settings").select("resend_api_key, notify_email").eq("id", 1).single();
  if (!data?.resend_api_key) return { sent: false, reason: "no_key" };
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#2E2418"><h2 style="color:#182D09;font-family:Georgia,serif">${escHtml(subject)}</h2>` +
    `<table style="border-collapse:collapse">${lines.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6B5A45;vertical-align:top">${escHtml(k)}</td><td style="padding:4px 0;white-space:pre-wrap">${escHtml(v)}</td></tr>`).join("")}</table>` +
    `<p style="margin-top:18px"><a href="https://thebrewbox.onrender.com/admin.html" style="color:#182D09;font-weight:bold">Open the back office</a></p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + data.resend_api_key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "The Brew Box <onboarding@resend.dev>", to: [data.notify_email || "coreteambrewcore@gmail.com"], subject, html, ...(replyTo ? { reply_to: replyTo } : {}) }),
  });
  if (!r.ok) { const t = (await r.text()).slice(0, 200); console.error("resend", r.status, t); return { sent: false, reason: `${r.status} ${t}` }; }
  return { sent: true };
}
