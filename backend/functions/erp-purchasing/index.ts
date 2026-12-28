// Commissary -> Purchasing (Supabase Edge Function "erp-purchasing").
// The ERP server (purchasing-server.js) is the only caller. Every call is signed with the ERP's own Ed25519 key;
// the public half is read from the ERP's website over HTTPS, so no shared secret is stored anywhere.
//   headers: x-erp-ts (ms), x-erp-sig = base64 signature of "<ts>.<sha256 hex of the body>"
//   body:    {action: "sync" | "photo" | "send" | "status" | "login" | "team" | "catering", ...}
// "catering" (Dec 28, 2026): cost per menu item, catering margins and rounding, so catering bills use the ERP's own prices.
// "login" (Dec 26, 2026): the ERP has already checked who is signed in there. It asks for a one-time sign-in for that
// person, and the ERP page hands it to the Purchasing page it shows inside the ERP, so nobody types a second login.
//   The ERP Owner signs in as the website's Owner. Anyone else must be on the Commissary's purchasing team; their
//   purchasing login is made the first time (role purchaser, a made-up email that never gets mail) and its Buy and
//   Approve always follow the Commissary. "team" carries the whole team, so someone taken off it is switched off here.
// Deploy with verify_jwt = false (the signature is the check).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const KEY_URL = Deno.env.get("ERP_PURCHASING_KEY_URL") || "https://brewbox-erp.onrender.com/api/public/purchasing-key";
const MAX_BODY = 9 * 1024 * 1024, SKEW_MS = 5 * 60 * 1000, KEY_RETRY_MS = 60 * 1000;
const ERP_PERMS = ["purchasing", "purchase_approve"];
const ERP_MAIL_DOMAIN = "erp.thebrewbox.onrender.com";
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


// One ERP person, as the ERP sends it: {id, name, perms}. Anything else is refused.
function erpPerson(x: any) {
  const id = String(x && x.id || ""), name = String(x && x.name || "").trim().slice(0, 60);
  const perms = Array.isArray(x && x.perms) ? [...new Set(x.perms.map(String))] : [];
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id) || !perms.length || perms.some((p) => !ERP_PERMS.includes(p as string))) return null;
  return { id, name: name || "Purchasing", perms: perms as string[] };
}
// Buy and Approve come from the ERP; a team lead that the Owner set on the website stays.
const withLead = (perms: string[], had: string[]) => had.includes("purchase_team") ? [...perms, "purchase_team"] : perms;

async function login(db: any, b: any) {
  let email = "";
  if (b.owner === true) {
    const { data, error } = await db.from("admins").select("user_id,email").eq("role", "owner").eq("active", true);
    if (error) throw new Error("owner: " + error.message);
    if (!data || data.length !== 1) return { status: 409, body: { error: "The website has no single Owner login to use." } };
    email = data[0].email;
  } else {
    const p = erpPerson(b.user);
    if (!p) return { status: 400, body: { error: "Not on the purchasing team" } };
    const { data: row, error } = await db.from("admins").select("user_id,email,role,perms,active").eq("erp_user", p.id).maybeSingle();
    if (error) throw new Error("find: " + error.message);
    if (row) {
      if (row.role !== "purchaser") return { status: 409, body: { error: "That purchasing login is not a purchaser login." } };
      const perms = withLead(p.perms, row.perms || []);
      const { error: ue } = await db.from("admins").update({ name: p.name, perms, active: true, must_change_password: false }).eq("user_id", row.user_id);
      if (ue) throw new Error("update: " + ue.message);
      email = row.email;
    } else {
      email = `erp-${(await hex(new TextEncoder().encode(p.id))).slice(0, 24)}@${ERP_MAIL_DOMAIN}`;
      const password = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(30))));
      let uid = "";
      const { data: cu, error: ce } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: p.name, erp: true } });
      if (cu && cu.user) uid = cu.user.id;
      else if (ce && /already/i.test(ce.message)) {   // made before, but its admins row is gone: use that account again
        const { data: gl, error: ge } = await db.auth.admin.generateLink({ type: "magiclink", email });
        if (ge || !gl || !gl.user) throw new Error("existing: " + (ge ? ge.message : "no user"));
        uid = gl.user.id;
      } else throw new Error("create: " + (ce ? ce.message : "no user"));
      const { error: ie } = await db.from("admins").upsert({ user_id: uid, email, name: p.name, role: "purchaser", perms: p.perms, active: true, must_change_password: false, erp_user: p.id }, { onConflict: "user_id" });
      if (ie) throw new Error("insert: " + ie.message);
    }
  }
  const { data: link, error: le } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (le || !link || !link.properties || !link.properties.hashed_token) throw new Error("link: " + (le ? le.message : "no token"));
  return { status: 200, body: { token_hash: link.properties.hashed_token } };
}

// The whole purchasing team as the Commissary has it now. ERP-made logins not on it are switched off.
async function team(db: any, b: any) {
  const list = (Array.isArray(b.members) ? b.members : []).slice(0, 500).map(erpPerson);
  if (list.some((x: any) => !x)) return { status: 400, body: { error: "Bad team" } };
  const want = new Map(list.map((x: any) => [x.id, x]));
  const { data: rows, error } = await db.from("admins").select("user_id,erp_user,name,perms,active").not("erp_user", "is", null);
  if (error) throw new Error("team: " + error.message);
  let changed = 0, off = 0;
  for (const r of rows || []) {
    const w: any = want.get(r.erp_user);
    if (w) {
      const perms = withLead(w.perms, r.perms || []);
      if (r.name === w.name && r.active !== false && JSON.stringify([...perms].sort()) === JSON.stringify([...(r.perms || [])].sort())) continue;
      const { error: ue } = await db.from("admins").update({ name: w.name, perms }).eq("user_id", r.user_id);   // a login switched off stays off until they open Purchasing from the ERP again
      if (ue) throw new Error("team update: " + ue.message);
      if (!perms.includes("purchase_approve")) await db.from("purchase_delegates").delete().eq("user_id", r.user_id);
      changed++;
    } else if (r.active !== false) {
      const { error: ue } = await db.from("admins").update({ active: false }).eq("user_id", r.user_id);
      if (ue) throw new Error("team off: " + ue.message);
      await db.from("purchase_delegates").delete().eq("user_id", r.user_id);
      off++;
    }
  }
  return { status: 200, body: { ok: true, changed, off } };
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
    if (b.action === "catering") return json(200, await rpc("catering_erp_sync", { p: { settings: b.settings || {}, items: b.items || [] } }));
    if (b.action === "send") return json(200, { results: await rpc("purchase_erp_send", { p: { sends: b.sends || [] } }) });
    if (b.action === "status") return json(200, { needs: await rpc("purchase_erp_status", { p_ids: (b.ids || []).slice(0, 1000) }) });
    if (b.action === "login") { const r = await login(db, b); return json(r.status, r.body); }
    if (b.action === "team") { const r = await team(db, b); return json(r.status, r.body); }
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
