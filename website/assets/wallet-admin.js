/* The Brew Box back office — TBB Wallet.
   Owner and staff with "Customers & points" can look. Only the Owner turns top-ups on, changes limits, adjusts a balance,
   decides held top-ups, answers balance requests and resets a PIN. Every one of those goes into the Activity log.
   Nothing here ever sends money to a customer's GCash, bank or card: money out is always done by the Owner, outside the app. */
(function () {
  'use strict';
  var A = null, TZ = 'Asia/Manila', range = 1, data = null, owner = false, pick = null, busy = false;
  var KIND = { topup: 'Loaded', spend: 'Order', refund: 'Returned to wallet', adjust: 'Adjustment', expire: 'Expired' };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return A.esc(s == null ? '' : String(s)); }
  function peso(n) { var v = Number(n || 0); return (v < 0 ? '−' : '') + '₱' + Math.abs(v).toLocaleString('en-PH'); }
  function stamp(iso) { return iso ? new Date(iso).toLocaleString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; }
  function dayStart(offset) { var d = new Date(Date.now() - offset * 864e5).toLocaleDateString('en-CA', { timeZone: TZ }); return new Date(d + 'T00:00:00+08:00'); }
  function from() { return dayStart(range - 1); }
  function call(action, extra) {
    return A.api(action, extra || {}).then(function (r) { if (r && r.error) throw new Error(r.error); return r; });
  }
  function fail(e) { A.toast(String(e && e.message || e), true); }

  function shell() {
    var box = $('wl-box'); if (box.dataset.ready) return; box.dataset.ready = '1';
    box.innerHTML =
      '<h2 style="font-size:28px">TBB Wallet</h2>' +
      '<p style="color:#4A3B2C">Store credit customers load through PayMongo or Maya (GCash, Maya, any bank app or a card) and spend only at The Brew Box. ₱1 loaded is ₱1 to spend. Loaded pesos never expire, and the app never sends money back to GCash, a bank or a card: any money out is yours to send yourself.</p>' +
      '<div id="wl-switch"></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="abtn ghost" type="button" data-wl-range="1">TODAY</button><button class="abtn ghost" type="button" data-wl-range="7">7 DAYS</button><button class="abtn ghost" type="button" data-wl-range="30">30 DAYS</button><span id="wl-rlabel" style="font-size:14px;color:#6B5A45"></span><button class="abtn" type="button" id="wl-refresh" style="margin-left:auto">REFRESH</button></div>' +
      '<div id="wl-sum" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px"></div>' +
      '<div id="wl-needs"></div>' +
      '<div class="card" style="background:#FBF7EE;display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Check top-ups with PayMongo / Maya</h3>' +
      '<p style="font-size:14px;color:#4A3B2C">Compares every top-up in the dates above with PayMongo’s or Maya’s own record (older ones with HitPay’s). It only reads; it moves no money.</p>' +
      '<div><button class="abtn primary" type="button" id="wl-check">CHECK WITH MAYA</button></div><div id="wl-checkout"></div></div>' +
      '<div class="card" style="background:#FBF7EE;display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Find a customer</h3>' +
      '<div class="field"><label for="wl-q">Name or mobile</label><input id="wl-q" type="search" autocomplete="off" placeholder="e.g. Ana or 0917…"></div><div id="wl-found"></div><div id="wl-cust"></div></div>' +
      '<div class="card" style="background:#FBF7EE;display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Latest wallet lines</h3><p style="font-size:13.5px;color:#6B5A45">Every peso in and out. Lines can never be edited or deleted.</p><div id="wl-lines"><p style="color:#6B5A45">Loading…</p></div></div>' +
      '<div id="wl-settings"></div>';
    Array.prototype.forEach.call(box.querySelectorAll('[data-wl-range]'), function (b) { b.addEventListener('click', function () { range = Number(b.dataset.wlRange); load(); }); });
    $('wl-refresh').addEventListener('click', load);
    $('wl-check').addEventListener('click', check);
    var t = null; $('wl-q').addEventListener('input', function () { clearTimeout(t); t = setTimeout(find, 350); });
    box.addEventListener('click', onClick);
  }

  function load() {
    $('wl-rlabel').textContent = range === 1 ? 'Today (Manila time)' : 'Last ' + range + ' days';
    call('wallet_overview', { from: from().toISOString() }).then(function (r) { data = r; owner = !!r.owner; draw(); }).catch(fail);
    call('wallet_ledger', { limit: 100 }).then(function (r) { $('wl-lines').innerHTML = lines(r.lines || [], true); }).catch(fail);
  }

  function tile(label, value, note) {
    return '<div style="background:#FBF7EE;border-radius:16px;padding:14px"><div style="font-size:12px;font-weight:700;letter-spacing:.06em;color:#6B5A45;text-transform:uppercase">' + esc(label) + '</div><div style="font:600 26px Fraunces,Georgia,serif;color:#182D09">' + esc(value) + '</div>' + (note ? '<div style="font-size:12.5px;color:#6B5A45">' + esc(note) + '</div>' : '') + '</div>';
  }

  function draw() {
    var s = data.settings || {};
    $('wl-switch').innerHTML = '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;background:' + (s.enabled ? '#E4ECD5' : '#F4E2C4') + ';border-radius:16px;padding:12px 14px">' +
      '<strong>Top-ups are ' + (s.enabled ? 'ON' : 'OFF') + '</strong><span style="font-size:14px;color:#4A3B2C">' + (s.enabled ? 'Customers can load real pesos into your PayMongo or Maya balance.' : 'Customers can’t load. Anyone with a balance can still spend it.') + '</span>' +
      (owner ? '<button class="abtn ' + (s.enabled ? 'ghost' : 'primary') + '" type="button" data-wl-switch="' + (s.enabled ? 'off' : 'on') + '" style="margin-left:auto">' + (s.enabled ? 'TURN TOP-UPS OFF' : 'TURN TOP-UPS ON') + '</button>' : '') + '</div>';
    $('wl-sum').innerHTML =
      tile('Owed to customers', peso(data.owed), (data.holders || 0) + ' customers have a balance') +
      tile('Loaded', peso(data.topups.sum), data.topups.count + ' top-ups') +
      tile('Spent on orders', peso(data.spends.sum), data.spends.count + ' orders') +
      tile('Returned to wallets', peso(data.returns.sum), data.returns.count + ' cancelled orders') +
      tile('Adjustments', peso(data.adjusts.sum), data.adjusts.count + ' by the owner');
    var held = data.held || [], reqs = data.requests || [], flags = data.flags || [], h = '';
    if (held.length) h += '<div class="card" style="background:#FFF4E0;display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Top-ups held for you (' + held.length + ')</h3>' +
      '<p style="font-size:14px;color:#4A3B2C">The payment provider received a different amount from what the customer chose, so nothing was added. Add what it received, or reject it and sort out the money with the customer yourself in Maya (or HitPay for older ones).</p>' +
      held.map(function (x) {
        return '<div style="border-top:1px solid #EFE6D3;padding-top:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center"><div style="flex:1;min-width:220px"><strong>' + esc(x.customer) + '</strong> · ' + esc(x.phone) + (x.is_test ? ' <span class="pill wait">TEST</span>' : '') +
          '<div style="font-size:13.5px;color:#4A3B2C">' + esc(x.ref) + ' · asked ' + peso(x.amount) + ' · ' + (x.gateway === 'maya' ? 'Maya' : x.gateway === 'paymongo' ? 'PayMongo' : 'HitPay') + ' received <strong>' + peso(x.paid_amount) + '</strong> · ' + esc(stamp(x.paid_at)) + '</div></div>' +
          (owner ? '<button class="abtn primary" type="button" data-wl-held="credit" data-id="' + esc(x.id) + '" data-amt="' + Number(x.paid_amount) + '" data-who="' + esc(x.customer) + '">ADD ' + esc(peso(x.paid_amount)) + '</button><button class="abtn ghost" type="button" data-wl-held="reject" data-id="' + esc(x.id) + '" data-who="' + esc(x.customer) + '">REJECT</button>' : '') + '</div>';
      }).join('') + '</div>';
    if (reqs.length) h += '<div class="card" style="background:#FFF4E0;display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Customers asking about their balance (' + reqs.length + ')</h3>' +
      '<p style="font-size:14px;color:#4A3B2C">The app never sends money out. If you decide to give a customer money back, you send it yourself, then add a minus adjustment with the reason so their balance matches.</p>' +
      reqs.map(function (x) {
        return '<div style="border-top:1px solid #EFE6D3;padding-top:10px;display:flex;flex-wrap:wrap;gap:8px;align-items:center"><div style="flex:1;min-width:220px"><strong>' + esc(x.customer) + '</strong> · ' + esc(x.phone) + ' · balance ' + peso(x.balance_now) +
          '<div style="font-size:13.5px;color:#4A3B2C">“' + esc(x.note || '(no message)') + '” · ' + esc(stamp(x.created_at)) + '</div></div>' +
          (owner ? '<button class="abtn" type="button" data-wl-answer="' + esc(x.id) + '">MARK ANSWERED</button>' : '') + '</div>';
      }).join('') + '</div>';
    if (flags.length) h += '<div class="card" style="background:#F3D9D2;display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Worth a look (' + flags.length + ')</h3>' +
      '<p style="font-size:14px;color:#4A3B2C">' + esc(s.alert_topups) + ' or more top-ups within ' + esc(s.alert_minutes) + ' minutes, or more than ' + peso(s.alert_spend_day) + ' spent in a day.</p>' +
      flags.map(function (x) { return '<div style="font-size:14px;border-top:1px solid #E8C6BD;padding-top:6px"><strong>' + esc(x.kind) + '</strong> · ' + esc(x.customer) + ' · ' + esc(x.phone) + ' · ' + esc(stamp(x.at)) + (x.amount ? ' · ' + peso(x.amount) + ' in ' + x.n + ' orders' : ' · ' + x.n + ' top-ups') + '</div>'; }).join('') + '</div>';
    $('wl-needs').innerHTML = h;
    $('wl-check').hidden = !owner;
    $('wl-settings').innerHTML = owner ? settingsForm(s) : '';
  }

  function settingsForm(s) {
    function num(id, label, v, note) { return '<div class="field"><label for="' + id + '">' + esc(label) + '</label><input id="' + id + '" type="number" inputmode="numeric" value="' + esc(v) + '">' + (note ? '<small style="color:#6B5A45">' + esc(note) + '</small>' : '') + '</div>'; }
    return '<div class="card" style="background:#FBF7EE;display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Wallet settings (owner only)</h3>' +
      '<div class="field"><label for="wl-s-amounts">Top-up amounts (₱, comma between)</label><input id="wl-s-amounts" value="' + esc((s.amounts || []).join(', ')) + '"><small style="color:#6B5A45">Maya charges you a fee on each top-up (about 1.54% for QR Ph), which you pay, not the customer.</small></div>' +
      '<div class="grid2">' + num('wl-s-max', 'Most a wallet can hold (₱)', s.max_balance) + num('wl-s-day', 'Most loaded a day (₱)', s.daily_load) +
      num('wl-s-first', 'Most loaded in an account’s first 24 hours (₱)', s.first_day_load) + num('wl-s-pin', 'PIN needed for orders over (₱)', s.pin_over) +
      num('wl-s-at', 'Flag this many top-ups…', s.alert_topups) + num('wl-s-am', '…within this many minutes', s.alert_minutes) + num('wl-s-asd', 'Flag spending over this in a day (₱)', s.alert_spend_day) + '</div>' +
      '<div><button class="abtn primary" type="button" id="wl-s-save">SAVE SETTINGS</button></div></div>';
  }

  function lines(list, withName) {
    if (!list.length) return '<p style="color:#6B5A45">No wallet lines yet.</p>';
    return '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr style="text-align:left;color:#6B5A45"><th style="padding:6px 8px 6px 0">When</th>' + (withName ? '<th style="padding:6px 8px">Customer</th>' : '') + '<th style="padding:6px 8px">What</th><th style="padding:6px 8px;text-align:right">Amount</th><th style="padding:6px 8px;text-align:right">Balance after</th></tr></thead><tbody>' +
      list.map(function (l) {
        return '<tr style="border-top:1px solid #EFE6D3;vertical-align:top"><td style="padding:6px 8px 6px 0;white-space:nowrap">' + esc(stamp(l.created_at)) + '</td>' + (withName ? '<td style="padding:6px 8px">' + esc(l.customer) + '</td>' : '') +
          '<td style="padding:6px 8px">' + esc(KIND[l.kind] || l.kind) + (l.note ? '<div style="font-size:12.5px;color:#6B5A45">' + esc(l.note) + (l.by_name ? ' · by ' + esc(l.by_name) : '') + '</div>' : '') + '</td>' +
          '<td style="padding:6px 8px;text-align:right;font-weight:700;color:' + (l.amount >= 0 ? '#2F4D18' : '#8A2A14') + '">' + (l.amount >= 0 ? '+' : '') + esc(peso(l.amount)) + '</td><td style="padding:6px 8px;text-align:right">' + esc(peso(l.balance_after)) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function find() {
    var q = $('wl-q').value.trim().replace(/[%_*,()\\]/g, ' ').trim();
    if (q.length < 2) { $('wl-found').innerHTML = ''; return; }
    A.sb.from('customers').select('id, name, phone, wallet_balance').or('name.ilike.%' + q + '%,phone.ilike.%' + q + '%').order('name').limit(12).then(function (r) {
      if (r.error) { fail(r.error); return; }
      $('wl-found').innerHTML = (r.data || []).length ? (r.data || []).map(function (c) {
        return '<button class="abtn ghost" type="button" data-wl-cust="' + esc(c.id) + '" data-name="' + esc(c.name) + '" data-bal="' + Number(c.wallet_balance || 0) + '" style="margin:0 6px 6px 0">' + esc(c.name) + ' · ' + esc(c.phone) + ' · ' + esc(peso(c.wallet_balance)) + '</button>';
      }).join('') : '<p style="color:#6B5A45">No customer found.</p>';
    });
  }
  function openCust(id, name) {
    pick = { id: id, name: name };
    $('wl-cust').innerHTML = '<p style="color:#6B5A45">Loading…</p>';
    Promise.all([call('wallet_ledger', { customer_id: id, limit: 500 }), A.sb.from('customers').select('wallet_balance').eq('id', id).single()]).then(function (res) {
      var bal = res[1].data ? res[1].data.wallet_balance : 0;
      $('wl-cust').innerHTML = '<div style="border-top:1px solid #EFE6D3;padding-top:10px;display:flex;flex-direction:column;gap:10px"><h4 style="font-size:18px">' + esc(name) + ' · balance ' + esc(peso(bal)) + '</h4>' +
        (owner ? '<div class="grid2"><div class="field"><label for="wl-adj-amt">Adjust by (₱, use − to take off)</label><input id="wl-adj-amt" type="number" inputmode="numeric" placeholder="e.g. 50 or -50"></div>' +
          '<div class="field"><label for="wl-adj-why">Reason (the customer sees it)</label><input id="wl-adj-why" maxlength="200" placeholder="e.g. Sorry for the late order"></div></div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn primary" type="button" id="wl-adj-go">SAVE ADJUSTMENT</button><button class="abtn ghost" type="button" id="wl-pin-reset">RESET WALLET PIN</button></div>' : '') +
        lines(res[0].lines || [], false) + '</div>';
    }).catch(fail);
  }

  function onClick(e) {
    var b = e.target.closest('button'); if (!b || busy) return;
    if (b.dataset.wlCust) { openCust(b.dataset.wlCust, b.dataset.name); return; }
    if (b.dataset.wlSwitch) {
      var on = b.dataset.wlSwitch === 'on';
      if (on && !confirm('Turn wallet top-ups ON?\n\nCustomers will be able to load real pesos through PayMongo (when it is on) or Maya. The money goes into that balance and becomes store credit you owe them.')) return;
      if (!on && !confirm('Turn wallet top-ups OFF?\n\nCustomers can’t load any more. Balances stay and can still be spent.')) return;
      run(call('wallet_settings', { set: { enabled: on } }), on ? 'Top-ups are ON.' : 'Top-ups are OFF.');
      return;
    }
    if (b.dataset.wlHeld) {
      var credit = b.dataset.wlHeld === 'credit';
      if (credit && !confirm('Add ' + peso(b.dataset.amt) + ' to ' + b.dataset.who + '’s wallet?\n\nThis is the amount the payment provider received. No money moves in Maya or HitPay.')) return;
      if (!credit && !confirm('Reject this top-up for ' + b.dataset.who + '?\n\nNothing is added to their wallet. The money stays in your Maya (or HitPay) balance, and sorting it out with the customer is yours to do there.')) return;
      run(call('wallet_review', { id: b.dataset.id, decision: b.dataset.wlHeld }), credit ? 'Added to the wallet.' : 'Rejected. Nothing was added.');
      return;
    }
    if (b.dataset.wlAnswer) {
      var note = prompt('A short note on what you did (only the team sees it):', '');
      if (note === null) return;
      run(call('wallet_answer', { id: b.dataset.wlAnswer, note: note }), 'Marked as answered.');
      return;
    }
    if (b.dataset.wlSettle) {
      if (!confirm('Ask the payment provider again and add this top-up if it’s paid for the exact amount?\n\nA different amount is held for you instead.')) return;
      run(call('wallet_settle', { ref: b.dataset.wlSettle }), 'Done.').then(check);
      return;
    }
    if (b.id === 'wl-adj-go' && pick) {
      var amt = Math.round(Number($('wl-adj-amt').value)), why = $('wl-adj-why').value.trim();
      if (!amt) { A.toast('Enter an amount, like 50 or -50.', true); return; }
      if (why.length < 5) { A.toast('Write the reason (at least 5 letters).', true); return; }
      if (!confirm((amt > 0 ? 'Add ' + peso(amt) + ' to ' : 'Take ' + peso(-amt) + ' off ') + pick.name + '’s wallet?\n\nReason: ' + why + '\n\nThis changes store credit only. No money moves in Maya, HitPay, GCash or the bank.')) return;
      var who = pick;
      run(call('wallet_adjust', { customer_id: who.id, amount: amt, reason: why }), 'Adjustment saved.').then(function () { openCust(who.id, who.name); });
      return;
    }
    if (b.id === 'wl-pin-reset' && pick) {
      if (!confirm('Reset ' + pick.name + '’s wallet PIN?\n\nCheck it’s really them first. They set a new PIN in Rewards.')) return;
      run(call('wallet_pin_reset', { customer_id: pick.id }), 'PIN reset. They can set a new one in Rewards.');
      return;
    }
    if (b.id === 'wl-s-save') {
      var set = { amounts: $('wl-s-amounts').value.split(/[,\s]+/).filter(Boolean).map(Number), max_balance: $('wl-s-max').value, daily_load: $('wl-s-day').value,
        first_day_load: $('wl-s-first').value, pin_over: $('wl-s-pin').value, alert_topups: $('wl-s-at').value, alert_minutes: $('wl-s-am').value, alert_spend_day: $('wl-s-asd').value };
      run(call('wallet_settings', { set: set }), 'Settings saved.');
    }
  }
  function run(p, ok) {
    busy = true;
    return p.then(function () { busy = false; A.toast(ok); load(); }, function (e) { busy = false; fail(e); });
  }

  function check() {
    var out = $('wl-checkout'); out.innerHTML = '<p style="color:#6B5A45">Asking PayMongo / Maya…</p>';
    call('wallet_check_gateway', { from: from().toISOString(), to: new Date(Date.now() + 6e4).toISOString() }).then(function (r) {
      var bad = (r.rows || []).filter(function (x) { return x.problem; });
      out.innerHTML = '<p style="font-weight:700;color:' + (bad.length ? '#8A2A14' : '#2F4D18') + '">' + (r.checked ? (bad.length ? bad.length + ' of ' + r.checked + ' top-ups need a look.' : 'All ' + r.checked + ' top-ups match the payment provider.') : 'No top-ups in these dates.') + (r.more ? ' Only the first 300 were checked; pick fewer days.' : '') + '</p>' +
        bad.map(function (x) {
          return '<div style="font-size:14px;border-top:1px solid #EFE6D3;padding-top:6px;display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span style="flex:1;min-width:220px"><strong>' + esc(x.problem) + '</strong> · ' + esc(x.ref) + ' · ' + esc(x.customer) + ' · ' + esc(peso(x.amount)) +
            (x.hitpay ? ' · ' + esc(x.hitpay.name || x.gateway || 'HitPay') + ': ' + esc(x.hitpay.status) + (x.hitpay.amount != null ? ' ' + esc(peso(x.hitpay.amount)) : '') : ' · ' + esc(x.gateway || 'Maya') + ': no record') + (x.is_test ? ' <span class="pill wait">TEST</span>' : '') + '</span>' +
            (x.status === 'pending' && x.hitpay && x.hitpay.status === 'paid' ? '<button class="abtn primary" type="button" data-wl-settle="' + esc(x.ref) + '">ADD IT NOW</button>' : '') + '</div>';
        }).join('');
    }).catch(function (e) { out.innerHTML = ''; fail(e); });
  }

  window.TBBWallet = { open: function () { A = window.TBBAdmin; if (!A) return; shell(); load(); } };
})();
