import { admin, json, cors } from "./shared.ts";
import { pushOrder, pushStaff } from "./notify.ts";

// The caring part of an order: where the rider is before leaving, the order photo, "I received my order", and problem reports.
// Customers prove it's their order with the private link token; riders with their sign-in. Photos stay in a private bucket.
const KINDS: Record<string, string> = { spill: "Spilled or damaged", wrong_item: "Wrong item", missing_item: "Missing item", quality: "Taste or quality", late: "Came late", other: "Other concern" };
// why a rider passes a delivery on: [what the store reads, what the customer reads]
const BACKOUT: Record<string, [string, string]> = {
  vehicle: ["Motorcycle problem", "a motorcycle problem"], emergency: ["Emergency", "an emergency"], weather: ["Bad weather or unsafe road", "the weather on the road"],
  far: ["Too far or can\u2019t find the area", "the distance"], busy: ["Has another delivery", "another delivery"], other: ["Other reason", "an unexpected reason"],
};
const REPORT_MS = 24 * 3600e3;
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max);
const first = (n: unknown) => String(n || "").trim().split(" ")[0];
function photo(data: unknown) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ""));
  if (!m || m[2].length > 4_100_000) return null;
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  const img = (bytes[0] === 0xff && bytes[1] === 0xd8) || (bytes[0] === 0x89 && bytes[1] === 0x50) || (bytes[0] === 0x52 && bytes[1] === 0x49);
  return img && bytes.length > 500 && bytes.length <= 3 * 1024 * 1024 ? { bytes, type: m[1], ext: m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg" } : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || "");
    const db = admin();
    const custUrl = (o: any) => `/order.html?ref=${encodeURIComponent(o.ref)}&t=${o.access_token}`;
    const save = async (dir: string, p: { bytes: Uint8Array; type: string; ext: string }) => {
      const path = `${dir}/${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}.${p.ext}`;
      const up = await db.storage.from("order-photos").upload(path, p.bytes, { contentType: p.type, upsert: false });
      if (up.error) throw up.error;
      return path;
    };

    /* ---------- rider: steps before leaving the store, and the photo of the packed order ----------
       "On my way to the store" -> "I picked up the order" -> (optional photo) -> rider-api "start" = going to the customer, when the KPI clock starts. */
    if (["rider_steps", "pass", "to_store", "picked_up", "rider_photo", "back_out"].includes(a)) {
      const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await db.auth.getUser(jwt);
      if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
      const { data: me } = await db.from("admins").select("user_id, name, role, active").eq("user_id", u.user.id).maybeSingle();
      if (!me || me.role !== "rider" || me.active === false) return json(req, { error: "This account isn’t an active rider account." }, 403);
      if (a === "rider_steps") {
        const { data: rows } = await db.from("orders").select("ref, created_at, to_store_at, rider_picked_at, order_photo_path, voided_at, drop_lat, drop_lng, drop_acc").eq("rider_id", me.user_id).in("status", ["new", "preparing", "ready"]).is("delivered_at", null).limit(20);
        const { data: shut } = await db.from("orders").select("ref").eq("order_type", "delivery").not("voided_at", "is", null).is("rider_id", null).in("status", ["new", "preparing", "ready"]).limit(100);
        // hide from this rider: deliveries they passed on, and add-on batches whose first order is still waiting (they travel together)
        const { data: open } = await db.from("orders").select("id, ref, parent_ref").eq("order_type", "delivery").is("rider_id", null).is("offline_rider_id", null).is("delivered_at", null).in("status", ["new", "preparing", "ready"]).limit(100);
        const { data: no } = open?.length ? await db.from("delivery_events").select("order_id, meta").eq("rider_id", me.user_id).eq("kind", "declined").in("order_id", open.map((r: any) => r.id)) : { data: [] };
        const hide = (open || []).filter((r: any) => (no || []).some((n: any) => n.order_id === r.id && !n.meta?.timeout) || (r.parent_ref && (open || []).some((p: any) => p.ref === r.parent_ref)));
        return json(req, { closed: [...(shut || []), ...hide].map((r: any) => r.ref), steps: Object.fromEntries((rows || []).map((r: any) => [r.ref, { to_store_at: r.to_store_at, picked_at: r.rider_picked_at, has_photo: !!r.order_photo_path, pin: r.drop_lat != null ? { lat: r.drop_lat, lng: r.drop_lng, acc: r.drop_acc, at: r.created_at, pin: true } : null, voided: !!r.voided_at }])) });
      }
      if (a === "pass") { // "can't take this one": stops ringing this rider only; the others still see it
        const { data: p } = await db.from("orders").select("id").eq("ref", clean(b.ref, 40)).eq("order_type", "delivery").is("rider_id", null).is("delivered_at", null).maybeSingle();
        if (p) await db.from("delivery_events").insert({ order_id: p.id, rider_id: me.user_id, actor: "rider", actor_id: me.user_id, kind: "declined", meta: { passed: true } });
        return json(req, { ok: true });
      }
      const { data: o } = await db.from("orders").select("id, ref, access_token, rider_id, status, out_at, delivered_at, to_store_at, rider_picked_at, rider_accepted_at, order_photo_path, parent_ref, customer_name").eq("ref", clean(b.ref, 40)).maybeSingle();
      if (!o || o.rider_id !== me.user_id) return json(req, { error: "This delivery isn’t assigned to you." }, 403);
      if (o.delivered_at || !["new", "preparing", "ready"].includes(o.status)) return json(req, { error: "This delivery is already finished." }, 409);
      const log = (kind: string) => db.from("delivery_events").insert({ order_id: o.id, rider_id: me.user_id, actor: "rider", actor_id: me.user_id, kind });
      if (a === "back_out") {
        const why = String(b.kind || ""), note = clean(b.note, 200);
        if (!BACKOUT[why]) return json(req, { error: "Pick a reason first." }, 422);
        if (why === "other" && note.length < 3) return json(req, { error: "Please write the reason." }, 422);
        if (o.out_at) return json(req, { error: "You already left the store with this order. Please call the store at 0926 288 6064." }, 409);
        if (o.rider_picked_at && b.returned !== true) return json(req, { error: "Return the order to the store first, then tick the box." }, 409);
        const reason = BACKOUT[why][0] + (note ? ": " + note : "");
        // batches of the same delivery go together
        const root = o.parent_ref || o.ref;
        const { data: grp } = await db.from("orders").select("id, ref, access_token").eq("rider_id", me.user_id).is("out_at", null).is("delivered_at", null).is("voided_at", null).in("status", ["new", "preparing", "ready"]).or(`ref.eq.${root},parent_ref.eq.${root}`);
        const at = new Date().toISOString(), done: any[] = [];
        for (const g of (grp || []).sort((x: any, y: any) => (x.ref === root ? -1 : y.ref === root ? 1 : 0))) {
          await db.from("delivery_events").insert({ order_id: g.id, rider_id: me.user_id, actor: "rider", actor_id: me.user_id, kind: "declined", meta: { reason, backed_out: true } }); // first: so auto-dispatch skips this rider
          const { data: ok } = await db.from("orders").update({ rider_id: null, rider_notified_at: null, pool_notified_at: null, backout_at: at, backout_kind: why, backout_reason: reason, backout_rider: me.name, backout_had_order: !!o.rider_picked_at }).eq("id", g.id).eq("rider_id", me.user_id).is("out_at", null).select("id");
          if (ok?.length) done.push(g);
        }
        if (!done.length) return json(req, { error: "This delivery changed. Please refresh." }, 409);
        const tell = async () => {
          const { data: st } = await db.from("admins").select("user_id, role, perms").eq("active", true).neq("role", "rider");
          const ids = (st || []).filter((x: any) => x.role === "owner" || (Array.isArray(x.perms) && x.perms.includes("orders"))).map((x: any) => x.user_id);
          await Promise.allSettled([
            pushStaff(db, ids, { title: `\u26a0\ufe0f ${first(me.name)} backed out \u00b7 ${o.ref}`, body: `${reason}.${o.rider_picked_at ? " He says the order is back at the store: please check." : ""} Looking for another rider.`, url: "/admin.html#orders", tag: "backout-" + o.ref }),
            pushOrder(db, done[0].id, { title: "We\u2019re getting you another rider", body: `${first(me.name)} can\u2019t continue because of ${BACKOUT[why][1]}. Your order ${o.ref} is safe with the store.`, url: custUrl(done[0]), tag: "rider-" + o.ref }),
          ]);
        };
        // @ts-ignore EdgeRuntime is provided by Supabase
        EdgeRuntime.waitUntil(tell().catch((e) => console.error(e)));
        return json(req, { ok: true, passed: done.length });
      }
      if (a !== "rider_photo") {
        if (o.out_at || (a === "to_store" ? o.to_store_at : o.rider_picked_at)) return json(req, { ok: true });
        if (a === "picked_up" && o.status !== "ready") return json(req, { error: "The order isn’t ready yet. Wait until the store marks it ready." }, 409);
        const now = new Date().toISOString();
        await db.from("orders").update({ to_store_at: o.to_store_at || now, rider_accepted_at: o.rider_accepted_at || now, ...(a === "picked_up" ? { rider_picked_at: now } : {}) }).eq("id", o.id).eq("rider_id", me.user_id);
        await log(a);
        const m = a === "to_store" ? { title: `🏪 ${first(me.name)} is going to the store`, body: `Your rider is on the way to pick up ${o.ref}.` } : { title: `📦 ${first(me.name)} has your order`, body: `${o.ref} was picked up from the store and leaves for you next.` };
        // @ts-ignore EdgeRuntime is provided by Supabase
        EdgeRuntime.waitUntil(pushOrder(db, o.id, { ...m, url: custUrl(o), tag: "rider-" + o.ref }).catch((e) => console.error(e)));
        return json(req, { ok: true });
      }
      if (!o.rider_picked_at) return json(req, { error: "Tap I PICKED UP THE ORDER first." }, 409);
      const p = photo(b.image);
      if (!p) return json(req, { error: "That photo couldn\u2019t be read. Please take it again." }, 422);
      const path = await save(`orders/${o.id}`, p);
      await db.from("orders").update({ order_photo_path: path, order_photo_at: new Date().toISOString() }).eq("id", o.id).eq("rider_id", me.user_id);
      if (o.order_photo_path) await db.storage.from("order-photos").remove([o.order_photo_path]);
      await log("order_photo");
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(pushOrder(db, o.id, { title: "\ud83d\udcf7 See your order", body: `${first(me.name)} took a photo of ${o.ref} before leaving the store. Tap to see it.`, url: custUrl(o), tag: "photo-" + o.ref }).catch((e) => console.error(e)));
      return json(req, { ok: true });
    }

    /* ---------- customer ---------- */
    // which of this phone's orders are finished for the customer (cancelled or voided by the store)
    if (a === "which_closed") {
      const mine = (Array.isArray(b.orders) ? b.orders : []).slice(0, 10).map((x: any) => ({ ref: clean(x?.ref, 40), token: String(x?.token || "") })).filter((x: any) => x.ref && x.token.length >= 16);
      const { data: rows } = mine.length ? await db.from("orders").select("ref, access_token, status, voided_at").in("ref", mine.map((x: any) => x.ref)) : { data: [] };
      return json(req, { closed: (rows || []).filter((r: any) => (r.voided_at || r.status === "cancelled") && mine.some((m: any) => m.ref === r.ref && m.token === String(r.access_token))).map((r: any) => r.ref) });
    }
    const token = String(b.token || "");
    if (token.length < 16) return json(req, { error: "Order not found." }, 404);
    const { data: o } = await db.from("orders").select("id, ref, access_token, customer_name, order_type, status, payment_status, voided_at, rider_id, offline_rider_id, offline_rider_name, to_store_at, rider_picked_at, order_photo_path, out_at, delivered_at, completed_at, updated_at, customer_received_at, cancelled_by, backout_at, backout_kind, backout_rider").eq("ref", clean(b.ref, 40)).maybeSingle();
    if (!o || String(o.access_token) !== token) return json(req, { error: "Order not found." }, 404);
    const closed = o.voided_at ? "store" : o.status === "cancelled" ? (o.cancelled_by === "customer" ? "customer" : "store") : null;
    if (closed && a === "status") return json(req, { closed, paid: ["paid", "refunded"].includes(o.payment_status), problems: [] });
    if (closed) return json(req, { error: "This order is closed." }, 409);
    const doneAt = o.status === "completed" ? o.delivered_at || o.completed_at || o.updated_at : null;
    const canReport = !!doneAt && Date.now() - Date.parse(doneAt) < REPORT_MS;
    const { data: probs } = await db.from("order_problems").select("id, kind, note, photo_path, created_at, resolved_at, resolved_note").eq("order_id", o.id).order("created_at");

    if (a === "status") {
      const paths = [o.order_photo_path, ...(probs || []).map((p: any) => p.photo_path)].filter(Boolean) as string[];
      const { data: signed } = paths.length ? await db.storage.from("order-photos").createSignedUrls(paths, 3600) : { data: [] };
      const url = (p: string | null) => (p ? (signed || []).find((x: any) => x.path === p)?.signedUrl || null : null);
      return json(req, {
        to_store_at: o.to_store_at, picked_at: o.rider_picked_at, photo_url: url(o.order_photo_path), store_team: o.offline_rider_name || null, backout: o.backout_at && !o.rider_id && !o.offline_rider_id ? { rider: first(o.backout_rider), why: (BACKOUT[o.backout_kind] || BACKOUT.other)[1] } : null, received_at: o.customer_received_at,
        // only for deliveries without an app rider: the customer's tap finishes the order
        can_receive: o.order_type === "delivery" && !!o.offline_rider_id && o.status === "ready" && !!o.out_at && !o.voided_at && !o.customer_received_at,
        can_report: canReport && (probs || []).length < 3, report_until: doneAt ? new Date(Date.parse(doneAt) + REPORT_MS).toISOString() : null,
        problems: (probs || []).map((p: any) => ({ kind: KINDS[p.kind] || p.kind, note: p.note, photo_url: url(p.photo_path), at: p.created_at, resolved_at: p.resolved_at, reply: p.resolved_note })),
      });
    }

    if (a === "received") {
      if (o.order_type !== "delivery" || !o.offline_rider_id || o.status !== "ready" || !o.out_at || o.voided_at) return json(req, { error: "This order can\u2019t be confirmed right now." }, 409);
      const at = new Date().toISOString();
      // paid already: finished. Cash still to collect: the store confirms the money first, so the sale is never closed unpaid.
      const upd: Record<string, unknown> = o.payment_status === "paid" ? { customer_received_at: at, status: "completed", delivered_at: at } : { customer_received_at: at };
      const { data: did } = await db.from("orders").update(upd).eq("id", o.id).eq("status", "ready").is("customer_received_at", null).select("id");
      if (did?.length) await db.from("delivery_events").insert({ order_id: o.id, actor: "customer", kind: "customer_received" });
      return json(req, { ok: true, completed: o.payment_status === "paid" });
    }

    if (a === "problem") {
      if (!canReport) return json(req, { error: "Reports are open for 24 hours after your order. Please call the store at 0926 288 6064." }, 409);
      if ((probs || []).length >= 3) return json(req, { error: "You already sent 3 reports for this order. Our team is on it." }, 429);
      const kind = String(b.kind || ""), note = clean(b.note, 600);
      if (!KINDS[kind]) return json(req, { error: "Pick what went wrong first." }, 422);
      if (kind === "other" && note.length < 3) return json(req, { error: "Please tell us what happened." }, 422);
      let path: string | null = null;
      if (b.image) { const p = photo(b.image); if (!p) return json(req, { error: "That photo couldn\u2019t be read. Please try another one." }, 422); path = await save(`problems/${o.id}`, p); }
      const { error } = await db.from("order_problems").insert({ order_id: o.id, kind, note: note || null, photo_path: path });
      if (error) throw error;
      // also lands in the order's chat with the store (never the rider's chat)
      await db.from("order_messages").insert({ order_id: o.id, sender: "customer", channel: "store", body: `\u26a0\ufe0f ${KINDS[kind]}${note ? ": " + note : ""}${path ? " (photo attached)" : ""}` });
      const alertTeam = async () => {
        const { data: st } = await db.from("admins").select("user_id, role, perms, active").eq("active", true).neq("role", "rider");
        const ids = (st || []).filter((x: any) => x.role === "owner" || (Array.isArray(x.perms) && x.perms.includes("orders"))).map((x: any) => x.user_id);
        await pushStaff(db, ids, { title: "\u26a0\ufe0f Order problem \u00b7 " + o.ref, body: `${first(o.customer_name)}: ${KINDS[kind]}${note ? " \u00b7 " + note.slice(0, 90) : ""}`, url: "/admin.html#orders", tag: "problem-" + o.ref });
      };
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(alertTeam().catch((e) => console.error(e)));
      return json(req, { ok: true });
    }
    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
