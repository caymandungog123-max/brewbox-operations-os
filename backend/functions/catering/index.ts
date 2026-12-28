import { admin, json, cors } from "./shared.ts";
import { catering, cateringEvent } from "./api.ts";

// Customer catering calls: "catering" sends the form; "cat_view", "cat_send", "cat_bank", "cat_pay" and "cat_check" serve the event page.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST" || Number(req.headers.get("content-length") || 0) > 7_000_000) return json(req, { error: "Method not allowed" }, 405);
  try {
    const b = await req.json().catch(() => ({})), a = String(b?.action || "");
    if (a === "catering") return await catering(req, admin(), b);
    if (a.startsWith("cat_")) return await cateringEvent(req, admin(), a, b);
    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
