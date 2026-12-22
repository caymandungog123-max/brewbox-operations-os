/* The Brew Box — rider app: "From the store" messages and "My delivery pay".
   Pay: each delivery earns a share of the delivery fee the customer paid. It waits until its release time, then the store
   pays it out in cash (the rider signs here or on the store's screen) or by GCash (reference no. + receipt shown here). */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var R = null, sig = {}, busy = false, readSent = {}, showAll = false;
  function esc(s) { return R.esc(s); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  function when(iso) { return new Date(iso).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function day(iso) { return new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }); }
  function hourTxt(t) { var p = String(t || '13:00').split(':'), h = +p[0], m = p[1]; return (h % 12 || 12) + ':' + m + (h < 12 ? ' AM' : ' PM'); }
  var KIND = { announcement: ['📣', 'ANNOUNCEMENT', '#FFF1C9', '#7A5200'], memo: ['📄', 'MEMO', '#FDE1DE', '#A3341C'], update: ['🆕', 'UPDATE', '#E4F2DC', '#2B6A1F'] };

  function badge(id, n) { var b = $(id); if (!b) return; b.hidden = !n; b.textContent = n > 9 ? '9+' : n; }

  /* ---------- messages ---------- */
  function inbox() {
    return R.api('inbox').then(function (r) {
      var box = $('inbox-card'); if (!box || r.error) return;
      var list = r.messages || [];
      badge('bell-n', list.filter(function (m) { return (!m.read && !readSent[m.id]) || (m.needs_ack && !m.ack_at); }).length);
      box.hidden = false;
      if (!list.length) { box.innerHTML = '<p style="text-align:center;color:#6B5A45;padding:18px 0">No updates from the store yet.</p>'; return; }
      var shown = showAll ? list : list.filter(function (m, i) { return i < 3 || !m.read || (m.needs_ack && !m.ack_at); });
      box.hidden = false;
      box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><h2 style="font-size:20px">📣 From the store</h2>' +
        (r.unread ? '<span class="pill p-bad">' + r.unread + ' NEW</span>' : '') + '</div>' +
        '<div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">' + shown.map(function (m) {
          var k = KIND[m.kind] || KIND.update;
          return '<article style="border-radius:16px;padding:12px 14px;background:' + (m.read ? '#FBF8F1' : '#FFFFFF') + ';box-shadow:inset 0 0 0 ' + (m.read ? '1px #EFE6D3' : '2px #B5562B') + '">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:11.5px;font-weight:800;letter-spacing:.05em"><span style="background:' + k[2] + ';color:' + k[3] + ';border-radius:999px;padding:2px 9px">' + k[0] + ' ' + k[1] + '</span>' +
            (m.personal ? '<span style="background:#182D09;color:#F5EEDF;border-radius:999px;padding:2px 9px">FOR YOU ONLY</span>' : '') + (!m.read ? '<span style="color:#B5562B">● NEW</span>' : '') +
            '<span style="margin-left:auto;color:#6B5A45;font-weight:600">' + esc(day(m.at)) + '</span></div>' +
            '<h3 style="font-size:17px;margin-top:6px">' + esc(m.title) + '</h3><p style="white-space:pre-wrap;font-size:14.5px;margin-top:4px">' + esc(m.body) + '</p>' +
            (m.from ? '<p style="font-size:12px;color:#6B5A45;margin-top:4px">— ' + esc(/@/.test(m.from) ? 'The Brew Box' : m.from) + '</p>' : '') +
            (m.needs_ack ? (m.ack_at ? '<p style="font-size:13px;color:#2B6A1F;font-weight:700;margin-top:8px">✓ You confirmed you read this on ' + esc(when(m.ack_at)) + '</p>'
              : '<button class="btn b-main" type="button" data-ack="' + m.id + '" style="margin-top:10px;width:100%">I’VE READ THIS ' + (m.kind === 'memo' ? 'MEMO' : 'MESSAGE') + '</button>') : '') +
            '</article>';
        }).join('') + '</div>' +
        (list.length > shown.length ? '<button class="btn b-soft" type="button" id="inbox-more" style="width:100%;margin-top:10px">SHOW OLDER MESSAGES (' + (list.length - shown.length) + ')</button>' : '');
      Array.prototype.forEach.call(box.querySelectorAll('[data-ack]'), function (b) {
        b.onclick = function () { b.disabled = true; R.api('inbox_ack', { id: +b.dataset.ack }).then(function (j) { if (j.error) { b.disabled = false; return R.toast(j.error, true); } R.toast('Thank you ✓'); inbox(); }); };
      });
      var more = $('inbox-more'); if (more) more.onclick = function () { showAll = true; inbox(); };
      // seen = read (memos still need the button)
      var seeing = R.panel() === 'inbox' && !document.hidden; // only counts as read once the bell is opened
      var unread = !seeing ? [] : shown.filter(function (m) { return !m.read && !readSent[m.id]; }).map(function (m) { readSent[m.id] = 1; return m.id; });
      if (unread.length) R.api('inbox_read', { ids: unread }).then(function () { badge('bell-n', list.filter(function (m) { return (!m.read && !readSent[m.id]) || (m.needs_ack && !m.ack_at); }).length); });
    }).catch(function () {});
  }

  /* ---------- my pay ---------- */
  function pay() {
    return R.api('pay').then(function (r) {
      var box = $('pay-card'); if (!box || r.error) return;
      var rule = r.rule || {}, toSign = (r.payouts || []).filter(function (p) { return p.status === 'awaiting_signature'; }), done = (r.payouts || []).filter(function (p) { return p.status === 'paid'; });
      var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      var relTxt = rule.mode === 'weekly'
        ? 'Pay day is every <b>' + DAYS[rule.weekday] + ' at ' + hourTxt(rule.time) + '</b>. Deliveries from ' + DAYS[rule.weekday] + ' to ' + DAYS[(rule.weekday + 6) % 7] + ' are paid on the next ' + DAYS[rule.weekday] + '.'
        : 'Pay is released <b>' + (rule.days === 0 ? 'the same day' : rule.days === 1 ? 'the next day' : rule.days + ' days later') + ' at ' + hourTxt(rule.time) + '</b>.';
      function tile(label, val, sub, tone) { return '<div style="flex:1;min-width:140px;border-radius:16px;padding:12px 14px;background:' + (tone || '#F5EEDF') + '"><div style="font-size:11.5px;font-weight:800;letter-spacing:.06em;color:#6B5A45">' + label + '</div><div style="font:500 26px Fraunces,Georgia,serif">' + val + '</div><div style="font-size:12.5px;color:#4A3B2C">' + sub + '</div></div>'; }
      // group each delivery under the pay day it belongs to
      var groups = {}, order = [];
      (r.earnings || []).forEach(function (e) {
        var k = new Date(e.release_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
        if (!groups[k]) { groups[k] = { at: e.release_at, list: [] }; order.push(k); }
        groups[k].list.push(e);
      });
      order.sort().reverse();
      var g = r.gcash || {};
      badge('menu-n', toSign.length); // cash waiting for the rider's signature
      var was = Array.prototype.map.call(box.querySelectorAll('details'), function (d) { return d.open; });
      box.hidden = false;
      box.innerHTML = '<h2 style="font-size:20px">💰 My delivery pay</h2>' +
        (r.notice ? '<div style="margin-top:8px;border-radius:14px;padding:12px 14px;background:#FFF1C9;color:#5A3C00;font-size:14px;white-space:pre-wrap"><b>📣 From the store:</b> ' + esc(r.notice) + '</div>' : '') +
        '<p style="font-size:13.5px;color:#4A3B2C;margin-top:8px">You get ' + esc(rule.share_pct) + '% of each delivery fee the customer pays. ' + relTxt + ' The store pays you in cash or GCash.</p>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">' +
          tile('READY TO COLLECT', peso(r.ready), r.ready > 0 ? 'Ask the store for your cash-out' : 'Nothing to collect yet', r.ready > 0 ? '#E4F2DC' : null) +
          tile('WAITING', peso(r.waiting), r.next_release ? 'Released ' + esc(when(r.next_release)) : 'From today’s deliveries') +
        '</div>' +
        toSign.map(function (p) {
          return '<div style="margin-top:14px;border-radius:16px;padding:14px;box-shadow:inset 0 0 0 2px #B5562B;display:flex;flex-direction:column;gap:10px">' +
            '<b style="font-size:16px">✍️ Sign for ' + peso(p.amount) + ' cash</b><p style="font-size:13.5px">Sign only after you have the cash in your hand. Your signature is your proof that you received it.</p>' +
            '<div id="psig-' + p.id + '"></div><button class="btn b-ok" type="button" data-sign="' + p.id + '">I RECEIVED ' + peso(p.amount) + ' — SAVE MY SIGNATURE</button></div>';
        }).join('') +
        (order.length ? '<h3 style="font-size:16px;margin-top:16px">Pay for each delivery</h3><div style="display:flex;flex-direction:column;gap:10px;margin-top:6px">' + order.slice(0, 8).map(function (k, i) {
          var gr = groups[k], tot = gr.list.reduce(function (t, e) { return t + e.amount; }, 0), allPaid = gr.list.every(function (e) { return e.paid; }), rel = Date.parse(gr.at) <= Date.now();
          var st = allPaid ? '<span style="color:#2B6A1F;font-weight:800">PAID</span>' : rel ? '<span style="color:#2B6A1F;font-weight:800">READY</span>' : '<span style="color:#7A5200;font-weight:800">WAITING</span>';
          return '<details' + (i === 0 ? ' open' : '') + ' style="border-radius:14px;padding:10px 12px;background:#FBF8F1;box-shadow:inset 0 0 0 1px #EFE6D3"><summary style="cursor:pointer;display:flex;justify-content:space-between;gap:10px;align-items:center;min-height:40px"><span><b>Pay day ' + esc(when(gr.at)) + '</b><br><span style="font-size:12.5px;color:#6B5A45">' + gr.list.length + ' deliver' + (gr.list.length === 1 ? 'y' : 'ies') + ' · ' + st + '</span></span><b style="font-size:18px">' + peso(tot) + '</b></summary>' +
            '<div style="display:flex;flex-direction:column;gap:4px;margin-top:6px;font-size:13.5px">' + gr.list.map(function (e) {
              return '<div style="display:flex;justify-content:space-between;gap:10px;border-top:1px solid #EFE6D3;padding-top:5px"><span>' + esc(e.ref || '') + ' · ' + esc(day(e.at)) + '<br><span style="font-size:12px;color:#6B5A45">' + (e.zone ? '📍 ' + esc(e.zone) + ' · ' : '') + 'Fee ' + peso(e.fee) + (e.pct !== 100 ? ' × ' + e.pct + '%' : '') + '</span></span><b>' + peso(e.amount) + '</b></div>';
            }).join('') + '</div></details>';
        }).join('') + '</div>' : '<p style="font-size:13px;color:#6B5A45;margin-top:10px">Your pay shows here after your first delivery.</p>') +
        ((r.rates || []).length ? '<details style="margin-top:12px"><summary style="cursor:pointer;font-weight:800;font-size:14px;min-height:40px;display:flex;align-items:center">📋 Delivery rates per area</summary><table style="width:100%;font-size:13.5px;margin-top:6px;border-collapse:collapse"><thead><tr style="text-align:left;color:#6B5A45;font-size:12px"><th>AREA</th><th>CUSTOMER PAYS</th><th>YOU GET</th></tr></thead><tbody>' +
          r.rates.map(function (z) { return '<tr style="border-top:1px solid #EFE6D3"><td style="padding:5px 0">' + esc(z.area) + '</td><td>' + peso(z.fee) + '</td><td><b>' + peso(z.rider_gets) + '</b></td></tr>'; }).join('') + '</tbody></table></details>' : '') +
        (done.length ? '<h3 style="font-size:16px;margin-top:16px">Cash-outs</h3><div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">' + done.slice(0, 8).map(function (p) {
          return '<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;border-top:1px solid #EFE6D3;padding-top:8px;flex-wrap:wrap"><span><b>' + peso(p.amount) + '</b> · ' + (p.method === 'gcash' ? 'GCash' + (p.gcash_ref ? ' ref ' + esc(p.gcash_ref) : '') : 'Cash, signed') + '<br><span style="font-size:12.5px;color:#6B5A45">' + esc(when(p.paid_at || p.created_at)) + '</span></span>' +
            (p.receipt_url ? '<a class="btn b-soft" style="min-height:38px;font-size:11px" href="' + esc(p.receipt_url) + '" target="_blank" rel="noopener">VIEW RECEIPT</a>' : '') +
            (p.signature_url ? '<img src="' + esc(p.signature_url) + '" alt="Your signature" style="height:40px;background:#fff;border-radius:8px;box-shadow:inset 0 0 0 1px #EFE6D3">' : '') + '</div>';
        }).join('') + '</div>' : '') +
        '<details style="margin-top:12px"><summary style="cursor:pointer;font-weight:800;font-size:14px;min-height:40px;display:flex;align-items:center">📱 My GCash for pay-outs ' + (g.number || g.qr_url ? '<span style="color:#2B6A1F;margin-left:6px">✓ saved</span>' : '<span style="color:#6B5A45;font-weight:600;margin-left:6px">(optional)</span>') + '</summary>' +
          '<div style="display:flex;flex-direction:column;gap:10px;margin-top:8px"><p style="font-size:13px;color:#6B5A45">Add this if you want your pay sent by GCash. You can still deliver without it, and get paid in cash.</p>' +
          '<div class="field"><label for="gc-num">GCash number</label><input id="gc-num" type="tel" inputmode="tel" maxlength="16" placeholder="0917 123 4567" value="' + esc(g.number || '') + '"></div>' +
          '<div class="field"><label for="gc-name">Name on the GCash account</label><input id="gc-name" maxlength="60" value="' + esc(g.name || '') + '"></div>' +
          (g.qr_url ? '<div style="display:flex;gap:10px;align-items:center"><img src="' + esc(g.qr_url) + '" alt="Your GCash QR" style="width:110px;height:110px;object-fit:contain;background:#fff;border-radius:10px;box-shadow:inset 0 0 0 1px #EFE6D3"><button class="btn b-soft" type="button" id="gc-rm" style="min-height:40px;font-size:12px">REMOVE QR</button></div>' : '') +
          '<div class="field"><label for="gc-qr">' + (g.qr_url ? 'Change' : 'Add') + ' your GCash QR (screenshot from the GCash app)</label><input id="gc-qr" type="file" accept="image/jpeg,image/png,image/webp"></div>' +
          '<button class="btn b-main" type="button" id="gc-save">SAVE MY GCASH</button></div></details>';
      var now = box.querySelectorAll('details'); if (was.length === now.length) was.forEach(function (o, i) { now[i].open = o; }); // a refresh keeps what the rider opened
      function gcSend(extra) {
        var body = Object.assign({ number: $('gc-num').value, name: $('gc-name').value }, extra || {}), btn = $('gc-save'); btn.disabled = true;
        R.api('gcash_save', body).then(function (j) { btn.disabled = false; if (j.error) return R.toast(j.error, true); R.toast('GCash saved ✓'); pay(); }).catch(function () { btn.disabled = false; R.toast('No connection. Try again.', true); });
      }
      $('gc-save').onclick = function () {
        var f = $('gc-qr').files[0]; if (!f) return gcSend();
        var u = URL.createObjectURL(f), im = new Image();
        im.onload = function () { var k = Math.min(1, 1200 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); gcSend({ qr: c.toDataURL('image/jpeg', 0.9) }); };
        im.onerror = function () { R.toast('That file isn’t a photo we can read.', true); }; im.src = u;
      };
      if ($('gc-rm')) $('gc-rm').onclick = function () { gcSend({ remove_qr: true }); };
      toSign.forEach(function (p) { sig[p.id] = window.TBBSig.mount($('psig-' + p.id)); });
      Array.prototype.forEach.call(box.querySelectorAll('[data-sign]'), function (b) {
        b.onclick = function () {
          var id = +b.dataset.sign, s = sig[id]; if (!s || s.empty()) return R.toast('Please sign in the box first.', true);
          b.disabled = true;
          R.api('pay_sign', { id: id, signature: s.png() }).then(function (j) { b.disabled = false; if (j.error) return R.toast(j.error, true); R.toast('Signed ✓ Your cash-out is recorded.'); pay(); }).catch(function () { b.disabled = false; R.toast('No connection. Try again.', true); });
        };
      });
    }).catch(function () {});
  }

  function editing() { var c = $('pay-card'), a = document.activeElement, f = $('gc-qr'); return !!(c && ((a && c.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) || (f && f.files && f.files.length))); }
  function signing() { return Object.keys(sig).some(function (k) { return sig[k] && !sig[k].empty() && $('psig-' + k); }); }
  function refresh() { if (busy || !R) return; busy = true; Promise.all([inbox(), signing() || editing() ? null : pay()]).then(function () { busy = false; jump(); }, function () { busy = false; }); }
  function jump() {
    var h = location.hash; if (h !== '#pay' && h !== '#inbox') return;
    history.replaceState(null, '', location.pathname + location.search); R.openPanel(h === '#pay' ? 'me' : 'inbox');
    if (h === '#pay') setTimeout(function () { $('pay-card').scrollIntoView({ block: 'start' }); }, 60);
  }
  document.addEventListener('tbb-rider-ready', function () { R = window.TBBRider; refresh(); });
  document.addEventListener('tbb-rider-panel', function () { if (R) refresh(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  window.addEventListener('hashchange', refresh);
  setInterval(function () { if (!document.hidden && R) refresh(); }, 60000); // a signature being drawn is never redrawn (signing())
})();
