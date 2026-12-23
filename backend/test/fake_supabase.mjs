// A small stand-in for supabase-js (service role) on top of a local Postgres, for running edge functions under Node.
// Covers only what the rider functions use: table select/insert/update/upsert with eq/neq/in/is/gt/gte/lt/or, order, limit,
// single/maybeSingle, rpc, auth.getUser (the bearer token IS the user id), and storage (kept in memory, signed URLs faked).
import postgres from "postgres";

export const storage = {}; // bucket -> { path: bytes }
export const auth = { passwords: {} };
export function makeSql(url) {
  return postgres(url, { host: process.env.PGSOCKET || "/tmp",
    max: 2, onnotice: () => {},
    types: {
      int8: { to: 20, from: [20], parse: (v) => Number(v), serialize: (v) => String(v) },
      numeric: { to: 1700, from: [1700], parse: (v) => Number(v), serialize: (v) => String(v) },
      tstz: { to: 1184, from: [1184], parse: (v) => new Date(v).toISOString(), serialize: (v) => (v instanceof Date ? v.toISOString() : String(v)) },
    },
  });
}
const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new Error("bad identifier " + s); return '"' + s + '"'; };

export function fakeClient(sql) {
  function from(table) {
    let op = "select", cols = "*", payload = null, returning = null, one = false, maybe = false, upsertOpt = null, head = false;
    const where = [], orders = []; let lim = null;
    const q = {
      select(c = "*", o) { if (op === "select") { cols = c; head = !!(o && o.head); } else returning = c; return q; },
      insert(p) { op = "insert"; payload = p; return q; },
      update(p) { op = "update"; payload = p; return q; },
      upsert(p, o) { op = "upsert"; payload = p; upsertOpt = o || {}; return q; },
      delete() { op = "delete"; return q; },
      eq(c, v) { where.push([c, "=", v]); return q; }, neq(c, v) { where.push([c, "<>", v]); return q; },
      gt(c, v) { where.push([c, ">", v]); return q; }, gte(c, v) { where.push([c, ">=", v]); return q; }, lt(c, v) { where.push([c, "<", v]); return q; },
      in(c, v) { where.push([c, "in", v]); return q; },
      is(c, v) { where.push([c, "is", v]); return q; },
      ilike(c, v) { where.push([c, "ilike", v]); return q; },
      or(s) { where.push(["", "or", s]); return q; },
      order(c, o) { orders.push(ident(c) + (o && o.ascending === false ? " desc" : "")); return q; },
      limit(n) { lim = n; return q; },
      single() { one = true; return q; }, maybeSingle() { one = true; maybe = true; return q; },
      then(res, rej) { return run().then(res, rej); },
    };
    function whereSql(params) {
      const parts = where.map(([c, o, v]) => {
        if (o === "is") return ident(c) + (v === null ? " is null" : v === true ? " is true" : " is false");
        if (o === "in") { params.push(v); return ident(c) + " = any($" + params.length + ")"; }
        if (o === "or") return "(" + v.split(",").map((t) => { const [c2, o2, ...rest] = t.split("."); const val = rest.join("."); if (o2 === "is" && val === "null") return ident(c2) + " is null"; if (o2 === "eq") { params.push(val); return ident(c2) + "::text = $" + params.length; } throw new Error("or " + t); }).join(" or ") + ")";
        params.push(v); return ident(c) + " " + o + " $" + params.length;
      });
      return parts.length ? " where " + parts.join(" and ") : "";
    }
    const colList = (c) => (c === "*" ? "*" : c.split(",").map((x) => ident(x.trim())).join(", "));
    async function run() {
      try {
        const params = []; let text;
        const t = "public." + ident(table);
        if (op === "select" && head) {
          const rows = Array.from(await sql.unsafe("select count(*)::int as n from " + t + whereSql(params), params));
          return { data: null, count: rows[0].n, error: null };
        }
        if (op === "select") {
          text = "select " + colList(cols) + " from " + t + whereSql(params) + (orders.length ? " order by " + orders.join(", ") : "") + (lim ? " limit " + Number(lim) : "");
        } else if (op === "insert" || op === "upsert") {
          const rows = Array.isArray(payload) ? payload : [payload]; const keys = Object.keys(rows[0]);
          const vals = rows.map((r) => "(" + keys.map((k) => { params.push(r[k] === undefined ? null : r[k]); return "$" + params.length; }).join(", ") + ")").join(", ");
          text = "insert into " + t + " (" + keys.map(ident).join(", ") + ") values " + vals;
          if (op === "upsert") {
            const conf = String(upsertOpt.onConflict || "id").split(",").map((x) => ident(x.trim())).join(", ");
            text += " on conflict (" + conf + ") do " + (upsertOpt.ignoreDuplicates ? "nothing" : "update set " + keys.map((k) => ident(k) + " = excluded." + ident(k)).join(", "));
          }
          text += " returning " + (returning ? colList(returning) : "*");
        } else if (op === "update") {
          const keys = Object.keys(payload);
          const set = keys.map((k) => { params.push(payload[k]); return ident(k) + " = $" + params.length; }).join(", ");
          text = "update " + t + " set " + set + whereSql(params) + " returning " + (returning ? colList(returning) : "*");
        } else { text = "delete from " + t + whereSql(params) + " returning *"; }
        const rows = Array.from(await sql.unsafe(text, params));
        const data = op !== "select" && !returning && !one ? null : one ? rows[0] || null : rows;
        if (one && !maybe && !rows.length) return { data: null, error: { message: "no rows" } };
        return { data, error: null };
      } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
    }
    return q;
  }
  return {
    from,
    async rpc(name, args) {
      try {
        const keys = Object.keys(args), params = keys.map((k) => args[k]);
        const rows = await sql.unsafe("select * from public." + ident(name) + "(" + keys.map((k, i) => ident(k) + " => $" + (i + 1)).join(", ") + ")", params);
        return { data: Array.from(rows), error: null };
      } catch (e) { return { data: null, error: { message: e.message } }; }
    },
    auth: {
      async getUser(jwt) { return jwt && /^[0-9a-f-]{36}$/.test(jwt) ? { data: { user: { id: jwt } } } : { data: { user: null } }; },
      // passwords: a test-only map of email -> password; magic links: hashed_token is "magic:" + email
      async signInWithPassword({ email, password }) { return auth.passwords[email] && auth.passwords[email] === password ? { data: { session: { access_token: "at:" + email, refresh_token: "rt:" + email } }, error: null } : { data: { session: null }, error: { message: "Invalid login credentials" } }; },
      admin: {
        async updateUserById(id, o) { const [r] = await sql`select email from public.admins where user_id = ${id}`; if (r && o.password) auth.passwords[r.email] = o.password; return { data: {}, error: null }; },
        async generateLink({ email }) { return { data: { properties: { hashed_token: "magic:" + email } }, error: null }; },
      },
    },
    storage: {
      from(b) {
        const box = (storage[b] ||= {});
        return {
          async upload(p, bytes, o) { if (box[p] && !(o && o.upsert)) return { error: { message: "exists" } }; box[p] = bytes; return { data: { path: p }, error: null }; },
          async remove(list) { list.forEach((p) => delete box[p]); return { data: list, error: null }; },
          async createSignedUrls(list) { return { data: list.map((p) => ({ path: p, signedUrl: box[p] ? "https://signed.test/" + b + "/" + p : null })), error: null }; },
        };
      },
    },
  };
}
