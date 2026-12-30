import { admin, json, cors, siteFor, paySettings, createCheckout, createGcash, createHitpay, createPaymongo, hitpayTest, xenditTest } from "./shared.ts";
import { pmTest } from "./paymongo.ts";
import { matchZone, meters } from "./zones.ts";

function manilaYmd() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return String(d.getUTCFullYear()).slice(2) + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0");
}
function rand(n: number) {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => a[x % a.length]).join("");
}
// Delivery distance + fare (keep in step with website/assets/menu.js)
function roadKm(st: any, lat: number, lng: number) {
  const R = 6371, r = (d: number) => d * Math.PI / 180, a1 = r(+st.store_lat), a2 = r(lat), da = r(lat - +st.store_lat), dn = r(lng - +st.store_lng);
  const h = Math.sin(da / 2) ** 2 + Math.cos(a1) * Math.cos(a2) * Math.sin(dn / 2) ** 2;
  const km = 2 * R * Math.asin(Math.sqrt(h)) * (Number(st.delivery_road_factor) || 1.3);
  return Math.round(km * 10) / 10;
}
function fareFor(st: any, km: number | null) {
  const base = Math.max(0, Math.round(Number(st.delivery_fee) || 0)), per = Math.max(0, Math.round(Number(st.delivery_per_km) || 0));
  const incl = Math.max(0, Number(st.delivery_base_km) || 0);
  if (km == null || !per) return base;
  return base + Math.max(0, Math.ceil(Math.round((km - incl) * 10) / 10)) * per;
}
// Current Payment Terms & Privacy version (website/payments.html). Bump both together when the text changes.
const PAY_TERMS = "2026-12-14.2";
const DELIVERY_TERMS = "dlv-2026-12-14.2"; // delivery privacy + live location + Google Maps navigation consent
// When a customer can still add a batch to their first order (keep in step with order-status canBatch()).
function batchBlock(o: any): string | null {
  if (!o || o.status === "cancelled") return "Your first order was cancelled, so please place a new order.";
  if (o.archived_at) return "Your first order is closed. Please place a new order.";
  const age = Date.now() - Date.parse(o.created_at);
  if (o.order_type === "dine_in") return age > 4 * 3600e3 ? "Your table order is from a while ago. Please place a new order." : null;
  if (o.status === "completed" || age > 6 * 3600e3) return "Your first order is already done. Please place a new order.";
  if (o.order_type === "delivery" && (o.out_at || o.delivered_at)) return "Your rider already left with your first order. Please place a new delivery order.";
  return null;
}
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  try {
    const b = await req.json().catch(() => null);
    if (!b) return json(req, { error: "Invalid request." }, 400);
    const db = admin();
    // scheduled maintenance: bring the switch up to this minute first, so no order slips in right at the start time
    await db.rpc("maintenance_now").then(() => null, () => null);
    const { data: st } = await db.from("store_settings").select("*").eq("id", 1).single();
    if (st?.maintenance) {
      const back = st.maintenance_until ? new Date(st.maintenance_until).toLocaleString("en-PH", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }) : "";
      return json(req, { error: "We’re doing scheduled maintenance" + (back ? " until " + back : "") + ". Online ordering is paused — please order again then, or at our counter.", maintenance: true }, 409);
    }
    if (!st?.ordering_open) return json(req, { error: "We’re not taking online orders right now — please order at the counter." }, 409);

    // "Order another batch": a new order linked to the customer's first order (needs that order's private link token).
    // It keeps the first order's table, pickup or delivery drop and rider; a delivery batch pays no second delivery fee.
    let root: any = null, batch_no: number | null = null;
    if (b.batch_of) {
      const { data: par } = await db.from("orders").select("*").eq("ref", String(b.batch_of).slice(0, 40)).maybeSingle();
      if (!par || !/^[0-9a-f-]{36}$/i.test(String(b.batch_token || "")) || par.access_token !== String(b.batch_token)) return json(req, { error: "We couldn’t find your first order. Please open it again from your order link." }, 404);
      root = par;
      if (par.parent_ref) { const { data: r0 } = await db.from("orders").select("*").eq("ref", par.parent_ref).maybeSingle(); if (r0) root = r0; }
      const why = batchBlock(root);
      if (why) return json(req, { error: why, batch_closed: true }, 409);
      const { count } = await db.from("orders").select("id", { count: "exact", head: true }).eq("parent_ref", root.ref);
      const next = (count || 0) + 2;
      batch_no = next;
      if (next > 20) return json(req, { error: "That’s a lot of batches! Please place a new order instead." }, 409);
    }
    const name = root ? clean(root.customer_name, 60) : clean(b.name, 60);
    const phone = root ? String(root.phone || "") : clean(b.phone, 20);
    let ph = phone.replace(/[\s-]/g, "");
    const order_type = root ? root.order_type : b.order_type === "dine_in" ? "dine_in" : b.order_type === "take_out" ? "take_out" : b.order_type === "delivery" ? "delivery" : "";
    const delivery_address = order_type === "delivery" ? (root ? root.delivery_address : clean(b.delivery_address, 300)) : null;
    const delivery_landmark = order_type === "delivery" ? (root ? root.delivery_landmark : clean(b.delivery_landmark, 200) || null) : null;
    // Exact drop pin (required for delivery) → road distance from the store → delivery fee. Same formula as menu.js deliveryFare().
    const dp = b.drop || null;
    let drop = order_type === "delivery" && !root && dp && Number.isFinite(+dp.lat) && Number.isFinite(+dp.lng) && +dp.lat > 4 && +dp.lat < 22 && +dp.lng > 116 && +dp.lng < 127
      ? { lat: +dp.lat, lng: +dp.lng, acc: Number.isFinite(+dp.acc) ? Math.min(99999, Math.max(0, Math.round(+dp.acc))) : null } : null;
    let drop_km = drop && st.store_lat != null ? roadKm(st, drop.lat, drop.lng) : null;
    // Barangay zones (back office → Delivery zones): the customer taps their barangay and pays that zone's fixed fee.
    // With no zones set up, the older distance fare (base + per km) still applies.
    const { data: zoneRows } = order_type === "delivery" && !root ? await db.from("delivery_zones").select("*").eq("active", true) : { data: [] as any[] };
    const zones: any[] = zoneRows || [];
    const useZones = order_type === "delivery" && zones.length > 0;
    // Owner switch zone_by_gps (default ON): the barangay is the one the pin is in (official PSA boundaries), never the customer's tap.
    // The pin must be near the phone's own GPS reading, so a customer can't drop it in a cheaper barangay.
    const gpsMode = useZones && st.zone_by_gps !== false;
    let zone: any = gpsMode ? null : zones.find((z) => String(z.id) === String(b.zone ?? "")) || null;
    let gpsErr: string | null = null;
    if (gpsMode) {
      const g = b.gps || null;
      const gps = g && Number.isFinite(+g.lat) && Number.isFinite(+g.lng) && +g.lat > 4 && +g.lat < 22 && +g.lng > 116 && +g.lng < 127
        ? { lat: +g.lat, lng: +g.lng, acc: Number.isFinite(+g.acc) ? Math.round(+g.acc) : 99999, age: Number.isFinite(+g.age) ? +g.age : 0 } : null;
      const maxM = Math.max(30, Number(st.zone_pin_max_m) || 150);
      if (!drop && gps) drop = { lat: gps.lat, lng: gps.lng, acc: gps.acc };
      if (!gps) gpsErr = "Tap “Use my location” and allow Location. Your delivery fee comes from where you are right now.";
      else if (gps.acc > 200) gpsErr = `Your phone’s GPS is too rough right now (±${gps.acc} m). Step outside or near a window, then tap “Use my location” again.`;
      else if (gps.age > 15 * 60e3) gpsErr = "Your location is from a while ago. Tap “Use my location” again.";
      else if (drop && meters(drop, gps) > maxM) gpsErr = `Your pin is ${Math.round(meters(drop, gps))} m from where your phone is. We deliver to where you are, so keep the pin within ${maxM} m of you.`;
      else {
        const { data: areaRows } = await db.from("barangay_areas").select("*");
        const m = matchZone(zones, areaRows || [], drop!);
        zone = m.zone;
        if (drop_km == null && st.store_lat != null) drop_km = roadKm(st, drop!.lat, drop!.lng);
        if (!zone) gpsErr = m.area ? `We don’t deliver to ${m.area.name}, ${m.area.town} yet. Please choose take-out or call the store.` : "Your spot is outside our delivery area. Please choose take-out or call the store.";
      }
    }
    const delivery_fee = order_type === "delivery" && !root ? (useZones ? (zone ? zone.fee : 0) : fareFor(st, drop_km)) : 0;
    // A pin far from the chosen barangay's learned point is flagged for the store (never blocks the order).
    let zone_flag: string | null = null;
    if (!gpsMode && zone && drop && zone.lat != null && zone.samples >= 3) {
      const d = Math.hypot((drop.lat - zone.lat) * 110.57, (drop.lng - zone.lng) * 111.32 * Math.cos(zone.lat * Math.PI / 180));
      if (d > Math.max(Number(zone.radius_km) * 2, 1)) {
        const near = zones.filter((z) => z.lat != null && z.samples >= 3).map((z) => ({ z, d: Math.hypot((drop.lat - z.lat) * 110.57, (drop.lng - z.lng) * 111.32 * Math.cos(z.lat * Math.PI / 180)) })).sort((a, b) => a.d - b.d)[0];
        zone_flag = `Pin is ${d.toFixed(1)} km from ${zone.name}` + (near && near.z.id !== zone.id ? ` — looks like ${near.z.name} (₱${near.z.fee})` : "");
      }
    }
    const table_no = order_type === "dine_in" ? (root ? root.table_no : clean(b.table_no, 10) || null) : null;
    const notes = clean(b.notes, 300) || null;
    const payment = b.payment === "cash" ? "cash" : b.payment === "online" ? "online" : b.payment === "gcash" ? "gcash" : b.payment === "qr" ? "qr" : b.payment === "hitpay" ? "hitpay" : b.payment === "paymongo" ? "paymongo" : b.payment === "wallet" ? "wallet" : "";
    const pay_ref = payment === "qr" ? clean(b.pay_ref, 40).replace(/\s+/g, "") : null;
    // QR: the receipt screenshot is required (kept for good in the private receipts folder); the reference number is optional
    let proof: { bytes: Uint8Array; ext: string; type: string } | null = null;
    if (payment === "qr" && typeof b.pay_proof === "string" && b.pay_proof) {
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(b.pay_proof);
      if (m && m[2].length <= 4_200_000) {
        const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
        const magic = m[1] === "jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 : m[1] === "png" ? bytes[0] === 0x89 && bytes[1] === 0x50 : bytes[8] === 0x57 && bytes[9] === 0x45;
        if (magic) proof = { bytes, ext: m[1] === "jpeg" ? "jpg" : m[1], type: "image/" + m[1] };
      }
    }
    // Anti-fraud: when the owner turns it on, EVERY order (dine-in too) needs a Brew Box account with a name, an email and a mobile,
    // confirmed with the code(s) the owner requires: email code (Resend) and/or text code (Semaphore). A Google sign-in proves the email.
    const needAcct = !!st.require_account;
    if (needAcct) {
      const tok = /^[0-9a-f-]{36}$/i.test(String(b.member || "")) ? String(b.member) : null;
      const { data: acct } = tok ? await db.rpc("member_otp", { p: { action: "status", token: tok } }) : { data: null };
      const needPhone = st.require_phone_verified !== false, needEmail = !!st.require_email_verified || !needPhone; // at least one code, always
      const ok = acct && !acct.error;
      const verified = ok && (!needPhone || acct.phone_verified) && (!needEmail || acct.email_verified);
      const complete = ok && String(acct.name || "").trim().length >= 2 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(acct.email || "")) && /^09\d{9}$/.test(String(acct.phone || ""));
      if (!verified || !complete) return json(req, { error: needPhone && !needEmail ? "Please finish your Brew Box sign-in first: your name, email and mobile number, then the code we text you."
          : "Please finish your Brew Box sign-in first: your name, email and mobile number, then the security code we email you.", need_account: true,
        need: !ok ? "signin" : !complete ? "profile" : needPhone && !acct.phone_verified ? "phone" : "email" }, 401);
      ph = acct.phone; // orders always go to the verified mobile on the account
    }
    const errs: Record<string, string> = {};
    if (name.length < 2) errs.name = "Please enter your name.";
    if (!/^(09\d{9}|\+639\d{9})$/.test(ph)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
    if (!order_type) errs.order_type = "Choose dine-in or take-out.";
    else if (root) { /* a batch keeps the first order's type, table and drop */ }
    else if (order_type === "dine_in" && !st.dine_in) errs.order_type = "Dine-in orders are paused right now.";
    else if (order_type === "take_out" && !st.take_out) errs.order_type = "Take-out orders are paused right now.";
    else if (order_type === "delivery" && (!st.delivery || st.store_lat == null)) errs.order_type = "Delivery isn’t available right now. Please choose take-out.";
    if (!root) {
      if (gpsErr) errs.delivery_pin = gpsErr;
      else if (useZones && !zone) errs.delivery_zone = "Tap your barangay.";
      if (order_type === "delivery" && !useZones && (delivery_address || "").length < 5) errs.delivery_address = "Type your full address so the rider can find you.";
      if (order_type === "delivery" && !drop && !delivery_landmark && !(delivery_address && delivery_address.length >= 8 && !useZones)) errs.delivery_address = "Add your house or a landmark — or tap “Use my location”.";
      if (order_type === "delivery" && !useZones && !drop) errs.delivery_pin = "Pin your exact location on the map so the rider finds you.";
      else if (order_type === "delivery" && !useZones && st.delivery_max_km && drop_km != null && drop_km > Number(st.delivery_max_km)) errs.delivery_pin = `Your pin is about ${drop_km} km away. We deliver within ${st.delivery_max_km} km of the store.`;
      if (order_type === "delivery" && b.delivery_consent !== DELIVERY_TERMS && b.delivery_consent !== "dlv-2026-12-14") errs.delivery_consent = "Tick “I agree” so we can deliver to you.";
    }
    // optional: the customer's GPS from checkout, only when they agreed to share it (Philippines only)
    const cl = b.cust_loc || (b.share_location === true ? b.drop : null) || null;
    const custLoc = order_type === "delivery" && !root && cl && b.share_location === true && Number.isFinite(+cl.lat) && Number.isFinite(+cl.lng) && +cl.lat > 4 && +cl.lat < 22 && +cl.lng > 116 && +cl.lng < 127
      ? { lat: +cl.lat, lng: +cl.lng, acc: Number.isFinite(+cl.acc) ? Math.min(100000, Math.max(0, Math.round(+cl.acc))) : null } : null;
    if (!payment) errs.payment = "Choose how you’ll pay.";
    if (payment === "wallet" && !/^[0-9a-f-]{36}$/i.test(String(b.member || ""))) errs.payment = "Sign in to pay with your TBB Wallet.";
    if (payment === "qr" && !proof) errs.pay_ref = "Upload the screenshot of your Maya / InstaPay receipt so our team can check your payment.";
    const needsTerms = payment === "online" || payment === "gcash" || payment === "qr" || payment === "hitpay" || payment === "paymongo";
    if (needsTerms && b.pay_terms !== PAY_TERMS && b.pay_terms !== "2026-12-14") errs.pay_terms = "Tick “I agree” to pay this way.";
    if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);

    const ps = await paySettings(db);
    const testMode = ps.env === "sandbox";
    if (payment === "hitpay" && !st.accept_hitpay && !(hitpayTest(ps) && b.test === true && ps.hitpay_api_key)) return json(req, { error: "Online payment isn’t available right now. Please choose another way to pay." }, 409);
    const pmT = pmTest(ps.paymongo_secret_key);
    if (payment === "paymongo" && !ps.paymongo_secret_key) return json(req, { error: "Online payment isn’t set up yet. Please choose another way to pay." }, 409);
    if (payment === "paymongo" && !st.accept_paymongo && !(pmT && b.test === true)) return json(req, { error: "Online payment isn’t available right now. Please choose another way to pay." }, 409);
    if (payment === "qr" && st.accept_qr === false) return json(req, { error: "QR payment is not available right now. Please choose another way to pay." }, 409);
    if (payment === "cash" && !st.accept_cash) return json(req, { error: "Pay-at-counter is not available right now." }, 409);
    if (payment === "online" && !st.accept_online && !(testMode && b.test === true))
      return json(req, { error: "Online payment isn’t switched on yet. Please choose pay at the counter." }, 409);
    if (payment === "online" && (!ps.public_key || !ps.secret_key)) return json(req, { error: "Online payment isn’t set up yet." }, 409);
    const gTest = xenditTest(ps.xendit_secret_key);
    if (payment === "gcash" && !ps.xendit_secret_key) return json(req, { error: "GCash isn’t set up yet. Please choose another way to pay." }, 409);
    if (payment === "gcash" && !st.accept_gcash && !(gTest && b.test === true))
      return json(req, { error: "GCash isn’t switched on yet. Please choose another way to pay." }, 409);

    const items = Array.isArray(b.items) ? b.items.slice(0, 40) : [];
    if (!items.length) return json(req, { error: "Your cart is empty." }, 422);
    const ids = [...new Set(items.map((i: any) => String(i.id)))];
    const { data: prods } = await db.from("products").select("*").in("id", ids);
    const byId = new Map((prods || []).map((p: any) => [p.id, p]));
    const lines: any[] = [];
    let subtotal = 0;
    for (const it of items) {
      const p: any = byId.get(String(it.id));
      if (!p || !p.available) return json(req, { error: "An item in your cart is no longer available. Please refresh the menu." }, 409);
      const sizes = Array.isArray(p.sizes) ? p.sizes : [];
      const si = Number.isInteger(it.size) ? it.size : 0;
      const z = sizes[si];
      if (!z || !(Number(z.price) > 0)) return json(req, { error: `${p.name} can’t be ordered online yet.` }, 409);
      const qty = Math.max(1, Math.min(20, parseInt(it.qty) || 1));
      let flavor: string | null = null;
      if (Array.isArray(p.flavors) && p.flavors.length) {
        const fi = Number.isInteger(it.flavor) ? it.flavor : 0;
        flavor = p.flavors[fi] ?? p.flavors[0];
      }
      let bean: string | null = null;
      if (Array.isArray(p.beans) && p.beans.length) { const bi = Number.isInteger(it.bean) ? it.bean : 0; bean = p.beans[bi] ?? p.beans[0]; }
      const coffee = !!(p.is_freeze && it.coffee);
      const unit = Number(z.price) + (coffee ? 80 : 0);
      subtotal += unit * qty;
      lines.push({ id: p.id, name: p.name, size: sizes.length > 1 || z.label !== "Regular" ? z.label : null, bean, flavor, coffee_based: coffee, qty, unit, total: unit * qty });
    }
    if (order_type === "delivery" && !root && st.delivery_min_order && subtotal < st.delivery_min_order) return json(req, { error: `Delivery needs a minimum order of ₱${st.delivery_min_order}.`, fields: { order_type: `Minimum order for delivery is ₱${st.delivery_min_order}.` } }, 422);
    // The fee always comes from Store settings; if it changed while the customer was checking out, ask them to look again.
    if (order_type === "delivery" && !root && b.delivery_fee != null && Number(b.delivery_fee) !== delivery_fee) return json(req, { error: `The delivery fee is now ₱${delivery_fee}. Please check your total and place the order again.` }, 409);
    // Take-out & delivery: each item's containers, priced from the back-office list (never from the browser)
    let container_fee = 0;
    if (order_type === "take_out" || order_type === "delivery") {
      const need = new Map<number, { qty: number; for: string[] }>();
      for (const it of lines) {
        const p: any = byId.get(it.id);
        for (const c of Array.isArray(p?.containers) ? p.containers : []) {
          const cid = Number(c?.id), q = Math.max(0, Math.min(5, parseInt(c?.qty) || 0));
          if (!Number.isInteger(cid) || !q) continue;
          const e = need.get(cid) || { qty: 0, for: [] as string[] };
          e.qty += q * it.qty; if (!e.for.includes(it.name)) e.for.push(it.name); need.set(cid, e);
        }
      }
      if (need.size) {
        const { data: cons } = await db.from("containers").select("id,name,price,image_path").in("id", [...need.keys()]).eq("active", true);
        for (const c of cons || []) {
          const e = need.get(c.id)!; const tot = c.price * e.qty;
          container_fee += tot;
          lines.push({ kind: "container", id: "container-" + c.id, container_id: c.id, name: c.name, img: c.image_path, for: e.for.slice(0, 6), qty: e.qty, unit: c.price, total: tot, source: "auto" });
        }
      }
    }
    if (b.container_fee != null && Number(b.container_fee) !== container_fee) return json(req, { error: `Containers for take-out/delivery now come to ₱${container_fee}. Please check your total and place the order again.` }, 409);
    const total = subtotal + delivery_fee + container_fee;
    let walletPinOk = false;
    if (payment === "wallet") { // the balance must cover the whole order
      const { data: w } = await db.rpc("wallet_api", { p: { action: "status", token: String(b.member) } });
      if (!w || w.error) return json(req, { error: "Sign in to pay with your TBB Wallet.", fields: { payment: "Sign in to use your wallet." } }, 401);
      if (Number(w.balance) < total) return json(req, { error: `Your TBB Wallet has ₱${w.balance}. Top up or choose another way to pay.`, fields: { payment: `Wallet balance ₱${w.balance} — not enough for ₱${total}.` } }, 422);
      // orders over the PIN amount (₱500) need the customer's 4-digit wallet PIN, checked before the order is saved
      if (total > Number(w.pin_over ?? 500)) {
        const pin = String(b.wallet_pin || "");
        if (!w.pin_set) return json(req, { error: "Set your 4-digit wallet PIN in Rewards first. Orders over ₱" + (w.pin_over ?? 500) + " need it.", need_wallet_pin: "set", fields: { payment: "Set your wallet PIN in Rewards." } }, 422);
        if (!/^\d{4}$/.test(pin)) return json(req, { error: "Enter your 4-digit wallet PIN.", need_wallet_pin: "enter", fields: { payment: "Enter your wallet PIN." } }, 422);
        const { data: pv } = await db.rpc("wallet_api", { p: { action: "pin_verify", token: String(b.member), pin } });
        if (!pv || pv.error) {
          const msg = pv?.error === "pin_locked" ? "Too many wrong PINs. Your wallet is locked for 30 minutes. Choose another way to pay, or ask our counter to reset your PIN."
            : pv?.error === "bad_pin" ? `That PIN is wrong. ${pv.left} ${pv.left === 1 ? "try" : "tries"} left before your wallet locks for 30 minutes.` : "We couldn’t check your PIN. Please try again.";
          return json(req, { error: msg, need_wallet_pin: "enter", fields: { payment: msg } }, pv?.error === "pin_locked" ? 423 : 422);
        }
        walletPinOk = true;
      }
    }
    // cash: the bill the customer will hand over, so the team (or rider) brings the right change
    const ct = Math.round(Number(b.cash_tendered));
    const cash_tendered = payment === "cash" && order_type !== "dine_in" && Number.isFinite(ct) && ct > 0 ? ct : null;
    if (cash_tendered != null && (cash_tendered < total || cash_tendered > total + 5000)) return json(req, { error: "Check the cash amount you’ll pay with.", fields: { payment: cash_tendered < total ? "The cash you’ll pay with is less than your total." : "That cash amount looks too high." } }, 422);
    // Link to a Brew Box Club member: their private token first, then their mobile number.
    let customer_id: string | null = null, byToken = false;
    const p09 = ph.startsWith("+63") ? "0" + ph.slice(3) : ph;
    if (/^[0-9a-f-]{36}$/i.test(String(b.member || ""))) {
      const { data: m } = await db.from("customers").select("id").eq("member_token", String(b.member)).maybeSingle();
      customer_id = m?.id ?? null;
      if (!customer_id) { // a family member on the account (shares the card and points)
        const { data: f } = await db.from("customer_family").select("customer_id").eq("token", String(b.member)).maybeSingle();
        customer_id = f?.customer_id ?? null;
      }
      byToken = !!customer_id;
    }
    if (!customer_id) { const { data: m } = await db.from("customers").select("id").eq("phone", p09).maybeSingle(); customer_id = m?.id ?? null; }
    const ref = "TBB-" + manilaYmd() + "-" + rand(4);
    const { data: order, error: oe } = await db.from("orders").insert({
      ref, customer_name: name, phone: ph, order_type, table_no, notes, items: lines, subtotal, total, container_fee, delivery_address, delivery_landmark, delivery_fee, cash_tendered,
      // QR = our own InstaPay QR, paid by the customer before pickup. No gateway: staff check the reference in the Maya app, then MARK PAID.
      payment_method: payment === "cash" || payment === "qr" ? "cash" : "online", gateway: payment === "cash" || payment === "qr" || payment === "wallet" ? null : payment === "gcash" ? "xendit" : payment === "hitpay" ? "hitpay" : payment === "paymongo" ? "paymongo" : "maya", payment_status: payment === "cash" || payment === "qr" ? "pay_at_counter" : "pending",
      ...(payment === "qr" ? { paid_with: "qrph", pay_ref: pay_ref || null } : {}),
      ...(root ? { parent_ref: root.ref, batch_no } : {}),
      // a delivery batch goes to the same drop with the same rider (if one is already on the first order and hasn't left)
      ...(root && order_type === "delivery" ? { delivery_consent_at: root.delivery_consent_at, delivery_consent_v: root.delivery_consent_v, drop_km: root.drop_km,
        delivery_zone_id: root.delivery_zone_id ?? null, delivery_zone: root.delivery_zone ?? null,
        ...(root.rider_id && !root.out_at ? { rider_id: root.rider_id, assigned_at: new Date().toISOString(), rider_accepted_at: root.rider_accepted_at } : {}) } : {}),
      ...(order_type === "delivery" && !root ? { delivery_consent_at: new Date().toISOString(), delivery_consent_v: DELIVERY_TERMS, drop_lat: drop?.lat, drop_lng: drop?.lng, drop_acc: drop?.acc, drop_km,
        ...(useZones ? { delivery_zone_id: zone?.id ?? null, delivery_zone: zone?.name ?? null, delivery_zone_flag: zone_flag } : {}) } : {}),
      ...(needsTerms ? { pay_terms_version: PAY_TERMS, pay_terms_at: new Date().toISOString() } : {}), is_test: payment === "gcash" ? gTest : payment === "hitpay" ? hitpayTest(ps) : payment === "paymongo" ? pmT : testMode && payment === "online", customer_id,
    }).select("id, ref, access_token").single();
    if (oe || !order) throw new Error("Could not save order: " + (oe?.message || ""));
    if (root && order_type === "delivery" && root.rider_id && !root.out_at) { // the rider's live tracking covers this batch too
      await db.from("delivery_tracks").update({ rider_id: root.rider_id }).eq("order_id", order.id);
      await db.from("delivery_events").insert({ order_id: order.id, rider_id: root.rider_id, actor: "system", kind: "assigned", meta: { batch_of: root.ref, batch_no } });
    }
    if (custLoc) { // first position for the rider, straight from checkout (wiped automatically when the delivery ends)
      await db.from("delivery_tracks").update({ cust_lat: custLoc.lat, cust_lng: custLoc.lng, cust_acc: custLoc.acc, cust_at: new Date().toISOString(), cust_sharing: "sharing" }).eq("order_id", order.id);
      await db.from("delivery_events").insert({ order_id: order.id, actor: "customer", kind: "location_shared", meta: { at: "checkout", consent: DELIVERY_TERMS } });
    }
    // Remember the member's payment choice (the type only — never card or wallet numbers) and their terms acceptance.
    if (customer_id && byToken) { // only for the signed-in member, not someone typing their number
      const upd: Record<string, unknown> = { preferred_payment: payment };
      if (needsTerms) { upd.pay_terms_version = PAY_TERMS; upd.pay_terms_at = new Date().toISOString(); }
      await db.from("customers").update(upd).eq("id", customer_id);
    }

    const site = siteFor(req);
    const back = (r: string) => `${site}/order.html?ref=${encodeURIComponent(ref)}&t=${order.access_token}&r=${r}`;
    if (proof) { // same place as receipts sent from the order page → back office "🧾 RECEIPT" button
      const path = `${ref}/${Date.now()}.${proof.ext}`;
      const up = await db.storage.from("receipts").upload(path, proof.bytes, { contentType: proof.type, upsert: false });
      if (!up.error) await db.from("orders").update({ receipt_path: path, receipt_uploaded_at: new Date().toISOString() }).eq("id", order.id);
      else console.error("receipt upload", up.error.message);
    }
    if (payment === "wallet") {
      const { data: wp } = await db.rpc("wallet_api", { p: { action: "pay", token: String(b.member), order_id: order.id, pin_checked: walletPinOk } });
      if (!wp || wp.error) {
        await db.from("orders").update({ status: "cancelled", payment_status: "failed", maya_error: "Wallet balance not enough" }).eq("id", order.id);
        return json(req, { error: "Your TBB Wallet balance changed. Please top up or choose another way to pay." }, 409);
      }
      return json(req, { ref, token: order.access_token, next: back("success"), wallet_balance: wp.balance });
    }
    if (payment === "cash" || payment === "qr") return json(req, { ref, token: order.access_token, next: back("placed"), batch_no });

    const { data: full } = await db.from("orders").select("*").eq("ref", ref).single();
    try {
      const co = payment === "gcash" ? await createGcash(db, full, site) : payment === "hitpay" ? await createHitpay(db, full, site) : payment === "paymongo" ? await createPaymongo(db, full, site) : await createCheckout(db, full, site);
      return json(req, { ref, token: order.access_token, redirectUrl: co.redirectUrl, test: co.test });
    } catch (e) {
      await db.from("orders").update({ payment_status: "failed", maya_error: "Checkout could not be opened" }).eq("ref", ref);
      return json(req, { error: (e as Error).message, ref, token: order.access_token, next: back("failure") }, 502);
    }
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong placing your order. Please try again." }, 500);
  }
});
