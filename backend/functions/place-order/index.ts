import { admin, json, cors, siteFor, mayaBase, basic, paySettings } from "./shared.ts";

function manilaYmd() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return String(d.getUTCFullYear()).slice(2) + String(d.getUTCMonth() + 1).padStart(2, "0") + String(d.getUTCDate()).padStart(2, "0");
}
function rand(n: number) {
  const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => a[x % a.length]).join("");
}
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
    const order_type = b.order_type === "dine_in" ? "dine_in" : b.order_type === "take_out" ? "take_out" : "";
    const table_no = order_type === "dine_in" ? clean(b.table_no, 10) || null : null;
    const notes = clean(b.notes, 300) || null;
    const payment = b.payment === "cash" ? "cash" : b.payment === "online" ? "online" : "";
    const errs: Record<string, string> = {};
    if (name.length < 2) errs.name = "Please enter your name.";
    if (!/^(09\d{9}|\+639\d{9})$/.test(ph)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
    if (!order_type) errs.order_type = "Choose dine-in or take-out.";
    else if (order_type === "dine_in" && !st.dine_in) errs.order_type = "Dine-in orders are paused right now.";
    else if (order_type === "take_out" && !st.take_out) errs.order_type = "Take-out orders are paused right now.";
    if (!payment) errs.payment = "Choose how you’ll pay.";
    if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);

    const ps = await paySettings(db);
    const testMode = ps.env === "sandbox";
    if (payment === "cash" && !st.accept_cash) return json(req, { error: "Pay-at-counter is not available right now." }, 409);
    if (payment === "online" && !st.accept_online && !(testMode && b.test === true))
      return json(req, { error: "Online payment isn’t switched on yet. Please choose pay at the counter." }, 409);
    if (payment === "online" && (!ps.public_key || !ps.secret_key)) return json(req, { error: "Online payment isn’t set up yet." }, 409);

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
    const total = subtotal;
    const ref = "TBB-" + manilaYmd() + "-" + rand(4);
    const { data: order, error: oe } = await db.from("orders").insert({
      ref, customer_name: name, phone: ph, order_type, table_no, notes, items: lines, subtotal, total,
      payment_method: payment, payment_status: payment === "cash" ? "pay_at_counter" : "pending", is_test: testMode && payment === "online",
    }).select("ref, access_token").single();
    if (oe || !order) throw new Error("Could not save order: " + (oe?.message || ""));

    const site = siteFor(req);
    const back = (r: string) => `${site}/order.html?ref=${encodeURIComponent(ref)}&t=${order.access_token}&r=${r}`;
    if (payment === "cash") return json(req, { ref, token: order.access_token, next: back("placed") });

    const first = name.split(" ")[0], last = name.split(" ").slice(1).join(" ") || "-";
    const body = {
      totalAmount: { value: total, currency: "PHP", details: { subtotal } },
      buyer: { firstName: first, lastName: last, contact: { phone: ph } },
      items: lines.map((l) => ({
        name: [l.name, l.size, l.flavor, l.coffee_based ? "Coffee-based" : null].filter(Boolean).join(" · ").slice(0, 90),
        quantity: l.qty, code: l.id, amount: { value: l.unit }, totalAmount: { value: l.total },
      })),
      redirectUrl: { success: back("success"), failure: back("failure"), cancel: back("cancel") },
      requestReferenceNumber: ref,
      metadata: { orderType: order_type, table: table_no || "" },
    };
    const r = await fetch(mayaBase(ps.env) + "/checkout/v1/checkouts", {
      method: "POST",
      headers: { Authorization: basic(ps.public_key!), "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok || !out.redirectUrl) {
      console.error("maya checkout failed", r.status, JSON.stringify(out).slice(0, 500));
      await db.from("orders").update({ payment_status: "failed" }).eq("ref", ref);
      return json(req, { error: "We couldn’t open Maya checkout. Please try again or pay at the counter." }, 502);
    }
    await db.from("orders").update({ maya_checkout_id: out.checkoutId || null }).eq("ref", ref);
    return json(req, { ref, token: order.access_token, redirectUrl: out.redirectUrl, test: testMode });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong placing your order. Please try again." }, 500);
  }
});
