import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

// CRM server: sends queued texts (Semaphore) and records each one's cost, staff replies and test texts,
// the scheduled data email (Resend, CSV + JSON attachments for other AI tools), and in-app calls to the store.
// TEST mode never calls Semaphore: each text is recorded with the cost it would have had.
const SITE = "https://thebrewbox.onrender.com";
const ALLOWED = [SITE, "https://backoffice-tbb.onrender.com", "http://localhost:8765"];
const SEMAPHORE = Deno.env.get("SEMAPHORE_BASE") || "https://api.semaphore.co/api/v4"; // tests point this at a local fake
const RESEND = Deno.env.get("RESEND_BASE") || "https://api.resend.com";
const cors = (req: Request) => { const o = req.headers.get("origin") || ""; return { "Access-Control-Allow-Origin": ALLOWED.includes(o) ? o : SITE, "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" }; };
const json = (req: Request, d: unknown, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { ...cors(req), "Content-Type": "application/json" } });
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, max);
const normPhone = (p: unknown) => { const d = String(p ?? "").replace(/[\s-]/g, ""); return d.startsWith("+63") ? "0" + d.slice(3) : d; };
export const smsParts = (t: string) => /^[\x20-\x7E\n]*$/.test(t) ? (t.length <= 160 ? 1 : Math.ceil(t.length / 153)) : (t.length <= 70 ? 1 : Math.ceil(t.length / 67));
const peso = (c: number) => "P" + (c / 100).toFixed(2);

type Staff = { id: string; name: string; owner: boolean; perms: string[] };
async function staff(db: SupabaseClient, req: Request): Promise<Staff | null> {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data: u } = await db.auth.getUser(jwt);
  if (!u?.user) return null;
  const { data: me } = await db.from("admins").select("name, email, role, perms, active").eq("user_id", u.user.id).maybeSingle();
  if (!me || me.active === false) return null;
  return { id: u.user.id, name: me.name || String(me.email).split("@")[0], owner: me.role === "owner", perms: Array.isArray(me.perms) ? me.perms : [] };
}
const can = (s: Staff | null, ...p: string[]) => !!s && (s.owner || p.some((x) => s.perms.includes(x)));

// ---------- sending ----------
type Row = { id: number; phone: string; message: string; parts: number; kind: string };
async function sendOne(db: SupabaseClient, row: Row, live: { key: string; sender: string | null } | null, cost: number, budgetLeft: { c: number }) {
  const price = row.parts * cost;
  if (!live) { await db.from("sms_log").update({ status: "test", cost_centavos: price, error: null }).eq("id", row.id); return "test"; }
  if (budgetLeft.c < price) { await db.from("sms_log").update({ status: "held", error: "Monthly text budget reached" }).eq("id", row.id); return "held"; }
  const f = new FormData();
  f.set("apikey", live.key); f.set("number", row.phone); f.set("message", row.message);
  if (live.sender) f.set("sendername", live.sender);
  try {
    const r = await fetch(SEMAPHORE + "/messages", { method: "POST", body: f });
    const out = await r.json().catch(() => null);
    const m = Array.isArray(out) ? out[0] : null;
    if (r.ok && m && !/fail|refund/i.test(String(m.status || ""))) {
      budgetLeft.c -= price;
      await db.from("sms_log").update({ status: "sent", cost_centavos: price, provider_id: String(m.message_id ?? ""), sent_at: new Date().toISOString(), error: null }).eq("id", row.id);
      return "sent";
    }
    await db.from("sms_log").update({ status: "failed", error: (r.status + " " + JSON.stringify(out)).slice(0, 300) }).eq("id", row.id);
    return "failed";
  } catch (e) {
    await db.from("sms_log").update({ status: "failed", error: String((e as Error).message).slice(0, 300) }).eq("id", row.id);
    return "failed";
  }
}
async function sendSetup(db: SupabaseClient) {
  const [{ data: s }, { data: ps }, { data: spent }] = await Promise.all([
    db.from("crm_settings").select("*").eq("id", 1).single(),
    db.from("payment_settings").select("semaphore_api_key, semaphore_sender").eq("id", 1).single(),
    db.rpc("sms_month_spend"),
  ]);
  const live = s?.sms_mode === "live" && ps?.semaphore_api_key ? { key: ps.semaphore_api_key as string, sender: (ps.semaphore_sender as string) || null } : null;
  return { s, live, cost: Number(s?.cost_centavos || 56), budgetLeft: { c: Number(s?.monthly_budget_centavos || 0) - Number(spent || 0) } };
}
async function runQueue(db: SupabaseClient) {
  // a run that died mid-way leaves texts "sending": never retry them blindly (they may have gone out), mark them for a look
  await db.from("sms_log").update({ status: "failed", error: "Interrupted while sending; check Semaphore before resending" })
    .eq("status", "sending").lt("created_at", new Date(Date.now() - 15 * 60e3).toISOString());
  const { s, live, cost, budgetLeft } = await sendSetup(db);
  const { data: rows, error } = await db.rpc("sms_claim", { p_limit: 100 });
  if (error) throw new Error(error.message);
  const tally: Record<string, number> = {};
  for (const row of (rows || []) as Row[]) {
    let r: string;
    if (!s?.sms_on) { await db.from("sms_log").update({ status: "skipped", error: "Automatic texts were switched off" }).eq("id", row.id); r = "skipped"; }
    else r = await sendOne(db, row, live, cost, budgetLeft);
    tally[r] = (tally[r] || 0) + 1;
  }
  if (tally.held) await db.from("crm_activity").insert({ area: "sms", actor: "System", line: `${tally.held} text${tally.held === 1 ? "" : "s"} are waiting: this month's text budget is used up.` });
  return tally;
}

// ---------- data email ----------
const csvCell = (v: unknown) => { const t = v == null ? "" : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
export const toCsv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const b64 = (s: string) => { const bytes = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };

export async function buildExport(db: SupabaseClient, days: number, what: string[]) {
  const since = new Date(Date.now() - days * 86400e3).toISOString();
  const { data: brain, error } = await db.rpc("crm_brain_system", { p_days: Math.max(7, days) });
  if (error) throw new Error(error.message);
  const files: { filename: string; content: string }[] = [];
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  let rows = 0;
  if (what.includes("customers")) {
    const ppl = (brain?.people || []) as any[];
    rows += ppl.length;
    files.push({ filename: `brewbox-customers-${stamp}.csv`, content: toCsv(
      ["name", "mobile", "level", "points", "orders", "spend_php", "avg_basket_php", "first_order", "last_order", "days_since_last", "avg_days_between", "favourite", "stage", "promos_ok"],
      ppl.map((p) => [p.name, p.phone, p.tier, p.points, p.orders, p.spend, p.basket, p.first_at, p.last_at, p.days_since, p.gap_days, p.fav, p.stage, p.marketing_opt_in && !p.sms_opt_out ? "yes" : "no"])) });
  }
  if (what.includes("orders")) {
    const { data: os } = await db.from("orders").select("ref, created_at, paid_at, customer_name, phone, customer_id, order_type, items, total, delivery_fee, payment_method, payment_status, status")
      .eq("is_test", false).gte("created_at", since).order("created_at").limit(5000);
    rows += (os || []).length;
    files.push({ filename: `brewbox-orders-${stamp}.csv`, content: toCsv(
      ["ref", "created_at", "paid_at", "customer", "mobile", "member", "type", "items", "total_php", "delivery_fee_php", "payment_method", "payment_status", "status"],
      (os || []).map((o: any) => [o.ref, o.created_at, o.paid_at, o.customer_name, o.phone, o.customer_id ? "yes" : "no", o.order_type,
        (Array.isArray(o.items) ? o.items : []).map((i: any) => `${i.qty || 1}x ${i.name}${i.size ? " (" + i.size + ")" : ""}`).join("; "), o.total, o.delivery_fee, o.payment_method, o.payment_status, o.status])) });
  }
  if (what.includes("sms")) {
    const { data: ls } = await db.from("sms_log").select("created_at, sent_at, phone, kind, status, parts, cost_centavos, message").gte("created_at", since).order("created_at").limit(10000);
    rows += (ls || []).length;
    files.push({ filename: `brewbox-texts-${stamp}.csv`, content: toCsv(["created_at", "sent_at", "mobile", "kind", "status", "parts", "cost_php", "message"],
      (ls || []).map((l: any) => [l.created_at, l.sent_at, l.phone, l.kind, l.status, l.parts, (l.cost_centavos / 100).toFixed(2), l.message])) });
  }
  if (what.includes("support")) {
    const { data: sr } = await db.from("support_requests").select("id, created_at, name, phone, topic, order_ref, message, status, handled_at").gte("created_at", since).order("created_at").limit(5000);
    rows += (sr || []).length;
    files.push({ filename: `brewbox-help-requests-${stamp}.csv`, content: toCsv(["id", "created_at", "name", "mobile", "topic", "order_ref", "message", "status", "answered_at"],
      (sr || []).map((x: any) => [x.id, x.created_at, x.name, x.phone, x.topic, x.order_ref, x.message, x.status, x.handled_at])) });
  }
  if (what.includes("summary")) {
    const { data: s } = await db.from("crm_settings").select("cost_centavos").eq("id", 1).single();
    const { data: costs } = await db.from("sms_log").select("cost_centavos, status").eq("status", "sent").gte("sent_at", since);
    files.push({ filename: `brewbox-summary-${stamp}.json`, content: JSON.stringify({
      schema: "brewbox-crm-summary/1", generated_at: new Date().toISOString(), period_days: days, currency: "PHP",
      kpis: brain?.kpis, notes: brain?.notes, forecast_next_7_days: brain?.forecast, top_items: brain?.items, pipeline: brain?.stages, retention: brain?.cohorts,
      texts: { sent: (costs || []).length, cost_php: (costs || []).reduce((t: number, c: any) => t + c.cost_centavos, 0) / 100, price_per_part_php: Number(s?.cost_centavos || 56) / 100 },
    }, null, 2) });
  }
  return { files, rows, brain };
}
async function sendExport(db: SupabaseClient, by: string, overrideTo?: string | null) {
  const [{ data: s }, { data: ps }] = await Promise.all([
    db.from("crm_settings").select("*").eq("id", 1).single(),
    db.from("payment_settings").select("resend_api_key, notify_email").eq("id", 1).single(),
  ]);
  const to = overrideTo || s?.export_email || ps?.notify_email;
  if (!ps?.resend_api_key) {
    await db.from("crm_exports").insert({ to_email: to, status: "no_key", error: "Add a Resend key (Payments → Team email alerts) to email data.", by_name: by });
    return { ok: false, error: "Add a Resend key first (Payments → Team email alerts). You can still download the files." };
  }
  const days = s?.export_every === "daily" ? 1 : s?.export_every === "weekly" ? 7 : 30;
  const { files, rows, brain } = await buildExport(db, days, s?.export_what || ["customers", "orders", "sms", "summary"]);
  const notes = ((brain?.notes || []) as string[]).map((n) => `<li>${n.replace(/[<>&]/g, "")}</li>`).join("");
  const r = await fetch(RESEND + "/emails", {
    method: "POST", headers: { Authorization: "Bearer " + ps.resend_api_key, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "The Brew Box CRM <onboarding@resend.dev>", to: [to], subject: `Brew Box CRM data · last ${days} day${days === 1 ? "" : "s"} · ${new Date().toLocaleDateString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" })}`,
      html: `<div style="font-family:Arial,sans-serif;color:#2E2418"><h2 style="color:#182D09">Brew Box CRM data</h2><p>Attached: ${files.map((f) => f.filename).join(", ")}.</p><ul>${notes}</ul><p style="font-size:12px;color:#6B5A45">Sent automatically by the back office (CRM → Data emails). The JSON file keeps the same layout every time, so other AI tools can read it.</p></div>`,
      attachments: files.map((f) => ({ filename: f.filename, content: b64(f.content) })) }),
  });
  if (!r.ok) { const t = (await r.text()).slice(0, 300); await db.from("crm_exports").insert({ to_email: to, rows, status: "failed", error: t, by_name: by }); return { ok: false, error: "Email failed: " + t }; }
  await db.from("crm_exports").insert({ to_email: to, rows, status: "sent", by_name: by });
  await db.from("crm_activity").insert({ area: "data", actor: by, line: `Customer data (${rows} rows) was emailed to ${to}.` });
  return { ok: true, rows, to };
}

export async function handle(req: Request, db: SupabaseClient): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const b = await req.json().catch(() => ({}));
  const a = String(b.action || "");

  // ---- called by the database every minute (no sign-in; it only sends texts that are already due) ----
  if (a === "run") return json(req, { ok: true, ...(await runQueue(db)) });
  if (a === "export_run") {
    const { data: s } = await db.from("crm_settings").select("export_every, export_last_at").eq("id", 1).single();
    if (!s || s.export_every === "off" || !s.export_last_at || Date.now() - new Date(s.export_last_at).getTime() > 5 * 60e3) return json(req, { ok: true, skipped: true });
    return json(req, await sendExport(db, "Schedule"));
  }

  // ---- customers: call the store from the app ----
  if (a === "call_store") {
    const name = clean(b.name, 60) || "Customer", phone = normPhone(clean(b.phone, 20));
    if (phone && !/^09\d{9}$/.test(phone)) return json(req, { error: "Enter a valid PH mobile number, or leave it empty." }, 422);
    const since = new Date(Date.now() - 15 * 60e3).toISOString();
    const [{ count: mine }, { count: all }] = await Promise.all([
      phone ? db.from("support_calls").select("id", { count: "exact", head: true }).eq("phone", phone).gte("started_at", since) : Promise.resolve({ count: 0 } as any),
      db.from("support_calls").select("id", { count: "exact", head: true }).gte("started_at", since),
    ]);
    if ((mine || 0) >= 4 || (all || 0) >= 40) return json(req, { error: "Too many calls right now. Please use the phone number instead." }, 429);
    let customer_id: string | null = null;
    const tok = String(b.token || "");
    if (/^[0-9a-f-]{36}$/i.test(tok)) { const { data: c } = await db.from("customers").select("id").eq("member_token", tok).maybeSingle(); customer_id = c?.id || null; }
    const { data: row, error } = await db.from("support_calls").insert({ name, phone: phone || null, customer_id }).select("id, key").single();
    if (error) return json(req, { error: "Could not start the call. Please phone us instead." }, 500);
    const { data: ss } = await db.from("store_settings").select("ordering_open").eq("id", 1).maybeSingle();
    return json(req, { ok: true, key: row.key, id: row.id, open: ss?.ordering_open !== false });
  }
  if (a === "call_end") {
    const key = String(b.key || ""), st = String(b.status || "");
    if (!/^[0-9a-f]{32}$/.test(key) || !["answered", "missed", "ended"].includes(st)) return json(req, { error: "bad" }, 400);
    const secs = Math.max(0, Math.min(7200, Math.round(Number(b.secs) || 0)));
    const { data: c } = await db.from("support_calls").select("id, name, status").eq("key", key).maybeSingle();
    if (!c) return json(req, { ok: true });
    const status = st === "ended" ? (secs > 0 ? "ended" : c.status === "answered" ? "ended" : "missed") : st;
    await db.from("support_calls").update({ status, secs: secs || null }).eq("id", c.id).in("status", ["ringing", "answered"]);
    if (status === "missed" && c.status === "ringing") await db.from("crm_activity").insert({ area: "service", actor: "System", line: `Missed in-app call from ${String(c.name).split(" ")[0]}. Call them back from Help requests.` });
    if (status !== "missed" && c.status === "ringing") await db.from("crm_activity").insert({ area: "service", actor: "System", line: `${String(c.name).split(" ")[0]} called the store from the app${secs ? ` (${Math.ceil(secs / 60)} min)` : ""}.` });
    return json(req, { ok: true });
  }

  // ---- staff ----
  const me = await staff(db, req);
  if (!me) return json(req, { error: "Please sign in again." }, 401);
  // From here on, changes are credited to this person in the activity log (live server only; tests pass their own db).
  if (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false }, global: { headers: { "x-tbb-actor": me.id, "x-tbb-via": "Back office" } } });

  if (a === "test_sms") {
    if (!can(me, "sms")) return json(req, { error: "You don’t have access to texts." }, 403);
    const phone = normPhone(clean(b.phone, 20)), message = clean(b.message, 459);
    if (!/^09\d{9}$/.test(phone)) return json(req, { error: "Enter a PH mobile number like 0917 123 4567." }, 422);
    if (message.length < 2) return json(req, { error: "Write the message first." }, 422);
    const { count } = await db.from("sms_log").select("id", { count: "exact", head: true }).eq("kind", "test").gte("created_at", new Date(Date.now() - 3600e3).toISOString());
    if ((count || 0) >= 10) return json(req, { error: "That’s 10 test texts this hour. Try again later." }, 429);
    const { live, cost, budgetLeft } = await sendSetup(db);
    const { data: row } = await db.from("sms_log").insert({ phone, kind: "test", ref: me.id, message, parts: smsParts(message), created_by: me.id, status: "sending" }).select("id, phone, message, parts, kind").single();
    const r = await sendOne(db, row as Row, live, cost, budgetLeft);
    return json(req, { ok: r === "sent" || r === "test", result: r, cost: peso(smsParts(message) * cost),
      note: r === "test" ? "TEST mode: nothing was sent. It’s in the log with the cost it would have had." : r === "held" ? "This month’s budget is used up." : r === "failed" ? "Semaphore didn’t accept it. Check the log." : "Sent." });
  }
  if (a === "reply") {
    if (!can(me, "support", "customers")) return json(req, { error: "You don’t have access to help requests." }, 403);
    const id = Number(b.request_id), message = clean(b.message, 459);
    if (message.length < 2) return json(req, { error: "Write the reply first." }, 422);
    const { data: rq } = await db.from("support_requests").select("id, phone, customer_id, name").eq("id", id).maybeSingle();
    if (!rq || !/^09\d{9}$/.test(rq.phone || "")) return json(req, { error: "That request has no valid mobile number." }, 404);
    const { live, cost, budgetLeft } = await sendSetup(db);
    const { data: row } = await db.from("sms_log").insert({ phone: rq.phone, customer_id: rq.customer_id, kind: "reply", ref: String(rq.id), message, parts: smsParts(message), created_by: me.id, status: "sending" }).select("id, phone, message, parts, kind").single();
    const r = await sendOne(db, row as Row, live, cost, budgetLeft);
    if (r === "sent" || r === "test") {
      const { data: cur } = await db.from("support_requests").select("staff_note").eq("id", rq.id).single();
      await db.from("support_requests").update({ staff_note: (`Texted by ${me.name}: ${message}` + (cur?.staff_note ? " | " + cur.staff_note : "")).slice(0, 300) }).eq("id", rq.id);
      await db.from("crm_activity").insert({ area: "service", actor: me.name, line: `${me.name} texted ${String(rq.name).split(" ")[0]} about help request #${rq.id}${r === "test" ? " (TEST mode, not sent)" : ""}.` });
    }
    return json(req, { ok: r === "sent" || r === "test", result: r, note: r === "test" ? "TEST mode: saved in the log, not sent. The Owner switches texts to LIVE in CRM → Texts." : r === "sent" ? "Text sent." : r === "held" ? "This month’s text budget is used up." : "The text didn’t go through. Please call instead." });
  }
  if (a === "balance") {
    if (!can(me, "sms")) return json(req, { error: "You don’t have access to texts." }, 403);
    const { data: ps } = await db.from("payment_settings").select("semaphore_api_key").eq("id", 1).single();
    if (!ps?.semaphore_api_key) return json(req, { ok: false, error: "No Semaphore key saved yet." });
    const r = await fetch(SEMAPHORE + "/account?apikey=" + encodeURIComponent(ps.semaphore_api_key));
    const out = await r.json().catch(() => null);
    if (!r.ok || !out) return json(req, { ok: false, error: "Semaphore didn’t answer. Try again in a minute." });
    return json(req, { ok: true, credits: Number(out.credit_balance ?? 0), account: out.account_name || null });
  }
  if (a === "export_now") {
    if (!can(me, "data_feeds")) return json(req, { error: "You don’t have access to data emails." }, 403);
    const { count } = await db.from("crm_exports").select("id", { count: "exact", head: true }).gte("at", new Date(Date.now() - 10 * 60e3).toISOString());
    if ((count || 0) >= 3) return json(req, { error: "Please wait a few minutes before emailing again." }, 429);
    const to = b.to ? clean(b.to, 120) : null;
    if (to && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return json(req, { error: "That email address doesn’t look right." }, 422);
    return json(req, await sendExport(db, me.name, to));
  }
  if (a === "export_files") { // the same files, for "Download" in the back office
    if (!can(me, "data_feeds")) return json(req, { error: "You don’t have access to data emails." }, 403);
    const days = [1, 7, 30, 90, 365].includes(Number(b.days)) ? Number(b.days) : 30;
    const what = (Array.isArray(b.what) ? b.what : ["customers", "orders", "sms", "summary"]).filter((w: string) => ["customers", "orders", "sms", "summary", "support"].includes(w));
    const { files, rows } = await buildExport(db, days, what);
    await db.from("crm_activity").insert({ area: "data", actor: me.name, line: `${me.name} downloaded customer data (${rows} rows).` });
    return json(req, { ok: true, files });
  }
  return json(req, { error: "Unknown action" }, 400);
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    try {
      const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
      return await handle(req, db);
    } catch (e) {
      console.error(e);
      return json(req, { error: "Server error: " + (e as Error).message }, 500);
    }
  });
}
