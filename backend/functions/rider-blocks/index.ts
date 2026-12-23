import { admin, json, cors } from "./shared.ts";

// Owner-only: deletes blocked riders for good (kept apart from rider-admin so nothing else there can be reached by it).
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: me } = await db.from("admins").select("role, active").eq("user_id", u.user.id).maybeSingle();
    if (!me || me.role !== "owner" || me.active === false) return json(req, { error: "Only the owner can delete blocked riders." }, 403);
    const b = await req.json().catch(() => ({})), a = String(b.action || "");

    // clean up the block list: the application, its photos, the block, and the switched-off account. Owner only, can't be undone.
    if (a === "delete_blocked") {
      let bl: any[] = [], r: any = b.id ? (await db.from("rider_applications").select("*").eq("id", String(b.id)).maybeSingle()).data : null;
      if (b.block_id) { const { data } = await db.from("rider_blocklist").select("*").eq("id", Number(b.block_id)); bl = data || []; if (bl[0]?.application_id) { const { data: x } = await db.from("rider_applications").select("*").eq("id", bl[0].application_id).maybeSingle(); r = x; } }
      else if (r) { const { data } = await db.from("rider_blocklist").select("*").eq("application_id", r.id); bl = data || []; }
      if (r && r.status !== "blocked") r = null; // only blocked applications are ever deleted here
      if (!r && !bl.length) return json(req, { error: "Only blocked riders can be deleted here." }, 404);
      const uid = bl.find((x) => x.rider_user_id)?.rider_user_id || r?.rider_user_id || null;
      let kept = false;
      if (uid) {
        const { data: acct } = await db.from("admins").select("user_id, role, blocked_at").eq("user_id", uid).maybeSingle();
        if (acct && acct.role === "rider" && acct.blocked_at) {
          const { count: pay } = await db.from("rider_earnings").select("id", { count: "exact", head: true }).eq("rider_id", uid);
          const { count: out } = await db.from("rider_payouts").select("id", { count: "exact", head: true }).eq("rider_id", uid);
          if (pay || out) kept = true; // pay records must stay: the account stays switched off
          else {
            await db.from("rider_message_reads").delete().eq("rider_id", uid);
            await db.from("rider_messages").delete().eq("rider_id", uid);
            const { error } = await db.from("admins").delete().eq("user_id", uid).eq("role", "rider");
            if (error) throw error;
            await db.auth.admin.deleteUser(uid);
          }
        }
      }
      if (r) {
        await db.storage.from("rider-kyc").remove([r.id_path, r.license_path, r.selfie_path].filter(Boolean));
        const { error } = await db.from("rider_applications").delete().eq("id", r.id).eq("status", "blocked");
        if (error) throw error;
      }
      if (bl.length) await db.from("rider_blocklist").delete().in("id", bl.map((x) => x.id));
      return json(req, { ok: true, note: kept ? "Deleted from the list. Their account stays switched off because it holds pay records." : "Deleted ✓" });
    }

    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
