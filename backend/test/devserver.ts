// Local test copy of the customer website: serves /website, runs the member function against the local Postgres,
// and answers the few public REST reads the pages make. Nothing here touches the live Supabase project.
import postgres from "npm:postgres@3.4.5";
import { handle } from "../functions/member/api.ts";
const ROOT = new URL("../../website/", import.meta.url).pathname;
const sql = postgres("postgres://postgres@localhost:55432/tbb", { host: "/tmp", max: 3, onnotice: () => {} });
const db = { rpc: async (_fn: string, args: Record<string, unknown>) => {
  try { const r = await sql.begin(async (t) => { await t`set local role service_role`; return await t`select public.member_api(${t.json(args.p as any)}) as r`; }); return { data: r[0].r, error: null }; }
  catch (e) { return { data: null, error: { message: (e as Error).message } }; } } };
const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", webp: "image/webp", webmanifest: "application/manifest+json", json: "application/json", xml: "application/xml", mp4: "video/mp4", txt: "text/plain" };
Deno.serve({ port: 8765, hostname: "127.0.0.1" }, async (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/sb/functions/v1/member") {
    if (req.method === "OPTIONS") return new Response("ok");
    return await handle(req, db);
  }
  if (u.pathname.startsWith("/sb/rest/v1/")) {
    const t = u.pathname.slice(12);
    if (t === "loyalty_settings") { const r = await sql`select enabled, points_per_peso, welcome_points, redeem_note, popup_enabled, popup_delay_s from public.loyalty_settings where id = 1`; return Response.json(r); }
    return Response.json([]);
  }
  let p = decodeURIComponent(u.pathname); if (p.endsWith("/")) p += "index.html";
  try {
    let body: Uint8Array | string = await Deno.readFile(ROOT + p.replace(/^\/+/, "").replace(/\.\.+/g, ""));
    if (p === "/assets/config.js") body = new TextDecoder().decode(body).replace(/SUPABASE_URL: '[^']+'/, "SUPABASE_URL: 'http://localhost:8765/sb'");
    return new Response(body, { headers: { "content-type": TYPES[p.split(".").pop()!] || "application/octet-stream" } });
  } catch { return new Response("not found", { status: 404 }); }
});
