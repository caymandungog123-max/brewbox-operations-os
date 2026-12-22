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

  /* ---------- messages ---------- */
  function inbox() {
    return R.api('inbox').then(function (r) {
      var box = $('inbox-card'); if (!box || r.error) return;
      var list = r.messages || [];
      if (!list.length) { box.hidden = true; return; }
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
            (m.from ? '<p style="font-size:12px;color:#6B5A45;margin-top:4px">— ' + esc(m.from) + '</p>' : '') +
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
      var unread = shown.filter(function (m) { return !m.read && !readSent[m.id]; }).map(function (m) { readSent[m.id] = 1; return m.id; });
      if (unread.length && !document.hidden) R.api('inbox_read', { ids: unread });
    }).catch(function () {});
  }

  /* ---------- my pay ---------- */
  function pay() {
    return R.api('pay').then(function (r) {
      var box = $('pay-card'); if (!box || r.error) return;
      var rule = r.rule || {}, toSign = (r.payouts || []).filter(function (p) { return p.status === 'awaiting_signature'; }), done = (r.payouts || []).filter(function (p) { return p.status === 'paid'; });
      var relTxt = (rule.days === 0 ? 'the same day' : rule.days === 1 ? 'the next day' : rule.days + ' days later') + ' at ' + hourTxt(rule.time);
      function tile(label, val, sub, tone) { return '<div style="flex:1;min-width:140px;border-radius:16px;padding:12px 14px;background:' + (tone || '#F5EEDF') + '"><div style="font-size:11.5px;font-weight:800;letter-spacing:.06em;color:#6B5A45">' + label + '</div><div style="font:500 26px Fraunces,Georgia,serif">' + val + '</div><div style="font-size:12.5px;color:#4A3B2C">' + sub + '</div></div>'; }
      box.hidden = false;
      box.innerHTML = '<h2 style="font-size:20px">💰 My delivery pay</h2>' +
        '<p style="font-size:13px;color:#6B5A45;margin-top:2px">You get ' + esc(rule.share_pct) + '% of each delivery fee the customer pays. Pay is released ' + esc(relTxt) + ', then the store pays you in cash or GCash.</p>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">' +
          tile('READY TO COLLECT', peso(r.ready), r.ready > 0 ? 'Ask the store for your cash-out' : 'Nothing to collect yet', r.ready > 0 ? '#E4F2DC' : null) +
          tile('WAITING', peso(r.waiting), r.next_release ? 'Released ' + esc(when(r.next_release)) : 'From today’s deliveries') +
        '</div>' +
        toSign.map(function (p) {
          return '<div style="margin-top:14px;border-radius:16px;padding:14px;box-shadow:inset 0 0 0 2px #B5562B;display:flex;flex-direction:column;gap:10px">' +
            '<b style="font-size:16px">✍️ Sign for ' + peso(p.amount) + ' cash</b><p style="font-size:13.5px">Sign only after you have the cash in your hand. Your signature is your proof that you received it.</p>' +
            '<div id="psig-' + p.id + '"></div><button class="btn b-ok" type="button" data-sign="' + p.id + '">I RECEIVED ' + peso(p.amount) + ' — SAVE MY SIGNATURE</button></div>';
        }).join('') +
        (done.length ? '<h3 style="font-size:16px;margin-top:16px">Cash-outs</h3><div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">' + done.slice(0, 8).map(function (p) {
          return '<div style="display:flex;gap:10px;align-items:center;justify-content:space-between;border-top:1px solid #EFE6D3;padding-top:8px;flex-wrap:wrap"><span><b>' + peso(p.amount) + '</b> · ' + (p.method === 'gcash' ? 'GCash' + (p.gcash_ref ? ' ref ' + esc(p.gcash_ref) : '') : 'Cash, signed') + '<br><span style="font-size:12.5px;color:#6B5A45">' + esc(when(p.paid_at || p.created_at)) + '</span></span>' +
            (p.receipt_url ? '<a class="btn b-soft" style="min-height:38px;font-size:11px" href="' + esc(p.receipt_url) + '" target="_blank" rel="noopener">VIEW RECEIPT</a>' : '') +
            (p.signature_url ? '<img src="' + esc(p.signature_url) + '" alt="Your signature" style="height:40px;background:#fff;border-radius:8px;box-shadow:inset 0 0 0 1px #EFE6D3">' : '') + '</div>';
        }).join('') + '</div>' : '') +
        ((r.earnings || []).length ? '<details style="margin-top:12px"><summary style="cursor:pointer;font-weight:800;font-size:14px;min-height:40px;display:flex;align-items:center">Pay for each delivery</summary><div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;font-size:13.5px">' +
          r.earnings.map(function (e) {
            var st = e.paid ? '<span style="color:#2B6A1F;font-weight:700">Paid</span>' : Date.parse(e.release_at) <= Date.now() ? '<span style="color:#2B6A1F;font-weight:700">Ready</span>' : '<span style="color:#7A5200">Waiting until ' + esc(when(e.release_at)) + '</span>';
            return '<div style="display:flex;justify-content:space-between;gap:10px;border-top:1px solid #EFE6D3;padding-top:6px"><span>' + esc(e.ref || '') + ' · ' + esc(day(e.at)) + '<br><span style="font-size:12px;color:#6B5A45">Fee ' + peso(e.fee) + (e.pct !== 100 ? ' × ' + e.pct + '%' : '') + '</span></span><span style="text-align:right"><b>' + peso(e.amount) + '</b><br>' + st + '</span></div>';
          }).join('') + '</div></details>' : '<p style="font-size:13px;color:#6B5A45;margin-top:10px">Your pay shows here after your first delivery.</p>');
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

  function signing() { return Object.keys(sig).some(function (k) { return sig[k] && !sig[k].empty() && $('psig-' + k); }); }
  function refresh() { if (busy || !R) return; busy = true; Promise.all([inbox(), signing() ? null : pay()]).then(function () { busy = false; jump(); }, function () { busy = false; }); }
  function jump() {
    var h = location.hash; if (h !== '#pay' && h !== '#inbox') return;
    var el = $(h === '#pay' ? 'pay-card' : 'inbox-card'); if (el && !el.hidden) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); history.replaceState(null, '', location.pathname + location.search); }
  }
  document.addEventListener('tbb-rider-ready', function () { R = window.TBBRider; refresh(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  window.addEventListener('hashchange', refresh);
  setInterval(function () { if (!document.hidden && R) refresh(); }, 60000); // a signature being drawn is never redrawn (signing())
})();
