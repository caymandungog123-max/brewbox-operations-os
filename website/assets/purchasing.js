/* The Brew Box — commissary purchasing. Purchasers raise requests, the Operations Manager approves them,
   and the Owner also approves anything above the limit or over the month's budget.
   Every rule is enforced by the database (RLS and the purchase_request_* functions); this page only shows them. */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var sb = window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var me = null, acct = null, cats = [], sups = [], items = [], supItems = [], reqs = [], settings = null, people = {}, photoUrls = {};
  var STATUS = { draft: 'DRAFT', submitted: 'WAITING FOR MANAGER', needs_owner: 'WAITING FOR OWNER', approved: 'APPROVED', rejected: 'REJECTED',
    ordered: 'ORDERED', partly_received: 'PARTLY RECEIVED', received: 'RECEIVED', cancelled: 'CANCELLED' };
  var KIND = { raw: 'Raw material', finished: 'Finished good', packaging: 'Packaging', supply: 'Supply' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  function toast(m, bad) { var t = $('toast'); t.textContent = m; t.style.background = bad ? '#A3341C' : '#182D09'; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(function () { t.hidden = true; }, 4200); }
  function show(v) { ['v-login', 'v-pass', 'v-app'].forEach(function (x) { $(x).hidden = x !== v; }); }
  function day(s) { return s ? new Date(s).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : ''; }
  function when(s) { return s ? new Date(s).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; }
  function monthStart(d) { d = d || new Date(); var m = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Manila' })); return m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0') + '-01'; }
  function isOwner() { return !!acct && acct.role === 'owner'; }
  function todayManila() { var m = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' })); return m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0') + '-' + String(m.getDate()).padStart(2, '0'); }
  function can(p) { return isOwner() || (!!acct && (acct.perms || []).indexOf(p) >= 0); }
  function canBuy() { return can('purchasing'); }
  function canApprove() { return can('purchase_approve'); }
  function canLead() { return can('purchase_team'); }
  var team = null, actsForOwner = false;
  function err(e) { var m = (e && (e.message || e.error_description)) || String(e || 'Something went wrong.'); return m.replace(/^forbidden$/, 'You don’t have access to do that.'); }
  function rpc(name, args) { return sb.rpc(name, args).then(function (r) { if (r.error) throw r.error; return r.data; }); }
  function q(p) { return p.then(function (r) { if (r.error) throw r.error; return r.data; }); }
  function byId(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function catName(id) { var c = byId(cats, id); return c ? c.name : id; }
  function supName(id) { var s = byId(sups, id); return s ? s.name : '—'; }

  /* ---------- sign in ---------- */
  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault(); var b = $('login-btn'); b.disabled = true; $('login-err').hidden = true;
    sb.auth.signInWithPassword({ email: $('login-email').value.trim(), password: $('login-pass').value }).then(function (r) {
      b.disabled = false;
      if (r.error) { $('login-err').textContent = r.error.message === 'Invalid login credentials' ? 'Wrong email or password.' : r.error.message; $('login-err').hidden = false; return; }
      boot();
    });
  });
  $('pass-form').addEventListener('submit', function (e) {
    e.preventDefault(); var a = $('pass-new').value, b2 = $('pass-new2').value, er = $('pass-err');
    if (a.length < 10) { er.textContent = 'Use at least 10 characters.'; er.hidden = false; return; }
    if (a !== b2) { er.textContent = 'The two passwords don’t match.'; er.hidden = false; return; }
    sb.auth.updateUser({ password: a }).then(function (r) {
      if (r.error) { er.textContent = r.error.message; er.hidden = false; return; }
      sb.from('admins').update({ must_change_password: false }).eq('user_id', me.id).then(function () { toast('Password saved.'); boot(); });
    });
  });
  $('signout').addEventListener('click', function () { sb.auth.signOut().then(function () { location.reload(); }); });

  function boot() {
    sb.auth.getSession().then(function (s) {
      if (!s.data.session) return show('v-login');
      me = s.data.session.user;
      sb.from('admins').select('*').eq('user_id', me.id).maybeSingle().then(function (r) {
        var no = function (m) { show('v-login'); $('login-err').textContent = m; $('login-err').hidden = false; sb.auth.signOut(); };
        if (!r.data) return no('This account has no staff access.');
        if (r.data.active === false) return no('This login has been switched off by the owner.');
        acct = r.data;
        if (!(canBuy() || canApprove() || can('exports') || canLead())) return no('This account has no purchasing access. Ask the owner to add it.');
        if (acct.must_change_password) return show('v-pass');
        $('p-name').textContent = acct.name || me.email;
        $('p-sub').textContent = isOwner() ? 'Owner · approves above ' + peso(10000) : [canBuy() ? 'Purchaser' : '', canApprove() ? 'Approver' : '', canLead() ? 'Team lead' : ''].filter(Boolean).join(' · ') || 'View only';
        document.querySelectorAll('[data-need="buy"]').forEach(function (b) { b.hidden = !canBuy(); });
        document.querySelectorAll('[data-need="team"]').forEach(function (b) { b.hidden = !canLead(); });
        show('v-app'); loadAll().then(function () { tab((location.hash || '').replace('#', '') || 'requests'); });
      });
    });
  }

  function loadAll() {
    return Promise.all([
      q(sb.from('purchase_categories').select('*').eq('active', true).order('sort')),
      q(sb.from('suppliers').select('*').order('name')),
      q(sb.from('purchase_items').select('*').order('name')),
      q(sb.from('supplier_items').select('*')),
      q(sb.from('purchase_requests').select('id, ref, status, total, category_id, supplier_id, requested_by, needed_by, over_budget, created_at, submitted_at').order('created_at', { ascending: false }).limit(300)),
      q(sb.from('purchase_settings').select('*').maybeSingle()),
      sb.from('purchase_delegates').select('user_id, until').eq('user_id', me.id).maybeSingle().then(function (r) { return r.error ? null : r.data; })
    ]).then(function (r) {
      cats = r[0]; sups = r[1]; items = r[2]; supItems = r[3]; reqs = r[4]; settings = r[5];
      actsForOwner = !isOwner() && canApprove() && !!r[6] && r[6].until >= todayManila();
      if (actsForOwner) $('p-sub').textContent += ' · gives the Owner’s approval until ' + day(r[6].until + 'T12:00:00');
      if (settings) $('p-sub').textContent = $('p-sub').textContent.replace(peso(10000), peso(settings.owner_approval_over));
    }).catch(function (e) { toast(err(e), true); });
  }

  /* ---------- tabs ---------- */
  document.querySelectorAll('.tabs button').forEach(function (b) { b.addEventListener('click', function () { tab(b.dataset.tab); }); });
  function tab(name, arg) {
    if (!$('t-' + name)) name = 'requests';
    if (name === 'new' && !canBuy()) name = 'requests';
    if (name === 'team' && !canLead()) name = 'requests';
    ['requests', 'new', 'budgets', 'suppliers', 'items', 'team', 'detail'].forEach(function (t) { $('t-' + t).hidden = t !== name; });
    document.querySelectorAll('.tabs button').forEach(function (b) { b.setAttribute('aria-selected', b.dataset.tab === name ? 'true' : 'false'); });
    if (name !== 'detail') history.replaceState(null, '', '#' + name);
    ({ requests: drawRequests, new: function () { drawForm(arg); }, budgets: drawBudgets, suppliers: drawSuppliers, items: drawItems, team: drawTeam, detail: function () { drawDetail(arg); } })[name]();
    window.scrollTo(0, 0);
  }

  /* ---------- requests list ---------- */
  function waitingOnMe(r) {
    if (r.requested_by === me.id && !isOwner()) return false;
    if (r.status === 'needs_owner') return isOwner() || actsForOwner;
    if (r.status === 'submitted') return canApprove();
    return false;
  }
  function reqCard(r) {
    return '<button class="card pad ocard" data-open="' + r.id + '" style="text-align:left;border:0;width:100%;font:inherit;display:flex;flex-direction:column;gap:6px">' +
      '<div class="row"><strong style="font-size:16px">' + esc(r.ref) + '</strong><span class="st s-' + esc(r.status) + '">' + esc(STATUS[r.status] || r.status) + '</span></div>' +
      '<div class="row"><span>' + esc(supName(r.supplier_id)) + ' · ' + esc(catName(r.category_id)) + '</span><strong>' + peso(r.total) + '</strong></div>' +
      '<div class="muted">' + (r.needed_by ? 'Needed by ' + day(r.needed_by) + ' · ' : '') + 'Made ' + day(r.created_at) + (r.over_budget ? ' · <span style="color:#A3341C;font-weight:700">over budget</span>' : '') + '</div></button>';
  }
  function drawRequests() {
    var mine = reqs.filter(waitingOnMe);
    var open = reqs.filter(function (r) { return ['draft', 'submitted', 'needs_owner', 'approved', 'ordered', 'partly_received'].indexOf(r.status) >= 0 && mine.indexOf(r) < 0; });
    var done = reqs.filter(function (r) { return ['received', 'rejected', 'cancelled'].indexOf(r.status) >= 0; }).slice(0, 30);
    var h = '';
    if (mine.length) h += '<h2 style="font-size:20px">Waiting for your approval (' + mine.length + ')</h2>' + mine.map(reqCard).join('');
    h += '<h2 style="font-size:20px">Open requests</h2>' + (open.length ? open.map(reqCard).join('') : '<p class="muted">No open requests.' + (canBuy() ? ' Tap + NEW REQUEST to start one.' : '') + '</p>');
    if (done.length) h += '<h2 style="font-size:20px">Recently closed</h2>' + done.map(reqCard).join('');
    $('t-requests').innerHTML = '<div style="display:flex;flex-direction:column;gap:12px">' + h + '</div>';
    $('t-requests').querySelectorAll('[data-open]').forEach(function (b) { b.addEventListener('click', function () { tab('detail', b.dataset.open); }); });
  }

  /* ---------- new / edit draft ---------- */
  function drawForm(draft) {
    var d = draft || { category_id: (cats[0] || {}).id, lines: [{}] };
    var el = $('t-new');
    el.innerHTML = '<form id="rq-form" class="card pad" style="display:flex;flex-direction:column;gap:14px">' +
      '<h2 style="font-size:22px">' + (d.id ? 'Edit ' + esc(d.ref) : 'New purchase request') + '</h2>' +
      '<div class="grid2"><div class="field"><label for="rq-cat">Category</label><select id="rq-cat">' + cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === d.category_id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="rq-sup">Supplier</label><select id="rq-sup"><option value="">Pick a supplier</option>' + sups.filter(function (s) { return s.active; }).map(function (s) { return '<option value="' + s.id + '"' + (s.id === d.supplier_id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') + '</select></div></div>' +
      '<div id="rq-budget" class="banner b-info" hidden></div>' +
      '<div class="field"><label for="rq-need">Needed by</label><input id="rq-need" type="date" value="' + esc(d.needed_by || '') + '"></div>' +
      '<div id="rq-lines" style="display:flex;flex-direction:column;gap:10px"></div>' +
      '<button class="btn b-line" id="rq-add" type="button">+ ADD ITEM</button>' +
      '<div class="field"><label for="rq-note">Note for the approver</label><textarea id="rq-note" maxlength="500">' + esc(d.note || '') + '</textarea></div>' +
      '<div class="row"><strong style="font-size:18px">Total <span id="rq-total">₱0</span></strong></div>' +
      '<p id="rq-err" class="err" hidden role="alert"></p>' +
      '<div class="grid2"><button class="btn b-soft" type="submit" data-go="save">SAVE DRAFT</button><button class="btn b-main" type="submit" data-go="send">SEND FOR APPROVAL</button></div></form>';
    var lines = (d.lines && d.lines.length ? d.lines : [{}]).map(function (l) { return { item_id: l.item_id, qty: l.qty, unit_price: l.unit_price }; });
    function itemOpts(sel) {
      var sup = $('rq-sup').value, carried = supItems.filter(function (x) { return x.supplier_id === sup; }).map(function (x) { return x.item_id; });
      var list = items.filter(function (i) { return i.active || i.id === sel; });
      list.sort(function (a, b) { return (carried.indexOf(b.id) >= 0) - (carried.indexOf(a.id) >= 0) || a.name.localeCompare(b.name); });
      return '<option value="">Pick an item</option>' + list.map(function (i) { return '<option value="' + i.id + '"' + (i.id === sel ? ' selected' : '') + '>' + esc(i.name) + ' (' + esc(i.unit) + ')' + (carried.indexOf(i.id) >= 0 ? ' ✓' : '') + '</option>'; }).join('');
    }
    function lastPrice(itemId) { var sup = $('rq-sup').value; for (var i = 0; i < supItems.length; i++) if (supItems[i].supplier_id === sup && supItems[i].item_id === itemId) return supItems[i].last_price; return null; }
    function drawLines() {
      $('rq-lines').innerHTML = lines.map(function (l, i) {
        return '<div class="line" data-i="' + i + '"><div class="field"><label>Item</label><select data-f="item_id">' + itemOpts(l.item_id) + '</select></div>' +
          '<div class="field"><label>Qty</label><input data-f="qty" type="number" min="0" step="any" inputmode="decimal" value="' + esc(l.qty == null ? '' : l.qty) + '"></div>' +
          '<div class="field"><label>Price each (₱)</label><input data-f="unit_price" type="number" min="0" step="0.01" inputmode="decimal" value="' + esc(l.unit_price == null ? '' : l.unit_price) + '"></div>' +
          '<button class="btn b-soft" type="button" data-del="' + i + '" aria-label="Remove this item" style="min-height:44px">✕</button></div>';
      }).join('');
      $('rq-lines').querySelectorAll('[data-f]').forEach(function (inp) {
        inp.addEventListener('input', function () {
          var i = +inp.closest('[data-i]').dataset.i, f = inp.dataset.f;
          lines[i][f] = f === 'item_id' ? inp.value : (inp.value === '' ? null : Number(inp.value));
          if (f === 'item_id' && lines[i].unit_price == null) { var p = lastPrice(inp.value); if (p != null) { lines[i].unit_price = Number(p); drawLines(); } }
          total();
        });
      });
      $('rq-lines').querySelectorAll('[data-del]').forEach(function (b) { b.addEventListener('click', function () { lines.splice(+b.dataset.del, 1); if (!lines.length) lines.push({}); drawLines(); total(); }); });
    }
    function total() {
      var t = lines.reduce(function (s, l) { return s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0); }, 0);
      $('rq-total').textContent = peso(Math.round(t * 100) / 100); budget(t);
    }
    function budget(t) {
      rpc('purchase_budget_status', { p_month: monthStart() }).then(function (b) {
        var c = (b.categories || []).filter(function (x) { return x.id === $('rq-cat').value; })[0], box = $('rq-budget');
        if (!c || c.budget == null) { box.hidden = false; box.className = 'banner b-warn'; box.textContent = 'No budget set for ' + catName($('rq-cat').value) + ' this month. The Owner sets budgets on the Budgets tab.'; return; }
        var left = Number(c.left), after = left - t;
        box.hidden = false; box.className = 'banner ' + (after < 0 ? 'b-bad' : 'b-info');
        box.textContent = peso(left) + ' left in ' + c.name + ' this month' + (after < 0 ? '. This request goes ' + peso(-after) + ' over, so the Owner will also need to approve it.' : '.');
      }).catch(function () {});
    }
    $('rq-sup').addEventListener('change', drawLines);
    $('rq-cat').addEventListener('change', total);
    $('rq-add').addEventListener('click', function () { lines.push({}); drawLines(); });
    drawLines(); total();
    var go = 'save';
    el.querySelectorAll('[data-go]').forEach(function (b) { b.addEventListener('click', function () { go = b.dataset.go; }); });
    $('rq-form').addEventListener('submit', function (e) {
      e.preventDefault(); var er = $('rq-err'); er.hidden = true;
      var clean = lines.filter(function (l) { return l.item_id; });
      if (!clean.length) { er.textContent = 'Add at least one item.'; er.hidden = false; return; }
      if (clean.some(function (l) { return !(Number(l.qty) > 0); })) { er.textContent = 'Every item needs a quantity above 0.'; er.hidden = false; return; }
      if (go === 'send' && !$('rq-sup').value) { er.textContent = 'Pick a supplier before you send it.'; er.hidden = false; return; }
      var p = { id: d.id || null, category_id: $('rq-cat').value, supplier_id: $('rq-sup').value || null, needed_by: $('rq-need').value || null, note: $('rq-note').value,
        lines: clean.map(function (l) { return { item_id: l.item_id, qty: Number(l.qty), unit_price: Number(l.unit_price) || 0 }; }) };
      el.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
      rpc('purchase_request_save', { p: p }).then(function (saved) {
        return go === 'send' ? rpc('purchase_request_submit', { p_id: saved.id }) : saved;
      }).then(function (r) {
        toast(go === 'send' ? r.ref + ' sent for approval.' : r.ref + ' saved as a draft.');
        return loadAll().then(function () { tab('detail', r.id); });
      }).catch(function (e) { er.textContent = err(e); er.hidden = false; el.querySelectorAll('button').forEach(function (b) { b.disabled = false; }); });
    });
  }

  /* ---------- one request ---------- */
  function drawDetail(id) {
    var el = $('t-detail'); el.innerHTML = '<div class="sk" style="height:220px"></div>';
    rpc('purchase_request_get', { p_id: id }).then(function (r) {
      if (!r) { el.innerHTML = '<p class="muted">That request no longer exists.</p>'; return; }
      var mine = r.requested_by === me.id, receiving = ['approved', 'ordered', 'partly_received'].indexOf(r.status) >= 0 && canBuy();
      var lim = settings ? Number(settings.owner_approval_over) : 10000;
      var h = '<button class="btn b-soft" id="d-back" type="button" style="align-self:flex-start;min-height:40px">← ALL REQUESTS</button>' +
        '<div class="card pad" style="display:flex;flex-direction:column;gap:12px">' +
        '<div class="row"><h2 style="font-size:24px">' + esc(r.ref) + '</h2><span class="st s-' + esc(r.status) + '">' + esc(STATUS[r.status] || r.status) + '</span></div>' +
        '<dl class="kv"><dt>Supplier</dt><dd>' + esc(r.supplier ? r.supplier.name : '—') + '</dd><dt>Category</dt><dd>' + esc(catName(r.category_id)) + '</dd>' +
        '<dt>Asked by</dt><dd>' + esc(r.requested_by_name || '') + '</dd>' + (r.needed_by ? '<dt>Needed by</dt><dd>' + day(r.needed_by) + '</dd>' : '') +
        '<dt>Total</dt><dd><strong>' + peso(r.total) + '</strong>' + (Number(r.total) > lim ? ' · above ' + peso(lim) + ', needs the Owner too' : '') + (r.over_budget ? ' · <span style="color:#A3341C;font-weight:700">over this month’s budget</span>' : '') + '</dd>' +
        (r.note ? '<dt>Note</dt><dd>' + esc(r.note) + '</dd>' : '') + (r.decided_note ? '<dt>Approver’s note</dt><dd>' + esc(r.decided_note) + '</dd>' : '') + '</dl>' +
        '<table class="lines"><thead><tr><th>Item</th><th>Qty</th><th>Each</th><th>Total</th>' + (receiving || r.lines.some(function (l) { return l.received_qty != null; }) ? '<th>Received</th>' : '') + '</tr></thead><tbody>' +
        r.lines.map(function (l) {
          var it = byId(items, l.item_id) || {};
          var rec = '';
          if (receiving) rec = '<td><input type="number" min="0" step="any" data-rq="' + l.id + '" value="' + esc(l.received_qty == null ? l.qty : l.received_qty) + '" style="width:80px;min-height:40px;border:1px solid #CDBF9F;border-radius:10px;padding:4px 8px;font:inherit">' +
            '<label style="display:flex;gap:6px;align-items:center;font-size:12.5px;margin-top:4px"><input type="checkbox" data-ok="' + l.id + '"' + (l.quality_ok === false ? '' : ' checked') + '> Meets standard</label>' +
            '<input data-qn="' + l.id + '" placeholder="What was wrong?" value="' + esc(l.quality_note || '') + '" style="width:100%;margin-top:4px;min-height:36px;border:1px solid #CDBF9F;border-radius:10px;padding:4px 8px;font:inherit;font-size:13px"' + (l.quality_ok === false ? '' : ' hidden') + '></td>';
          else if (l.received_qty != null) rec = '<td>' + esc(l.received_qty) + (l.quality_ok === false ? '<div style="color:#A3341C;font-size:12.5px">✕ ' + esc(l.quality_note || 'Quality problem') + '</div>' : '') + '</td>';
          return '<tr><td><strong>' + esc(l.item) + '</strong>' + (it.quality_standard ? '<div class="muted">Standard: ' + esc(it.quality_standard) + '</div>' : '') + (it.accepted_brands && it.accepted_brands.length ? '<div class="muted">Brands: ' + esc(it.accepted_brands.join(', ')) + '</div>' : '') + '</td>' +
            '<td>' + esc(l.qty) + ' ' + esc(l.unit) + '</td><td>' + peso(l.unit_price) + '</td><td>' + peso(l.line_total) + '</td>' + rec + '</tr>';
        }).join('') + '</tbody></table>' +
        '<p id="d-err" class="err" hidden role="alert"></p><div id="d-acts" style="display:flex;flex-direction:column;gap:10px"></div></div>' +
        '<div class="card pad"><h3 style="font-size:18px;margin-bottom:8px">History</h3>' + (r.events || []).map(function (e) { return '<div class="muted"><strong style="color:#182D09">' + esc(e.action) + '</strong>' + (e.note ? ' · ' + esc(e.note) : '') + ' · ' + esc(e.by || '') + ' · ' + when(e.at) + '</div>'; }).join('') + '</div>';
      el.innerHTML = '<div style="display:flex;flex-direction:column;gap:12px">' + h + '</div>';
      $('d-back').addEventListener('click', function () { tab('requests'); });
      el.querySelectorAll('[data-ok]').forEach(function (c) { c.addEventListener('change', function () { el.querySelector('[data-qn="' + c.dataset.ok + '"]').hidden = c.checked; }); });

      var acts = $('d-acts'), add = function (label, cls, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + cls; b.textContent = label; b.addEventListener('click', fn); acts.appendChild(b); return b; };
      function run(p, msg) {
        acts.querySelectorAll('button').forEach(function (b) { b.disabled = true; }); $('d-err').hidden = true;
        return p.then(function () { toast(msg); return loadAll(); }).then(function () { drawDetail(id); })
          .catch(function (e) { $('d-err').textContent = err(e); $('d-err').hidden = false; acts.querySelectorAll('button').forEach(function (b) { b.disabled = false; }); });
      }
      if (r.status === 'draft' && canBuy() && (mine || isOwner())) {
        add('EDIT DRAFT', 'b-soft', function () { tab('new', r); });
        add('SEND FOR APPROVAL', 'b-main', function () { run(rpc('purchase_request_submit', { p_id: id }), r.ref + ' sent for approval.'); });
      }
      var decide = (r.status === 'submitted' && (canApprove() || isOwner())) || (r.status === 'needs_owner' && (isOwner() || actsForOwner));
      if (decide && (!mine || isOwner())) {
        var note = document.createElement('div'); note.className = 'field';
        note.innerHTML = '<label for="d-note">Note (needed if you reject)</label><textarea id="d-note" maxlength="500"></textarea>'; acts.appendChild(note);
        var aprLabel = r.status === 'submitted' && !isOwner() && !actsForOwner && (Number(r.total) > lim || r.over_budget) ? 'APPROVE AND SEND TO OWNER' : (actsForOwner && (r.status === 'needs_owner' || Number(r.total) > lim || r.over_budget) ? 'APPROVE FOR THE OWNER ' : 'APPROVE ') + peso(r.total);
        add(aprLabel, 'b-ok', function () { run(rpc('purchase_request_decide', { p_id: id, p_approve: true, p_note: $('d-note').value || null }), r.ref + ' approved.'); });
        add('REJECT', 'b-line', function () {
          if (!$('d-note').value.trim()) { $('d-err').textContent = 'Say why, so the purchaser knows what to change.'; $('d-err').hidden = false; $('d-note').focus(); return; }
          run(rpc('purchase_request_decide', { p_id: id, p_approve: false, p_note: $('d-note').value }), r.ref + ' rejected.');
        });
      } else if (decide && mine) {
        acts.insertAdjacentHTML('beforeend', '<p class="muted">You made this request, so another approver decides on it.</p>');
      }
      if (r.status === 'approved' && canBuy()) add('MARK AS ORDERED', 'b-main', function () { run(rpc('purchase_request_ordered', { p_id: id }), r.ref + ' marked as ordered.'); });
      if (receiving) add('SAVE DELIVERY CHECK', 'b-go', function () {
        var lines = r.lines.map(function (l) {
          var ok = el.querySelector('[data-ok="' + l.id + '"]').checked;
          return { id: l.id, received_qty: Number(el.querySelector('[data-rq="' + l.id + '"]').value || 0), quality_ok: ok, quality_note: ok ? null : el.querySelector('[data-qn="' + l.id + '"]').value };
        });
        run(rpc('purchase_request_receive', { p_id: id, p_lines: lines }), 'Delivery recorded for ' + r.ref + '.');
      });
      if (['draft', 'submitted', 'needs_owner', 'approved'].indexOf(r.status) >= 0 && ((mine && canBuy()) || isOwner()))
        add('CANCEL REQUEST', 'b-line', function () { if (confirm('Cancel ' + r.ref + '? It stops counting against the budget.')) run(rpc('purchase_request_cancel', { p_id: id, p_note: null }), r.ref + ' cancelled.'); });
    }).catch(function (e) { el.innerHTML = '<p class="err">' + esc(err(e)) + '</p>'; });
  }

  /* ---------- budgets ---------- */
  function drawBudgets() {
    var el = $('t-budgets'), m = el.dataset.month || monthStart();
    el.innerHTML = '<div class="sk" style="height:200px"></div>';
    rpc('purchase_budget_status', { p_month: m }).then(function (b) {
      var label = new Date(m + 'T00:00:00').toLocaleDateString('en-PH', { month: 'long', year: 'numeric' });
      var h = '<div class="card pad" style="display:flex;flex-direction:column;gap:14px"><div class="row"><h2 style="font-size:22px">Budgets · ' + esc(label) + '</h2>' +
        '<div style="display:flex;gap:6px"><button class="btn b-soft" data-mv="-1" type="button" style="min-height:38px" aria-label="Previous month">←</button><button class="btn b-soft" data-mv="1" type="button" style="min-height:38px" aria-label="Next month">→</button></div></div>' +
        (b.categories || []).map(function (c) {
          var pct = c.budget ? Math.min(100, Math.round(Number(c.used) / Number(c.budget) * 100)) : 0, over = c.budget != null && Number(c.left) < 0;
          return '<div style="display:flex;flex-direction:column;gap:6px"><div class="row"><strong>' + esc(c.name) + '</strong><span>' + peso(c.used) + ' used' + (c.budget != null ? ' of ' + peso(c.budget) + ' · <strong style="color:' + (over ? '#A3341C' : '#2B6A1F') + '">' + (over ? peso(-c.left) + ' over' : peso(c.left) + ' left') + '</strong>' : ' · no budget') + '</span></div>' +
            '<div class="bar"><i class="' + (over ? 'over' : '') + '" style="width:' + (c.budget ? Math.max(pct, 2) : 0) + '%"></i></div>' +
            (isOwner() ? '<div style="display:flex;gap:8px"><input type="number" min="0" step="100" inputmode="numeric" data-bud="' + esc(c.id) + '" value="' + esc(c.budget == null ? '' : c.budget) + '" placeholder="Monthly budget (₱)" style="flex:1;min-height:44px;border:1px solid #CDBF9F;border-radius:12px;padding:0 12px;font:inherit"></div>' : '') + '</div>';
        }).join('') +
        (isOwner() ? '<button class="btn b-main" id="bud-save" type="button">SAVE BUDGETS</button>' +
          '<div class="field"><label for="lim">Owner also approves requests above (₱)</label><input id="lim" type="number" min="0" step="500" value="' + esc(settings ? settings.owner_approval_over : 10000) + '"></div><button class="btn b-soft" id="lim-save" type="button">SAVE LIMIT</button>' : '<p class="muted">Committed spend counts requests that are waiting, approved, ordered or received. The Owner sets the budgets.</p>') + '</div>';
      el.innerHTML = h;
      el.querySelectorAll('[data-mv]').forEach(function (bt) { bt.addEventListener('click', function () { var d = new Date(m + 'T00:00:00'); d.setMonth(d.getMonth() + Number(bt.dataset.mv)); el.dataset.month = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-01'; drawBudgets(); }); });
      if (isOwner()) {
        $('bud-save').addEventListener('click', function () {
          var rows = []; el.querySelectorAll('[data-bud]').forEach(function (i) { if (i.value !== '') rows.push({ category_id: i.dataset.bud, month: m, amount: Number(i.value) }); });
          if (!rows.length) return toast('Enter at least one amount.', true);
          q(sb.from('purchase_budgets').upsert(rows, { onConflict: 'category_id,month' })).then(function () { toast('Budgets saved for ' + label + '.'); drawBudgets(); }).catch(function (e) { toast(err(e), true); });
        });
        $('lim-save').addEventListener('click', function () {
          q(sb.from('purchase_settings').update({ owner_approval_over: Number($('lim').value), updated_at: new Date().toISOString() }).eq('id', 1)).then(function () { toast('Approval limit saved.'); return loadAll(); }).catch(function (e) { toast(err(e), true); });
        });
      }
    }).catch(function (e) { el.innerHTML = '<p class="err">' + esc(err(e)) + '</p>'; });
  }

  /* ---------- photos (private bucket, signed links) ---------- */
  function photo(path) {
    if (!path) return Promise.resolve('');
    if (photoUrls[path]) return Promise.resolve(photoUrls[path]);
    return sb.storage.from('purchasing').createSignedUrl(path, 3600).then(function (r) { return (photoUrls[path] = r.data ? r.data.signedUrl : ''); });
  }
  function fillPhotos(root) { root.querySelectorAll('img[data-photo]').forEach(function (img) { photo(img.dataset.photo).then(function (u) { if (u) img.src = u; }); }); }
  function upload(file, folder, id) {
    if (!file) return Promise.resolve(null);
    if (file.size > 5 * 1024 * 1024) return Promise.reject(new Error('That photo is over 5 MB. Use a smaller one.'));
    var ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg'), path = folder + '/' + id + '-' + Date.now() + '.' + ext;
    return sb.storage.from('purchasing').upload(path, file, { contentType: file.type, upsert: false }).then(function (r) { if (r.error) throw r.error; return path; });
  }

  /* ---------- suppliers ---------- */
  function drawSuppliers(editId) {
    var el = $('t-suppliers');
    var issues = {};
    q(sb.from('supplier_issues').select('supplier_id, kind, created_at').gte('created_at', new Date(Date.now() - 90 * 864e5).toISOString())).then(function (rows) {
      rows.forEach(function (x) { (issues[x.supplier_id] = issues[x.supplier_id] || { short: 0, quality: 0 })[x.kind]++; });
    }).catch(function () {}).then(function () {
      var h = (canBuy() ? '<button class="btn b-main" id="sup-new" type="button">+ ADD SUPPLIER</button>' : '') + '<div id="sup-form"></div>' +
        (sups.length ? sups.map(function (s) {
          var carried = supItems.filter(function (x) { return x.supplier_id === s.id; }).map(function (x) { var i = byId(items, x.item_id); return i ? i.name + (x.last_price != null ? ' ' + peso(x.last_price) : '') : ''; }).filter(Boolean);
          var iss = issues[s.id];
          return '<div class="card pad" style="display:flex;gap:12px;align-items:flex-start' + (s.active ? '' : ';opacity:.6') + '">' + (s.photo_path ? '<img class="thumb" alt="" data-photo="' + esc(s.photo_path) + '">' : '<div class="thumb"></div>') +
            '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px"><div class="row"><strong style="font-size:16px">' + esc(s.name) + (s.active ? '' : ' (not used)') + '</strong>' + (canBuy() ? '<button class="btn b-soft" type="button" data-edit="' + s.id + '" style="min-height:34px;font-size:11px">EDIT</button>' : '') + '</div>' +
            '<div class="muted">' + esc([s.contact_name, s.phone, s.terms].filter(Boolean).join(' · ')) + '</div>' +
            (s.address ? '<div class="muted">' + esc(s.address) + (s.lat != null ? ' · <a href="https://www.google.com/maps?q=' + Number(s.lat) + ',' + Number(s.lng) + '" target="_blank" rel="noopener">Map</a>' : '') + '</div>' : '') +
            (carried.length ? '<div style="font-size:13px">Carries: ' + esc(carried.join(', ')) + '</div>' : '') +
            (iss ? '<div style="font-size:13px;color:#A3341C;font-weight:700">Last 90 days: ' + [iss.short ? iss.short + ' short deliver' + (iss.short === 1 ? 'y' : 'ies') : '', iss.quality ? iss.quality + ' quality problem' + (iss.quality === 1 ? '' : 's') : ''].filter(Boolean).join(', ') + '</div>' : '') + '</div></div>';
        }).join('') : '<p class="muted">No suppliers yet.</p>');
      el.innerHTML = '<div style="display:flex;flex-direction:column;gap:12px">' + h + '</div>';
      fillPhotos(el);
      if ($('sup-new')) $('sup-new').addEventListener('click', function () { supForm(null); });
      el.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { supForm(byId(sups, b.dataset.edit)); }); });
      if (editId) supForm(byId(sups, editId));
    });
  }
  function supForm(s) {
    s = s || { active: true };
    var carried = supItems.filter(function (x) { return x.supplier_id === s.id; }).map(function (x) { return x.item_id; });
    var box = $('sup-form');
    box.innerHTML = '<form id="sf" class="card pad" style="display:flex;flex-direction:column;gap:12px"><h2 style="font-size:20px">' + (s.id ? 'Edit ' + esc(s.name) : 'New supplier') + '</h2>' +
      '<div class="grid2"><div class="field"><label for="sf-name">Name</label><input id="sf-name" maxlength="80" required value="' + esc(s.name || '') + '"></div><div class="field"><label for="sf-contact">Contact person</label><input id="sf-contact" maxlength="60" value="' + esc(s.contact_name || '') + '"></div></div>' +
      '<div class="grid2"><div class="field"><label for="sf-phone">Phone</label><input id="sf-phone" type="tel" value="' + esc(s.phone || '') + '"></div><div class="field"><label for="sf-email">Email</label><input id="sf-email" type="email" value="' + esc(s.email || '') + '"></div></div>' +
      '<div class="field"><label for="sf-addr">Address</label><input id="sf-addr" maxlength="200" value="' + esc(s.address || '') + '"></div>' +
      '<div class="grid2"><div class="field"><label for="sf-lat">Map location (latitude)</label><input id="sf-lat" type="number" step="any" value="' + esc(s.lat == null ? '' : s.lat) + '"></div><div class="field"><label for="sf-lng">Longitude</label><input id="sf-lng" type="number" step="any" value="' + esc(s.lng == null ? '' : s.lng) + '"></div></div>' +
      '<button class="btn b-line" id="sf-here" type="button">📍 USE MY CURRENT LOCATION (I’M AT THE SUPPLIER)</button>' +
      '<div class="grid2"><div class="field"><label for="sf-terms">Payment terms</label><input id="sf-terms" maxlength="60" placeholder="e.g. Cash on delivery, 15 days" value="' + esc(s.terms || '') + '"></div><div class="field"><label for="sf-photo">Photo of the store or stall</label><input id="sf-photo" type="file" accept="image/jpeg,image/png,image/webp"></div></div>' +
      '<div class="field"><label>Items they carry</label><div style="display:flex;flex-wrap:wrap;gap:8px">' + (items.length ? items.map(function (i) { return '<label class="chip" style="gap:6px;cursor:pointer"><input type="checkbox" data-carry="' + i.id + '"' + (carried.indexOf(i.id) >= 0 ? ' checked' : '') + '> ' + esc(i.name) + '</label>'; }).join('') : '<span class="muted">Add items on the Items tab first.</span>') + '</div></div>' +
      '<div class="field"><label for="sf-notes">Notes</label><textarea id="sf-notes" maxlength="500">' + esc(s.notes || '') + '</textarea></div>' +
      '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="sf-active"' + (s.active ? ' checked' : '') + '> We still buy from them</label>' +
      '<p id="sf-err" class="err" hidden role="alert"></p><div class="grid2"><button class="btn b-soft" type="button" id="sf-cancel">CANCEL</button><button class="btn b-main" type="submit">SAVE SUPPLIER</button></div></form>';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('sf-cancel').addEventListener('click', function () { box.innerHTML = ''; });
    $('sf-here').addEventListener('click', function () {
      if (!navigator.geolocation) return toast('This phone can’t share its location.', true);
      navigator.geolocation.getCurrentPosition(function (p) { $('sf-lat').value = p.coords.latitude.toFixed(6); $('sf-lng').value = p.coords.longitude.toFixed(6); toast('Location filled in.'); }, function () { toast('Location is blocked. Allow it in the browser, or type it in.', true); }, { enableHighAccuracy: true, timeout: 15000 });
    });
    $('sf').addEventListener('submit', function (e) {
      e.preventDefault(); var er = $('sf-err'); er.hidden = true;
      var num = function (v) { return v === '' ? null : Number(v); };
      var row = { name: $('sf-name').value.trim(), contact_name: $('sf-contact').value.trim() || null, phone: $('sf-phone').value.trim() || null, email: $('sf-email').value.trim() || null,
        address: $('sf-addr').value.trim() || null, lat: num($('sf-lat').value), lng: num($('sf-lng').value), terms: $('sf-terms').value.trim() || null, notes: $('sf-notes').value.trim() || null,
        active: $('sf-active').checked, updated_at: new Date().toISOString() };
      var save = s.id ? q(sb.from('suppliers').update(row).eq('id', s.id).select().single()) : q(sb.from('suppliers').insert(row).select().single());
      save.then(function (saved) {
        return upload($('sf-photo').files[0], 'suppliers', saved.id).then(function (path) { return path ? q(sb.from('suppliers').update({ photo_path: path }).eq('id', saved.id)) : null; }).then(function () {
          var want = [], ops = [];
          document.querySelectorAll('[data-carry]').forEach(function (c) { if (c.checked) want.push(c.dataset.carry); });
          var have = supItems.filter(function (x) { return x.supplier_id === saved.id; }).map(function (x) { return x.item_id; });
          var add = want.filter(function (x) { return have.indexOf(x) < 0; }), del = have.filter(function (x) { return want.indexOf(x) < 0; });
          if (add.length) ops.push(q(sb.from('supplier_items').insert(add.map(function (i) { return { supplier_id: saved.id, item_id: i }; }))));
          if (del.length) ops.push(q(sb.from('supplier_items').delete().eq('supplier_id', saved.id).in('item_id', del)));
          return Promise.all(ops);
        });
      }).then(function () { toast('Supplier saved.'); return loadAll(); }).then(function () { drawSuppliers(); })
        .catch(function (e2) { er.textContent = err(e2); er.hidden = false; });
    });
  }

  /* ---------- items ---------- */
  function drawItems() {
    var el = $('t-items');
    var h = (canBuy() ? '<button class="btn b-main" id="it-new" type="button">+ ADD ITEM</button>' : '') + '<div id="it-form"></div>' +
      (items.length ? items.map(function (i) {
        return '<div class="card pad" style="display:flex;gap:12px;align-items:flex-start' + (i.active ? '' : ';opacity:.6') + '">' + (i.photo_path ? '<img class="thumb" alt="" data-photo="' + esc(i.photo_path) + '">' : '<div class="thumb"></div>') +
          '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px"><div class="row"><strong style="font-size:16px">' + esc(i.name) + '</strong>' + (canBuy() ? '<button class="btn b-soft" type="button" data-edit="' + i.id + '" style="min-height:34px;font-size:11px">EDIT</button>' : '') + '</div>' +
          '<div class="muted">' + esc([i.code, KIND[i.kind], catName(i.category_id), 'per ' + i.unit, i.par_qty != null ? 'keep ' + i.par_qty + ' on hand' : ''].filter(Boolean).join(' · ')) + '</div>' +
          (i.quality_standard ? '<div style="font-size:13px">Standard: ' + esc(i.quality_standard) + '</div>' : '') +
          (i.accepted_brands && i.accepted_brands.length ? '<div style="font-size:13px">Brands we accept: ' + esc(i.accepted_brands.join(', ')) + '</div>' : '') + '</div></div>';
      }).join('') : '<p class="muted">No items yet.</p>');
    el.innerHTML = '<div style="display:flex;flex-direction:column;gap:12px">' + h + '</div>';
    fillPhotos(el);
    if ($('it-new')) $('it-new').addEventListener('click', function () { itemForm(null); });
    el.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { itemForm(byId(items, b.dataset.edit)); }); });
  }
  function itemForm(it) {
    it = it || { kind: 'raw', unit: 'pc', active: true, accepted_brands: [] };
    var box = $('it-form');
    box.innerHTML = '<form id="itf" class="card pad" style="display:flex;flex-direction:column;gap:12px"><h2 style="font-size:20px">' + (it.id ? 'Edit ' + esc(it.name) : 'New item') + '</h2>' +
      '<div class="grid2"><div class="field"><label for="if-name">Name</label><input id="if-name" maxlength="80" required value="' + esc(it.name || '') + '"></div><div class="field"><label for="if-code">Code (same as in the ERP)</label><input id="if-code" maxlength="30" placeholder="e.g. MILK-1L" value="' + esc(it.code || '') + '"></div></div>' +
      '<div class="grid2"><div class="field"><label for="if-kind">Kind</label><select id="if-kind">' + Object.keys(KIND).map(function (k) { return '<option value="' + k + '"' + (it.kind === k ? ' selected' : '') + '>' + KIND[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="if-cat">Budget category</label><select id="if-cat">' + cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === it.category_id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="grid2"><div class="field"><label for="if-unit">Unit</label><input id="if-unit" maxlength="12" required value="' + esc(it.unit || 'pc') + '" placeholder="kg, L, pack, sleeve"></div><div class="field"><label for="if-par">Keep on hand (optional)</label><input id="if-par" type="number" min="0" step="any" value="' + esc(it.par_qty == null ? '' : it.par_qty) + '"></div></div>' +
      '<div class="field"><label for="if-std">Quality standard (what a good delivery looks like)</label><textarea id="if-std" maxlength="500">' + esc(it.quality_standard || '') + '</textarea></div>' +
      '<div class="field"><label for="if-brands">Brands we accept (comma between)</label><input id="if-brands" value="' + esc((it.accepted_brands || []).join(', ')) + '"></div>' +
      '<div class="field"><label for="if-photo">Photo</label><input id="if-photo" type="file" accept="image/jpeg,image/png,image/webp"></div>' +
      '<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="if-active"' + (it.active ? ' checked' : '') + '> Still in use</label>' +
      '<p id="if-err" class="err" hidden role="alert"></p><div class="grid2"><button class="btn b-soft" type="button" id="if-cancel">CANCEL</button><button class="btn b-main" type="submit">SAVE ITEM</button></div></form>';
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('if-cancel').addEventListener('click', function () { box.innerHTML = ''; });
    $('itf').addEventListener('submit', function (e) {
      e.preventDefault(); var er = $('if-err'); er.hidden = true;
      var code = $('if-code').value.trim().toUpperCase();
      if (code && !/^[A-Z0-9][A-Z0-9_-]{1,29}$/.test(code)) { er.textContent = 'Use letters, numbers, - or _ for the code, like MILK-1L.'; er.hidden = false; return; }
      var row = { name: $('if-name').value.trim(), code: code || null, kind: $('if-kind').value, category_id: $('if-cat').value, unit: $('if-unit').value.trim(),
        par_qty: $('if-par').value === '' ? null : Number($('if-par').value), quality_standard: $('if-std').value.trim() || null,
        accepted_brands: $('if-brands').value.split(',').map(function (x) { return x.trim(); }).filter(Boolean), active: $('if-active').checked, updated_at: new Date().toISOString() };
      var save = it.id ? q(sb.from('purchase_items').update(row).eq('id', it.id).select().single()) : q(sb.from('purchase_items').insert(row).select().single());
      save.then(function (saved) { return upload($('if-photo').files[0], 'items', saved.id).then(function (path) { return path ? q(sb.from('purchase_items').update({ photo_path: path }).eq('id', saved.id)) : null; }); })
        .then(function () { toast('Item saved.'); return loadAll(); }).then(function () { drawItems(); })
        .catch(function (e2) { var m = err(e2); er.textContent = /duplicate key/.test(m) ? 'Another item already uses that code.' : m; er.hidden = false; });
    });
  }

  /* ---------- team (Owner, or the purchasing team lead the Owner picked) ---------- */
  // Who can buy and who approves, new purchaser logins, and (Owner only) team lead and handing over the Owner's approval.
  // The admin-api function and the database check every change; this screen only shows what is allowed.
  function teamApi(action, extra) {
    return sb.auth.getSession().then(function (s) {
      return fetch(T.fn('admin-api'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) })
        .then(function (r) { return r.json(); }).then(function (d) { if (d && d.error) throw new Error(d.error); return d; });
    });
  }
  var ROLE = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', marketing: 'Marketing', custom: 'Staff', purchaser: 'Purchaser' };
  function secretBox(title, email, pass) {
    return '<div class="card pad" id="tm-secret" style="display:flex;flex-direction:column;gap:10px;box-shadow:inset 0 0 0 2px #3F8A2C">' +
      '<h3 style="font-size:18px">' + esc(title) + '</h3><p class="muted">Shown only once. Send it to the person yourself (private message). They pick their own password at first sign-in.</p>' +
      '<div class="kv"><dt>Page</dt><dd>' + esc(location.origin + location.pathname) + '</dd><dt>Email</dt><dd><strong>' + esc(email) + '</strong></dd></div>' +
      '<div class="secret">' + esc(pass) + '</div>' +
      '<div class="grid2"><button class="btn b-main" type="button" id="tm-copy">COPY LOGIN DETAILS</button><button class="btn b-soft" type="button" id="tm-hide">DONE</button></div></div>';
  }
  function drawTeam(note) {
    var el = $('t-team');
    el.innerHTML = '<div class="sk" style="height:120px"></div>';
    teamApi('pteam_list').then(function (d) {
      team = d.team || [];
      var owner = d.me && d.me.owner;
      var inTeam = team.filter(function (m) { return m.owner || m.buy || m.approve || m.lead; });
      var others = team.filter(function (m) { return inTeam.indexOf(m) < 0 && m.active; });
      var h = '<div style="display:flex;flex-direction:column;gap:12px">';
      if (note) h += note;
      h += '<div class="card pad" style="display:flex;flex-direction:column;gap:6px"><h2 style="font-size:22px">Purchasing team</h2>' +
        '<p class="muted"><strong>Buy</strong> makes purchase requests, marks them ordered and checks deliveries. <strong>Approve</strong> approves or rejects requests (never their own). ' +
        (owner ? '<strong>Team lead</strong> can add purchasers and switch Buy and Approve for others, like you do here. ' : '') +
        'Requests above ' + peso(settings ? settings.owner_approval_over : 10000) + ' or over budget also need the Owner' + (owner ? ', or the person you hand that to below.' : '.') + '</p></div>';
      h += inTeam.map(function (m) { return memberCard(m, owner); }).join('');
      h += '<form id="tm-add" class="card pad" style="display:flex;flex-direction:column;gap:12px"><h3 style="font-size:18px">Add a purchaser login</h3>' +
        '<p class="muted">A new login for this page only. Give it to someone who buys for the commissary.</p>' +
        '<div class="grid2"><div class="field"><label for="tm-name">Name</label><input id="tm-name" maxlength="60" required></div>' +
        '<div class="field"><label for="tm-email">Email (their sign-in)</label><input id="tm-email" type="email" required></div></div>' +
        '<label class="sw"><input type="checkbox" checked disabled> Buy</label>' +
        '<label class="sw"><input type="checkbox" id="tm-apr"> Approve too</label>' +
        (owner ? '<label class="sw"><input type="checkbox" id="tm-lead"> Team lead (can manage this team)</label>' : '') +
        '<p id="tm-err" class="err" hidden role="alert"></p><button class="btn b-main" type="submit">ADD TO THE TEAM</button></form>';
      if (others.length) h += '<div class="card pad" style="display:flex;flex-direction:column;gap:10px"><h3 style="font-size:18px">Other staff</h3>' +
        '<p class="muted">Already have a back-office login. Switch on Buy or Approve to add them to the team.</p>' +
        others.map(function (m) { return memberCard(m, owner, true); }).join('') + '</div>';
      h += '</div>';
      el.innerHTML = h;
      wireTeam(el, owner);
    }).catch(function (e) { el.innerHTML = '<p class="err">' + esc(err(e)) + '</p>'; });
  }
  function memberCard(m, owner, plain) {
    var locked = m.owner || m.me || (!owner && m.lead);
    var chips = [m.owner ? 'Everything' : '', m.buy ? 'Buy' : '', m.approve ? 'Approve' : '', m.lead ? 'Team lead' : '', !m.active ? 'Switched off' : '', m.new_login ? 'Not signed in yet' : ''].filter(Boolean)
      .map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join(' ');
    var h = '<div class="' + (plain ? '' : 'card pad ') + 'tm-m" data-id="' + esc(m.user_id) + '" style="display:flex;flex-direction:column;gap:6px' + (plain ? ';border-top:1px solid #EFE6D3;padding-top:10px' : '') + '">' +
      '<div class="row"><div><strong>' + esc(m.name || m.email) + '</strong> <span class="muted">' + esc(ROLE[m.role] || m.role) + (m.me ? ' · you' : '') + '</span><div class="muted">' + esc(m.email) + '</div></div><div>' + chips + '</div></div>';
    if (locked) {
      h += '<p class="muted">' + (m.owner ? 'The Owner always has full access.' : m.me ? 'You can’t change your own access. Ask the Owner.' : 'Only the Owner changes a team lead.') + '</p>';
    } else {
      h += '<div style="display:flex;gap:14px;flex-wrap:wrap">' +
        '<label class="sw"><input type="checkbox" data-sw="buy"' + (m.buy ? ' checked' : '') + '> Buy</label>' +
        '<label class="sw"><input type="checkbox" data-sw="approve"' + (m.approve ? ' checked' : '') + '> Approve</label>' +
        (owner ? '<label class="sw"><input type="checkbox" data-sw="lead"' + (m.lead ? ' checked' : '') + '> Team lead</label>' : '') + '</div>';
      if (!plain && owner && m.approve && m.active) {
        var dl = m.delegate, live = dl && dl.until >= todayManila();
        h += '<div class="banner ' + (live ? 'b-warn' : 'b-info') + '" style="display:flex;flex-direction:column;gap:8px">' +
          (live ? '<span>Gives the Owner’s approval until <strong>' + esc(day(dl.until + 'T12:00:00')) + '</strong>' + (dl.note ? ' · ' + esc(dl.note) : '') + '</span>'
                : '<span>Hand over the Owner’s approval while you’re away (requests above the limit or over budget). Never for their own requests.</span>') +
          '<div class="grid2"><div class="field"><label for="dl-' + esc(m.user_id) + '">Until</label><input type="date" id="dl-' + esc(m.user_id) + '" data-until min="' + todayManila() + '" value="' + esc(live ? dl.until : '') + '"></div>' +
          '<div class="field"><label for="dn-' + esc(m.user_id) + '">Note</label><input id="dn-' + esc(m.user_id) + '" data-dnote maxlength="200" value="' + esc(live && dl.note ? dl.note : '') + '" placeholder="e.g. Owner on leave"></div></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn b-ok" type="button" data-deleg="set" style="min-height:44px">' + (live ? 'CHANGE DATE' : 'HAND OVER') + '</button>' +
          (live ? '<button class="btn b-line" type="button" data-deleg="end" style="min-height:44px">END NOW</button>' : '') + '</div></div>';
      }
      if (m.role === 'purchaser') h += '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn b-soft" type="button" data-act="reset" style="min-height:40px;font-size:11px">NEW TEMPORARY PASSWORD</button>' +
        '<button class="btn b-line" type="button" data-act="' + (m.active ? 'off' : 'on') + '" style="min-height:40px;font-size:11px">' + (m.active ? 'SWITCH LOGIN OFF' : 'SWITCH LOGIN ON') + '</button></div>';
    }
    return h + '<p class="err" data-merr hidden role="alert"></p></div>';
  }
  function wireTeam(el, owner) {
    function mErr(card, e) { var p = card.querySelector('[data-merr]'); p.textContent = err(e); p.hidden = false; }
    el.querySelectorAll('.tm-m').forEach(function (card) {
      var id = card.dataset.id, m = team.filter(function (x) { return x.user_id === id; })[0];
      card.querySelectorAll('[data-sw]').forEach(function (c) {
        c.addEventListener('change', function () {
          var body = { user_id: id }; body[c.dataset.sw] = c.checked;
          if (c.dataset.sw === 'lead' && c.checked && !confirm('Make ' + (m.name || m.email) + ' team lead? They can add purchasers and switch Buy and Approve for others.')) { c.checked = false; return; }
          if (c.dataset.sw === 'approve' && !c.checked && m.delegate) body.approve = false;
          card.querySelectorAll('input,button').forEach(function (x) { x.disabled = true; });
          teamApi('pteam_set', body).then(function () { toast('Saved for ' + (m.name || m.email) + '.'); drawTeam(); })
            .catch(function (e) { card.querySelectorAll('input,button').forEach(function (x) { x.disabled = false; }); c.checked = !c.checked; mErr(card, e); });
        });
      });
      card.querySelectorAll('[data-act]').forEach(function (b) {
        b.addEventListener('click', function () {
          var a = b.dataset.act;
          if (a === 'reset') {
            if (!confirm('Make a new temporary password for ' + (m.name || m.email) + '? Their old password stops working.')) return;
            teamApi('pteam_reset', { user_id: id }).then(function (d) { drawTeam(secretBox('New temporary password for ' + (m.name || m.email), d.email, d.temp_password)); }).catch(function (e) { mErr(card, e); });
          } else {
            teamApi('pteam_set', { user_id: id, active: a === 'on' }).then(function () { toast(a === 'on' ? 'Login switched on.' : 'Login switched off.'); drawTeam(); }).catch(function (e) { mErr(card, e); });
          }
        });
      });
      card.querySelectorAll('[data-deleg]').forEach(function (b) {
        b.addEventListener('click', function () {
          var until = b.dataset.deleg === 'end' ? null : card.querySelector('[data-until]').value;
          if (b.dataset.deleg === 'set' && !until) { mErr(card, 'Pick the last day they give your approval.'); return; }
          if (until && !confirm((m.name || m.email) + ' will also give the Owner’s approval until ' + day(until + 'T12:00:00') + '. OK?')) return;
          rpc('purchase_delegate_set', { p_user: id, p_until: until, p_note: card.querySelector('[data-dnote]').value || null })
            .then(function () { toast(until ? 'Handed over until ' + day(until + 'T12:00:00') + '.' : 'Handover ended.'); drawTeam(); }).catch(function (e) { mErr(card, e); });
        });
      });
    });
    var f = $('tm-add');
    if (f) f.addEventListener('submit', function (e) {
      e.preventDefault(); var er = $('tm-err'); er.hidden = true;
      var btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      teamApi('pteam_create', { name: $('tm-name').value.trim(), email: $('tm-email').value.trim(), approve: $('tm-apr').checked, lead: !!($('tm-lead') && $('tm-lead').checked) })
        .then(function (d) { drawTeam(secretBox('Login for ' + $('tm-name').value.trim(), d.email, d.temp_password)); })
        .catch(function (e2) { btn.disabled = false; er.textContent = err(e2); er.hidden = false; });
    });
    var c = $('tm-copy');
    if (c) c.addEventListener('click', function () {
      var box = $('tm-secret'), txt = 'The Brew Box purchasing\n' + location.origin + location.pathname + '\nEmail: ' + box.querySelector('.kv strong').textContent + '\nTemporary password: ' + box.querySelector('.secret').textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copied.'); }, function () { toast('Copy it by hand, please.', true); });
    });
    var hd = $('tm-hide'); if (hd) hd.addEventListener('click', function () { $('tm-secret').remove(); });
  }

  sb.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') show('v-login'); });
  boot();
})();
