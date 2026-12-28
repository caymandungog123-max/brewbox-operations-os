import { admin, json, cors } from "./shared.ts";
import { pushStaff } from "./notify.ts";

// Rings the phones of the catering team for a new inquiry, a customer's chat message or a payment to check.
// Called by the database (pg_net) with the id of an alert it just made. Safe to call by anyone: the words come from the
// database, each alert rings only once, and only on phones of staff who handle customers or payments.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    const id = String(b.id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json(req, { error: "bad id" }, 400);
    const db = admin();
    const { data: a, error } = await db.rpc("catering_alert_take", { p_id: id });
    if (error) throw new Error(error.message);
    if (!a?.title) return json(req, { ok: true, skipped: true });
    const { data: staff } = await db.from("admins").select("user_id, role, perms, active").eq("active", true);
    const ids = (staff || []).filter((s: any) => s.role !== "rider" && (s.role === "owner" || (Array.isArray(s.perms) && (s.perms.includes("customers") || s.perms.includes("payments"))))).map((s: any) => s.user_id);
    const n = await pushStaff(db, ids, { title: a.title, body: a.body, url: "/admin.html#catering", tag: a.tag });
    return json(req, { ok: true, phones: n });
  } catch (e) {
    console.error(e);
    return json(req, { error: "failed" }, 500);
  }
});
