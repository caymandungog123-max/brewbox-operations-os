/* The Brew Box kitchen display.
   KDS1 (bar): every open order with every item, START → READY.
   KDS2 (kitchen): only the food items; FOOD DONE marks the food finished (KDS1 then shows "Food ready").
   One back-office login with "Live orders" access can open either station; the choice is kept on this device. */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var sb = window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var acct = null, station = localStorage.getItem('tbb_kds_station') === '2' ? 2 : 1;
  var q = new URLSearchParams(location.search).get('s'); if (q === '1' || q === '2') station = +q;
  var CAT = {}, FOOD = ['Food', 'Pasta', 'Pastries'], ALLCATS = [], orders = [], today = [], seen = {}, firstLoad = true, undo = null, sound = false, actx = null;
  var OPEN = ['new', 'preparing'], PAYOK = ['paid', 'pay_at_counter'];

  function toast(t) { var e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { e.hidden = true; }, 2600); }
  function can() { return acct && (acct.role === 'owner' || (acct.perms || []).indexOf('orders') > -1); }
  function canSet() { return acct && (acct.role === 'owner' || (acct.perms || []).indexOf('store') > -1); }

  /* ---------- sign in ---------- */
  function boot() {
    sb.auth.getSession().then(function (r) {
      var s = r.data.session; if (!s) return show('v-login');
      sb.from('admins').select('*').eq('user_id', s.user.id).maybeSingle().then(function (a) {
        acct = a.data;
        if (!acct || acct.active === false || !can()) { show('v-login'); err('This login has no access to live orders. Ask the owner to tick “Live orders” for it in Team.'); sb.auth.signOut({ scope: 'local' }); return; }
        show('v-kds'); start();
      });
    });
  }
  function show(id) { $('v-login').hidden = id !== 'v-login'; $('v-kds').hidden = id !== 'v-kds'; }
  function err(t) { $('l-err').textContent = t; $('l-err').hidden = !t; }
  $('l-go').onclick = function () {
    var b = this; b.disabled = true; err('');
    sb.auth.signInWithPassword({ email: $('l-email').value.trim(), password: $('l-pass').value }).then(function (r) {
      b.disabled = false; if (r.error) return err('Email or password is wrong.'); boot();
    });
  };
  $('l-pass').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('l-go').click(); });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || !acct) return;
    try { sb.auth.startAutoRefresh(); } catch (e) {}
    try { load(); } catch (e) {}
  });
  /* ---------- data ---------- */
  function start() {
    Promise.all([sb.from('products').select('id, category'), sb.from('store_settings').select('kds_food_categories').limit(1).maybeSingle()]).then(function (r) {
      (r[0].data || []).forEach(function (p) { CAT[p.id] = p.category; if (ALLCATS.indexOf(p.category) < 0 && p.category) ALLCATS.push(p.category); });
      if (r[1].data && r[1].data.kds_food_categories) FOOD = r[1].data.kds_food_categories;
      $('b-set').hidden = !canSet(); drawStation(); load();
      setInterval(load, 7000); setInterval(drawTimes, 1000);
      try { sb.channel('kds-orders').on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, function () { clearTimeout(load.t); load.t = setTimeout(load, 400); }).subscribe(); } catch (e) {}
    });
  }
  function isFood(l) { return l.kind !== 'container' && FOOD.indexOf(CAT[l.id]) > -1; }
  function hasFood(o) { return (o.items || []).some(isFood); }
  function since() { var d = new Date(); d.setHours(0, 0, 0, 0); return new Date(Math.min(d.getTime(), Date.now() - 6 * 3600e3)).toISOString(); }
  function load() {
    sb.from('orders').select('id, ref, created_at, customer_name, order_type, table_no, notes, items, status, payment_status, is_test, archived_at, voided_at, parent_ref, batch_no, preparing_at, ready_at, kitchen_done_at')
      .gte('created_at', since()).order('created_at', { ascending: true }).limit(300).then(function (r) {
        if (r.error) {
          if (/permission denied|jwt|token|not authenticated|PGRST30/i.test(r.error.message + ' ' + (r.error.code || ''))) {
            // the tablet slept and its sign-in ran out: renew it quietly, or ask to sign in again
            return sb.auth.refreshSession().then(function (x) { if (x.data && x.data.session) load(); else { show('v-login'); err('You were signed out because the tablet was asleep for a long time. Sign in again.'); } });
          }
          return toast('Orders didn’t refresh. Trying again…');
        }
        today = (r.data || []).filter(function (o) { return !o.archived_at && !o.voided_at && o.status !== 'cancelled'; });
        orders = today.filter(function (o) {
          if (PAYOK.indexOf(o.payment_status) < 0) return false;
          if (station === 1) return OPEN.indexOf(o.status) > -1;
          return hasFood(o) && !o.kitchen_done_at && ['new', 'preparing', 'ready'].indexOf(o.status) > -1;
        });
        var fresh = orders.filter(function (o) { return !seen[o.id]; });
        orders.forEach(function (o) { seen[o.id] = 1; });
        if (fresh.length && !firstLoad) ring();
        firstLoad = false; draw();
      });
  }

  /* ---------- drawing ---------- */
  function mins(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function age(o) { return Date.now() - Date.parse(o.created_at); }
  function strikeKey(o, i) { return 'kds' + station + ':' + o.id + ':' + i; }
  function draw() {
    var g = $('grid');
    if (!orders.length) { g.innerHTML = '<div class="empty">' + (station === 1 ? 'No open orders. New orders appear here by themselves.' : 'No food to prepare. Food orders appear here by themselves.') + '</div>'; stats(); return; }
    g.innerHTML = orders.map(function (o) {
      var type = o.order_type === 'dine_in' ? '<span class="pill dine">🍽 DINE-IN' + (o.table_no ? ' · TABLE ' + esc(o.table_no) : '') + '</span>' : o.order_type === 'delivery' ? '<span class="pill deliv">🛵 DELIVERY</span>' : '<span class="pill take">🥡 TAKE-OUT</span>';
      var lines = (o.items || []).map(function (l, i) {
        var food = isFood(l);
        if (station === 2 && !food) return '';
        var cont = l.kind === 'container';
        var meta = cont ? 'pack with the order' : [l.size, l.bean, l.flavor, l.coffee_based ? 'Coffee-based' : null].concat(l.addons || []).filter(Boolean).join(' · ');
        var done = localStorage.getItem(strikeKey(o, i)) === '1';
        return '<button type="button" class="ln' + (done ? ' done' : '') + (cont ? ' dim' : '') + '" data-o="' + o.id + '" data-i="' + i + '"><span class="q">' + esc(l.qty || 1) + '×</span><span><span class="n">' + (cont ? '📦 ' : station === 1 && food ? '🍳 ' : '') + esc(l.name) + '</span>' + (meta ? '<span class="m">' + esc(meta) + '</span>' : '') + (l.note ? '<span class="m">“' + esc(l.note) + '”</span>' : '') + '</span></button>';
      }).join('');
      var foodTag = station === 1 && hasFood(o) ? (o.kitchen_done_at ? '<span class="pill ok">🍳 FOOD READY</span>' : '<span class="pill food">🍳 FOOD IN KITCHEN</span>') : '';
      var btns = station === 1
        ? (o.status === 'new' ? '<button class="go" data-act="start" data-o="' + o.id + '">START</button>' : '<button class="rd" data-act="ready" data-o="' + o.id + '">READY ✓</button>')
        : '<button class="fd" data-act="food" data-o="' + o.id + '">FOOD DONE ✓</button>';
      return '<div class="tk" data-age="' + o.id + '"><div class="hd"><span class="ref">' + esc(o.ref) + '</span><span class="tm" data-t="' + esc(o.created_at) + '">' + mins(age(o)) + '</span></div>' +
        '<div class="sub">' + type + (o.status === 'new' ? '<span class="pill new">NEW</span>' : '') + (o.is_test ? '<span class="pill">TEST</span>' : '') + (o.parent_ref ? '<span class="pill">➕ WITH ' + esc(o.parent_ref) + '</span>' : '') + foodTag + '<span class="pill">' + esc(String(o.customer_name || '').split(' ')[0]) + '</span></div>' +
        '<div class="lines">' + lines + '</div>' + (o.notes ? '<div class="note">📝 ' + esc(o.notes) + '</div>' : '') +
        '<div class="ft">' + btns + '</div></div>';
    }).join('');
    drawTimes(); stats();
  }
  function drawTimes() {
    Array.prototype.forEach.call(document.querySelectorAll('.tm[data-t]'), function (e) {
      var ms = Date.now() - Date.parse(e.dataset.t); e.textContent = mins(ms);
      var tk = e.closest('.tk'); tk.classList.toggle('warn', ms >= 8 * 60e3 && ms < 15 * 60e3); tk.classList.toggle('late', ms >= 15 * 60e3);
    });
    var old = orders.reduce(function (m, o) { return Math.max(m, age(o)); }, 0); $('s-old').textContent = orders.length ? mins(old) : '–';
  }
  function stats() {
    $('s-open').textContent = orders.length;
    var done = today.filter(function (o) { return station === 1 ? !!o.ready_at && PAYOK.concat(['refunded']).indexOf(o.payment_status) > -1 : !!o.kitchen_done_at; });
    var midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    done = done.filter(function (o) { return Date.parse(station === 1 ? o.ready_at : o.kitchen_done_at) >= midnight.getTime(); });
    $('s-done').textContent = done.length;
    var t = done.map(function (o) { return Date.parse(station === 1 ? o.ready_at : o.kitchen_done_at) - Date.parse(o.created_at); }).filter(function (x) { return x > 0 && x < 4 * 3600e3; });
    $('s-avg').textContent = t.length ? mins(t.reduce(function (a, b) { return a + b; }, 0) / t.length) : '–';
  }
  function drawStation() {
    Array.prototype.forEach.call(document.querySelectorAll('.st button'), function (b) { b.setAttribute('aria-pressed', String(+b.dataset.s === station)); });
    document.title = 'KDS' + station + ' — The Brew Box';
  }

  /* ---------- actions ---------- */
  document.querySelector('.st').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-s]'); if (!b) return;
    station = +b.dataset.s; localStorage.setItem('tbb_kds_station', String(station)); undo = null; $('b-undo').hidden = true; seen = {}; firstLoad = true; drawStation(); load();
  });
  $('grid').addEventListener('click', function (e) {
    var ln = e.target.closest('.ln');
    if (ln) { var o = orders.filter(function (x) { return x.id === ln.dataset.o; })[0]; if (!o) return; var k = strikeKey(o, ln.dataset.i); if (localStorage.getItem(k) === '1') localStorage.removeItem(k); else localStorage.setItem(k, '1'); ln.classList.toggle('done'); return; }
    var b = e.target.closest('button[data-act]'); if (!b) return;
    var od = orders.filter(function (x) { return x.id === b.dataset.o; })[0]; if (!od) return;
    var act = b.dataset.act, patch, prev;
    if (act === 'start') { patch = { status: 'preparing' }; prev = { status: od.status }; }
    if (act === 'ready') {
      if (hasFood(od) && !od.kitchen_done_at && !confirm(od.ref + ': the kitchen hasn’t marked the food done yet. Mark the whole order READY anyway?')) return;
      patch = { status: 'ready' }; prev = { status: od.status };
    }
    if (act === 'food') { patch = { kitchen_done_at: new Date().toISOString(), kitchen_done_by: acct.user_id }; prev = { kitchen_done_at: null, kitchen_done_by: null }; if (od.status === 'new') patch.status = 'preparing', prev.status = 'new'; }
    b.disabled = true;
    sb.from('orders').update(patch).eq('id', od.id).select('id').then(function (r) {
      b.disabled = false;
      if (r.error || !(r.data || []).length) return toast('Couldn’t save. ' + (r.error ? r.error.message : 'Check this login has Live orders access.'));
      undo = { id: od.id, ref: od.ref, prev: prev }; $('b-undo').hidden = false; $('b-undo').textContent = '↩ UNDO ' + od.ref;
      toast(act === 'start' ? od.ref + ' started' : act === 'ready' ? od.ref + ' is READY' : od.ref + ' food done');
      load();
    });
  });
  $('b-undo').onclick = function () {
    if (!undo) return; var u = undo;
    sb.from('orders').update(u.prev).eq('id', u.id).then(function (r) { if (r.error) return toast(r.error.message); toast(u.ref + ' put back'); undo = null; $('b-undo').hidden = true; load(); });
  };
  $('b-full').onclick = function () { if (document.fullscreenElement) document.exitFullscreen(); else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {}); };

  /* new-order chime (browsers need one tap before they allow sound) */
  function ring() {
    if (!sound || !actx) return;
    [0, 0.25, 0.5].forEach(function (t, i) {
      var o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = i === 2 ? 1175 : 880;
      g.gain.setValueAtTime(0.0001, actx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.6, actx.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + t + 0.22);
      o.connect(g).connect(actx.destination); o.start(actx.currentTime + t); o.stop(actx.currentTime + t + 0.25);
    });
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  }
  $('b-sound').onclick = function () {
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch (e) {}
    sound = !sound; this.textContent = sound ? '🔔 SOUND ON' : '🔕 SOUND OFF'; this.classList.toggle('on', sound); if (sound) ring();
  };
  // keep the screen awake where the browser allows it
  function wake() { try { if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(function () {}); } catch (e) {} }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { wake(); load(); } }); wake();

  /* food list settings (Owner or Store settings access) */
  $('b-set').onclick = function () {
    $('d-cats').innerHTML = ALLCATS.sort().map(function (c) { return '<label><input type="checkbox" value="' + esc(c) + '"' + (FOOD.indexOf(c) > -1 ? ' checked' : '') + '>' + esc(c) + '</label>'; }).join('');
    $('d-set').showModal();
  };
  $('d-no').onclick = function () { $('d-set').close(); };
  $('d-ok').onclick = function () {
    var pick = Array.prototype.filter.call($('d-cats').querySelectorAll('input'), function (i) { return i.checked; }).map(function (i) { return i.value; });
    sb.from('store_settings').update({ kds_food_categories: pick }).gte('id', 0).select('kds_food_categories').then(function (r) {
      if (r.error || !(r.data || []).length) return toast('Couldn’t save: ' + (r.error ? r.error.message : 'needs Store settings access'));
      FOOD = pick; $('d-set').close(); toast('Kitchen food list saved'); load();
    });
  };

  boot();
})();
