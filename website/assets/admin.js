/* The Brew Box — back office */
(function () {
  'use strict';
  var T = window.TBB;
  // Read the reset link's marks before the sign-in library tidies the address bar.
  var RECOVERY = /(^|[#&?])type=recovery(&|$)/.test(location.hash + '&' + location.search.replace(/^\?/, ''));
  var LINK_ERR = /(^|[#&])error_code=([^&]+)/.exec(location.hash);
  var sb = window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg, bad) { var t = $('toast'); t.textContent = msg; t.style.background = bad ? '#8A2A14' : '#182D09'; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(function () { t.hidden = true; }, 3500); }
  function show(id) { ['v-login', 'v-pass', 'v-forgot', 'v-reset', 'v-app'].forEach(function (v) { $(v).hidden = v !== id; }); }
  var me = null, orders = [], products = [], filter = 'today', channel = null, knownIds = {};

  /* ---------- auth ---------- */
  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    unlockAlerts(); // the login tap itself turns on order sounds, phone alerts and keep-screen-awake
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
  /* ---------- forgot password ---------- */
  function clearHash() { if (location.hash) history.replaceState(null, '', location.pathname + location.search); }
  $('forgot-link').addEventListener('click', function () {
    $('forgot-email').value = $('login-email').value.trim(); $('forgot-err').hidden = true; $('forgot-ok').hidden = true;
    show('v-forgot'); $('forgot-email').focus();
  });
  $('forgot-back').addEventListener('click', function () { show('v-login'); });
  $('forgot-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var email = $('forgot-email').value.trim(), btn = $('forgot-btn');
    $('forgot-err').hidden = true; $('forgot-ok').hidden = true;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $('forgot-err').textContent = 'Type the email you sign in with.'; $('forgot-err').hidden = false; return; }
    btn.disabled = true;
    sb.auth.resetPasswordForEmail(email, { redirectTo: 'https://thebrewbox.onrender.com/admin.html' }).then(function (r) {
      if (r.error && /security purposes|rate limit|too many/i.test(r.error.message)) {
        btn.disabled = false; $('forgot-err').textContent = 'Too many tries. Wait a minute, then try again.'; $('forgot-err').hidden = false; return;
      }
      if (r.error && !/not found|user/i.test(r.error.message)) {
        btn.disabled = false; $('forgot-err').textContent = 'We couldn’t send the link just now. Try again in a minute.'; $('forgot-err').hidden = false; return;
      }
      // Same answer whether or not the email has a login, so nobody can test emails here.
      $('forgot-ok').textContent = 'If ' + email + ' has a back-office login, a reset link is on its way. Check your inbox and spam folder. The link works once.';
      $('forgot-ok').hidden = false;
      setTimeout(function () { btn.disabled = false; }, 60000);
    });
  });
  sb.auth.onAuthStateChange(function (event) {
    if (event === 'PASSWORD_RECOVERY') { RECOVERY = true; clearHash(); show('v-reset'); }
  });
  $('reset-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var a = $('reset-new').value, b = $('reset-new2').value, btn = $('reset-btn');
    $('reset-err').hidden = true;
    if (a.length < 10) { $('reset-err').textContent = 'Use at least 10 characters.'; $('reset-err').hidden = false; return; }
    if (a !== b) { $('reset-err').textContent = 'The two passwords don’t match.'; $('reset-err').hidden = false; return; }
    btn.disabled = true;
    sb.auth.updateUser({ password: a }).then(function (r) {
      btn.disabled = false;
      if (r.error) {
        $('reset-err').textContent = /session|expired|jwt/i.test(r.error.message) ? 'This reset link has expired. Go back and ask for a new one.' : r.error.message;
        $('reset-err').hidden = false; return;
      }
      RECOVERY = false; $('reset-new').value = ''; $('reset-new2').value = '';
      var uid = r.data && r.data.user ? r.data.user.id : null;
      var done = function () { toast('New password saved. You’re signed in.'); boot(); };
      if (!uid) return done();
      sb.from('admins').update({ must_change_password: false }).eq('user_id', uid).then(done, done);
    });
  });

  Array.prototype.forEach.call(document.querySelectorAll('.signout'), function (b) { b.addEventListener('click', function () { sb.auth.signOut({ scope: 'local' }).then(function () { location.reload(); }); }); });

  function boot() {
    sb.auth.getSession().then(function (s) {
      var session = s.data.session;
      if (LINK_ERR && !session) {
        LINK_ERR = null; clearHash(); show('v-login');
        $('login-err').textContent = 'That reset link has expired or was already used. Tap “Forgot password?” for a new one.'; $('login-err').hidden = false; return;
      }
      if (!session) return show('v-login');
      if (RECOVERY) { clearHash(); return show('v-reset'); }
      me = session.user;
      sb.from('admins').select('*').eq('user_id', me.id).maybeSingle().then(function (r) {
        if (!r.data) { show('v-login'); $('login-err').textContent = 'This account has no back-office access.'; $('login-err').hidden = false; sb.auth.signOut({ scope: 'local' }); return; }
        if (r.data.active === false) { show('v-login'); $('login-err').textContent = 'This login has been switched off by the owner.'; $('login-err').hidden = false; sb.auth.signOut({ scope: 'local' }); return; }
        if (r.data.role === 'rider') { location.replace('rider.html'); return; } // riders use their own portal
        if (r.data.role === 'purchaser') { location.replace('purchasing.html'); return; } // purchasers too
        if (r.data.must_change_password) return show('v-pass');
        acct = r.data;
        $('me-email').textContent = me.email; $('me-email-2').textContent = me.email;
        $('me-role').textContent = acct.role === 'owner' ? 'Owner (full access)' : (ROLE_NAME[acct.role] || 'Staff') + ' · ' + (acct.perms || []).map(function (k) { return AREAS[k] ? AREAS[k][0] : k; }).join(', ');
        applyAccess();
        show('v-app'); tab(location.hash.replace('#', '') || firstTab());
        if (can('orders') || can('backdate')) { loadOrders(); subscribe(); if (can('orders')) { subscribeMsgs(); setTimeout(soundCheck, 500); } } if (can('customers')) catWatch();
        loadProducts(); loadSettings(); mtLoad(); ctLoad(); alInit();
        if (isOwner()) { loadPayment(); loadTeam(); api('get_email').then(emailView).catch(function () {}); api('get_sms').then(smsView).catch(function () {}); }
        if (can('customers') || can('exports')) loadClub();
        if ((can('customers') || can('support')) && window.TBBSupport) window.TBBSupport.badge();
        if (window.TBBCRM) window.TBBCRM.init();
      });
    });
  }

  /* ---------- access ---------- */
  var acct = null;
  var AREAS = {
    orders: ['Live orders', 'See orders, update status, mark paid'],
    backdate: ['Past orders', 'Add backdated orders with the calendar'],
    menu: ['Menu & prices', 'Edit products, prices, sold-out'],
    customers: ['Customers & points', 'Members, points, store visits, points rules'],
    store: ['Store settings', 'Ordering on/off, dine-in, take-out, payment options'],
    exports: ['CSV exports', 'Download orders and customers'],
    purchasing: ['Commissary buying', 'Purchase requests, suppliers and items (purchasing page)'],
    purchase_approve: ['Approve purchases', 'Approve or reject purchase requests (Operations Manager)'],
    purchase_team: ['Purchasing team lead', 'Add purchaser logins and switch Buy / Approve for others (purchasing page → TEAM)'],
    sms: ['CRM texts & campaigns', 'Automatic texts, seasonal campaigns, text costs (only the Owner turns texts on or live)'],
    insights: ['CRM customer insights', 'Sales, habits, favourites, pipeline, forecast and charts'],
    data_feeds: ['CRM data emails', 'Schedule customer data emails for AI tools, download files'],
    support: ['Help requests & calls', 'Answer help requests, text replies, take in-app calls'],
    void: ['Void transactions', 'Void or un-void an order (marks it VOIDED and takes it out of sales; never refunds money). The Owner always can.']
  };
  var ROLE_NAME = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', marketing: 'Marketing', custom: 'Custom', rider: 'Rider', purchaser: 'Purchaser' };
  var PRESETS = { manager: ['orders', 'backdate', 'menu', 'store', 'customers', 'exports'], cashier: ['orders'], marketing: ['customers', 'exports'], purchaser: ['purchasing'], custom: [] };
  function isOwner() { return !!acct && acct.role === 'owner'; }
  function can(p) { return isOwner() || (!!acct && (acct.perms || []).indexOf(p) >= 0); }
  var TABNEED = { training: function () { return !!acct; }, wallet: function () { return can('customers'); }, orders: function () { return can('orders') || can('backdate'); }, reports: function () { return can('orders') || can('exports') || can('void'); }, customers: function () { return can('customers') || can('exports'); }, menu: function () { return can('menu'); }, store: function () { return can('store'); }, support: function () { return can('customers') || can('support'); }, crm: function () { return can('sms') || can('insights') || can('data_feeds'); }, delivery: function () { return can('orders'); }, catering: function () { return can('customers') || can('store'); }, promos: function () { return can('customers') || isOwner(); }, settle: function () { return isOwner() || can('exports'); }, payments: isOwner, team: isOwner, strategy: isOwner, ads: isOwner, activity: isOwner, account: function () { return true; } };
  function allowed(name) { return TABNEED[name] ? TABNEED[name]() : false; }
  function firstTab() { var order = ['orders', 'reports', 'delivery', 'customers', 'crm', 'catering', 'support', 'menu', 'store', 'settle', 'payments', 'team', 'wallet', 'activity', 'account']; for (var i = 0; i < order.length; i++) if (allowed(order[i])) return order[i]; return 'account'; }
  function applyAccess() {
    Array.prototype.forEach.call(document.querySelectorAll('.tabbtn'), function (b) { b.hidden = !allowed(b.dataset.tab); });
    var hide = function (id, yes) { var el = $(id); if (el) el.hidden = !!yes; };
    hide('past-open', !can('backdate')); hide('o-export', !can('exports')); hide('c-export', !can('exports'));
    document.body.classList.toggle('no-orders-edit', !can('orders'));
    document.body.classList.toggle('no-cust-edit', !can('customers'));
  }

  /* ---------- tabs ---------- */
  function tab(name) {
    if (!$('t-' + name) || !allowed(name)) name = firstTab();
    Array.prototype.forEach.call(document.querySelectorAll('.tabpanel'), function (p) { p.hidden = p.id !== 't-' + name; });
    Array.prototype.forEach.call(document.querySelectorAll('.tabbtn'), function (b) { b.setAttribute('aria-current', String(b.dataset.tab === name)); });
    history.replaceState(null, '', '#' + name);
    if (name === 'support' && window.TBBSupport) window.TBBSupport.load();
    if (name === 'crm' && window.TBBCRM) window.TBBCRM.open();
    if (name === 'activity' && window.TBBActivity) window.TBBActivity.open();
    if (name === 'strategy' && window.TBBStrategy) window.TBBStrategy.open();
    if (name === 'ads' && window.TBBAds) window.TBBAds.open();
    if (name === 'reports' && window.TBBReports) window.TBBReports.open();
    if (name === 'wallet' && window.TBBWallet) window.TBBWallet.open();
    if (name === 'training' && window.TBBTraining) window.TBBTraining.open();
    if (name === 'catering') catLoad();
    if (name === 'promos') pmLoad();
    if (name === 'delivery') dLoad();
    if (name === 'store' && pinMap) setTimeout(function () { pinMap.invalidateSize(); if (pinMarker) pinMap.setView(pinMarker.getLatLng(), 17); }, 80);
    if (name === 'settle' && !stLoaded) { stLoaded = true; stQuick('7'); }
  }
  Array.prototype.forEach.call(document.querySelectorAll('.tabbtn'), function (b) { b.addEventListener('click', function () { tab(b.dataset.tab); }); });


  /* ---------- keep the tablet signed in ----------
     After the tablet sleeps, Android/Huawei pause timers, the sign-in token runs out and the app asks the
     database as a guest ("permission denied for table orders"). Renew the sign-in quietly and try again;
     only if it can't be renewed, show the sign-in screen once instead of a red error every 20 seconds. */
  var healing = null;
  function authErr(e) { return !!e && /permission denied|jwt|token|not authenticated|401|PGRST30/i.test((e.message || '') + ' ' + (e.code || '')); }
  function heal() {
    if (healing) return healing;
    healing = sb.auth.getSession().then(function (r) {
      var s = r.data && r.data.session;
      if (s && s.expires_at && s.expires_at * 1000 > Date.now() + 30000) return true;
      return sb.auth.refreshSession().then(function (x) { return !!(x.data && x.data.session); });
    }).catch(function () { return false; }).then(function (ok) { healing = null; return ok; });
    return healing;
  }
  function signedOutQuietly() {
    show('v-login');
    $('login-err').textContent = 'You were signed out because the tablet was asleep for a long time. Sign in again — your orders are safe.';
    $('login-err').hidden = false;
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !me) return;
    try { sb.auth.startAutoRefresh(); } catch (e) {}
    heal().then(function (ok) { if (ok) { try { loadOrders(); } catch (e) {} } else signedOutQuietly(); });
  });
  window.addEventListener('online', function () { if (me) heal().then(function (ok) { if (ok) try { loadOrders(); } catch (e) {} }); });
  /* ---------- orders ---------- */
  var PAYTXT = { paid: 'PAID', pending: 'AWAITING PAYMENT', pay_at_counter: 'PAY AT COUNTER', failed: 'PAYMENT FAILED', expired: 'EXPIRED', cancelled: 'PAYMENT CANCELLED', refunded: 'REFUNDED' };
  var PAYTONE = { paid: 'ok', pay_at_counter: 'wait', pending: 'wait' };
  var NEXT = { new: ['preparing', 'START PREPARING'], preparing: ['ready', 'MARK READY'], ready: ['completed', 'COMPLETE'] };
  // A sale = paid, not cancelled, not voided, not a test. Cancelled and voided orders never count in Paid today or sales, archived or not.
  function isSale(o) { return o.payment_status === 'paid' && o.status !== 'cancelled' && !o.voided_at && !o.is_test; }
  var knownBack = {};
  function startOfToday() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }
  function loadOrders() {
    var q = sb.from('orders').select('*').order('created_at', { ascending: false }).limit(200);
    if (filter === 'today') q = q.gte('created_at', startOfToday());
    if (filter === 'completed') q = q.eq('status', 'completed').is('voided_at', null);
    if (filter === 'voided') q = q.not('voided_at', 'is', null);
    if (filter === 'day' && $('o-day').value) { var d0 = new Date($('o-day').value + 'T00:00:00'); q = q.gte('created_at', d0.toISOString()).lt('created_at', new Date(d0.getTime() + 864e5).toISOString()); }
    q.then(function (r) {
      if (r.error) {
        if (authErr(r.error)) { if (!loadOrders.retry) { loadOrders.retry = 1; heal().then(function (ok) { if (ok) loadOrders(); else signedOutQuietly(); }); } else { loadOrders.retry = 0; signedOutQuietly(); } return; }
        if (!loadOrders.lastErr || Date.now() - loadOrders.lastErr > 120000) { loadOrders.lastErr = Date.now(); toast('Orders didn’t refresh (' + r.error.message + '). Trying again…', true); }
        return;
      }
      loadOrders.retry = 0;
      var fresh = r.data.filter(function (o) { return !knownIds[o.id] && o.entry_source !== 'backdated'; });
      if (Object.keys(knownIds).length && fresh.length) newOrderAlarm(fresh);
      r.data.forEach(function (o) {
        if (knownIds[o.id] && knownIds[o.id] !== 'cancelled' && o.status === 'cancelled' && o.cancelled_by === 'customer') {
          ringMessage(); toast('❌ ' + (o.customer_name || 'Customer') + ' cancelled ' + o.ref + (o.cancel_reason ? ' — ' + o.cancel_reason : '') + '. Stop making it.', true);
          sysNote('❌ Order ' + o.ref + ' cancelled', (o.customer_name || '') + (o.cancel_reason ? ' · ' + o.cancel_reason : ''), 'cxl-' + o.ref);
        }
        if (knownIds[o.id] && o.backout_at && knownBack[o.id] !== o.backout_at && Date.now() - Date.parse(o.backout_at) < 600000) { ringMessage(); toast('⚠ ' + (o.backout_rider || 'The rider') + ' backed out of ' + o.ref + '. ' + (o.backout_reason || ''), true); sysNote('⚠ Rider backed out · ' + o.ref, o.backout_reason || '', 'backout-' + o.ref); }
        knownBack[o.id] = o.backout_at;
        knownIds[o.id] = o.status;
      });
      orders = r.data; drawOrders(); loadMsgs(); silenceIfDone();
      if (window.TBBKds) try { window.TBBKds.orders(orders); } catch (e) {}
      if (orders.some(function (x) { return x.order_type === 'delivery'; })) { loadRiders().then(function () { loadTracks().then(function () { drawOrders(); if (!$('t-delivery').hidden) dDraw(); }); }); dWatch(); }
    });
  }
  var PW = { cash: 'CASH', gcash: 'GCASH', maya: 'MAYA', qrph: 'QR PH', card: 'CARD', debit_card: 'DEBIT CARD', credit_card: 'CREDIT CARD', other: 'OTHER' };
  function payWith(o) { if (o.paid_with) return PW[o.paid_with] || o.paid_with.toUpperCase(); if (o.payment_method === 'online') return o.gateway === 'xendit' ? 'GCASH' : o.gateway === 'hitpay' ? 'HITPAY' : o.gateway === 'paymongo' ? 'PAYMONGO' : 'MAYA'; return ''; }
  var drawPending = false;
  function drawOrders() {
    var ae = document.activeElement;
    if (ae && ae.closest && ae.closest('.ochat') && ae.value) { if (!drawPending) { drawPending = true; ae.addEventListener('blur', function () { drawPending = false; setTimeout(drawOrders, 150); }, { once: true }); } return; }
    var list = orders.filter(function (o) {
      if (filter === 'voided') return !!o.voided_at;
      if (o.voided_at) return false; // voided orders live only in the Voided tab
      if (filter === 'archived') return !!o.archived_at;
      if (o.archived_at) return false;
      if (filter === 'today') return o.status !== 'completed' && o.status !== 'cancelled' && !o.voided_at;
      if (filter === 'cancelled') return o.status === 'cancelled';
      if (filter === 'completed') return o.status === 'completed';
      if (filter === 'active') return ['new', 'preparing', 'ready'].indexOf(o.status) > -1 && o.payment_status !== 'failed' && o.payment_status !== 'expired' && o.payment_status !== 'cancelled';
      if (filter === 'unpaid') return ['paid', 'refunded'].indexOf(o.payment_status) < 0 && o.status !== 'cancelled';
      return true;
    });
    if (filter === 'completed') list.sort(function (a, b) { return String(b.delivered_at || b.updated_at || b.created_at || '').localeCompare(String(a.delivered_at || a.updated_at || a.created_at || '')); });
    if (filter === 'voided') list.sort(function (a, b) { return String(b.voided_at).localeCompare(String(a.voided_at)); });
    if (filter === 'cancelled') list.sort(function (a, b) { return String(b.cancelled_at || b.updated_at || '').localeCompare(String(a.cancelled_at || a.updated_at || '')); });
    var arch = list.filter(archivable);
    $('o-archive-all').hidden = !((filter === 'unpaid' || filter === 'cancelled') && arch.length && can('orders'));
    $('o-archive-all').textContent = '🗄 ARCHIVE ALL ' + arch.length + (filter === 'unpaid' ? ' UNPAID' : ' CANCELLED');
    $('o-archive-all').onclick = function () { if (confirmBox('Archive ' + arch.length + ' order' + (arch.length > 1 ? 's' : '') + '? They leave this list but stay saved under Archived, in exports and in customer history.')) archive(arch, true); };
    var vb = document.querySelector('[data-f="voided"].fbtn'); if (vb) vb.hidden = !isOwner();
    $('orders-hint').textContent = filter === 'voided' ? list.length + ' voided order' + (list.length === 1 ? '' : 's') + ' · ' + T.peso(list.reduce(function (t, o) { return t + o.total; }, 0)) + ' in total, not counted in sales. They’re locked. Un-voiding needs your password.' : filter === 'unpaid' ? 'Orders not paid yet. Today’s open orders can’t be archived until they’re finished or cancelled.' : filter === 'archived' ? 'Archived orders are kept for records and customer insights. Unarchive to bring one back.' : filter === 'today' ? 'Open orders today. Completed, cancelled and voided orders move off this list — find them under Completed, Cancelled orders or Voided.' : filter === 'cancelled' ? 'Cancelled orders, newest first, with who cancelled and why.' : filter === 'completed' ? 'Completed orders, newest first. Pick a day on the calendar to see an older day.' : '';
    var paid = orders.filter(function (o) { return isSale(o) && o.created_at >= startOfToday(); });
    $('k-today').textContent = orders.filter(function (o) { return o.created_at >= startOfToday() && !o.is_test && !o.voided_at; }).length;
    $('k-sales').textContent = T.peso(paid.reduce(function (t, o) { return t + o.total; }, 0));
    $('k-active').textContent = orders.filter(function (o) { return !o.voided_at && ['new', 'preparing', 'ready'].indexOf(o.status) > -1 && ['paid', 'pay_at_counter'].indexOf(o.payment_status) > -1; }).length;
    var box = $('orders'); box.innerHTML = '';
    $('orders-empty').hidden = list.length > 0;
    list.forEach(function (o) {
      var d = new Date(o.created_at), time = d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + (filter !== 'today' ? ' · ' + d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '');
      var tone = o.status === 'cancelled' ? 'bad' : PAYTONE[o.payment_status] || 'bad';
      var nx = NEXT[o.status];
      var canWork = ['paid', 'pay_at_counter'].indexOf(o.payment_status) > -1 && !o.voided_at;
      var card = document.createElement('article'); card.className = 'ocard' + (o.status === 'new' && canWork ? ' isnew' : '');
      card.innerHTML =
        (o.status === 'new' && canWork ? '<div class="onew">🔔 NEW ORDER</div>' : '') +
        '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:baseline"><span style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><strong class="oref" style="font-size:18px;letter-spacing:.03em">' + esc(o.ref) + '</strong><span class="otype ' + (o.order_type === 'dine_in' ? 'dine">🍽 DINE-IN' + (o.table_no ? ' · TABLE ' + esc(o.table_no) : '') : o.order_type === 'delivery' ? 'deliv">🛵 DELIVERY' : 'take">🥡 TAKE-OUT') + '</span></span><span style="color:#6B5A45;font-size:13px">' + time + '</span></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><span class="pill ' + tone + '">' + (o.status === 'cancelled' && o.payment_status === 'paid' ? 'PAID, THEN CANCELLED' : (o.pay_ref || o.paid_with === 'qrph') && o.payment_status === 'pay_at_counter' ? 'CHECK QR PAYMENT' : PAYTXT[o.payment_status] || o.payment_status) + '</span><span class="pill st-' + o.status + '">' + o.status.toUpperCase() + '</span>' + (o.is_test ? '<span class="pill bad">TEST</span>' : '') + (payWith(o) ? '<span class="pill">' + payWith(o) + '</span>' : '') + (o.entry_source === 'backdated' ? '<span class="pill wait">PAST ENTRY</span>' : '') + (o.parent_ref ? '<span class="pill batch">BATCH ' + esc(o.batch_no || 2) + ' OF ' + esc(o.parent_ref) + '</span>' : '') + batchKids(o) + (o.archived_at ? '<span class="pill">ARCHIVED</span>' : '') + (o.voided_at ? '<span class="pill bad">VOIDED</span>' : '') + '</div>' +
        '<div style="font-size:15px"><strong>' + esc(o.customer_name) + '</strong> · <a href="tel:' + esc(o.phone) + '">' + esc(o.phone) + '</a></div>' +
        '<div class="oitems">' + (o.items || []).map(function (l) { var m = l.kind === 'container' ? (l.source === 'team' ? 'added by ' + (l.by || 'team') : 'take-out container') : [l.size, l.bean, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(' · '); var cont = l.kind === 'container'; if (cont) l = Object.assign({}, l, { name: '📦 ' + l.name }); return '<div class="oline' + (cont ? ' cont' : '') + '"><span class="oq">' + esc(l.qty) + '×</span><span class="on">' + esc(l.name) + (m ? '<small>' + esc(m) + '</small>' : '') + '</span><span class="op">' + T.peso(l.total) + '</span></div>'; }).join('') + '</div>' +
        (o.maya_error && o.payment_status !== 'paid' ? '<div style="font-size:13px;background:#F3D9D2;color:#8A2A14;border-radius:10px;padding:8px 10px">' + (o.gateway === 'xendit' ? '' : 'Maya: ') + esc(o.maya_error) + '</div>' : '') +
        (o.cash_tendered && o.payment_status === 'pay_at_counter' && !o.pay_ref ? '<div style="font-size:14px;background:#FFF4D6;color:#6A4A00;border-radius:10px;padding:8px 10px;font-weight:700">💵 Customer pays with ' + T.peso(o.cash_tendered) + (o.cash_tendered > o.total ? ' — prepare ' + T.peso(o.cash_tendered - o.total) + ' change' + (o.order_type === 'delivery' ? ' for the rider' : '') : ' (exact amount)') + '</div>' : '') +
        (o.pay_ref ? '<div style="font-size:14px;background:#E3EEFF;color:#0A4DB8;border-radius:10px;padding:8px 10px">QR payment ref: <strong>' + esc(o.pay_ref) + '</strong>' + (o.payment_status === 'pay_at_counter' ? ' · check it in your Maya app, then MARK PAID' : '') + '</div>' : '') +
        (o.status === 'cancelled' ? '<div class="cxl"><strong>Cancelled by ' + (o.cancelled_by === 'customer' ? 'the customer' : 'the store') + '</strong>' + (o.cancelled_at ? ' · ' + new Date(o.cancelled_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '') + (o.cancel_reason ? '<br>Reason: ' + esc(o.cancel_reason) : '') + '<br>Not counted in Paid today or sales.' + (o.payment_status === 'paid' && !o.is_test ? ' Money was received for this order, so refund the customer' + (o.payment_method === 'online' ? ' in ' + gwName(o) : '') + ' if you haven’t yet.' : '') + '</div>' : '') +
        (o.voided_at ? '<div class="cxl"><strong>Voided by ' + esc(o.voided_by_name || 'admin') + '</strong> · ' + new Date(o.voided_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + (o.void_reason ? '<br>Reason: ' + esc(o.void_reason) : '') + '<br>Not counted in Paid today or sales. Locked. Un-voiding needs the Owner’s password.</div>' : '') +
        (o.receipt_path ? '<button type="button" class="orcpt" data-rcpt="' + esc(o.ref) + '" style="all:unset;cursor:pointer;display:flex;gap:10px;align-items:center;background:#E3EEFF;color:#0A4DB8;border-radius:10px;padding:8px 10px;font-size:13.5px"><img alt="Customer payment receipt" data-rp="' + esc(o.receipt_path) + '" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width:56px;height:72px;object-fit:cover;border-radius:8px;background:#C9D9F2;flex:none"><span><strong>🧾 Customer receipt</strong><br>' + (o.receipt_uploaded_at ? 'Sent ' + new Date(o.receipt_uploaded_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + ' · ' : '') + 'tap to view' + (o.payment_status === 'pay_at_counter' ? ', check it matches your Maya app, then MARK PAID' : '') + '</span></button>' : '') +
        (o.order_type === 'delivery' ? dBox(o) : '') +
        (o.notes ? '<div class="onote">📝 Note: ' + esc(o.notes) + '</div>' : '') +
        '<div style="display:flex;justify-content:space-between;font-weight:700;font-size:17px"><span>Total</span><span>' + T.peso(o.total) + '</span></div>' +
        (o.converted_at ? '<div style="font-size:13px;background:#E8F1DD;color:#2E4A17;border-radius:10px;padding:8px 10px">🥡 Changed from dine-in to take-out' + (o.converted_by ? ' by ' + esc(o.converted_by) : '') + ' · ' + new Date(o.converted_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + '</div>' : '') +
        (o.parent_ref ? '<div style="font-size:13px;background:#FFF4D6;color:#6A4A00;border-radius:10px;padding:8px 10px">➕ Extra batch from the same customer — ' + (o.order_type === 'dine_in' ? 'serve to ' + (o.table_no ? 'table ' + esc(o.table_no) : 'the same table') : o.order_type === 'delivery' ? 'goes with ' + esc(o.parent_ref) + ' to the same drop, same rider' : 'hand over together with ' + esc(o.parent_ref)) + '.</div>' : '') +
        (o.container_due ? '<div style="font-size:14px;background:#FFF4D6;color:#6A4A00;border-radius:10px;padding:8px 10px;font-weight:800">📦 COLLECT ' + T.peso(o.container_due) + ' for extra containers (added after payment)</div>' : '') +
        (['new', 'preparing'].indexOf(o.status) > -1 && canWork ? '<div><span class="otimer" data-since="' + esc(o.status === 'preparing' && o.preparing_at ? o.preparing_at : o.created_at) + '" data-label="' + (o.status === 'preparing' ? 'PREPARING' : 'WAITING') + '"></span></div>' : '') +
        '<div class="oacts" style="display:flex;gap:8px;flex-wrap:wrap"></div>' +
        '<div class="ochat" hidden><div class="msgs"></div><form style="display:flex;gap:6px"><input maxlength="1000" placeholder="Reply to ' + esc(String(o.customer_name || '').split(' ')[0]) + '…" style="flex:1;min-height:42px;border:1px solid #CDBF9F;border-radius:999px;padding:6px 14px;font:inherit"><button class="abtn primary" type="submit">SEND</button></form></div>';
      card.dataset.id = o.id;
      var asel = card.querySelector('select[data-assign]'); if (asel) asel.addEventListener('change', function () { assign(o, asel.value); });
      card.querySelectorAll('[data-rcall]').forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); callRider(b.dataset.rcall); }; });
      var acts = card.querySelector('.oacts');
      function btn(label, fn, style) { var b = document.createElement('button'); b.type = 'button'; b.className = 'abtn' + (style ? ' ' + style : ''); b.textContent = label; b.addEventListener('click', fn); acts.appendChild(b); }
      if (nx && canWork && !(o.order_type === 'delivery' && o.status === 'ready')) btn(nx[1], function () { upd(o, { status: nx[0] }); }, 'primary');
      if (o.order_type === 'delivery' && o.status === 'ready' && canWork && o.out_at) btn('MARK DELIVERED', function () { if (confirmBox('Mark ' + o.ref + ' delivered from the back office? Normally the rider does this.')) upd(o, { status: 'completed', delivered_at: new Date().toISOString() }); }, 'ghost');
      if (o.payment_status === 'pay_at_counter' && o.status !== 'cancelled' && !o.voided_at) btn('MARK PAID', function () { upd(o, { payment_status: 'paid', paid_at: new Date().toISOString() }); });
      var mm = msgs[o.id] || [], un = mm.filter(function (m) { return m.sender === 'customer' && m.channel !== 'rider' && !m.read_by_store_at; }).length;
      btn('💬 CHAT' + (mm.length ? ' (' + mm.length + ')' : ''), function () { toggleChat(card, o); }, un ? 'primary' : '');
      if (un) { var badge = document.createElement('span'); badge.className = 'unread'; badge.textContent = un + ' new'; acts.lastChild.appendChild(badge); }
      if (can('orders') && !o.voided_at && o.order_type === 'dine_in' && ['completed', 'cancelled'].indexOf(o.status) < 0 && ['pending', 'refunded'].indexOf(o.payment_status) < 0 && o.entry_source !== 'backdated') btn('🥡 MAKE IT TAKE-OUT', function () { toTakeout(o, this); }, 'ghost');
      if (can('orders') && !o.voided_at && ['completed', 'cancelled'].indexOf(o.status) < 0 && ['pending', 'refunded'].indexOf(o.payment_status) < 0 && o.entry_source !== 'backdated') btn('📦 + CONTAINERS', function () { ocOpen(o); }, 'ghost');
      if (o.receipt_path) btn('🧾 RECEIPTS', function () { openReceipts(o.ref, o.receipt_path); });
      var rc = card.querySelector('.orcpt'); if (rc) { rc.addEventListener('click', function (ev) { ev.stopPropagation(); openReceipts(o.ref, o.receipt_path); }); rcptThumb(rc.querySelector('img')); }
      if (can('orders') && o.archived_at) btn('↩ UNARCHIVE', function () { archive([o], false); }, 'ghost');
      else if (can('orders') && archivable(o)) btn('🗄 ARCHIVE', function () { archive([o], true); }, 'ghost');
      btn('EXPORT', function () { exportOrder(o); }, 'ghost');
      if (window.TBBReports && (can('orders') || can('void'))) btn('🧾 PRINT SLIP', function () { TBBReports.slip(o); }, 'ghost');
      // cancel and void sit apart, behind their own switch, so nobody hits them while working
      var canX = o.status !== 'cancelled' && o.status !== 'completed' && !o.voided_at, canV = window.TBBReports && isOwner();
      if (canX || canV) {
        var dz = document.createElement('div'); dz.style.cssText = 'margin-top:26px;border-top:1px dashed #D9C9A8;padding-top:12px;display:flex;flex-direction:column;align-items:flex-end;gap:10px';
        dz.innerHTML = '<button type="button" data-dz aria-expanded="' + !!dzOpen[o.id] + '" style="border:0;background:none;cursor:pointer;font:600 13px Manrope,system-ui,sans-serif;color:#6B5A45;min-height:44px;padding:0 4px;text-decoration:underline">' + (dzOpen[o.id] ? 'Close' : o.voided_at ? 'Un-void…' : canX ? 'Cancel this order…' : 'Void this order…') + '</button>';
        dz.firstChild.onclick = function () { if (dzOpen[o.id]) delete dzOpen[o.id]; else dzOpen[o.id] = 1; drawOrders(); };
        acts.parentNode.insertBefore(dz, acts.nextSibling);
        if (dzOpen[o.id]) { var dr = document.createElement('div'); dr.style.cssText = 'display:flex;gap:14px;flex-wrap:wrap;justify-content:flex-end'; dz.appendChild(dr); acts = dr; }
        else canX = canV = false;
      }
      if (canV) btn(o.voided_at ? '🔒 UN-VOID (PASSWORD)' : 'VOID', function () { TBBReports.voidOrder(o, function (row) { delete dzOpen[o.id]; orders = orders.map(function (x) { return x.id === row.id ? row : x; }); drawOrders(); }); }, 'ghost');
      if (canX) btn('✕ CANCEL ORDER', function () { cxlOpen(o); }, 'ghost');
      box.appendChild(card);
      if (openChats[o.id]) toggleChat(card, o, true);
    });
    tick();
  }
  var dzOpen = {}; // orders whose cancel/void buttons are showing
  function confirmBox(msg) { return window.confirm(msg); }
  /* ---------- cancel from the KDS: pick a reason, then confirm a second time. Saved on the order and in the Activity log.
     Cancelling never refunds money here; any refund is the Owner's to do. ---------- */
  var CXL_WHY = ['Customer changed their mind', 'Customer did not pay / did not show up', 'Item out of stock', 'Wrong or duplicate order', 'Test order'];
  function cxlOpen(o) {
    var ov = document.createElement('div'); ov.className = 'cxlbox'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Cancel order ' + o.ref);
    var paid = o.payment_status === 'paid', wallet = paid && o.paid_with === 'wallet';
    ov.innerHTML = '<div class="card"><div data-s1 style="display:flex;flex-direction:column;gap:12px">' +
      '<h2 style="font-size:24px">Cancel order ' + esc(o.ref) + '?</h2>' +
      '<p style="margin:0;font-size:14px;color:#4A3B2C">' + esc(o.customer_name || '') + ' · ' + T.peso(o.total) + ' · ' + (o.items || []).filter(function (l) { return l.kind !== 'container'; }).map(function (l) { return l.qty + '× ' + esc(l.name); }).join(', ') + '</p>' +
      '<strong>Why is it being cancelled? (required)</strong><div class="why">' + CXL_WHY.map(function (w) { return '<button type="button" class="fbtn" data-w="' + esc(w) + '" aria-pressed="false">' + esc(w) + '</button>'; }).join('') + '<button type="button" class="fbtn" data-w="" aria-pressed="false">Other</button></div>' +
      '<textarea data-t maxlength="200" placeholder="Add details (required for Other)"></textarea>' +
      '<p style="margin:0;font-size:13px;background:#FFF4D6;color:#6A4A00;border-radius:10px;padding:8px 10px">' + (wallet ? 'This order was paid from the customer’s Brew Box wallet. Cancelling puts that amount back in their Brew Box wallet automatically. No other money moves.' : paid ? 'This order is already PAID. Cancelling does NOT refund any money. Tell the Owner, who decides on any refund.' : 'Cancelling does not move any money.') + ' Your name and reason are saved on the order and in the Activity log.</p>' +
      '<span data-err class="err" hidden></span>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="abtn primary" data-next>NEXT</button><button type="button" class="abtn ghost" data-x>KEEP THE ORDER</button></div></div>' +
      '<div data-s2 hidden style="display:flex;flex-direction:column;gap:12px"><h2 style="font-size:24px;color:#8A2A14">Are you sure?</h2><p data-sum style="margin:0;font-size:15px"></p><p style="margin:0;font-size:13px;color:#6B5A45">This can’t be undone from the KDS.</p>' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="abtn" data-yes style="background:#B3261E;color:#FFFFFF">YES, CANCEL ' + esc(o.ref) + '</button><button type="button" class="abtn ghost" data-back>GO BACK</button><button type="button" class="abtn ghost" data-x>KEEP THE ORDER</button></div></div></div>';
    document.body.appendChild(ov);
    var pick = null, q = function (sel) { return ov.querySelector(sel); };
    function close() { ov.remove(); }
    Array.prototype.forEach.call(ov.querySelectorAll('[data-x]'), function (b) { b.addEventListener('click', close); });
    Array.prototype.forEach.call(ov.querySelectorAll('[data-w]'), function (b) { b.addEventListener('click', function () { pick = b.dataset.w; Array.prototype.forEach.call(ov.querySelectorAll('[data-w]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); q('[data-err]').hidden = true; }); });
    function reason() { var t = q('[data-t]').value.trim(); if (pick === null) return ''; if (!pick) return t.length >= 3 ? t : ''; return t ? pick + ': ' + t : pick; }
    q('[data-next]').addEventListener('click', function () {
      var r = reason();
      if (!r) { q('[data-err]').textContent = pick === '' ? 'Write the reason for Other.' : 'Pick a reason first.'; q('[data-err]').hidden = false; return; }
      q('[data-sum]').textContent = 'Cancel ' + o.ref + ' for ' + (o.customer_name || 'this customer') + ' (' + T.peso(o.total) + '). Reason: ' + r;
      q('[data-s1]').hidden = true; q('[data-s2]').hidden = false;
    });
    q('[data-back]').addEventListener('click', function () { q('[data-s2]').hidden = true; q('[data-s1]').hidden = false; });
    q('[data-yes]').addEventListener('click', function () {
      var by = acct && (acct.name || (acct.email && String(acct.email).split('@')[0])) || 'staff';
      this.disabled = true; close();
      upd(o, { status: 'cancelled', cancelled_by: 'store', cancel_reason: (reason() + ' (by ' + by + ')').slice(0, 300) });
    });
  }
  /* ---------- customer payment receipts (Maya / InstaPay QR): kept for good in the private "receipts" folder, one folder per order ---------- */
  var rcptUrl = {};
  function signed(path) {
    var hit = rcptUrl[path]; if (hit && hit.exp > Date.now()) return Promise.resolve(hit.url);
    return sb.storage.from('receipts').createSignedUrl(path, 3600).then(function (r) { if (r.error) throw r.error; rcptUrl[path] = { url: r.data.signedUrl, exp: Date.now() + 3300000 }; return r.data.signedUrl; });
  }
  function rcptThumb(img) { if (img && img.dataset.rp) signed(img.dataset.rp).then(function (u) { img.src = u; }).catch(function () {}); }
  function openReceipts(ref, latest) {
    var ov = document.createElement('div');
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Receipts for ' + ref);
    ov.style.cssText = 'position:fixed;inset:0;z-index:90;background:rgba(20,16,10,.82);display:flex;flex-direction:column;align-items:center;padding:16px;overflow:auto;gap:12px';
    ov.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;width:100%;max-width:560px;color:#FFFFFF"><strong style="font-size:17px">🧾 Receipts for ' + esc(ref) + '</strong><button type="button" class="abtn" data-x style="background:#FFFFFF;color:#182D09;border:0">CLOSE</button></div><div data-list style="display:flex;flex-direction:column;gap:12px;width:100%;max-width:560px;color:#FFFFFF">Loading…</div>';
    document.body.appendChild(ov);
    function close() { ov.remove(); document.removeEventListener('keydown', esc1); }
    function esc1(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', esc1);
    ov.querySelector('[data-x]').addEventListener('click', close);
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    sb.storage.from('receipts').list(ref, { limit: 50, sortBy: { column: 'created_at', order: 'desc' } }).then(function (r) {
      var paths = (r.data || []).filter(function (f) { return f.name && f.id; }).map(function (f) { return ref + '/' + f.name; });
      if (latest && paths.indexOf(latest) < 0) paths.unshift(latest);
      if (!paths.length) { ov.querySelector('[data-list]').textContent = 'No receipt found for this order.'; return; }
      return Promise.all(paths.map(function (p) { return signed(p).then(function (u) { return [p, u]; }, function () { return [p, null]; }); })).then(function (rows) {
        ov.querySelector('[data-list]').innerHTML = rows.map(function (x, i) {
          var ts = Number((x[0].split('/').pop() || '').split('.')[0]);
          var when = ts > 1e12 ? new Date(ts).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
          return '<div style="background:#FFFDF8;color:#182D09;border-radius:14px;padding:10px"><div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;margin-bottom:6px"><strong>' + (i === 0 ? 'Latest' : 'Earlier') + (when ? ' · ' + esc(when) : '') + '</strong>' + (x[1] ? '<a href="' + esc(x[1]) + '" target="_blank" rel="noopener" style="color:#0A4DB8;font-weight:700">OPEN FULL SIZE</a>' : '') + '</div>' +
            (x[1] ? '<img alt="Customer payment receipt" src="' + esc(x[1]) + '" style="width:100%;border-radius:10px;display:block">' : '<span class="err">Could not open this receipt.</span>') + '</div>';
        }).join('');
      });
    }).catch(function (e) { ov.querySelector('[data-list]').textContent = 'Could not load receipts: ' + (e && e.message || 'try again'); });
  }
  function gwName(o) { return o.gateway === 'paymongo' ? 'your PayMongo dashboard' : o.gateway === 'hitpay' ? 'your HitPay dashboard' : o.gateway === 'xendit' ? 'your Xendit dashboard' : 'Maya Business Manager'; }
  // Unpaid or cancelled orders can be archived; open orders from today stay until finished or cancelled.
  function archivable(o) {
    if (o.archived_at) return false;
    if (o.status === 'cancelled') return true;
    if (o.payment_status === 'paid' || o.payment_status === 'refunded') return false;
    if (o.status === 'completed') return true;
    return o.created_at < startOfToday() || ['failed', 'expired', 'cancelled'].indexOf(o.payment_status) > -1;
  }
  function archive(list, on) {
    var ids = list.map(function (o) { return o.id; }); if (!ids.length) return;
    sb.from('orders').update(on ? { archived_at: new Date().toISOString(), archived_by: me.id } : { archived_at: null, archived_by: null }).in('id', ids).select('id').then(function (r) {
      if (r.error) return toast('Could not ' + (on ? 'archive' : 'unarchive') + ': ' + r.error.message, true);
      toast((on ? 'Archived ' : 'Restored ') + r.data.length + ' order' + (r.data.length === 1 ? '' : 's') + '.'); loadOrders();
    });
  }
  /* ---------- exports (CSV opens in Excel / Google Sheets) ---------- */
  function cell(v) { v = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function download(name, head, rows) {
    var text = '﻿' + [head].concat(rows).map(function (r) { return r.map(cell).join(','); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = name.replace(/[^\w.-]+/g, '-') + '.csv'; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function stamp(d) { return d ? new Date(d).toLocaleString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
  function phTxt(p) { p = normPh(p); return /^09\d{9}$/.test(p) ? p.slice(0, 4) + ' ' + p.slice(4, 7) + ' ' + p.slice(7) : p; }
  function today() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
  function itemText(l) { return l.qty + '× ' + [l.name, l.size, l.bean, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(' · '); }
  function fetchAll(table, cols, order) {
    var out = [], page = 1000;
    function next(from) { return sb.from(table).select(cols).order(order, { ascending: false }).range(from, from + page - 1).then(function (r) { if (r.error) throw r.error; out = out.concat(r.data); return r.data.length === page ? next(from + page) : out; }); }
    return next(0);
  }
  var OHEAD = ['Reference', 'Date & time', 'Customer', 'Mobile', 'Order type', 'Table', 'Items', 'Total (PHP)', 'Payment', 'Paid with', 'QR reference', 'Payment status', 'Paid at', 'Order status', 'Notes', 'Test', 'Source'];
  function orow(o) { return [o.ref, stamp(o.created_at), o.customer_name, phTxt(o.phone), o.order_type === 'dine_in' ? 'Dine-in' : 'Take-out', o.table_no, (o.items || []).map(itemText).join('; '), o.total, o.payment_method, payWith(o), o.pay_ref, o.payment_status, stamp(o.paid_at), o.status, o.notes, o.is_test ? 'yes' : '', o.entry_source]; }
  function exportOrder(o) {
    var rows = [orow(o), [], ['Item', 'Size', 'Flavor', 'Coffee-based', 'Qty', 'Unit price', 'Line total']].concat((o.items || []).map(function (l) { return [l.name, l.size, l.bean, l.flavor, l.coffee_based ? 'yes' : '', l.qty, l.unit, l.total]; }));
    download('order-' + o.ref, OHEAD, rows);
  }
  $('o-export').addEventListener('click', function () {
    var b = this; b.disabled = true; toast('Preparing orders…');
    fetchAll('orders', '*', 'created_at').then(function (all) { download('brewbox-orders-' + today(), OHEAD, all.map(orow)); toast(all.length + ' orders exported.'); })
      .catch(function (e) { toast('Export failed: ' + (e.message || e), true); }).then(function () { b.disabled = false; });
  });
  function upd(o, patch) {
    sb.from('orders').update(patch).eq('id', o.id).select().single().then(function (r) {
      if (r.error) return toast('Could not update: ' + r.error.message, true);
      if (patch.status === 'ready' || patch.status === 'preparing') api('order_notify', { ref: o.ref, kind: patch.status }).then(function (d) { if (patch.status === 'ready') toast(d && d.delivered ? 'Ready! Customer’s phone was notified.' : 'Marked ready. (Customer didn’t turn on phone alerts — their order page still updates.)'); }).catch(function () {});
      if (patch.status === 'preparing' || patch.status === 'cancelled') silenceIfDone();
      orders = orders.map(function (x) { return x.id === o.id ? r.data : x; }); drawOrders();
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('.fbtn[data-f]'), function (b) {
    b.addEventListener('click', function () { filter = b.dataset.f; $('o-day').value = ''; Array.prototype.forEach.call(document.querySelectorAll('.fbtn[data-f]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); loadOrders(); });
  });
  function subscribe() {
    if (channel) return;
    channel = sb.channel('orders-live').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, function () { loadOrders(); loadClub(); }).subscribe();
    setInterval(loadOrders, 20000); loadProblems(true); setInterval(function () { loadProblems(); }, 60000);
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

  /* ---------- new-order alerts on this phone (ring even with the back office closed) ---------- */
  function alApi(action, extra) {
    return sb.auth.getSession().then(function (s) {
      return fetch(T.fn('team-notify'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) }).then(function (r) { return r.json(); });
    });
  }
  function alB64(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var r = atob(s), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; }
  function alDraw(on) { var b = $('al-pill'); b.textContent = on ? '🔔 ORDER ALERTS ON · TEST' : '🔕 ORDER ALERTS OFF'; b.style.background = on ? '#3F6421' : '#8A2A14'; b.style.borderColor = 'transparent'; }
  function alReg() { return navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(function () { return navigator.serviceWorker.ready; }); }
  /* Tablet alarm: for browsers with no phone push (Huawei Browser and other tablets without Google services).
     The back office page itself rings loudly for each new order while it stays open on screen. */
  var TAB_KEY = 'tbb_tablet_alarm', tabPoll = 0;
  function noPush() { return !('serviceWorker' in navigator) || !('PushManager' in window); }
  function tabOn() { try { return localStorage.getItem(TAB_KEY) === '1'; } catch (e) { return false; } }
  function tabDraw() {
    var b = $('al-pill'), on = tabOn(), armed = on && soundOk;
    b.textContent = !on ? '🔕 TABLET ALARM OFF' : armed ? '🔔 TABLET ALARM ON · TEST' : '🔔 TAP TO ARM ALARM';
    b.style.background = armed ? '#3F6421' : on ? '#B07A12' : '#8A2A14'; b.style.borderColor = 'transparent';
  }
  function tabStart() {
    clearInterval(tabPoll);
    // backup check every 20 s in case the live connection drops (Wi-Fi blips, tablet sleeping)
    tabPoll = setInterval(function () { if (tabOn() && document.visibilityState === 'visible') { try { loadOrders(); } catch (e) {} } }, 20000);
    keepAwake();
  }
  function alInit() {
    var b = $('al-pill'); if (!b || !can('orders')) return;
    b.hidden = false;
    if (noPush()) { tabDraw(); if (tabOn()) tabStart(); setInterval(function () { if (tabOn()) tabDraw(); }, 3000); return; }
    alReg().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      alDraw(!!sub && Notification.permission === 'granted');
      if (sub && Notification.permission === 'granted') alApi('push_subscribe', { sub: sub.toJSON() }).catch(function () {}); // keep this phone on the list
    }).catch(function () { alDraw(false); });
  }
  if ($('al-pill')) $('al-pill').addEventListener('click', function () {
    var b = this;
    if (noPush()) {
      if (/iPhone|iPad/.test(navigator.userAgent) && !tabOn()) toast('Tip: on iPhone, Add to Home Screen gives alerts even when closed. Turning on the on-screen alarm for now.');
      if (tabOn() && soundOk) { ringOrder(); return toast('🔔 Test ring. Keep this page open on screen — it rings like this for every new order until someone taps STOP.'); }
      try { localStorage.setItem(TAB_KEY, '1'); } catch (e) {}
      unlockAlerts(); tabStart();
      setTimeout(function () { soundCheck(); tabDraw(); ringOrder(); }, 450);
      return toast('🔔 Tablet alarm ON. Keep this back office page open on screen and the volume up. Set the tablet’s screen sleep to “Never”.');
    }
    b.disabled = true;
    alReg().then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub && Notification.permission === 'granted') return alApi('push_subscribe', { sub: sub.toJSON() }).then(function () { return alApi('push_test', {}); }).then(function (r) { toast(r.error || '🔔 Test sent — this phone should ring now.', !!r.error); });
        return Notification.requestPermission().then(function (p) {
          if (p !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your phone’s settings, then tap again.');
          return alApi('push_key', {}).then(function (k) { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: alB64(k.key) }); });
        }).then(function (s2) { return alApi('push_subscribe', { sub: s2.toJSON() }); }).then(function (r) {
          if (r.error) throw new Error(r.error);
          alDraw(true); toast('🔔 Order alerts ON for this phone (' + r.team_phones + ' team phone' + (r.team_phones === 1 ? '' : 's') + ' total). Sending a test…');
          return alApi('push_test', {});
        });
      });
    }).catch(function (e) { toast((e && e.message) || 'Couldn’t turn on alerts.', true); }).then(function () { b.disabled = false; });
  });

  /* ---------- take-out & delivery containers ---------- */
  var CONT = [], ctEdit = null, ctImgPath = null;
  var CMEDIA = window.TBB.SUPABASE_URL + '/storage/v1/object/public/site-media/';
  var BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  function ctLoad() {
    sb.from('containers').select('*').order('sort').order('id').then(function (r) { if (r.error) return; CONT = r.data || []; ctDraw(); if (products.length) drawProducts(); if (orders.length) drawOrders(); });
  }
  function ctDraw() {
    var box = $('ct-list'); if (!box) return;
    box.innerHTML = CONT.length ? CONT.map(function (c) {
      var used = products.filter(function (p) { return (p.containers || []).some(function (x) { return Number(x.id) === c.id; }); }).length;
      return '<button type="button" data-ct="' + c.id + '" style="all:unset;cursor:pointer;display:flex;gap:10px;align-items:center;border:1px solid #E6D7BC;border-radius:16px;padding:10px;background:#FFFDF8' + (c.active ? '' : ';opacity:.55') + '"><img alt="" src="' + (c.image_path ? CMEDIA + c.image_path : BLANK) + '" style="width:56px;height:56px;object-fit:cover;border-radius:12px;background:#EFE6D3;flex:none"><span style="display:flex;flex-direction:column;gap:2px;min-width:0"><strong>' + esc(c.name) + '</strong><span style="font-weight:800">' + T.peso(c.price) + '</span><span style="font-size:12px;color:#6B5A45">' + (c.active ? 'On ' + used + ' item' + (used === 1 ? '' : 's') : 'Not in use') + '</span></span></button>';
    }).join('') : '<p style="color:#6B5A45;margin:0">No containers yet. Tap + ADD CONTAINER.</p>';
  }
  function ctOpen(c) {
    ctEdit = c; ctImgPath = c ? c.image_path : null;
    $('ct-form').hidden = false; $('ct-del').hidden = !c;
    $('ct-name').value = c ? c.name : ''; $('ct-price').value = c ? c.price : ''; $('ct-note').value = c && c.note || ''; $('ct-active').checked = c ? c.active : true;
    $('ct-img').src = ctImgPath ? CMEDIA + ctImgPath : BLANK; $('ct-name').focus();
  }
  if ($('ct-new')) {
    $('ct-new').addEventListener('click', function () { ctOpen(null); });
    $('ct-cancel').addEventListener('click', function () { $('ct-form').hidden = true; });
    $('ct-list').addEventListener('click', function (e) { var b = e.target.closest('[data-ct]'); if (b) ctOpen(CONT.filter(function (c) { return c.id === Number(b.dataset.ct); })[0]); });
    $('ct-file').addEventListener('change', function () {
      var f = this.files && this.files[0]; this.value = ''; if (!f) return;
      toast('Uploading photo…');
      shrink(f, 800).then(function (blob) {
        var path = 'containers/c-' + Date.now().toString(36) + '.jpg';
        return sb.storage.from('site-media').upload(path, blob, { contentType: 'image/jpeg', upsert: false }).then(function (u) { if (u.error) throw u.error; ctImgPath = path; $('ct-img').src = CMEDIA + path; toast('Photo ready — save the container.'); });
      }).catch(function (e) { toast((e && e.message) || 'Upload failed.', true); });
    });
    $('ct-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var row = { name: $('ct-name').value.trim(), price: parseInt($('ct-price').value, 10), note: $('ct-note').value.trim() || null, active: $('ct-active').checked, image_path: ctImgPath, updated_at: new Date().toISOString() };
      if (row.name.length < 2) return toast('Give the container a name.', true);
      if (!(row.price >= 0 && row.price <= 500)) return toast('Price must be ₱0 to ₱500.', true);
      var q = ctEdit ? sb.from('containers').update(row).eq('id', ctEdit.id) : sb.from('containers').insert(Object.assign({ sort: (CONT.length + 1) * 10 }, row));
      q.select().single().then(function (r) {
        if (r.error) return toast(r.error.message, true);
        $('ct-form').hidden = true; toast(ctEdit ? 'Container saved. New take-out and delivery orders use it now.' : 'Container added. Open a menu item to attach it.'); ctLoad();
      });
    });
    $('ct-del').addEventListener('click', function () {
      if (!ctEdit) return;
      var used = products.filter(function (p) { return (p.containers || []).some(function (x) { return Number(x.id) === ctEdit.id; }); });
      if (used.length) return toast('It’s on ' + used.length + ' item(s): ' + used.map(function (p) { return p.name; }).slice(0, 4).join(', ') + '. Remove it there first, or untick “In use”.', true);
      if (!confirmBox('Delete ' + ctEdit.name + '? Past orders keep their record.')) return;
      sb.from('containers').delete().eq('id', ctEdit.id).then(function (r) { if (r.error) return toast(r.error.message, true); $('ct-form').hidden = true; toast('Deleted.'); ctLoad(); });
    });
  }

  /* batches: the first order lists the extra batches the customer added (each is its own order card) */
  function batchKids(o) {
    if (o.parent_ref) return '';
    var kids = orders.filter(function (k) { return k.parent_ref === o.ref; });
    return kids.length ? '<span class="pill batch">+ ' + kids.map(function (k) { return 'BATCH ' + (k.batch_no || 2) + ' ' + k.ref.slice(-4); }).join(', ') + '</span>' : '';
  }
  /* one tap: the customer changed their mind — dine-in becomes take-out, containers added by the item rules */
  function toTakeout(o, b) {
    if (!confirmBox('Change ' + o.ref + ' to TAKE-OUT?' + (o.table_no ? ' It leaves table ' + o.table_no + '.' : '') + ' Containers are added by your item rules' + (o.payment_status === 'paid' ? ' — it’s already paid, so any extra shows as COLLECT.' : ' and the total updates.'))) return;
    b.disabled = true;
    api('order_to_takeout', { order_id: o.id }).then(function (r) {
      b.disabled = false;
      if (r.error) return toast(r.error, true);
      Object.assign(o, r.order); drawOrders();
      var add = (r.added || []).map(function (x) { return x.qty + '× ' + x.name; }).join(', ');
      toast('🥡 ' + o.ref + ' is now take-out.' + (add ? ' Added ' + add + '.' : ' No containers needed.') + (r.order.container_due ? ' Collect ' + T.peso(r.order.container_due) + '.' : ' Total ' + T.peso(r.order.total) + '.'));
    }).catch(function () { b.disabled = false; toast('No connection. Please try again.', true); });
  }
  /* team adds extra containers to an open order */
  var ocOrder = null;
  function ocOpen(o) {
    ocOrder = o; $('oc-ref').textContent = o.ref; $('oc-res').textContent = '';
    var lines = (o.items || []).filter(function (l) { return l.kind === 'container'; });
    var auto = lines.filter(function (l) { return l.source !== 'team'; }), team = {};
    lines.filter(function (l) { return l.source === 'team'; }).forEach(function (l) { team[l.container_id] = l.qty; });
    $('oc-auto').textContent = auto.length ? 'Already on the order (automatic): ' + auto.map(function (l) { return l.qty + '× ' + l.name; }).join(', ') + '.' : 'No automatic containers on this order.';
    var act = CONT.filter(function (c) { return c.active || team[c.id]; });
    $('oc-list').innerHTML = act.length ? act.map(function (c) {
      return '<div style="display:flex;gap:10px;align-items:center;border:1px solid #E6D7BC;border-radius:14px;padding:8px"><img alt="" src="' + (c.image_path ? CMEDIA + c.image_path : BLANK) + '" style="width:48px;height:48px;object-fit:cover;border-radius:10px;background:#EFE6D3"><span style="flex:1;min-width:0"><strong>' + esc(c.name) + '</strong><br><span style="font-size:13px">' + T.peso(c.price) + ' each</span></span>' +
        '<button type="button" class="abtn ghost" data-oc="-1" data-id="' + c.id + '" aria-label="One less ' + esc(c.name) + '">−</button><strong data-ocq="' + c.id + '" style="min-width:24px;text-align:center">' + (team[c.id] || 0) + '</strong><button type="button" class="abtn ghost" data-oc="1" data-id="' + c.id + '" aria-label="One more ' + esc(c.name) + '">+</button></div>';
    }).join('') : '<p style="margin:0;color:#8A2A14">No containers set up yet. Add them in Menu &amp; prices.</p>';
    ocSum(); $('oc-sheet').hidden = false;
  }
  function ocWant() { return CONT.map(function (c) { var q = $('oc-list').querySelector('[data-ocq="' + c.id + '"]'); return { container_id: c.id, qty: q ? Number(q.textContent) : 0, price: c.price }; }).filter(function (x) { return x.qty > 0; }); }
  function ocSum() {
    var sum = ocWant().reduce(function (t, x) { return t + x.qty * x.price; }, 0);
    $('oc-sum').textContent = T.peso(sum);
    $('oc-pay').textContent = !ocOrder ? '' : ocOrder.payment_status === 'paid' ? 'This order is already paid — the extra shows as “COLLECT” on the order for the counter or rider.' : 'The customer’s total updates when you save.';
  }
  if ($('oc-sheet')) {
    $('oc-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-oc]'); if (!b) return;
      var q = $('oc-list').querySelector('[data-ocq="' + b.dataset.id + '"]'); q.textContent = Math.max(0, Math.min(20, Number(q.textContent) + Number(b.dataset.oc))); ocSum();
    });
    $('oc-x').addEventListener('click', function () { $('oc-sheet').hidden = true; });
    $('oc-save').addEventListener('click', function () {
      var b = this; b.disabled = true; $('oc-res').textContent = 'Saving…';
      api('order_containers', { order_id: ocOrder.id, lines: ocWant().map(function (x) { return { container_id: x.container_id, qty: x.qty }; }) }).then(function (r) {
        b.disabled = false;
        if (r.error) { $('oc-res').style.color = '#8A2A14'; $('oc-res').textContent = r.error; return; }
        Object.assign(ocOrder, r.order); $("oc-sheet").hidden = true; drawOrders();
        toast(r.order.container_due ? 'Saved — collect ' + T.peso(r.order.container_due) + ' for containers.' : 'Saved. New total ' + T.peso(r.order.total) + '.');
      }).catch(function () { b.disabled = false; $('oc-res').textContent = 'No connection. Please try again.'; });
    });
  }

  /* ---------- menu & prices ---------- */
  var CATS = ['Coffee', 'Non-Coffee', 'Seasonal', 'Freeze', 'Refreshers', 'Food', 'Pasta', 'Desserts', 'Pastries'];
  function loadProducts() {
    sb.from('products').select('*').order('sort').then(function (r) { if (r.error) return toast(r.error.message, true); products = r.data; drawProducts(); ctDraw(); });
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
      '<div class="field"><label>Coffee bean choices (comma-separated, optional — e.g. Arabica, Robusta)</label><input class="f-beans" value="' + esc((p.beans || []).join(', ')) + '"></div>' +
      '<div class="field"><label>📦 Take-out &amp; delivery containers (added automatically, per item)</label><div class="pconts" style="display:flex;flex-direction:column;gap:6px"></div><button type="button" class="abtn ghost addcont" style="align-self:flex-start">+ ADD CONTAINER</button></div>' +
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
    var pconts = el.querySelector('.pconts');
    function contRow(c) {
      var r = document.createElement('div'); r.className = 'srow';
      r.innerHTML = '<select class="c-id" aria-label="Container">' + (CONT.length ? '' : '<option value="">Add containers below first</option>') + CONT.map(function (k) { return '<option value="' + k.id + '"' + (k.id === Number(c.id) ? ' selected' : '') + '>' + esc(k.name) + ' — ' + T.peso(k.price) + (k.active ? '' : ' (not in use)') + '</option>'; }).join('') + '</select><input class="c-qty" type="number" min="1" max="5" step="1" value="' + (c.qty || 1) + '" aria-label="How many per item"><button type="button" class="abtn ghost" aria-label="Remove container">✕</button>';
      r.querySelector('button').addEventListener('click', function () { r.remove(); });
      pconts.appendChild(r);
    }
    (p.containers || []).forEach(contRow);
    el.querySelector('.addcont').addEventListener('click', function () { if (pconts.children.length >= 4) return toast('Up to 4 containers per item.', true); contRow({ id: CONT[0] && CONT[0].id, qty: 1 }); });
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
      var patch = { name: el.querySelector('.f-name').value.trim(), category: el.querySelector('.f-cat').value, description: el.querySelector('.f-desc').value.trim(), tag: el.querySelector('.f-tag').value.trim().toUpperCase(), flavors: fl.length ? fl : null, beans: (function () { var bb = el.querySelector('.f-beans').value.split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 4); return bb.length ? bb : null; })(), sizes: sz, sort: parseInt(el.querySelector('.f-sort').value, 10) || 0, is_freeze: el.querySelector('.f-freeze').checked };
      patch.containers = Array.prototype.map.call(pconts.children, function (r) { return { id: Number(r.querySelector('.c-id').value), qty: Math.max(1, Math.min(5, parseInt(r.querySelector('.c-qty').value, 10) || 1)) }; }).filter(function (c) { return c.id > 0; });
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
  var SETS = ['ordering_open', 'dine_in', 'take_out', 'delivery', 'auto_dispatch', 'zone_by_gps', 'accept_online', 'accept_gcash', 'accept_hitpay', 'accept_paymongo', 'accept_cash'];
  var pinMap = null, pinMarker = null, storePin = null;
  function setPin(lat, lng, pan) {
    $('s-store_lat').value = lat == null ? '' : Number(lat).toFixed(6); $('s-store_lng').value = lng == null ? '' : Number(lng).toFixed(6);
    if (lat == null || !window.L) return;
    if (!pinMap) { pinMap = L.map('s-pinmap', { scrollWheelZoom: false }); L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(pinMap); }
    if (!pinMarker) { pinMarker = L.marker([lat, lng], { draggable: true, title: 'The Brew Box' }).addTo(pinMap); pinMarker.on('dragend', function () { var ll = pinMarker.getLatLng(); setPin(ll.lat, ll.lng, false); }); }
    else pinMarker.setLatLng([lat, lng]);
    if (pan !== false) pinMap.setView([lat, lng], 17);
    setTimeout(function () { pinMap.invalidateSize(); }, 80);
  }
  $('s-pin-here').addEventListener('click', function () {
    var b = this; if (!navigator.geolocation) return toast('This device can’t share its location.', true);
    b.disabled = true; b.textContent = 'FINDING…';
    navigator.geolocation.getCurrentPosition(function (p) { b.disabled = false; b.textContent = '📍 USE THIS DEVICE’S LOCATION'; setPin(p.coords.latitude, p.coords.longitude); toast('Pin set (±' + Math.round(p.coords.accuracy) + ' m). Drag it to fine-tune, then Save.'); },
      function (er) { b.disabled = false; b.textContent = '📍 USE THIS DEVICE’S LOCATION'; toast(er.code === 1 ? 'Location is blocked for this site in your browser.' : 'Couldn’t get a GPS fix. Try near a window, or type the numbers.', true); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
  ['s-store_lat', 's-store_lng'].forEach(function (id) { $(id).addEventListener('change', function () {
    var v = $(id).value.trim(), m = v.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/); // pasted "lat, lng"
    if (m) { setPin(+m[1], +m[2]); return; }
    var la = parseFloat($('s-store_lat').value), ln = parseFloat($('s-store_lng').value); if (isFinite(la) && isFinite(ln)) setPin(la, ln);
  }); });
  /* ---------- 🛠 Maintenance schedule (owner or Store settings permission) ----------
     Each maintenance is a window (start, end, Philippine time) in maintenance_windows. The database turns the store's
     maintenance switch on and off at those times; customers read the same rows (home, menu, status page). */
  var MT = null, MW = [], mtEdit = null;
  var MTZ = 'Asia/Manila';
  function mtF(d, o) { return new Date(d).toLocaleString('en-PH', Object.assign({ timeZone: MTZ }, o)); }
  function mtDay(d) { return mtF(d, { weekday: 'short', month: 'short', day: 'numeric' }); }
  function mtTime(d) { return mtF(d, { hour: 'numeric', minute: '2-digit' }); }
  function mtRange(a, b) { return mtDay(a) === mtDay(b) ? mtDay(a) + ' · ' + mtTime(a) + ' – ' + mtTime(b) : mtDay(a) + ', ' + mtTime(a) + ' – ' + mtDay(b) + ', ' + mtTime(b); }
  function mtLen(ms) { var m = Math.round(ms / 6e4), h = Math.floor(m / 60); return (h ? h + ' hr' : '') + (m % 60 ? (h ? ' ' : '') + (m % 60) + ' min' : '') || '0 min'; }
  function mtState(w) { var n = Date.now(); if (w.status === 'cancelled') return 'cancelled'; if (w.finished_at || new Date(w.ends_at) <= n) return 'done'; return new Date(w.starts_at) <= n ? 'now' : 'soon'; }
  // Manila wall time <-> ISO (Manila has no daylight saving: always UTC+8)
  function mtParts(d) { var x = new Date(new Date(d).getTime() + 8 * 3600e3).toISOString(); return { d: x.slice(0, 10), t: x.slice(11, 16) }; }
  function mtIso(d, t) { return d && t ? new Date(d + 'T' + t + ':00+08:00') : null; }
  function mtSetStart(dt) { var p = mtParts(dt); $('mt-sd').value = p.d; $('mt-st').value = p.t; }
  function mtSetEnd(dt) { var p = mtParts(dt); $('mt-ed').value = p.d; $('mt-et').value = p.t; }
  function mtStart() { return mtIso($('mt-sd').value, $('mt-st').value); }
  function mtEnd() { return mtIso($('mt-ed').value, $('mt-et').value); }
  function mtOpenMins(a, b) {   // minutes of the window inside store hours (8 AM – 11 PM)
    var m = 0; for (var x = a.getTime(); x < b.getTime(); x += 6e4 * 5) { var h = new Date(x + 8 * 3600e3).getUTCHours(); if (h >= 8 && h < 23) m += 5; } return m;
  }
  function mtHint() {
    var a = mtStart(), b = mtEnd(), el = $('mt-hint'), n = Date.now();
    if (!a || !b) { el.textContent = 'Pick the start and end.'; return null; }
    if (b <= a) { el.textContent = '⚠ The end must be after the start.'; return null; }
    if (b - a > 3 * 864e5) { el.textContent = '⚠ One maintenance can run 3 days at most. Split it into two.'; return null; }
    if (b <= n) { el.textContent = '⚠ That time has already passed.'; return null; }
    var open = mtOpenMins(a, b), pause = $('mt-pause').checked;
    el.innerHTML = '🗓 <b>' + esc(mtRange(a, b)) + '</b> (' + mtLen(b - a) + ')' + (a <= n ? ' — <b>starts right away</b>' : '') + '.<br>' +
      (pause ? '⏸ Online orders pause for the whole time.' + (open ? ' <b>' + mtLen(open * 6e4) + ' of it is during store hours (8 AM – 11 PM)</b>, so customers can only order at the counter then.' : ' It is all outside store hours.') : '☕ Notice only: customers can keep ordering.');
    return { a: a, b: b };
  }
  function mtNextAt(h) { // next h:00 Manila, at least 10 minutes away
    var p = mtParts(Date.now()), d = mtIso(p.d, (h < 10 ? '0' : '') + h + ':00'); if (d - Date.now() < 6e5) d = new Date(d.getTime() + 864e5); return d;
  }
  function mtResetForm() {
    mtEdit = null; $('mt-form').reset(); $('mt-pause').checked = true; $('mt-fh').textContent = 'Schedule maintenance';
    $('mt-save').textContent = 'SAVE & SHOW CUSTOMERS'; $('mt-cancel-edit').hidden = true; $('mt-res').textContent = '';
    var a = mtNextAt(23); mtSetStart(a); mtSetEnd(new Date(a.getTime() + 36e5)); mtHint();
  }
  function mtDraw(st) {   // store switch, from loadSettings / after a change
    if (st) MT = st; var on = !!(MT && MT.maintenance), pill = $('mt-pill');
    pill.hidden = !(isOwner() || can('store'));
    var run = MW.filter(function (w) { return mtState(w) === 'now'; })[0], next = MW.filter(function (w) { return mtState(w) === 'soon'; }).sort(function (x, y) { return new Date(x.starts_at) - new Date(y.starts_at); })[0];
    pill.textContent = on || (run && run.pause_orders) ? '🛠 MAINTENANCE: ON' : run ? '🛠 NOTICE SHOWING' : next ? '🛠 SET: ' + mtDay(next.starts_at).toUpperCase() + ' ' + mtTime(next.starts_at) : '🛠 MAINTENANCE';
    var hot = on || (run && run.pause_orders);
    pill.style.background = hot ? '#B8432A' : next || run ? 'rgba(242,181,68,.25)' : 'transparent'; pill.style.borderColor = hot ? '#B8432A' : 'rgba(245,238,223,.45)';
    $('mt-banner').hidden = !hot || pill.hidden;
    if (hot) $('mt-btxt').textContent = '🛠 Maintenance is running' + (run ? ' (' + run.title + ', until ' + mtTime(run.ends_at) + ')' : '') + ' — customers can browse but nobody can order online.';
  }
  function mtRow(w) {
    var s = mtState(w), end = w.finished_at || w.ends_at;
    var chip = { now: ['HAPPENING NOW', '#B8432A', '#fff'], soon: ['SCHEDULED', '#182D09', '#F2B544'], done: ['DONE', '#3F6421', '#fff'], cancelled: ['CANCELLED', '#CDBF9F', '#182D09'] }[s];
    var prog = (w.progress || []).slice().sort(function (x, y) { return new Date(y.at) - new Date(x.at); });
    return '<div style="border:1px solid #E6D7BC;border-radius:16px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;background:' + (s === 'now' ? '#FFF4EF' : '#fff') + '">' +
      '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span style="border-radius:999px;padding:4px 10px;font-size:11px;font-weight:900;letter-spacing:.1em;background:' + chip[1] + ';color:' + chip[2] + '">' + chip[0] + '</span><b style="font-size:15px">' + esc(w.title) + '</b></div>' +
      '<div style="font-size:13.5px;color:#4A3B2C;font-weight:600">🗓 ' + esc(mtRange(w.starts_at, s === 'done' ? end : w.ends_at)) + (w.finished_at ? ' · finished ' + esc(mtTime(w.finished_at)) : '') + ' · ' + (w.pause_orders ? '⏸ orders paused' : '☕ notice only') + '</div>' +
      (w.details ? '<div style="font-size:13px;color:#4A3B2C;white-space:pre-line">' + esc(w.details) + '</div>' : '') +
      (prog.length ? '<div style="font-size:12.5px;color:#6B5A45">Latest note (' + esc(mtTime(prog[0].at)) + '): ' + esc(prog[0].text) + (prog.length > 1 ? ' · ' + (prog.length - 1) + ' earlier' : '') + '</div>' : '') +
      (s === 'cancelled' ? '' : '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input data-mt-note="' + w.id + '" maxlength="240" placeholder="Post a progress note customers see" style="flex:1;min-width:180px;font:inherit;font-size:15px;min-height:40px;padding:8px 12px;border-radius:12px;border:1px solid #CDBF9F"><button class="abtn" type="button" data-mt-act="note" data-id="' + w.id + '">POST NOTE</button></div>') +
      (s === 'now' ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn" type="button" data-mt-act="plus" data-id="' + w.id + '">+30 MIN</button><button class="abtn primary" type="button" data-mt-act="finish" data-id="' + w.id + '" style="background:#3F6421">FINISH NOW</button></div>' : '') +
      (s === 'soon' ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn" type="button" data-mt-act="edit" data-id="' + w.id + '">EDIT</button><button class="abtn" type="button" data-mt-act="cancel" data-id="' + w.id + '" style="color:#8A2A14">CANCEL IT</button></div>' : '') +
      '</div>';
  }
  function mtDrawList() {
    var order = { now: 0, soon: 1, done: 2, cancelled: 3 };
    var rows = MW.slice().sort(function (x, y) { var a = mtState(x), b = mtState(y); return order[a] - order[b] || (a === 'soon' ? new Date(x.starts_at) - new Date(y.starts_at) : new Date(y.starts_at) - new Date(x.starts_at)); });
    var live = rows.filter(function (w) { var s = mtState(w); return s === 'now' || s === 'soon'; }), past = rows.filter(function (w) { var s = mtState(w); return s === 'done' || s === 'cancelled'; }).slice(0, 4);
    $('mt-list').innerHTML = (live.length ? live.map(mtRow).join('') : '<p style="margin:0;font-weight:700;color:#3F6421">✅ Nothing scheduled. Customers see that all is normal.</p>') +
      (past.length ? '<details><summary style="cursor:pointer;font-weight:700;font-size:13.5px;min-height:32px">Recent (' + past.length + ')</summary><div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">' + past.map(mtRow).join('') + '</div></details>' : '');
  }
  function mtLoad() {
    return Promise.all([
      sb.from('store_settings').select('maintenance, maintenance_msg, maintenance_until, ordering_open').eq('id', 1).single(),
      sb.from('maintenance_windows').select('*').order('starts_at', { ascending: false }).limit(30)
    ]).then(function (r) {
      if (!r[1].error) MW = r[1].data || [];
      if (!r[0].error) mtDraw(r[0].data); else mtDraw();
      if (!$('mt-sheet').hidden) mtDrawList();
    });
  }
  function mtUpd(id, row, ok) {
    return sb.from('maintenance_windows').update(row).eq('id', id).select('id').then(function (r) {
      if (r.error) { toast(r.error.message, true); return false; }
      if (!r.data || !r.data.length) { toast('You need the Store settings access to change maintenance.', true); return false; }
      toast(ok); return mtLoad().then(function () { if ($('s-ordering_open') && MT) $('s-ordering_open').checked = !!MT.ordering_open; return true; });
    });
  }
  function mtById(id) { return MW.filter(function (w) { return String(w.id) === String(id); })[0]; }
  $('mt-pill').addEventListener('click', function () { $('mt-sheet').hidden = false; mtResetForm(); mtDrawList(); mtLoad(); setTimeout(function () { $('mt-title').focus(); }, 30); });
  $('mt-x').addEventListener('click', function () { $('mt-sheet').hidden = true; });
  $('mt-sheet').addEventListener('click', function (e) { if (e.target === this) this.hidden = true; });
  $('mt-cancel-edit').addEventListener('click', mtResetForm);
  ['mt-sd', 'mt-st', 'mt-ed', 'mt-et', 'mt-pause'].forEach(function (id) { $(id).addEventListener('input', mtHint); $(id).addEventListener('change', mtHint); });
  $('mt-st').addEventListener('change', function () { if ($('mt-sd').value && !$('mt-ed').value) $('mt-ed').value = $('mt-sd').value; });
  Array.prototype.forEach.call(document.querySelectorAll('[data-mt-when]'), function (b) { b.addEventListener('click', function () {
    var k = b.getAttribute('data-mt-when'), len = (mtEnd() && mtStart() && mtEnd() > mtStart()) ? mtEnd() - mtStart() : 36e5;
    var a = k === 'now' ? new Date(Math.ceil(Date.now() / 6e4) * 6e4) : mtNextAt(k === 'close' ? 23 : 6);
    if (k === 'open') len = Math.min(len, 2 * 36e5);   // 6 AM start: done before the 8 AM opening
    mtSetStart(a); mtSetEnd(new Date(a.getTime() + len)); mtHint();
  }); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-mt-len]'), function (b) { b.addEventListener('click', function () {
    var a = mtStart() || new Date(); mtSetEnd(new Date(a.getTime() + Number(b.getAttribute('data-mt-len')) * 6e4)); mtHint();
  }); });
  $('mt-form').addEventListener('submit', function (e) {
    e.preventDefault(); var h = mtHint(), title = $('mt-title').value.trim(), res = $('mt-res');
    if (title.length < 3) { res.textContent = 'Write a short title of what you’re updating.'; res.style.color = '#8A2A14'; $('mt-title').focus(); return; }
    if (!h) { res.textContent = 'Check the times above.'; res.style.color = '#8A2A14'; return; }
    var a = h.a < new Date() ? new Date() : h.a;
    var row = { title: title, details: $('mt-details').value.trim() || null, starts_at: a.toISOString(), ends_at: h.b.toISOString(), pause_orders: $('mt-pause').checked };
    var startsNow = a - Date.now() < 6e4 && row.pause_orders;
    if (startsNow && !window.confirm('Start maintenance now? Nobody can order online until ' + mtTime(h.b) + ' (or until you finish it).')) return;
    var btn = $('mt-save'); btn.disabled = true; res.textContent = ''; res.style.color = '#3F6421';
    var q = mtEdit ? sb.from('maintenance_windows').update(row).eq('id', mtEdit).select('id') : sb.from('maintenance_windows').insert(row).select('id');
    q.then(function (r) {
      btn.disabled = false;
      if (r.error) { res.textContent = r.error.message; res.style.color = '#8A2A14'; return; }
      if (!r.data || !r.data.length) { res.textContent = 'You need the Store settings access to set maintenance.'; res.style.color = '#8A2A14'; return; }
      toast(mtEdit ? 'Maintenance updated — customers see the new time now.' : startsNow ? 'Maintenance started — online ordering is paused.' : 'Maintenance scheduled — customers can see it now.');
      mtResetForm(); mtLoad();
    });
  });
  $('mt-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-mt-act]'); if (!b) return; var id = b.getAttribute('data-id'), w = mtById(id), k = b.getAttribute('data-mt-act'); if (!w) return;
    if (k === 'note') {
      var inp = document.querySelector('[data-mt-note="' + id + '"]'), txt = inp.value.trim(); if (!txt) { inp.focus(); return; }
      mtUpd(id, { progress: (w.progress || []).concat([{ at: new Date().toISOString(), text: txt }]) }, 'Note posted — customers see it now.');
    } else if (k === 'plus') mtUpd(id, { ends_at: new Date(new Date(w.ends_at).getTime() + 30 * 6e4).toISOString() }, 'Extended by 30 minutes — the new time shows to customers.');
    else if (k === 'finish') { if (window.confirm('Finish “' + w.title + '” now and reopen online orders?')) mtUpd(id, { finished_at: new Date().toISOString() }, 'Maintenance finished — online ordering is back to normal.'); }
    else if (k === 'cancel') { if (window.confirm('Cancel “' + w.title + '”? Customers will no longer see it.')) mtUpd(id, { status: 'cancelled' }, 'Maintenance cancelled.'); }
    else if (k === 'edit') {
      mtEdit = w.id; $('mt-title').value = w.title; $('mt-details').value = w.details || ''; $('mt-pause').checked = !!w.pause_orders;
      mtSetStart(w.starts_at); mtSetEnd(w.ends_at); $('mt-fh').textContent = 'Edit: ' + w.title; $('mt-save').textContent = 'SAVE CHANGES'; $('mt-cancel-edit').hidden = false; mtHint();
      $('mt-title').scrollIntoView({ block: 'center' }); $('mt-title').focus();
    }
  });
  $('mt-off').addEventListener('click', function () {
    var run = MW.filter(function (w) { return mtState(w) === 'now'; })[0];
    if (run) { if (window.confirm('Finish “' + run.title + '” now and reopen online orders?')) mtUpd(run.id, { finished_at: new Date().toISOString() }, 'Maintenance finished — online ordering is back to normal.'); return; }
    // an old-style switch with no schedule behind it
    sb.from('store_settings').update({ maintenance: false }).eq('id', 1).select('maintenance, maintenance_msg, maintenance_until, ordering_open').single().then(function (r) {
      if (r.error) { toast(r.error.message, true); return; } mtDraw(r.data); if ($('s-ordering_open')) $('s-ordering_open').checked = !!r.data.ordering_open; toast('Maintenance OFF — online ordering is open again.');
    });
  });
  setInterval(function () { if (!document.hidden && !$('mt-pill').hidden) mtLoad(); }, 60000);

  function loadSettings() {
    sb.from('store_settings').select('*').eq('id', 1).single().then(function (r) {
      if (r.error) return toast(r.error.message, true);
      SETS.forEach(function (k) { $('s-' + k).checked = !!r.data[k]; }); mtDraw(r.data);
      $('s-announcement').value = r.data.announcement || '';
      loadZones(); $('s-zone_pin_max_m').value = r.data.zone_pin_max_m || 150;
      $('s-delivery_fee').value = r.data.delivery_fee || 0; $('s-delivery_base_km').value = r.data.delivery_base_km != null ? r.data.delivery_base_km : 2; $('s-delivery_per_km').value = r.data.delivery_per_km || 0; $('s-delivery_road_factor').value = r.data.delivery_road_factor || 1.3; $('s-delivery_max_km').value = r.data.delivery_max_km || ''; $('s-delivery_min_order').value = r.data.delivery_min_order || ''; $('s-delivery_note').value = r.data.delivery_note || '';
      storePin = r.data.store_lat != null ? { lat: r.data.store_lat, lng: r.data.store_lng } : null;
      if (storePin) setTimeout(function () { setPin(storePin.lat, storePin.lng); }, 50); else setPin(null, null);
      $('s-prep_green_min').value = r.data.prep_green_min || 5; $('s-prep_amber_min').value = r.data.prep_amber_min || 10; $('s-alarm_repeat').checked = r.data.alarm_repeat !== false;
      timing = { g: r.data.prep_green_min || 5, a: r.data.prep_amber_min || 10, repeat: r.data.alarm_repeat !== false };
    });
  }
  $('settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var patch = { announcement: $('s-announcement').value.trim().slice(0, 200) };
    SETS.forEach(function (k) { patch[k] = $('s-' + k).checked; });
    var g = parseInt($('s-prep_green_min').value, 10), a = parseInt($('s-prep_amber_min').value, 10);
    if (!(g >= 1) || !(a > g)) { toast('Amber must be more minutes than green.', true); return; }
    patch.prep_green_min = g; patch.prep_amber_min = a; patch.alarm_repeat = $('s-alarm_repeat').checked;
    var num = function (id) { var v = $(id).value.trim(); return v === '' ? null : Number(v); };
    var fee = num('s-delivery_fee'), mk = num('s-delivery_max_km'), mo = num('s-delivery_min_order'), la = num('s-store_lat'), ln = num('s-store_lng');
    if (fee != null && !(fee >= 0 && fee <= 5000)) return toast('Delivery fee should be ₱0 to ₱5,000.', true);
    if ((la == null) !== (ln == null) || (la != null && !(la >= -90 && la <= 90 && ln >= -180 && ln <= 180))) return toast('Enter both store pin numbers, or neither.', true);
    if (patch.delivery && la == null) return toast('Set the store pin before turning on delivery.', true);
    var bk = num('s-delivery_base_km'), pk = num('s-delivery_per_km'), rf = num('s-delivery_road_factor');
    if (bk != null && !(bk >= 0 && bk <= 100)) return toast('Base km should be 0 to 100.', true);
    if (pk != null && !(pk >= 0 && pk <= 1000)) return toast('Per-km price should be ₱0 to ₱1,000.', true);
    if (rf != null && !(rf >= 1 && rf <= 2)) return toast('Road factor should be between 1 and 2.', true);
    patch.delivery_base_km = bk == null ? 2 : Math.round(bk * 10) / 10; patch.delivery_per_km = Math.round(pk || 0); patch.delivery_road_factor = rf == null ? 1.3 : Math.round(rf * 100) / 100;
    patch.delivery_fee = Math.round(fee || 0); patch.delivery_max_km = mk; patch.delivery_min_order = mo == null ? null : Math.round(mo);
    var zm = num('s-zone_pin_max_m'); if (zm != null && !(zm >= 30 && zm <= 1000)) return toast('Pin distance should be 30 to 1,000 m.', true); patch.zone_pin_max_m = zm == null ? 150 : Math.round(zm);
    patch.delivery_note = $('s-delivery_note').value.trim() || null; patch.store_lat = la; patch.store_lng = ln;
    timing = { g: g, a: a, repeat: patch.alarm_repeat };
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
  // shared with assets/rider-kpi.js (Rider performance)
  window.TBBAdmin = { sb: sb, api: api, esc: esc, toast: toast, can: can, isOwner: isOwner, me: function () { return acct; }, riders: function () { return riders; }, reloadRiders: function () { return loadRiders(true) || Promise.resolve(); } };
  window.TBBAdmin.ring = function () { ringMessage(); }; window.TBBAdmin.note = function (t, b, g) { sysNote(t, b, g); }; window.TBBAdmin.alarm = function (t) { catAlarm(t); }; // used by assets/catering-admin.js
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
    var g = d.gcash || {};
    $('g-mode').textContent = !g.has_secret ? 'NOT SET UP' : g.mode === 'live' ? 'LIVE — real GCash payments' : 'TEST MODE — no real money';
    $('g-mode').className = 'pill ' + (!g.has_secret ? '' : g.mode === 'live' ? 'ok' : 'wait');
    $('g-sk').value = ''; $('g-sk').placeholder = g.has_secret ? 'Saved: ' + g.secret_masked + ' — leave blank to keep' : 'xnd_…';
    $('g-tk').value = ''; $('g-tk').placeholder = g.has_token ? 'Saved — leave blank to keep' : 'Paste the token from Xendit → Settings → Webhooks';
    $('g-webhook').textContent = g.webhook_url || '';
    var h = d.hitpay || {};
    $('hp-env-' + (h.env === 'production' ? 'prod' : 'sand')).checked = true;
    $('hp-mode').textContent = !h.has_key ? 'NOT SET UP' : h.env === 'production' ? (h.has_salt ? 'LIVE — real payments' : 'LIVE — add the webhook salt') : 'TEST MODE — sandbox, no real money';
    $('hp-mode').className = 'pill ' + (!h.has_key ? '' : h.env === 'production' && h.has_salt ? 'ok' : 'wait');
    $('hp-key').value = ''; $('hp-key').placeholder = h.has_key ? 'Saved: ' + h.key_masked + ' — leave blank to keep' : 'Paste from HitPay → Settings → API Keys';
    $('hp-salt').value = ''; $('hp-salt').placeholder = h.has_salt ? 'Saved — leave blank to keep' : 'Paste from HitPay → Developers → Webhook Endpoints → your webhook';
    $('hp-webhook').textContent = h.webhook_url || '';
    drawPaymongo(d.paymongo || {});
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
    if (env === 'production' && !window.confirm('Switch to LIVE payments? Nobody is charged until you turn it on for customers.')) return;
    api('save_payment', { env: env, public_key: $('pay-pk').value.trim(), secret_key: $('pay-sk').value.trim() }).then(function (d) {
      if (d.error) { paySteps([['no', 'Keys not saved. ' + d.error]]); return toast(d.error, true); }
      drawPayment(d); loadSettings(); connectMaya(env, d.shared_test_keys);
    }).catch(function () { paySteps([['no', 'No connection. Try again.']]); });
  });
  /* one tap: keys saved → checked with Maya → webhook registered → (live only) turn on for customers */
  function paySteps(l) { $('pay-steps').hidden = false; $('pay-go').hidden = true; $('pay-steps').innerHTML = l.map(function (x) { return '<li style="color:' + (x[0] === 'no' ? '#A3341C' : x[0] === 'ok' ? '#2B6A1F' : '#6B5A45') + '">' + (x[0] === 'ok' ? '✅ ' : x[0] === 'no' ? '❌ ' : '⏳ ') + esc(x[1]) + '</li>'; }).join(''); }
  function connectMaya(env, shared) {
    var live = env === 'production', L = [['ok', 'Keys saved (' + (live ? 'LIVE' : 'test mode') + ')'], ['wait', 'Checking the keys with Maya…']], b = $('pay-connect');
    b.disabled = true; $('pay-result').textContent = ''; paySteps(L);
    api('test_payment').then(function (t) {
      var ok = !t.error && t.public_key === 'OK' && t.secret_key === 'OK';
      L[1] = ok ? ['ok', 'Maya accepted both keys'] : ['no', t.error || 'Maya said: public key ' + t.public_key + ', secret key ' + t.secret_key + '. ' + (t.hint || '')];
      if (!ok) { b.disabled = false; return paySteps(L); }
      if (shared) { b.disabled = false; L.push(['ok', 'These are Maya’s shared test keys, so no webhook is needed. Paste your own keys once Maya approves you.']); return paySteps(L); }
      L.push(['wait', 'Setting up the webhook…']); paySteps(L);
      return api('register_webhooks').then(function (w) {
        b.disabled = false; var bad = w.error || Object.keys(w.results).filter(function (k) { return ['registered', 'already set'].indexOf(w.results[k]) < 0; }).map(function (k) { return k + ': ' + w.results[k]; }).join(' · ');
        L[2] = bad ? ['no', 'Webhook not set up. ' + bad] : ['ok', 'Webhook registered. Paid orders update by themselves']; paySteps(L);
        api('get_payment').then(drawPayment); $('pay-go').hidden = !!bad || !live;
      });
    }).catch(function () { b.disabled = false; L[L.length - 1] = ['no', 'No connection. Tap CONNECT MAYA again.']; paySteps(L); });
  }
  $('pay-on').addEventListener('click', function () {
    if (!window.confirm('Turn on LIVE Maya payments? Customers will be charged real money, paid into your Maya Business account.')) return;
    var b = this; b.disabled = true;
    sb.from('store_settings').update({ accept_online: true }).eq('id', 1).then(function (r) { b.disabled = false; if (r.error) return toast(r.error.message, true); b.textContent = '✓ ON FOR CUSTOMERS'; b.disabled = true; loadSettings(); toast('Maya is on. Now place one small real order to check it.'); });
  });
  $('pay-wh-copy').addEventListener('click', function () { var u = $('pay-webhook').textContent; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { toast('Webhook URL copied.'); }, function () { toast('Select the address and copy it by hand.', true); }); });
  $('hp-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var env = $('hp-env-prod').checked ? 'production' : 'sandbox';
    if (env === 'production' && !window.confirm('Save LIVE HitPay keys? Customers will be charged real money once “Accept online payment with HitPay” is on.')) return;
    api('save_hitpay', { env: env, api_key: $('hp-key').value.trim(), salt: $('hp-salt').value.trim() }).then(function (d) {
      if (d.error) return toast(d.error, true);
      drawPayment(d); toast('HitPay settings saved.'); loadSettings();
    });
  });
  $('hp-test').addEventListener('click', function () {
    $('hp-result').textContent = 'Checking with HitPay…';
    api('test_hitpay').then(function (d) { $('hp-result').textContent = d.error ? d.error : 'Mode: ' + d.mode + ' · API key: ' + d.api_key + ' · Webhook salt: ' + d.salt + (d.hint ? ' — ' + d.hint : ''); });
  });
  /* ---------- PayMongo: save key → test → set up webhook → (live only) turn on for customers ---------- */
  var PM_NAMES = { qrph: 'QR Ph (GCash, Maya, any bank app)', gcash: 'GCash', paymaya: 'Maya', card: 'Visa / Mastercard', grab_pay: 'GrabPay', shopee_pay: 'ShopeePay', dob: 'Online banking (BPI, UnionBank)', billease: 'BillEase' };
  function drawPaymongo(m) {
    $('pgm-mode').textContent = !m.has_key ? 'NOT SET UP' : m.mode === 'live' ? (m.has_webhook ? 'LIVE — real payments' : 'LIVE — set up the webhook') : 'TEST MODE — no real money';
    $('pgm-mode').className = 'pill ' + (!m.has_key ? '' : m.mode === 'live' && m.has_webhook ? 'ok' : 'wait');
    $('pgm-key').value = ''; $('pgm-key').placeholder = m.has_key ? 'Saved: ' + m.key_masked + ' — leave blank to keep' : 'sk_test_… or sk_live_…';
    $('pgm-wsec').value = ''; $('pgm-wsec').placeholder = m.has_webhook ? 'Saved — leave blank to keep' : 'Only if PayMongo already has this webhook (whsk_…)';
    $('pgm-webhook').textContent = m.webhook_url || '';
    $('pgm-wh').disabled = !m.has_key || !!m.has_webhook; $('pgm-wh').textContent = m.has_webhook ? '✓ WEBHOOK SET UP' : 'SET UP WEBHOOK';
    var on = m.methods || ['qrph'];
    $('pgm-methods').innerHTML = (m.all_methods || ['qrph']).map(function (k) { return '<label class="toggle"><input type="checkbox" data-pm="' + esc(k) + '"' + (on.indexOf(k) >= 0 ? ' checked' : '') + '><span><strong>' + esc(PM_NAMES[k] || k) + '</strong>' + (k === 'qrph' ? '<small>On for every PayMongo account. Lowest fee.</small>' : '<small>Tick only after PayMongo has activated it for you.</small>') + '</span></label>'; }).join('');
  }
  $('pgm-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var k = $('pgm-key').value.trim(), methods = Array.prototype.map.call(document.querySelectorAll('#pgm-methods input[data-pm]:checked'), function (x) { return x.getAttribute('data-pm'); });
    if (/^sk_live_/.test(k) && !window.confirm('Save your LIVE PayMongo key? Customers are charged real money only after you turn on “Accept online payment with PayMongo”.')) return;
    api('save_paymongo', { secret_key: k, webhook_secret: $('pgm-wsec').value.trim(), methods: methods }).then(function (d) {
      if (d.error) return toast(d.error, true);
      drawPayment(d); loadSettings(); toast('PayMongo settings saved.');
    }).catch(function () { toast('No connection. Try again.', true); });
  });
  $('pgm-test').addEventListener('click', function () {
    $('pgm-result').textContent = 'Checking with PayMongo…';
    api('test_paymongo').then(function (d) {
      $('pgm-result').textContent = d.error ? d.error : 'Mode: ' + d.mode + ' · Secret key: ' + d.secret_key + ' · Webhook: ' + d.webhook +
        (d.methods_on && d.methods_on.length ? ' · Active at PayMongo: ' + d.methods_on.map(function (x) { return PM_NAMES[x] || x; }).join(', ') : '') +
        (d.ticked_not_active && d.ticked_not_active.length ? ' — Not active yet, untick: ' + d.ticked_not_active.map(function (x) { return PM_NAMES[x] || x; }).join(', ') : '');
    }).catch(function () { $('pgm-result').textContent = 'No connection. Try again.'; });
  });
  $('pgm-wh').addEventListener('click', function () {
    var b = this; b.disabled = true; $('pgm-result').textContent = 'Setting up the webhook with PayMongo…';
    api('paymongo_webhook').then(function (d) {
      if (d.error) { b.disabled = false; $('pgm-result').textContent = d.error; return; }
      drawPayment(d); $('pgm-result').textContent = '✓ Webhook set up. Paid orders and top-ups now update by themselves.';
    }).catch(function () { b.disabled = false; $('pgm-result').textContent = 'No connection. Try again.'; });
  });
  $('s-accept_paymongo').addEventListener('change', function () {
    var on = this.checked, el = this;
    if (on && !window.confirm('Turn on LIVE PayMongo payments? Customers will be charged real money, paid into your PayMongo account. The separate Maya, GCash and HitPay buttons hide while PayMongo is on.')) { el.checked = false; return; }
    sb.from('store_settings').update({ accept_paymongo: on }).eq('id', 1).then(function (r) {
      if (r.error) { el.checked = !on; return toast(r.error.message, true); }
      toast(on ? 'PayMongo is on. Place one small real order to check it.' : 'PayMongo is off.');
    });
  });
  $('s-accept_hitpay').addEventListener('change', function () {
    var on = this.checked, el = this;
    sb.from('store_settings').update({ accept_hitpay: on }).eq('id', 1).then(function (r) {
      if (r.error) { el.checked = !on; return toast(r.error.message, true); }
      toast(on ? 'HitPay is on — customers can pay online.' : 'HitPay is off.');
    });
  });
  $('g-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var sk = $('g-sk').value.trim();
    if (/^xnd_production_/.test(sk) && !window.confirm('Save your LIVE Xendit key? Customers will be charged real money once you turn on “Accept GCash”.')) return;
    api('save_gcash', { secret_key: sk, callback_token: $('g-tk').value.trim() }).then(function (d) {
      if (d.error) return toast(d.error, true);
      drawPayment(d); toast('GCash settings saved.'); loadSettings();
    });
  });
  $('g-test').addEventListener('click', function () {
    $('g-result').textContent = 'Checking with Xendit…';
    api('test_gcash').then(function (d) { $('g-result').textContent = d.error ? d.error : 'Mode: ' + d.mode + ' · Secret key: ' + d.secret_key + ' · Callback token: ' + d.callback_token + (d.hint ? ' — ' + d.hint : ''); });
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


  /* ---------- customers, points & customer brain ---------- */
  var members = [], mOrders = [], mVisits = [], loy = null, vFound = null, openId = null;
  var METHOD = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', debit_card: 'Debit card', credit_card: 'Credit card', other: 'Other' };
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function normPh(p) { p = String(p || '').replace(/[\s-]/g, ''); return p.indexOf('+63') === 0 ? '0' + p.slice(3) : p; }
  function manila(d) { return new Date(new Date(d).getTime() + 8 * 3600e3); }
  function fmtDate(d) { return d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'; }
  function hourLabel(h) { var a = h % 12 || 12; return a + (h < 12 ? ' AM' : ' PM'); }
  function onlinePay(o) {
    if (o.payment_method === 'cash') return 'Cash (online order)';
    var f = String(o.maya_fund_source || '').toLowerCase();
    if (/qr/.test(f)) return 'QR Ph (online)';
    if (/wallet|paymaya|maya/.test(f)) return 'Maya wallet (online)';
    if (/card|visa|master|jcb|amex/.test(f)) return 'Card (online)';
    return 'Maya (online)';
  }
  // Every purchase a member made, online or at the counter, as one event list
  var PWL = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', qrph: 'QR Ph', card: 'Card', debit_card: 'Debit card', credit_card: 'Credit card', other: 'Other' };
  function eventsFor(id) {
    var ev = [];
    mOrders.forEach(function (o) {
      if (o.customer_id !== id || !isSale(o)) return;
      var past = o.entry_source === 'backdated';
      ev.push({ at: past ? o.created_at : (o.paid_at || o.created_at), amount: o.total, channel: past || o.payment_method === 'cash' ? 'In store' : 'Online',
        pay: o.paid_with ? PWL[o.paid_with] || o.paid_with : onlinePay(o), type: o.order_type, notes: o.notes,
        items: (o.items || []).map(function (l) { return { name: l.name, size: l.size, flavor: l.flavor, coffee: l.coffee_based, qty: l.qty || 1 }; }) });
    });
    mVisits.forEach(function (v) {
      if (v.customer_id !== id) return;
      ev.push({ at: v.visited_at, amount: v.amount, channel: 'In store', pay: METHOD[v.payment_method] || v.payment_method, type: null, notes: null,
        items: String(v.items || '').split(',').map(function (x) { return { name: x.trim(), qty: 1 }; }).filter(function (x) { return x.name; }) });
    });
    return ev.sort(function (a, b) { return a.at < b.at ? 1 : -1; });
  }
  function top(map, n) { return Object.keys(map).sort(function (a, b) { return map[b] - map[a]; }).slice(0, n); }
  function bump(m, k, n) { if (k) m[k] = (m[k] || 0) + (n || 1); }
  function brain(ev) {
    var b = { visits: ev.length, spent: 0, items: {}, variants: {}, sizes: {}, flavors: {}, coffee: 0, hours: {}, days: {}, months: {}, years: {}, chan: {}, pay: {}, types: {}, notes: [] };
    ev.forEach(function (e) {
      b.spent += e.amount; var d = manila(e.at);
      bump(b.hours, d.getUTCHours()); bump(b.days, d.getUTCDay());
      bump(b.months, d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0')); bump(b.years, d.getUTCFullYear());
      bump(b.chan, e.channel); bump(b.pay, e.pay); bump(b.types, e.type === 'dine_in' ? 'Dine-in' : e.type === 'take_out' ? 'Take-out' : null);
      if (e.notes) b.notes.push({ at: e.at, text: e.notes });
      e.items.forEach(function (it) {
        bump(b.items, it.name, it.qty); bump(b.sizes, it.size, it.qty); bump(b.flavors, it.flavor, it.qty); if (it.coffee) b.coffee += it.qty;
        bump(b.variants, [it.name, it.size, it.flavor, it.coffee ? 'coffee-based' : null].filter(Boolean).join(' · '), it.qty);
      });
    });
    if (ev.length > 1) { var span = (new Date(ev[0].at) - new Date(ev[ev.length - 1].at)) / 864e5; b.every = span / (ev.length - 1); }
    b.last = ev.length ? ev[0].at : null; b.first = ev.length ? ev[ev.length - 1].at : null;
    return b;
  }
  function bars(labels, vals, h) {
    var mx = Math.max.apply(null, vals.concat([1]));
    return '<div style="display:flex;align-items:flex-end;gap:3px;height:' + (h || 80) + 'px">' + vals.map(function (v, i) {
      return '<div title="' + esc(labels[i]) + ': ' + v + '" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:3px;height:100%"><div style="width:100%;border-radius:4px 4px 0 0;background:' + (v ? '#3F6421' : '#EFE6D3') + ';height:' + Math.max(3, Math.round(v / mx * ((h || 80) - 18))) + 'px"></div><span style="font-size:10px;color:#6B5A45;white-space:nowrap">' + esc(labels[i]) + '</span></div>';
    }).join('') + '</div>';
  }
  function loadClub() {
    Promise.all([
      sb.from('customers').select('*').order('created_at', { ascending: false }).limit(1000),
      sb.from('orders').select('customer_id,total,created_at,paid_at,payment_status,payment_method,maya_fund_source,paid_with,gateway,entry_source,order_type,notes,is_test,items').not('customer_id', 'is', null).limit(5000),
      sb.from('store_visits').select('*').order('visited_at', { ascending: false }).limit(5000),
      sb.from('loyalty_settings').select('*').eq('id', 1).single()
    ]).then(function (r) {
      var e = r.filter(function (x) { return x.error; })[0];
      if (e) { toast('Could not load customers: ' + e.error.message, true); return; }
      members = r[0].data; mOrders = r[1].data; mVisits = r[2].data; loy = r[3].data;
      drawLoy(); drawMembers(); if (openId) openProfile(openId);
    });
    drawDeleted();
  }
  // Accounts customers deleted themselves (no names or numbers are kept)
  function drawDeleted() {
    if (!$('c-del-rows')) return;
    sb.from('customer_deletions').select('*').order('deleted_at', { ascending: false }).limit(200).then(function (r) {
      if (r.error) { $('c-deleted').hidden = true; return; }
      $('c-deleted').hidden = false;
      var rows = r.data || [];
      $('c-del-empty').hidden = rows.length > 0;
      $('c-del-rows').innerHTML = rows.map(function (d) {
        return '<tr style="border-top:1px solid #EFE6D3"><td style="padding:8px">' + esc(stamp(d.deleted_at)) + '</td><td>' + esc(d.card_no || '') + '</td><td>' + esc(d.tier ? d.tier.charAt(0).toUpperCase() + d.tier.slice(1) : '') + '</td><td>' + esc(d.member_since ? stamp(d.member_since).split(',')[0] : '') + '</td><td>' + Number(d.points_given_up || 0).toLocaleString('en-PH') + '</td><td>' + Number(d.orders_kept || 0) + '</td><td>' + (d.via === 'back office' ? 'Back office' : 'Customer') + '</td></tr>';
      }).join('');
    });
  }
  function drawLoy() {
    // Points program settings: the Owner, or a team member the Owner gave "Points program" access (Team tab)
    if ($('loy-form')) $('loy-form').hidden = !(isOwner() || (acct && acct.can_points_program));
    $('l-enabled').checked = loy.enabled;
    $('l-pesos').value = loy.points_per_peso > 0 ? Math.round(1 / loy.points_per_peso) : '';
    $('l-welcome').value = loy.welcome_points == null ? '' : loy.welcome_points;
    $('l-redeem').value = loy.redeem_note || '';
    $('l-popup').checked = loy.popup_enabled; $('l-delay').value = loy.popup_delay_s;
    var tiers = loy.tiers || {}; ['silver', 'gold', 'platinum'].forEach(function (k) { var t = tiers[k] || {}; $('l-' + k).value = t.benefits || ''; $('l-' + k + '-mult').value = t.multiplier || 1; if ($('l-' + k + '-min')) $('l-' + k + '-min').value = t.min_spend || ''; });
    $('l-window').value = loy.tier_window_months || 10;
    $('l-family').value = loy.max_family == null ? 3 : loy.max_family;
    $('l-note').textContent = loy.enabled ? '' : 'Points are OFF until you set your rule and switch them on. Members can still join.';
    drawEarn();
  }
  // Points on purchases (app/website orders and counter check-ins). Owner-only; every flip is logged.
  function drawEarn() {
    var on = loy.earn_enabled !== false;
    $('l-earn').checked = on; $('l-earn').disabled = !isOwner();
    $('l-earn-t').innerHTML = 'Earn points on app orders <span class="pill ' + (on && loy.enabled ? 'ok' : '') + '">' + (on && loy.enabled ? 'ON' : 'OFF') + '</span>';
    var who = loy.earn_changed_at ? 'Last turned ' + (on ? 'on' : 'off') + ' ' + stamp(loy.earn_changed_at) + (loy.earn_changed_by ? ' by ' + loy.earn_changed_by : '') + '.' : '';
    if (!loy.enabled) who = (who ? who + ' ' : '') + 'The points program above is off, so no purchase points are given either way.';
    if (!isOwner()) who = (who ? who + ' ' : '') + 'Only the Owner can change this switch.';
    $('l-earn-who').textContent = who;
    sb.from('points_switch_log').select('*').order('changed_at', { ascending: false }).limit(10).then(function (r) {
      var rows = (r && r.data) || [];
      $('l-earn-log-wrap').hidden = !rows.length;
      $('l-earn-log').innerHTML = rows.map(function (x) { return '<div style="display:flex;justify-content:space-between;gap:10px;border-top:1px solid #EFE6D3;padding:5px 0"><span>' + (x.earn_enabled ? 'Turned ON' : 'Turned OFF') + ' · ' + esc(x.changed_by_name || '') + '</span><span>' + esc(stamp(x.changed_at)) + '</span></div>'; }).join('');
    });
  }
  $('l-earn').addEventListener('change', function () {
    var el = this, want = el.checked;
    if (!isOwner()) { el.checked = !want; return; }
    var msg = want ? 'Turn ON points on app orders?\n\nPaid app and website orders and counter check-ins will earn points again from now on. Orders paid while it was off stay without points.'
                   : 'Turn OFF points on app orders?\n\nPaid app and website orders and counter check-ins will stop earning points here. New members still get welcome points, and members keep and can still use the points they have.';
    if (!confirm(msg)) { el.checked = !want; return; }
    el.disabled = true;
    sb.from('loyalty_settings').update({ earn_enabled: want }).eq('id', 1).select().single().then(function (r) {
      el.disabled = false;
      if (r.error) { el.checked = !want; toast(r.error.message, true); return; }
      loy = r.data; drawEarn(); toast(want ? 'Points on app orders are ON.' : 'Points on app orders are OFF. Welcome points still work.');
    });
  });
  $('loy-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var pesos = parseInt($('l-pesos').value, 10), welcome = $('l-welcome').value === '' ? null : parseInt($('l-welcome').value, 10);
    if ($('l-enabled').checked && !(pesos >= 1)) { toast('Set how many pesos earn 1 point before switching points on.', true); return; }
    if ((parseInt($('l-platinum-min').value, 10) || 0) <= (parseInt($('l-gold-min').value, 10) || 0)) { toast('Platinum must need more spend than Gold.', true); return; }
    sb.from('loyalty_settings').update({
      enabled: $('l-enabled').checked, points_per_peso: pesos >= 1 ? 1 / pesos : null, welcome_points: welcome,
      redeem_note: $('l-redeem').value.trim() || null, popup_enabled: $('l-popup').checked,
      popup_delay_s: Math.min(60, Math.max(3, parseInt($('l-delay').value, 10) || 8)), updated_at: new Date().toISOString(),
      // keep every tier setting (spend threshold, multiplier) — never drop fields the form doesn't show
      tiers: ['silver', 'gold', 'platinum'].reduce(function (o, k) { var t = Object.assign({}, (loy.tiers || {})[k]); t.label = t.label || k.charAt(0).toUpperCase() + k.slice(1); t.benefits = $('l-' + k).value.trim(); t.multiplier = Math.min(5, Math.max(1, parseFloat($('l-' + k + '-mult').value) || 1)); t.min_spend = k === 'silver' ? 0 : Math.max(1, parseInt($('l-' + k + '-min').value, 10) || t.min_spend || 0); o[k] = t; return o; }, {}),
      tier_window_months: Math.min(24, Math.max(1, parseInt($('l-window').value, 10) || 10)), peso_per_point: pesos >= 1 ? pesos : loy.peso_per_point,
      max_family: Math.min(10, Math.max(0, parseInt($('l-family').value, 10) || 0))
    }).eq('id', 1).select().single().then(function (r) {
      if (r.error) { toast(r.error.message, true); return; }
      loy = r.data; drawLoy(); toast('Points program saved.');
    });
  });
  function drawMembers() {
    var q = $('c-search').value.trim().toLowerCase(), month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0);
    var since30 = Date.now() - 30 * 864e5, active = 0, pts = 0;
    var rows = members.map(function (m) { var b = brain(eventsFor(m.id)); if (b.last && new Date(b.last) > since30) active++; pts += m.points; return { m: m, b: b }; });
    $('c-k-members').textContent = members.length;
    $('c-k-new').textContent = members.filter(function (m) { return new Date(m.created_at) >= month; }).length;
    $('c-k-active').textContent = active; $('c-k-points').textContent = pts.toLocaleString('en-PH');
    rows = rows.filter(function (x) { return !q || x.m.name.toLowerCase().indexOf(q) > -1 || x.m.phone.indexOf(q.replace(/\s/g, '')) > -1 || String(x.m.card_no || '').toLowerCase().indexOf(q) > -1; });
    $('c-empty').hidden = members.length > 0;
    $('c-rows').innerHTML = rows.map(function (x) {
      return '<tr data-id="' + x.m.id + '" style="border-top:1px solid #EFE6D3;cursor:pointer"><td style="padding:10px 8px;font-weight:700">' + esc(x.m.name) + '</td><td>' + esc(x.m.phone) + '</td><td>' + (x.m.tier ? '<span class="pill tier-' + x.m.tier + '">' + x.m.tier.toUpperCase() + '</span>' : '—') + '</td><td>' + x.m.points + '</td><td>' + x.b.visits + '</td><td>' + T.peso(x.b.spent) + '</td><td>' + fmtDate(x.b.last) + '</td><td>' + (x.m.marketing_opt_in ? '<span class="pill ok">YES</span>' : '<span class="pill">NO</span>') + '</td></tr>';
    }).join('');
  }
  $('c-search').addEventListener('input', drawMembers);
  var CHEAD = ['Name', 'Mobile', 'Email', 'Birthday', 'Member since', 'TBB card', 'Level', 'Points', 'Visits', 'Total spent (PHP)', 'Average order (PHP)', 'First purchase', 'Last purchase', 'Favorite'];
  function crow(m) { var b = brain(eventsFor(m.id)); return [m.name, phTxt(m.phone), m.email, m.birthday, stamp(m.created_at), m.card_no || '', m.tier ? m.tier.charAt(0).toUpperCase() + m.tier.slice(1) : '', m.points, b.visits, b.spent, b.visits ? Math.round(b.spent / b.visits) : '', stamp(b.first), stamp(b.last), top(b.variants, 1)[0] || '']; }
  $('c-export').addEventListener('click', function () { download('brewbox-customers-' + today(), CHEAD, members.map(crow)); toast(members.length + ' customers exported.'); });
  function exportMember(m) {
    sb.from('points_ledger').select('*').eq('customer_id', m.id).order('created_at', { ascending: false }).limit(5000).then(function (r) {
      var rows = [crow(m), [], ['PURCHASES'], ['Date & time', 'Channel', 'Payment', 'Order type', 'Items', 'Amount (PHP)', 'Notes']]
        .concat(eventsFor(m.id).map(function (e) { return [stamp(e.at), e.channel, e.pay, e.type === 'dine_in' ? 'Dine-in' : e.type === 'take_out' ? 'Take-out' : '', e.items.map(function (i) { return i.qty + '× ' + [i.name, i.size, i.flavor].filter(Boolean).join(' · '); }).join('; '), e.amount, e.notes]; }));
      if (!r.error) rows = rows.concat([[], ['POINTS HISTORY'], ['Date & time', 'Points', 'Reason', 'Order']], (r.data || []).map(function (p) { return [stamp(p.created_at), p.delta, p.reason, p.order_ref]; }));
      download('customer-' + m.name + '-' + m.phone, CHEAD, rows);
    });
  }
  $('c-rows').addEventListener('click', function (e) { var tr = e.target.closest('tr[data-id]'); if (tr) { openProfile(tr.dataset.id); $('c-profile').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });

  function stat(label, val) { return '<div class="kpi" style="background:#F5EEDF"><b style="font-size:22px">' + val + '</b><span>' + label + '</span></div>'; }
  function openProfile(id) {
    var m = members.filter(function (x) { return x.id === id; })[0]; if (!m) { $('c-profile').hidden = true; openId = null; return; }
    openId = id; var ev = eventsFor(id), b = brain(ev);
    var favs = top(b.items, 5), hours = top(b.hours, 2).map(function (h) { return hourLabel(+h); }), day = top(b.days, 1).map(function (d) { return DAYS[d]; })[0];
    var chan = Object.keys(b.chan).map(function (k) { return k + ' ' + Math.round(b.chan[k] * 100 / b.visits) + '%'; }).join(' · ');
    var pay = top(b.pay, 3).map(function (k) { return k + ' (' + b.pay[k] + ')'; }).join(' · ');
    var P = $('c-profile'); P.hidden = false;
    P.innerHTML = '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start"><div><h2 style="font-size:28px">' + esc(m.name) + '</h2><p style="color:#6B5A45">' + esc(m.phone) + (m.email ? ' · ' + esc(m.email) : '') + (m.birthday ? ' · Birthday ' + new Date(m.birthday).toLocaleDateString('en-PH', { month: 'long', day: 'numeric' }) : '') + ' · Member since ' + fmtDate(m.created_at) + '</p></div><div style="display:flex;gap:8px"><button class="abtn" type="button" id="cp-export">EXPORT</button><button class="abtn ghost" type="button" id="cp-close">CLOSE</button></div></div>' +
      '<div class="kpis">' + stat('POINTS', m.points) + stat('VISITS', b.visits) + stat('TOTAL SPENT', T.peso(b.spent)) + stat('AVERAGE ORDER', b.visits ? T.peso(Math.round(b.spent / b.visits)) : '—') + '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px;border-top:1px solid #EFE6D3;padding-top:14px">' +
        '<form id="cp-tier" style="display:flex;flex-direction:column;gap:8px"><span class="flabel">TBB CARD ' + esc(m.card_no || '') + '</span>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="cp-tierv" style="font:inherit;min-height:42px;padding:6px 12px;border-radius:12px;border:1px solid #CDBF9F"><option value="">Member (no level)</option><option value="silver">Silver</option><option value="gold">Gold</option><option value="platinum">Platinum</option></select><button class="abtn primary" type="submit">SAVE LEVEL</button></div>' +
          '<small id="cp-tierlog" style="color:#6B5A45">' + (m.tier_since ? 'Since ' + fmtDate(m.tier_since) : '') + '</small></form>' +
        '<div style="display:flex;flex-direction:column;gap:8px"><span class="flabel">SIGN IN ON A NEW PHONE</span><small style="color:#6B5A45">Check it’s really them (ID or their registered number), then make a one-time code. It works for 15 minutes.</small><div><button class="abtn" type="button" id="cp-code">MAKE SIGN-IN CODE</button></div><b id="cp-codev" style="font-family:Fraunces,Georgia,serif;font-size:30px;letter-spacing:.18em"></b></div>' +
        '<div style="display:flex;flex-direction:column;gap:6px"><span class="flabel">FAMILY ON THIS CARD</span><div id="cp-family" style="font-size:14px">Loading…</div><span class="flabel" style="padding-top:6px">FINGERPRINT / FACE SIGN-IN</span><div id="cp-pk" style="font-size:14px">…</div></div>' +
      '</div>' +
      (b.visits ? (function () {
        var H = [], HL = []; for (var h = 6; h <= 23; h++) { H.push(b.hours[h] || 0); HL.push(h % 12 || 12); }
        var D = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return b.days[i] || 0; });
        var M = [], ML = [], now = manila(new Date()); for (var k = 11; k >= 0; k--) { var dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1)); var key = dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0'); M.push(b.months[key] || 0); ML.push(dt.toLocaleString('en-PH', { month: 'short', timeZone: 'UTC' })); }
        var list = function (m, n) { var t = top(m, n); return t.length ? t.map(function (f) { return esc(f) + ' <span style="color:#6B5A45">×' + m[f] + '</span>'; }).join('<br>') : '—'; };
        return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;font-size:14px;line-height:1.55">' +
          '<div><span class="flabel">FAVORITE ORDERS</span><br>' + list(b.variants, 5) + '</div>' +
          '<div><span class="flabel">SIZES · FLAVORS</span><br>' + (top(b.sizes, 3).map(function (k) { return esc(k) + ' ×' + b.sizes[k]; }).join(' · ') || 'No sizes yet') + '<br>' + (top(b.flavors, 3).map(function (k) { return esc(k) + ' ×' + b.flavors[k]; }).join(' · ') || 'No flavors yet') + (b.coffee ? '<br>Coffee-based add-on ×' + b.coffee : '') + '</div>' +
          '<div><span class="flabel">HABITS</span><br>' + (hours.length ? 'Usually around ' + hours.join(' / ') : '—') + (day ? ', mostly ' + day + 's' : '') + '<br>' + (b.every ? 'Comes back every ~' + Math.max(1, Math.round(b.every)) + ' days' : 'One visit so far') + '<br>First ' + fmtDate(b.first) + ' · Last ' + fmtDate(b.last) + '<br>' + Object.keys(b.years).sort().map(function (y) { return y + ': ' + b.years[y] + ' visits'; }).join(' · ') + '</div>' +
          '<div><span class="flabel">HOW THEY BUY</span><br>' + chan + (Object.keys(b.types).length ? '<br>' + Object.keys(b.types).map(function (k) { return k + ' ×' + b.types[k]; }).join(' · ') : '') + '<br>' + esc(pay) + '</div>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px">' +
          '<div><span class="flabel">TIME OF DAY</span>' + bars(HL, H) + '</div>' +
          '<div><span class="flabel">DAY OF WEEK</span>' + bars(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], D) + '</div>' +
          '<div><span class="flabel">VISITS · LAST 12 MONTHS</span>' + bars(ML, M) + '</div></div>' +
          (b.notes.length ? '<div><span class="flabel">REQUESTS & NOTES</span><div style="font-size:14px">' + b.notes.slice(0, 8).map(function (n) { return '<div style="border-top:1px solid #EFE6D3;padding:6px 0">“' + esc(n.text) + '” <span style="color:#6B5A45">· ' + fmtDate(n.at) + '</span></div>'; }).join('') + '</div></div>' : '');
      })()
        : '<p style="color:#6B5A45">No paid orders or counter visits yet — the brain fills in as they buy.</p>') +
      '<form id="cp-pts" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;border-top:1px solid #EFE6D3;padding-top:14px"><div class="field" style="width:130px"><label for="cp-delta">Points (+ or −)</label><input id="cp-delta" type="number" step="1" placeholder="+50"></div><div class="field" style="flex:1;min-width:200px"><label for="cp-reason">Reason</label><input id="cp-reason" maxlength="120" placeholder="e.g. Birthday treat, redeemed free drink"></div><button class="abtn primary" type="submit">APPLY POINTS</button></form>' +
      '<form id="cp-notes" style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end"><div class="field" style="flex:1;min-width:240px"><label for="cp-note">Staff notes (private)</label><input id="cp-note" maxlength="300" value="' + esc(m.notes || '') + '" placeholder="e.g. Likes less sugar"></div><label style="display:flex;gap:6px;align-items:center;font-size:14px;min-height:46px" title="For customers who ask not to get any text from us"><input type="checkbox" id="cp-nosms"' + (m.sms_opt_out ? ' checked' : '') + '> No texts at all</label><button class="abtn" type="submit">SAVE</button></form>' +
      '<div><span class="flabel">POINTS HISTORY</span><div id="cp-ledger" style="font-size:14px;color:#4A3B2C">Loading…</div></div>' +
      '<div><span class="flabel">RECENT PURCHASES</span><div style="font-size:14px">' + (ev.slice(0, 10).map(function (e) { return '<div style="display:flex;justify-content:space-between;gap:8px;border-top:1px solid #EFE6D3;padding:6px 0"><span>' + fmtDate(e.at) + ' · ' + e.channel + ' · ' + esc(e.pay) + '<br><span style="color:#6B5A45">' + esc(e.items.map(function (i) { return (i.qty > 1 ? i.qty + '× ' : '') + [i.name, i.size, i.flavor].filter(Boolean).join(' '); }).join(', ')) + '</span></span><strong>' + T.peso(e.amount) + '</strong></div>'; }).join('') || '<span style="color:#6B5A45">None yet.</span>') + '</div></div>' +
      (isOwner() ? '<div style="border-top:1px solid #EFE6D3;padding-top:12px"><button class="abtn ghost" type="button" id="cp-del" style="color:#8A2A14">DELETE MEMBER</button> <small style="color:#6B5A45">Use when the customer asks to be removed. Their wallet must be at ₱0. Past orders and wallet records stay for your records as “Deleted customer”.</small></div>' : '');
    $('cp-close').onclick = function () { P.hidden = true; openId = null; };
    $('cp-export').onclick = function () { exportMember(m); };
    sb.from('points_ledger').select('*').eq('customer_id', id).order('created_at', { ascending: false }).limit(50).then(function (r) {
      $('cp-ledger').innerHTML = (r.data || []).map(function (l) { return '<div style="display:flex;justify-content:space-between;border-top:1px solid #EFE6D3;padding:6px 0"><span>' + fmtDate(l.created_at) + ' · ' + esc(l.reason) + '</span><strong style="color:' + (l.delta > 0 ? '#2F4D18' : '#8A2A14') + '">' + (l.delta > 0 ? '+' : '') + l.delta + '</strong></div>'; }).join('') || 'No points yet.';
    });
    $('cp-tierv').value = m.tier || '';
    sb.from('tier_log').select('*').eq('customer_id', id).order('changed_at', { ascending: false }).limit(5).then(function (r) {
      if (r.data && r.data.length) $('cp-tierlog').innerHTML = r.data.map(function (l) { return fmtDate(l.changed_at) + ': ' + (l.old_tier || 'member') + ' → ' + (l.new_tier || 'member'); }).join('<br>');
    });
    $('cp-tier').onsubmit = function (e) {
      e.preventDefault(); var v = $('cp-tierv').value || null;
      if ((v || null) === (m.tier || null)) { toast('That is already their level.'); return; }
      if (!window.confirm('Set ' + m.name + '’s TBB card to ' + (v ? v.charAt(0).toUpperCase() + v.slice(1) : 'Member (no level)') + '?')) return;
      sb.from('customers').update({ tier: v, updated_at: new Date().toISOString() }).eq('id', id).then(function (r) { if (r.error) toast(r.error.message, true); else { toast('Level saved.'); loadClub(); } });
    };
    $('cp-code').onclick = function () {
      sb.rpc('admin_signin_code', { p_customer: id }).then(function (r) {
        if (r.error) { toast(r.error.message, true); return; }
        $('cp-codev').textContent = r.data; toast('Give this code to ' + m.name + '. It works once, for 15 minutes.');
      });
    };
    function family() {
      Promise.all([sb.from('customer_family').select('id,name,joined_at,invite_expires').eq('customer_id', id).order('created_at'), sb.from('member_passkeys').select('id,family_id,label,created_at,last_used_at').eq('customer_id', id)]).then(function (r) {
        var fam = r[0].data || [], pks = r[1].data || [];
        $('cp-family').innerHTML = fam.map(function (f) { return '<div style="display:flex;justify-content:space-between;gap:8px;border-top:1px solid #EFE6D3;padding:4px 0"><span>' + esc(f.name) + ' <small style="color:#6B5A45">' + (f.joined_at ? 'joined ' + fmtDate(f.joined_at) : 'invite not used') + '</small></span><button class="abtn ghost" type="button" data-frm="' + f.id + '">REMOVE</button></div>'; }).join('') || '<span style="color:#6B5A45">None</span>';
        $('cp-pk').innerHTML = pks.length ? pks.length + ' phone(s) · last used ' + fmtDate(pks.reduce(function (a, k) { return k.last_used_at && k.last_used_at > a ? k.last_used_at : a; }, '') || null) + ' <button class="abtn ghost" type="button" id="cp-pkoff">TURN OFF ALL</button>' : '<span style="color:#6B5A45">Not turned on</span>';
        Array.prototype.forEach.call(document.querySelectorAll('[data-frm]'), function (b) { b.onclick = function () { if (window.confirm('Remove this family member from the card? They will be signed out.')) sb.from('customer_family').delete().eq('id', b.dataset.frm).then(function (x) { if (x.error) toast(x.error.message, true); else { toast('Removed.'); family(); } }); }; });
        if ($('cp-pkoff')) $('cp-pkoff').onclick = function () { if (window.confirm('Turn off fingerprint sign-in for this card (for example, a lost phone)?')) sb.from('member_passkeys').delete().eq('customer_id', id).then(function (x) { if (x.error) toast(x.error.message, true); else { toast('Turned off.'); family(); } }); };
      });
    }
    family();
    $('cp-pts').onsubmit = function (e) {
      e.preventDefault(); var d = parseInt($('cp-delta').value, 10), why = $('cp-reason').value.trim();
      if (!d) { toast('Enter the number of points, e.g. 50 or -100.', true); return; }
      if (why.length < 2) { toast('Add a short reason.', true); return; }
      sb.from('points_ledger').insert({ customer_id: id, delta: d, reason: why }).then(function (r) {
        if (r.error) { toast(/negative/i.test(r.error.message) ? 'Not enough points for that.' : r.error.message, true); return; }
        toast((d > 0 ? 'Added ' : 'Removed ') + Math.abs(d) + ' points.'); loadClub();
      });
    };
    $('cp-notes').onsubmit = function (e) {
      e.preventDefault();
      sb.from('customers').update({ notes: $('cp-note').value.trim() || null, sms_opt_out: $('cp-nosms').checked, updated_at: new Date().toISOString() }).eq('id', id).then(function (r) { if (r.error) toast(r.error.message, true); else { toast('Saved.'); loadClub(); } });
    };
    if ($('cp-del')) $('cp-del').onclick = function () {
      // same safe delete as the customer's own "Delete my account" (Owner only)
      var w = window.prompt('Delete ' + m.name + '’s account? Their name, mobile, card and ' + Number(m.points || 0).toLocaleString('en-PH') + ' points are removed. Past orders and wallet records stay as “Deleted customer”. This can’t be undone.\n\nType DELETE to confirm.');
      if (w == null) return;
      if (w.trim().toUpperCase() !== 'DELETE') { toast('Not deleted. Type DELETE to confirm.', true); return; }
      var btn = $('cp-del'); btn.disabled = true;
      sb.rpc('staff_delete_customer', { p: { id: id, confirm: 'DELETE' } }).then(function (r) {
        btn.disabled = false;
        if (r.error) { toast(r.error.message, true); return; }
        var d = r.data || {};
        if (d.deleted) { toast('Member deleted. ' + (d.orders_kept || 0) + ' past orders kept as “Deleted customer”.'); openId = null; $('c-profile').hidden = true; loadClub(); return; }
        var why = {
          wallet_balance: 'Their TBB Wallet still has ₱' + Number(d.balance || 0).toLocaleString('en-PH') + '. It must be at ₱0 before the account can be deleted.',
          open_order: 'They have an order in progress. Finish or cancel it first.',
          open_topup: 'A wallet top-up is still being checked. Finish it first.',
          open_wallet_request: 'Their wallet request is still open. Answer it first.',
          open_catering: 'They have a catering booking that’s still open. Finish or cancel it first.',
          owner_only: 'Only the Owner can delete a member.',
          not_found: 'This member is already gone. Refresh the list.',
          confirm_delete: 'Type DELETE to confirm.'
        }[d.error] || 'Could not delete. Please try again.';
        toast(why, true);
      });
    };
  }

  // Counter check-in
  function findMember() {
    var ph = normPh($('v-phone').value); vFound = null; $('v-save').disabled = true;
    var card = String($('v-phone').value || '').trim().toUpperCase();
    if (/^TBB-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(card)) {
      sb.from('customers').select('id,name,points').eq('card_no', card).maybeSingle().then(function (r) {
        if (!r.data) { $('v-who').textContent = 'No member with that card.'; $('v-who').style.color = '#8A2A14'; return; }
        vFound = r.data; $('v-who').textContent = '✓ ' + r.data.name + ' · ' + r.data.points + ' points'; $('v-who').style.color = '#2F4D18'; $('v-save').disabled = false;
      });
      return;
    }
    if (!/^09\d{9}$/.test(ph)) { $('v-who').textContent = 'Enter an 11-digit mobile number, e.g. 0917 123 4567.'; $('v-who').style.color = '#8A2A14'; return; }
    sb.from('customers').select('id,name,points').eq('phone', ph).maybeSingle().then(function (r) {
      if (!r.data) { $('v-who').textContent = 'Not a member yet. Ask them to join at thebrewbox.onrender.com — it takes a minute.'; $('v-who').style.color = '#7A4A12'; return; }
      vFound = r.data; $('v-who').textContent = '✓ ' + r.data.name + ' · ' + r.data.points + ' points'; $('v-who').style.color = '#2F4D18'; $('v-save').disabled = false;
    });
  }
  $('v-find').addEventListener('click', findMember);
  $('v-phone').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); findMember(); } });
  $('v-phone').addEventListener('input', function () { vFound = null; $('v-save').disabled = true; $('v-who').textContent = ''; });
  $('visit-form').addEventListener('submit', function (e) {
    e.preventDefault(); if (!vFound) return;
    var amt = parseInt($('v-amount').value, 10);
    if (!(amt >= 0)) { toast('Enter the amount paid.', true); return; }
    $('v-save').disabled = true;
    sb.from('store_visits').insert(Object.assign({ customer_id: vFound.id, amount: amt, payment_method: $('v-method').value, items: $('v-items').value.trim() || null }, $('v-when').value ? { visited_at: new Date($('v-when').value).toISOString() } : {})).then(function (r) {
      if (r.error) { toast(r.error.message, true); $('v-save').disabled = false; return; }
      toast('Visit saved for ' + vFound.name + '.');
      $('v-phone').value = ''; $('v-amount').value = ''; $('v-items').value = ''; $('v-when').value = ''; $('v-who').textContent = ''; vFound = null; loadClub();
    });
  });


  /* ---------- calendar day filter + backdated (past) orders ---------- */
  function ymdLocal(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  $('o-day').max = ymdLocal(new Date());
  $('o-day').addEventListener('change', function () {
    if (!this.value) return;
    filter = 'day'; Array.prototype.forEach.call(document.querySelectorAll('.fbtn[data-f]'), function (x) { x.setAttribute('aria-pressed', 'false'); });
    loadOrders();
  });
  var poLines = [];
  function poProduct() { return products.filter(function (p) { return p.id === $('po-prod').value; })[0]; }
  function poFill() {
    var p = poProduct(); if (!p) return;
    var sizes = (p.sizes || []).filter(function (z) { return Number(z.price) > 0; });
    $('po-size').innerHTML = (p.sizes || []).map(function (z, i) { return Number(z.price) > 0 ? '<option value="' + i + '">' + esc(z.label) + ' · ' + T.peso(z.price) + '</option>' : ''; }).join('');
    $('po-size').disabled = sizes.length < 2;
    var fl = p.flavors || []; $('po-flavor-f').hidden = !fl.length;
    $('po-flavor').innerHTML = fl.map(function (f, i) { return '<option value="' + i + '">' + esc(f) + '</option>'; }).join('');
    $('po-coffee-f').hidden = !p.is_freeze; $('po-coffee').checked = false;
  }
  function poDraw() {
    var t = 0;
    $('po-lines').innerHTML = poLines.map(function (l, i) { t += l.total; var m = [l.size, l.bean, l.flavor, l.coffee_based ? 'Coffee-based' : null].filter(Boolean).join(' · ');
      return '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;border-top:1px solid #EFE6D3;padding:6px 0"><span>' + l.qty + '× ' + esc(l.name) + (m ? ' <span style="color:#6B5A45">(' + esc(m) + ')</span>' : '') + '</span><span style="display:flex;gap:10px;align-items:center"><strong>' + T.peso(l.total) + '</strong><button type="button" class="abtn ghost" data-rm="' + i + '" style="min-height:32px;padding:0 10px">✕</button></span></div>'; }).join('') || '<span style="color:#6B5A45">No items yet.</span>';
    $('po-total').textContent = T.peso(t);
  }
  $('po-lines').addEventListener('click', function (e) { var b = e.target.closest('[data-rm]'); if (b) { poLines.splice(+b.dataset.rm, 1); poDraw(); } });
  $('po-prod').addEventListener('change', poFill);
  $('po-add').addEventListener('click', function () {
    var p = poProduct(); if (!p) return;
    var z = (p.sizes || [])[+$('po-size').value]; if (!z) return toast('This item has no price set.', true);
    var qty = Math.max(1, Math.min(50, parseInt($('po-qty').value, 10) || 1)), coffee = !!(p.is_freeze && $('po-coffee').checked);
    var unit = Number(z.price) + (coffee ? 80 : 0);
    poLines.push({ id: p.id, name: p.name, size: (p.sizes.length > 1 || z.label !== 'Regular') ? z.label : null, flavor: (p.flavors || []).length ? p.flavors[+$('po-flavor').value] : null, coffee_based: coffee, qty: qty, unit: unit, total: unit * qty });
    $('po-qty').value = 1; poDraw();
  });
  function poReset() {
    poLines = []; var now = new Date(Date.now() - 864e5);
    $('po-date').value = ymdLocal(now); $('po-date').max = ymdLocal(new Date()); $('po-time').value = '09:00';
    ['po-phone', 'po-name', 'po-notes'].forEach(function (k) { $(k).value = ''; });
    $('po-prod').innerHTML = products.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + ' — ' + esc(p.category) + '</option>'; }).join('');
    poFill(); poDraw();
  }
  $('past-open').addEventListener('click', function () { poReset(); $('past-form').hidden = false; $('past-form').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('past-close').addEventListener('click', function () { $('past-form').hidden = true; });
  $('past-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!poLines.length) return toast('Add at least one item.', true);
    var when = new Date($('po-date').value + 'T' + ($('po-time').value || '00:00') + ':00');
    if (isNaN(when) || when > new Date()) return toast('Pick a date and time that has already happened.', true);
    var ph = normPh($('po-phone').value);
    if ($('po-phone').value.trim() && !/^09\d{9}$/.test(ph)) return toast('Enter an 11-digit mobile number, or leave it blank.', true);
    var total = poLines.reduce(function (t, l) { return t + l.total; }, 0);
    var A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', rnd = ''; for (var i = 0; i < 4; i++) rnd += A[Math.floor(Math.random() * A.length)];
    var ref = 'TBB-' + String(when.getFullYear()).slice(2) + String(when.getMonth() + 1).padStart(2, '0') + String(when.getDate()).padStart(2, '0') + '-' + rnd;
    var member = ph ? members.filter(function (m) { return m.phone === ph; })[0] : null;
    sb.from('orders').insert({
      ref: ref, created_at: when.toISOString(), paid_at: when.toISOString(), customer_name: $('po-name').value.trim() || (member ? member.name : 'Walk-in'), phone: ph || '—',
      order_type: $('po-type').value, items: poLines, subtotal: total, total: total, notes: $('po-notes').value.trim() || null,
      payment_method: 'cash', paid_with: $('po-paid').value, payment_status: 'paid', status: 'completed', entry_source: 'backdated',
      customer_id: member ? member.id : null
    }).then(function (r) {
      if (r.error) return toast('Could not save: ' + r.error.message, true);
      toast('Past order ' + ref + ' saved' + (member ? ' to ' + member.name + '’s history' : '') + '.');
      $('past-form').hidden = true; $('o-day').value = ymdLocal(when); filter = 'day';
      Array.prototype.forEach.call(document.querySelectorAll('.fbtn[data-f]'), function (x) { x.setAttribute('aria-pressed', 'false'); });
      loadOrders(); loadClub();
    });
  });

  boot();

  /* ---------- Help requests (website Help & Support) ---------- */
  window.TBBSupport = (function () {
    var TOP = { order: 'My order', payment: 'Payment', account: 'Account / sign-in', points: 'Points / TBB card', feedback: 'Feedback', other: 'Other' };
    function load() {
      calls();
      var q = sb.from('support_requests').select('*').order('created_at', { ascending: false }).limit(200);
      if (!$('s-done').checked) q = q.eq('status', 'open');
      q.then(function (r) {
        if (r.error) { $('s-list').textContent = 'Could not load: ' + r.error.message; return; }
        $('s-list').innerHTML = r.data.map(function (x) {
          return '<div style="border-top:1px solid #EFE6D3;padding:10px 0;display:flex;flex-direction:column;gap:6px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>#' + x.id + ' · ' + esc(TOP[x.topic] || x.topic) + (x.order_ref ? ' · ' + esc(x.order_ref) : '') + '</strong><span class="pill ' + (x.status === 'open' ? 'wait' : 'ok') + '">' + x.status.toUpperCase() + '</span></div>' +
            '<span>' + esc(x.name) + ' · <a href="tel:' + esc(x.phone) + '">' + esc(x.phone) + '</a>' + (x.customer_id ? ' · member' : '') + ' · ' + new Date(x.created_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) + '</span>' +
            '<span style="background:#F5EEDF;border-radius:10px;padding:8px 10px">' + esc(x.message) + '</span>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap"><input data-note="' + x.id + '" value="' + esc(x.staff_note || '') + '" maxlength="300" placeholder="Staff note" style="flex:1;min-width:180px;font:inherit;min-height:38px;padding:6px 12px;border-radius:10px;border:1px solid #CDBF9F">' +
            '<button class="abtn ' + (x.status === 'open' ? 'primary' : '') + '" type="button" data-st="' + x.id + '" data-to="' + (x.status === 'open' ? 'done' : 'open') + '">' + (x.status === 'open' ? 'MARK DONE' : 'REOPEN') + '</button></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap"><input data-rep="' + x.id + '" maxlength="300" placeholder="Text a reply to ' + esc(String(x.name).split(' ')[0]) + '" style="flex:1;min-width:180px;font:inherit;min-height:38px;padding:6px 12px;border-radius:10px;border:1px solid #CDBF9F"><button class="abtn ghost" type="button" data-send="' + x.id + '">SEND TEXT</button></div></div>';
        }).join('') || '<p style="color:#6B5A45">Nothing waiting. 🎉</p>';
        Array.prototype.forEach.call(document.querySelectorAll('[data-send]'), function (b) {
          b.onclick = function () {
            var inp = document.querySelector('[data-rep="' + b.dataset.send + '"]'), msg = inp.value.trim(); if (msg.length < 2) { inp.focus(); return; }
            if (!window.TBBCRM) return; b.disabled = true;
            window.TBBCRM.fn('reply', { request_id: Number(b.dataset.send), message: 'The Brew Box: ' + msg }).then(function (r) { b.disabled = false; toast(r.note || r.error || 'Done.', !r.ok); if (r.ok) { inp.value = ''; load(); } });
          };
        });
        Array.prototype.forEach.call(document.querySelectorAll('#s-list [data-st]'), function (b) {
          b.onclick = function () {
            var id = b.dataset.st, done = b.dataset.to === 'done';
            sb.from('support_requests').update({ status: b.dataset.to, staff_note: document.querySelector('[data-note="' + id + '"]').value.trim() || null, handled_at: done ? new Date().toISOString() : null, handled_by: done ? me.id : null }).eq('id', id)
              .then(function (x) { if (x.error) toast(x.error.message, true); else { toast(done ? 'Marked done.' : 'Reopened.'); load(); badge(); } });
          };
        });
      });
    }
    function calls() { // in-app calls from the Help page: missed ones wait here for a call back
      sb.from('support_calls').select('*').order('started_at', { ascending: false }).limit(20).then(function (r) {
        var list = (r.data || []).filter(function (c) { return c.status === 'missed' && !c.called_back_at || Date.now() - new Date(c.started_at).getTime() < 864e5; });
        $('s-calls').hidden = !list.length;
        $('s-calls').innerHTML = '<h3 style="font-size:18px;margin-bottom:4px">In-app calls</h3>' + list.map(function (c) {
          var miss = c.status === 'missed' && !c.called_back_at;
          return '<div style="border-top:1px solid #EFE6D3;padding:8px 0;display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between"><span><strong>' + esc(c.name) + '</strong>' + (c.phone ? ' · <a href="tel:' + esc(c.phone) + '">' + esc(c.phone) + '</a>' : '') + ' · ' + new Date(c.started_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) + '</span>' +
            '<span style="display:flex;gap:8px;align-items:center"><span class="pill ' + (miss ? 'bad' : 'ok') + '">' + (miss ? 'MISSED' : c.called_back_at ? 'CALLED BACK' : c.status.toUpperCase()) + (c.secs ? ' · ' + Math.ceil(c.secs / 60) + ' MIN' : '') + '</span>' +
            (miss ? (c.phone ? '<a class="abtn primary" style="display:inline-flex;align-items:center;text-decoration:none" href="tel:' + esc(c.phone) + '">CALL BACK</a>' : '') + '<button class="abtn" type="button" data-cb="' + c.id + '">MARK CALLED BACK</button>' : '') + '</span></div>';
        }).join('');
        Array.prototype.forEach.call(document.querySelectorAll('[data-cb]'), function (b) { b.onclick = function () { sb.from('support_calls').update({ called_back_at: new Date().toISOString(), called_back_by: me.id }).eq('id', b.dataset.cb).then(function (x) { if (x.error) toast(x.error.message, true); else { calls(); badge(); } }); }; });
      });
    }
    function badge() {
      Promise.all([sb.from('support_requests').select('id', { count: 'exact', head: true }).eq('status', 'open'),
        sb.from('support_calls').select('id', { count: 'exact', head: true }).eq('status', 'missed').is('called_back_at', null)]).then(function (r) { var n = (r[0].count || 0) + (r[1].count || 0); $('s-badge').textContent = n; $('s-badge').hidden = !n; });
    }
    $('s-done').addEventListener('change', load);
    return { load: load, badge: badge };
  })();
  /* ---------- team (owner) ---------- */
  var team = [];
  var TEAM_VOID = false; // set to true once admin-api with the "void" area is deployed
  function areaBoxes(el, picked, prefix) {
    // "Void transactions" is held back here until the server's team rules include it (admin-api deploy); until then only the Owner voids.
    el.innerHTML = Object.keys(AREAS).filter(function (k) { return k !== 'void' || TEAM_VOID; }).map(function (k) {
      return '<label class="area"><input type="checkbox" data-area="' + k + '" id="' + prefix + k + '"' + (picked.indexOf(k) >= 0 ? ' checked' : '') + '><span><strong>' + esc(AREAS[k][0]) + '</strong><small>' + esc(AREAS[k][1]) + '</small></span></label>';
    }).join('');
  }
  function picked(el) { return Array.prototype.filter.call(el.querySelectorAll('input[data-area]'), function (i) { return i.checked; }).map(function (i) { return i.dataset.area; }); }
  function sameSet(a, b) { return a.length === b.length && a.every(function (x) { return b.indexOf(x) >= 0; }); }
  function roleFor(perms, current) { for (var r in PRESETS) if (r !== 'custom' && sameSet(perms, PRESETS[r])) return r; return current === 'custom' || !PRESETS[current] || !sameSet(perms, PRESETS[current]) ? 'custom' : current; }
  if ($('tm-form')) {
    areaBoxes($('tm-areas'), PRESETS.manager, 'tm-a-');
    $('tm-role').addEventListener('change', function () {
      var rider = $('tm-role').value === 'rider'; $('tm-areas-wrap').hidden = rider; $('tm-rider').hidden = !rider; $('tm-create').hidden = rider; $('tm-name').closest('.field').hidden = $('tm-email').closest('.field').hidden = rider;
      if (!rider && $('tm-role').value !== 'custom') areaBoxes($('tm-areas'), PRESETS[$('tm-role').value], 'tm-a-');
    });
    $('tm-areas').addEventListener('change', function () { $('tm-role').value = roleFor(picked($('tm-areas')), $('tm-role').value); });
    $('tm-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('tm-err'); err.hidden = true;
      var isRider = $('tm-role').value === 'rider'; if (isRider) return; // riders apply by themselves
      var body = { name: $('tm-name').value.trim(), email: $('tm-email').value.trim(), role: $('tm-role').value, perms: isRider ? ['deliver'] : picked($('tm-areas')) };
      if (isRider) { body.phone = $('tm-phone').value.trim(); body.vehicle = $('tm-vehicle').value.trim(); body.vehicle_model = $('tm-model').value.trim(); body.vehicle_color = $('tm-color').value.trim(); body.plate_no = $('tm-plate').value.trim(); }
      if (!body.name) { err.textContent = 'Enter the person’s name.'; err.hidden = false; return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(body.email)) { err.textContent = 'Enter a valid email address.'; err.hidden = false; return; }
      if (isRider && !/^(09\d{9}|\+639\d{9})$/.test((body.phone || '').replace(/[\s-]/g, ''))) { err.textContent = 'Enter the rider’s mobile number, e.g. 0917 123 4567.'; err.hidden = false; return; }
      if (!body.perms.length) { err.textContent = 'Tick at least one area.'; err.hidden = false; return; }
      var btn = $('tm-create'); btn.disabled = true; btn.textContent = 'CREATING…';
      api('team_create', body).then(function (d) {
        btn.disabled = false; btn.textContent = 'CREATE LOGIN';
        if (d.error) { err.textContent = d.error; err.hidden = false; return; }
        $('tm-name').value = ''; $('tm-email').value = ''; $('tm-phone').value = ''; $('tm-vehicle').value = ''; $('tm-model').value = ''; $('tm-color').value = ''; $('tm-plate').value = '';
        showSecret((isRider ? 'Rider login ready for ' : 'Login ready for ') + body.name, d.email, d.temp_password, isRider);
        if (isRider && d.email) raApi('setup_link', { email: d.email }).then(function (l) { if (l.setup_url) showSecret('Rider login ready for ' + body.name, d.email, d.temp_password, true, l.setup_url, l.phone); }).catch(function () {});
        loadTeam();
      }).catch(function () { btn.disabled = false; btn.textContent = 'CREATE LOGIN'; err.textContent = 'Could not reach the server. Try again.'; err.hidden = false; });
    });
    $('tm-copy').addEventListener('click', function () {
      var rider = $('tm-result').dataset.rider === '1';
      var link = $('tm-result').dataset.link, ph = $('tm-result').dataset.phone;
      if (rider && link) { var tp = $('tm-r-pass').textContent; var txt = 'Welcome to The Brew Box riders! 🛵\n\n1. Tap this link: ' + link + '\n2. Tap I AGREE, then USE THIS PASSWORD.\n\nNext time, open the TBB Rider app and sign in with your mobile number ' + ph + ' and your password.' + (/^[a-z]+\d{4}$/.test(tp) ? '\n\nIf the link doesn’t open: sign in with ' + ph + ' and temporary password ' + tp + '.' : '') + '\nForgot your password? Tap “Forgot password?” in the app to get a text code.';
        (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copied. Send it to the rider in Messenger.'); }, function () { toast('Select the link and copy it by hand.', true); }); return; }
      var txt = (rider ? 'TBB Rider app (open it in Chrome or Safari, then tap INSTALL APP)\nLink: https://rider-tbb.onrender.com/rider.html' : 'The Brew Box back office (BACK OFFICE TBB app)\nLink: https://backoffice-tbb.onrender.com/admin.html') + '\nEmail: ' + $('tm-r-email').textContent + '\nTemporary password: ' + $('tm-r-pass').textContent + '\nYou will set your own password when you first sign in.';
      (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copied. Send it to them privately.'); }, function () { toast('Select the password and copy it by hand.', true); });
    });
    $('tm-done').addEventListener('click', function () { $('tm-result').hidden = true; $('tm-r-pass').textContent = ''; });
  }
  function showSecret(title, email, pass, rider, link, phone) { $('tm-result').dataset.rider = rider ? '1' : ''; $('tm-result').dataset.link = link || ''; $('tm-result').dataset.phone = phone || ''; $('tm-r-rider').hidden = !link; $('tm-r-link').textContent = link || ''; $('tm-r-title').textContent = title; $('tm-r-email').textContent = rider && phone ? phone + ' (mobile number)' : email; $('tm-r-pass').textContent = pass || '(no change)'; $('tm-copy').textContent = link ? 'COPY WELCOME MESSAGE' : 'COPY LOGIN DETAILS'; $('tm-result').hidden = false; $('tm-result').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  /* ---------- rider applications (owner) ---------- */
  var raStatus = 'pending', raData = null;
  function raApi(action, extra) {
    return sb.auth.getSession().then(function (s) {
      return fetch(T.fn(action === 'delete_blocked' ? 'rider-blocks' : 'rider-admin'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) }).then(function (r) { return r.json(); });
    });
  }
  function raChip(ok, text, warn) { return '<span style="display:inline-flex;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:800;background:' + (ok ? '#E4F2DC;color:#2B6A1F' : warn ? '#FFF1C9;color:#7A5200' : '#FDE1DE;color:#A3341C') + '">' + (ok ? '✓ ' : '⚠ ') + esc(text) + '</span>'; }
  function raLoad() {
    if (!isOwner() || !$('ra-list')) return;
    $('ra-list').innerHTML = '<p style="color:#6B5A45">Loading…</p>';
    raApi('list', { status: raStatus }).then(function (d) {
      if (d.error) { $('ra-list').innerHTML = '<p class="err">' + esc(d.error) + '</p>'; return; }
      raData = d; var n = d.counts.pending || 0; $('ra-badge').hidden = !n; $('ra-badge').textContent = n + ' waiting';
      $('ra-list').innerHTML = d.applications.length ? d.applications.map(function (a) {
        var c = a.checks || {}, chips = [
          raChip(!!a.has_password, a.has_password ? 'Made their own password' : 'No password yet', true),
          raChip(!!a.terms_at, a.terms_at ? 'Accepted rider terms' : 'Rider terms not accepted', !a.terms_at),
          a.phone_verified_at ? raChip(true, 'Mobile verified') : a.email_verified_at ? raChip(true, 'Email verified') : raChip(false, 'Not verified — call to confirm', true),
          raChip(c.age >= 18, 'Age ' + c.age),
          c.id_name_match == null ? raChip(false, 'ID name not read', true) : raChip(c.id_name_match >= 70, 'Name on ID ' + c.id_name_match + '%', c.id_name_match >= 40),
          raChip(c.id_birthdate_found, c.id_birthdate_found ? 'Birthdate on ID' : 'Birthdate not found on ID', true),
          c.license_name_match == null ? raChip(false, 'License name not read', true) : raChip(c.license_name_match >= 70, 'Name on license ' + c.license_name_match + '%', c.license_name_match >= 40),
          raChip(c.one_face && c.blink_seen, c.one_face && c.blink_seen ? 'Live face + blink' : 'Face/blink not confirmed', true),
          c.plate_on_another_rider ? raChip(false, 'Plate used by a current rider') : '', c.plate_on_another_application ? raChip(false, 'Plate also on ' + c.plate_on_another_application, true) : ''
        ].join(' ');
        var img = function (u, l) { return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener" style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:#4A3B2C;text-decoration:none"><img src="' + esc(u) + '" alt="' + l + '" style="width:100%;aspect-ratio:1.4;object-fit:cover;border-radius:12px;background:#EFE6D3">' + l + ' ↗</a>' : ''; };
        return '<article style="border:1px solid #E6D7BC;border-radius:18px;padding:14px;display:flex;flex-direction:column;gap:10px;background:#FFFDF8">' +
          '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><strong style="font-size:18px">' + esc(a.full_name) + '</strong><div style="font-size:13px;color:#6B5A45">' + esc(a.ref) + ' · applied ' + new Date(a.created_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '</div></div>' +
          '<div style="font-size:14px;text-align:right">📱 ' + esc(a.phone) + (a.email ? '<br>✉ ' + esc(a.email) : '') + '</div></div>' +
          '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">' + img(a.id_url, 'ID: ' + esc(a.id_type)) + img(a.license_url, 'Driver’s license') + img(a.selfie_url, 'Live face') + '</div>' +
          '<div style="font-size:14px;display:grid;grid-template-columns:auto 1fr;gap:2px 12px"><span style="color:#6B5A45">Birthdate</span><span>' + esc(a.birthdate) + '</span><span style="color:#6B5A45">Address</span><span>' + esc(a.address) + '</span><span style="color:#6B5A45">Motorcycle</span><span>' + esc(a.vehicle_model) + ' · ' + esc(a.vehicle_color) + ' · <b>' + esc(a.plate_no) + '</b></span>' + (a.review_note ? '<span style="color:#6B5A45">Note</span><span>' + esc(a.review_note) + '</span>' : '') + '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' + chips + '</div>' +
          '<p style="font-size:12.5px;color:#6B5A45;margin:0">Check that the face matches the ID photo, that the license isn’t expired, and that there are no glasses, mask or cap. The automatic chips help, but they can’t spot a fake ID.</p>' +
          (a.status === 'pending' ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn primary" type="button" data-raact="approve" data-id="' + a.id + '">✓ APPROVE</button><button class="abtn ghost" type="button" data-raact="reject" data-id="' + a.id + '">REJECT</button><button class="abtn ghost" type="button" data-raact="block" data-id="' + a.id + '" style="color:#A3341C">⛔ BLOCK</button></div>' :
           a.status === 'blocked' ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn" type="button" data-raact="delete_blocked" data-id="' + a.id + '" data-nm="' + esc(a.full_name) + '" style="background:#A3341C;color:#fff">🗑 DELETE</button></div>' : a.status === 'approved' ? '<div><button class="abtn ghost" type="button" data-raact="block" data-id="' + a.id + '" style="color:#A3341C">⛔ BLOCK THIS RIDER</button></div>' : '') +
          '</article>';
      }).join('') : '<p style="color:#6B5A45;margin:0">Nothing here.</p>';
      $('ra-bl').innerHTML = (d.blocklist || []).length ? d.blocklist.map(function (x) { return '<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;border:1px solid #F1C9C1;border-radius:12px;padding:8px 12px;font-size:14px"><span><b>' + esc(x.full_name || '—') + '</b> · ' + esc(x.phone || '') + ' · ' + esc(x.plate_no || '') + (x.reason ? '<br><span style="color:#6B5A45">' + esc(x.reason) + '</span>' : '') + '</span><span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><button class="abtn ghost" type="button" data-raunblock="' + x.id + '">UNBLOCK</button><button class="abtn" type="button" data-raact="delete_blocked" data-block="' + x.id + '" data-nm="' + esc(x.full_name || 'this person') + '" style="background:#A3341C;color:#fff">🗑 DELETE</button></span></div>'; }).join('') : '<p style="color:#6B5A45;margin:0">No one is blocked.</p>';
    }).catch(function () { $('ra-list').innerHTML = '<p class="err">No connection.</p>'; });
    sb.from('admins').select('user_id,name,phone,plate_no,active,blocked_at').eq('role', 'rider').order('name').then(function (r) {
      $('ra-riders').innerHTML = (r.data || []).filter(function (x) { return !x.blocked_at; }).map(function (x) { return '<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;border:1px solid #E6D7BC;border-radius:12px;padding:8px 12px;font-size:14px"><span><b>' + esc(x.name) + '</b> · ' + esc(x.phone || '') + ' · ' + esc(x.plate_no || '') + (x.active ? '' : ' · off') + '</span><button class="abtn ghost" type="button" data-rablockrider="' + x.user_id + '" style="color:#A3341C">⛔ BLOCK</button></div>'; }).join('') || '<p style="color:#6B5A45;margin:0">No riders.</p>';
    });
  }
  if ($('ra-box')) {
    $('ra-tabs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-ra]'); if (!b) return; raStatus = b.dataset.ra;
      Array.prototype.forEach.call(this.querySelectorAll('[data-ra]'), function (x) { x.className = 'abtn ' + (x === b ? 'primary' : 'ghost'); }); raLoad();
    });
    if ($('tm-ra-copy')) $('tm-ra-copy').addEventListener('click', function () { $('ra-copy').click(); });
    $('ra-copy').addEventListener('click', function () { var u = 'https://rider-tbb.onrender.com/rider-apply.html'; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { toast('Apply link copied. Share it on Messenger or Gmail: it opens the TBB Rider app page, where riders apply and install the app.'); }).catch(function () { toast(u); }); });
    $('ra-box').addEventListener('click', function (e) {
      var b = e.target.closest('[data-raact],[data-raunblock],[data-rablockrider]'); if (!b) return;
      var act = b.dataset.raact, body = {};
      if (b.dataset.raunblock) { act = 'unblock'; body.block_id = Number(b.dataset.raunblock); }
      else if (b.dataset.rablockrider) { act = 'block'; body.user_id = b.dataset.rablockrider; }
      else if (b.dataset.block) body.block_id = Number(b.dataset.block);
      else body.id = b.dataset.id;
      if (act === 'delete_blocked' && !confirmBox('Delete ' + b.dataset.nm + ' for good? This removes their application, their ID, license and face photos, and the block. It can’t be undone. If they apply again, you decide again.')) return;
      if (act === 'block') { var why = window.prompt('Why are you blocking? (kept on the block list, not sent to them)'); if (why === null) return; body.note = why; if (!confirmBox('Block for good? Their mobile, plate and name can’t apply or sign in again until you unblock.')) return; }
      if (act === 'reject') { var nt = window.prompt('Reason (optional). Tick OK to text them a polite “not approved” message.'); if (nt === null) return; body.note = nt; }
      var ap = act === 'approve' && raData ? raData.applications.filter(function (x) { return x.id === body.id; })[0] : null, own = !!(ap && ap.has_password);
      if (act === 'approve' && !confirmBox(own ? 'Approve ' + ap.full_name + '? They can start right away with the password they made. Nothing to send.' : 'Approve this rider? They haven’t made a password yet. In the rider app they tap “APPROVED ALREADY? CREATE MY PASSWORD”. Nothing to send.')) return;
      b.disabled = true;
      raApi(act, body).then(function (r) {
        b.disabled = false; if (r.error) return toast(r.error, true);
        toast(act === 'approve' && own ? 'Approved ✓ ' + r.name + ' is signed in automatically on their phone. Nothing to send.' : act === 'approve' ? 'Approved ✓ In the rider app they tap “CREATE MY PASSWORD”. Nothing to send.' : act === 'delete_blocked' ? (r.note || 'Deleted ✓') : act === 'reject' ? 'Rejected.' : act === 'block' ? 'Blocked.' : (r.note || 'Unblocked.'));
        raLoad(); if (act === 'approve' || act === 'block' || act === 'delete_blocked') loadTeam();
      }).catch(function () { b.disabled = false; toast('No connection.', true); });
    });
  }

  function loadTeam() {
    if (!isOwner() || !$('tm-list')) return;
    if (!raData) raLoad();
    Promise.all([api('team_list'), sb.rpc('points_access_list')]).then(function (r) {
      var d = r[0]; if (d.error) { $('tm-list').innerHTML = '<p class="err">' + esc(d.error) + '</p>'; return; }
      var pa = {}; ((r[1] && r[1].data) || []).forEach(function (x) { pa[x.user_id] = x.can_points_program; });
      team = (d.team || []).map(function (m) { m.can_points_program = !!pa[m.user_id]; return m; }); drawTeam();
    });
  }
  function drawTeam() {
    $('tm-list').innerHTML = team.map(function (m) {
      var owner = m.role === 'owner';
      var status = owner ? '<span class="pill ok">OWNER</span>' : m.active === false ? '<span class="pill bad">SWITCHED OFF</span>' : m.must_change_password ? '<span class="pill wait">WAITING FOR FIRST SIGN-IN</span>' : '<span class="pill ok">ACTIVE</span>';
      var chips = owner ? '<span class="chip">Everything, including payments and team</span>' : m.role === 'rider' ? '<span class="chip">🛵 Rider portal · assigned deliveries only</span>' + (m.phone ? '<span class="chip">☎ ' + esc(m.phone) + '</span>' : '') + (m.vehicle ? '<span class="chip">' + esc(m.vehicle) + '</span>' : '') : (m.perms || []).map(function (k) { return '<span class="chip">' + esc(AREAS[k] ? AREAS[k][0] : k) + '</span>'; }).join('');
      var seen = m.last_sign_in_at ? 'Last sign-in ' + new Date(m.last_sign_in_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never signed in';
      return '<div class="tm" data-id="' + m.user_id + '">' +
        '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start"><div><strong style="font-size:16px">' + esc(m.name || m.email) + '</strong> <span style="color:#6B5A45;font-size:13px">' + esc(ROLE_NAME[m.role] || m.role) + '</span><div style="font-size:13px;color:#4A3B2C">' + esc(m.email) + ' · ' + seen + '</div></div>' + status + '</div>' +
        '<div>' + chips + (m.can_points_program && !owner ? '<span class="chip">⭐ Points program settings</span>' : '') + '</div>' +
        (owner || m.role === 'rider' ? '' : '<label class="area" style="max-width:560px"><input type="checkbox" data-pts="1"' + (m.can_points_program ? ' checked' : '') + '><span><strong>⭐ Points program settings</strong><small>Can change Points program, TBB card levels, family members per card and the website invite (Customers & points → SAVE PROGRAM). Off = they can’t see or change it.</small></span></label>') +
        (owner ? '' : '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn" data-act="edit" type="button">EDIT ACCESS</button><button class="abtn" data-act="reset" type="button">NEW TEMPORARY PASSWORD</button><button class="abtn ghost" data-act="toggle" type="button">' + (m.active === false ? 'SWITCH ON' : 'SWITCH OFF') + '</button><button class="abtn ghost" data-act="remove" type="button" style="color:#8A2A14">REMOVE</button></div>' +
          '<div class="tm-edit" hidden style="display:flex;flex-direction:column;gap:10px;background:#FBF8F2;border-radius:14px;padding:14px"><div class="grid2"><div class="field"><label>Name</label><input data-f="name" maxlength="60" value="' + esc(m.name || '') + '"></div><div class="field"><label>Role</label><select data-f="role">' + ['manager', 'cashier', 'marketing', 'purchaser', 'custom', 'rider'].map(function (r) { return '<option value="' + r + '"' + (m.role === r ? ' selected' : '') + '>' + ROLE_NAME[r] + '</option>'; }).join('') + '</select></div></div><div class="grid2" data-f="riderbox"' + (m.role === 'rider' ? '' : ' hidden') + '><div class="field"><label>Mobile</label><input data-f="phone" type="tel" value="' + esc(m.phone || '') + '"></div><div class="field"><label>Vehicle</label><input data-f="vehicle" maxlength="60" value="' + esc(m.vehicle || '') + '"></div><div class="field"><label>Motorcycle model</label><input data-f="vehicle_model" maxlength="60" placeholder="e.g. Honda Click 125" value="' + esc(m.vehicle_model || '') + '"></div><div class="field"><label>Color</label><input data-f="vehicle_color" maxlength="30" placeholder="e.g. Matte black" value="' + esc(m.vehicle_color || '') + '"></div><div class="field"><label>Plate number</label><input data-f="plate_no" maxlength="15" placeholder="e.g. 123 ABC" value="' + esc(m.plate_no || '') + '"></div></div><div class="areas" data-f="areas"' + (m.role === 'rider' ? ' hidden' : '') + '></div><div style="display:flex;gap:8px"><button class="abtn primary" data-act="save" type="button">SAVE ACCESS</button><button class="abtn ghost" data-act="cancel" type="button">CANCEL</button></div></div>') +
        '</div>';
    }).join('') || '<p style="color:#6B5A45">No one yet.</p>';
    Array.prototype.forEach.call($('tm-list').querySelectorAll('.tm-edit'), function (ed) {
      var id = ed.closest('.tm').dataset.id, m = team.filter(function (x) { return x.user_id === id; })[0];
      var box = ed.querySelector('[data-f="areas"]'); areaBoxes(box, m.perms || [], 'e-' + id.slice(0, 8) + '-');
      var sel = ed.querySelector('[data-f="role"]');
      sel.addEventListener('change', function () { var rd = sel.value === 'rider'; box.hidden = rd; ed.querySelector('[data-f="riderbox"]').hidden = !rd; if (!rd && sel.value !== 'custom') areaBoxes(box, PRESETS[sel.value], 'e-' + id.slice(0, 8) + '-'); });
      box.addEventListener('change', function () { sel.value = roleFor(picked(box), sel.value); });
    });
  }
  if ($('tm-list')) $('tm-list').addEventListener('change', function (e) {
    var c = e.target.closest('input[data-pts]'); if (!c) return;
    var row = c.closest('.tm'), id = row.dataset.id, m = team.filter(function (x) { return x.user_id === id; })[0], on = c.checked;
    c.disabled = true;
    sb.rpc('points_access_set', { p_user: id, p_on: on }).then(function (r) {
      c.disabled = false;
      if (r.error) { c.checked = !on; return toast(r.error.message, true); }
      m.can_points_program = on; toast((m.name || m.email) + (on ? ' can now change the points program.' : ' can no longer see or change the points program.')); drawTeam();
    });
  });
  if ($('tm-list')) $('tm-list').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]'); if (!b) return;
    var row = b.closest('.tm'), id = row.dataset.id, m = team.filter(function (x) { return x.user_id === id; })[0], ed = row.querySelector('.tm-edit');
    var who = m.name || m.email, act = b.dataset.act;
    var done = function (d, msg) { if (d.error) { toast(d.error, true); return false; } if (msg) toast(msg); loadTeam(); return true; };
    if (act === 'edit') { ed.hidden = false; return; }
    if (act === 'cancel') { ed.hidden = true; return; }
    if (act === 'save') {
      var rrole = ed.querySelector('[data-f="role"]').value, perms = rrole === 'rider' ? ['deliver'] : picked(ed.querySelector('[data-f="areas"]'));
      if (!perms.length) { toast('Tick at least one area, or switch the person off instead.', true); return; }
      b.disabled = true;
      var upd = { user_id: id, name: ed.querySelector('[data-f="name"]').value.trim(), role: rrole, perms: perms };
      if (rrole === 'rider') { ['phone', 'vehicle', 'vehicle_model', 'vehicle_color', 'plate_no'].forEach(function (k) { upd[k] = ed.querySelector('[data-f="' + k + '"]').value.trim(); }); }
      api('team_update', upd).then(function (d) { b.disabled = false; done(d, 'Access saved for ' + who + '. It applies right away.'); });
      return;
    }
    if (act === 'toggle') {
      var on = m.active === false;
      if (!on && !confirmIn(row, 'Switch off ' + who + '? They are locked out right away. You can switch them back on later.', b)) return;
      api('team_update', { user_id: id, active: on }).then(function (d) { done(d, on ? who + ' can sign in again.' : who + ' is switched off.'); });
      return;
    }
    if (act === 'reset') {
      if (!confirmIn(row, 'Make a new temporary password for ' + who + '? Their old password stops working.', b)) return;
      if (m.role === 'rider') { raApi('reset_login', { user_id: id }).then(function (d) { if (done(d)) showSecret('New temporary password and setup link for ' + who, d.email, d.temp_password, true, d.setup_url, d.phone); }); return; } // riders: easy password + setup link
      api('team_reset', { user_id: id }).then(function (d) { if (done(d)) showSecret('New temporary password for ' + who, d.email, d.temp_password); });
      return;
    }
    if (act === 'remove') {
      if (!confirmIn(row, 'Remove ' + who + ' and delete their login for good? Orders they handled stay in your records.', b)) return;
      api('team_remove', { user_id: id }).then(function (d) { done(d, who + ' was removed.'); });
    }
  });
  // two-tap confirm: first tap arms the button, second tap within 4 s runs it (no browser dialogs)
  function confirmIn(row, msg, b) {
    if (b.dataset.armed === '1') { b.dataset.armed = ''; return true; }
    b.dataset.armed = '1'; var old = b.textContent; b.textContent = 'TAP AGAIN TO CONFIRM'; toast(msg);
    setTimeout(function () { if (b.dataset.armed === '1') { b.dataset.armed = ''; b.textContent = old; } }, 4000);
    return false;
  }

  /* ---------- settlement (owner / CSV-export staff) ---------- */
  var stRows = [], stFilter = 'all', stLoaded = false, peso = T.peso;
  var FLAG = {
    stuck_pending: ['Stuck pending', 'Customer opened Maya/GCash over 30 min ago and no result came back. Press Recheck.'],
    failed: ['Failed at bank', 'The bank or wallet declined or the payment expired. See the error.'],
    paid_at_gateway_not_marked: ['Paid but not marked', 'Maya/GCash reported success but the order is not Paid. Press Recheck.'],
    amount_mismatch: ['Amount mismatch', 'The amount received is different from the order total.'],
    no_gateway_reference: ['No reference', 'Marked paid online but there is no Maya/GCash transaction ID.'],
    duplicate_reference: ['Duplicate reference', 'The same InstaPay reference was used on more than one order.'],
    qr_not_verified: ['QR not verified', 'Customer sent an InstaPay reference over 2 hours ago and nobody marked it paid. Check your Maya app.'],
    paid_then_cancelled: ['Paid, then cancelled', 'Money came in, then the order was cancelled. It is not counted as sales. Refund the customer if you haven’t yet.'],
    test: ['Test', 'Test-mode payment, no real money.']
  };
  function method(r) {
    if (r.paid_with === 'qrph' && r.payment_method === 'cash') return 'InstaPay QR';
    if (r.gateway === 'xendit') return 'GCash';
    if (r.gateway === 'paymongo') return 'PayMongo' + (r.paid_with ? ' · ' + ({ gcash: 'GCash', qrph: 'QR Ph', maya: 'Maya', card: 'card' }[r.paid_with] || r.paid_with) : '');
    if (r.gateway === 'hitpay') return 'HitPay' + (r.paid_with ? ' · ' + ({ gcash: 'GCash', qrph: 'QR Ph', maya: 'Maya', card: 'card' }[r.paid_with] || r.paid_with) : '');
    if (r.payment_method === 'online') { var f = String(r.maya_fund_source || r.paid_with || '').toLowerCase(); return 'Maya' + (/card|visa|master/.test(f) ? ' · card' : /qr/.test(f) ? ' · QR Ph' : /wallet|maya/.test(f) ? ' · wallet' : ''); }
    return r.paid_with === 'card' ? 'Card (counter)' : 'Cash';
  }
  function mkey(r) { var m = method(r); return /^Maya/.test(m) ? 'maya' : m === 'GCash' ? 'gcash' : m === 'InstaPay QR' ? 'qr' : 'cash'; }
  function refs(r) { return [r.maya_payment_id && 'Maya ID ' + r.maya_payment_id, r.gateway_receipt && r.gateway_receipt !== r.xendit_charge_id && 'Receipt ' + r.gateway_receipt, r.webhook_receipt && r.webhook_receipt !== r.gateway_receipt && 'Receipt ' + r.webhook_receipt, r.xendit_charge_id && 'GCash ' + r.xendit_charge_id, r.pay_ref && 'InstaPay ' + r.pay_ref].filter(Boolean); }
  function d0(d) { return new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10); }
  function stQuick(q) {
    var now = new Date(Date.now() + 8 * 3600e3), y = now.getUTCFullYear(), m = now.getUTCMonth(), from, to = d0(new Date());
    if (q === 'today') from = to;
    else if (q === 'month') from = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    else if (q === 'lastmonth') { from = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10); to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); }
    else from = d0(new Date(Date.now() - (Number(q) - 1) * 864e5));
    $('st-from').value = from; $('st-to').value = to; stLoad();
  }
  function stLoad() {
    var f = $('st-from').value, t = $('st-to').value;
    if (!f || !t) { toast('Pick both dates.', true); return; }
    var from = new Date(f + 'T00:00:00+08:00'), to = new Date(new Date(t + 'T00:00:00+08:00').getTime() + 864e5);
    $('st-rows').innerHTML = '<tr><td colspan="11" style="color:#6B5A45">Loading…</td></tr>';
    api('settlement_list', { from: from.toISOString(), to: to.toISOString() }).then(function (d) {
      if (d.error) { $('st-rows').innerHTML = '<tr><td colspan="11" class="err">' + esc(d.error) + '</td></tr>'; return; }
      stRows = d.rows || [];
      stRows.forEach(function (r) { if (r.status === 'cancelled' && r.payment_status === 'paid' && !r.is_test && r.flags.indexOf('paid_then_cancelled') < 0) r.flags.push('paid_then_cancelled'); });
      stDraw();
      var ids = stRows.map(function (r) { return r.id; });
      for (var i = 0; i < ids.length; i += 150) sb.from('orders').select('id,receipt_path').in('id', ids.slice(i, i + 150)).not('receipt_path', 'is', null).then(function (x) {
        if (x.error || !x.data.length) return; var m = {}; x.data.forEach(function (o) { m[o.id] = o.receipt_path; }); stRows.forEach(function (r) { if (m[r.id]) r.receipt_path = m[r.id]; }); stDraw();
      });
    }).catch(function () { $('st-rows').innerHTML = '<tr><td colspan="11" class="err">Could not reach the server.</td></tr>'; });
  }
  function real(r) { return r.flags.filter(function (x) { return x !== 'test'; }); }
  function stDraw() {
    var q = ($('st-search').value || '').trim().toLowerCase();
    var list = stRows.filter(function (r) {
      if (stFilter === 'flagged' && !real(r).length) return false;
      if (['maya', 'gcash', 'qr', 'cash'].indexOf(stFilter) >= 0 && mkey(r) !== stFilter) return false;
      if (q && [r.ref, r.customer_name, r.phone, r.pay_ref, r.maya_payment_id, r.xendit_charge_id, r.gateway_receipt].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var live = stRows.filter(function (r) { return !r.is_test && r.status !== 'cancelled'; });
    var paid = live.filter(function (r) { return r.payment_status === 'paid'; });
    var sum = function (a) { return a.reduce(function (s, r) { return s + (r.paid_amount != null ? r.paid_amount : r.total); }, 0); };
    var byM = {}; paid.forEach(function (r) { var k = method(r).split(' · ')[0]; byM[k] = (byM[k] || 0) + (r.paid_amount != null ? r.paid_amount : r.total); });
    var flagged = stRows.filter(function (r) { return real(r).length; }).length;
    $('st-kpi').innerHTML = '<div><b>' + peso(sum(paid)) + '</b><span>Received · ' + paid.length + ' paid orders</span></div>' +
      Object.keys(byM).map(function (k) { return '<div><b>' + peso(byM[k]) + '</b><span>' + esc(k) + '</span></div>'; }).join('') +
      '<div><b style="color:' + (flagged ? '#8A2A14' : '#3F6421') + '">' + flagged + '</b><span>Need attention</span></div>';
    $('st-badge').hidden = !flagged; $('st-badge').textContent = flagged;
    $('st-rows').innerHTML = list.map(function (r) {
      var fl = r.flags.map(function (k) { return '<span class="pill ' + (k === 'test' ? '' : 'bad') + '" title="' + esc((FLAG[k] || [k, ''])[1]) + '">' + esc((FLAG[k] || [k])[0]) + '</span>'; }).join(' ');
      var st = r.payment_status === 'paid' ? 'ok' : ['failed', 'expired', 'cancelled'].indexOf(r.payment_status) >= 0 ? 'bad' : 'wait';
      var recv = r.payment_status === 'paid' ? peso(r.gateway_amount != null ? r.gateway_amount : (r.paid_amount != null ? r.paid_amount : r.total)) : '—';
      var dur = r.paid_at && (r.checkout_opened_at || r.created_at) ? Math.max(0, Math.round((new Date(r.paid_at) - new Date(r.checkout_opened_at || r.created_at)) / 60000)) + ' min' : '';
      return '<tr class="' + (real(r).length ? 'flag' : '') + '"><td>' + esc(stamp(r.created_at)) + (r.entry_source === 'backdated' ? '<br><span class="pill">Backdated</span>' : '') + '</td>' +
        '<td><strong>' + esc(r.ref) + '</strong></td><td>' + esc(r.customer_name || '') + '<br><span style="color:#6B5A45">' + esc(phTxt(r.phone || '')) + '</span></td>' +
        '<td>' + esc(method(r)) + (r.pay_terms_version ? '<br><span style="color:#6B5A45;font-size:12px">Terms ' + esc(r.pay_terms_version) + '</span>' : '') + '</td>' +
        '<td>' + (refs(r).map(function (x) { return '<code>' + esc(x) + '</code>'; }).join('<br>') || '<span style="color:#6B5A45">—</span>') + (r.maya_error ? '<br><span class="err" style="font-size:12px">' + esc(r.maya_error) + '</span>' : '') + '</td>' +
        '<td>' + peso(r.total) + '</td><td>' + recv + '</td>' +
        '<td><span class="pill ' + st + '">' + esc(String(r.payment_status).replace(/_/g, ' ').toUpperCase()) + '</span>' + (r.last_webhook ? '<br><span style="color:#6B5A45;font-size:12px">Maya/GCash said: ' + esc(r.last_webhook) + '</span>' : '') + '</td>' +
        '<td>' + esc(stamp(r.paid_at)) + (dur ? '<br><span style="color:#6B5A45;font-size:12px">' + dur + ' to pay</span>' : '') + '</td>' +
        '<td>' + (fl || '<span class="pill ok">OK</span>') + (r.recheck_at ? '<br><span style="color:#6B5A45;font-size:11px">Checked ' + esc(stamp(r.recheck_at)) + '</span>' : '') + '</td>' +
        '<td>' + (r.payment_method === 'online' ? '<button class="abtn" data-recheck="' + esc(r.ref) + '" type="button">RECHECK</button>' : '') + (r.receipt_path ? '<button class="abtn" data-strcpt="' + esc(r.ref) + '" type="button">🧾 RECEIPT</button>' : '') + '</td></tr>';
    }).join('') || '<tr><td colspan="11" style="color:#6B5A45">No payments match.</td></tr>';
  }
  if ($('t-settle')) {
    $('st-load').addEventListener('click', stLoad);
    $('st-quick').addEventListener('click', function (e) { var b = e.target.closest('[data-q]'); if (b) stQuick(b.dataset.q); });
    $('st-filters').addEventListener('click', function (e) { var b = e.target.closest('[data-f]'); if (!b) return; stFilter = b.dataset.f; Array.prototype.forEach.call(document.querySelectorAll('#st-filters [data-f]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); stDraw(); });
    $('st-search').addEventListener('input', stDraw);
    $('st-rows').addEventListener('click', function (e) {
      var rb = e.target.closest('[data-strcpt]'); if (rb) { var sr = stRows.filter(function (x) { return x.ref === rb.dataset.strcpt; })[0]; openReceipts(rb.dataset.strcpt, sr && sr.receipt_path); return; }
      var b = e.target.closest('[data-recheck]'); if (!b) return;
      b.disabled = true; b.textContent = 'CHECKING…';
      api('settlement_recheck', { ref: b.dataset.recheck }).then(function (d) {
        if (d.error) { toast(d.error, true); b.disabled = false; b.textContent = 'RECHECK'; return; }
        var g = d.gateway || {};
        toast(!g.found ? 'Maya/GCash has no payment for ' + d.order.ref + ' yet.' : 'Maya/GCash says: ' + (g.status || '?') + (g.amount != null ? ' · ' + peso(g.amount) : '') + '. Order is now ' + String(d.order.payment_status).toUpperCase() + '.', !g.found || !g.paid);
        stLoad();
      }).catch(function () { toast('Could not reach the server.', true); b.disabled = false; b.textContent = 'RECHECK'; });
    });
    $('st-export').addEventListener('click', function () {
      if (!stRows.length) { toast('Load a date range first.', true); return; }
      var head = ['Ordered (PH time)', 'Order no.', 'Customer', 'Mobile', 'Method', 'Maya payment ID', 'Receipt no.', 'GCash charge ID', 'InstaPay reference', 'Order total', 'Amount received', 'Payment status', 'Checkout opened', 'Paid at', 'Bank / wallet error', 'Last Maya/GCash event', 'Checks', 'Terms accepted', 'Test', 'Backdated'];
      download('brewbox-settlement-' + $('st-from').value + '-to-' + $('st-to').value, head, stRows.map(function (r) {
        return [stamp(r.created_at), r.ref, r.customer_name, r.phone, method(r), r.maya_payment_id || '', r.gateway_receipt || r.webhook_receipt || '', r.xendit_charge_id || '', r.pay_ref || '', r.total, r.payment_status === 'paid' ? (r.gateway_amount != null ? r.gateway_amount : (r.paid_amount != null ? r.paid_amount : r.total)) : '', r.payment_status, stamp(r.checkout_opened_at), stamp(r.paid_at), r.maya_error || '', r.last_webhook || '', r.flags.map(function (k) { return (FLAG[k] || [k])[0]; }).join('; '), r.pay_terms_version ? r.pay_terms_version + ' at ' + stamp(r.pay_terms_at) : '', r.is_test ? 'yes' : '', r.entry_source === 'backdated' ? 'yes' : ''];
      }));
      toast(stRows.length + ' payments exported.');
    });
  }

  /* ---------- new-order alarm, countdown colors, order chat ---------- */
  var timing = { g: 5, a: 10, repeat: true }, msgs = {}, openChats = {}, alarmTimer = null, alarmRefs = [], soundOk = false;
  function ctx() { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); return actx; }
  function tone(seq, type, vol) {
    try {
      var c = ctx(); if (c.state === 'suspended') c.resume();
      seq.forEach(function (n) { var t = c.currentTime + n[0], o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = n[1]; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + n[2]); o.start(t); o.stop(t + n[2] + 0.02); });
    } catch (e) {}
  }
  function ringOrder() { tone([[0, 988, .18], [.2, 1319, .18], [.4, 988, .18], [.6, 1319, .18], [.85, 1568, .35]], 'square', 0.6); try { if (navigator.vibrate) navigator.vibrate([500, 200, 500]); } catch (e) {} }
  function ringMessage() { tone([[0, 660, .12], [.15, 880, .25]], 'triangle', 0.45); }
  function sysNote(title, body, tag) { try { if (window.Notification && Notification.permission === 'granted') new Notification(title, { body: body, tag: tag, icon: '/assets/img/icon-192.png?v=3', requireInteraction: tag.indexOf('order') === 0 }); } catch (e) {} }
  function newOrderAlarm(fresh) {
    var live = fresh.filter(function (o) { return ['paid', 'pay_at_counter', 'pending'].indexOf(o.payment_status) > -1; });
    if (!live.length) return;
    live.forEach(function (o) { if (alarmRefs.indexOf(o.ref) < 0) alarmRefs.push(o.ref); sysNote('🔔 New order ' + o.ref, (o.customer_name || '') + ' · ' + T.peso(o.total) + ' · ' + (o.order_type === 'dine_in' ? 'Dine-in' : 'Take-out'), 'order-' + o.ref); });
    $('alarm-txt').textContent = '🔔 ' + (alarmRefs.length === 1 ? 'New order ' + alarmRefs[0] : alarmRefs.length + ' new orders: ' + alarmRefs.join(', '));
    $('alarm').hidden = false;
    document.title = '🔔 NEW ORDER — Back office';
    ringOrder(); clearInterval(alarmTimer);
    if (timing.repeat) alarmTimer = setInterval(ringOrder, 4000);
  }
  function catAlarm(text) { // catering rings like a new order, until someone taps it
    $('alarm-txt').textContent = alarmRefs.length ? $('alarm-txt').textContent.split('  ·  ')[0] + '  ·  ' + text : text; $('alarm').hidden = false; document.title = '🔔 CATERING — Back office';
    ringOrder(); clearInterval(alarmTimer); if (timing.repeat) alarmTimer = setInterval(ringOrder, 4000);
  }
  function stopAlarm() { clearInterval(alarmTimer); alarmTimer = null; alarmRefs = []; $('alarm').hidden = true; document.title = 'The Brew Box — Back office'; }
  function silenceIfDone() { if (!alarmRefs.length) return; alarmRefs = alarmRefs.filter(function (r) { return orders.some(function (o) { return o.ref === r && o.status === 'new'; }); }); if (!alarmRefs.length) stopAlarm(); }
  $('alarm-stop').addEventListener('click', stopAlarm);
  (function () { var t = document.querySelector('.tabpanel'); if (t) t.parentNode.insertBefore($('alarm'), t); })(); // the alarm bar shows on every tab, not only Orders
  /* Browsers only allow sound after one tap. The login tap (or the first tap after a reload) unlocks it,
     asks for phone alerts once, and keeps the screen awake while order alerts are on. */
  var wakeLock = null;
  function keepAwake() {
    try { if (!navigator.wakeLock || wakeLock || document.visibilityState !== 'visible') return; navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; l.addEventListener('release', function () { wakeLock = null; }); }).catch(function () {}); } catch (e) {}
  }
  function alertsWanted() { return !me || can('orders'); }
  function unlockAlerts() {
    if (!alertsWanted()) return;
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {} // iPhone: play even on silent switch
    try { var c = ctx(); if (c.state !== 'running') c.resume(); var src = c.createBufferSource(); src.buffer = c.createBuffer(1, 1, 22050); src.connect(c.destination); src.start(0); } catch (e) {}
    try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission().then(soundCheck, soundCheck); } catch (e) {}
    keepAwake();
    setTimeout(soundCheck, 400);
  }
  function soundCheck() {
    if (!me || !can('orders')) return;
    try { var c = ctx(); soundOk = c.state === 'running'; } catch (e) { soundOk = false; }
    var np = window.Notification ? Notification.permission : 'unsupported';
    $('sound-off-txt').textContent = !soundOk ? '🔇 Order sound is off. Tap anywhere on this page (or the button) to turn it on. Keep this page open on the counter tablet or phone.'
      : np === 'denied' ? '🔕 Sound is on, but phone alerts are blocked for this site. Allow notifications in the browser settings to get alerts when this tab is in the background.'
      : np === 'default' ? '🔔 Sound is on. Tap the button once to also allow phone alerts.' : '';
    $('sound-off').hidden = soundOk && np !== 'denied' && np !== 'default';
    $('sound-on').textContent = soundOk ? 'ALLOW PHONE ALERTS' : 'TURN ON ORDER SOUNDS'; $('sound-on').hidden = soundOk && np === 'denied';
    if (soundOk) keepAwake();
  }
  $('sound-on').addEventListener('click', function () {
    unlockAlerts();
    tone([[0, 784, .15], [.18, 1046, .2]], 'sine', 0.3);
  });
  ['pointerdown', 'keydown'].forEach(function (ev) { document.addEventListener(ev, function () { if (me && can('orders') && (!soundOk || (navigator.wakeLock && !wakeLock))) unlockAlerts(); }, { capture: true, passive: true }); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && me && can('orders')) { keepAwake(); soundCheck(); } });
  function mmss(ms) { var s = Math.max(0, Math.floor(ms / 1000)), m = Math.floor(s / 60); return m + ':' + String(s % 60).padStart(2, '0'); }
  function tick() {
    Array.prototype.forEach.call(document.querySelectorAll('.otimer'), function (el) {
      var ms = Date.now() - new Date(el.dataset.since).getTime(), min = ms / 60000;
      var cls = min < timing.g ? 'g' : min < timing.a ? 'a' : 'r';
      el.className = 'otimer ' + cls; el.textContent = (cls === 'g' ? '🟢 ' : cls === 'a' ? '🟡 ' : '🔴 ') + el.dataset.label + ' ' + mmss(ms);
      var card = el.closest('.ocard'); if (card) { card.classList.remove('t-green', 't-amber', 't-red'); card.classList.add(cls === 'g' ? 't-green' : cls === 'a' ? 't-amber' : 't-red'); }
    });
  }
  setInterval(tick, 1000);
  function loadMsgs() {
    var ids = orders.filter(function (o) { return o.status !== 'cancelled'; }).slice(0, 120).map(function (o) { return o.id; });
    if (!ids.length || !can('orders')) return Promise.resolve();
    return sb.from('order_messages').select('*').in('order_id', ids).order('created_at').then(function (r) {
      if (r.error) return;
      msgs = {}; r.data.forEach(function (m) { (msgs[m.order_id] = msgs[m.order_id] || []).push(m); });
      drawOrders();
    });
  }
  function drawChat(card, o) {
    var box = card.querySelector('.ochat .msgs'), list = msgs[o.id] || [];
    box.innerHTML = list.length ? list.map(function (m) { return '<div class="m ' + (m.sender === 'customer' ? 'c' : 's') + '"' + (m.channel === 'rider' ? ' style="opacity:.75;border:1px dashed #9FB6CC"' : '') + '>' + (m.channel === 'rider' ? '<div style="font-size:10.5px;font-weight:700">' + (m.sender === 'rider' ? '🛵 RIDER → CUSTOMER' : 'CUSTOMER → RIDER') + '</div>' : '') + esc(m.body) + '<div style="font-size:11px;opacity:.65;text-align:right">' + new Date(m.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + '</div></div>'; }).join('') : '<span style="color:#6B5A45;font-size:13px">No messages yet. Write to the customer — they see it on their order page' + ' and get a phone alert if they turned it on.</span>';
    box.scrollTop = box.scrollHeight;
  }
  function toggleChat(card, o, keep) {
    var ch = card.querySelector('.ochat'); if (!ch) return;
    var open = keep ? true : ch.hidden; ch.hidden = !open; openChats[o.id] = open;
    if (!open) return;
    drawChat(card, o);
    var unread = (msgs[o.id] || []).filter(function (m) { return m.sender === 'customer' && m.channel !== 'rider' && !m.read_by_store_at; });
    if (unread.length && !keep) sb.from('order_messages').update({ read_by_store_at: new Date().toISOString() }).eq('order_id', o.id).eq('sender', 'customer').eq('channel', 'store').is('read_by_store_at', null).then(function () { unread.forEach(function (m) { m.read_by_store_at = new Date().toISOString(); }); drawOrders(); });
    var f = ch.querySelector('form');
    if (f.dataset.wired) return; f.dataset.wired = '1';
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var inp = f.querySelector('input'), body = inp.value.trim(); if (!body) return;
      var b = f.querySelector('button'); b.disabled = true;
      sb.auth.getUser().then(function (u) {
        return sb.from('order_messages').insert({ order_id: o.id, sender: 'store', body: body, staff_id: u.data.user.id }).select().single();
      }).then(function (r) {
        b.disabled = false;
        if (r.error) { toast('Could not send: ' + r.error.message, true); return; }
        inp.value = ''; (msgs[o.id] = msgs[o.id] || []).push(r.data); drawChat(card, o);
        api('order_notify', { ref: o.ref, kind: 'message', text: body }).catch(function () {});
      });
    });
  }
  function subscribeMsgs() {
    sb.channel('order-msgs').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_messages' }, function (p) {
      var m = p.new; if (!m) return;
      if (m.sender === 'customer' && m.channel !== 'rider') {
        ringMessage();
        var o = orders.filter(function (x) { return x.id === m.order_id; })[0];
        sysNote('💬 ' + (o ? o.customer_name + ' · ' + o.ref : 'Customer message'), m.body.slice(0, 120), 'msg-' + m.id);
        toast('💬 New message' + (o ? ' from ' + o.customer_name + ' (' + o.ref + ')' : '') + ': ' + m.body.slice(0, 80));
      }
      loadMsgs(); if (m.sender === 'customer' && /^⚠/.test(m.body)) loadProblems(true);
    }).subscribe();
  }
  /* ---------- team email alerts (owner) ---------- */
  function emailView(d) {
    if (!d || d.error) return;
    $('em-to').value = d.notify_email || ''; $('em-key').value = '';
    $('em-key').placeholder = d.has_key ? 'Saved: ' + d.key_masked + ' (paste to replace)' : 'Paste to add';
    var st = $('em-state'); st.textContent = d.has_key ? 'ON' : 'NOT SET UP'; st.className = 'pill ' + (d.has_key ? 'ok' : 'wait');
  }
  if ($('em-form')) {
    $('em-form').addEventListener('submit', function (e) {
      e.preventDefault(); var r = $('em-result');
      api('save_email', { resend_api_key: $('em-key').value.trim(), notify_email: $('em-to').value.trim() }).then(function (d) {
        if (d.error) { r.style.color = '#8A2A14'; r.textContent = d.error; return; } r.style.color = '#3F6421'; r.textContent = 'Saved.'; emailView(d);
      });
    });
    $('em-test').addEventListener('click', function () {
      var r = $('em-result'); r.style.color = '#6B5A45'; r.textContent = 'Sending…';
      api('test_email').then(function (d) { if (d.error) { r.style.color = '#8A2A14'; r.textContent = d.error; return; } r.style.color = '#3F6421'; r.textContent = 'Sent! Check ' + d.notify_email + ' (and the Spam folder the first time).'; emailView(d); });
    });
  }

  /* ---------- verified accounts: Semaphore SMS codes + the anti-fraud switches (owner) ---------- */
  function smsView(d) {
    if (!d || d.error) return;
    $('sm-key').value = ''; $('sm-key').placeholder = d.has_key ? 'Saved: ' + d.key_masked + ' (paste to replace)' : 'Paste to add';
    $('sm-sender').value = d.sender || '';
    var st = $('sm-state'); st.textContent = d.require ? 'REQUIRED' : d.has_key ? 'READY' : 'NOT SET UP'; st.className = 'pill ' + (d.require ? 'ok' : d.has_key ? 'wait' : '');
    $('sm-require').checked = !!d.require; $('sm-require-email').checked = !!d.require_email; $('sm-require').disabled = !d.has_key && !d.has_email && !d.require;
    if ($('sm-require-phone')) $('sm-require-phone').checked = d.require_phone !== false;
    if ($('sm-from')) { $('sm-from').value = d.resend_from || ''; $('sm-from-note').textContent = d.resend_from ? 'Codes go out from this address.' : 'Not set: codes go out from Resend’s test sender, which only reaches your own inbox. Add your domain in Resend first.'; }
    if (d.require) st.textContent = 'REQUIRED · ' + [d.require_email ? 'EMAIL CODE' : '', d.require_phone !== false ? 'TEXT CODE' : ''].filter(Boolean).join(' + ');
  }
  if ($('sm-form')) {
    $('sm-form').addEventListener('submit', function (e) {
      e.preventDefault(); var r = $('sm-result');
      api('save_sms', { api_key: $('sm-key').value.trim(), sender: $('sm-sender').value.trim() }).then(function (d) {
        if (d.error) { r.style.color = '#8A2A14'; r.textContent = d.error; return; } r.style.color = '#3F6421'; r.textContent = 'Saved.'; smsView(d);
      });
    });
    $('sm-test').addEventListener('click', function () {
      var r = $('sm-result'); r.style.color = '#6B5A45'; r.textContent = 'Sending…';
      api('test_sms', { to: $('sm-to').value.trim() }).then(function (d) { if (d.error) { r.style.color = '#8A2A14'; r.textContent = d.error; return; } r.style.color = '#3F6421'; r.textContent = 'Sent! The text should arrive within a minute.' + (d.note ? ' ' + d.note : ''); });
    });
    ['sm-require', 'sm-require-email', 'sm-require-phone'].forEach(function (id) {
      if (!$(id)) return;
      $(id).addEventListener('change', function () {
        var r = $('sm-result');
        api('save_sms', { require: $('sm-require').checked, require_email: $('sm-require-email').checked, require_phone: $('sm-require-phone') ? $('sm-require-phone').checked : true }).then(function (d) {
          if (d.error) { r.style.color = '#8A2A14'; r.textContent = d.error; api('get_sms').then(smsView); return; }
          var how = [d.require_email ? 'the email code' : '', d.require_phone !== false ? 'the text code' : ''].filter(Boolean).join(' and ');
          r.style.color = '#3F6421'; r.textContent = d.require ? 'On: no order goes through until the customer types ' + how + '.' : 'Off: guests can order without an account.'; smsView(d);
        });
      });
    });
    if ($('sm-mail')) {
      $('sm-mail').addEventListener('submit', function (e) {
        e.preventDefault(); var r = $('sm-mail-result');
        api('save_sms', { resend_from: $('sm-from').value.trim() }).then(function (d) { if (d.error) { r.style.color = '#8A2A14'; r.textContent = d.error; return; } r.style.color = '#3F6421'; r.textContent = 'Saved.'; smsView(d); });
      });
      $('sm-mail-test').addEventListener('click', function () {
        var r = $('sm-mail-result'); r.style.color = '#6B5A45'; r.textContent = 'Sending…';
        api('test_code_email', { to: $('sm-mail-to').value.trim() }).then(function (d) { if (d.error) { r.style.color = '#8A2A14'; r.textContent = d.error; return; } r.style.color = '#3F6421'; r.textContent = 'Sent! Check that inbox (and Spam the first time).'; });
      });
    }
  }

  /* ---------- Catering: "Moments with TBB" inquiries + page content ---------- */
  var cats = [], catFilter = 'active', catSet = null, catWatching = false;
  var CSTAT = { new: 'New', contacted: 'Contacted', quoted: 'Quote sent', confirmed: 'Confirmed', completed: 'Done', declined: 'Declined', cancelled: 'Cancelled' };
  var CTONE = { new: 'st-new', contacted: 'wait', quoted: 'wait', confirmed: 'ok', completed: '', declined: 'bad', cancelled: 'bad' };
  function fmtEventDate(d) { if (!d) return ''; var x = new Date(d + 'T00:00:00+08:00'); return x.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' }); }
  function daysTo(d) { var t = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); return Math.round((Date.parse(d) - Date.parse(t)) / 864e5); }
  function fmtTime(t) { if (!t) return ''; var h = +t.slice(0, 2), m = t.slice(3, 5); return ((h % 12) || 12) + ':' + m + (h < 12 ? ' AM' : ' PM'); }
  function catLoad() {
    $('cat-inbox').hidden = !can('customers'); $('cat-page').hidden = !can('store');
    if (can('store') && !catSet) cpLoad();
    if (!can('customers')) return;
    if (window.TBBCateringAdmin) TBBCateringAdmin.init(catLoad);
    sb.from('catering_inquiries').select('*').order('created_at', { ascending: false }).limit(500).then(function (r) {
      if (r.error) { $('cat-list').textContent = 'Could not load: ' + r.error.message; return; }
      cats = r.data; catBadge();
      (window.TBBCateringAdmin ? TBBCateringAdmin.loadFor(cats) : Promise.resolve()).then(catDraw, catDraw);
    });
  }
  function catBadge() { var n = cats.filter(function (c) { return c.status === 'new' && !c.archived_at; }).length; $('cat-badge').textContent = n; $('cat-badge').hidden = !n; }
  function catDraw() {
    var q = ($('cat-q').value || '').trim().toLowerCase();
    var list = cats.filter(function (c) {
      if (catFilter === 'archived') { if (!c.archived_at) return false; } else if (c.archived_at) return false;
      if (catFilter === 'active' && ['new', 'contacted', 'quoted', 'confirmed'].indexOf(c.status) < 0) return false;
      if (catFilter === 'new' && c.status !== 'new') return false;
      if (catFilter === 'confirmed' && c.status !== 'confirmed') return false;
      if (catFilter === 'closed' && ['completed', 'declined', 'cancelled'].indexOf(c.status) < 0) return false;
      if (q) return [c.ref, c.name, c.phone, c.email, c.venue, c.city, c.event_type, c.celebrants, c.concept].join(' ').toLowerCase().indexOf(q) > -1;
      return true;
    });
    if (catFilter === 'active' || catFilter === 'confirmed') list.sort(function (a, b) { return String(a.event_date).localeCompare(String(b.event_date)); });
    var box = $('cat-list'); box.innerHTML = '';
    if (!list.length) { box.innerHTML = '<p style="color:#6B5A45">No inquiries here yet. Share your Catering page link: <strong>thebrewbox.onrender.com/catering.html</strong></p>'; return; }
    list.forEach(function (c) {
      var dt = daysTo(c.event_date), when = dt === 0 ? 'Today' : dt === 1 ? 'Tomorrow' : dt > 0 ? 'In ' + dt + ' days' : Math.abs(dt) + ' days ago';
      var el = document.createElement('article'); el.className = 'ccard' + (c.status === 'new' ? ' c-new' : '');
      el.innerHTML =
        '<div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap"><div><div style="font-size:12px;font-weight:700;letter-spacing:.08em;color:#6B5A45">' + esc(c.ref) + ' · received ' + new Date(c.created_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) + '</div>' +
        '<strong style="font-size:19px;font-family:Fraunces,Georgia,serif">' + esc(c.event_type) + (c.celebrants ? ' — ' + esc(c.celebrants) : '') + '</strong></div>' +
        '<span class="pill ' + (CTONE[c.status] || '') + '">' + (CSTAT[c.status] || c.status).toUpperCase() + '</span></div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><span class="otype dine">📅 ' + esc(fmtEventDate(c.event_date)) + '</span><span style="font-weight:700;color:' + (dt < 0 ? '#8A2A14' : dt <= 7 ? '#B5562B' : '#3F6421') + '">' + when + '</span></div>' +
        '<dl>' +
        '<dt>Time</dt><dd>' + (c.start_time ? esc(fmtTime(c.start_time)) : '—') + (c.hours ? ' · ' + esc(c.hours) + ' hrs service' : '') + '</dd>' +
        '<dt>Where</dt><dd>' + esc(c.venue) + (c.city ? ', ' + esc(c.city) : '') + '</dd>' +
        '<dt>' + (c.estimate && c.estimate.cups || c.cup_price ? 'Cups' : 'Guests') + '</dt><dd><strong>' + esc(c.pax) + (c.estimate && c.estimate.cups || c.cup_price ? '' : ' pax') + '</strong></dd>' +
        (c.concept ? '<dt>Concept</dt><dd>' + esc(c.concept) + '</dd>' : '') +
        (c.package ? '<dt>Package</dt><dd>' + esc(c.package) + '</dd>' : '') +
        '<dt>Drinks</dt><dd>' + ((c.drinks || []).map(function (d) { return '<span class="ctag">' + esc(d) + '</span>'; }).join('') || '—') + '</dd>' +
        '<dt>Sizes</dt><dd>' + ((c.sizes || []).map(function (d) { return '<span class="ctag">' + esc(d) + '</span>'; }).join('') || '—') + '</dd>' +
        (c.customizations ? '<dt>Custom</dt><dd>' + esc(c.customizations) + '</dd>' : '') +
        (c.notes ? '<dt>Notes</dt><dd>' + esc(c.notes) + '</dd>' : '') +
        '<dt>Contact</dt><dd><strong>' + esc(c.name) + '</strong>' + (c.customer_id ? ' <span class="pill ok" style="padding:1px 8px">CLUB MEMBER</span>' : '') + '<br><a href="tel:' + esc(c.phone) + '">' + esc(c.phone) + '</a> · <a href="sms:' + esc(c.phone) + '">Text</a>' + (c.email ? ' · <a href="mailto:' + esc(c.email) + '?subject=' + encodeURIComponent('Your Brew Box catering inquiry ' + c.ref) + '">' + esc(c.email) + '</a>' : '') + '</dd>' +
        '</dl>' +
        '<div class="grid2" style="gap:10px"><div class="field"><label>Status</label><select data-k="status">' + Object.keys(CSTAT).map(function (k) { return '<option value="' + k + '"' + (k === c.status ? ' selected' : '') + '>' + CSTAT[k] + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label>Price for the customer (₱)</label><input data-k="quote" type="number" min="0" step="1" inputmode="decimal" value="' + (c.quote_amount != null ? esc(c.quote_amount) : '') + '"></div></div>' +
        '<div class="field"><label>Team notes (only staff see these)</label><textarea data-k="note" rows="2" maxlength="2000">' + esc(c.staff_note || '') + '</textarea></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="abtn primary" data-a="save">SAVE</button>' +
        (c.archived_at ? '<button type="button" class="abtn ghost" data-a="unarchive">↩ UNARCHIVE</button>' : '<button type="button" class="abtn ghost" data-a="archive">🗄 ARCHIVE</button>') + '</div>';
      el.querySelector('[data-a="save"]').onclick = function () {
        var qv = el.querySelector('[data-k="quote"]').value;
        catUpd(c, { status: el.querySelector('[data-k="status"]').value, quote_amount: qv === '' ? null : Number(qv), staff_note: el.querySelector('[data-k="note"]').value.trim() || null }, 'Saved.', function (n) { // a new price goes to the customer too, after a yes
          if (window.TBBCateringAdmin && Number(n.quote_amount || 0) !== Number(c.quote_amount || 0) && TBBCateringAdmin.unsent(n)) TBBCateringAdmin.sendPrice(n);
        });
      };
      var ab = el.querySelector('[data-a="archive"],[data-a="unarchive"]');
      ab.onclick = function () { catUpd(c, { archived_at: c.archived_at ? null : new Date().toISOString() }, c.archived_at ? 'Restored.' : 'Archived.'); };
      if (window.TBBCateringAdmin) TBBCateringAdmin.card(el, c); // estimate, chat, bill and payments (assets/catering-admin.js)
      box.appendChild(el);
    });
  }
  function catUpd(c, patch, msg, then) {
    sb.from('catering_inquiries').update(patch).eq('id', c.id).select().single().then(function (r) {
      if (r.error) return toast('Could not save: ' + r.error.message, true);
      cats = cats.map(function (x) { return x.id === c.id ? r.data : x; }); catDraw(); catBadge(); toast(msg); if (then) then(r.data);
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('#cat-filters [data-cf]'), function (b) {
    b.addEventListener('click', function () { catFilter = b.dataset.cf; Array.prototype.forEach.call(document.querySelectorAll('#cat-filters [data-cf]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); }); catDraw(); });
  });
  $('cat-q').addEventListener('input', catDraw);
  function catWatch() {
    if (catWatching) return; catWatching = true;
    if (window.TBBCateringAdmin) TBBCateringAdmin.init(catLoad); // rings for catering chat messages and reported bank transfers
    sb.from('catering_inquiries').select('*').order('created_at', { ascending: false }).limit(500).then(function (r) { if (!r.error) { cats = r.data; catBadge(); } });
    sb.channel('catering-live').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'catering_inquiries' }, function (p) {
      var c = p.new || {};
      catAlarm('🎉 New catering inquiry ' + (c.ref || '') + (c.slot_state === 'waiting' ? ' · needs your OK, time already booked' : '')); toast('🎉 New catering inquiry: ' + (c.event_type || '') + ', ' + (c.pax || '?') + ' pax on ' + fmtEventDate(c.event_date));
      sysNote('🎉 Catering inquiry ' + (c.ref || ''), (c.name || '') + ' · ' + (c.event_type || '') + ' · ' + (c.pax || '?') + ' pax · ' + fmtEventDate(c.event_date), 'cat-' + (c.ref || ''));
      cats = [c].concat(cats.filter(function (x) { return x.id !== c.id; })); catBadge(); if (!$('t-catering').hidden) catDraw();
    }).subscribe();
  }
  /* page content editor */
  function cpLoad() {
    sb.from('catering_settings').select('*').eq('id', 1).single().then(function (r) {
      if (r.error) { $('cp-result').textContent = r.error.message; return; }
      var c = catSet = r.data;
      $('cp-accepting').checked = c.accepting !== false; $('cp-headline').value = c.headline || ''; $('cp-tagline').value = c.tagline || ''; $('cp-intro').value = c.intro || '';
      $('cp-highlights').value = (c.highlights || []).join('\n'); $('cp-types').value = (c.event_types || []).join('\n');
      $('cp-minpax').value = c.min_pax || ''; $('cp-lead').value = c.lead_days == null ? '' : c.lead_days; $('cp-note').value = c.note || '';
      cpPhotos(c); cpDrinks(c.drinks || [], c.drink_sizes || {});
    });
  }
  var MEDIA = window.TBB.SUPABASE_URL + '/storage/v1/object/public/site-media/';
  function cpPhotos(c) {
    $('cp-hero-img').src = c.hero_path ? MEDIA + c.hero_path : 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
    $('cp-p2-img').src = c.photo2_path ? MEDIA + c.photo2_path : 'assets/img/photo/catering-espresso.jpg';
  }
  /* Each drink tile has its own Hot and Iced cups to switch on or off. The cups come from "Cup sizes for catering". */
  function cupKey(l) {
    var s = String(l || '').trim().toLowerCase(), hot = /\bhot\b/.test(s), m = /(\d+(?:\.\d+)?)\s*oz/.exec(s), oz = m ? m[1] : /\bsmall\b/.test(s) ? (hot ? '8' : '12') : /\b(medium|meduim|med)\b/.test(s) ? (hot ? '12' : '16') : null;
    return oz ? (hot ? 'hot ' : 'iced ') + oz + ' oz' : s;
  }
  function dkSizes(p, cups, ds) {
    var have = (p.sizes || []).map(function (z) { return cupKey(z.label); }), mine = cups.filter(function (z) { return have.indexOf(z.canon) > -1; }), on = ds[p.id];
    if (!mine.length) return '<div class="dk-s"><small>No catering size set for this drink yet.</small></div>';
    return '<div class="dk-s">' + [['Hot', '♨'], ['Iced', '❄']].map(function (k) {
      var g = mine.filter(function (z) { return (z.canon.indexOf('hot') === 0) === (k[0] === 'Hot'); }); if (!g.length) return '';
      return '<div class="dk-r"><button type="button" class="dk-t" data-temp aria-label="All ' + k[0].toLowerCase() + ' cups of ' + esc(p.name) + '">' + k[1] + ' ' + k[0] + '</button>' + g.map(function (z) {
        return '<button type="button" data-size="' + esc(z.label) + '" aria-label="' + esc(p.name + ', ' + z.label) + '" aria-pressed="' + (!on || on.indexOf(z.label) > -1) + '">' + esc(z.label.replace(/^(hot|iced)\s+/i, '')) + '</button>';
      }).join('') + '</div>';
    }).join('') + '</div>';
  }
  function dkSync(t) { // no cup left on = the drink is off
    Array.prototype.forEach.call(t.querySelectorAll('.dk-r'), function (r) { r.querySelector('[data-temp]').setAttribute('aria-pressed', String(!!r.querySelector('[data-size][aria-pressed="true"]'))); });
  }
  function dkRead() {
    var d = [], z = {};
    Array.prototype.forEach.call($('cp-drinks').querySelectorAll('[data-drink]:checked'), function (x) {
      var all = x.closest('.dk').querySelectorAll('[data-size]'), on = x.closest('.dk').querySelectorAll('[data-size][aria-pressed="true"]');
      d.push(x.dataset.drink); if (on.length && on.length < all.length) z[x.dataset.drink] = Array.prototype.map.call(on, function (b) { return b.dataset.size; });
    });
    return { drinks: d.length ? d : null, sizes: z };
  }
  function cpDrinks(sel, ds) {
    Promise.all([sb.from('products').select('id,name,category,media,sizes').order('sort'), sb.from('catering_sizes').select('label,canon').eq('active', true).order('sort')]).then(function (x) {
      var r = x[0], cups = x[1].data || [];
      var FOOD = ['Food', 'Pasta', 'Desserts', 'Pastries'];
      var list = (r.data || []).filter(function (p) { return FOOD.indexOf(p.category) < 0; }), cats = [];
      list.forEach(function (p) { if (cats.indexOf(p.category) < 0) cats.push(p.category); });
      $('cp-drinks').innerHTML = cats.map(function (c) {
        return '<div class="dk-h">' + esc(c) + '</div><div class="dk-g">' + list.filter(function (p) { return p.category === c; }).map(function (p) {
          return '<div class="dk"><label><input type="checkbox" data-drink="' + esc(p.id) + '"' + (sel.indexOf(p.id) > -1 ? ' checked' : '') + '>' + (p.media && p.media.slug ? '<img src="' + esc(T.media(p.media.slug).img) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' : '<i></i>') + '<span>' + esc(p.name) + '</span></label>' + dkSizes(p, cups, ds) + '</div>';
        }).join('') + '</div>';
      }).join('');
      Array.prototype.forEach.call($('cp-drinks').querySelectorAll('.dk'), function (t) {
        var box = t.querySelector('[data-drink]'), all = t.querySelectorAll('[data-size]'); dkSync(t);
        box.onchange = function () { if (box.checked && !t.querySelector('[data-size][aria-pressed="true"]')) Array.prototype.forEach.call(all, function (b) { b.setAttribute('aria-pressed', 'true'); }); dkSync(t); };
        t.querySelector('.dk-s').onclick = function (e) {
          var b = e.target.closest('button'); if (!b) return;
          var set = b.dataset.size ? [b] : b.parentNode.querySelectorAll('[data-size]'), v = b.getAttribute('aria-pressed') !== 'true';
          Array.prototype.forEach.call(set, function (y) { y.setAttribute('aria-pressed', String(v)); });
          if (!t.querySelector('[data-size][aria-pressed="true"]')) box.checked = false;
          dkSync(t);
        };
      });
    });
  }
  window.addEventListener('tbb-cat-sizes', function () { if ($('cp-drinks').children.length) { var d = dkRead(); cpDrinks(d.drinks || [], d.sizes); } }); // a size was added or switched off: keep what is ticked now
  // shrink to max 1600px JPEG, upload to the public site-media bucket, save the path on the catering settings
  function shrink(file, max) {
    return new Promise(function (res, rej) {
      var img = new Image(), u = URL.createObjectURL(file);
      img.onload = function () { var k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); c.toBlob(function (b) { b ? res(b) : rej(new Error('Could not read that photo.')); }, 'image/jpeg', 0.86); };
      img.onerror = function () { rej(new Error('That file isn’t a photo we can read.')); }; img.src = u;
    });
  }
  function cpUpload(input, col) {
    input.addEventListener('change', function () {
      var f = input.files && input.files[0]; input.value = ''; if (!f) return;
      toast('Uploading photo…');
      shrink(f, 1600).then(function (blob) {
        var path = 'catering/' + col.replace('_path', '') + '-' + Date.now().toString(36) + '.jpg';
        return sb.storage.from('site-media').upload(path, blob, { contentType: 'image/jpeg', upsert: false }).then(function (u) {
          if (u.error) throw u.error;
          var patch = {}; patch[col] = path; patch.updated_at = new Date().toISOString(); patch.updated_by = me.id;
          return sb.from('catering_settings').update(patch).eq('id', 1).select().single();
        });
      }).then(function (r) { if (r.error) throw r.error; catSet = r.data; cpPhotos(r.data); toast('Photo updated — the Catering page shows it now.'); })
        .catch(function (e) { toast((e && e.message) || 'Upload failed.', true); });
    });
  }
  cpUpload($('cp-hero-in'), 'hero_path'); cpUpload($('cp-p2-in'), 'photo2_path');
  /* ---------- Promos & rewards (Marketing → Rewards tab + Home carousel) ---------- */
  var PM = [], pmCur = null, pmImg = null, pmProds = [];
  function pmLocal(iso) { if (!iso) return ''; var d = new Date(new Date(iso).getTime() + 8 * 3600e3); return d.toISOString().slice(0, 16); }
  function pmIso(v) { return v ? new Date(v + ':00+08:00').toISOString() : null; }
  function pmState(p) { var n = Date.now(); if (!p.active) return ['OFF', '#8C7B63']; if (new Date(p.starts_at) > n) return ['SCHEDULED', '#A8874E']; if (p.ends_at && new Date(p.ends_at) <= n) return ['ENDED', '#8A2A14']; return ['LIVE', '#3F6421']; }
  function pmLoad() {
    sb.from('products').select('id,name,media').order('sort').then(function (r) {
      pmProds = r.data || [];
      $('pm-product').innerHTML = '<option value="">— none —</option>' + pmProds.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('');
    });
    sb.from('promos').select('*').order('sort').order('starts_at', { ascending: false }).then(function (r) {
      if (r.error) { $('pm-list').textContent = r.error.message; return; }
      PM = r.data || [];
      $('pm-list').innerHTML = PM.length ? PM.map(function (p) {
        var st = pmState(p), img = p.image_path ? MEDIA + p.image_path : '';
        return '<div class="card" style="padding:0;overflow:hidden;display:flex;flex-direction:column">' + (img ? '<img src="' + esc(img) + '" alt="" style="width:100%;aspect-ratio:16/9;object-fit:cover">' : '') +
          '<div style="padding:14px;display:flex;flex-direction:column;gap:6px"><span style="align-self:flex-start;font-size:11px;font-weight:800;letter-spacing:.12em;color:#fff;background:' + st[1] + ';border-radius:999px;padding:4px 10px">' + st[0] + '</span>' +
          '<strong style="font-size:18px">' + esc(p.title) + '</strong>' + (p.body ? '<span style="font-size:13.5px;color:#4A3B2C">' + esc(p.body) + '</span>' : '') +
          '<span style="font-size:12.5px;color:#6B5A45">' + (p.tiers && p.tiers.length ? p.tiers.join(', ') + ' only' : 'Everyone') + ' · ' + new Date(p.starts_at).toLocaleDateString('en-PH') + (p.ends_at ? ' → ' + new Date(p.ends_at).toLocaleDateString('en-PH') : ' → open') + '</span>' +
          '<div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap">' + (st[0] === 'LIVE' ? '<button class="abtn" type="button" data-pm-send="' + p.id + '">📣 SEND</button>' : '') + '<button class="abtn ghost" type="button" data-pm-edit="' + p.id + '">EDIT</button><button class="abtn ghost" type="button" data-pm-tog="' + p.id + '">' + (p.active ? 'SWITCH OFF' : 'SWITCH ON') + '</button><button class="abtn ghost" type="button" data-pm-del="' + p.id + '" style="color:#8A2A14">DELETE</button></div></div></div>';
      }).join('') : '<p style="color:#6B5A45">No promos yet. Tap “+ NEW PROMO” to post your first one.</p>';
    });
  }
  function pmOpen(p) {
    pmCur = p || null; pmImg = p ? p.image_path : null;
    $('pm-h').textContent = p ? 'Edit promo' : 'New promo'; $('pm-edit').hidden = false;
    $('pm-kind').value = p ? p.kind : 'promo'; $('pm-kicker').value = p ? p.kicker || '' : ''; $('pm-title').value = p ? p.title : ''; $('pm-body').value = p ? p.body || '' : '';
    $('pm-product').value = p ? p.product_id || '' : ''; $('pm-cta').value = p ? p.cta_label : 'Order now'; $('pm-sort').value = p ? p.sort : 0; $('pm-active').checked = p ? p.active : true;
    $('pm-start').value = pmLocal(p ? p.starts_at : new Date().toISOString()); $('pm-end').value = pmLocal(p && p.ends_at);
    Array.prototype.forEach.call($('pm-tiers').querySelectorAll('[data-t]'), function (c) { c.checked = !!(p && p.tiers && p.tiers.indexOf(c.dataset.t) > -1); });
    $('pm-img').src = pmImg ? MEDIA + pmImg : 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; $('pm-result').textContent = '';
    $('pm-edit').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  /* 📣 send a live promo to opted-in members by SMS and/or email (campaigns function) */
  var pmS = null;
  function camp(body) {
    return sb.auth.getSession().then(function (s) {
      return fetch(T.fn('campaigns'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: T.SUPABASE_KEY, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify(body) }).then(function (r) { return r.json(); });
    });
  }
  function pmChannels() { return [$('pm-s-sms').checked && 'sms', $('pm-s-email').checked && 'email'].filter(Boolean); }
  function pmPreview() {
    if (!pmS) return; $('pm-s-count').textContent = 'Counting members…';
    camp({ action: 'preview', promo_id: pmS.id, channels: pmChannels().length ? pmChannels() : ['sms'], sms_text: $('pm-s-text').value }).then(function (r) {
      if (r.error) { $('pm-s-count').textContent = r.error; return; }
      if (!$('pm-s-text').value) $('pm-s-text').value = r.sms_text;
      $('pm-s-count').innerHTML = '<strong>' + r.members + '</strong> member' + (r.members === 1 ? '' : 's') + ' agreed to promos' + (pmS.tiers && pmS.tiers.length ? ' (' + pmS.tiers.join(', ') + ' only)' : '') + ' · SMS to <strong>' + r.sms + '</strong>' + (r.sms_ready ? '' : ' <span style="color:#8A2A14">(add your Semaphore key first)</span>') + ' · email to <strong>' + r.email + '</strong>' + (r.email_ready ? '' : ' <span style="color:#8A2A14">(add your Resend key first)</span>');
    });
  }
  function pmLen() { var n = $('pm-s-text').value.length; $('pm-s-len').textContent = n + ' characters · ' + Math.max(1, Math.ceil(n / 160)) + ' SMS per person'; }
  function pmLog() {
    sb.from('campaigns').select('*').order('created_at', { ascending: false }).limit(8).then(function (r) {
      var rows = r.data || [];
      $('pm-s-log').innerHTML = rows.length ? '<strong>Recent sends</strong>' + rows.map(function (c) { return '<div style="border-top:1px solid #E6D7BC;padding:6px 0">' + esc(c.title) + ' · ' + new Date(c.created_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' · SMS ' + c.sms_sent + ' · email ' + c.email_sent + (c.failed ? ' · <span style="color:#8A2A14">' + c.failed + ' failed</span>' : '') + '</div>'; }).join('') : '';
    });
  }
  function pmSendOpen(p) {
    pmS = p; $('pm-send').hidden = false; $('pm-edit').hidden = true; $('pm-s-title').textContent = p.title; $('pm-s-text').value = ''; $('pm-s-result').textContent = '';
    pmPreview(); setTimeout(pmLen, 600); pmLog(); $('pm-send').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('pm-s-text').addEventListener('input', pmLen);
  $('pm-s-sms').addEventListener('change', pmPreview); $('pm-s-email').addEventListener('change', pmPreview);
  $('pm-s-x').addEventListener('click', function () { $('pm-send').hidden = true; pmS = null; });
  $('pm-s-go').addEventListener('click', function () {
    var ch = pmChannels(), out = $('pm-s-result'), b = this; if (!pmS) return;
    if (!ch.length) { out.style.color = '#8A2A14'; out.textContent = 'Tick SMS, email or both.'; return; }
    if (!window.confirm('Send “' + pmS.title + '” now by ' + ch.join(' and ') + '? This can’t be undone.')) return;
    b.disabled = true; out.style.color = '#4A3B2C'; out.textContent = 'Sending…';
    camp({ action: 'send', promo_id: pmS.id, channels: ch, sms_text: $('pm-s-text').value }).then(function (r) {
      b.disabled = false;
      if (r.error && !r.sms_sent && !r.email_sent) { out.style.color = '#8A2A14'; out.textContent = r.error; return; }
      out.style.color = '#3F6421'; out.textContent = '✓ Sent — SMS ' + (r.sms_sent || 0) + ', email ' + (r.email_sent || 0) + (r.failed ? ' · ' + r.failed + ' failed: ' + (r.error || '') : '') + '.';
      pmLog();
    }).catch(function () { b.disabled = false; out.style.color = '#8A2A14'; out.textContent = 'No connection. Please try again.'; });
  });
  $('pm-new').addEventListener('click', function () { pmOpen(null); });
  $('pm-cancel').addEventListener('click', function () { $('pm-edit').hidden = true; });
  $('pm-noimg').addEventListener('click', function () { pmImg = null; $('pm-img').src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='; });
  $('pm-file').addEventListener('change', function () {
    var f = this.files && this.files[0]; this.value = ''; if (!f) return;
    toast('Uploading photo…');
    shrink(f, 1600).then(function (blob) {
      var path = 'promos/promo-' + Date.now().toString(36) + '.jpg';
      return sb.storage.from('site-media').upload(path, blob, { contentType: 'image/jpeg', upsert: false }).then(function (u) { if (u.error) throw u.error; pmImg = path; $('pm-img').src = MEDIA + path; toast('Photo ready — save to publish.'); });
    }).catch(function (e) { toast((e && e.message) || 'Upload failed.', true); });
  });
  $('pm-list').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var id = b.dataset.pmEdit || b.dataset.pmTog || b.dataset.pmDel || b.dataset.pmSend, p = PM.filter(function (x) { return x.id === id; })[0]; if (!p) return;
    if (b.dataset.pmSend) return pmSendOpen(p);
    if (b.dataset.pmEdit) return pmOpen(p);
    if (b.dataset.pmTog) return sb.from('promos').update({ active: !p.active, updated_at: new Date().toISOString() }).eq('id', id).then(function (r) { if (r.error) toast(r.error.message, true); else { toast(p.active ? 'Switched off.' : 'Live now.'); pmLoad(); } });
    if (b.dataset.pmDel && confirm('Delete “' + p.title + '”? This can’t be undone.')) sb.from('promos').delete().eq('id', id).then(function (r) { if (r.error) toast(r.error.message, true); else { toast('Deleted.'); pmLoad(); } });
  });
  $('pm-form').addEventListener('submit', function (e) {
    e.preventDefault(); var out = $('pm-result');
    var title = $('pm-title').value.trim(), start = pmIso($('pm-start').value) || new Date().toISOString(), end = pmIso($('pm-end').value);
    if (title.length < 2) { out.style.color = '#8A2A14'; out.textContent = 'Add a title.'; return; }
    if (end && new Date(end) <= new Date(start)) { out.style.color = '#8A2A14'; out.textContent = 'The end must be after the start.'; return; }
    var row = { kind: $('pm-kind').value, kicker: $('pm-kicker').value.trim() || null, title: title, body: $('pm-body').value.trim() || null, product_id: $('pm-product').value || null,
      cta_label: $('pm-cta').value.trim() || 'Order now', image_path: pmImg, starts_at: start, ends_at: end, sort: parseInt($('pm-sort').value, 10) || 0, active: $('pm-active').checked,
      tiers: Array.prototype.filter.call($('pm-tiers').querySelectorAll('[data-t]'), function (c) { return c.checked; }).map(function (c) { return c.dataset.t; }), updated_at: new Date().toISOString() };
    var q = pmCur ? sb.from('promos').update(row).eq('id', pmCur.id) : sb.from('promos').insert(row);
    q.then(function (r) {
      if (r.error) { out.style.color = '#8A2A14'; out.textContent = r.error.message; return; }
      out.style.color = '#3F6421'; out.textContent = row.active ? 'Published — customers see it on the Rewards tab now.' : 'Saved (switched off).';
      $('pm-edit').hidden = true; pmLoad();
    });
  });

  $('cp-form').addEventListener('submit', function (e) {
    e.preventDefault(); var out = $('cp-result');
    var lines = function (id, max, len) { return $(id).value.split('\n').map(function (x) { return x.trim().slice(0, len); }).filter(Boolean).slice(0, max); };
    var types = lines('cp-types', 20, 60), mp = $('cp-minpax').value, ld = $('cp-lead').value;
    if (!$('cp-headline').value.trim()) { out.style.color = '#8A2A14'; out.textContent = 'Add a headline.'; return; }
    if (!types.length) { out.style.color = '#8A2A14'; out.textContent = 'Add at least one event type.'; return; }
    var patch = { accepting: $('cp-accepting').checked, headline: $('cp-headline').value.trim().slice(0, 80), tagline: $('cp-tagline').value.trim() || null, intro: $('cp-intro').value.trim() || null,
      highlights: lines('cp-highlights', 12, 160), event_types: types, drinks: dkRead().drinks, drink_sizes: dkRead().sizes, min_pax: mp === '' ? null : Number(mp), lead_days: ld === '' ? null : Number(ld), note: $('cp-note').value.trim() || null, updated_at: new Date().toISOString(), updated_by: me.id };
    sb.from('catering_settings').update(patch).eq('id', 1).select().single().then(function (r) {
      if (r.error) { out.style.color = '#8A2A14'; out.textContent = 'Could not save: ' + r.error.message; return; }
      catSet = r.data; out.style.color = '#3F6421'; out.textContent = 'Saved — the Catering page shows it now.'; window.dispatchEvent(new Event('tbb-cat-saved'));
    });
  });

  /* ---------- Deliveries: riders, assignment, live monitoring ---------- */
  var riders = [], offRiders = [], ridersAt = 0, tracks = {}, dMap = null, dMarks = {}, dWatching = false;
  function ago(iso) { return window.TBBMap ? TBBMap.ago(iso) : ''; }
  function loadRiders(force) {
    if (!can('orders')) return Promise.resolve();
    if (!force && Date.now() - ridersAt < 30000) return Promise.resolve();
    ridersAt = Date.now();
    sb.from('offline_riders').select('*').order('name').then(function (r) { if (!r.error) { offRiders = r.data || []; if (!$('t-delivery').hidden) dDraw(); } });
    sb.from('store_settings').select('store_delivery_staff').eq('id', 1).maybeSingle().then(function (r) { if (r.data) storeStaff = !!r.data.store_delivery_staff; });
    return api('riders').catch(function () { return null; }).then(function (d) { ridersErr = !(d && d.riders); if (ridersErr) ridersAt = 0; if (d && d.riders) { riders = d.riders; riderLines(); if (!$('t-delivery').hidden) dDraw(); } });
  }
  /* store ↔ rider calls: one private channel per rider; a rider calling the store rings this page wherever you are */
  var rLines = {};
  function riderLines() {
    if (!window.TBBCall) return;
    riders.forEach(function (r) {
      if (!r.active || !r.call_key || rLines[r.id]) return;
      var ch = sb.channel('rdr:' + r.call_key, { config: { broadcast: { self: false } } });
      rLines[r.id] = { ch: ch, call: TBBCall.create({ channel: ch, me: 'store', myName: 'The Brew Box', them: { name: r.name + ' (rider)', phone: r.phone }, log: function () {} }) };
      ch.subscribe();
    });
    Object.keys(rLines).forEach(function (id) { if (!riders.some(function (r) { return r.id === id && r.active; })) { sb.removeChannel(rLines[id].ch); delete rLines[id]; } });
  }
  function callRider(id) {
    var r = riders.filter(function (x) { return x.id === id; })[0], line = rLines[id]; if (!r) return;
    api('ring_rider', { id: id }).catch(function () {}); // wakes the rider's phone even if the rider page is closed
    if (!line || !line.call.supported) { location.href = 'tel:' + r.phone; return; }
    line.call.call();
  }
  setInterval(function () { if (riders.length && !document.hidden) loadRiders(true); }, 45000);
  function dStage(o) {
    if (o.status === 'cancelled') return 'Cancelled';
    if (o.delivered_at || o.status === 'completed') return 'Delivered';
    if (o.arrived_at) return 'Rider arrived';
    if (o.out_at) return 'On the way';
    if (o.offline_rider_id && (storeRow() || {}).id === o.offline_rider_id) return 'Store delivery · ' + (o.status === 'ready' ? 'ready to go' : 'preparing');
    if (o.offline_rider_id) return 'No-app rider · ' + (o.status === 'ready' ? 'ready for pickup' : 'store preparing');
    if (o.rider_picked_at) return 'Rider has the order';
    if (o.to_store_at) return 'Rider going to store';
    if (o.rider_id) return o.status === 'ready' ? 'Assigned · ready for pickup' : 'Assigned · store preparing';
    return o.status === 'ready' ? 'Ready · needs a rider' : 'Needs a rider';
  }
  /* who delivers this? every choice is a button. "Store will deliver" is the owner's, or the team's when the owner switches it on */
  var pickOpen = {}, storeStaff = false, ridersErr = false;
  function storeRow() { return offRiders.filter(function (x) { return x.is_store; })[0]; }
  function canStore() { return !!storeRow() && (isOwner() || storeStaff); }
  function picker(o, rs) {
    var cur = o.rider_id || (o.offline_rider_id ? 'off:' + o.offline_rider_id : ''), sr = storeRow();
    function chip(v, label, kind) { var on = v === cur; return '<button type="button" class="abtn ' + (on ? 'primary' : kind === 'store' ? '' : 'ghost') + '" data-pick="' + esc(v) + '" data-oid="' + o.id + '" aria-pressed="' + on + '" style="min-height:46px;letter-spacing:0;text-transform:none">' + (on ? '✓ ' : '') + label + '</button>'; }
    if (cur && !pickOpen[o.id]) return '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button type="button" class="abtn ghost" data-pickopen="' + o.id + '">↔ CHANGE WHO DELIVERS</button></span>';
    var h = '<div style="display:flex;flex-direction:column;gap:8px"><strong>Who will deliver this?</strong>';
    if (sr && canStore()) h += '<span style="display:flex;gap:8px;flex-wrap:wrap">' + chip('off:' + sr.id, '🏪 Store will deliver', 'store') + '</span>';
    if (rs.length) h += '<span style="font-size:13px;color:#4A3B2C">Riders with the app (tap one, their phone rings)</span><span style="display:flex;gap:8px;flex-wrap:wrap">' + rs.map(function (r) { if (r.deliveries && r.id !== cur) return '<button type="button" class="abtn ghost" disabled style="min-height:46px;letter-spacing:0;text-transform:none;opacity:.55">🛵 ' + esc(r.name) + ' · on a delivery</button>'; return chip(r.id, (r.on_duty ? '🟢 ' : '⚪ ') + esc(r.name) + (r.deliveries ? ' · ' + r.deliveries + ' active' : r.on_duty ? '' : ' · off duty')); }).join('') + '</span>';
    if (cur) h += '<span><button type="button" class="abtn ghost" data-pick="" data-oid="' + o.id + '">✕ REMOVE FROM THIS ORDER</button></span>';
    return h + '</div>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-pick],[data-pickopen],[data-ophoto]'); if (!b) return; e.stopPropagation();
    if (b.hasAttribute('data-ophoto')) { sb.storage.from('order-photos').createSignedUrl(b.dataset.ophoto, 600).then(function (r) { if (r.error) return toast('Could not open the photo.', true); photoBox(r.data.signedUrl); }); return; }
    if (b.hasAttribute('data-pickopen')) { pickOpen[b.dataset.pickopen] = 1; drawOrders(); if (!$('t-delivery').hidden) dDraw(); return; }
    var o = orders.filter(function (y) { return y.id === b.dataset.oid; })[0]; if (!o || b.getAttribute('aria-pressed') === 'true') return;
    b.disabled = true; delete pickOpen[o.id]; assign(o, b.dataset.pick);
  });
  function photoBox(u) {
    var ov = document.createElement('div'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Photo'); ov.style.cssText = 'position:fixed;inset:0;z-index:95;background:rgba(20,16,10,.86);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px';
    ov.innerHTML = '<img alt="Order photo" src="' + esc(u) + '" style="max-width:100%;max-height:82vh;border-radius:14px"><button type="button" class="abtn" style="min-height:48px">CLOSE</button>'; ov.onclick = function () { ov.remove(); }; document.body.appendChild(ov); ov.querySelector('button').focus();
  }
  /* ---------- customer problem reports (photo + what happened), store team only ---------- */
  var PROBKIND = { spill: '💧 Spilled or damaged', wrong_item: '🔁 Wrong item', missing_item: '❓ Missing item', quality: '👎 Taste or quality', late: '⏱ Came late', other: '💬 Other concern' }, probAt = 0;
  function loadProblems(force) {
    var box = $('o-problems'); if (!box || !can('orders') || (!force && Date.now() - probAt < 15000)) return; probAt = Date.now();
    sb.from('order_problems').select('*, orders(ref, customer_name, phone, total)').is('resolved_at', null).order('created_at', { ascending: false }).limit(20).then(function (r) {
      if (r.error) return; var l = r.data || []; box.hidden = !l.length; if (!l.length) { box.innerHTML = ''; return; }
      box.innerHTML = '<h2 style="font-size:22px">⚠ Customer reports to settle · ' + l.length + '</h2>' + l.map(function (p) { var o = p.orders || {}; return '<div style="border-top:1px solid #EFE6D3;padding-top:10px;display:flex;flex-direction:column;gap:6px;font-size:14.5px"><span><strong>' + esc(o.ref || '') + ' · ' + esc(o.customer_name || '') + '</strong> · <a href="tel:' + esc(o.phone || '') + '">' + esc(o.phone || '') + '</a></span><span><strong>' + (PROBKIND[p.kind] || esc(p.kind)) + '</strong>' + (p.note ? ': ' + esc(p.note) : '') + '</span><span style="color:#6B5A45;font-size:13px">' + new Date(p.created_at).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '</span><span style="display:flex;gap:8px;flex-wrap:wrap">' + (p.photo_path ? '<button type="button" class="abtn" data-ophoto="' + esc(p.photo_path) + '">📷 VIEW PHOTO</button>' : '') + '<button type="button" class="abtn primary" data-solve="' + p.id + '">✓ SETTLED</button></span></div>'; }).join('');
      box.querySelectorAll('[data-solve]').forEach(function (b) { b.onclick = function () {
        var n = window.prompt('How was it settled? The customer will see this (optional). This does not refund any money.', ''); if (n === null) return; b.disabled = true;
        sb.from('order_problems').update({ resolved_at: new Date().toISOString(), resolved_by: me.id, resolved_note: n.trim().slice(0, 300) || null }).eq('id', +b.dataset.solve).then(function (r) { if (r.error) { b.disabled = false; return toast('Could not save: ' + r.error.message, true); } toast('Settled ✓'); loadProblems(true); });
      }; });
    });
  }
  function dBox(o) {
    var t = tracks[o.id] || {}, open = !o.voided_at && ['new', 'preparing', 'ready'].indexOf(o.status) > -1 && !o.delivered_at;
    var rs = riders.filter(function (r) { return r.active || r.id === o.rider_id; });
    var sel = open && can('orders') && !o.out_at ? picker(o, rs) : '';
    var rn = riders.filter(function (r) { return r.id === o.rider_id; })[0];
    return '<div class="dbox"><div><strong>📍 ' + esc(o.delivery_address || '') + '</strong>' + (o.delivery_landmark ? '<br><span style="color:#4A3B2C">Landmark: ' + esc(o.delivery_landmark) + '</span>' : '') + (o.delivery_zone_flag ? '<br><span style="color:#A12B1F;font-weight:700">⚠ ' + esc(o.delivery_zone_flag) + ' — check the fee with the rider</span>' : '') + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><span class="pill">' + esc(dStage(o)).toUpperCase() + '</span>' + (o.delivery_fee ? '<span class="pill">FEE ' + T.peso(o.delivery_fee) + '</span>' : '') +
      (o.order_photo_path ? '<button type="button" class="abtn ghost" data-ophoto="' + esc(o.order_photo_path) + '">📷 ORDER PHOTO</button>' : '') +
      (rn ? '<span>🛵 ' + esc(rn.name) + '</span>' : '') +
      (o.out_at && t.rider_at ? '<span style="color:#4A3B2C">Rider GPS ' + ago(t.rider_at) + '</span>' : '') +
      (open && !o.out_at && o.backout_at ? '<div style="flex-basis:100%;background:#F3D9D2;color:#7A1F0E;border-radius:12px;padding:10px 12px;line-height:1.45"><strong>⚠ ' + esc(o.backout_rider || 'The rider') + ' backed out</strong> · ' + new Date(o.backout_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + '<br>Reason: ' + esc(o.backout_reason || '') + (o.backout_had_order ? '<br><strong>He had already picked it up. Check that the order is back at the store.</strong>' : '') + (o.rider_id || o.offline_rider_id ? '' : '<br>Looking for another rider. You can also pick one below.') + '</div>' : '') +
      '<span style="color:#4A3B2C">Customer GPS: ' + ({ sharing: 'shared ✓', declined: 'declined', stopped: 'stopped', blocked: 'blocked on phone' }[t.cust_sharing] || 'not shared') + '</span></div>' + sel +
      (!riders.length && open && !o.offline_rider_id ? '<span style="color:#8A2A14">' + (ridersErr ? 'App riders couldn’t load. Check the internet, they will show by themselves.' : 'No app riders yet. The owner can add one in the Team tab.') + '</span>' : '') +
      (riders.length && open && !o.rider_id && !o.offline_rider_id && ['paid', 'pay_at_counter'].indexOf(o.payment_status) > -1 ? '<span style="color:#8A5A00;font-weight:700">⚡ ' + (riders.some(function (r) { return r.on_duty && !r.deliveries; }) ? 'Ringing every free On-duty rider. The first to accept gets it.' : riders.some(function (r) { return r.on_duty; }) ? 'All On-duty riders are on a delivery. It rings again as soon as one is free.' : 'No rider is On duty — riders were alerted to accept it. Pick one above to assign now.') + '</span>' : '') +
      (rn && o.rider_id && !o.rider_accepted_at && !o.delivered_at ? '<span style="color:#8A5A00;font-weight:700">🔔 Ringing ' + esc(String(rn.name).split(' ')[0]) + ' — waiting for them to ACCEPT (moves to the next rider after 3 min)</span>' : '') +
      offBox(o, open) +
      (rn && rn.active ? '<span style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="abtn ghost" data-rcall="' + esc(rn.id) + '">📞 CALL ' + esc(String(rn.name).split(' ')[0]).toUpperCase() + '</button></span>' : '') + '</div>';
  }

  /* ---------- no-app (offline) riders: the store taps ON THE WAY / DELIVERED for them ---------- */
  function offBox(o, open) {
    if (!o.offline_rider_id) return '';
    var x = offRiders.filter(function (r) { return r.id === o.offline_rider_id; })[0] || {}, nm = o.offline_rider_name || x.name || 'Rider';
    var h = '<div style="background:#FBF3E2;border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:8px"><span>' + (x.is_store ? '<strong>🏪 The store is delivering this.</strong> The customer sees “Our store team” and an estimated arrival. Riders’ alerts are off.' : '<strong>📵 ' + esc(x.name || nm) + '</strong> · no app. The customer sees “' + esc(nm) + ' is your rider” and an estimated arrival. Other riders’ alerts were switched off.') + '</span>';
    if (open && o.customer_received_at) h += '<span style="background:#E4F2DC;color:#2B6A1F;border-radius:10px;padding:8px 10px;font-weight:700">✅ The customer tapped “I received my order” at ' + new Date(o.customer_received_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + '. Tap DELIVERED once you have the cash.</span>';
    if (open && can('orders')) {
      if (!o.out_at) h += '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select data-off-eta data-oid="' + o.id + '" aria-label="Estimated trip time">' + [10, 15, 20, 25, 30, 45, 60].map(function (m) { return '<option value="' + m + '"' + (m === 15 ? ' selected' : '') + '>~' + m + ' min trip</option>'; }).join('') + '</select><button type="button" class="abtn primary" data-off-out="' + o.id + '">🛵 ON THE WAY</button><button type="button" class="abtn" data-off-done="' + o.id + '">✓ ALREADY DELIVERED</button></span>';
      else h += '<span style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><span class="pill wait">LEFT ' + new Date(o.out_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + ' · ~' + (o.offline_eta_min || 15) + ' MIN</span><button type="button" class="abtn primary" data-off-done="' + o.id + '">✓ DELIVERED</button></span>';
    }
    if (x.phone) h += '<a class="abtn ghost" style="align-self:flex-start;text-decoration:none" href="tel:' + esc(x.phone) + '">☎ CALL ' + esc(String(x.name || nm).split(' ')[0]).toUpperCase() + ' · ' + esc(x.phone) + '</a>';
    return h + '</div>';
  }
  function offSave(o, upd, msg) {
    sb.from('orders').update(upd).eq('id', o.id).select().single().then(function (r) {
      if (r.error) { toast('Could not save: ' + r.error.message.replace(/^.*?: /, ''), true); return; }
      orders = orders.map(function (y) { return y.id === o.id ? r.data : y; }); toast(msg); drawOrders(); if (!$('t-delivery').hidden) dDraw();
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-off-out],[data-off-done]'); if (!b) return;
    var id = b.getAttribute('data-off-out') || b.getAttribute('data-off-done'), o = orders.filter(function (y) { return y.id === id; })[0]; if (!o) return;
    if (b.hasAttribute('data-off-out')) {
      if (o.status !== 'ready' && !confirm(o.ref + ' isn’t marked READY yet. Send it out anyway?')) return;
      var es = b.parentNode.querySelector('[data-off-eta]'), m = es ? Number(es.value) : 15;
      offSave(o, { out_at: new Date().toISOString(), offline_eta_min: m }, o.ref + ' is on the way · customer sees about ' + m + ' min.');
    } else {
      var upd = { status: 'completed', delivered_at: new Date().toISOString() };
      if (o.payment_status !== 'paid') {
        if (o.payment_status !== 'pay_at_counter') { toast(o.ref + ' isn’t paid yet. Settle the payment first.', true); return; }
        if (!confirm('Is the cash in hand? ' + T.peso(o.total) + ' for ' + o.ref + '. Tap OK only if you already have it. This marks the order PAID and COMPLETED.')) return;
        Object.assign(upd, { payment_status: 'paid', paid_with: o.paid_with === 'qrph' ? 'qrph' : 'cash', paid_at: new Date().toISOString(), cod_collected: true });
      }
      offSave(o, upd, o.ref + ' delivered ✓');
    }
  });
  function offList() {
    var box = $('d-off'); if (!box) return;
    if (!isOwner() || !storeRow()) { box.innerHTML = ''; return; }
    box.innerHTML = '<label class="toggle" style="margin-top:8px"><input type="checkbox" id="sd-staff"' + (storeStaff ? ' checked' : '') + '><span><strong>🏪 Let the store team use “Store will deliver”</strong><small>Off: only you, the owner, can use it. On: staff with Live orders can too.</small></span></label>';
    var sw = $('sd-staff'); if (sw) sw.onchange = function () { var on = sw.checked; sw.disabled = true; sb.from('store_settings').update({ store_delivery_staff: on }).eq('id', 1).select('store_delivery_staff').single().then(function (r) { sw.disabled = false; if (r.error) { sw.checked = !on; return toast('Could not save: ' + r.error.message, true); } storeStaff = on; toast(on ? 'The store team can now use Store will deliver.' : 'Only you can use Store will deliver now.'); }); };
  }
  function assign(o, riderId) {
    if (riderId === (o.rider_id || '') && !o.offline_rider_id) return;
    if (riderId.indexOf('off:') === 0) { offSave(o, { offline_rider_id: riderId.slice(4) }, ((storeRow() || {}).id === riderId.slice(4) ? 'The store will deliver ' : 'Rider set for ') + o.ref + '. Riders’ alerts were switched off.'); return; }
    if (!riderId && o.offline_rider_id) { offSave(o, { offline_rider_id: null }, 'Rider removed from ' + o.ref + '.'); return; }
    sb.from('orders').update({ rider_id: riderId || null }).eq('id', o.id).select().single().then(function (r) {
      if (r.error) { toast('Could not assign: ' + r.error.message.replace(/^.*?: /, ''), true); drawOrders(); return; }
      orders = orders.map(function (x) { return x.id === o.id ? r.data : x; });
      if (riderId) api('order_notify', { ref: o.ref, kind: 'assigned' }).then(function (d) { toast(d && d.delivered ? 'Rider assigned and notified.' : 'Rider assigned. (They’ll see it on their rider page.)'); }).catch(function () {});
      else toast('Rider removed from ' + o.ref + '.');
      loadRiders(true); drawOrders(); if (!$('t-delivery').hidden) dDraw();
    });
  }
  function loadTracks() {
    var ids = orders.filter(function (o) { return o.order_type === 'delivery'; }).map(function (o) { return o.id; });
    if (!ids.length || !can('orders')) return Promise.resolve();
    return sb.from('delivery_tracks').select('*').in('order_id', ids).then(function (r) { if (!r.error) r.data.forEach(function (t) { tracks[t.order_id] = t; }); });
  }
  function dWatch() {
    if (dWatching || !can('orders')) return; dWatching = true;
    sb.channel('tracks-live').on('postgres_changes', { event: '*', schema: 'public', table: 'delivery_tracks' }, function (p) {
      var t = p.new; if (!t || !t.order_id) return; tracks[t.order_id] = t;
      if (!$('t-delivery').hidden) dMapDraw();
    }).subscribe();
  }
  function dLoad() { loadRiders(true); loadTracks().then(dDraw); dWatch(); if (window.TBBRiderKpi) TBBRiderKpi.load(); if (window.TBBRiderPay) TBBRiderPay.load(); }
  function dDraw() {
    var ds = orders.filter(function (o) { return o.order_type === 'delivery' && !o.archived_at; });
    var act = ds.filter(function (o) { return ['new', 'preparing', 'ready'].indexOf(o.status) > -1 && !o.delivered_at && ['paid', 'pay_at_counter'].indexOf(o.payment_status) > -1; });
    var today = ds.filter(function (o) { return o.created_at >= startOfToday(); });
    $('dk-wait').textContent = act.filter(function (o) { return !o.rider_id && !o.offline_rider_id; }).length;
    $('dk-asg').textContent = act.filter(function (o) { return (o.rider_id || o.offline_rider_id) && !o.out_at; }).length;
    $('dk-out').textContent = act.filter(function (o) { return o.out_at; }).length;
    $('dk-done').textContent = today.filter(function (o) { return o.status === 'completed'; }).length;
    var box = $('d-list');
    box.innerHTML = act.length ? '' : '<p style="color:#6B5A45">No active deliveries. Delivery orders appear here as soon as they’re placed.</p>';
    act.sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }).forEach(function (o) {
      var mm = (msgs[o.id] || []).filter(function (m) { return m.channel === 'rider'; }), last = mm[mm.length - 1];
      var el = document.createElement('article'); el.className = 'ocard'; el.style.cssText = 'gap:8px';
      el.innerHTML = '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>' + esc(o.ref) + ' · ' + esc(o.customer_name) + '</strong><span style="color:#6B5A45;font-size:13px">' + new Date(o.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + ' · ' + T.peso(o.total) + (o.payment_status === 'paid' ? ' paid' : ' COD') + '</span></div>' + dBox(o) +
        '<div style="font-size:13px;color:#4A3B2C">💬 Rider chat: ' + (mm.length ? mm.length + ' message' + (mm.length > 1 ? 's' : '') + ' · last ' + ago(last.created_at) + ' from ' + (last.sender === 'rider' ? 'rider' : 'customer') : 'none yet') + '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="abtn" data-log>VIEW LOG</button>' + (tracks[o.id] && tracks[o.id].rider_lat ? '<button type="button" class="abtn ghost" data-focus>SHOW ON MAP</button>' : '') + '</div><div class="dlog" hidden></div>';
      var sel = el.querySelector('select[data-assign]'); if (sel) sel.addEventListener('change', function () { assign(o, sel.value); });
      el.querySelectorAll('[data-rcall]').forEach(function (b) { b.onclick = function () { callRider(b.dataset.rcall); }; });
      el.querySelector('[data-log]').onclick = function () { dLog(o, el.querySelector('.dlog')); };
      var fb = el.querySelector('[data-focus]'); if (fb) fb.onclick = function () { var t = tracks[o.id]; dMap.setView([t.rider_lat, t.rider_lng], 16); $('d-map').scrollIntoView({ behavior: 'smooth', block: 'center' }); };
      box.appendChild(el);
    });
    var dist = function (m) { return m == null ? '' : m < 1000 ? m + ' m from store' : (m / 1000).toFixed(1) + ' km from store'; };
    $('d-riders').innerHTML = riders.length ? riders.slice().sort(function (a, b) { return (b.on_duty ? 1 : 0) - (a.on_duty ? 1 : 0); }).map(function (r) {
      var duty = !r.active ? '<span class="pill bad">SWITCHED OFF</span>' : r.on_duty ? '<span class="pill ok">ON DUTY</span>' : '<span class="pill">OFF DUTY</span>';
      return '<div style="display:flex;flex-direction:column;gap:8px;padding:10px 0;border-top:1px solid #EFE6D3;font-size:14px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span style="display:flex;gap:10px;align-items:center"><img src="' + esc(r.photo || 'assets/img/icon-192.png') + '" alt="" width="40" height="40" style="width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none"><span><strong>' + esc(r.name) + '</strong> <span style="color:#8A5A00;font-weight:700">' + (r.ratings ? '★ ' + r.rating.toFixed(1) + ' (' + r.ratings + ')' : '★ new') + '</span><br>' + esc([r.model || r.vehicle, r.color, r.plate].filter(Boolean).join(' · ')) + '<br><small style="color:#6B5A45">' + esc([dist(r.from_store_m), r.on_duty && r.duty_at ? 'checked in ' + ago(r.duty_at) : '', r.last_location_at ? 'delivery GPS ' + ago(r.last_location_at) : ''].filter(Boolean).join(' · ')) + '</small></span></span>' +
        '<span style="text-align:right;display:flex;flex-direction:column;gap:4px;align-items:flex-end">' + duty + (r.deliveries ? '<span class="pill wait">' + r.deliveries + ' ACTIVE' + (r.on_the_way ? ' · ' + r.on_the_way + ' ON THE WAY' : '') + '</span>' : '') + '</span></div>' +
        (r.active ? '<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="abtn" data-rcall="' + esc(r.id) + '">📞 CALL IN APP</button><a class="abtn ghost" href="tel:' + esc(r.phone) + '">☎ ' + esc(r.phone || '') + '</a></div>' : '') + '</div>';
    }).join('') : '<p style="color:#6B5A45">No riders yet. ' + (isOwner() ? 'Add one in the Team tab (role: Rider).' : 'Ask the owner to add riders.') + '</p>';
    $('d-riders').querySelectorAll('[data-rcall]').forEach(function (b) { b.onclick = function () { callRider(b.dataset.rcall); }; });
    $('d-add-rider').hidden = !isOwner(); offList();
    var fin = today.filter(function (o) { return o.status === 'completed' || o.status === 'cancelled'; });
    $('d-done').innerHTML = fin.length ? fin.map(function (o) { var rn = riders.filter(function (r) { return r.id === o.rider_id; })[0]; return '<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid #EFE6D3"><span>' + esc(o.ref) + ' · ' + esc(o.customer_name) + (rn ? ' · 🛵 ' + esc(rn.name) : '') + '</span><span>' + (o.status === 'cancelled' ? '<span class="pill bad">CANCELLED</span>' : '✓ ' + (o.delivered_at ? new Date(o.delivered_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : '') + (o.out_at && o.delivered_at ? ' · ' + Math.max(1, Math.round((new Date(o.delivered_at) - new Date(o.out_at)) / 60000)) + ' min ride' : '')) + '</span></div>'; }).join('') : '—';
    dMapDraw();
    var waiting = act.filter(function (o) { return !o.rider_id && !o.offline_rider_id; }).length; $('d-badge').textContent = waiting; $('d-badge').hidden = !waiting;
  }
  function dMapDraw() {
    if (!window.L || $('t-delivery').hidden) return;
    if (!dMap) {
      dMap = L.map('d-map', { scrollWheelZoom: false }); L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(dMap);
      if (storePin) { L.marker([storePin.lat, storePin.lng], { icon: L.divIcon({ className: 'tbbm', html: '<div class="tbbm-store">☕</div>', iconSize: [30, 30], iconAnchor: [15, 15] }), title: 'The Brew Box' }).addTo(dMap); dMap.setView([storePin.lat, storePin.lng], 14); }
      else dMap.setView([8.65, 124.75], 12);
    }
    setTimeout(function () { dMap.invalidateSize(); }, 60);
    var seen = {}, pts = [];
    orders.filter(function (o) { return o.order_type === 'delivery' && ['new', 'preparing', 'ready'].indexOf(o.status) > -1 && !o.delivered_at; }).forEach(function (o) {
      var t = tracks[o.id]; if (!t) return;
      var rn = riders.filter(function (r) { return r.id === o.rider_id; })[0];
      if (t.cust_lat != null) { var k = 'c' + o.id; seen[k] = 1; pts.push([t.cust_lat, t.cust_lng]); if (!dMarks[k]) dMarks[k] = L.marker([t.cust_lat, t.cust_lng], { icon: L.divIcon({ className: 'tbbm', html: '<div class="tbbm-dest"><span>🏠</span></div>', iconSize: [40, 40], iconAnchor: [20, 40] }) }).addTo(dMap); else dMarks[k].setLatLng([t.cust_lat, t.cust_lng]); dMarks[k].bindTooltip(o.ref + ' · ' + o.customer_name); }
      if (o.out_at && t.rider_lat != null) { var k2 = 'r' + o.rider_id; seen[k2] = 1; pts.push([t.rider_lat, t.rider_lng]); var stale = (Date.now() - new Date(t.rider_at).getTime()) > 60000;
        var html = '<div class="tbbm-rider' + (stale ? ' stale' : '') + '">🛵</div>';
        if (!dMarks[k2]) dMarks[k2] = L.marker([t.rider_lat, t.rider_lng], { icon: L.divIcon({ className: 'tbbm', html: html, iconSize: [46, 46], iconAnchor: [23, 23] }), zIndexOffset: 1000 }).addTo(dMap); else { dMarks[k2].setLatLng([t.rider_lat, t.rider_lng]); dMarks[k2].setIcon(L.divIcon({ className: 'tbbm', html: html, iconSize: [46, 46], iconAnchor: [23, 23] })); }
        dMarks[k2].bindTooltip((rn ? rn.name : 'Rider') + ' → ' + o.ref + ' · ' + ago(t.rider_at)); }
    });
    Object.keys(dMarks).forEach(function (k) { if (!seen[k]) { dMap.removeLayer(dMarks[k]); delete dMarks[k]; } });
    if (pts.length && !dMap._fitted) { if (storePin) pts.push([storePin.lat, storePin.lng]); dMap.fitBounds(pts, { padding: [40, 40], maxZoom: 16 }); dMap._fitted = true; }
  }
  var KIND = { to_store: 'Rider on the way to the store', picked_up: 'Rider picked up the order', order_photo: 'Rider sent a photo of the order', customer_received: 'Customer tapped “I received my order”', auto_assigned: 'Auto-assigned to the nearest On-duty rider (ringing)', accepted: 'Rider accepted the delivery', declined: 'Rider declined — offered to the next rider', assigned: 'Rider assigned', reassigned: 'Rider changed', unassigned: 'Rider removed', out_for_delivery: 'Rider left the store', arrived: 'Rider arrived', delivered: 'Delivered', locate: 'Rider opened navigation', location_shared: 'Customer shared GPS', location_declined: 'Customer declined GPS', location_stopped: 'Customer stopped GPS', location_blocked: 'GPS blocked on customer phone', tracking_stopped: 'Tracking stopped, GPS deleted', call_ring: 'Call started ringing', call_connected: 'Call connected', call_ended: 'Call ended', call_missed: 'Missed call', call_declined: 'Call declined', call_failed: 'Call couldn’t connect' };
  function dLog(o, el) {
    if (!el.hidden) { el.hidden = true; return; }
    el.hidden = false; el.textContent = 'Loading…';
    sb.from('delivery_events').select('*').eq('order_id', o.id).order('created_at').then(function (r) {
      if (r.error) { el.textContent = r.error.message; return; }
      el.innerHTML = r.data.length ? r.data.map(function (e) { return '<span>' + new Date(e.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) + ' · ' + esc(KIND[e.kind] || e.kind) + (e.actor !== 'system' ? ' <span style="color:#6B5A45">(' + e.actor + ')</span>' : '') + (e.meta && e.meta.secs ? ' · ' + e.meta.secs + ' s' : '') + (e.meta && e.meta.reason ? ' · “' + esc(e.meta.reason) + '”' : '') + (e.meta && e.meta.timeout ? ' · no answer in 3 min' : '') + '</span>'; }).join('') : '<span>No events yet.</span>';
    });
  }
  /* ---------- delivery rates by barangay (table delivery_zones; place-order charges the tapped zone's fee) ---------- */
  var ZAREAS = null, ZALL = [];
  function areaOpts(z) { // official barangays (table barangay_areas); "town:Villanueva" = every barangay of that town
    var cur = (z.areas || []).slice().sort().join(','), towns = {}, o = '<option value="">No map area (uses its point only)</option>';
    (ZAREAS || []).forEach(function (a) { (towns[a.town] = towns[a.town] || []).push(a); });
    Object.keys(towns).forEach(function (t) {
      var all = towns[t].map(function (a) { return a.psgc; }).sort().join(',');
      o += '<optgroup label="' + esc(t) + '"><option value="' + esc(all) + '"' + (cur === all ? ' selected' : '') + '>Whole town of ' + esc(t) + '</option>';
      towns[t].forEach(function (a) { o += '<option value="' + esc(a.psgc) + '"' + (cur === a.psgc ? ' selected' : '') + '>' + esc(a.name) + '</option>'; });
      o += '</optgroup>';
    });
    if (cur && o.indexOf('value="' + cur + '" selected') < 0) o += '<option value="' + esc(cur) + '" selected>Custom (' + (z.areas || []).length + ' barangays)</option>';
    return o;
  }
  function zoneRow(z) {
    var d = document.createElement('div'); d.className = 'zrow' + (z.active ? '' : ' off');
    d.innerHTML = '<input type="text" maxlength="40" aria-label="Place name" value="' + esc(z.name) + '">' +
      '<input type="number" min="0" max="5000" step="1" inputmode="numeric" aria-label="Fee in pesos" value="' + z.fee + '">' +
      '<label style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;cursor:pointer"><input type="checkbox" ' + (z.active ? 'checked' : '') + ' style="width:20px;height:20px;accent-color:#182D09">On</label>' +
      '<button type="button" class="zdel" aria-label="Delete ' + esc(z.name) + '">🗑</button>' +
      '<label class="zmeta" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">🗺 Map area <select aria-label="Map area for ' + esc(z.name) + '" style="min-height:36px;border:1px solid #CDBF9F;border-radius:10px;padding:0 8px;font:inherit;max-width:100%">' + areaOpts(z) + '</select></label>' +
      '<div class="zmeta">' + (z.lat != null && z.samples > 0 ? '📍 Standard point learned from ' + z.samples + ' deliver' + (z.samples === 1 ? 'y' : 'ies') + ' · <a href="https://www.google.com/maps?q=' + z.lat.toFixed(6) + ',' + z.lng.toFixed(6) + '" target="_blank" rel="noopener">view</a>' : z.lat != null ? '📍 Starting point set · learns from deliveries' : '📍 Point not learned yet — it sets itself after the first completed delivery with a pin') + '</div>';
    var ins = d.querySelectorAll('input');
    function save(patch, okMsg) {
      sb.from('delivery_zones').update(Object.assign({ updated_at: new Date().toISOString() }, patch)).eq('id', z.id).select().single().then(function (r) {
        if (r.error) { toast(/duplicate|unique/i.test(r.error.message) ? 'That place name already exists.' : 'Could not save: ' + r.error.message, true); return loadZones(); }
        Object.assign(z, r.data); d.className = 'zrow' + (z.active ? '' : ' off'); toast(okMsg);
      });
    }
    ins[0].addEventListener('change', function () { var v = ins[0].value.trim(); if (v.length < 2) { ins[0].value = z.name; return toast('Name needs at least 2 letters.', true); } save({ name: v }, 'Saved: ' + v); });
    ins[1].addEventListener('change', function () { var v = Math.round(Number(ins[1].value)); if (!(v >= 0 && v <= 5000)) { ins[1].value = z.fee; return toast('Fee must be ₱0–₱5,000.', true); } save({ fee: v }, z.name + ' fee is now ₱' + v); });
    ins[2].addEventListener('change', function () { save({ active: ins[2].checked }, z.name + (ins[2].checked ? ' is on' : ' is hidden from customers')); });
    var sel = d.querySelector('select');
    sel.addEventListener('change', function () {
      var v = sel.value ? sel.value.split(',') : [];
      var clash = ZALL.filter(function (o) { return o.id !== z.id && o.active && (o.areas || []).some(function (p) { return v.indexOf(p) >= 0; }); })[0];
      if (clash) { sel.innerHTML = areaOpts(z); return toast('That barangay is already covered by ' + clash.name + '. Change ' + clash.name + ' first.', true); }
      var nm = sel.options[sel.selectedIndex].text;
      save({ areas: v }, v.length ? z.name + ' now covers ' + nm : z.name + ' has no map area now');
    });
    d.querySelector('.zdel').addEventListener('click', function () {
      if (!confirm('Delete ' + z.name + '? Past orders keep their fee. (To hide it for now, untick “On” instead.)')) return;
      sb.from('delivery_zones').delete().eq('id', z.id).then(function (r) { if (r.error) return toast('Could not delete: ' + r.error.message, true); toast(z.name + ' deleted'); loadZones(); });
    });
    return d;
  }
  function loadZones() {
    var el = $('z-list'); if (!el) return;
    if (!ZAREAS) { ZAREAS = []; sb.from('barangay_areas').select('psgc,name,town').order('town').order('name').then(function (r) { if (!r.error) { ZAREAS = r.data; loadZones(); } }); }
    sb.from('delivery_zones').select('*').order('sort').order('fee').then(function (r) {
      if (r.error) { el.innerHTML = '<small style="color:#A12B1F">Could not load delivery rates: ' + esc(r.error.message) + '</small>'; return; }
      el.innerHTML = ''; if (!r.data.length) el.innerHTML = '<small style="color:#6B5A45">No places yet — customers are charged the distance fare. Tap “+ ADD LOCATION”.</small>';
      ZALL = r.data; r.data.forEach(function (z) { el.appendChild(zoneRow(z)); });
    });
  }
  if ($('z-add')) $('z-add').addEventListener('click', function () {
    var n = (prompt('Place name (barangay, sitio or town):') || '').trim(); if (!n) return;
    if (n.length < 2 || n.length > 40) return toast('Name must be 2–40 letters.', true);
    var f = Math.round(Number(prompt('Delivery fee for ' + n + ' (₱):', '50'))); if (!(f >= 0 && f <= 5000)) return toast('Fee must be ₱0–₱5,000.', true);
    sb.from('delivery_zones').insert({ name: n, fee: f, sort: 500 }).then(function (r) { if (r.error) return toast(/duplicate|unique/i.test(r.error.message) ? n + ' already exists.' : 'Could not add: ' + r.error.message, true); toast(n + ' added at ₱' + f); loadZones(); });
  });
})();
