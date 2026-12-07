import { admin, json, cors } from "./shared.ts";
import { handle } from "./api.ts";

// Brew Box Club accounts. The logic lives in api.ts (tested locally with test/member_test.ts) and in public.member_api.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Method not allowed" }, 405);
  try {
    return await handle(req, admin());
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
