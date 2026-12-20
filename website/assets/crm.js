/* The Brew Box back office — CRM tab.
   Overview: the customer brain (sales, basket, repeat rate, favourites, busy hours, pipeline, retention, 7-day forecast,
   and plain-language notes on what moved). Customers: every member with habits and stage. Texts: automatic SMS with
   on/off switches. Campaigns: seasonal texts tied to menu items. Costs: every peso and centavo by day, month and year.
   Data emails: scheduled files for other AI tools. Each part follows the team member's areas (Team tab).
   Also: rings this page when a customer calls the store from the app (Help page). */
(function () {
  'use strict';
  var A = null, sb = null, part = null, days = 30, brain = null, settings = null, products = [], stageFilter = '', search = '';
  var INK = '#182D09', MUTED = '#6B5A45', GRID = '#EFE6D3', BAR = '#3F6421', SOFT = '#C9D9A8';
  var STAGES = [['new', 'New', 'Joined, 1 order so far'], ['regular', 'Regular', '2 to 4 orders'], ['loyal', 'Loyal', '5+ orders, or Gold/Platinum'],
    ['at_risk', 'At risk', 'No order in 30 to 60 days'], ['lost', 'Lost', 'No order in 60+ days'], ['never', 'Not yet ordered', 'Joined, no order yet']];
  var KIND = { welcome: 'Welcome', tier_silver: 'Silver', tier_gold: 'Gold', tier_platinum: 'Platinum', points_milestone: 'Points', new_promo: 'New promo', season: 'Campaign', reply: 'Help reply', test: 'Test' };
  var PH = '{name} first name · {card} card no. · {points} points · {value} points in pesos · {tier} level · {link} app link';
  function $(id) { return document.getElementById(id); }
  function esc(s) { return A.esc(s); }
  function php(n) { return '₱' + Math.round(Number(n) || 0).toLocaleString('en-PH'); }
  function cents(c) { return '₱' + ((Number(c) || 0) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function day(d) { return new Date(d + (String(d).length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }); }
  function when(iso) { return iso ? new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'; }
  function parts(t) { return /^[\x20-\x7E\n]*$/.test(t) ? (t.length <= 160 ? 1 : Math.ceil(t.length / 153)) : (t.length <= 70 ? 1 : Math.ceil(t.length / 67)); }
  function fn(action, extra) {
    return sb.auth.getSession().then(function (s) {
      return fetch(window.TBB.fn('crm'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: window.TBB.SUPABASE_KEY, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) })
        .then(function (r) { return r.json(); });
    });
  }
  function can(p) { return A.can(p); }
  function parts_list() {
    return [['overview', 'Overview', can('insights')], ['people', 'Customers', can('insights')], ['texts', 'Texts', can('sms')],
      ['campaigns', 'Campaigns', can('sms')], ['costs', 'Text costs', can('sms') || can('data_feeds')], ['data', 'Data emails', can('data_feeds')]].filter(function (x) { return x[2]; });
  }

  /* ---------- small SVG charts (single series, one hue; hover shows the value) ---------- */
  function bars(list, opt) { // list: [{label, value, title, ghost}]
    var w = 640, h = opt.h || 180, pad = 28, n = list.length || 1, max = Math.max.apply(null, list.map(function (x) { return x.value; }).concat([1]));
    var bw = Math.max(2, (w - pad) / n - 2), out = '<svg viewBox="0 0 ' + w + ' ' + (h + 22) + '" role="img" aria-label="' + esc(opt.label) + '" style="width:100%;height:auto;display:block">';
    [0.5, 1].forEach(function (f) { var y = h - (h - 10) * f; out += '<line x1="' + pad + '" x2="' + w + '" y1="' + y + '" y2="' + y + '" stroke="' + GRID + '"/><text x="' + (pad - 4) + '" y="' + (y + 4) + '" font-size="10" text-anchor="end" fill="' + MUTED + '">' + esc(opt.fmt(max * f)) + '</text>'; });
    list.forEach(function (x, i) {
      var bh = x.value > 0 ? Math.max(3, (h - 10) * x.value / max) : 0, bx = pad + i * (w - pad) / n + 1;
      out += '<g><title>' + esc(x.title || (x.label + ': ' + opt.fmt(x.value))) + '</title><rect x="' + bx + '" y="0" width="' + bw + '" height="' + h + '" fill="transparent"/>' +
        (bh ? '<rect x="' + bx + '" y="' + (h - bh) + '" width="' + bw + '" height="' + bh + '" rx="' + Math.min(4, bw / 2) + '" fill="' + (x.ghost ? 'none' : BAR) + '"' + (x.ghost ? ' stroke="' + BAR + '" stroke-dasharray="4 3" stroke-width="1.5"' : '') + '/>' : '') + '</g>';
      if (opt.every && i % opt.every === 0 || i === n - 1 && opt.lastLabel) out += '<text x="' + (bx + bw / 2) + '" y="' + (h + 15) + '" font-size="10" text-anchor="middle" fill="' + MUTED + '">' + esc(x.label) + '</text>';
    });
    return out + '</svg>';
  }
  function hbars(list, fmt) { // horizontal bars with names: [{label, value, note}]
    var max = Math.max.apply(null, list.map(function (x) { return x.value; }).concat([1]));
    return list.map(function (x) {
      return '<div style="display:grid;grid-template-columns:minmax(90px,150px) 1fr auto;gap:10px;align-items:center;font-size:14px" title="' + esc(x.label + ': ' + fmt(x.value)) + '"><span>' + esc(x.label) + '</span>' +
        '<span style="background:' + GRID + ';border-radius:6px;height:12px;overflow:hidden"><span style="display:block;height:12px;border-radius:6px;background:' + BAR + ';width:' + (x.value ? Math.max(3, 100 * x.value / max) : 0) + '%"></span></span>' +
        '<strong style="min-width:56px;text-align:right">' + esc(fmt(x.value)) + '</strong></div>';
    }).join('') || '<p style="color:' + MUTED + '">Nothing yet.</p>';
  }
  function tile(label, value, sub, tone) {
    return '<div class="kpi" style="box-shadow:0 1px 0 #E6D7BC"><span>' + esc(label) + '</span><b>' + esc(value) + '</b>' + (sub ? '<small style="color:' + (tone === 'up' ? '#2F4D18' : tone === 'down' ? '#8A2A14' : MUTED) + ';font-weight:600">' + esc(sub) + '</small>' : '') + '</div>';
  }
  function change(now, prev, money) {
    if (!prev) return now ? ['new this period', ''] : ['', ''];
    var p = Math.round(100 * (now - prev) / prev);
    return [(p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '% vs previous ' + days + ' days' + (money ? ' (' + php(prev) + ')' : ''), p >= 0 ? 'up' : 'down'];
  }

  /* ---------- layout ---------- */
  function shell() {
    var list = parts_list();
    if (!part || !list.some(function (x) { return x[0] === part; })) part = list.length ? list[0][0] : null;
    $('crm-nav').innerHTML = list.map(function (x) { return '<button class="fbtn" type="button" data-part="' + x[0] + '" aria-pressed="' + (x[0] === part) + '">' + esc(x[1]) + '</button>'; }).join('');
    Array.prototype.forEach.call($('crm-nav').querySelectorAll('[data-part]'), function (b) { b.onclick = function () { part = b.dataset.part; shell(); }; });
    var body = $('crm-body');
    if (!part) { body.innerHTML = '<div class="card">Ask the Owner for access to the CRM areas.</div>'; return; }
    body.innerHTML = '<div class="card">Loading…</div>';
    ({ overview: overview, people: people, texts: texts, campaigns: campaigns, costs: costs, data: dataEmails })[part]();
  }
  function loadBrain(force) {
    if (brain && !force) return Promise.resolve(brain);
    return sb.rpc('crm_brain', { p_days: days }).then(function (r) { if (r.error) throw new Error(r.error.message); brain = r.data; return brain; });
  }
  function fail(e) { $('crm-body').innerHTML = '<div class="card err">' + esc(e.message || e) + '</div>'; }
  function periodPicker() {
    return '<label style="font-size:14px;display:flex;gap:8px;align-items:center">Period <select id="crm-days" style="font:inherit;min-height:40px;border-radius:10px;border:1px solid #CDBF9F;padding:0 10px">' +
      [7, 30, 90, 365].map(function (d) { return '<option value="' + d + '"' + (d === days ? ' selected' : '') + '>Last ' + d + ' days</option>'; }).join('') + '</select></label>';
  }
  function wirePeriod() { var s = $('crm-days'); if (s) s.onchange = function () { days = Number(s.value); brain = null; shell(); }; }

  /* ---------- Overview ---------- */
  function overview() {
    loadBrain().then(function (b) {
      var k = b.kpis, s1 = change(k.sales, k.sales_prev, true), s2 = change(k.avg_basket, k.avg_basket_prev), s3 = change(k.orders, k.orders_prev), s4 = change(k.active_members, k.active_prev);
      var daily = b.daily.map(function (d) { return { label: day(d.d), value: Number(d.sales), title: day(d.d) + ': ' + php(d.sales) + ' · ' + d.orders + ' order' + (d.orders === 1 ? '' : 's') }; });
      var fc = b.forecast.map(function (d) { return { label: day(d.d), value: Number(d.sales), ghost: true, title: day(d.d) + ' (estimate): ' + php(d.sales) }; });
      var all = daily.concat(fc), every = Math.max(1, Math.round(all.length / 8));
      var stg = b.stages || {};
      $('crm-body').innerHTML =
        '<div class="card" style="display:flex;flex-direction:column;gap:14px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h2 style="font-size:24px">What moved</h2>' + periodPicker() + '</div>' +
          '<ul style="margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px">' + (b.notes.length ? b.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') : '<li>Not enough orders yet to see a pattern. Notes appear here as orders come in.</li>') + '</ul></div>' +
        '<div class="kpis">' + tile('SALES', php(k.sales), s1[0], s1[1]) + tile('ORDERS', String(k.orders), s3[0], s3[1]) + tile('AVERAGE ORDER', php(k.avg_basket), s2[0], s2[1]) +
          tile('MEMBERS WHO ORDERED', String(k.active_members), s4[0], s4[1]) + tile('CAME BACK 2+ TIMES', k.repeat_rate + '%', 'of members who ordered') +
          tile('NEW MEMBERS', String(k.new_members), k.members + ' members in all') + tile('SALES FROM MEMBERS', k.member_share + '%', 'the rest are walk-ins') + '</div>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Daily sales and the next 7 days</h3>' +
          '<p style="font-size:13px;color:' + MUTED + '">Solid bars: real sales (paid orders and counter visits, test orders left out). Dashed bars: estimate if the last 4 weeks repeat, about <strong>' + php(b.forecast_week) + '</strong> for the week.</p>' +
          bars(all, { label: 'Daily sales and 7-day estimate', fmt: php, every: every, lastLabel: true }) + '</div>' +
        '<div class="grid2" style="align-items:start"><div class="card" style="display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Favourite items</h3>' +
          hbars(b.items.map(function (x) { return { label: x.name, value: Number(x.qty) }; }), function (v) { return v + ' sold'; }) + '</div>' +
          '<div class="card" style="display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Customer pipeline</h3>' +
          hbars(STAGES.map(function (s) { return { label: s[1], value: Number(stg[s[0]] || 0) }; }), function (v) { return String(v); }) +
          '<p style="font-size:12px;color:' + MUTED + '">' + STAGES.map(function (s) { return '<strong>' + s[1] + '</strong>: ' + s[2]; }).join(' · ') + '</p></div></div>' +
        '<div class="grid2" style="align-items:start"><div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Busiest hours</h3>' +
          bars(b.hours.map(function (x) { var h = x.h % 12 || 12; return { label: h + (x.h < 12 ? 'a' : 'p'), value: x.orders, title: h + (x.h < 12 ? ' AM' : ' PM') + ': ' + x.orders + ' orders' }; }), { label: 'Orders by hour', fmt: function (v) { return String(Math.round(v)); }, every: 3, h: 140 }) + '</div>' +
          '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Do new members come back?</h3>' +
          '<table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr style="text-align:left;color:' + MUTED + ';font-size:12px"><th>JOINED</th><th>MEMBERS</th><th>ORDERED</th><th>CAME BACK</th></tr></thead><tbody>' +
          (b.cohorts.map(function (c) { return '<tr style="border-top:1px solid ' + GRID + '"><td style="padding:6px 0">' + esc(new Date(c.m + '-01T00:00:00').toLocaleDateString('en-PH', { month: 'short', year: 'numeric' })) + '</td><td>' + c.joined + '</td><td>' + c.bought + '</td><td><strong>' + c.pct + '%</strong></td></tr>'; }).join('') || '<tr><td colspan="4" style="color:' + MUTED + '">No members yet.</td></tr>') +
          '</tbody></table></div></div>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Activity in marketing and service</h3><div style="display:flex;flex-direction:column;gap:6px;font-size:14px">' +
          (b.activity.map(function (a) { return '<div style="border-top:1px solid ' + GRID + ';padding-top:6px"><span class="pill">' + esc(a.area.toUpperCase()) + '</span> ' + esc(a.line) + ' <span style="color:' + MUTED + ';font-size:12px">' + when(a.at) + '</span></div>'; }).join('') || '<p style="color:' + MUTED + '">Nothing yet.</p>') + '</div></div>';
      wirePeriod();
    }).catch(fail);
  }

  /* ---------- Customers ---------- */
  function people() {
    loadBrain().then(function (b) {
      var stg = b.stages || {};
      $('crm-body').innerHTML = '<div class="card" style="display:flex;flex-direction:column;gap:12px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h2 style="font-size:24px">Customers</h2>' + periodPicker() + '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap" id="crm-stages"><button class="fbtn" type="button" data-stage="" aria-pressed="' + (!stageFilter) + '">All ' + b.people.length + '</button>' +
          STAGES.map(function (s) { return '<button class="fbtn" type="button" data-stage="' + s[0] + '" aria-pressed="' + (stageFilter === s[0]) + '" title="' + esc(s[2]) + '">' + s[1] + ' ' + (stg[s[0]] || 0) + '</button>'; }).join('') + '</div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><input id="crm-q" type="search" placeholder="Search name or mobile" value="' + esc(search) + '" style="font:inherit;min-height:42px;border-radius:12px;border:1px solid #CDBF9F;padding:0 12px;flex:1;min-width:200px">' +
          '<button class="abtn" type="button" id="crm-csv">DOWNLOAD CSV</button></div>' +
        '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px;min-width:860px"><thead><tr style="text-align:left;color:' + MUTED + ';font-size:12px;letter-spacing:.06em"><th style="padding:8px 6px">NAME</th><th>MOBILE</th><th>LEVEL</th><th>ORDERS</th><th>SPENT</th><th>AVG ORDER</th><th>EVERY</th><th>LAST ORDER</th><th>FAVOURITE</th><th>STAGE</th><th>PROMO TEXTS</th></tr></thead><tbody id="crm-rows"></tbody></table></div>' +
        '<p style="font-size:12px;color:' + MUTED + '">“Every” is the usual number of days between orders. Orders without a member card are matched by mobile number.</p></div>';
      function draw() {
        var q = search.toLowerCase().replace(/\s/g, '');
        var rows = b.people.filter(function (p) { return (!stageFilter || p.stage === stageFilter) && (!q || (p.name || '').toLowerCase().replace(/\s/g, '').indexOf(q) >= 0 || (p.phone || '').indexOf(q) >= 0); });
        $('crm-rows').innerHTML = rows.map(function (p) {
          var st = STAGES.filter(function (s) { return s[0] === p.stage; })[0];
          return '<tr style="border-top:1px solid ' + GRID + '"><td style="padding:8px 6px"><strong>' + esc(p.name) + '</strong></td><td><a href="tel:' + esc(p.phone) + '">' + esc(p.phone) + '</a></td>' +
            '<td><span class="pill tier-' + esc(p.tier) + '">' + esc(String(p.tier).toUpperCase()) + '</span></td><td>' + p.orders + '</td><td>' + php(p.spend) + '</td><td>' + (p.orders ? php(p.basket) : '—') + '</td>' +
            '<td>' + (p.gap_days != null ? p.gap_days + ' d' : '—') + '</td><td>' + (p.last_at ? day(p.last_at) + ' <small style="color:' + MUTED + '">(' + p.days_since + ' d ago)</small>' : '—') + '</td><td>' + esc(p.fav || '—') + '</td>' +
            '<td><span class="pill' + (p.stage === 'at_risk' ? ' wait' : p.stage === 'lost' ? ' bad' : p.stage === 'loyal' ? ' ok' : '') + '">' + esc(st ? st[1] : p.stage) + '</span></td><td>' + (p.sms_opt_out ? 'No texts' : p.marketing_opt_in ? 'Yes' : 'No') + '</td></tr>';
        }).join('') || '<tr><td colspan="11" style="padding:10px;color:' + MUTED + '">No one here.</td></tr>';
      }
      draw();
      Array.prototype.forEach.call($('crm-stages').querySelectorAll('[data-stage]'), function (x) { x.onclick = function () { stageFilter = x.dataset.stage; people(); }; });
      $('crm-q').oninput = function () { search = this.value; draw(); };
      $('crm-csv').onclick = function () {
        var head = ['name', 'mobile', 'level', 'points', 'orders', 'spent_php', 'avg_order_php', 'days_between', 'last_order', 'favourite', 'stage', 'promo_texts'];
        var cell = function (v) { var t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
        var csv = [head].concat(b.people.map(function (p) { return [p.name, p.phone, p.tier, p.points, p.orders, p.spend, p.basket, p.gap_days, p.last_at, p.fav, p.stage, p.sms_opt_out ? 'no texts' : p.marketing_opt_in ? 'yes' : 'no']; }))
          .map(function (r) { return r.map(cell).join(','); }).join('\r\n');
        download('brewbox-customers.csv', csv, 'text/csv');
      };
      wirePeriod();
    }).catch(fail);
  }
  function download(name, text, type) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  /* ---------- Texts (automations + master switches) ---------- */
  function loadSettings() { return sb.from('crm_settings').select('*').eq('id', 1).single().then(function (r) { if (r.error) throw new Error(r.error.message); settings = r.data; return settings; }); }
  function counter(t) { var p = parts(t), c = settings ? settings.cost_centavos : 56; return t.length + ' characters · ' + p + ' text' + (p === 1 ? '' : 's') + ' · ' + cents(p * c) + ' each' + (/^[\x20-\x7E\n]*$/.test(t) ? '' : ' · has a ₱ sign, emoji or curly quote, so each text holds only 70 characters'); }
  function texts() {
    Promise.all([loadSettings(), sb.from('sms_automations').select('*').order('sort')]).then(function (res) {
      var s = res[0], autos = res[1].data || [], owner = A.isOwner();
      $('crm-body').innerHTML =
        '<div class="card" style="display:flex;flex-direction:column;gap:14px"><h2 style="font-size:24px">Automatic texts</h2>' +
          '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">' +
            '<span class="pill ' + (s.sms_on ? 'ok' : 'bad') + '" style="font-size:13px">' + (s.sms_on ? 'TEXTS ON' : 'TEXTS OFF') + '</span>' +
            '<span class="pill ' + (s.sms_mode === 'live' ? 'st-new' : 'wait') + '" style="font-size:13px">' + (s.sms_mode === 'live' ? 'LIVE: REAL TEXTS, REAL COST' : 'TEST MODE: NOTHING IS SENT') + '</span>' +
            (owner ? '<button class="abtn ' + (s.sms_on ? '' : 'primary') + '" type="button" id="sm-on">' + (s.sms_on ? 'TURN ALL TEXTS OFF' : 'TURN TEXTS ON') + '</button>' +
              '<button class="abtn ghost" type="button" id="sm-mode">' + (s.sms_mode === 'live' ? 'BACK TO TEST MODE' : 'GO LIVE…') + '</button>' : '<span style="font-size:13px;color:' + MUTED + '">Only the Owner switches texts on, off or live.</span>') +
            '<button class="abtn ghost" type="button" id="sm-bal">SEMAPHORE CREDITS</button><span id="sm-bal-out" style="font-size:14px"></span></div>' +
          '<p style="font-size:13px;color:' + MUTED + '">In TEST mode every text is saved in the log with the cost it would have had, so you can check the words and the numbers first. Promo texts only go to members who said yes to promos, and wait until ' + (s.quiet_to % 12 || 12) + (s.quiet_to < 12 ? ' AM' : ' PM') + ' if it’s after ' + (s.quiet_from % 12 || 12) + (s.quiet_from < 12 ? ' AM' : ' PM') + '.</p>' +
          '<div class="grid2"><label class="field"><span class="flabel">Price per text (₱)</span><input id="sm-cost" type="number" step="0.01" min="0.01" value="' + (s.cost_centavos / 100).toFixed(2) + '"' + (owner ? '' : ' disabled') + '></label>' +
            '<label class="field"><span class="flabel">Monthly budget (₱)</span><input id="sm-budget" type="number" step="1" min="0" value="' + Math.round(s.monthly_budget_centavos / 100) + '"' + (owner ? '' : ' disabled') + '></label>' +
            '<label class="field"><span class="flabel">Quiet from (hour, 0–23)</span><input id="sm-qf" type="number" min="0" max="23" value="' + s.quiet_from + '"' + (owner ? '' : ' disabled') + '></label>' +
            '<label class="field"><span class="flabel">Quiet until (hour, 0–23)</span><input id="sm-qt" type="number" min="0" max="23" value="' + s.quiet_to + '"' + (owner ? '' : ' disabled') + '></label></div>' +
          (owner ? '<button class="abtn primary" type="button" id="sm-save" style="align-self:flex-start">SAVE PRICE AND BUDGET</button>' : '') +
          '<p style="font-size:12px;color:' + MUTED + '">Semaphore charges ₱0.56 per 160-character text (their FAQ, Dec 2026). Once the month’s budget is used, texts wait in the log until next month or a higher budget.</p></div>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:6px"><h3 style="font-size:20px">Send me a test</h3><div style="display:flex;gap:10px;flex-wrap:wrap"><input id="sm-tphone" type="tel" placeholder="Your mobile, 0917 123 4567" style="font:inherit;min-height:42px;border-radius:12px;border:1px solid #CDBF9F;padding:0 12px;min-width:220px"><span style="font-size:13px;color:' + MUTED + ';align-self:center">Use the TEST button on any text below.</span></div></div>' +
        autos.map(function (a) {
          return '<div class="card" style="display:flex;flex-direction:column;gap:10px" data-auto="' + a.key + '"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><div><h3 style="font-size:20px">' + esc(a.label) + '</h3><p style="font-size:13px;color:' + MUTED + '">' + esc(a.about) + (a.kind === 'promo' ? ' Promo text: only members who said yes to promos.' : '') + '</p></div>' +
            '<label style="display:flex;gap:8px;align-items:center;font-weight:700"><input type="checkbox" data-f="enabled"' + (a.enabled ? ' checked' : '') + ' style="width:22px;height:22px"> ' + (a.enabled ? 'ON' : 'OFF') + '</label></div>' +
            (a.key === 'season' ? '<p style="font-size:14px">The words for each campaign are written in <strong>Campaigns</strong>. This switch lets scheduled campaigns go out.</p>' :
              '<textarea data-f="template" rows="3" maxlength="459" style="font:inherit;border-radius:12px;border:1px solid #CDBF9F;padding:10px 12px">' + esc(a.template) + '</textarea>' +
              '<small data-f="count" style="color:' + MUTED + '">' + esc(counter(a.template)) + '</small><small style="color:' + MUTED + '">' + esc(PH + (a.key === 'new_promo' ? ' · {promo} promo title · {details} promo text' : '')) + '</small>') +
            (a.key === 'points_milestone' ? '<label class="field"><span class="flabel">Milestones (points, comma separated)</span><input data-f="milestones" value="' + esc((a.milestones || []).join(', ')) + '"></label>' : '') +
            '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn primary" type="button" data-save>SAVE</button>' + (a.key === 'season' ? '' : '<button class="abtn ghost" type="button" data-test>TEST</button>') +
            '<span style="font-size:12px;color:' + MUTED + ';align-self:center">' + (a.updated_by ? 'Last change: ' + esc(a.updated_by) + ', ' + when(a.updated_at) : '') + '</span></div></div>';
        }).join('');
      if (owner) {
        $('sm-on').onclick = function () { sb.from('crm_settings').update({ sms_on: !s.sms_on }).eq('id', 1).then(done('Saved.')); };
        $('sm-mode').onclick = function () {
          if (s.sms_mode !== 'live' && !confirm('Go LIVE? From now on texts really go to customers through Semaphore and use your credits (about ₱0.56 each), up to your monthly budget of ' + cents(s.monthly_budget_centavos) + '.')) return;
          sb.from('crm_settings').update({ sms_mode: s.sms_mode === 'live' ? 'test' : 'live' }).eq('id', 1).then(done(s.sms_mode === 'live' ? 'Back in TEST mode.' : 'Texts are LIVE.'));
        };
        $('sm-save').onclick = function () {
          var c = Math.round(Number($('sm-cost').value) * 100), bud = Math.round(Number($('sm-budget').value) * 100);
          if (!(c >= 1 && c <= 1000) || !(bud >= 0)) return A.toast('Check the price and budget.', true);
          sb.from('crm_settings').update({ cost_centavos: c, monthly_budget_centavos: bud, quiet_from: Number($('sm-qf').value) || 0, quiet_to: Number($('sm-qt').value) || 0 }).eq('id', 1).then(done('Price and budget saved.'));
        };
      }
      $('sm-bal').onclick = function () { $('sm-bal-out').textContent = 'Checking…'; fn('balance').then(function (r) { $('sm-bal-out').textContent = r.ok ? r.credits.toLocaleString('en-PH') + ' credits left (about ' + cents(r.credits * (s.cost_centavos || 56)) + ')' : (r.error || 'Could not check.'); }); };
      Array.prototype.forEach.call(document.querySelectorAll('[data-auto]'), function (card) {
        var key = card.dataset.auto, ta = card.querySelector('[data-f="template"]');
        if (ta) ta.oninput = function () { card.querySelector('[data-f="count"]').textContent = counter(ta.value); };
        card.querySelector('[data-save]').onclick = function () {
          var patch = { enabled: card.querySelector('[data-f="enabled"]').checked };
          if (ta) { if (ta.value.trim().length < 5) return A.toast('The message is too short.', true); patch.template = ta.value.trim(); }
          var ms = card.querySelector('[data-f="milestones"]');
          if (ms) patch.milestones = ms.value.split(/[,\s]+/).map(Number).filter(function (n) { return n > 0; });
          sb.from('sms_automations').update(patch).eq('key', key).then(done('Saved.'));
        };
        var tb = card.querySelector('[data-test]');
        if (tb) tb.onclick = function () {
          var ph = $('sm-tphone').value.trim(); if (!ph) { $('sm-tphone').focus(); return A.toast('Type your mobile number at “Send me a test”.', true); }
          var msg = ta.value.replace(/\{name\}/g, 'Ana').replace(/\{card\}/g, 'TBB12345678').replace(/\{points\}/g, '120').replace(/\{value\}/g, '60').replace(/\{tier\}/g, 'Gold')
            .replace(/\{link\}/g, 'thebrewbox.onrender.com').replace(/\{promo\}/g, 'Ube Week').replace(/\{details\}/g, '2nd Ube Latte half price.');
          tb.disabled = true; fn('test_sms', { phone: ph, message: msg }).then(function (r) { tb.disabled = false; A.toast(r.note || r.error || 'Done.', !r.ok); });
        };
      });
    }).catch(fail);
  }
  function done(msg) { return function (r) { if (r.error) A.toast(String(r.error.message).replace(/^.*?: /, ''), true); else { A.toast(msg); shell(); } }; }

  /* ---------- Campaigns ---------- */
  function campaigns() {
    Promise.all([loadSettings(), sb.from('sms_templates').select('*').order('sort'), sb.from('sms_seasons').select('*').order('created_at', { ascending: false }).limit(50),
      products.length ? Promise.resolve({ data: products }) : sb.from('products').select('id,name,category,available').order('sort'), sb.from('sms_automations').select('enabled').eq('key', 'season').single()]).then(function (res) {
      var tpls = res[1].data || [], list = res[2].data || []; products = res[3].data || []; var on = res[4].data && res[4].data.enabled;
      $('crm-body').innerHTML =
        '<form class="card" id="cp-form" style="display:flex;flex-direction:column;gap:12px"><h2 style="font-size:24px">New campaign</h2>' +
          (!settings.sms_on || !on ? '<p class="pill wait" style="align-self:flex-start;font-size:13px">' + (!settings.sms_on ? 'Texts are OFF' : 'The “Seasonal campaigns” switch is OFF (Texts)') + ': scheduled campaigns wait until it’s on.</p>' : '') +
          '<div class="grid2"><label class="field"><span class="flabel">Name</span><input name="name" maxlength="80" required placeholder="Christmas 2026"></label>' +
          '<label class="field"><span class="flabel">Start from a ready message</span><select name="tpl"><option value="">— choose —</option>' + tpls.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.label) + '</option>'; }).join('') + '</select></label></div>' +
          '<label class="field"><span class="flabel">Message</span><textarea name="message" rows="3" maxlength="459" required></textarea></label><small id="cp-count" style="color:' + MUTED + '"></small>' +
          '<small style="color:' + MUTED + '">{items} = the menu items you tick below · ' + esc(PH) + '</small>' +
          '<fieldset style="border:1px solid ' + GRID + ';border-radius:14px;padding:10px 14px"><legend class="flabel">Menu items in this campaign</legend><div style="display:flex;flex-wrap:wrap;gap:6px 16px;font-size:14px">' +
            products.map(function (p) { return '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="pid" value="' + esc(p.id) + '"> ' + esc(p.name) + (p.available ? '' : ' (sold out)') + '</label>'; }).join('') + '</div></fieldset>' +
          '<div class="grid2"><fieldset style="border:1px solid ' + GRID + ';border-radius:14px;padding:10px 14px"><legend class="flabel">Who gets it</legend><div style="display:flex;flex-wrap:wrap;gap:6px 16px;font-size:14px">' +
            ['silver', 'gold', 'platinum'].map(function (t) { return '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="tier" value="' + t + '"> ' + t[0].toUpperCase() + t.slice(1) + '</label>'; }).join('') +
            '</div><small style="color:' + MUTED + '">Tick none for every level.</small> <strong id="cp-reach" style="font-size:14px"></strong></fieldset>' +
          '<label class="field"><span class="flabel">Send on</span><input name="send_at" type="datetime-local" required></label></div>' +
          '<p class="err" id="cp-err" hidden></p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn primary" type="submit" data-st="scheduled">SCHEDULE</button><button class="abtn" type="submit" data-st="draft">SAVE AS DRAFT</button></div></form>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:10px"><h3 style="font-size:20px">Campaigns</h3>' +
          (list.map(function (c) {
            return '<div style="border-top:1px solid ' + GRID + ';padding-top:10px;display:flex;flex-direction:column;gap:4px"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><strong>' + esc(c.name) + '</strong>' +
              '<span class="pill ' + (c.status === 'sent' ? 'ok' : c.status === 'scheduled' ? 'st-new' : c.status === 'cancelled' ? 'bad' : '') + '">' + esc(c.status.toUpperCase()) + (c.status === 'sent' ? ' · ' + c.recipients + ' MEMBERS' : '') + '</span></div>' +
              '<span style="font-size:13px;color:' + MUTED + '">' + (c.status === 'sent' ? 'Sent ' + when(c.sent_at) : c.send_at ? 'Sends ' + when(c.send_at) : 'Not scheduled') + (c.tiers.length ? ' · ' + c.tiers.join(', ') + ' only' : ' · all levels') + '</span>' +
              '<span style="background:#F5EEDF;border-radius:10px;padding:8px 10px;font-size:14px">' + esc(c.message) + '</span>' +
              (c.status === 'scheduled' || c.status === 'draft' ? '<div style="display:flex;gap:8px">' + (c.status === 'draft' ? '<button class="abtn primary" type="button" data-sched="' + c.id + '">SCHEDULE NOW</button>' : '') + '<button class="abtn ghost" type="button" data-cancel="' + c.id + '">CANCEL</button></div>' : '') + '</div>';
          }).join('') || '<p style="color:' + MUTED + '">No campaigns yet.</p>') + '</div>';
      var f = $('cp-form'), next = new Date(Date.now() + 864e5); next.setHours(9, 0, 0, 0);
      f.elements['send_at'].value = new Date(next.getTime() - next.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
      var cnt = function () { $('cp-count').textContent = counter(f.elements['message'].value.replace('{items}', 'Spanish Latte & Sikwate').replace('{name}', 'Ana').replace('{link}', 'thebrewbox.onrender.com')); };
      f.elements['message'].oninput = cnt;
      f.elements['tpl'].onchange = function () { var t = tpls.filter(function (x) { return x.id === f.elements['tpl'].value; })[0]; if (t) { f.elements['message'].value = t.message; if (!f.elements['name'].value) f.elements['name'].value = t.label + ' ' + new Date().getFullYear(); cnt(); } };
      var reach = function () { var tiers = Array.prototype.filter.call(f.querySelectorAll('[name=tier]'), function (x) { return x.checked; }).map(function (x) { return x.value; });
        sb.rpc('sms_audience', { p_tiers: tiers }).then(function (r) { if (r.data) $('cp-reach').textContent = 'Reaches ' + r.data.reach + ' member' + (r.data.reach === 1 ? '' : 's') + ' (about ' + cents(r.data.reach * (settings.cost_centavos || 56) * Math.max(1, parts(f.elements['message'].value || 'x'))) + ')'; }); };
      Array.prototype.forEach.call(f.querySelectorAll('[name=tier]'), function (x) { x.onchange = reach; }); reach();
      var status = 'scheduled';
      Array.prototype.forEach.call(f.querySelectorAll('[data-st]'), function (b) { b.onclick = function () { status = b.dataset.st; }; });
      f.onsubmit = function (e) {
        e.preventDefault(); $('cp-err').hidden = true;
        var pids = Array.prototype.filter.call(f.querySelectorAll('[name=pid]'), function (x) { return x.checked; }).map(function (x) { return x.value; });
        var tiers = Array.prototype.filter.call(f.querySelectorAll('[name=tier]'), function (x) { return x.checked; }).map(function (x) { return x.value; });
        if (f.elements['message'].value.indexOf('{items}') >= 0 && !pids.length) { $('cp-err').textContent = 'Tick the menu items for {items}, or remove {items} from the message.'; $('cp-err').hidden = false; return; }
        var row = { name: f.elements['name'].value.trim(), message: f.elements['message'].value.trim(), product_ids: pids, tiers: tiers, theme: f.elements['tpl'].value || 'custom', status: status, send_at: f.elements['send_at'].value ? new Date(f.elements['send_at'].value).toISOString() : null };
        if (status === 'scheduled' && !confirm('Schedule “' + row.name + '” for ' + when(row.send_at) + '? ' + $('cp-reach').textContent + '.')) return;
        sb.from('sms_seasons').insert(row).then(done(status === 'scheduled' ? 'Campaign scheduled.' : 'Draft saved.'));
      };
      Array.prototype.forEach.call(document.querySelectorAll('[data-cancel]'), function (b) { b.onclick = function () { if (confirm('Cancel this campaign?')) sb.from('sms_seasons').update({ status: 'cancelled' }).eq('id', b.dataset.cancel).then(done('Cancelled.')); }; });
      Array.prototype.forEach.call(document.querySelectorAll('[data-sched]'), function (b) { b.onclick = function () { if (confirm('Send this campaign now?')) sb.from('sms_seasons').update({ status: 'scheduled', send_at: new Date().toISOString() }).eq('id', b.dataset.sched).then(done('Scheduled. It goes out within a minute.')); }; });
      cnt();
    }).catch(fail);
  }

  /* ---------- Costs ---------- */
  function costs() {
    Promise.all([sb.rpc('sms_costs'), loadSettings(), sb.from('sms_log').select('created_at, sent_at, phone, kind, status, parts, cost_centavos, message, error').order('created_at', { ascending: false }).limit(60)]).then(function (res) {
      if (res[0].error) throw new Error(res[0].error.message);
      var c = res[0].data, s = res[1], log = res[2].data || [], used = c.month.centavos, bud = s.monthly_budget_centavos;
      $('crm-body').innerHTML =
        '<div class="kpis">' + tile('TODAY', cents(c.today.centavos), c.today.sent + ' sent' + (c.today.test ? ' · ' + c.today.test + ' test (' + cents(c.today.test_centavos) + ')' : '')) +
          tile('THIS MONTH', cents(c.month.centavos), c.month.sent + ' sent' + (c.month.test ? ' · ' + c.month.test + ' test (' + cents(c.month.test_centavos) + ')' : '')) +
          tile('THIS YEAR', cents(c.year.centavos), c.year.sent + ' sent') + tile('WAITING', String(c.queued + c.held), c.held ? c.held + ' held by the budget' : 'in the queue') + '</div>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Monthly budget</h3><div style="background:' + GRID + ';border-radius:8px;height:14px;overflow:hidden"><div style="height:14px;background:' + (used >= bud ? '#B23A2A' : BAR) + ';width:' + Math.min(100, bud ? 100 * used / bud : 0) + '%"></div></div>' +
          '<span style="font-size:14px">' + cents(used) + ' of ' + cents(bud) + ' used this month' + (s.sms_mode === 'test' ? ' · TEST mode: real spend is ₱0.00' : '') + '</span></div>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Last 30 days</h3>' +
          bars(c.days.map(function (d) { return { label: day(d.d), value: d.centavos || d.test_centavos, ghost: !d.centavos && d.test_centavos > 0, title: day(d.d) + ': ' + cents(d.centavos) + ' (' + d.sent + ' sent)' + (d.test_centavos ? ' · test ' + cents(d.test_centavos) : '') }; }), { label: 'Text cost per day', fmt: cents, every: 5, lastLabel: true, h: 140 }) +
          '<small style="color:' + MUTED + '">Dashed bars: TEST mode, what it would have cost.</small></div>' +
        '<div class="grid2" style="align-items:start"><div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">By month</h3>' +
          hbars(c.months.map(function (m) { return { label: new Date(m.m + '-01T00:00:00').toLocaleDateString('en-PH', { month: 'short', year: 'numeric' }), value: m.centavos }; }), cents) + '</div>' +
          '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">By year · this month by kind</h3>' +
          hbars(c.years.map(function (y) { return { label: String(y.y), value: y.centavos }; }), cents) + '<hr style="border:0;border-top:1px solid ' + GRID + ';width:100%">' +
          hbars(Object.keys(c.by_kind_month).map(function (k) { return { label: KIND[k] || k, value: c.by_kind_month[k] }; }), cents) + '</div></div>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:20px">Latest texts</h3><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px;min-width:720px"><thead><tr style="text-align:left;color:' + MUTED + ';font-size:12px"><th style="padding:6px">WHEN</th><th>TO</th><th>KIND</th><th>STATUS</th><th>COST</th><th>MESSAGE</th></tr></thead><tbody>' +
          (log.map(function (l) { return '<tr style="border-top:1px solid ' + GRID + '"><td style="padding:6px">' + when(l.sent_at || l.created_at) + '</td><td>' + esc(l.phone) + '</td><td>' + esc(KIND[l.kind] || l.kind) + '</td><td><span class="pill' + (l.status === 'sent' ? ' ok' : l.status === 'failed' || l.status === 'held' ? ' bad' : l.status === 'test' ? ' wait' : '') + '" title="' + esc(l.error || '') + '">' + esc(l.status.toUpperCase()) + '</span></td><td>' + cents(l.cost_centavos) + '</td><td>' + esc(l.message) + '</td></tr>'; }).join('') || '<tr><td colspan="6" style="padding:8px;color:' + MUTED + '">No texts yet.</td></tr>') +
          '</tbody></table></div></div>';
    }).catch(fail);
  }

  /* ---------- Data emails ---------- */
  var WHAT = [['customers', 'Customers with habits and stage'], ['orders', 'Orders'], ['sms', 'Texts and their cost'], ['support', 'Help requests'], ['summary', 'Summary for AI tools (JSON)']];
  function dataEmails() {
    Promise.all([loadSettings(), sb.from('crm_exports').select('*').order('at', { ascending: false }).limit(15)]).then(function (res) {
      var s = res[0], hist = res[1].data || [];
      $('crm-body').innerHTML = '<form class="card" id="de-form" style="display:flex;flex-direction:column;gap:12px"><h2 style="font-size:24px">Data emails</h2>' +
        '<p style="font-size:14px;color:' + MUTED + '">The back office emails customer data as files on a schedule. Forward that inbox to your AI tools, or let them read it, so the data flows on its own. The JSON file keeps the same layout every time. The files hold customers’ names and mobile numbers, so send them only to an inbox your team controls.</p>' +
        '<div class="grid2"><label class="field"><span class="flabel">How often</span><select name="every">' + [['off', 'Off'], ['daily', 'Every day'], ['weekly', 'Every Monday'], ['monthly', 'Every 1st of the month']].map(function (o) { return '<option value="' + o[0] + '"' + (s.export_every === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="field"><span class="flabel">At (hour, Manila)</span><select name="hour">' + Array.apply(null, Array(24)).map(function (_, h) { return '<option value="' + h + '"' + (s.export_hour === h ? ' selected' : '') + '>' + ((h % 12) || 12) + (h < 12 ? ' AM' : ' PM') + '</option>'; }).join('') + '</select></label>' +
        '<label class="field"><span class="flabel">Send to</span><input name="email" type="email" value="' + esc(s.export_email || '') + '" placeholder="team inbox (blank = team alert email)"></label></div>' +
        '<fieldset style="border:1px solid ' + GRID + ';border-radius:14px;padding:10px 14px"><legend class="flabel">Files</legend><div style="display:flex;flex-wrap:wrap;gap:6px 16px;font-size:14px">' +
          WHAT.map(function (w) { return '<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="what" value="' + w[0] + '"' + (s.export_what.indexOf(w[0]) >= 0 ? ' checked' : '') + '> ' + w[1] + '</label>'; }).join('') + '</div></fieldset>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn primary" type="submit">SAVE SCHEDULE</button><button class="abtn" type="button" id="de-now">EMAIL NOW</button><button class="abtn ghost" type="button" id="de-dl">DOWNLOAD FILES</button></div>' +
        '<p style="font-size:12px;color:' + MUTED + '">Emails go through Resend (Payments → Team email alerts). Daily = last day, weekly = last 7 days, monthly = last 30 days. Last scheduled email: ' + when(s.export_last_at) + '.</p></form>' +
        '<div class="card" style="display:flex;flex-direction:column;gap:6px"><h3 style="font-size:20px">History</h3>' + (hist.map(function (h) { return '<div style="border-top:1px solid ' + GRID + ';padding-top:6px;font-size:14px"><span class="pill ' + (h.status === 'sent' ? 'ok' : 'bad') + '">' + h.status.toUpperCase() + '</span> ' + when(h.at) + ' · ' + esc(h.to_email || '') + ' · ' + h.rows + ' rows · ' + esc(h.by_name || '') + (h.error ? ' · <span style="color:#8A2A14">' + esc(h.error) + '</span>' : '') + '</div>'; }).join('') || '<p style="color:' + MUTED + '">Nothing sent yet.</p>') + '</div>';
      var f = $('de-form');
      var what = function () { return Array.prototype.filter.call(f.querySelectorAll('[name=what]'), function (x) { return x.checked; }).map(function (x) { return x.value; }); };
      f.onsubmit = function (e) { e.preventDefault(); sb.from('crm_settings').update({ export_every: f.elements['every'].value, export_hour: Number(f.elements['hour'].value), export_email: f.elements['email'].value.trim() || null, export_what: what() }).eq('id', 1).then(done('Schedule saved.')); };
      $('de-now').onclick = function () { var b = this; b.disabled = true; fn('export_now').then(function (r) { b.disabled = false; A.toast(r.ok ? 'Emailed ' + r.rows + ' rows to ' + r.to + '.' : r.error, !r.ok); if (r.ok || r.error) dataEmails(); }); };
      $('de-dl').onclick = function () { var b = this; b.disabled = true; fn('export_files', { days: 30, what: what() }).then(function (r) { b.disabled = false; if (!r.ok) return A.toast(r.error, true); r.files.forEach(function (x, i) { setTimeout(function () { download(x.filename, x.content, /json$/.test(x.filename) ? 'application/json' : 'text/csv'); }, i * 400); }); }); };
    }).catch(fail);
  }

  /* ---------- customer calls ring the back office ---------- */
  var lines = {}, callsOn = false;
  function watchCalls() {
    if (callsOn || !window.TBBCall || !(can('support') || can('customers') || can('orders'))) return; callsOn = true;
    sb.channel('crm-calls').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_calls' }, function (m) { answerLine(m.new); }).subscribe();
  }
  function answerLine(c) {
    if (!c || !c.key || lines[c.key]) return;
    var ch = sb.channel('sup:' + c.key, { config: { broadcast: { self: false } } });
    lines[c.key] = TBBCall.create({ channel: ch, me: 'store', myName: 'The Brew Box', them: { name: c.name + ' (customer)', phone: c.phone || '' }, log: function (kind) {
      if (kind === 'connected') sb.from('support_calls').update({ status: 'answered' }).eq('id', c.id).then(function () {});
    } });
    ch.subscribe();
    setTimeout(function () { try { sb.removeChannel(ch); } catch (e) {} delete lines[c.key]; }, 30 * 60e3);
    if (window.TBBSupport && TBBSupport.badge) TBBSupport.badge();
  }

  window.TBBCRM = {
    init: function () { A = window.TBBAdmin; sb = A.sb; watchCalls(); },
    open: function () { A = window.TBBAdmin; sb = A.sb; brain = null; shell(); },
    fn: fn
  };
})();
