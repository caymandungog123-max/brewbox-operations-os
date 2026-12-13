import { admin, json, cors, siteFor, paySettings, createCheckout, createGcash, createHitpay, xenditTest } from "./shared.ts";

// Straight-line distance in km (for the delivery area; no routing service, so it is a little shorter than the road).
function km(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371, r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function manilaYmd() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return String(d.getUTCFullYear()).slice(2) + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0");
}
function rand(n: number) {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => a[x % a.length]).join("");
}
// Current Payment Terms & Privacy version (website/payments.html). Bump both together when the text changes.
const PAY_TERMS = "2026-12-13";
const DELIVERY_TERMS = "dlv-2026-12-10"; // delivery privacy + live location + Google Maps navigation consent
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  try {
    const b = await req.json().catch(() => null);
    if (!b) return json(req, { error: "Invalid request." }, 400);
    const db = admin();
    const { data: st } = await db.from("store_settings").select("*").eq("id", 1).single();
    if (!st?.ordering_open) return json(req, { error: "We’re not taking online orders right now — please order at the counter." }, 409);

    const name = clean(b.name, 60);
    const phone = clean(b.phone, 20);
    const ph = phone.replace(/[\s-]/g, "");
    const order_type = b.order_type === "dine_in" ? "dine_in" : b.order_type === "take_out" ? "take_out" : b.order_type === "delivery" ? "delivery" : "";
    const delivery_address = order_type === "delivery" ? clean(b.delivery_address, 300) : null;
    const delivery_landmark = order_type === "delivery" ? clean(b.delivery_landmark, 200) || null : null;
    const delivery_fee = order_type === "delivery" ? Math.max(0, Math.round(Number(st.delivery_fee) || 0)) : 0;
    const table_no = order_type === "dine_in" ? clean(b.table_no, 10) || null : null;
    const notes = clean(b.notes, 300) || null;
    const payment = b.payment === "cash" ? "cash" : b.payment === "online" ? "online" : b.payment === "gcash" ? "gcash" : b.payment === "qr" ? "qr" : b.payment === "hitpay" ? "hitpay" : "";
    const pay_ref = payment === "qr" ? clean(b.pay_ref, 40).replace(/\s+/g, "") : null;
    const errs: Record<string, string> = {};
    if (name.length < 2) errs.name = "Please enter your name.";
    if (!/^(09\d{9}|\+639\d{9})$/.test(ph)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
    if (!order_type) errs.order_type = "Choose dine-in or take-out.";
    else if (order_type === "dine_in" && !st.dine_in) errs.order_type = "Dine-in orders are paused right now.";
    else if (order_type === "take_out" && !st.take_out) errs.order_type = "Take-out orders are paused right now.";
    else if (order_type === "delivery" && (!st.delivery || st.store_lat == null)) errs.order_type = "Delivery isn’t available right now. Please choose take-out.";
    if (order_type === "delivery" && (delivery_address || "").length < 5) errs.delivery_address = "Type your full address so the rider can find you.";
    if (order_type === "delivery" && b.delivery_consent !== DELIVERY_TERMS) errs.delivery_consent = "Tick “Accept all” so we can deliver to you.";
    // optional: the customer's GPS from checkout, only when they agreed to share it (Philippines only)
    const cl = b.cust_loc || null;
    const custLoc = order_type === "delivery" && cl && b.share_location === true && Number.isFinite(+cl.lat) && Number.isFinite(+cl.lng) && +cl.lat > 4 && +cl.lat < 22 && +cl.lng > 116 && +cl.lng < 127
      ? { lat: +cl.lat, lng: +cl.lng, acc: Number.isFinite(+cl.acc) ? Math.min(100000, Math.max(0, Math.round(+cl.acc))) : null } : null;
    if (!payment) errs.payment = "Choose how you’ll pay.";
    if (payment === "qr" && !/^[A-Za-z0-9-]{6,30}$/.test(pay_ref || "")) errs.pay_ref = "Type the reference number from your payment receipt.";
    // Cash on delivery: the bill the customer will hand the rider (blank = exact amount), so the rider brings change.
    let cash_tendered: number | null = null;
    if (order_type === "delivery" && payment === "cash" && b.cash_tendered != null && String(b.cash_tendered).trim() !== "") {
      const c = Number(String(b.cash_tendered).replace(/[^0-9.]/g, ""));
      if (!Number.isFinite(c) || c <= 0 || c > 100000) errs.cash_tendered = "Type the amount you’ll pay with, e.g. 1000.";
      else cash_tendered = Math.round(c);
    }
    // Delivery area: when the customer shared their location and the store set a limit, check the distance.
    if (order_type === "delivery" && custLoc && st.delivery_max_km && st.store_lat != null && st.store_lng != null) {
      const d = km(st.store_lat, st.store_lng, custLoc.lat, custLoc.lng);
      if (d > Number(st.delivery_max_km)) errs.order_type = `Your location is about ${d.toFixed(1)} km away, and we deliver within ${st.delivery_max_km} km. Please choose take-out.`;
    }
    const needsTerms = payment === "online" || payment === "gcash" || payment === "qr" || payment === "hitpay";
    if (needsTerms && b.pay_terms !== PAY_TERMS) errs.pay_terms = "Please read and accept the Payment Terms & Privacy Policy to pay this way.";
    if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);

    const ps = await paySettings(db);
    const testMode = ps.env === "sandbox";
    if (payment === "qr" && st.accept_qr === false) return json(req, { error: "QR payment is not available right now. Please choose another way to pay." }, 409);
    if (payment === "cash" && !st.accept_cash) return json(req, { error: "Pay-at-counter is not available right now." }, 409);
    if (payment === "online" && !st.accept_online && !(testMode && b.test === true))
      return json(req, { error: "Online payment isn’t switched on yet. Please choose pay at the counter." }, 409);
    if (payment === "online" && (!ps.public_key || !ps.secret_key)) return json(req, { error: "Online payment isn’t set up yet." }, 409);
    const gTest = xenditTest(ps.xendit_secret_key);
    if (payment === "gcash" && !ps.xendit_secret_key) return json(req, { error: "GCash isn’t set up yet. Please choose another way to pay." }, 409);
    if (payment === "gcash" && !st.accept_gcash && !(gTest && b.test === true))
      return json(req, { error: "GCash isn’t switched on yet. Please choose another way to pay." }, 409);
    const hTest = ps.hitpay_env !== "production";
    if (payment === "hitpay" && !ps.hitpay_api_key) return json(req, { error: "Online payment isn’t set up yet. Please choose another way to pay." }, 409);
    if (payment === "hitpay" && !st.accept_hitpay && !(hTest && b.test === true))
      return json(req, { error: "Online payment isn’t switched on yet. Please choose another way to pay." }, 409);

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
      const coffee = !!(p.is_freeze && it.coffee);
      const unit = Number(z.price) + (coffee ? 80 : 0);
      subtotal += unit * qty;
      lines.push({ id: p.id, name: p.name, size: sizes.length > 1 || z.label !== "Regular" ? z.label : null, flavor, coffee_based: coffee, qty, unit, total: unit * qty });
    }
    if (order_type === "delivery" && st.delivery_min_order && subtotal < st.delivery_min_order) return json(req, { error: `Delivery needs a minimum order of ₱${st.delivery_min_order}.`, fields: { order_type: `Minimum order for delivery is ₱${st.delivery_min_order}.` } }, 422);
    // The fee always comes from Store settings; if it changed while the customer was checking out, ask them to look again.
    if (order_type === "delivery" && b.delivery_fee != null && Number(b.delivery_fee) !== delivery_fee) return json(req, { error: `The delivery fee is now ₱${delivery_fee}. Please check your total and place the order again.` }, 409);
    let total = subtotal + delivery_fee;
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
    // Points off the bill (wish list item 14): only the signed-in member, only when the store switched it on.
    // Points come off in whole blocks (e.g. 100 points = ₱50) and never more than the food and drinks.
    let points_redeemed = 0, points_discount = 0;
    const blocks = Math.max(0, Math.min(1000, parseInt(b.redeem_blocks) || 0));
    if (blocks > 0) {
      const { data: ls } = await db.from("loyalty_settings").select("enabled, redeem_online, redeem_points, redeem_value").eq("id", 1).single();
      if (!ls?.enabled || !ls?.redeem_online || !(ls.redeem_value > 0)) return json(req, { error: "Using points online isn’t switched on right now. Please place the order without points." }, 409);
      if (!customer_id || !byToken) return json(req, { error: "Sign in to your Brew Box Club card on this phone to use points." }, 409);
      const { data: cu } = await db.from("customers").select("points").eq("id", customer_id).single();
      const maxBlocks = Math.min(Math.floor((cu?.points || 0) / ls.redeem_points), Math.floor(subtotal / ls.redeem_value));
      if (blocks > maxBlocks) return json(req, { error: "You don’t have enough points for that. Please check and place the order again." }, 409);
      points_redeemed = blocks * ls.redeem_points; points_discount = blocks * ls.redeem_value;
      if (b.points_discount != null && Number(b.points_discount) !== points_discount) return json(req, { error: `Your points are now worth ₱${points_discount} off. Please check your total and place the order again.` }, 409);
      // Take the points first: the ledger refuses to go below zero, so two orders at once can’t spend the same points.
      const { error: le } = await db.from("points_ledger").insert({ customer_id, delta: -points_redeemed, reason: "Used on order " + ref, order_ref: ref });
      if (le) return json(req, { error: "You don’t have enough points for that. Please check and place the order again." }, 409);
      total -= points_discount;
    }
    if (total < 1 && payment !== "cash" && payment !== "qr") {
      if (points_redeemed) await db.from("points_ledger").insert({ customer_id, delta: points_redeemed, reason: "Points returned: order " + ref + " was not saved", order_ref: ref });
      return json(req, { error: "Your points cover the whole order, so there’s nothing to pay online. Please choose pay at the counter." }, 422);
    }
    const { data: order, error: oe } = await db.from("orders").insert({
      ref, customer_name: name, phone: ph, order_type, table_no, notes, items: lines, subtotal, total, delivery_address, delivery_landmark, delivery_fee,
      points_redeemed, points_discount, cash_tendered,
      // QR = our own InstaPay QR, paid by the customer before pickup. No gateway: staff check the reference in the Maya app, then MARK PAID.
      payment_method: payment === "cash" || payment === "qr" ? "cash" : "online", gateway: payment === "cash" || payment === "qr" ? null : payment === "gcash" ? "xendit" : payment === "hitpay" ? "hitpay" : "maya", payment_status: payment === "cash" || payment === "qr" ? "pay_at_counter" : "pending",
      ...(payment === "qr" ? { paid_with: "qrph", pay_ref } : {}),
      ...(order_type === "delivery" ? { delivery_consent_at: new Date().toISOString(), delivery_consent_v: DELIVERY_TERMS } : {}),
      ...(needsTerms ? { pay_terms_version: PAY_TERMS, pay_terms_at: new Date().toISOString() } : {}), is_test: payment === "gcash" ? gTest : payment === "hitpay" ? hTest : testMode && payment === "online", customer_id,
    }).select("id, ref, access_token").single();
    if (oe || !order) {
      if (points_redeemed) await db.from("points_ledger").insert({ customer_id, delta: points_redeemed, reason: "Points returned: order " + ref + " was not saved", order_ref: ref });
      throw new Error("Could not save order: " + (oe?.message || ""));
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
    if (payment === "cash" || payment === "qr") return json(req, { ref, token: order.access_token, next: back("placed") });

    const { data: full } = await db.from("orders").select("*").eq("ref", ref).single();
    try {
      const co = payment === "gcash" ? await createGcash(db, full, site) : payment === "hitpay" ? await createHitpay(db, full, site) : await createCheckout(db, full, site);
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
