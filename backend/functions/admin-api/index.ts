import { admin, json, cors, mayaBase, basic, paySettings } from "./shared.ts";
const WEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/maya-webhook";
const XWEBHOOK = Deno.env.get("SUPABASE_URL") + "/functions/v1/xendit-webhook";
const EVENTS = ["PAYMENT_SUCCESS", "PAYMENT_FAILED", "PAYMENT_EXPIRED", "PAYMENT_CANCELLED"];
const SHARED_SANDBOX_PK = "pk-Z0OSzLvIcOI2UIvDhdTGVVfRSSeiGStnceqwUE7n0Ah";
const SHARED_SANDBOX_SK = "sk-X8qolYjy62kIzEbr0QRK1h4b4KDVHaNcwMYk39jInSl";
const mask = (k: string | null) => (k ? k.slice(0, 3) + "••••••••" + k.slice(-4) : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  try {
    const db = admin();
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(jwt);
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const { data: isAdmin } = await db.from("admins").select("user_id").eq("user_id", u.user.id).maybeSingle();
    if (!isAdmin) return json(req, { error: "This account has no back-office access." }, 403);

    const b = await req.json().catch(() => ({}));
    const ps = await paySettings(db);
    const view = (p: typeof ps) => ({ env: p.env, public_key: p.public_key, secret_key_masked: mask(p.secret_key), has_secret: !!p.secret_key, shared_test_keys: p.public_key === SHARED_SANDBOX_PK, webhook_url: WEBHOOK, webhook_registered_at: p.webhook_registered_at,
      gcash: { secret_masked: mask(p.xendit_secret_key), has_secret: !!p.xendit_secret_key, has_token: !!p.xendit_callback_token, mode: !p.xendit_secret_key ? null : p.xendit_secret_key.startsWith("xnd_production_") ? "live" : "test", webhook_url: XWEBHOOK } });

    if (b.action === "get_payment") return json(req, view(ps));

    if (b.action === "save_payment") {
      const env = b.env === "production" ? "production" : "sandbox";
      const pk = String(b.public_key || "").trim();
      const sk = String(b.secret_key || "").trim();
      if (!/^pk-[A-Za-z0-9]{20,}$/.test(pk)) return json(req, { error: "The public key should start with pk-" }, 422);
      if (sk && !/^sk-[A-Za-z0-9]{20,}$/.test(sk)) return json(req, { error: "The secret key should start with sk-" }, 422);
      if (!sk && !ps.secret_key) return json(req, { error: "Enter your secret key too." }, 422);
      if (env === "production" && (pk === SHARED_SANDBOX_PK || (!sk && ps.secret_key === SHARED_SANDBOX_SK) || sk === SHARED_SANDBOX_SK))
        return json(req, { error: "Those are Maya’s shared TEST keys — they can never take real payments. For LIVE, paste your own live public key AND live secret key from Maya Business Manager." }, 422);
      if (pk.slice(3) === sk.slice(3) && sk) return json(req, { error: "The public and secret keys are the same — copy each one separately." }, 422);
      const upd: Record<string, unknown> = { env, public_key: pk };
      if (sk) upd.secret_key = sk;
      if (env !== ps.env || sk) upd.webhook_registered_at = null;
      const { data, error } = await db.from("payment_settings").update(upd).eq("id", 1).select().single();
      if (error) throw error;
      if (env === "sandbox") await db.from("store_settings").update({ accept_online: false }).eq("id", 1);
      return json(req, view(data));
    }

    if (b.action === "test_payment") {
      const base = mayaBase(ps.env);
      const out: Record<string, string> = {};
      if (!ps.secret_key || !ps.public_key) return json(req, { error: "Save both keys first." }, 422);
      const w = await fetch(base + "/payments/v1/webhooks", { headers: { Authorization: basic(ps.secret_key) } });
      out.secret_key = w.ok ? "OK" : `Rejected by Maya (${w.status})`;
      const c = await fetch(base + "/checkout/v1/checkouts", {
        method: "POST", headers: { Authorization: basic(ps.public_key), "Content-Type": "application/json" },
        body: JSON.stringify({ totalAmount: { value: 1, currency: "PHP" }, requestReferenceNumber: "KEYTEST-" + Date.now(), redirectUrl: { success: "https://thebrewbox.onrender.com", failure: "https://thebrewbox.onrender.com", cancel: "https://thebrewbox.onrender.com" } }),
      });
      out.public_key = c.ok ? "OK" : `Rejected by Maya (${c.status})`;
      if (!w.ok || !c.ok) {
        // Check whether the keys belong to the other Maya environment, to give a clear fix.
        const other = ps.env === "production" ? "sandbox" : "production";
        const w2 = !w.ok ? await fetch(mayaBase(other) + "/payments/v1/webhooks", { headers: { Authorization: basic(ps.secret_key) } }) : null;
        if (ps.public_key === SHARED_SANDBOX_PK && ps.env === "production") out.hint = "You are on LIVE but still using Maya’s shared TEST keys. Paste your own live keys.";
        else if (w2 && w2.ok) out.hint = `These are ${other === "sandbox" ? "SANDBOX (test)" : "LIVE"} keys. Switch the mode to ${other === "sandbox" ? "Sandbox" : "Production"}, or paste your ${ps.env === "production" ? "live" : "sandbox"} keys.`;
        else if (w.status === 401 || c.status === 401) out.hint = "Maya doesn’t recognise these keys. Copy them again from Maya Business Manager (no spaces), and make sure your account is approved for live payments.";
      }
      return json(req, { env: ps.env, ...out });
    }

    if (b.action === "save_gcash") {
      const sk = String(b.secret_key || "").trim(), tk = String(b.callback_token || "").trim();
      if (sk && !/^xnd_(development|production)_[A-Za-z0-9]{20,}$/.test(sk)) return json(req, { error: "The Xendit secret key starts with xnd_development_ (test) or xnd_production_ (live)." }, 422);
      if (tk && tk.length < 20) return json(req, { error: "That callback verification token looks too short — copy the whole token." }, 422);
      if (!sk && !ps.xendit_secret_key) return json(req, { error: "Paste your Xendit secret key." }, 422);
      const upd: Record<string, unknown> = {};
      if (sk) upd.xendit_secret_key = sk;
      if (tk) upd.xendit_callback_token = tk;
      const { data, error } = await db.from("payment_settings").update(upd).eq("id", 1).select().single();
      if (error) throw error;
      if (sk && !sk.startsWith("xnd_production_")) await db.from("store_settings").update({ accept_gcash: false }).eq("id", 1);
      return json(req, view(data));
    }

    if (b.action === "test_gcash") {
      if (!ps.xendit_secret_key) return json(req, { error: "Save your Xendit secret key first." }, 422);
      const r = await fetch("https://api.xendit.co/balance", { headers: { Authorization: basic(ps.xendit_secret_key) } });
      const live = ps.xendit_secret_key.startsWith("xnd_production_");
      return json(req, { mode: live ? "LIVE" : "TEST", secret_key: r.ok ? "OK" : `Rejected by Xendit (${r.status})`, callback_token: ps.xendit_callback_token ? "Saved" : "Missing — paste it so GCash results can reach you",
        hint: r.ok ? "" : r.status === 401 ? "Xendit doesn’t recognise this key. Copy the SECRET key again from Xendit Dashboard → Settings → API keys (no spaces)." : r.status === 403 ? "The key needs permission to read balance and write money-in. Edit the key’s permissions in Xendit." : "" });
    }

    if (b.action === "register_webhooks") {
      if (!ps.secret_key) return json(req, { error: "Save your secret key first." }, 422);
      if (ps.public_key === SHARED_SANDBOX_PK) return json(req, { error: "These are Maya’s shared public test keys — webhooks can’t be registered on them. Payments are still confirmed automatically when the customer returns. Add your own keys to register webhooks." }, 422);
      const base = mayaBase(ps.env), h = { Authorization: basic(ps.secret_key), "Content-Type": "application/json" };
      const lr = await fetch(base + "/payments/v1/webhooks", { headers: h });
      const existing: any[] = lr.ok ? await lr.json().catch(() => []) : [];
      const results: Record<string, string> = {};
      for (const name of EVENTS) {
        const ex = (Array.isArray(existing) ? existing : []).find((x) => x.name === name);
        let r: Response;
        if (ex && ex.callbackUrl === WEBHOOK) { results[name] = "already set"; continue; }
        if (ex) r = await fetch(base + "/payments/v1/webhooks/" + ex.id, { method: "PUT", headers: h, body: JSON.stringify({ name, callbackUrl: WEBHOOK }) });
        else r = await fetch(base + "/payments/v1/webhooks", { method: "POST", headers: h, body: JSON.stringify({ name, callbackUrl: WEBHOOK }) });
        results[name] = r.ok ? "registered" : `failed (${r.status}) ${(await r.text()).slice(0, 120)}`;
      }
      if (Object.values(results).every((v) => v === "registered" || v === "already set"))
        await db.from("payment_settings").update({ webhook_registered_at: new Date().toISOString() }).eq("id", 1);
      return json(req, { results });
    }

    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json(req, { error: "Server error: " + (e as Error).message }, 500);
  }
});
