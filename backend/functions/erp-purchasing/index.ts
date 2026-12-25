// Commissary -> Purchasing (Supabase Edge Function "erp-purchasing").
// The ERP server (purchasing-server.js) is the only caller. Every call is signed with the ERP's own Ed25519 key;
// the public half is read from the ERP's website over HTTPS, so no shared secret is stored anywhere.
//   headers: x-erp-ts (ms), x-erp-sig = base64 signature of "<ts>.<sha256 hex of the body>"
//   body:    {action: "sync" | "photo" | "send" | "status", ...}
// Deploy with verify_jwt = false (the signature is the check).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const KEY_URL = Deno.env.get("ERP_PURCHASING_KEY_URL") || "https://brewbox-erp.onrender.com/api/public/purchasing-key";
const MAX_BODY = 9 * 1024 * 1024, SKEW_MS = 5 * 60 * 1000, KEY_RETRY_MS = 60 * 1000;
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");

let key: CryptoKey | null = null, keyAt = 0;
async function loadKey(force = false) {
  if (key && !force) return key;
  if (Date.now() - keyAt < KEY_RETRY_MS) return key;
  keyAt = Date.now();
  try {
    const r = await fetch(KEY_URL, { signal: AbortSignal.timeout(20000) });
    if (r.ok) key = await crypto.subtle.importKey("spki", bytes((await r.json()).key), { name: "Ed25519" }, false, ["verify"]);
    else keyAt = 0;
  } catch (e) { keyAt = 0; console.error("ERP key not read:", (e as Error).message); }
  return key;
}
async function signed(req: Request, body: Uint8Array) {
  const ts = req.headers.get("x-erp-ts") || "", sig = req.headers.get("x-erp-sig") || "";
  if (!/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > SKEW_MS || !/^[A-Za-z0-9+/]{86}==$/.test(sig)) return false;
  const msg = new TextEncoder().encode(ts + "." + await hex(body));
  const ok = async (k: CryptoKey | null) => !!k && await crypto.subtle.verify({ name: "Ed25519" }, k, bytes(sig), msg);
  return await ok(await loadKey()) || await ok(await loadKey(true));
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "POST only" });
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY) return json(413, { error: "Too large" });
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.length > MAX_BODY) return json(413, { error: "Too large" });
  if (!await signed(req, raw)) return json(401, { error: "Not allowed" });
  let b: any;
  try { b = JSON.parse(new TextDecoder().decode(raw)); } catch { return json(400, { error: "Bad JSON" }); }
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new Error(name + ": " + error.message);
    return data;
  };
  try {
    if (b.action === "sync") return json(200, await rpc("purchase_erp_sync", { p: { items: b.items || [], gone: b.gone || [] } }));
    if (b.action === "send") return json(200, { results: await rpc("purchase_erp_send", { p: { sends: b.sends || [] } }) });
    if (b.action === "status") return json(200, { needs: await rpc("purchase_erp_status", { p_ids: (b.ids || []).slice(0, 1000) }) });
    if (b.action === "photo") {
      const ext = TYPES[b.type], data = bytes(String(b.data || ""));
      if (!ext || !data.length || data.length > 5 * 1024 * 1024) return json(400, { error: "Photo type or size not accepted" });
      const path = `items/erp-${(await hex(new TextEncoder().encode(String(b.erp_id)))).slice(0, 16)}-${(await hex(data)).slice(0, 16)}.${ext}`;
      const up = await db.storage.from("purchasing").upload(path, data, { contentType: b.type, upsert: true });
      if (up.error) throw new Error("photo: " + up.error.message);
      const old = await rpc("purchase_erp_photo", { p_erp_id: b.erp_id, p_path: path });
      if (typeof old === "string" && /^items\/erp-/.test(old)) await db.storage.from("purchasing").remove([old]);
      return json(200, { ok: true });
    }
    return json(400, { error: "Unknown action" });
  } catch (e) {
    console.error((e as Error).message);
    return json(500, { error: "Could not save" });
  }
});
