/* The Brew Box back office — Activity log (Owner only).
   Every change a team member makes (yours included): who, when (Manila time), what, and the before/after.
   The database writes these lines itself and only lets the Owner read them; nobody can edit or delete one. */
(function () {
  'use strict';
  var A = null, sb = null, rows = [], people = [], page = 0, PAGE = 150, more = false, busy = false, open = {};
  var TZ = 'Asia/Manila';
  var AREAS = ['Orders', 'Deliveries', 'Customers & points', 'Catering', 'CRM & texts', 'Promos & rewards', 'Help requests', 'Menu & prices', 'Store settings', 'Payments', 'TBB Wallet', 'Team', 'Purchasing', 'Sign-in'];
  var VERB = { added: 'added', edited: 'edited', deleted: 'deleted', signed_in: 'signed in' };
  var TONE = { added: 'ok', edited: 'wait', deleted: 'bad', signed_in: '' };
  var ROLE = { owner: 'Owner', manager: 'Manager', cashier: 'Cashier', marketing: 'Marketing', custom: 'Staff', rider: 'Rider', purchaser: 'Purchaser' };
  var FIELD = { payment_status: 'Payment', status: 'Status', total: 'Total', subtotal: 'Subtotal', archived_at: 'Archived', available: 'On the menu', sizes: 'Sizes & prices',
    price: 'Price', perms: 'Access', active: 'Active', role: 'Role', points: 'Points balance', delta: 'Points', reason: 'Reason', tier: 'Level', notes: 'Notes',
    cancel_reason: 'Cancel reason', voided_at: 'Voided', void_reason: 'Void reason', voided_by_name: 'Voided by', voided_by: 'Voided by (id)', tin: 'TIN', vat_mode: 'VAT status', slip_title: 'Slip title', slip_note: 'Slip note', paper_mm: 'Paper width', cancelled_by: 'Cancelled by', rider_id: 'Rider', ordering_open: 'Taking orders', quote_amount: 'Quote (₱)', staff_note: 'Staff note',
    is_test: 'Test order', items: 'Items', delivery_fee: 'Delivery fee', body: 'Message', name: 'Name', phone: 'Phone', email: 'Email' };
  function $(id) { return document.getElementById(id); }
  function esc(s) { return A.esc(s == null ? '' : String(s)); }
  function dayKey(iso) { return new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ }); }
  function dayName(iso) { return new Date(iso).toLocaleDateString('en-PH', { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); }
  function time(iso) { return new Date(iso).toLocaleTimeString('en-PH', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }); }
  function stamp(iso) { return new Date(iso).toLocaleString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function manilaDate(offsetDays) { var d = new Date(Date.now() + offsetDays * 864e5); return d.toLocaleDateString('en-CA', { timeZone: TZ }); }
  function label(k) { return FIELD[k] || (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ').replace(/ at$/, ''); }
  function val(v, k) {
    if (v === null || v === undefined || v === '') return '<span style="color:#8A7A66">(empty)</span>';
    if (v === true) return 'Yes'; if (v === false) return 'No';
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return esc(stamp(v));
    if (typeof v === 'object') { var s = JSON.stringify(v); return '<span title="' + esc(s) + '">' + esc(s.length > 220 ? s.slice(0, 220) + '…' : s) + '</span>'; }
    if (typeof v === 'number' && /total|price|fee|amount|cost|quote/.test(k || '')) return '₱' + v.toLocaleString('en-PH');
    return esc(v);
  }
  function device(ua) {
    if (!ua) return '';
    var os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android phone' : /Windows/.test(ua) ? 'Windows computer' : /Mac OS/.test(ua) ? 'Mac' : 'device';
    var br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox/.test(ua) ? 'Firefox' : '';
    return os + (br ? ' · ' + br : '');
  }

  function shell() {
    var box = $('al-box'); if (!box || box.dataset.ready) return; box.dataset.ready = '1';
    $('al-from').value = manilaDate(-6); $('al-to').value = manilaDate(0);
    $('al-area').innerHTML = '<option value="">All areas</option>' + AREAS.map(function (a) { return '<option>' + esc(a) + '</option>'; }).join('');
    ['al-who', 'al-area', 'al-action', 'al-from', 'al-to', 'al-auto'].forEach(function (id) { $(id).addEventListener('change', function () { load(true); }); });
    var t = null; $('al-q').addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { load(true); }, 400); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-al-range]'), function (b) {
      b.addEventListener('click', function () { var n = Number(b.dataset.alRange); $('al-from').value = manilaDate(-(n - 1)); $('al-to').value = manilaDate(0); load(true); });
    });
    $('al-more').addEventListener('click', function () { load(false); });
    $('al-csv').addEventListener('click', csv);
    $('al-list').addEventListener('click', function (e) { var b = e.target.closest('[data-al-open]'); if (!b) return; var id = b.dataset.alOpen; open[id] = !open[id]; draw(); });
  }
  function loadPeople() {
    return sb.from('admins').select('user_id, name, email, role, active').order('created_at').then(function (r) {
      people = r.data || [];
      var cur = $('al-who').value;
      $('al-who').innerHTML = '<option value="">Everyone</option>' + people.map(function (p) { return '<option value="' + esc(p.user_id) + '">' + esc((p.name || p.email) + ' · ' + (ROLE[p.role] || 'Staff') + (p.active === false ? ' (no access now)' : '')) + '</option>'; }).join('');
      $('al-who').value = cur;
    });
  }
  function query() {
    var from = $('al-from').value, to = $('al-to').value;
    var q = sb.from('activity_log').select('id, at, actor_id, actor_name, actor_role, action, area, thing, record_label, changes, snapshot, auto, via, device, ip');
    if (from) q = q.gte('at', from + 'T00:00:00+08:00');
    if (to) q = q.lt('at', new Date(new Date(to + 'T00:00:00+08:00').getTime() + 864e5).toISOString());
    if ($('al-who').value) q = q.eq('actor_id', $('al-who').value);
    if ($('al-area').value) q = q.eq('area', $('al-area').value);
    if ($('al-action').value) q = q.eq('action', $('al-action').value);
    if (!$('al-auto').checked) q = q.eq('auto', false);
    var s = $('al-q').value.trim().toLowerCase().replace(/[%_*,()\\]/g, ' ').replace(/\s+/g, ' ').trim();
    if (s) q = q.ilike('search', '%' + s + '%');
    return q;
  }
  function load(reset) {
    if (busy) return; busy = true;
    if (reset) { page = 0; rows = []; $('al-list').innerHTML = '<p style="color:#6B5A45">Loading…</p>'; }
    query().order('at', { ascending: false }).order('id', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1).then(function (r) {
      busy = false;
      if (r.error) { $('al-list').innerHTML = '<p class="err">' + esc(r.error.message) + '</p>'; return; }
      rows = rows.concat(r.data || []); more = (r.data || []).length === PAGE; page++;
      draw();
    }, function (e) { busy = false; A.toast(String(e && e.message || e), true); });
  }
  function sentence(x) {
    if (x.action === 'signed_in') return '<strong>' + esc(x.actor_name) + '</strong> signed in' + (x.device ? ' on ' + esc(device(x.device)) : '') + (x.ip ? ' <span style="color:#8A7A66">(IP ' + esc(x.ip) + ')</span>' : '');
    var keys = x.changes ? Object.keys(x.changes) : [];
    var what = x.action === 'edited' && keys.length ? ' <span style="color:#6B5A45">· ' + esc(keys.slice(0, 4).map(label).join(', ') + (keys.length > 4 ? ' +' + (keys.length - 4) + ' more' : '')) + '</span>' : '';
    return '<strong>' + esc(x.actor_name) + '</strong> ' + VERB[x.action] + ' ' + esc(x.thing || 'a record') + (x.record_label ? ' <strong>' + esc(x.record_label) + '</strong>' : '') + what;
  }
  function detail(x) {
    if (x.action === 'edited' && x.changes) {
      return '<table style="width:100%;border-collapse:collapse;font-size:13.5px;margin-top:8px"><thead><tr style="text-align:left;color:#6B5A45"><th style="padding:4px 8px 4px 0">What</th><th style="padding:4px 8px">Before</th><th style="padding:4px 0 4px 8px">After</th></tr></thead><tbody>' +
        Object.keys(x.changes).map(function (k) { var c = x.changes[k] || {}; return '<tr style="border-top:1px solid #EFE6D3;vertical-align:top"><td style="padding:6px 8px 6px 0;font-weight:700">' + esc(label(k)) + '</td><td style="padding:6px 8px;color:#8A2A14;word-break:break-word">' + val(c.from, k) + '</td><td style="padding:6px 0 6px 8px;color:#2F4D18;word-break:break-word">' + val(c.to, k) + '</td></tr>'; }).join('') + '</tbody></table>';
    }
    if (x.snapshot) {
      var keys = Object.keys(x.snapshot).filter(function (k) { var v = x.snapshot[k]; return v !== null && v !== '' && !(Array.isArray(v) && !v.length); });
      return '<p style="font-size:13px;color:#6B5A45;margin:8px 0 4px">' + (x.action === 'deleted' ? 'The record as it was before it was deleted:' : 'What was added:') + '</p><table style="width:100%;border-collapse:collapse;font-size:13.5px"><tbody>' +
        keys.map(function (k) { return '<tr style="border-top:1px solid #EFE6D3;vertical-align:top"><td style="padding:5px 8px 5px 0;font-weight:700;width:34%">' + esc(label(k)) + '</td><td style="padding:5px 0;word-break:break-word">' + val(x.snapshot[k], k) + '</td></tr>'; }).join('') + '</tbody></table>';
    }
    return '';
  }
  function draw() {
    var list = $('al-list');
    if (!rows.length) { list.innerHTML = '<p style="color:#6B5A45">Nothing in this range yet. Changes show here from the moment the log started (Dec 20, 2026).</p>'; $('al-more').hidden = true; $('al-sum').textContent = ''; return; }
    var who = {}; rows.forEach(function (x) { who[x.actor_name] = (who[x.actor_name] || 0) + 1; });
    $('al-sum').innerHTML = esc(rows.length + (more ? '+' : '') + ' line' + (rows.length === 1 ? '' : 's')) + ' · ' + Object.keys(who).sort(function (a, b) { return who[b] - who[a]; }).map(function (n) { return '<span class="chip">' + esc(n) + ' ' + who[n] + '</span>'; }).join('');
    var out = '', last = '';
    rows.forEach(function (x) {
      var d = dayKey(x.at);
      if (d !== last) { out += '<h3 style="font-size:16px;margin:18px 0 6px">' + esc(dayName(x.at)) + '</h3>'; last = d; }
      var can = x.action !== 'signed_in', isOpen = !!open[x.id];
      out += '<div style="border-top:1px solid #EFE6D3;padding:10px 0;' + (x.auto ? 'opacity:.7' : '') + '">' +
        '<div style="display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap">' +
        '<span style="min-width:68px;font-variant-numeric:tabular-nums;color:#6B5A45;font-size:13.5px;padding-top:2px">' + esc(time(x.at)) + '</span>' +
        '<span style="flex:1;min-width:220px;font-size:14.5px;line-height:1.45">' + sentence(x) +
        '<br><span style="font-size:12px;color:#8A7A66">' + esc((ROLE[x.actor_role] || 'Staff') + ' · ' + x.area + (x.via ? ' · ' + x.via : '') + (x.auto ? ' · automatic, because of their change' : '')) + '</span></span>' +
        '<span class="pill ' + (TONE[x.action] || '') + '">' + esc(VERB[x.action].toUpperCase()) + '</span>' +
        (can ? '<button class="abtn ghost" type="button" data-al-open="' + x.id + '" style="min-height:32px;padding:0 12px">' + (isOpen ? 'HIDE' : 'DETAILS') + '</button>' : '') +
        '</div>' + (isOpen ? '<div style="padding-left:78px">' + detail(x) + '</div>' : '') + '</div>';
    });
    list.innerHTML = out;
    $('al-more').hidden = !more;
  }
  function csv() {
    if (!rows.length) return A.toast('Nothing to download yet.', true);
    var q = function (s) { s = s == null ? '' : String(s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var lines = [['Date and time (Manila)', 'Person', 'Role', 'Action', 'Area', 'What', 'Record', 'Changes', 'Automatic', 'From', 'Device', 'IP'].join(',')];
    rows.forEach(function (x) {
      var ch = x.changes ? Object.keys(x.changes).map(function (k) { var c = x.changes[k] || {}; return label(k) + ': ' + JSON.stringify(c.from) + ' -> ' + JSON.stringify(c.to); }).join('; ') : (x.snapshot ? JSON.stringify(x.snapshot) : '');
      lines.push([stamp(x.at), x.actor_name, ROLE[x.actor_role] || 'Staff', VERB[x.action], x.area, x.thing, x.record_label, ch, x.auto ? 'yes' : '', x.via, device(x.device), x.ip].map(q).join(','));
    });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv' }));
    a.download = 'activity-log-' + $('al-from').value + '-to-' + $('al-to').value + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }
  window.TBBActivity = {
    open: function () {
      A = window.TBBAdmin; sb = A.sb;
      if (!A.isOwner()) return;
      shell(); loadPeople().then(function () { load(true); });
    }
  };
})();
