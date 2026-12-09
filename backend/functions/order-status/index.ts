import { admin, json, cors, siteFor, syncOrder, createCheckout, createGcash, friendlyError } from "./shared.ts";
import { vapidKeys, emailTeam } from "./notify.ts";

// The customer's order page. Every action needs the order's private access token from the order link.
const MAX_RECEIPT = 5 * 1024 * 1024;
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const b = await req.json().catch(() => ({}));
    const ref = String(b.ref || "").slice(0, 40), token = String(b.token || "");
    if (!/^[0-9a-f-]{36}$/i.test(token)) return json(req, { error: "Order not found." }, 404);
    const db = admin();
    const { data: o } = await db.from("orders").select("id, ref, access_token").eq("ref", ref).maybeSingle();
    if (!o || o.access_token !== token) return json(req, { error: "Order not found." }, 404);
    let full: any = await syncOrder(db, ref);
    const retryable = full.payment_method === "online" && ["pending", "failed", "expired", "cancelled"].includes(full.payment_status) && full.status !== "cancelled";

    if (b.action === "retry") {
      if (!retryable) return json(req, { error: "This order can’t be paid online again." }, 409);
      try { const co = full.gateway === "xendit" ? await createGcash(db, full, siteFor(req)) : await createCheckout(db, full, siteFor(req)); return json(req, { redirectUrl: co.redirectUrl }); }
      catch (e) { return json(req, { error: (e as Error).message }, 502); }
    }
    if (b.action === "pay_at_counter") {
      const { data: st } = await db.from("store_settings").select("accept_cash").eq("id", 1).single();
      if (!retryable || !st?.accept_cash) return json(req, { error: "Pay-at-counter isn’t available for this order." }, 409);
      const { data: u } = await db.from("orders").update({ payment_method: "cash", payment_status: "pay_at_counter", maya_error: null }).eq("ref", ref).select().single();
      full = u;
    }

    if (b.action === "message") {
      const body = clean(b.body, 1000);
      if (body.length < 1) return json(req, { error: "Type a message first." }, 422);
      const { count } = await db.from("order_messages").select("id", { count: "exact", head: true }).eq("order_id", full.id).eq("sender", "customer").gte("created_at", new Date(Date.now() - 10 * 60e3).toISOString());
      if ((count || 0) >= 10) return json(req, { error: "That’s a lot of messages at once. Please wait a few minutes or call 0926 288 6064." }, 429);
      const { error } = await db.from("order_messages").insert({ order_id: full.id, sender: "customer", body });
      if (error) throw error;
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(emailTeam(db, `Message about order ${full.ref}`, [["Order", full.ref], ["Customer", `${full.customer_name} · ${full.phone}`], ["Status", `${full.status} · payment ${full.payment_status}`], ["Message", body]]).catch((e) => console.error(e)));
    }
    if (b.action === "message" || b.action === "read") {
      await db.from("order_messages").update({ read_by_customer_at: new Date().toISOString() }).eq("order_id", full.id).eq("sender", "store").is("read_by_customer_at", null);
    }

    if (b.action === "push_subscribe") {
      const s = b.sub || {};
      const endpoint = String(s.endpoint || ""), p256dh = String(s.keys?.p256dh || ""), auth = String(s.keys?.auth || "");
      if (!/^https:\/\/[^\s]{10,900}$/.test(endpoint) || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,30}$/.test(auth)) return json(req, { error: "This phone can’t receive notifications." }, 422);
      const { count } = await db.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("order_id", full.id);
      if ((count || 0) >= 5) return json(req, { ok: true });
      await db.from("push_subscriptions").upsert({ order_id: full.id, endpoint, p256dh, auth, last_error: null }, { onConflict: "endpoint" });
      return json(req, { ok: true });
    }

    if (b.action === "receipt") {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ""));
      if (!m) return json(req, { error: "Please choose a photo or screenshot (JPG, PNG or WebP)." }, 422);
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > MAX_RECEIPT) return json(req, { error: "That picture is too big. Please send a screenshot under 5 MB." }, 413);
      const path = `${full.ref}/${Date.now()}.${m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg"}`;
      const up = await db.storage.from("receipts").upload(path, bytes, { contentType: m[1], upsert: false });
      if (up.error) throw up.error;
      const upd: Record<string, unknown> = { receipt_path: path, receipt_uploaded_at: new Date().toISOString() };
      const pref = clean(b.pay_ref, 40).replace(/\s+/g, "");
      if (pref && /^[A-Za-z0-9-]{6,30}$/.test(pref) && full.payment_status !== "paid") upd.pay_ref = pref;
      const { data: u } = await db.from("orders").update(upd).eq("id", full.id).select().single();
      full = u || full;
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(emailTeam(db, `Receipt sent for order ${full.ref}`, [["Order", full.ref], ["Customer", `${full.customer_name} · ${full.phone}`], ["Total", "₱" + full.total], ["Reference", full.pay_ref || "—"], ["Where", "See the receipt on the order in the back office"]]).catch((e) => console.error(e)));
    }

    if (b.action === "cancel") {
      // Customers can cancel only before paying and before the team starts making it. Paid orders go through chat (refunds).
      if (full.status !== "new" || ["paid", "refunded", "pending"].includes(full.payment_status)) return json(req, { error: full.payment_status === "paid" ? "This order is already paid, so it can’t be cancelled here. Send us a message below or call 0926 288 6064." : full.payment_status === "pending" ? "Your payment is still being confirmed. Please wait a moment, or send us a message below." : "We’ve already started your order, so it can’t be cancelled here. Please talk to us below or call 0926 288 6064." }, 409);
      const reason = clean(b.reason, 200) || null;
      const { data: u } = await db.from("orders").update({ status: "cancelled", cancelled_by: "customer", cancel_reason: reason }).eq("id", full.id).eq("status", "new").select().single();
      if (!u) return json(req, { error: "This order just changed. Please refresh." }, 409);
      full = u;
      await db.from("push_subscriptions").delete().eq("order_id", full.id);
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(emailTeam(db, `Order ${full.ref} cancelled by the customer`, [["Order", full.ref], ["Customer", `${full.customer_name} · ${full.phone}`], ["Total", "₱" + full.total], ["Reason", reason || "—"]]).catch((e) => console.error(e)));
    }

    if (b.action === "ready_seen") {
      if (["ready", "completed"].includes(full.status) && !full.ready_seen_at) {
        const { data: u } = await db.from("orders").update({ ready_seen_at: new Date().toISOString() }).eq("id", full.id).is("ready_seen_at", null).select().single();
        full = u || full;
      }
    }

    if (b.action === "picked_up") {
      if (!["paid", "pay_at_counter"].includes(full.payment_status) && full.status !== "completed") return json(req, { error: "This order isn’t finished yet." }, 409);
      const upd: Record<string, unknown> = { customer_picked_up_at: new Date().toISOString() };
      if (full.status === "ready") upd.status = "completed";
      const { data: u } = await db.from("orders").update(upd).eq("id", full.id).select().single();
      full = u || full;
    }

    const { data: msgs } = await db.from("order_messages").select("sender, body, created_at, read_by_customer_at").eq("order_id", full.id).order("created_at").limit(200);
    let vapid: string | null = null;
    try { vapid = (await vapidKeys(db)).pub; } catch (e) { console.error("vapid", e); }
    return json(req, {
      ref: full.ref, name: String(full.customer_name).split(" ")[0], order_type: full.order_type, table_no: full.table_no,
      items: full.items, total: full.total, payment_method: full.payment_method, gateway: full.gateway, payment_status: full.payment_status, paid_with: full.paid_with, qr_ref: full.pay_ref ? true : false,
      status: full.status, created_at: full.created_at, is_test: full.is_test, preparing_at: full.preparing_at, ready_at: full.ready_at, picked_up_at: full.customer_picked_up_at,
      ready_seen: !!full.ready_seen_at, cancelled_by: full.cancelled_by, can_cancel: full.status === "new" && !["paid", "refunded", "pending"].includes(full.payment_status),
      receipt_sent: !!full.receipt_path, messages: (msgs || []).map((x: any) => ({ from: x.sender, body: x.body, at: x.created_at, unread: x.sender === "store" && !x.read_by_customer_at })), vapid,
      payment_error: friendlyError(full.maya_error), can_retry: full.payment_method === "online" && ["pending", "failed", "expired", "cancelled"].includes(full.payment_status) && full.status !== "cancelled",
    });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Could not load your order." }, 500);
  }
});
