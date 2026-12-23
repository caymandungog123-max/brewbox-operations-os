import { admin, json, cors } from "./shared.ts";
import { pushRider } from "./notify.ts";

// Owner-only back office for rider pay and rider messages.
// Pay: each delivery earns its rider a share of the delivery fee (database trigger). Earnings wait until their
// release time, then the owner records a payout: cash (rider signs on the screen) or GCash (reference + receipt photo).
// This function only RECORDS payouts. It never sends money anywhere.
// Messages: announcements, memos and updates to all riders or one rider, pushed to their phones.
const SIGNED = 600; // photo links last 10 minutes
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, max);
const cleanBody = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim().slice(0, max);
const r2 = (n: number) => Math.round(n * 100) / 100;
const RIDER_APP = "/rider.html";
const ICON = "/assets/img/rider-icon-192.png?v=1";
const KINDS: Record<string, string> = { announcement: "📣 Announcement", memo: "📄 Memo", update: "🆕 Update" };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hourTxt = (t: string) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
// plain words for the pay rule, shown to riders and in the alert they get when it changes
function ruleText(st: any) {
  if (st.mode === "weekly") {
    const d = DAYS[st.weekday], before = DAYS[(st.weekday + 6) % 7];
    return `Pay day is every ${d} at ${hourTxt(st.time)}. Deliveries from ${d} to ${before} are paid on the next ${d}. A delivery made on ${d} itself is paid the ${d} after.`;
  }
  return `Pay for each delivery is released ${st.days === 0 ? "the same day" : st.days === 1 ? "the next day" : st.days + " days later"} at ${hourTxt(st.time)}.`;
}

// data:image/...;base64 -> bytes, checked type and size
function image(data: unknown, maxBytes: number) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ""));
  if (!m) return null;
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  if (bytes.length < 200 || bytes.length > maxBytes) return null;
  return { bytes, type: m[1], ext: m[1] === "image/png" ? "png" : m[1] === "image/webp" ? "webp" : "jpg" };
}
const rid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    let db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: me } = await db.from("admins").select("user_id, name, email, role, active").eq("user_id", u.user.id).maybeSingle();
    if (!me || me.role !== "owner" || me.active === false) return json(req, { error: "Only the owner can manage rider pay and messages." }, 403);
    db = admin(u.user.id); // every change is credited to the owner in the activity log
    const myName = me.name || me.email || "Owner";
    const b = await req.json().catch(() => ({}));
    const a = String(b.action || "");
    const now = new Date();

    const settings = async () => {
      const { data } = await db.from("store_settings").select("rider_share_pct, rider_payout_days, rider_payout_time, rider_payout_mode, rider_payout_weekday, rider_pay_notice").order("id").limit(1).maybeSingle();
      const st = { share_pct: data?.rider_share_pct ?? 100, days: data?.rider_payout_days ?? 1, time: String(data?.rider_payout_time ?? "13:00").slice(0, 5),
        mode: data?.rider_payout_mode === "weekly" ? "weekly" : "days", weekday: data?.rider_payout_weekday ?? 1, notice: data?.rider_pay_notice || "" };
      return { ...st, rule_text: ruleText(st) };
    };
    const signed = async (paths: (string | null)[]) => {
      const list = paths.filter(Boolean) as string[];
      if (!list.length) return {} as Record<string, string>;
      const { data } = await db.storage.from("rider-pay").createSignedUrls(list, SIGNED);
      const out: Record<string, string> = {};
      (data || []).forEach((x: any) => { if (x.path && x.signedUrl) out[x.path] = x.signedUrl; });
      return out;
    };

    /* ---------- pay ---------- */
    if (a === "overview") { // every rider: waiting, ready to collect, paid
      const { data: riders } = await db.from("admins").select("user_id, name, phone, active, photo_path, gcash_number, gcash_name, gcash_qr_path").eq("role", "rider").order("name");
      const qr = await signed((riders || []).map((r: any) => r.gcash_qr_path));
      const ids = (riders || []).map((r: any) => r.user_id);
      const { data: open } = ids.length ? await db.from("rider_earnings").select("rider_id, amount, release_at").in("rider_id", ids).is("payout_id", null).eq("void", false).limit(10000) : { data: [] };
      const { data: pays } = ids.length ? await db.from("rider_payouts").select("rider_id, amount, status, method, created_at, paid_at").in("rider_id", ids).neq("status", "cancelled").order("created_at", { ascending: false }).limit(5000) : { data: [] };
      const t = now.getTime();
      return json(req, {
        settings: await settings(),
        riders: (riders || []).map((r: any) => {
          const mine = (open || []).filter((e: any) => e.rider_id === r.user_id);
          const ready = mine.filter((e: any) => Date.parse(e.release_at) <= t), waiting = mine.filter((e: any) => Date.parse(e.release_at) > t);
          const p = (pays || []).filter((x: any) => x.rider_id === r.user_id);
          return {
            id: r.user_id, name: r.name, phone: r.phone, active: r.active !== false,
            gcash_number: r.gcash_number || null, gcash_name: r.gcash_name || null, gcash_qr_url: r.gcash_qr_path ? qr[r.gcash_qr_path] || null : null,
            photo: r.photo_path ? `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/rider-photos/${r.photo_path}` : null,
            ready: r2(ready.reduce((s: number, e: any) => s + Number(e.amount), 0)), ready_n: ready.length,
            waiting: r2(waiting.reduce((s: number, e: any) => s + Number(e.amount), 0)), waiting_n: waiting.length,
            next_release: waiting.map((e: any) => e.release_at).sort()[0] || null,
            paid: r2(p.filter((x: any) => x.status === "paid").reduce((s: number, x: any) => s + Number(x.amount), 0)),
            to_sign: r2(p.filter((x: any) => x.status === "awaiting_signature").reduce((s: number, x: any) => s + Number(x.amount), 0)),
            last_paid_at: p.find((x: any) => x.status === "paid")?.paid_at || null,
          };
        }),
      });
    }

    if (a === "rider") { // one rider's earnings and payouts (for their profile)
      const id = clean(b.rider_id, 40);
      const { data: r } = await db.from("admins").select("user_id, name").eq("user_id", id).eq("role", "rider").maybeSingle();
      if (!r) return json(req, { error: "That rider no longer exists." }, 404);
      const { data: earn } = await db.from("rider_earnings").select("id, ref, zone, delivery_fee, share_pct, amount, earned_at, release_at, payout_id, void, void_reason").eq("rider_id", id).order("earned_at", { ascending: false }).limit(120);
      const { data: pays } = await db.from("rider_payouts").select("*").eq("rider_id", id).order("created_at", { ascending: false }).limit(40);
      const urls = await signed((pays || []).flatMap((p: any) => [p.signature_path, p.receipt_path]));
      return json(req, {
        settings: await settings(), earnings: earn || [],
        payouts: (pays || []).map((p: any) => ({ ...p, signature_url: p.signature_path ? urls[p.signature_path] || null : null, receipt_url: p.receipt_path ? urls[p.receipt_path] || null : null, signature_path: undefined, receipt_path: undefined })),
      });
    }

    if (a === "settings_save") {
      const pct = Math.round(Number(b.share_pct)), days = Math.round(Number(b.days)), time = String(b.time || "");
      const mode = b.mode === "weekly" ? "weekly" : "days", weekday = Math.round(Number(b.weekday ?? 1));
      const notice = cleanBody(b.notice, 1500);
      if (!(pct >= 0 && pct <= 100)) return json(req, { error: "The rider’s share must be 0 to 100%." }, 422);
      if (!(days >= 0 && days <= 14)) return json(req, { error: "Release pay 0 to 14 days after the delivery." }, 422);
      if (!(weekday >= 0 && weekday <= 6)) return json(req, { error: "Pick the pay day." }, 422);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return json(req, { error: "Pick a release time." }, 422);
      const before = await settings();
      const { error } = await db.from("store_settings").update({ rider_share_pct: pct, rider_payout_days: days, rider_payout_time: time, rider_payout_mode: mode, rider_payout_weekday: weekday, rider_pay_notice: notice || null }).gte("id", 0);
      if (error) throw error;
      const st = await settings();
      const ruleChanged = before.mode !== st.mode || before.days !== st.days || before.time !== st.time || before.weekday !== st.weekday;
      let moved = 0, told = 0;
      if (ruleChanged && b.apply_waiting !== false) { const { data: n, error: e2 } = await db.rpc("rider_pay_reschedule"); if (e2) throw e2; moved = Number(n) || 0; }
      // tell every rider, in their app and on their phone
      if (b.notify !== false && (ruleChanged || before.share_pct !== st.share_pct || before.notice !== st.notice)) {
        const lines = [`Rider share: ${st.share_pct}% of each delivery fee.`, st.rule_text];
        if (ruleChanged && moved) lines.push("Pay that is still waiting now follows this schedule.");
        if (st.notice) lines.push("", st.notice);
        const { data: rs } = await db.from("admins").select("user_id").eq("role", "rider").neq("active", false);
        const targets = (rs || []).map((r: any) => r.user_id); told = targets.length;
        const title = ruleChanged ? "Pay schedule updated" : before.share_pct !== st.share_pct ? "Rider share updated" : "Pay announcement";
        const { data: m } = await db.from("rider_messages").insert({ kind: "update", rider_id: null, title, body: lines.join("\n"), needs_ack: ruleChanged, created_by: me.user_id, created_by_name: myName }).select("id").single();
        const push = async () => { let n = 0; for (const t of targets) n += (await pushRider(db, t, { title: "💰 " + title, body: st.rule_text.slice(0, 120), url: RIDER_APP + "#pay", tag: "rpay-rule", icon: ICON } as any).catch(() => 0)) > 0 ? 1 : 0; if (m) await db.from("rider_messages").update({ pushed: n }).eq("id", m.id); };
        // @ts-ignore EdgeRuntime is provided by Supabase
        EdgeRuntime.waitUntil(push().catch((e) => console.error(e)));
      }
      return json(req, { ok: true, settings: st, moved, told });
    }

    if (a === "move") { // move one rider's waiting (unpaid) pay to a new release time
      const id = clean(b.rider_id, 40), at = Date.parse(String(b.release_at || ""));
      if (!Number.isFinite(at)) return json(req, { error: "Pick a date and time." }, 422);
      if (at > now.getTime() + 30 * 864e5) return json(req, { error: "Pick a time within the next 30 days." }, 422);
      let q = db.from("rider_earnings").update({ release_at: new Date(at).toISOString(), moved_by: me.user_id, moved_at: now.toISOString() }).eq("rider_id", id).is("payout_id", null).eq("void", false);
      if (b.only_waiting !== false) q = q.gt("release_at", now.toISOString());
      const { data, error } = await q.select("id, amount");
      if (error) throw error;
      const n = (data || []).length;
      if (n) {
        const total = r2((data || []).reduce((t: number, e: any) => t + Number(e.amount), 0));
        const whenTxt = new Date(at).toLocaleString("en-PH", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        const peso = "₱" + total.toLocaleString("en-PH", { maximumFractionDigits: 2 });
        await db.from("rider_messages").insert({ kind: "update", rider_id: id, title: "Pay time changed", body: `${peso} (${n} ${n === 1 ? "delivery" : "deliveries"}) will be ready to collect on ${whenTxt}.` + (clean(b.note, 200) ? "\n" + clean(b.note, 200) : ""), needs_ack: false, created_by: me.user_id, created_by_name: myName });
        // @ts-ignore EdgeRuntime is provided by Supabase
        EdgeRuntime.waitUntil(pushRider(db, id, { title: "💰 Pay time changed", body: `${peso} ready on ${whenTxt}`, url: RIDER_APP + "#pay", tag: "rpay-move", icon: ICON } as any).catch((e) => console.error(e)));
      }
      return json(req, { ok: true, moved: n });
    }

    if (a === "payout") {
      const id = clean(b.rider_id, 40), method = b.method === "gcash" ? "gcash" : b.method === "cash" ? "cash" : "";
      if (!method) return json(req, { error: "Choose cash or GCash." }, 422);
      const { data: r } = await db.from("admins").select("user_id, name").eq("user_id", id).eq("role", "rider").maybeSingle();
      if (!r) return json(req, { error: "That rider no longer exists." }, 404);
      let sigPath: string | null = null, receiptPath: string | null = null, ref = "", num = "";
      if (method === "cash" && !b.ask_rider) {
        const sig = image(b.signature, 600 * 1024);
        if (!sig || sig.ext !== "png") return json(req, { error: "Ask the rider to sign in the box first." }, 422);
        sigPath = `signatures/${id}/${rid()}.png`;
        const up = await db.storage.from("rider-pay").upload(sigPath, sig.bytes, { contentType: "image/png", upsert: false });
        if (up.error) throw up.error;
      }
      if (method === "gcash") {
        ref = clean(b.gcash_ref, 40).replace(/\s/g, ""); num = clean(b.gcash_number, 16).replace(/[\s-]/g, "");
        if (!/^[A-Za-z0-9]{6,40}$/.test(ref)) return json(req, { error: "Type the GCash reference number from the receipt." }, 422);
        if (num && !/^(09\d{9}|\+639\d{9})$/.test(num)) return json(req, { error: "Check the rider’s GCash number (e.g. 0917 123 4567), or leave it blank." }, 422);
        const rc = image(b.receipt, 3 * 1024 * 1024);
        if (!rc) return json(req, { error: "Add a photo or screenshot of the GCash receipt (JPG or PNG, under 3 MB)." }, 422);
        receiptPath = `receipts/${id}/${rid()}.${rc.ext}`;
        const up = await db.storage.from("rider-pay").upload(receiptPath, rc.bytes, { contentType: rc.type, upsert: false });
        if (up.error) throw up.error;
      }
      const { data: made, error } = await db.rpc("rider_payout_make", {
        p_rider: id, p_method: method, p_early: b.early === true, p_by: me.user_id, p_by_name: myName,
        p_signature_path: sigPath, p_gcash_ref: ref || null, p_gcash_number: num || null, p_receipt_path: receiptPath, p_note: clean(b.note, 300) || null,
      });
      if (error) {
        const left = [sigPath, receiptPath].filter(Boolean) as string[];
        if (left.length) await db.storage.from("rider-pay").remove(left);
        const msg = String(error.message || "");
        if (/Nothing to pay|GCash reference|cash or GCash|no longer exists/.test(msg)) return json(req, { error: msg }, 409);
        throw error;
      }
      const p = (made || [])[0];
      const peso = "₱" + Number(p.amount).toLocaleString("en-PH", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
      const msg = method === "gcash"
        ? { title: "💸 " + peso + " sent to your GCash", body: `Your delivery pay (${p.deliveries} ${p.deliveries === 1 ? "delivery" : "deliveries"}). GCash ref ${ref}. Tap to see the receipt.` }
        : sigPath ? { title: "💵 " + peso + " cash received", body: `You signed for your delivery pay (${p.deliveries} ${p.deliveries === 1 ? "delivery" : "deliveries"}). Tap to see it.` }
        : { title: "✍️ Sign for your " + peso + " cash", body: "Open the rider app and sign to confirm you received your delivery pay." };
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(pushRider(db, id, { ...msg, url: RIDER_APP + "#pay", tag: "rpay-" + p.payout_id, icon: ICON } as any).catch((e) => console.error(e)));
      return json(req, { ok: true, payout_id: p.payout_id, amount: Number(p.amount), deliveries: p.deliveries, status: method === "cash" && !sigPath ? "awaiting_signature" : "paid" });
    }

    if (a === "payout_cancel") { // only a cash payout still waiting for the rider's signature (no money has changed hands yet)
      const pid = Number(b.id);
      const { data: p } = await db.from("rider_payouts").select("id, status").eq("id", pid).maybeSingle();
      if (!p) return json(req, { error: "That payout no longer exists." }, 404);
      if (p.status !== "awaiting_signature") return json(req, { error: "Only a cash payout the rider hasn’t signed yet can be cancelled." }, 409);
      const { data: upd, error } = await db.from("rider_payouts").update({ status: "cancelled", cancelled_at: now.toISOString(), cancelled_by: me.user_id, cancel_reason: clean(b.reason, 200) || null }).eq("id", pid).eq("status", "awaiting_signature").select("id");
      if (error) throw error;
      if (!upd?.length) return json(req, { error: "The rider just signed it, so it can’t be cancelled." }, 409);
      await db.from("rider_earnings").update({ payout_id: null }).eq("payout_id", pid);
      return json(req, { ok: true });
    }

    /* ---------- messages ---------- */
    if (a === "msg_send") {
      const kind = KINDS[String(b.kind)] ? String(b.kind) : "";
      if (!kind) return json(req, { error: "Choose announcement, memo or update." }, 422);
      const title = clean(b.title, 120), body = cleanBody(b.body, 4000);
      if (!title || !body) return json(req, { error: "Add a title and a message." }, 422);
      let to: string | null = null, targets: string[] = [];
      if (b.rider_id) {
        const { data: r } = await db.from("admins").select("user_id, active").eq("user_id", clean(b.rider_id, 40)).eq("role", "rider").maybeSingle();
        if (!r) return json(req, { error: "That rider no longer exists." }, 404);
        to = r.user_id; targets = [r.user_id];
      } else {
        const { data: rs } = await db.from("admins").select("user_id").eq("role", "rider").neq("active", false);
        targets = (rs || []).map((r: any) => r.user_id);
      }
      const { data: m, error } = await db.from("rider_messages").insert({ kind, rider_id: to, title, body, needs_ack: kind === "memo" || b.needs_ack === true, created_by: me.user_id, created_by_name: myName }).select("id").single();
      if (error) throw error;
      const push = async () => {
        let n = 0;
        for (const t of targets) n += (await pushRider(db, t, { title: KINDS[kind] + (to ? " for you" : ""), body: title + " — " + body.slice(0, 100), url: RIDER_APP + "#inbox", tag: "rmsg-" + m.id, icon: ICON } as any).catch(() => 0)) > 0 ? 1 : 0;
        await db.from("rider_messages").update({ pushed: n }).eq("id", m.id);
      };
      // @ts-ignore EdgeRuntime is provided by Supabase
      EdgeRuntime.waitUntil(push().catch((e) => console.error(e)));
      return json(req, { ok: true, id: m.id, riders: targets.length });
    }

    if (a === "msg_list") {
      const { data: ms } = await db.from("rider_messages").select("*").is("deleted_at", null).order("created_at", { ascending: false }).limit(60);
      const ids = (ms || []).map((m: any) => m.id);
      const { data: reads } = ids.length ? await db.from("rider_message_reads").select("message_id, rider_id, read_at, ack_at").in("message_id", ids) : { data: [] };
      const { data: riders } = await db.from("admins").select("user_id, name, active").eq("role", "rider").order("name");
      const act = (riders || []).filter((r: any) => r.active !== false);
      return json(req, {
        riders: (riders || []).map((r: any) => ({ id: r.user_id, name: r.name, active: r.active !== false })),
        messages: (ms || []).map((m: any) => {
          const aud = m.rider_id ? (riders || []).filter((r: any) => r.user_id === m.rider_id) : act;
          const rd = (reads || []).filter((x: any) => x.message_id === m.id);
          return { id: m.id, kind: m.kind, title: m.title, body: m.body, needs_ack: m.needs_ack, to: m.rider_id, created_at: m.created_at, by: m.created_by_name, pushed: m.pushed,
            people: aud.map((r: any) => { const x = rd.find((y: any) => y.rider_id === r.user_id); return { id: r.user_id, name: r.name, read_at: x?.read_at || null, ack_at: x?.ack_at || null }; }) };
        }),
      });
    }

    if (a === "msg_delete") { // takes it off the riders' inbox (kept for the record)
      const { error } = await db.from("rider_messages").update({ deleted_at: now.toISOString() }).eq("id", Number(b.id)).is("deleted_at", null);
      if (error) throw error;
      return json(req, { ok: true });
    }

    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
