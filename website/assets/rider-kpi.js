/* The Brew Box back office — Rider performance (Deliveries tab).
   Every delivery is timed from "Start delivery" to "Arrived" (or "Delivered" if Arrived was skipped) and judged against the
   travel time Google Maps gave for store -> customer when the rider left. The record lives in delivery_kpi (staff only).
   Customers never see any of this: they only see the rider's first name, photo, stars and kind words. */
(function () {
  'use strict';
  var A = null, days = 30, data = null, openId = null, busy = false;
  var GOOD = '#3F8A2C', LATE = '#B23A2A', INK = '#4A3B2C', MUTED = '#6B5A45', GRID = '#EFE6D3';
  function $(id) { return document.getElementById(id); }
  function esc(s) { return A.esc(s); }
  function minTxt(sec) { return sec == null ? '—' : Math.max(0, Math.round(sec / 60)) + ' min'; }
  function overTxt(sec) {
    if (sec == null) return '—';
    var m = Math.round(Math.abs(sec) / 60);
    if (m === 0) return 'right on time';
    return m + ' min ' + (sec > 0 ? 'late' : 'early');
  }
  function when(iso) { return new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function day(iso) { return new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }); }
  function judged(list) { return list.filter(function (k) { return k.verdict === 'on_time' || k.verdict === 'late'; }); }

  // the automatic judgement on a rider's record
  function grade(rows) {
    var j = judged(rows);
    if (j.length < 3) return { label: 'Not enough deliveries yet', tone: '', pct: j.length ? pct(j) : null };
    var p = pct(j);
    if (p >= 95) return { label: '✓ Excellent', tone: 'ok', pct: p };
    if (p >= 85) return { label: '✓ Good', tone: 'ok', pct: p };
    if (p >= 70) return { label: '! Needs attention', tone: 'wait', pct: p };
    return { label: '✕ Often late', tone: 'bad', pct: p };
  }
  function pct(j) { return j.length ? Math.round(j.filter(function (k) { return k.verdict === 'on_time'; }).length / j.length * 100) : null; }
  function avgOver(j) { var x = j.filter(function (k) { return k.over_sec != null; }); return x.length ? x.reduce(function (t, k) { return t + k.over_sec; }, 0) / x.length : null; }
  function stars(rs) { return rs.length ? Math.round(rs.reduce(function (t, r) { return t + r.stars; }, 0) / rs.length * 10) / 10 : null; }

  function load() {
    A = window.TBBAdmin;
    var box = $('rk'); if (!box || !A) return;
    box.hidden = !A.can('orders'); if (box.hidden) return;
    if (busy) return; busy = true;
    var since = new Date(Date.now() - days * 864e5).toISOString();
    Promise.all([
      A.sb.from('delivery_kpi').select('order_id,rider_id,out_at,est_sec,est_m,est_source,grace_sec,arrived_at,actual_sec,over_sec,verdict,orders(ref)').eq('void', false).gte('out_at', since).order('out_at', { ascending: false }).limit(3000),
      A.sb.from('delivery_ratings').select('order_id,rider_id,stars,comment,created_at,hidden').order('created_at', { ascending: false }).limit(3000),
      A.sb.from('store_settings').select('kpi_grace_min,kpi_fallback_kmh').eq('id', 1).maybeSingle(),
      A.reloadRiders()
    ]).then(function (r) {
      busy = false;
      if (r[0].error) { $('rk-body').innerHTML = '<p style="color:#8A2A14">Rider performance isn’t switched on yet. (' + esc(r[0].error.message) + ')</p>'; return; }
      data = { kpi: r[0].data || [], rates: r[1].data || [], set: r[2].data || {}, since: since };
      draw();
    }).catch(function () { busy = false; });
  }

  function tiles(rows, rates) {
    var j = judged(rows), p = pct(j), o = avgOver(j), s = stars(rates), going = rows.filter(function (k) { return !k.arrived_at; }).length;
    function t(label, val, sub) { return '<div class="card" style="padding:14px 16px;box-shadow:inset 0 0 0 1px #EFE6D3"><div style="font-size:12px;font-weight:700;color:' + MUTED + ';letter-spacing:.06em">' + label + '</div><div style="font:600 28px Fraunces,Georgia,serif;color:#182D09">' + val + '</div>' + (sub ? '<div style="font-size:12.5px;color:' + MUTED + '">' + sub + '</div>' : '') + '</div>'; }
    return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px">' +
      t('ON TIME', p == null ? '—' : p + '%', j.length ? j.filter(function (k) { return k.verdict === 'on_time'; }).length + ' of ' + j.length + ' deliveries' : 'No timed deliveries yet') +
      t('DELIVERIES TIMED', j.length, going ? going + ' on the way now' : 'store → customer') +
      t('AVERAGE VS PROMISE', o == null ? '—' : overTxt(o), 'compared with the promised time') +
      t('CUSTOMER STARS', s == null ? '—' : '★ ' + s.toFixed(1), rates.length ? rates.length + ' rating' + (rates.length === 1 ? '' : 's') : 'No ratings yet') + '</div>';
  }

  // stacked bars: on-time (bottom) and late (top) deliveries per day, or per week for 90 days
  function teamChart(rows) {
    var j = judged(rows); if (!j.length) return '<p style="color:' + MUTED + '">The chart fills in as riders finish deliveries.</p>';
    var weekly = days > 30, n = weekly ? Math.ceil(days / 7) : days, start = new Date(); start.setHours(0, 0, 0, 0);
    start = new Date(start.getTime() - (weekly ? (n * 7 - 1) : (n - 1)) * 864e5);
    var b = []; for (var i = 0; i < n; i++) b.push({ d: new Date(start.getTime() + i * (weekly ? 7 : 1) * 864e5), on: 0, late: 0 });
    j.forEach(function (k) { var i = Math.floor((new Date(k.out_at) - start) / ((weekly ? 7 : 1) * 864e5)); if (b[i]) b[i][k.verdict === 'on_time' ? 'on' : 'late']++; });
    var max = Math.max(1, Math.max.apply(null, b.map(function (x) { return x.on + x.late; })));
    var W = 720, H = 200, L = 30, B = 22, T = 8, pw = W - L - 6, ph = H - B - T, bw = Math.max(4, Math.min(28, pw / n - 4)), step = pw / n;
    var ticks = max <= 4 ? max : 4, svg = '';
    for (var g = 0; g <= ticks; g++) { var v = Math.round(max * g / ticks), y = T + ph - ph * v / max; svg += '<line x1="' + L + '" x2="' + (W - 6) + '" y1="' + y + '" y2="' + y + '" stroke="' + GRID + '" stroke-width="1"/><text x="' + (L - 6) + '" y="' + (y + 4) + '" text-anchor="end" font-size="11" fill="' + MUTED + '">' + v + '</text>'; }
    b.forEach(function (x, i) {
      var cx = L + i * step + (step - bw) / 2, hOn = ph * x.on / max, hLate = ph * x.late / max, base = T + ph;
      var lab = (weekly ? 'Week of ' : '') + x.d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) + ': ' + x.on + ' on time, ' + x.late + ' late';
      svg += '<g><title>' + esc(lab) + '</title><rect x="' + (cx - 2) + '" y="' + T + '" width="' + (bw + 4) + '" height="' + ph + '" fill="transparent"/>';
      if (x.on) svg += '<rect x="' + cx + '" y="' + (base - hOn) + '" width="' + bw + '" height="' + hOn + '" rx="' + Math.min(4, bw / 2) + '" fill="' + GOOD + '"/>';
      if (x.late) svg += '<rect x="' + cx + '" y="' + (base - hOn - hLate - (x.on ? 2 : 0)) + '" width="' + bw + '" height="' + hLate + '" rx="' + Math.min(4, bw / 2) + '" fill="' + LATE + '"/>';
      svg += '</g>';
      var every = Math.ceil(n / 8); if (i % every === 0 && (i === n - 1 || n - 1 - i >= every / 2) || i === n - 1) svg += '<text x="' + (cx + bw / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="' + MUTED + '">' + x.d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) + '</text>';
    });
    return legend() + '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="On-time and late deliveries ' + (weekly ? 'per week' : 'per day') + ' for all riders" style="display:block;max-height:240px">' + svg + '</svg>';
  }
  function legend(extra) {
    function k(c, t) { return '<span style="display:inline-flex;gap:6px;align-items:center"><i style="width:12px;height:12px;border-radius:3px;background:' + c + ';display:inline-block"></i>' + t + '</span>'; }
    return '<div style="display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;color:' + INK + ';font-weight:700">' + k(GOOD, '✓ On time') + k(LATE, '✕ Late') + (extra || '') + '</div>';
  }

  // one rider: each delivery's real minutes (bar) against the promised minutes (tick)
  function riderChart(rows) {
    var j = judged(rows).slice(0, 30).reverse(); if (!j.length) return '<p style="color:' + MUTED + '">No timed deliveries in this period yet.</p>';
    var max = Math.max.apply(null, j.map(function (k) { return Math.max(k.actual_sec || 0, (k.est_sec || 0) + (k.grace_sec || 0)); })) / 60;
    max = Math.max(5, Math.ceil(max / 5) * 5);
    var W = 720, H = 220, L = 34, B = 22, T = 20, pw = W - L - 6, ph = H - B - T, n = j.length, step = pw / Math.max(n, 8), bw = Math.max(6, Math.min(26, step - 6)), svg = '';
    var tick = max <= 20 ? 5 : max <= 60 ? 10 : 20; max = Math.ceil(max / tick) * tick;
    for (var v = 0; v <= max; v += tick) { var y = T + ph - ph * v / max; svg += '<line x1="' + L + '" x2="' + (W - 6) + '" y1="' + y + '" y2="' + y + '" stroke="' + GRID + '"/><text x="' + (L - 6) + '" y="' + (y + 4) + '" text-anchor="end" font-size="11" fill="' + MUTED + '">' + v + '</text>'; }
    svg += '<text x="' + (L - 6) + '" y="10" text-anchor="end" font-size="11" fill="' + MUTED + '">min</text>';
    j.forEach(function (k, i) {
      var cx = L + i * step + (step - bw) / 2, h = ph * Math.min(max, k.actual_sec / 60) / max, base = T + ph, prom = (k.est_sec + (k.grace_sec || 0)) / 60, py = base - ph * Math.min(max, prom) / max;
      var lab = ((k.orders && k.orders.ref) || '') + ' · ' + when(k.out_at) + ' · took ' + minTxt(k.actual_sec) + ', promised ' + Math.round(prom) + ' min · ' + overTxt(k.over_sec);
      svg += '<g><title>' + esc(lab) + '</title><rect x="' + (cx - 3) + '" y="' + T + '" width="' + (bw + 6) + '" height="' + ph + '" fill="transparent"/>' +
        '<rect x="' + cx + '" y="' + (base - h) + '" width="' + bw + '" height="' + Math.max(1, h) + '" rx="' + Math.min(4, bw / 2) + '" fill="' + (k.verdict === 'on_time' ? GOOD : LATE) + '"/>' +
        '<line x1="' + (cx - 3) + '" x2="' + (cx + bw + 3) + '" y1="' + py + '" y2="' + py + '" stroke="#182D09" stroke-width="2" stroke-linecap="round"/></g>';
    });
    svg += '<text x="' + L + '" y="' + (H - 6) + '" font-size="11" fill="' + MUTED + '">' + esc(day(j[0].out_at)) + '</text><text x="' + (L + (n - 1) * step + step / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="' + MUTED + '">' + esc(day(j[n - 1].out_at)) + '</text>';
    return legend('<span style="display:inline-flex;gap:6px;align-items:center"><i style="width:14px;height:2px;background:#182D09;display:inline-block"></i>Promised time</span>') +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Minutes taken per delivery against the promised time, last ' + n + ' deliveries" style="display:block;max-height:250px">' + svg + '</svg>';
  }

  function draw() {
    if (!data) return;
    var riders = A.riders() || [];
    var rRates = data.rates.filter(function (r) { return r.created_at >= data.since; });
    var head = '<div role="group" aria-label="Period" style="display:flex;gap:6px;flex-wrap:wrap">' + [7, 30, 90].map(function (d) { return '<button type="button" class="abtn' + (d === days ? ' primary' : ' ghost') + '" data-rkd="' + d + '" aria-pressed="' + (d === days) + '">' + d + ' DAYS</button>'; }).join('') + '</div>';
    var src = { google: 0, store_estimate: 0 }; data.kpi.forEach(function (k) { if (src[k.est_source] != null) src[k.est_source]++; });
    var list = riders.map(function (r) {
      var rows = data.kpi.filter(function (k) { return k.rider_id === r.id; }), j = judged(rows), g = grade(rows), o = avgOver(j);
      var rs = data.rates.filter(function (x) { return x.rider_id === r.id; }), s = stars(rs);
      return { r: r, rows: rows, j: j, g: g, o: o, s: s, rs: rs };
    }).sort(function (a, b) { return b.j.length - a.j.length; });
    var html = '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">' + head +
      '<span style="font-size:12.5px;color:' + MUTED + '">Promised times: ' + src.google + ' from Google Maps · ' + src.store_estimate + ' store estimate' + (src.google ? '' : ' (Google Maps isn’t connected yet)') + '</span></div>' +
      tiles(data.kpi, rRates) +
      '<div style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:19px">All riders</h3>' + teamChart(data.kpi) + '</div>' +
      '<div style="display:flex;flex-direction:column;gap:4px"><h3 style="font-size:19px">Each rider</h3>' + (list.length ? list.map(function (x) {
        var p = x.g.pct;
        return '<button type="button" data-rko="' + esc(x.r.id) + '" style="all:unset;cursor:pointer;display:flex;gap:12px;align-items:center;padding:12px 6px;border-top:1px solid ' + GRID + ';flex-wrap:wrap" aria-label="Open ' + esc(x.r.name) + '’s profile">' +
          '<img src="' + esc(x.r.photo || 'assets/img/icon-192.png') + '" alt="" width="48" height="48" style="width:48px;height:48px;border-radius:50%;object-fit:cover;background:#E8DFC9;flex:none">' +
          '<span style="flex:1;min-width:160px;display:flex;flex-direction:column;gap:4px"><strong style="font-size:15.5px">' + esc(x.r.name) + '</strong>' +
          '<span style="height:8px;border-radius:999px;background:' + (x.j.length ? LATE : GRID) + ';overflow:hidden;display:block;max-width:260px" aria-hidden="true"><i style="display:block;height:100%;width:' + (p || 0) + '%;background:' + GOOD + ';border-right:' + (p && p < 100 ? '2px solid #fff' : '0') + '"></i></span>' +
          '<span style="font-size:12.5px;color:' + MUTED + '">' + (x.j.length ? p + '% on time · ' + x.j.length + ' deliver' + (x.j.length === 1 ? 'y' : 'ies') + ' · average ' + overTxt(x.o) : 'No timed deliveries in this period') + '</span></span>' +
          '<span style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><span class="pill ' + x.g.tone + '">' + esc(x.g.label).toUpperCase() + '</span><span class="pill">' + (x.s == null ? 'NO STARS YET' : '★ ' + x.s.toFixed(1) + ' (' + x.rs.length + ')') + '</span><span aria-hidden="true" style="color:' + MUTED + '">›</span></span></button>';
      }).join('') : '<p style="color:' + MUTED + '">No riders yet. Add one in the Team tab (role: Rider).</p>') + '</div>' +
      (A.can('store') ? '<details style="border-top:1px solid ' + GRID + ';padding-top:12px"><summary style="cursor:pointer;font-weight:800">How lateness is judged</summary><div style="display:flex;flex-direction:column;gap:10px;padding-top:10px;font-size:14px">' +
        '<p style="color:' + INK + '">The promise is the Google Maps driving time (with live traffic) from the store to the customer’s pin, taken when the rider taps Start delivery. The clock stops when the rider taps I’ve Arrived (or Delivered). Arriving after the promise plus the grace minutes counts as late. Until Google Maps is connected, the promise uses the checkout road distance at the speed below.</p>' +
        '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end"><div class="field" style="max-width:200px"><label for="rk-grace">Grace minutes (0 = strict)</label><input id="rk-grace" type="number" min="0" max="30" step="1" inputmode="numeric" value="' + (data.set.kpi_grace_min != null ? data.set.kpi_grace_min : 0) + '"></div>' +
        '<div class="field" style="max-width:220px"><label for="rk-kmh">Store estimate speed (km/h)</label><input id="rk-kmh" type="number" min="5" max="80" step="1" inputmode="numeric" value="' + (data.set.kpi_fallback_kmh || 25) + '"></div>' +
        '<button type="button" class="abtn primary" id="rk-save">SAVE</button></div><p style="font-size:12.5px;color:' + MUTED + '">Changes apply to deliveries that start after you save. Past records keep the promise they were given.</p></div></details>' : '');
    $('rk-body').innerHTML = html;
    Array.prototype.forEach.call($('rk-body').querySelectorAll('[data-rkd]'), function (b) { b.onclick = function () { days = +b.dataset.rkd; load(); }; });
    Array.prototype.forEach.call($('rk-body').querySelectorAll('[data-rko]'), function (b) { b.onclick = function () { profile(b.dataset.rko, true); }; });
    var sv = $('rk-save'); if (sv) sv.onclick = saveSettings;
    if (openId) profile(openId, false);
  }

  function saveSettings() {
    var g = parseInt($('rk-grace').value, 10), k = parseInt($('rk-kmh').value, 10);
    if (!(g >= 0 && g <= 30)) return A.toast('Grace minutes should be 0 to 30.', true);
    if (!(k >= 5 && k <= 80)) return A.toast('Speed should be 5 to 80 km/h.', true);
    A.sb.from('store_settings').update({ kpi_grace_min: g, kpi_fallback_kmh: k }).eq('id', 1).select().single().then(function (r) {
      if (r.error) return A.toast(r.error.message.replace(/^.*?: /, ''), true);
      data.set = r.data; A.toast('Saved. New deliveries use these rules.');
    });
  }

  function profile(id, scroll) {
    var r = (A.riders() || []).filter(function (x) { return x.id === id; })[0], box = $('rk-prof'); if (!r || !box) return;
    openId = id;
    var rows = data.kpi.filter(function (k) { return k.rider_id === id; }), g = grade(rows), rs = data.rates.filter(function (x) { return x.rider_id === id; });
    var owner = A.isOwner(), comments = rs.filter(function (x) { return x.comment; });
    var moto = [r.model || r.vehicle, r.color, r.plate ? 'Plate ' + r.plate : null].filter(Boolean).join(' · ');
    box.innerHTML =
      '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">' +
        '<div style="display:flex;gap:16px;align-items:center"><img id="rp-img" src="' + esc(r.photo || 'assets/img/icon-192.png') + '" alt="Photo of ' + esc(r.name) + '" width="88" height="88" style="width:88px;height:88px;border-radius:50%;object-fit:cover;background:#E8DFC9;box-shadow:0 0 0 3px #D9BF8F">' +
        '<div style="display:flex;flex-direction:column;gap:4px"><h2 style="font-size:26px">' + esc(r.name) + '</h2><span style="font-size:13.5px;color:' + INK + '">' + esc(moto || 'No motorcycle details yet') + '</span>' +
        '<span style="font-size:13px;color:' + MUTED + '">' + (r.since ? 'Rider since ' + esc(new Date(r.since).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })) + ' · ' : '') + (r.phone ? '☎ ' + esc(r.phone) : '') + '</span>' +
        '<span style="display:flex;gap:6px;flex-wrap:wrap"><span class="pill ' + g.tone + '">' + esc(g.label).toUpperCase() + '</span>' + (r.active ? '' : '<span class="pill bad">SWITCHED OFF</span>') + '</span></div></div>' +
        '<button type="button" class="abtn ghost" id="rp-x">CLOSE</button></div>' +
      (owner ? '<details><summary style="cursor:pointer;font-weight:800">Edit profile and photo</summary><form id="rp-form" style="display:flex;flex-direction:column;gap:12px;padding-top:12px">' +
        '<div class="field"><label for="rp-photo">Profile photo (customers see this when ' + esc(String(r.name).split(' ')[0]) + ' brings their order)</label><input id="rp-photo" type="file" accept="image/jpeg,image/png,image/webp"></div>' +
        '<div class="grid2"><div class="field"><label for="rp-phone">Mobile number</label><input id="rp-phone" inputmode="tel" maxlength="16" value="' + esc(r.phone || '') + '"></div>' +
        '<div class="field"><label for="rp-model">Motorcycle model</label><input id="rp-model" maxlength="60" value="' + esc(r.model || '') + '"></div>' +
        '<div class="field"><label for="rp-color">Motorcycle color</label><input id="rp-color" maxlength="30" value="' + esc(r.color || '') + '"></div>' +
        '<div class="field"><label for="rp-plate">Plate number</label><input id="rp-plate" maxlength="15" value="' + esc(r.plate || '') + '"></div></div>' +
        '<div class="field"><label for="rp-note">Private note (back office only, e.g. license expiry, areas they know)</label><textarea id="rp-note" rows="2" maxlength="300">' + esc(r.note || '') + '</textarea></div>' +
        '<div><button type="submit" class="abtn primary">SAVE PROFILE</button></div></form></details>' : '') +
      tiles(rows, rs.filter(function (x) { return x.created_at >= data.since; })) +
      '<div id="rp-pay"></div>' +
      '<div style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:19px">Each delivery against its promise</h3>' + riderChart(rows) + '</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:19px">Delivery record</h3>' + record(rows) + '</div>' +
      '<div style="display:flex;flex-direction:column;gap:8px"><h3 style="font-size:19px">What customers said</h3><p style="font-size:12.5px;color:' + MUTED + '">Customers see the 4 and 5-star comments on their delivery page, with no names. Hide a comment if it’s unfair or rude; its stars still count.</p>' +
        (comments.length ? comments.slice(0, 40).map(function (c) {
          return '<div style="display:flex;justify-content:space-between;gap:10px;padding:10px 0;border-top:1px solid ' + GRID + ';flex-wrap:wrap' + (c.hidden ? ';opacity:.55' : '') + '"><span style="flex:1;min-width:200px"><span style="color:#8A5A00;font-weight:700">' + '★'.repeat(c.stars) + '☆'.repeat(5 - c.stars) + '</span> <span style="font-size:12.5px;color:' + MUTED + '">' + esc(day(c.created_at)) + (c.hidden ? ' · hidden from customers' : c.stars >= 4 ? ' · shown to customers' : ' · office only') + '</span><br>' + esc(c.comment) + '</span>' +
            (owner ? '<button type="button" class="abtn ghost" data-rph="' + esc(c.order_id) + '" data-hide="' + (!c.hidden) + '">' + (c.hidden ? 'SHOW AGAIN' : 'HIDE') + '</button>' : '') + '</div>';
        }).join('') : '<p style="color:' + MUTED + '">No comments yet.</p>') + '</div>';
    box.hidden = false;
    $('rp-x').onclick = function () { box.hidden = true; openId = null; };
    Array.prototype.forEach.call(box.querySelectorAll('[data-rph]'), function (b) {
      b.onclick = function () { b.disabled = true; A.api('team_review_hide', { order_id: b.dataset.rph, hidden: b.dataset.hide === 'true' }).then(function (j) { if (j.error) { b.disabled = false; return A.toast(j.error, true); } data.rates.forEach(function (x) { if (x.order_id === b.dataset.rph) x.hidden = b.dataset.hide === 'true'; }); profile(id, false); }); };
    });
    var f = $('rp-form'); if (f) f.onsubmit = function (e) { e.preventDefault(); saveProfile(r); };
    var ph = $('rp-photo'); if (ph) ph.onchange = function () { if (ph.files[0]) uploadPhoto(r, ph.files[0]); };
    if (window.TBBRiderPay) TBBRiderPay.profile(id, $('rp-pay')); // pay, cash-outs and messages for this rider
    if (scroll) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function record(rows) {
    if (!rows.length) return '<p style="color:' + MUTED + '">No deliveries in this period.</p>';
    var tone = { on_time: ['ok', '✓ ON TIME'], late: ['bad', '✕ LATE'], no_estimate: ['', 'NO PIN · NOT JUDGED'] };
    return '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13.5px;min-width:620px"><thead><tr style="text-align:left;color:' + MUTED + ';font-size:12px;letter-spacing:.04em">' +
      '<th style="padding:6px 8px">LEFT STORE</th><th style="padding:6px 8px">ORDER</th><th style="padding:6px 8px">DISTANCE</th><th style="padding:6px 8px">PROMISED</th><th style="padding:6px 8px">TOOK</th><th style="padding:6px 8px">RESULT</th></tr></thead><tbody>' +
      rows.slice(0, 150).map(function (k) {
        var t = k.arrived_at ? (tone[k.verdict] || ['', '—']) : ['wait', 'ON THE WAY'];
        var prom = k.est_sec ? Math.round((k.est_sec + (k.grace_sec || 0)) / 60) + ' min <span style="font-size:11.5px;color:' + MUTED + '">' + (k.est_source === 'google' ? 'Google Maps' : 'store estimate') + (k.grace_sec ? ' + ' + Math.round(k.grace_sec / 60) + ' grace' : '') + '</span>' : '—';
        return '<tr style="border-top:1px solid ' + GRID + '"><td style="padding:8px">' + esc(when(k.out_at)) + '</td><td style="padding:8px">' + esc((k.orders && k.orders.ref) || '') + '</td><td style="padding:8px">' + (k.est_m != null ? (k.est_m / 1000).toFixed(1) + ' km' : '—') + '</td>' +
          '<td style="padding:8px">' + prom + '</td><td style="padding:8px">' + (k.actual_sec != null ? minTxt(k.actual_sec) : '—') + '</td><td style="padding:8px"><span class="pill ' + t[0] + '">' + t[1] + '</span>' + (k.verdict === 'late' || k.verdict === 'on_time' ? ' <span style="font-size:12px;color:' + MUTED + '">' + overTxt(k.over_sec) + '</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function saveProfile(r) {
    A.api('team_update', { user_id: r.id, phone: $('rp-phone').value, vehicle_model: $('rp-model').value, vehicle_color: $('rp-color').value, plate_no: $('rp-plate').value, rider_note: $('rp-note').value }).then(function (j) {
      if (j.error) return A.toast(j.error, true);
      A.toast('Profile saved.'); A.reloadRiders().then(draw);
    });
  }

  // shrink the photo on the phone first (max 640 px), then upload
  function uploadPhoto(r, file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return A.toast('Please choose a JPG, PNG or WebP photo.', true);
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var s = Math.min(1, 640 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      A.toast('Uploading the photo…');
      A.api('team_photo', { user_id: r.id, image: c.toDataURL('image/jpeg', 0.85) }).then(function (j) {
        if (j.error) return A.toast(j.error, true);
        A.toast('Photo saved ✓'); A.reloadRiders().then(draw);
      }).catch(function () { A.toast('No connection. Try again.', true); });
    };
    img.onerror = function () { A.toast('That file isn’t a photo we can read.', true); };
    img.src = url;
  }

  window.TBBRiderKpi = { load: load };
})();
