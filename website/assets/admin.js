/* The Brew Box — back office */
(function () {
  'use strict';
  var T = window.TBB;
  var sb = window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg, bad) { var t = $('toast'); t.textContent = msg; t.style.background = bad ? '#8A2A14' : '#182D09'; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(function () { t.hidden = true; }, 3500); }
  function show(id) { ['v-login', 'v-pass', 'v-app'].forEach(function (v) { $(v).hidden = v !== id; }); }
  var me = null, orders = [], products = [], filter = 'today', channel = null, knownIds = {};

  /* ---------- auth ---------- */
  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('login-btn'); btn.disabled = true; $('login-err').hidden = true;
    sb.auth.signInWithPassword({ email: $('login-email').value.trim(), password: $('login-pass').value }).then(function (r) {
      btn.disabled = false;
      if (r.error) { $('login-err').textContent = r.error.message === 'Invalid login credentials' ? 'Wrong email or password.' : r.error.message; $('login-err').hidden = false; return; }
      boot();
    });
  });
  $('pass-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var a = $('pass-new').value, b = $('pass-new2').value;
    if (a.length < 10) { $('pass-err').textContent = 'Use at least 10 characters.'; $('pass-err').hidden = false; return; }
    if (a !== b) { $('pass-err').textContent = 'The two passwords don’t match.'; $('pass-err').hidden = false; return; }
    sb.auth.updateUser({ password: a }).then(function (r) {
      if (r.error) { $('pass-err').textContent = r.error.message; $('pass-err').hidden = false; return; }
      sb.from('admins').update({ must_change_password: false }).eq('user_id', me.id).then(function () { toast('Password changed.'); boot(); });
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('.signout'), function (b) { b.addEventListener('click', function () { sb.auth.signOut().then(function () { location.reload(); }); }); });

  function boot() {
    sb.auth.getSession().then(function (s) {
      var session = s.data.session;
      if (!session) return show('v-login');
      me = session.user;
      sb.from('admins').select('*').eq('user_id', me.id).maybeSingle().then(function (r) {
        if (!r.data) { show('v-login'); $('login-err').textContent = 'This account has no back-office access.'; $('login-err').hidden = false; sb.auth.signOut(); return; }
        if (r.data.must_change_password) return show('v-pass');
        $('me-email').textContent = me.email; $('me-email-2').textContent = me.email;
        show('v-app'); tab(location.hash.replace('#', '') || 'orders');
        loadOrders(); loadProducts(); loadSettings(); loadPayment(); subscribe();
      });
    });
  }

  /* ---------- tabs ---------- */
  function tab(name) {
    if (!$('t-' + name)) name = 'orders';
    Array.prototype.forEach.call(document.querySelectorAll('.tabpanel'), function (p) { p.hidden = p.id !== 't-' + name; });
    Array.prototype.forEach.call(document.querySelectorAll('.tabbtn'), function (b) { b.setAttribute('aria-current', String(b.dataset.tab === name)); });
    history.replaceState(null, '', '#' + name);
  }
  Array.prototype.forEach.call(document.querySelectorAll('.tabbtn'), function (b) { b.addEventListener('click', function () { tab(b.dataset.tab); }); });

  /* ---------- orders ---------- */
  var PAYTXT = { paid: 'PAID', pending: 'AWAITING PAYMENT', pay_at_counter: 'PAY AT COUNTER', failed: 'PAYMENT FAILED', expired: 'EXPIRED', cancelled: 'PAYMENT CANCELLED', refunded: 'REFUNDED' };
  var PAYTONE = { paid: 'ok', pay_at_counter: 'wait', pending: 'wait' };
  var NEXT = { new: ['preparing', 'START PREPARING'], preparing: ['ready', 'MARK READY'], ready: ['completed', 'COMPLETE'] };
  function startOfToday() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }
  function loadOrders() {
    var q = sb.from('orders').select('*').order('created_at', { ascending: false }).limit(200);
    if (filter === 'today') q = q.gte('created_at', startOfToday());
    q.then(function (r) {
      if (r.error) { toast('Could not load orders: ' + r.error.message, true); return; }
      var fresh = r.data.filter(function (o) { return !knownIds[o.id]; });
      if (Object.keys(knownIds).length && fresh.length) chime();
      r.data.forEach(function (o) { knownIds[o.id] = 1; });
      orders = r.data; drawOrders();
    });
  }
  function drawOrders() {
    var list = orders.filter(function (o) {
      if (filter === 'active') return ['new', 'preparing', 'ready'].indexOf(o.status) > -1 && o.payment_status !== 'failed' && o.payment_status !== 'expired' && o.payment_status !== 'cancelled';
      if (filter === 'unpaid') return o.payment_status === 'pay_at_counter' || o.payment_status === 'pending';
      return true;
    });
    var paid = orders.filter(function (o) { return o.payment_status === 'paid' && !o.is_test && o.created_at >= startOfToday(); });
    $('k-today').textContent = orders.filter(function (o) { return o.created_at >= startOfToday() && !o.is_test; }).length;
    $('k-sales').textContent = T.peso(paid.reduce(function (t, o) { return t + o.total; }, 0));
    $('k-active').textContent = orders.filter(function (o) { return ['new', 'preparing', 'ready'].indexOf(o.status) > -1 && ['paid', 'pay_at_counter'].indexOf(o.payment_status) > -1; }).length;
    var box = $('orders'); box.innerHTML = '';
    $('orders-empty').hidden = list.length > 0;
    list.forEach(function (o) {
      var d = new Date(o.created_at), time = d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + (filter === 'all' ? ' · ' + d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '');
      var tone = PAYTONE[o.payment_status] || 'bad';
      var nx = NEXT[o.status];
      var canWork = ['paid', 'pay_at_counter'].indexOf(o.payment_status) > -1;
      var card = document.createElement('article'); card.className = 'ocard' + (o.status === 'new' && canWork ? ' isnew' : '');
      card.innerHTML =
        '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline"><strong style="font-size:18px;letter-spacing:.03em">' + esc(o.ref) + '</strong><span style="color:#6B5A45;font-size:13px">' + time + '</span></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><span class="pill ' + tone + '">' + (PAYTXT[o.payment_status] || o.payment_status) + '</span><span class="pill">' + (o.order_type === 'dine_in' ? 'DINE-IN' + (o.table_no ? ' · T' + esc(o.table_no) : '') : 'TAKE-OUT') + '</span><span class="pill st-' + o.status + '">' + o.status.toUpperCase() + '</span>' + (o.is_test ? '<span class="pill bad">TEST</span>' : '') + '</div>' +
        '<div style="font-size:15px"><strong>' + esc(o.customer_name) + '</strong> · <a href="tel:' + esc(o.phone) + '">' + esc(o.phone) + '</a></div>' +
        '<div style="font-size:14px;border-top:1px solid #EFE6D3;padding-top:8px">' + (o.items || []).map(function (l) { var m = [l.size, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(' · '); return '<div style="display:flex;justify-content:space-between;gap:8px"><span>' + l.qty + '× ' + esc(l.name) + (m ? ' <span style="color:#6B5A45">(' + esc(m) + ')</span>' : '') + '</span><span>' + T.peso(l.total) + '</span></div>'; }).join('') + '</div>' +
        (o.maya_error && o.payment_status !== 'paid' ? '<div style="font-size:13px;background:#F3D9D2;color:#8A2A14;border-radius:10px;padding:8px 10px">Maya: ' + esc(o.maya_error) + '</div>' : '') +
        (o.notes ? '<div style="font-size:13px;background:#F5EEDF;border-radius:10px;padding:8px 10px">Note: ' + esc(o.notes) + '</div>' : '') +
        '<div style="display:flex;justify-content:space-between;font-weight:700;font-size:17px"><span>Total</span><span>' + T.peso(o.total) + '</span></div>' +
        '<div class="oacts" style="display:flex;gap:8px;flex-wrap:wrap"></div>';
      var acts = card.querySelector('.oacts');
      function btn(label, fn, style) { var b = document.createElement('button'); b.type = 'button'; b.className = 'abtn' + (style ? ' ' + style : ''); b.textContent = label; b.addEventListener('click', fn); acts.appendChild(b); }
      if (nx && canWork) btn(nx[1], function () { upd(o, { status: nx[0] }); }, 'primary');
      if (o.payment_status === 'pay_at_counter') btn('MARK PAID', function () { upd(o, { payment_status: 'paid', paid_at: new Date().toISOString() }); });
      if (o.status !== 'cancelled' && o.status !== 'completed') btn('CANCEL', function () { if (confirmBox('Cancel order ' + o.ref + '?' + (o.payment_status === 'paid' && o.payment_method === 'online' ? ' It was paid online — refund it in Maya Business Manager.' : ''))) upd(o, { status: 'cancelled' }); }, 'ghost');
      box.appendChild(card);
    });
  }
  function confirmBox(msg) { return window.confirm(msg); }
  function upd(o, patch) {
    sb.from('orders').update(patch).eq('id', o.id).select().single().then(function (r) {
      if (r.error) return toast('Could not update: ' + r.error.message, true);
      orders = orders.map(function (x) { return x.id === o.id ? r.data : x; }); drawOrders();
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('.fbtn'), function (b) {
    b.addEventListener('click', function () { filter = b.dataset.f; Array.prototype.forEach.call(document.querySelectorAll('.fbtn'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); loadOrders(); });
  });
  function subscribe() {
    if (channel) return;
    channel = sb.channel('orders-live').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, function () { loadOrders(); }).subscribe();
    setInterval(loadOrders, 20000);
  }
  var actx = null;
  function chime() {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.18].forEach(function (t, i) { var o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = i ? 1046 : 784; o.connect(g); g.connect(actx.destination); g.gain.setValueAtTime(0.0001, actx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.25, actx.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + t + 0.35); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.4); });
    } catch (e) {}
    document.title = '● New order — Back office';
    setTimeout(function () { document.title = 'The Brew Box — Back office'; }, 8000);
  }

  /* ---------- menu & prices ---------- */
  var CATS = ['Coffee', 'Non-Coffee', 'Seasonal', 'Freeze', 'Refreshers', 'Food', 'Pasta', 'Desserts', 'Pastries'];
  function loadProducts() {
    sb.from('products').select('*').order('sort').then(function (r) { if (r.error) return toast(r.error.message, true); products = r.data; drawProducts(); });
  }
  function drawProducts() {
    var box = $('products'); box.innerHTML = '';
    var qv = ($('p-search').value || '').toLowerCase();
    products.filter(function (p) { return !qv || (p.name + ' ' + p.category).toLowerCase().indexOf(qv) > -1; }).forEach(function (p) { box.appendChild(productRow(p)); });
  }
  $('p-search').addEventListener('input', drawProducts);
  function productRow(p) {
    var el = document.createElement('details'); el.className = 'prow';
    var price = (p.sizes || []).length ? (p.sizes.length > 1 ? 'From ' : '') + T.peso(Math.min.apply(null, p.sizes.map(function (z) { return z.price; }))) : 'No price';
    el.innerHTML = '<summary><span style="flex:1;min-width:0"><strong>' + esc(p.name) + '</strong> <span style="color:#6B5A45;font-size:13px">· ' + esc(p.category) + '</span></span><span style="font-size:14px">' + price + '</span><label class="switch" title="Available" onclick="event.stopPropagation()"><input type="checkbox" class="avail"' + (p.available ? ' checked' : '') + '><span>' + (p.available ? 'On menu' : 'Sold out') + '</span></label></summary>' +
      '<div class="pedit">' +
      '<div class="grid2"><div class="field"><label>Name</label><input class="f-name" maxlength="60" value="' + esc(p.name) + '"></div>' +
      '<div class="field"><label>Category</label><select class="f-cat">' + CATS.map(function (c) { return '<option' + (c === p.category ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="field"><label>Description</label><input class="f-desc" maxlength="120" value="' + esc(p.description) + '"></div>' +
      '<div class="grid2"><div class="field"><label>Badge (optional, e.g. SIGNATURE)</label><input class="f-tag" maxlength="30" value="' + esc(p.tag) + '"></div>' +
      '<div class="field"><label>Flavors (comma-separated, optional)</label><input class="f-flav" value="' + esc((p.flavors || []).join(', ')) + '"></div></div>' +
      '<div class="field"><label>Sizes &amp; prices (₱)</label><div class="sizes"></div><button type="button" class="abtn ghost addsize" style="align-self:flex-start">+ ADD SIZE</button></div>' +
      '<div class="grid2"><div class="field"><label>Menu order (lower shows first)</label><input class="f-sort" type="number" value="' + (p.sort || 0) + '"></div>' +
      '<label style="display:flex;align-items:center;gap:10px;padding-top:24px"><input type="checkbox" class="f-freeze"' + (p.is_freeze ? ' checked' : '') + '> Offer “coffee-based +₱80”</label></div>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="abtn primary save">SAVE CHANGES</button><button type="button" class="abtn ghost del" style="margin-left:auto;color:#8A2A14">DELETE</button></div></div>';
    var sizes = el.querySelector('.sizes');
    function sizeRow(z) {
      var r = document.createElement('div'); r.className = 'srow';
      r.innerHTML = '<input class="s-label" placeholder="Label e.g. Iced 16 oz" value="' + esc(z.label || '') + '"><input class="s-price" type="number" min="0" step="1" placeholder="Price" value="' + (z.price != null ? z.price : '') + '"><button type="button" class="abtn ghost" aria-label="Remove size">✕</button>';
      if (z.slug) r.dataset.slug = z.slug;
      r.querySelector('button').addEventListener('click', function () { r.remove(); });
      sizes.appendChild(r);
    }
    (p.sizes || []).forEach(sizeRow);
    el.querySelector('.addsize').addEventListener('click', function () { sizeRow({ label: (p.sizes || []).length ? '' : 'Regular' }); });
    el.querySelector('.avail').addEventListener('change', function () {
      var v = this.checked, lab = this.nextElementSibling;
      sb.from('products').update({ available: v }).eq('id', p.id).select().single().then(function (r) {
        if (r.error) return toast(r.error.message, true);
        p.available = v; lab.textContent = v ? 'On menu' : 'Sold out'; toast(p.name + (v ? ' is back on the menu.' : ' marked sold out.'));
      });
    });
    el.querySelector('.save').addEventListener('click', function () {
      var sz = [], bad = false;
      Array.prototype.forEach.call(sizes.children, function (r) {
        var l = r.querySelector('.s-label').value.trim(), pr = parseInt(r.querySelector('.s-price').value, 10);
        if (!l && !r.querySelector('.s-price').value) return;
        if (!l || !(pr > 0)) bad = true;
        var z = { label: l, price: pr }; if (r.dataset.slug) z.slug = r.dataset.slug; sz.push(z);
      });
      if (bad) return toast('Every size needs a label and a price above ₱0.', true);
      var fl = el.querySelector('.f-flav').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      var patch = { name: el.querySelector('.f-name').value.trim(), category: el.querySelector('.f-cat').value, description: el.querySelector('.f-desc').value.trim(), tag: el.querySelector('.f-tag').value.trim().toUpperCase(), flavors: fl.length ? fl : null, sizes: sz, sort: parseInt(el.querySelector('.f-sort').value, 10) || 0, is_freeze: el.querySelector('.f-freeze').checked };
      if (!patch.name) return toast('Name can’t be empty.', true);
      sb.from('products').update(patch).eq('id', p.id).select().single().then(function (r) {
        if (r.error) return toast(r.error.message, true);
        Object.assign(p, r.data); toast('Saved. The website menu shows it now.'); drawProducts();
      });
    });
    el.querySelector('.del').addEventListener('click', function () {
      if (!confirmBox('Delete ' + p.name + ' from the menu? (To hide it for today, use the Sold out switch instead.)')) return;
      sb.from('products').delete().eq('id', p.id).then(function (r) { if (r.error) return toast(r.error.message, true); products = products.filter(function (x) { return x.id !== p.id; }); drawProducts(); toast('Deleted.'); });
    });
    return el;
  }
  $('p-add').addEventListener('click', function () {
    var name = window.prompt('New item name?'); if (!name) return;
    var id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString(36).slice(-3);
    sb.from('products').insert({ id: id, name: name.trim(), category: 'Coffee', sizes: [], available: false, sort: (products.length + 1) * 10, media: {} }).select().single().then(function (r) {
      if (r.error) return toast(r.error.message, true);
      products.push(r.data); drawProducts(); toast('Added as “Sold out”. Set its category and prices, then switch it on.');
    });
  });

  /* ---------- store settings ---------- */
  var SETS = ['ordering_open', 'dine_in', 'take_out', 'accept_online', 'accept_cash'];
  function loadSettings() {
    sb.from('store_settings').select('*').eq('id', 1).single().then(function (r) {
      if (r.error) return toast(r.error.message, true);
      SETS.forEach(function (k) { $('s-' + k).checked = !!r.data[k]; });
      $('s-announcement').value = r.data.announcement || '';
    });
  }
  $('settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var patch = { announcement: $('s-announcement').value.trim().slice(0, 200) };
    SETS.forEach(function (k) { patch[k] = $('s-' + k).checked; });
    sb.from('store_settings').update(patch).eq('id', 1).select().single().then(function (r) {
      if (r.error) { toast(r.error.message.replace(/^.*?: /, ''), true); loadSettings(); return; }
      toast('Store settings saved.');
    });
  });

  /* ---------- payments ---------- */
  function api(action, extra) {
    return sb.auth.getSession().then(function (s) {
      return fetch(T.fn('admin-api'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) })
        .then(function (r) { return r.json(); });
    });
  }
  function drawPayment(d) {
    if (d.error) return toast(d.error, true);
    var prod = d.env === 'production';
    $('pay-env-' + (prod ? 'prod' : 'sand')).checked = true;
    $('pay-pk').value = d.public_key || '';
    $('pay-sk').value = ''; $('pay-sk').placeholder = d.has_secret ? 'Saved: ' + d.secret_key_masked + ' — leave blank to keep' : 'sk-…';
    $('pay-mode').textContent = prod ? 'LIVE — real payments' : 'TEST MODE — sandbox, no real money';
    $('pay-mode').className = 'pill ' + (prod ? 'ok' : 'wait');
    $('pay-shared').hidden = !d.shared_test_keys;
    $('pay-webhook').textContent = d.webhook_url;
    $('pay-wh-status').textContent = d.webhook_registered_at ? 'Registered ' + new Date(d.webhook_registered_at).toLocaleString('en-PH') : 'Not registered yet';
  }
  function loadPayment() { api('get_payment').then(drawPayment); }
  $('pay-env-prod').addEventListener('change', function () {
    if ($('pay-env-prod').checked && $('pay-pk').value.indexOf('pk-Z0OSzLvIcOI2') === 0) {
      $('pay-pk').value = ''; $('pay-sk').placeholder = 'Paste your LIVE secret key (sk-…)';
      $('pay-result').textContent = 'Paste your own LIVE public and secret keys from Maya Business Manager — the shared test keys can’t take real payments.';
      $('pay-pk').focus();
    }
  });
  $('pay-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var env = $('pay-env-prod').checked ? 'production' : 'sandbox';
    if (env === 'production' && !window.confirm('Switch to LIVE payments? Customers will be charged real money once you turn on “Accept online payment” in Store settings.')) return;
    api('save_payment', { env: env, public_key: $('pay-pk').value.trim(), secret_key: $('pay-sk').value.trim() }).then(function (d) {
      if (d.error) return toast(d.error, true);
      drawPayment(d); toast('Payment settings saved.'); loadSettings();
    });
  });
  $('pay-test').addEventListener('click', function () {
    $('pay-result').textContent = 'Checking with Maya…';
    api('test_payment').then(function (d) {
      $('pay-result').textContent = d.error ? d.error : 'Mode: ' + (d.env === 'production' ? 'LIVE' : 'Sandbox') + ' · Public key: ' + d.public_key + ' · Secret key: ' + d.secret_key + (d.hint ? ' — ' + d.hint : '');
    });
  });
  $('pay-wh').addEventListener('click', function () {
    $('pay-result').textContent = 'Registering with Maya…';
    api('register_webhooks').then(function (d) {
      if (d.error) { $('pay-result').textContent = d.error; return; }
      $('pay-result').textContent = Object.keys(d.results).map(function (k) { return k + ': ' + d.results[k]; }).join(' · ');
      loadPayment();
    });
  });

  boot();
})();
