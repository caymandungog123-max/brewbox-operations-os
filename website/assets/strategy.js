/* The Brew Box back office — Strategy (Owner only).
   Reads Qashier daily sales reports, keeps KPIs, seats, workflows and recommendations.
   No figures or targets live in this file: they are in the database, readable by the Owner only. */
(function (root) {
  'use strict';

  /* ---------- Qashier CSV ---------- */
  function csvRows(text) {
    var rows = [], row = [], cell = '', q = false;
    text = String(text).replace(/^\ufeff/, '');
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function num(s) { var n = Number(String(s == null ? '' : s).replace(/,/g, '')); return isFinite(n) ? n : NaN; }
  function parseQashier(text) {
    var rows = csvRows(text), kv = {}, cats = [], prods = [], pays = [], section = '', m = null;
    rows.forEach(function (r) {
      if (!m && r.length === 1) m = /^(\d\d)\/(\d\d)\/(\d{4}) [\d:]+ - (\d\d)\/(\d\d)\/(\d{4})/.exec(r[0]);
      if (r.length === 1) { if (r[0]) section = r[0]; return; }
      if (section === 'Sales by Category') { if (r[0] !== 'Category') cats.push({ name: r[0].trim(), sales: num(r[1]), qty: num(r[2]) }); }
      else if (section === 'Sales by Product') { if (r[0] !== 'Product Name') prods.push({ name: r[0].trim(), category: r[1], sales: num(r[2]), qty: num(r[4]), cost: num(r[5]), profit: num(r[7]) }); }
      else if (section === 'Total Settlement by Payment Method') { if (r[0] !== 'Total Settlement') pays.push({ name: r[0], amount: num(r[1]) }); }
      else if (section === 'Sales Information' || section === 'Additional BIR Information') kv[r[0]] = r[1];
    });
    if (!m) throw new Error('No report date found. Is this a Qashier sales report CSV?');
    var day = m[3] + '-' + m[2] + '-' + m[1];
    if (day !== m[6] + '-' + m[5] + '-' + m[4]) throw new Error('This file covers more than one day. Export one day per file.');
    var out = {
      day: day, total_sales: num(kv['Total Sales']), net_sales: num(kv['Net Sales']), discount: num(kv['Total Discount Given']) || 0,
      cost: num(kv['Total Cost']), profit: num(kv['Gross Profit']), txns: num(kv['Number of Sales Transactions']),
      voids: num(kv['Number of Voided Transactions']) || 0, signups: num(kv['Total Customer Sign Ups']),
      member_sales: num(String(kv['Member/Non-Member Sales'] || '').split('/')[0]),
      member_txns: num(String(kv['Member/Non-Member Sales Quantity'] || '').split('/')[0]),
      categories: cats, products: prods, payments: pays
    };
    ['total_sales', 'net_sales', 'txns'].forEach(function (k) { if (!isFinite(out[k])) throw new Error('The report is missing "' + k.replace('_', ' ') + '".'); });
    ['cost', 'profit', 'signups', 'member_sales', 'member_txns'].forEach(function (k) { if (!isFinite(out[k])) out[k] = null; });
    return out;
  }

  /* ---------- KPI maths ---------- */
  function monthStats(days, heroPattern) {
    var s = { days: days.length, total: 0, net: 0, profit: 0, profitDays: 0, txns: 0, memberTxns: 0, memberBase: 0, hero: 0, prod: 0 };
    var re = null; try { if (heroPattern) re = new RegExp(heroPattern, 'i'); } catch (e) {}
    days.forEach(function (d) {
      s.total += +d.total_sales; s.net += +d.net_sales; s.txns += +d.txns;
      if (d.profit != null) { s.profit += +d.profit; s.profitDays++; }
      if (d.member_txns != null) { s.memberTxns += +d.member_txns; s.memberBase += +d.txns; }
      (d.products || []).forEach(function (p) { var v = +p.sales || 0; s.prod += v; if (re && re.test(p.name)) s.hero += v; });
    });
    s.auto = {
      daily_sales: s.days ? s.total / s.days : null,
      txns_day: s.days ? s.txns / s.days : null,
      aov: s.txns ? s.total / s.txns : null,
      daily_profit: s.profitDays ? s.profit / s.profitDays : null,
      hero_share: re && s.prod ? s.hero / s.prod * 100 : null,
      member_share: s.memberBase ? s.memberTxns / s.memberBase * 100 : null
    };
    return s;
  }
  function score(value, target, lowerBetter) {
    if (value == null || target == null || !(+target > 0) || (lowerBetter && !(value > 0))) return null;
    return Math.min(120, (lowerBetter ? target / value : value / target) * 100);
  }
  function band(p) { return p == null ? ['Not scored', ''] : p >= 100 ? ['Exceeds', 'ok'] : p >= 85 ? ['On track', 'ok'] : p >= 70 ? ['Coach', 'wait'] : ['Improve', 'bad']; }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { parseQashier: parseQashier, monthStats: monthStats, score: score, band: band }; return; }

  /* ---------- screen ---------- */
  var A, sb, D = null, view = 'dash', month = '';
  function $(id) { return document.getElementById(id); }
  function esc(s) { return A.esc(s == null ? '' : String(s)); }
  function fmt(v, unit) {
    if (v == null) return '—';
    var t = Number(v).toLocaleString('en-PH', { maximumFractionDigits: unit === 'peso' ? 0 : 1 });
    return unit === 'peso' ? '₱' + t : unit === 'pct' ? t + '%' : t;
  }
  function monthName(m) { return new Date(m + '-01T00:00:00+08:00').toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'Asia/Manila' }); }
  function today() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); }

  function load() {
    var q = function (t, order, asc) { var x = sb.from(t).select('*'); if (order) x = x.order(order, { ascending: asc !== false }); return x.then(function (r) { if (r.error) throw new Error(r.error.message); return r.data || []; }); };
    var days = [], step = function (from) {
      return sb.from('strategy_pos_days').select('*').order('day', { ascending: false }).range(from, from + 999).then(function (r) {
        if (r.error) throw new Error(r.error.message);
        days = days.concat(r.data || []); return (r.data || []).length === 1000 ? step(from + 1000) : days;
      });
    };
    return Promise.all([q('strategy_settings'), q('strategy_seats'), q('strategy_kpis', 'sort'), q('strategy_kpi_values', 'period', false), step(0), q('strategy_workflows', 'sort'), q('strategy_recommendations', 'id')])
      .then(function (r) { D = { settings: r[0][0] || {}, seats: r[1], kpis: r[2], values: r[3], days: r[4], flows: r[5], recs: r[6] }; });
  }
  function months() {
    var seen = {}; D.days.forEach(function (d) { seen[d.day.slice(0, 7)] = 1; }); D.values.forEach(function (v) { seen[v.period.slice(0, 7)] = 1; });
    return Object.keys(seen).sort().reverse();
  }
  function stats(m) { return monthStats(D.days.filter(function (d) { return d.day.slice(0, 7) === m; }), D.settings.hero_pattern); }
  function earlier(m) { return months().filter(function (x) { return x < m; })[0] || ''; }
  // value of a KPI for a month: from POS days when it is automatic and days are loaded, else the latest typed entry
  function valueOf(k, m) {
    if (k.auto_key) { var s = stats(m); if (s.days && s.auto[k.auto_key] != null) return { value: s.auto[k.auto_key], tag: 'Actual', note: s.days + ' day' + (s.days === 1 ? '' : 's') + ' of POS reports' }; }
    var v = D.values.filter(function (x) { return x.kpi_id === k.id && x.period.slice(0, 7) === m; }).sort(function (a, b) { return b.id - a.id; })[0];
    return v ? { value: +v.value, tag: v.tag, note: v.note } : null;
  }

  function kpiCard(k) {
    var cur = valueOf(k, month), prevM = earlier(month), prev = prevM ? valueOf(k, prevM) : null;
    var loaded = k.auto_key ? stats(month).days : 0;
    var p = score(cur && cur.value, k.target, k.lower_better), b = band(p);
    if (loaded > 0 && loaded < 7) { p = null; b = ['Too early to score', 'wait']; }
    var change = cur && prev && prev.value ? (cur.value - prev.value) / Math.abs(prev.value) * 100 : null;
    var gap = cur && k.target != null ? k.target - cur.value : null;
    return '<div class="card" style="display:flex;flex-direction:column;gap:6px;padding:18px">' +
      '<div style="display:flex;justify-content:space-between;gap:8px;align-items:start"><strong>' + esc(k.name) + '</strong><span class="pill ' + b[1] + '">' + b[0] + (p != null ? ' ' + Math.round(p) + '%' : '') + '</span></div>' +
      '<div style="font:500 30px Fraunces,Georgia,serif">' + fmt(cur && cur.value, k.unit) + '</div>' +
      '<div style="font-size:13px;color:#4A3B2C">Target ' + fmt(k.target, k.unit) + (k.target != null ? ' (' + k.target_status + ')' : '') + (gap != null ? ' · ' + ((k.lower_better ? gap >= 0 : gap <= 0) ? 'past target by ' : 'short by ') + fmt(Math.abs(gap), k.unit) : '') + '</div>' +
      '<div style="font-size:13px;color:#4A3B2C">' + (prev ? monthName(prevM) + ' ' + fmt(prev.value, k.unit) + (prev.tag !== 'Actual' ? ' (' + prev.tag + ')' : '') + (change != null ? ' · ' + (change >= 0 ? '+' : '') + change.toFixed(1) + '%' : '') : 'No earlier result') + '</div>' +
      '<div style="font-size:12px;color:#6B5A45">' + (cur ? esc(cur.tag) + (cur.note ? ' · ' + esc(cur.note) : '') : 'No data for this month') + '<br>' + esc(k.formula) + ' · ' + esc(k.source) + ' · ' + esc(k.frequency) + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">' +
      '<button class="abtn ghost" type="button" data-sg="value" data-id="' + esc(k.id) + '">ADD RESULT</button>' +
      '<button class="abtn ghost" type="button" data-sg="target" data-id="' + esc(k.id) + '">SET TARGET</button>' +
      (k.target != null && k.target_status !== 'approved' ? '<button class="abtn" type="button" data-sg="approve-target" data-id="' + esc(k.id) + '">APPROVE TARGET</button>' : '') +
      '</div></div>';
  }
  function grid(list) { return '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px">' + list.join('') + '</div>'; }

  function dash() {
    var s = stats(month), prevM = earlier(month), p = prevM ? stats(prevM) : null, h = '';
    var main = D.kpis.filter(function (k) { return k.auto_key; });
    h += '<p style="color:#4A3B2C;margin:0">' + (s.days ? s.days + ' day(s) of reports loaded · total sales ' + fmt(s.total, 'peso') + ' · ' + fmt(s.txns) + ' transactions' : 'No POS reports loaded for this month.') + '</p>';
    if (s.days && s.days < 7) h += '<p class="pill wait" style="align-self:flex-start">Fewer than 7 days loaded: too early to judge the month</p>';
    if (p && s.days >= 7 && p.days >= 7 && s.auto.daily_sales < p.auto.daily_sales) h += '<div class="card" style="border:2px solid #B5562B">Average daily sales are down against ' + monthName(prevM) + '. Check products, campaigns, stock and buying times.</div>';
    h += grid(main.map(kpiCard));
    var first = D.days.length ? D.days[D.days.length - 1].day : '';
    var span = first ? (Date.parse(D.days[0].day) - Date.parse(first)) / 864e5 + 1 : 0;
    h += '<div class="card"><h3 style="margin:0 0 6px">Outlook</h3>';
    if (span < 56 || D.days.length < 42) h += '<p style="margin:0">No forecast yet. It needs at least 8 weeks of daily reports (' + D.days.length + ' day(s) loaded).</p>';
    else {
      var recent = monthStats(D.days.slice(0, 56), '');
      h += '<p style="margin:0">Next 30 days if nothing changes: <strong>' + fmt(recent.auto.daily_sales * 30, 'peso') + '</strong> · Forecast, low confidence, average of the last ' + recent.days + ' reported days.</p>';
    }
    h += '</div>';
    return h;
  }

  function seatView(seat) {
    var x = D.seats.filter(function (y) { return y.seat === seat; })[0]; if (!x) return '<p>Not set up.</p>';
    var h = '<div class="card" style="display:flex;flex-direction:column;gap:8px"><h3 style="margin:0">' + esc(x.title) + '</h3><p style="margin:0">' + esc(x.objective) + '</p><p style="margin:0;font-size:14px;color:#4A3B2C">' + esc(x.authority) + '</p><p style="margin:0">Held by: <strong>' + esc(x.holder || 'not yet assigned') + '</strong> <button class="abtn ghost" type="button" data-sg="holder" data-id="' + seat + '">ASSIGN</button></p></div>';
    h += grid(D.kpis.filter(function (k) { return k.seat === seat; }).map(kpiCard));
    h += '<div class="card" style="display:flex;flex-direction:column;gap:10px"><h3 style="margin:0">Workflows</h3>' + D.flows.filter(function (w) { return w.seat === seat; }).map(function (w) {
      return '<div style="border-top:1px solid #EFE6D3;padding-top:10px"><strong>' + esc(w.code + ' · ' + w.name) + '</strong><div style="font-size:13px;color:#4A3B2C">Trigger: ' + esc(w.trigger_input) + '<br>Steps: ' + esc(w.steps) + '<br>Output and approver: ' + esc(w.output_approver) + '<br>Due and standard: ' + esc(w.due_standard) + ' · KPI: ' + esc(w.kpi) + '<br>Last done: ' + esc(w.last_done || 'never') + '</div><button class="abtn ghost" type="button" data-sg="done-flow" data-id="' + esc(w.code) + '">MARK DONE TODAY</button></div>';
    }).join('') + '</div>';
    return h;
  }

  function recsView() {
    var tone = { proposed: 'wait', approved: 'ok', done: 'ok', rejected: 'bad' };
    return '<p style="margin:0;color:#4A3B2C">Nothing here runs by itself. You approve, then the owner of the action does it.</p><button class="abtn primary" type="button" data-sg="new-rec" style="align-self:flex-start">ADD RECOMMENDATION</button>' +
      (D.recs.length ? D.recs.map(function (r) {
        return '<div class="card" style="display:flex;flex-direction:column;gap:6px"><div style="display:flex;justify-content:space-between;gap:8px"><strong>' + esc(r.issue) + '</strong><span class="pill ' + tone[r.status] + '">' + esc(r.status.toUpperCase()) + '</span></div><div style="font-size:14px;color:#4A3B2C">Evidence: ' + esc(r.evidence) + '<br>Likely cause: ' + esc(r.root_cause) + '<br>Action: ' + esc(r.action) + '<br>Owner: ' + esc(r.owner) + ' · Priority: ' + esc(r.priority) + '<br>Expected: ' + esc(r.expected) + ' · KPI: ' + esc(r.kpi) + ' · Review: ' + esc(r.review_date || 'not set') + '</div><div style="display:flex;gap:8px;flex-wrap:wrap">' +
          (r.status === 'proposed' ? '<button class="abtn primary" type="button" data-sg="rec" data-to="approved" data-id="' + r.id + '">APPROVE</button><button class="abtn ghost" type="button" data-sg="rec" data-to="rejected" data-id="' + r.id + '">REJECT</button>' : '') +
          (r.status === 'approved' ? '<button class="abtn" type="button" data-sg="rec" data-to="done" data-id="' + r.id + '">MARK DONE</button>' : '') + '</div></div>';
      }).join('') : '<p>No recommendations yet.</p>');
  }

  function importView() {
    var last = D.days.slice(0, 14).map(function (d) { return '<tr><td style="padding:6px">' + esc(d.day) + '</td><td style="padding:6px;text-align:right">' + fmt(d.total_sales, 'peso') + '</td><td style="padding:6px;text-align:right">' + fmt(d.txns) + '</td></tr>'; }).join('');
    return '<div class="card" style="display:flex;flex-direction:column;gap:10px"><h3 style="margin:0">Load Qashier sales reports</h3><p style="margin:0;font-size:14px;color:#4A3B2C">Choose the daily sales report CSV files (the ones Qashier emails you). You can choose many at once. Cashier names are not saved.</p><input id="sg-files" type="file" accept=".csv,text/csv" multiple><p id="sg-imp" aria-live="polite" style="margin:0;font-weight:700;white-space:pre-line"></p></div>' +
      '<div class="card"><h3 style="margin:0 0 8px">Latest days loaded</h3><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr><th style="text-align:left;padding:6px">Day</th><th style="text-align:right;padding:6px">Total sales</th><th style="text-align:right;padding:6px">Transactions</th></tr></thead><tbody>' + (last || '<tr><td colspan="3" style="padding:6px">Nothing loaded yet.</td></tr>') + '</tbody></table></div></div>';
  }

  function draw() {
    var box = $('sg-box'); if (!box || !D) return;
    var ms = months(); if (!ms.length) ms = [today().slice(0, 7)];
    if (ms.indexOf(month) < 0) month = D.days.length ? D.days[0].day.slice(0, 7) : ms[0];
    var names = [['dash', 'Dashboard'], ['brand', 'Brand'], ['marketing', 'Marketing'], ['sales', 'Sales'], ['recs', 'Recommendations'], ['import', 'Load reports']];
    var head = '<h2 style="font-size:28px;margin:0">Strategy</h2><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' + names.map(function (n) { return '<button class="abtn ' + (view === n[0] ? 'primary' : 'ghost') + '" type="button" data-sg="view" data-id="' + n[0] + '">' + n[1].toUpperCase() + '</button>'; }).join('') +
      '<select id="sg-month" aria-label="Month" style="margin-left:auto;font:inherit;min-height:40px;border-radius:12px;padding:0 10px">' + ms.map(function (m) { return '<option value="' + m + '"' + (m === month ? ' selected' : '') + '>' + monthName(m) + '</option>'; }).join('') + '</select>' +
      (D.settings.blueprint_url && /^https:\/\//.test(D.settings.blueprint_url) ? '<a class="abtn ghost" style="display:inline-flex;align-items:center;text-decoration:none" target="_blank" rel="noopener" href="' + esc(D.settings.blueprint_url) + '">BLUEPRINT</a>' : '') + '</div>';
    box.innerHTML = head + (view === 'dash' ? dash() : view === 'recs' ? recsView() : view === 'import' ? importView() : seatView(view));
  }

  function done(p) {
    return p.then(function (r) { if (r && r.error) throw new Error(r.error.message); return load(); }).then(draw).catch(function (e) { A.toast(e.message || String(e), true); });
  }
  function askNum(msg) {
    var s = window.prompt(msg); if (s == null || s.trim() === '') return null;
    var n = Number(s.replace(/[₱,%\s]/g, ''));
    if (!isFinite(n)) { A.toast('That is not a number.', true); return null; }
    return n;
  }
  function click(e) {
    var b = e.target.closest('[data-sg]'); if (!b) return;
    var act = b.dataset.sg, id = b.dataset.id;
    var k = D.kpis.filter(function (x) { return x.id === id; })[0];
    if (act === 'view') { view = id; draw(); }
    else if (act === 'value') {
      var n = askNum('Result for ' + k.name + ', ' + monthName(month) + ':'); if (n == null) return;
      var note = window.prompt('Where does this number come from?'); if (!note) return A.toast('A source is needed.', true);
      var est = !window.confirm('Is this a measured (actual) result?\nOK = Actual, Cancel = Estimate');
      done(sb.from('strategy_kpi_values').insert({ kpi_id: id, period: month + '-01', value: n, tag: est ? 'Estimate' : 'Actual', note: note }));
    } else if (act === 'target') {
      var t = askNum('New target for ' + k.name + ':'); if (t == null) return;
      done(sb.from('strategy_kpis').update({ previous_target: k.target, target: t, target_status: 'proposed' }).eq('id', id));
    } else if (act === 'approve-target') done(sb.from('strategy_kpis').update({ target_status: 'approved' }).eq('id', id));
    else if (act === 'holder') { var who = window.prompt('Who holds this seat?'); if (who != null) done(sb.from('strategy_seats').update({ holder: who.trim() }).eq('seat', id)); }
    else if (act === 'done-flow') done(sb.from('strategy_workflows').update({ last_done: today() }).eq('code', id));
    else if (act === 'rec') done(sb.from('strategy_recommendations').update({ status: b.dataset.to, decided_at: new Date().toISOString() }).eq('id', id));
    else if (act === 'new-rec') {
      var issue = window.prompt('What is the issue?'); if (!issue) return;
      var seat = (window.prompt('Which seat? brand, marketing or sales') || '').trim().toLowerCase();
      if (['brand', 'marketing', 'sales'].indexOf(seat) < 0) return A.toast('Type brand, marketing or sales.', true);
      done(sb.from('strategy_recommendations').insert({ seat: seat, issue: issue, evidence: window.prompt('Evidence?') || '', action: window.prompt('Proposed action?') || '', owner: window.prompt('Who does it?') || '' }));
    }
  }
  function importFiles(files) {
    var log = [], have = {};
    D.days.forEach(function (d) { have[d.day] = d; });
    var say = function () { var el = $('sg-imp'); if (el) el.textContent = log.join('\n'); };
    return Array.prototype.reduce.call(files, function (chain, f) {
      return chain.then(function () { return f.text(); }).then(function (text) {
        var row = parseQashier(text), old = have[row.day];
        if (old && !window.confirm(row.day + ' is already loaded (' + old.txns + ' transactions). Replace it with this file (' + row.txns + ' transactions)?')) { log.push(row.day + ': kept the earlier one'); say(); return; }
        row.branch = 'Jasaan'; row.file_name = f.name; row.imported_at = new Date().toISOString();
        return sb.from('strategy_pos_days').upsert(row, { onConflict: 'branch,day' }).then(function (r) {
          if (r.error) throw new Error(r.error.message);
          have[row.day] = row; log.push(row.day + ': loaded ' + fmt(row.total_sales, 'peso') + ', ' + row.txns + ' transactions'); say();
        });
      }).catch(function (e) { log.push(f.name + ': NOT loaded. ' + e.message); say(); });
    }, Promise.resolve()).then(load).then(function () { draw(); say(); });
  }
  var wired = false;
  root.TBBStrategy = {
    open: function () {
      A = root.TBBAdmin; sb = A.sb;
      if (!A.isOwner()) return;
      var box = $('sg-box');
      if (!wired) {
        wired = true;
        box.addEventListener('click', click);
        box.addEventListener('change', function (e) {
          if (e.target.id === 'sg-month') { month = e.target.value; draw(); }
          else if (e.target.id === 'sg-files' && e.target.files.length) importFiles(e.target.files);
        });
      }
      if (!D) box.innerHTML = '<p>Loading…</p>';
      load().then(draw).catch(function (e) { box.innerHTML = '<p class="err">Strategy could not load: ' + esc(e.message) + '</p>'; });
    }
  };
})(typeof window !== 'undefined' ? window : this);
