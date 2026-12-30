import { json, siteFor } from "./shared.ts";
import { emailTeam } from "./notify.ts";
import { openCateringPay, settleCateringPay, isCateringRef, catGateway, catSandbox, type HitpaySettings } from "./catpay.ts";

// Catering for customers: the inquiry form and the event page (bill, chat, receipt, payment). Moved out of "member" on
// Dec 28, 2026 so catering changes never touch customer login. member/ still answers pages that were opened before that.
const clean = (s: unknown, max: number) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const normPhone = (p: string) => { const d = p.replace(/[\s-]/g, ""); return d.startsWith("+63") ? "0" + d.slice(3) : d; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ----- "Moments with TBB" catering inquiries -----
const CATERING_TERMS = "2026-12-09";
const list = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v : []).map((x) => clean(x, len)).filter(Boolean).slice(0, max);
// Two sizes that each have a cup price, but never in the same price box, can't be picked together (Iced 12 oz and Iced 16 oz),
// so one order has one cup price. A size with no price box is never blocked. The database checks this again on save.
export function sizeClash(sets: unknown, sizes: string[]): [string, string] | null {
  const boxes = (Array.isArray(sets) ? sets : []).map((x: any) => (Array.isArray(x?.sizes) ? x.sizes : []).map((z: unknown) => String(z).trim().toLowerCase()));
  const has = (l: string) => boxes.some((bx) => bx.includes(l));
  for (let i = 0; i < sizes.length; i++) for (let j = i + 1; j < sizes.length; j++) {
    const a = sizes[i].trim().toLowerCase(), c = sizes[j].trim().toLowerCase();
    if (a !== c && has(a) && has(c) && !boxes.some((bx) => bx.includes(a) && bx.includes(c))) return [sizes[i], sizes[j]];
  }
  return null;
}
function phDate(offsetDays = 0) { return new Date(Date.now() + 8 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10); }
export async function catering(req: Request, db: any, b: Record<string, any>) {
  const { data: st } = await db.from("catering_settings").select("*").eq("id", 1).single();
  if (!st?.accepting) return json(req, { error: "We’re not taking new catering bookings online right now. Please call 0926 288 6064." }, 409);
  const name = clean(b.name, 80), phone = normPhone(clean(b.phone, 20)), email = clean(b.email, 120).toLowerCase() || null;
  const event_type = clean(b.event_type, 60), concept = clean(b.concept, 300) || null, celebrants = clean(b.celebrants, 120) || null;
  const event_date = String(b.event_date || ""), start_time = /^\d{2}:\d{2}$/.test(String(b.start_time || "")) ? String(b.start_time) : null;
  const hours = b.hours === "" || b.hours == null ? null : Number(b.hours), pax = Math.round(Number(b.pax));
  const venue = clean(b.venue, 200), city = clean(b.city, 80) || null;
  const drinks = list(b.drinks, 40, 60), sizes = list(b.sizes, 12, 30), pkg = clean(b.package, 80) || null;
  // the pin only counts inside the Philippines; without one, the town typed is used
  const plat = Number(b.lat), plng = Number(b.lng), pin = b.lat != null && b.lng != null && plat > 4 && plat < 22 && plng > 115 && plng < 128;
  const customizations = clean(String(b.customizations || "").replace(/\r?\n/g, " "), 1000) || null, notes = clean(String(b.notes || "").replace(/\r?\n/g, " "), 1000) || null;
  const package_id = UUID.test(String(b.package_id || "")) ? String(b.package_id) : null;
  const addons = (Array.isArray(b.addons) ? b.addons : []).slice(0, 30).map((x: any) => ({ id: String(x?.id || ""), qty: Math.min(Math.max(Math.round(Number(x?.qty) || 1), 1), 50) })).filter((x: any) => UUID.test(x.id));
  const budget = b.budget === "" || b.budget == null ? null : Math.round(Number(b.budget));
  const errs: Record<string, string> = {};
  if (budget != null && !(budget >= 1 && budget <= 100000000)) errs.budget = "Enter your budget in pesos, or leave it blank.";
  if (name.length < 2) errs.name = "Please enter your name.";
  if (!/^09\d{9}$/.test(phone)) errs.phone = "Enter a valid PH mobile number, e.g. 0917 123 4567.";
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errs.email = "That email doesn’t look right.";
  if (event_type.length < 2) errs.event_type = "Choose the type of event.";
  const minDate = phDate(Number(st.lead_days) || 0), maxDate = phDate(730);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(event_date) || isNaN(Date.parse(event_date))) errs.event_date = "Pick the event date.";
  else if (event_date < minDate) errs.event_date = st.lead_days ? `Please book at least ${st.lead_days} days ahead, or call us for rush events.` : "Pick a date from today onward.";
  else if (event_date > maxDate) errs.event_date = "We can book up to two years ahead.";
  if (hours != null && !(hours >= 0.5 && hours <= 24)) errs.hours = "Service hours should be between 0.5 and 24.";
  if (!(pax >= 1 && pax <= 10000)) errs.pax = "How many guests are you expecting?";
  else if (st.min_pax && pax < st.min_pax) errs.pax = `Our catering starts at ${st.min_pax} guests.`;
  if (venue.length < 3) errs.venue = "Tell us where the event is.";
  if (b.agree !== true) errs.agree = "Please agree to the privacy notice so we can contact you.";
  const clash = sizeClash(st.cup_sets, sizes);
  if (clash) errs.sizes = `${clash[0]} and ${clash[1]} can’t be in the same order. Pick one of them.`;
  if (Object.keys(errs).length) return json(req, { error: "Please check your details.", fields: errs }, 422);
  // a time that is already booked: the customer may still ask, but has to say so
  if (b.wait !== true) {
    const { data: busy } = await db.rpc("catering_slot_busy", { p_date: event_date, p_start: start_time, p_hours: hours });
    if (busy) return json(req, { error: "That time is already booked. Pick another time, or send it as a request and wait for our confirmation.", code: "slot_taken", fields: { start_time: "This time is already booked." } }, 409);
  }
  const { count } = await db.from("catering_inquiries").select("id", { count: "exact", head: true }).eq("phone", phone).gte("created_at", new Date(Date.now() - 3600e3).toISOString());
  if ((count || 0) >= 3) return json(req, { error: "We already have your requests — our team will call you soon. For anything urgent, call 0926 288 6064." }, 429);
  const { data: cust } = await db.from("customers").select("id").eq("phone", phone).maybeSingle();
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", rnd = crypto.getRandomValues(new Uint8Array(4));
  const ref = "CAT-" + phDate().slice(2).replace(/-/g, "") + "-" + Array.from(rnd, (x) => abc[x % abc.length]).join("");
  // the estimate is worked out here from the price book, never taken from the page
  let estimate: any = null;
  if (package_id) {
    const { data: q, error: qe } = await db.rpc("catering_quote", { p_package: package_id, p_pax: pax, p_hours: hours, p_addons: addons, p_budget: budget });
    if (qe) console.error("catering quote", qe);
    if (q?.ok) estimate = q;
  }
  const row = { ref, customer_id: cust?.id || null, name, phone, email, event_type, concept, celebrants, event_date, start_time, hours, venue, city, pax, drinks, sizes, lat: pin ? plat : null, lng: pin ? plng : null,
    package: estimate ? clean(estimate.package, 80) : pkg, customizations, notes, consent_at: new Date().toISOString(), consent_version: CATERING_TERMS,
    package_id: estimate ? package_id : null, addons: estimate ? addons : [], budget, estimate, estimate_total: estimate ? Number(estimate.total) : null };
  const { data: saved, error } = await db.from("catering_inquiries").insert(row).select("ref, access_token, slot_state, bill_sent_at").single();
  if (error) { console.error("catering insert", error); return json(req, { error: "We couldn’t send your request. Please try again or call 0926 288 6064." }, 500); }
  const e = emailTeam(db, `Catering inquiry ${ref}: ${event_type}, ${pax} pax, ${event_date}`, [
    ["Reference", ref], ["From", `${name} · ${phone}${email ? " · " + email : ""}`], ["Event", `${event_type}${celebrants ? " — " + celebrants : ""}`], ["Concept", concept || "—"],
    ["Date & time", `${event_date}${start_time ? " " + start_time : ""}${hours ? " · " + hours + " hrs" : ""}`], ["Venue", `${venue}${city ? ", " + city : ""}`], ["Guests", String(pax)], ["Estimate", estimate ? `₱${Number(estimate.total).toLocaleString("en-PH")} (${estimate.package})` : "—"], ["Budget", budget ? `₱${budget.toLocaleString("en-PH")}` : "—"],
    ["Drinks", drinks.join(", ") || "—"], ["Sizes", sizes.join(", ") || "—"], ["Package", pkg || "—"], ["Customizations", customizations || "—"], ["Notes", notes || "—"],
  ], email).catch((x) => console.error(x));
  // @ts-ignore EdgeRuntime is provided by Supabase (absent in local tests)
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(e);
  return json(req, { ok: true, ref, token: saved?.access_token, waiting: saved?.slot_state === "waiting", billed: !!saved?.bill_sent_at, estimate_total: estimate ? Number(estimate.total) : null });
}

// ----- the customer's event page: details, chat, bill, payments (ref + private event link token) -----
const CAT_MSG: Record<string, [string, number]> = {
  not_found: ["We couldn’t find this event. Open the link from your inquiry again, or call 0926 288 6064.", 404],
  empty: ["Write a message first.", 422],
  too_many: ["Too many tries. Please wait a few minutes, or call 0926 288 6064.", 429],
  closed: ["This event is closed, so it can’t take payments. Message us if something’s wrong.", 409],
  pay_off: ["Online payment isn’t open for catering yet. Please pay by bank transfer, or message us here.", 409],
  no_bill: ["Your bill isn’t ready yet. We’ll post it here.", 409],
  no_bank: ["Bank details aren’t on your bill yet. Message us here and we’ll add them.", 409],
  fully_paid: ["This event is fully paid. Thank you!", 409],
  down_done: ["Your down payment is already in. You can pay the balance or part of it.", 409],
  bad_amount: ["Enter an amount in pesos.", 422],
  over_balance: ["That’s more than your balance.", 422],
  bad_kind: ["Please try again.", 400],
  slot_wait: ["Please don’t pay yet. Our team is confirming your time first and will answer you here.", 409],
  bad_receipt: ["We couldn’t read that receipt. Use a photo or screenshot (JPG or PNG).", 422],
};
function catReply(req: Request, r: Record<string, any>) {
  if (r && r.error) {
    const [m, s] = CAT_MSG[r.error] || ["Something went wrong. Please try again.", 400];
    const extra = r.error === "over_balance" ? ` Your balance is ₱${Number(r.balance).toLocaleString("en-PH")}.` : r.error === "bad_amount" && r.min > 1 ? ` The smallest online payment is ₱${Number(r.min).toLocaleString("en-PH")}.` : "";
    return json(req, { error: m + extra, code: r.error }, s);
  }
  return json(req, r);
}
export async function cateringEvent(req: Request, db: any, a: string, b: Record<string, any>) {
  const ref = clean(b.ref, 30).toUpperCase(), t = String(b.t || "");
  if (!/^CAT-\d{6}-[A-Z0-9]{4}$/.test(ref) || !UUID.test(t)) return catReply(req, { error: "not_found" });
  const cat = async (p: Record<string, unknown>) => {
    const { data, error } = await db.rpc("catering_api", { p: { ...p, ref, token: t } });
    if (error) throw new Error(error.message);
    return data as Record<string, any>;
  };
  const hp = async () => (await db.from("payment_settings").select("hitpay_env, hitpay_api_key, paymongo_secret_key, paymongo_methods").eq("id", 1).single()).data as HitpaySettings | null;

  if (a === "cat_view") return catReply(req, await cat({ action: "view", read: b.read === true }));
  if (a === "cat_send") {
    const body = clean(String(b.body || "").replace(/\r?\n/g, " "), 1000);
    if (!body) return catReply(req, { error: "empty" });
    return catReply(req, await cat({ action: "send", body }));
  }
  if (a === "cat_bank") {
    // the receipt goes to the private "receipts" folder; only the team can open it
    let receipt_path: string | null = null;
    if (b.receipt) {
      const v = await cat({ action: "view" }); // the event link is checked before anything is stored
      if (v.error) return catReply(req, v);
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.receipt).slice(0, 6_000_000));
      let img: Uint8Array | null = null;
      try { if (m) img = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)); } catch (_e) { img = null; }
      const real = !!img && img.length > 500 && ((img[0] === 0xff && img[1] === 0xd8) || (img[0] === 0x89 && img[1] === 0x50) || (img[0] === 0x52 && img[8] === 0x57));
      if (!m || !img || !real) return catReply(req, { error: "bad_receipt" });
      const path = `catering/${ref}/${crypto.randomUUID()}.${m[1] === "jpeg" ? "jpg" : m[1]}`;
      const up = await db.storage.from("receipts").upload(path, img, { contentType: "image/" + m[1], upsert: false });
      if (up.error) { console.error("catering receipt", up.error.message); return json(req, { error: "Your receipt didn’t upload. Please try again." }, 502); }
      receipt_path = path;
    }
    const r = await cat({ action: "bank_sent", amount: Math.round(Number(b.amount)), bank_ref: clean(b.bank_ref, 60), receipt_path });
    if (!r.ok && receipt_path) await db.storage.from("receipts").remove([receipt_path]);
    if (r.ok) {
      const e = emailTeam(db, `Catering ${ref}: bank transfer to confirm`, [["Event", ref], ["Amount", `₱${Math.round(Number(b.amount)).toLocaleString("en-PH")}`], ["Bank reference", clean(b.bank_ref, 60) || "—"], ["Receipt", receipt_path ? "Attached. Open it in the back office." : "—"], ["Next", "Check the bank account, then confirm it in the back office → Catering."]]).catch((x) => console.error(x));
      // @ts-ignore EdgeRuntime is provided by Supabase (absent in local tests)
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(e);
    }
    return catReply(req, r);
  }
  if (a === "cat_pay") {
    const kind = ["down", "partial", "balance"].includes(String(b.kind)) ? String(b.kind) : "";
    const ps = await hp();
    if (!ps || !catGateway(ps)) return catReply(req, { error: "pay_off" });
    const sandbox = catSandbox(ps); // sandbox / test-key payments are TEST payments and never count as money
    const test = b.test === true && sandbox;          // a test from the back office may run while online pay is still off
    const start = await cat({ action: "pay_start", kind, amount: kind === "partial" ? Math.round(Number(b.amount)) : null, test, sandbox });
    if (!start.ok) return catReply(req, start);
    try {
      const o = await openCateringPay(db, ps, siteFor(req), { ref: start.ref, amount: start.amount, name: start.name, event_ref: ref, token: t });
      return json(req, { ok: true, redirectUrl: o.url, pay_ref: start.ref, amount: start.amount, test: sandbox });
    } catch (e) {
      return json(req, { error: (e as Error).message }, 502);
    }
  }
  if (a === "cat_check") { // back from HitPay: ask HitPay itself before showing anything as paid
    const pay_ref = clean(b.pay_ref, 20).toUpperCase();
    if (!isCateringRef(pay_ref)) return catReply(req, { error: "not_found" });
    const g = await cat({ action: "pay_get", pay_ref });
    if (!g.ok) return catReply(req, g);
    let status = g.status;
    if (["pending", "cancelled", "expired"].includes(status) && g.hitpay_request_id) { const ps = await hp(); if (ps && (ps.hitpay_api_key || ps.paymongo_secret_key)) status = (await settleCateringPay(db, ps, pay_ref, g.hitpay_request_id)).status; }
    return json(req, { ok: true, status, amount: g.amount });
  }
  return json(req, { error: "Unknown action" }, 400);
}
