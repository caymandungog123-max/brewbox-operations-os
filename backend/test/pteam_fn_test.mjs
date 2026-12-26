// Checks the purchasing team actions of admin-api (pteam_*) against a small in-memory stand-in for supabase-js.
// Run: test/run_pteam_fn.sh (Node 22, no packages, no database)
let fails = 0; const ok = (c, m) => { if (c) console.log('  ok   ' + m); else { fails++; console.log('  FAIL ' + m); } };
const T = { admins: [], purchase_delegates: [] }; const authUsers = {}; let n = 0;
const id = (x) => '00000000-0000-0000-0000-0000000000' + x;
const add = (x, role, perms, extra = {}) => { T.admins.push({ user_id: id(x), email: x + '@t.ph', name: 'P' + x, role, perms, active: true, must_change_password: false, created_at: new Date(Date.UTC(2026, 0, 1, 0, n++)).toISOString(), ...extra }); authUsers[id(x)] = { email: x + '@t.ph' }; };
add('aa', 'owner', []); add('bb', 'manager', ['orders', 'purchase_approve']); add('cc', 'purchaser', ['purchasing']);
add('dd', 'cashier', ['orders']); add('ll', 'purchaser', ['purchase_team']); add('rr', 'rider', ['deliver']); add('l2', 'manager', ['orders', 'purchase_team']);
T.purchase_delegates.push({ user_id: id('bb'), until: '2099-01-01', note: null, set_at: '' });
function from(t) {
  let op = 'select', payload = null, where = [], one = false;
  const run = async () => {
    const rows = T[t]; const m = (r) => where.every(([c, o, v]) => o === '=' ? r[c] === v : r[c] !== v);
    if (op === 'select') { const out = rows.filter(m).map((r) => ({ ...r })); return { data: one ? out[0] || null : out, error: null }; }
    if (op === 'insert') { rows.push({ ...payload, created_at: new Date().toISOString() }); return { data: null, error: null }; }
    if (op === 'update') { rows.filter(m).forEach((r) => Object.assign(r, payload)); return { data: null, error: null }; }
    if (op === 'delete') { T[t] = rows.filter((r) => !m(r)); return { data: null, error: null }; }
  };
  const q = { select() { return q; }, insert(p) { op = 'insert'; payload = p; return q; }, update(p) { op = 'update'; payload = p; return q; }, delete() { op = 'delete'; return q; },
    eq(c, v) { where.push([c, '=', v]); return q; }, neq(c, v) { where.push([c, '<>', v]); return q; }, order() { return q; }, maybeSingle() { one = true; return q; },
    then(a, b) { return run().then(a, b); } };
  return q;
}
globalThis.__fake = { from, rpc: async () => ({ data: null, error: null }), storage: { from: () => ({}) },
  auth: { async getUser(jwt) { return { data: { user: authUsers[jwt] ? { id: jwt } : null } }; },
    admin: { async createUser({ email, password }) { if (Object.values(authUsers).some((u) => u.email === email)) return { data: null, error: { message: 'already registered' } }; const nid = crypto.randomUUID(); authUsers[nid] = { email, password }; return { data: { user: { id: nid } }, error: null }; },
      async deleteUser(i) { delete authUsers[i]; return {}; }, async updateUserById(i, o) { authUsers[i].password = o.password; return { error: null }; }, async getUserById() { return { data: {} }; } } } };
let handler; globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'https://proj.supabase.co' })[k] }, serve: (h) => { handler = h; } };
globalThis.EdgeRuntime = { waitUntil: () => {} };
await import(process.argv[2]);
const call = async (who, body) => { const r = await handler(new Request('http://local/', { method: 'POST', headers: { origin: 'https://thebrewbox.onrender.com', authorization: 'Bearer ' + id(who), 'content-type': 'application/json' }, body: JSON.stringify(body) })); const j = await r.json(); j._s = r.status; return j; };
const A = (x) => T.admins.find((r) => r.user_id === id(x));

console.log('who may open the team');
let j = await call('cc', { action: 'pteam_list' }); ok(j._s === 403, 'a purchaser can’t open the team');
j = await call('bb', { action: 'pteam_list' }); ok(j._s === 403, 'an approver who is not team lead can’t open it');
j = await call('aa', { action: 'pteam_list' }); ok(j._s === 200 && j.me.owner && !j.team.some((m) => m.role === 'rider'), 'the Owner sees the team, riders left out');
ok(j.team.find((m) => m.user_id === id('bb')).approve && j.team.find((m) => m.user_id === id('bb')).delegate, 'the list shows Approve and the handover');
j = await call('ll', { action: 'pteam_list' }); ok(j._s === 200 && j.me.lead && !j.me.owner, 'a team lead opens it');

console.log('adding purchasers');
j = await call('ll', { action: 'pteam_create', name: 'New Buyer', email: 'nb@t.ph', approve: true });
const nb = T.admins.find((r) => r.email === 'nb@t.ph');
ok(j._s === 200 && j.temp_password && nb && nb.role === 'purchaser' && nb.perms.join() === 'purchasing,purchase_approve' && nb.must_change_password, 'the lead adds a purchaser with Buy and Approve; a temporary password comes back once');
j = await call('ll', { action: 'pteam_create', name: 'X', email: 'x@t.ph', lead: true }); ok(j._s === 403 && !T.admins.find((r) => r.email === 'x@t.ph'), 'the lead can’t make a new team lead');
j = await call('aa', { action: 'pteam_create', name: 'Dup', email: 'cc@t.ph' }); ok(j._s === 409, 'an email already on the team is refused');
j = await call('aa', { action: 'pteam_create', name: '', email: 'y@t.ph' }); ok(j._s === 422, 'a name is needed');
j = await call('aa', { action: 'pteam_create', name: 'L3', email: 'l3@t.ph', lead: true }); ok(j._s === 200 && T.admins.find((r) => r.email === 'l3@t.ph').perms.includes('purchase_team'), 'the Owner can add a team lead');

console.log('switching Buy / Approve / lead');
j = await call('ll', { action: 'pteam_set', user_id: id('dd'), buy: true }); ok(j._s === 200 && A('dd').perms.join() === 'orders,purchasing', 'the lead gives Buy to a cashier and keeps their other areas');
j = await call('ll', { action: 'pteam_set', user_id: id('cc'), approve: true }); ok(A('cc').perms.includes('purchase_approve'), 'the lead gives Approve');
j = await call('ll', { action: 'pteam_set', user_id: id('cc'), lead: true }); ok(j._s === 403 && !A('cc').perms.includes('purchase_team'), 'the lead can’t give Team lead');
j = await call('ll', { action: 'pteam_set', user_id: id('l2'), buy: true }); ok(j._s === 403 && !A('l2').perms.includes('purchasing'), 'the lead can’t change another lead');
j = await call('ll', { action: 'pteam_set', user_id: id('ll'), buy: true }); ok(j._s === 403, 'nobody changes their own access here');
j = await call('ll', { action: 'pteam_set', user_id: id('aa'), buy: false }); ok(j._s === 422 && A('aa').role === 'owner', 'the Owner can’t be changed');
j = await call('aa', { action: 'pteam_set', user_id: id('rr'), buy: true }); ok(j._s === 422 && A('rr').perms.join() === 'deliver', 'riders can’t join');
j = await call('aa', { action: 'pteam_set', user_id: id('cc'), buy: false, approve: false }); ok(j._s === 422 && A('cc').perms.length, 'a purchaser can’t be left with nothing (switch off instead)');
j = await call('aa', { action: 'pteam_set', user_id: id('cc'), lead: true }); ok(j._s === 200 && A('cc').perms.includes('purchase_team'), 'the Owner gives Team lead');
j = await call('aa', { action: 'pteam_set', user_id: id('cc'), lead: false }); ok(!A('cc').perms.includes('purchase_team'), 'and takes it back');
j = await call('ll', { action: 'pteam_set', user_id: id('bb'), approve: false }); ok(j._s === 200 && !A('bb').perms.includes('purchase_approve') && !T.purchase_delegates.length, 'taking Approve away also ends their handover of the Owner’s approval');
console.log('logins');
j = await call('ll', { action: 'pteam_set', user_id: id('dd'), active: false }); ok(j._s === 403 && A('dd').active, 'the lead switches only purchaser logins on or off');
j = await call('ll', { action: 'pteam_set', user_id: nb.user_id, active: false }); ok(j._s === 200 && nb.active === false, 'the lead switches a purchaser login off');
j = await call('ll', { action: 'pteam_reset', user_id: id('cc') }); ok(j._s === 200 && j.temp_password && A('cc').must_change_password, 'the lead gives a purchaser a new temporary password');
j = await call('ll', { action: 'pteam_reset', user_id: id('dd') }); ok(j._s === 422, 'other staff are reset in the back office only');
j = await call('ll', { action: 'pteam_reset', user_id: id('l2') }); ok(j._s === 422, 'a manager-role lead is not reset here');
const l3 = T.admins.find((r) => r.email === 'l3@t.ph');
j = await call('ll', { action: 'pteam_reset', user_id: l3.user_id }); ok(j._s === 403, 'a lead can’t reset another lead');
console.log('logins the ERP made (Dec 26, 2026)');
add('ee', 'purchaser', ['purchasing'], { erp_user: 'p_ee', email: 'erp-0123@erp.thebrewbox.onrender.com' });
j = await call('aa', { action: 'pteam_list' }); const ee = j.team.find((m) => m.user_id === id('ee'));
ok(ee && ee.from_erp && ee.email === '' && !j.team.find((m) => m.user_id === id('cc')).from_erp, 'the list marks a login the ERP made and hides its made-up email');
j = await call('aa', { action: 'pteam_set', user_id: id('ee'), approve: true }); ok(j._s === 422 && !A('ee').perms.includes('purchase_approve'), 'its Buy and Approve are changed in the ERP, not here');
j = await call('aa', { action: 'pteam_set', user_id: id('ee'), active: false }); ok(j._s === 422 && A('ee').active, 'and so is switching it off');
j = await call('aa', { action: 'pteam_set', user_id: id('ee'), lead: true }); ok(j._s === 200 && A('ee').perms.includes('purchase_team'), 'the Owner can still make them team lead');
j = await call('aa', { action: 'pteam_reset', user_id: id('ee') }); ok(j._s === 422 && !A('ee').must_change_password, 'it has no password to reset here');
console.log('back office team still guarded');
j = await call('ll', { action: 'team_list' }); ok(j._s === 403, 'the lead still can’t open the back office team');
j = await call('aa', { action: 'team_update', user_id: id('cc'), role: 'purchaser', perms: ['purchasing', 'purchase_approve', 'orders'] }); ok(A('cc').perms.join() === 'purchasing,purchase_approve', 'back office: a purchaser keeps Approve, never other areas');
j = await call('aa', { action: 'team_update', user_id: id('cc'), role: 'purchaser', perms: ['orders'] }); ok(A('cc').perms.join() === 'purchasing', 'back office: a purchaser with nothing valid falls back to Buy');
console.log(fails ? fails + ' FAILED' : 'PASSED'); process.exit(fails ? 1 : 0);
