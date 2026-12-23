/* The Brew Box back office — Rider pay & messages (Deliveries tab, owner only).
   Pay: every delivery earns its rider a share of the delivery fee the customer paid. It waits until its release time
   (default: next day 1:00 PM), then you record a cash-out: cash (the rider signs on this screen or in their app) or GCash
   (reference no. + receipt photo). Recording a cash-out never sends money; you pay the rider yourself.
   Messages: announcements, memos (riders tap "I've read this") and updates, to all riders or one rider, pushed to their phones. */
(function () {
  'use strict';
  var A = null, FN = null, data = null, msgs = null, view = 'pay', modalSig = null;
  function $(id) { return document.getElementById(id); }
  function esc(s) { return A.esc(s); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  function when(iso) { return iso ? new Date(iso).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'; }
  var DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function hourTxt(t) { var p = String(t || '13:00').split(':'), h = +p[0]; return (h % 12 || 12) + ':' + p[1] + (h < 12 ? ' AM' : ' PM'); }
  function call(action, extra) {
    return A.sb.auth.getSession().then(function (s) {
      return fetch(window.TBB.fn('rider-pay'), { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: window.TBB.SUPABASE_KEY, Authorization: 'Bearer ' + (s.data.session && s.data.session.access_token) }, body: JSON.stringify(Object.assign({ action: action }, extra || {})) })
        .then(function (r) { return r.json().catch(function () { return { error: 'Server error (' + r.status + ')' }; }); });
    }).catch(function () { return { error: 'No connection. Try again.' }; });
  }
  var KIND = { announcement: '📣 Announcement', memo: '📄 Memo', update: '🆕 Update' };

  function load() {
    A = window.TBBAdmin; var box = $('rpay'); if (!box || !A) return;
    box.hidden = !A.isOwner(); if (box.hidden) return;
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.innerHTML = '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:flex-start"><div><h2 style="font-size:24px">Rider pay &amp; messages</h2>' +
        '<p style="font-size:13px;color:#6B5A45">Only you see this. Recording a cash-out does not send money: you hand over the cash or send the GCash yourself, then record it here.</p></div>' +
        '<div role="tablist" style="display:flex;gap:8px"><button class="abtn primary" type="button" data-rpv="pay">💰 PAY</button><button class="abtn ghost" type="button" data-rpv="msg">📣 MESSAGES</button></div></div>' +
        '<div id="rpay-body">Loading…</div>';
      Array.prototype.forEach.call(box.querySelectorAll('[data-rpv]'), function (b) { b.onclick = function () { view = b.dataset.rpv; Array.prototype.forEach.call(box.querySelectorAll('[data-rpv]'), function (x) { x.className = 'abtn ' + (x === b ? 'primary' : 'ghost'); }); draw(); }; });
    }
    return Promise.all([call('overview'), call('msg_list')]).then(function (r) {
      if (r[0].error) { $('rpay-body').innerHTML = '<p style="color:#8A2A14">Rider pay isn’t switched on yet. (' + esc(r[0].error) + ')</p>'; return; }
      data = r[0]; msgs = r[1].error ? { messages: [], riders: [] } : r[1]; draw();
    });
  }
  function draw() { if (!data) return; if (view === 'pay') drawPay(); else drawMsgs(); }

  /* ---------- pay ---------- */
  function drawPay() {
    var s = data.settings, rs = data.riders || [];
    $('rpay-body').innerHTML =
      '<form id="rps-form" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end;padding:12px 14px;border-radius:14px;background:#FBF8F1;box-shadow:inset 0 0 0 1px #EFE6D3">' +
        '<div class="field" style="width:150px"><label for="rps-pct">Rider gets (% of delivery fee)</label><input id="rps-pct" type="number" min="0" max="100" step="1" value="' + esc(s.share_pct) + '"></div>' +
        '<div class="field" style="width:190px"><label for="rps-mode">Pay schedule</label><select id="rps-mode"><option value="weekly"' + (s.mode === 'weekly' ? ' selected' : '') + '>Weekly pay day</option><option value="days"' + (s.mode !== 'weekly' ? ' selected' : '') + '>Days after each delivery</option></select></div>' +
        '<div class="field" style="width:170px" id="rps-wd-f"><label for="rps-wd">Pay day</label><select id="rps-wd">' + DAYS.map(function (d, i) { return '<option value="' + i + '"' + (i === s.weekday ? ' selected' : '') + '>Every ' + d + '</option>'; }).join('') + '</select></div>' +
        '<div class="field" style="width:170px" id="rps-days-f"><label for="rps-days">Release pay</label><select id="rps-days">' + [0, 1, 2, 3, 7].map(function (d) { return '<option value="' + d + '"' + (d === s.days ? ' selected' : '') + '>' + (d === 0 ? 'Same day' : d === 1 ? 'Next day' : d + ' days later') + '</option>'; }).join('') + (([0, 1, 2, 3, 7].indexOf(s.days) < 0) ? '<option value="' + s.days + '" selected>' + s.days + ' days later</option>' : '') + '</select></div>' +
        '<div class="field" style="width:140px"><label for="rps-time">at</label><input id="rps-time" type="time" value="' + esc(s.time) + '"></div>' +
        '<div class="field" style="flex-basis:100%"><label for="rps-notice">Announcement on the riders’ pay screen (optional)</label><textarea id="rps-notice" rows="3" maxlength="1500" placeholder="e.g. Cut-off is Sunday 11 PM. Payout every Monday 1 PM at the store or by GCash.">' + esc(s.notice || '') + '</textarea></div>' +
        '<label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" id="rps-apply" checked> Move pay that is still waiting to the new schedule</label>' +
        '<label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" id="rps-notify" checked> Notify all riders</label>' +
        '<button class="abtn primary" type="submit">SAVE PAY RULE</button>' +
        '<p style="font-size:12.5px;color:#6B5A45;flex-basis:100%;margin:0">Now: riders get ' + esc(s.share_pct) + '% of each delivery fee. ' + esc(s.rule_text || '') + ' (Philippine time)</p></form>' +
      (rs.length ? '<div style="overflow-x:auto"><table class="stbl" style="width:100%;min-width:640px"><thead><tr><th>RIDER</th><th>READY TO COLLECT</th><th>WAITING</th><th>WAITING FOR SIGNATURE</th><th>PAID SO FAR</th><th></th></tr></thead><tbody>' +
        rs.map(function (r) {
          return '<tr><td><b>' + esc(r.name) + '</b>' + (r.active ? '' : ' <span class="pill bad">OFF</span>') + '</td>' +
            '<td><b style="font-size:16px;color:' + (r.ready > 0 ? '#2B6A1F' : '#6B5A45') + '">' + peso(r.ready) + '</b><br><span style="font-size:12px;color:#6B5A45">' + r.ready_n + ' deliver' + (r.ready_n === 1 ? 'y' : 'ies') + '</span></td>' +
            '<td>' + peso(r.waiting) + (r.next_release ? '<br><span style="font-size:12px;color:#6B5A45">from ' + esc(when(r.next_release)) + '</span>' : '') + '</td>' +
            '<td>' + (r.to_sign ? '<span class="pill wait">' + peso(r.to_sign) + '</span>' : '—') + '</td>' +
            '<td>' + peso(r.paid) + (r.last_paid_at ? '<br><span style="font-size:12px;color:#6B5A45">last ' + esc(when(r.last_paid_at)) + '</span>' : '') + '</td>' +
            '<td style="white-space:nowrap"><button class="abtn primary" type="button" data-pay="' + esc(r.id) + '"' + (r.ready + r.waiting > 0 ? '' : ' disabled') + '>PAY OUT</button> ' +
            '<button class="abtn ghost" type="button" data-move="' + esc(r.id) + '"' + (r.waiting > 0 ? '' : ' disabled') + '>MOVE PAY TIME</button></td></tr>';
        }).join('') + '</tbody></table></div><p style="font-size:12.5px;color:#6B5A45">Open a rider under Rider performance to see each delivery’s pay, every cash-out, signatures and GCash receipts.</p>'
      : '<p style="color:#6B5A45">No riders yet.</p>');
    function modeUi() { var w = $('rps-mode').value === 'weekly'; $('rps-wd-f').hidden = !w; $('rps-days-f').hidden = w; }
    $('rps-mode').onchange = modeUi; modeUi();
    $('rps-form').onsubmit = function (e) {
      e.preventDefault(); var btn = this.querySelector('button[type=submit]'); btn.disabled = true;
      call('settings_save', { share_pct: +$('rps-pct').value, mode: $('rps-mode').value, weekday: +$('rps-wd').value, days: +$('rps-days').value, time: $('rps-time').value,
        notice: $('rps-notice').value, apply_waiting: $('rps-apply').checked, notify: $('rps-notify').checked }).then(function (j) {
        btn.disabled = false; if (j.error) return A.toast(j.error, true);
        A.toast('Pay rule saved ✓' + (j.moved ? ' · ' + j.moved + ' waiting deliver' + (j.moved === 1 ? 'y' : 'ies') + ' moved' : '') + (j.told ? ' · ' + j.told + ' rider' + (j.told === 1 ? '' : 's') + ' notified' : ''));
        data.settings = j.settings; load();
      });
    };
    bindRowButtons($('rpay-body'));
  }
  function bindRowButtons(root) {
    Array.prototype.forEach.call(root.querySelectorAll('[data-pay]'), function (b) { b.onclick = function () { payDialog(b.dataset.pay); }; });
    Array.prototype.forEach.call(root.querySelectorAll('[data-move]'), function (b) { b.onclick = function () { moveDialog(b.dataset.move); }; });
  }
  function rider(id) { return ((data && data.riders) || []).filter(function (r) { return r.id === id; })[0]; }

  function modal(html) {
    var m = $('rpay-modal');
    if (!m) { m = document.createElement('div'); m.id = 'rpay-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.style.cssText = 'position:fixed;inset:0;z-index:9500;background:rgba(16,32,10,.55);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px'; document.body.appendChild(m); }
    m.innerHTML = '<div class="card" style="max-width:560px;width:100%;display:flex;flex-direction:column;gap:14px">' + html + '</div>';
    m.hidden = false; m.onclick = function (e) { if (e.target === m) close(); };
    return m;
  }
  function close() { var m = $('rpay-modal'); if (m) { m.hidden = true; m.innerHTML = ''; } modalSig = null; }

  function payDialog(id) {
    var r = rider(id); if (!r) return;
    modal('<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="font-size:22px">Cash-out for ' + esc(r.name) + '</h2><button class="abtn ghost" type="button" id="pd-x">CLOSE</button></div>' +
      '<p style="font-size:14px">Ready to collect: <b>' + peso(r.ready) + '</b>' + (r.waiting > 0 ? ' · Waiting: ' + peso(r.waiting) + ' (from ' + esc(when(r.next_release)) + ')' : '') + '</p>' +
      (r.waiting > 0 ? '<label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" id="pd-early"' + (r.ready > 0 ? '' : ' checked') + '> Pay the waiting ' + peso(r.waiting) + ' early too</label>' : '') +
      '<p style="font-size:16px">Amount to record: <b id="pd-amt"></b></p>' +
      '<div role="radiogroup" style="display:flex;gap:8px"><label class="abtn ghost" style="display:flex;align-items:center;gap:6px"><input type="radio" name="pd-m" value="cash" checked> CASH</label><label class="abtn ghost" style="display:flex;align-items:center;gap:6px"><input type="radio" name="pd-m" value="gcash"> GCASH</label></div>' +
      '<div id="pd-cash" style="display:flex;flex-direction:column;gap:10px"><p style="font-size:13.5px">Hand over the cash first. Then ' + esc(String(r.name).split(' ')[0]) + ' signs below with a finger. The signature is the proof of the cash-out.</p><div id="pd-sig"></div>' +
        '<label style="display:flex;gap:8px;align-items:center;font-size:13.5px"><input type="checkbox" id="pd-ask"> The rider isn’t here: send it to their app to sign there</label></div>' +
      '<div id="pd-gcash" hidden style="display:flex;flex-direction:column;gap:10px"><p style="font-size:13.5px">Send the GCash yourself first, then record it here with the reference number and a screenshot of the receipt.</p>' +
        '<div class="grid2"><div class="field"><label for="pd-ref">GCash reference no.</label><input id="pd-ref" inputmode="numeric" maxlength="40" autocomplete="off"></div><div class="field"><label for="pd-num">Rider’s GCash number</label><input id="pd-num" inputmode="tel" maxlength="16" value="' + esc(r.gcash_number || r.phone || '') + '"></div></div>' +
        (r.gcash_number || r.gcash_qr_url ? '<div style="display:flex;gap:12px;align-items:center;padding:10px;border-radius:12px;background:#F2F8EE">' + (r.gcash_qr_url ? '<a href="' + esc(r.gcash_qr_url) + '" target="_blank" rel="noopener"><img src="' + esc(r.gcash_qr_url) + '" alt="Rider’s GCash QR" style="width:120px;height:120px;object-fit:contain;background:#fff;border-radius:10px"></a>' : '') +
          '<span style="font-size:13.5px"><b>Rider’s saved GCash</b><br>' + esc(r.gcash_number || 'no number') + (r.gcash_name ? '<br>' + esc(r.gcash_name) : '') + (r.gcash_qr_url ? '<br><span style="font-size:12px;color:#6B5A45">Scan the QR with your GCash app</span>' : '') + '</span></div>'
          : '<p style="font-size:12.5px;color:#7A5200">This rider hasn’t saved a GCash number or QR yet. Confirm the number with them, or pay cash.</p>') +
        '<div class="field"><label for="pd-rc">GCash receipt (photo or screenshot)</label><input id="pd-rc" type="file" accept="image/jpeg,image/png,image/webp"></div></div>' +
      '<div class="field"><label for="pd-note">Note (optional)</label><input id="pd-note" maxlength="300"></div>' +
      '<p id="pd-err" style="color:#A3341C;font-weight:700" hidden></p>' +
      '<button class="abtn primary" type="button" id="pd-go" style="min-height:48px">RECORD CASH-OUT</button>' +
      '<p style="font-size:12px;color:#6B5A45">This records the cash-out only. It doesn’t send money.</p>');
    modalSig = window.TBBSig.mount($('pd-sig'));
    function amt() { var e = $('pd-early') && $('pd-early').checked; return r.ready + (e ? r.waiting : 0); }
    function method() { return document.querySelector('input[name="pd-m"]:checked').value; }
    function upd() {
      $('pd-amt').textContent = peso(amt()); var g = method() === 'gcash';
      $('pd-cash').hidden = g; $('pd-gcash').hidden = !g; $('pd-sig').hidden = !g && $('pd-ask').checked;
      $('pd-go').textContent = (g ? 'RECORD ' + peso(amt()) + ' GCASH' : $('pd-ask').checked ? 'SEND ' + peso(amt()) + ' TO THE RIDER TO SIGN' : 'RECORD ' + peso(amt()) + ' CASH, SIGNED');
      $('pd-go').disabled = amt() <= 0;
    }
    Array.prototype.forEach.call(document.querySelectorAll('input[name="pd-m"], #pd-early, #pd-ask'), function (x) { x.onchange = upd; }); upd();
    $('pd-x').onclick = close;
    $('pd-go').onclick = function () {
      var b = this, g = method() === 'gcash', err = $('pd-err'); err.hidden = true;
      var body = { rider_id: id, method: method(), early: !!($('pd-early') && $('pd-early').checked), note: $('pd-note').value };
      function fail(t) { err.textContent = t; err.hidden = false; b.disabled = false; }
      function send() {
        b.disabled = true;
        call('payout', body).then(function (j) {
          if (j.error) return fail(j.error);
          close(); A.toast(j.status === 'awaiting_signature' ? peso(j.amount) + ' sent to ' + r.name + '’s app to sign.' : peso(j.amount) + ' cash-out recorded ✓'); load(); if (window.TBBRiderKpi) TBBRiderKpi.load();
        });
      }
      if (g) {
        body.gcash_ref = $('pd-ref').value; body.gcash_number = $('pd-num').value;
        var f = $('pd-rc').files[0]; if (!f) return fail('Add a photo or screenshot of the GCash receipt.');
        if (!/^[A-Za-z0-9 ]{6,40}$/.test(body.gcash_ref.trim())) return fail('Type the GCash reference number from the receipt.');
        b.disabled = true; shrink(f).then(function (d) { body.receipt = d; send(); }, function () { fail('That file isn’t a photo we can read.'); });
      } else if ($('pd-ask').checked) { body.ask_rider = true; send(); }
      else { if (modalSig.empty()) return fail('Ask the rider to sign in the box first.'); body.signature = modalSig.png(); send(); }
    };
  }
  // receipts: max 1600 px JPEG so a phone screenshot stays readable but small
  function shrink(file) {
    return new Promise(function (ok, no) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return no();
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { var s = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.85)); };
      im.onerror = no; im.src = u;
    });
  }

  function moveDialog(id) {
    var r = rider(id); if (!r) return;
    var d = new Date(r.next_release || Date.now()), pad = function (n) { return String(n).padStart(2, '0'); };
    var v = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    modal('<div style="display:flex;justify-content:space-between;align-items:center"><h2 style="font-size:22px">Move ' + esc(r.name) + '’s pay time</h2><button class="abtn ghost" type="button" id="md-x">CLOSE</button></div>' +
      '<p style="font-size:14px">' + peso(r.waiting) + ' is waiting (now from ' + esc(when(r.next_release)) + '). Pick when it becomes ready to collect. ' + esc(String(r.name).split(' ')[0]) + ' sees the new time in their app.</p>' +
      '<div class="field"><label for="md-at">Release at</label><input id="md-at" type="datetime-local" value="' + v + '"></div>' +
      '<button class="abtn primary" type="button" id="md-go" style="min-height:48px">MOVE WAITING PAY</button>');
    $('md-x').onclick = close;
    $('md-go').onclick = function () {
      var b = this, at = new Date($('md-at').value); if (isNaN(at)) return A.toast('Pick a date and time.', true);
      b.disabled = true;
      call('move', { rider_id: id, release_at: at.toISOString() }).then(function (j) { b.disabled = false; if (j.error) return A.toast(j.error, true); close(); A.toast(j.moved + ' deliver' + (j.moved === 1 ? 'y' : 'ies') + ' moved to ' + when(at.toISOString()) + ' ✓'); load(); });
    };
  }

  /* ---------- one rider (inside their profile under Rider performance) ---------- */
  function profile(id, el) {
    A = window.TBBAdmin; if (!el || !A || !A.isOwner()) return;
    el.innerHTML = '<p style="color:#6B5A45">Loading pay…</p>';
    Promise.all([call('rider', { rider_id: id }), data ? Promise.resolve(data) : call('overview')]).then(function (r) {
      if (r[0].error) { el.innerHTML = '<p style="color:#8A2A14">' + esc(r[0].error) + '</p>'; return; }
      if (!r[1].error) data = r[1];
      var me = rider(id) || { ready: 0, waiting: 0, paid: 0 }, pays = r[0].payouts || [], earn = r[0].earnings || [];
      function tile(l, v, s) { return '<div class="card" style="padding:12px 14px;box-shadow:inset 0 0 0 1px #EFE6D3"><div style="font-size:12px;font-weight:700;color:#6B5A45;letter-spacing:.06em">' + l + '</div><div style="font:600 24px Fraunces,Georgia,serif;color:#182D09">' + v + '</div><div style="font-size:12px;color:#6B5A45">' + s + '</div></div>'; }
      el.innerHTML = '<div style="display:flex;flex-direction:column;gap:12px"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center"><h3 style="font-size:19px">💰 Pay and cash-outs</h3>' +
        '<span style="display:flex;gap:8px;flex-wrap:wrap"><button class="abtn primary" type="button" data-pay="' + esc(id) + '"' + (me.ready + me.waiting > 0 ? '' : ' disabled') + '>PAY OUT</button><button class="abtn ghost" type="button" data-move="' + esc(id) + '"' + (me.waiting > 0 ? '' : ' disabled') + '>MOVE PAY TIME</button><button class="abtn ghost" type="button" id="rpp-msg">📣 MESSAGE</button></span></div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px">' + tile('READY TO COLLECT', peso(me.ready), me.ready_n + ' deliveries') + tile('WAITING', peso(me.waiting), me.next_release ? 'from ' + esc(when(me.next_release)) : '—') + tile('PAID SO FAR', peso(me.paid), me.last_paid_at ? 'last ' + esc(when(me.last_paid_at)) : 'no cash-outs yet') + '</div>' +
        (pays.length ? '<div style="overflow-x:auto"><table class="stbl" style="width:100%;min-width:560px"><thead><tr><th>DATE</th><th>AMOUNT</th><th>HOW</th><th>PROOF</th><th>STATUS</th></tr></thead><tbody>' + pays.map(function (p) {
          var st = p.status === 'paid' ? '<span class="pill ok">PAID</span>' : p.status === 'awaiting_signature' ? '<span class="pill wait">WAITING FOR SIGNATURE</span> <button class="abtn ghost" type="button" data-cancel="' + p.id + '">CANCEL</button>' : '<span class="pill">CANCELLED</span>';
          var proof = (p.signature_url ? '<a href="' + esc(p.signature_url) + '" target="_blank" rel="noopener"><img src="' + esc(p.signature_url) + '" alt="Signature" style="height:38px;background:#fff;border-radius:6px;box-shadow:inset 0 0 0 1px #EFE6D3"></a> <span style="font-size:11.5px;color:#6B5A45">' + (p.signed_on === 'rider_app' ? 'signed in app' : 'signed here') + '</span>' : '') +
            (p.receipt_url ? '<a href="' + esc(p.receipt_url) + '" target="_blank" rel="noopener">GCash receipt ↗</a>' : '');
          return '<tr><td>' + esc(when(p.paid_at || p.created_at)) + '<br><span style="font-size:11.5px;color:#6B5A45">by ' + esc(p.created_by_name || '') + '</span></td><td><b>' + peso(p.amount) + '</b></td><td>' + (p.method === 'gcash' ? 'GCash' + (p.gcash_ref ? '<br><span style="font-size:12px">ref ' + esc(p.gcash_ref) + '</span>' : '') : 'Cash') + (p.note ? '<br><span style="font-size:12px;color:#6B5A45">' + esc(p.note) + '</span>' : '') + '</td><td>' + (proof || '—') + '</td><td>' + st + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<p style="color:#6B5A45">No cash-outs yet.</p>') +
        (earn.length ? (function () {
          var groups = {}, keys = [];
          earn.forEach(function (e) { var k = new Date(e.release_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); if (!groups[k]) { groups[k] = { at: e.release_at, list: [] }; keys.push(k); } groups[k].list.push(e); });
          keys.sort().reverse();
          return '<details open><summary style="cursor:pointer;font-weight:800">Pay for each delivery, by pay day (' + earn.length + ')</summary>' + keys.map(function (k) {
            var gr = groups[k], live = gr.list.filter(function (e) { return !e.void; }), tot = live.reduce(function (t, e) { return t + Number(e.amount); }, 0);
            return '<div style="margin-top:10px"><div style="display:flex;justify-content:space-between;gap:10px;font-weight:800;padding:6px 10px;border-radius:10px;background:#F5EEDF"><span>Pay day ' + esc(when(gr.at)) + ' · ' + live.length + ' deliver' + (live.length === 1 ? 'y' : 'ies') + '</span><span>' + peso(tot) + '</span></div>' +
              '<div style="overflow-x:auto"><table class="stbl" style="width:100%;min-width:560px"><thead><tr><th>DELIVERED</th><th>ORDER</th><th>AREA</th><th>FEE</th><th>RIDER GETS</th><th>STATUS</th></tr></thead><tbody>' + gr.list.map(function (e) {
                var st = e.void ? '<span class="pill">TAKEN BACK</span> <span style="font-size:11.5px">' + esc(e.void_reason || '') + '</span>' : e.payout_id ? '<span class="pill ok">PAID</span>' : Date.parse(e.release_at) <= Date.now() ? '<span class="pill ok">READY</span>' : '<span class="pill wait">WAITING</span>';
                return '<tr><td>' + esc(when(e.earned_at)) + '</td><td>' + esc(e.ref || '') + '</td><td>' + esc(e.zone || '—') + '</td><td>' + peso(e.delivery_fee) + (e.share_pct !== 100 ? ' × ' + e.share_pct + '%' : '') + '</td><td><b>' + peso(e.amount) + '</b></td><td>' + st + '</td></tr>';
              }).join('') + '</tbody></table></div></div>';
          }).join('') + '</details>';
        })() : '') + '</div>';
      bindRowButtons(el);
      $('rpp-msg').onclick = function () { view = 'msg'; var t = document.querySelector('#rpay [data-rpv="msg"]'); if (t) t.click(); setTimeout(function () { var s = $('rm-to'); if (s) { s.value = id; s.focus(); } $('rpay').scrollIntoView({ behavior: 'smooth' }); }, 300); };
      Array.prototype.forEach.call(el.querySelectorAll('[data-cancel]'), function (b) {
        b.onclick = function () { if (!confirm('Cancel this cash-out? Use this only if you did NOT hand over the cash. The pay goes back to ready to collect.')) return; b.disabled = true; call('payout_cancel', { id: +b.dataset.cancel }).then(function (j) { if (j.error) { b.disabled = false; return A.toast(j.error, true); } A.toast('Cash-out cancelled.'); load(); profile(id, el); }); };
      });
    });
  }

  /* ---------- messages ---------- */
  function drawMsgs() {
    var rs = (msgs && msgs.riders) || [], list = (msgs && msgs.messages) || [];
    $('rpay-body').innerHTML =
      '<form id="rm-form" style="display:flex;flex-direction:column;gap:12px;padding:14px;border-radius:14px;background:#FBF8F1;box-shadow:inset 0 0 0 1px #EFE6D3">' +
        '<div class="grid2"><div class="field"><label for="rm-to">To</label><select id="rm-to"><option value="">All riders (' + rs.filter(function (r) { return r.active; }).length + ')</option>' + rs.map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.name) + ' only' + (r.active ? '' : ' (switched off)') + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="rm-kind">Type</label><select id="rm-kind"><option value="announcement">📣 Announcement</option><option value="memo">📄 Memo (riders tap “I’ve read this”)</option><option value="update">🆕 Update</option></select></div></div>' +
        '<div class="field"><label for="rm-title">Title</label><input id="rm-title" maxlength="120" placeholder="e.g. Christmas Eve schedule"></div>' +
        '<div class="field"><label for="rm-body">Message</label><textarea id="rm-body" rows="5" maxlength="4000"></textarea></div>' +
        '<div><button class="abtn primary" type="submit" style="min-height:46px">SEND TO RIDERS’ PHONES</button></div>' +
        '<p style="font-size:12.5px;color:#6B5A45;margin:0">It appears at the top of the rider app and buzzes riders who turned on alerts. Riders with mobile data and Wi-Fi off get it when they’re back online.</p></form>' +
      '<h3 style="font-size:18px">Sent</h3>' +
      (list.length ? list.map(function (m) {
        var read = m.people.filter(function (p) { return p.read_at; }).length, ack = m.people.filter(function (p) { return p.ack_at; }).length;
        return '<div style="border-top:1px solid #EFE6D3;padding:10px 0;display:flex;flex-direction:column;gap:4px"><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><span class="pill">' + esc(KIND[m.kind] || m.kind) + '</span>' +
          '<b>' + esc(m.title) + '</b><span style="font-size:12.5px;color:#6B5A45">' + esc(when(m.created_at)) + ' · to ' + (m.to ? esc((m.people[0] || {}).name || 'one rider') : 'all riders') + '</span>' +
          '<button class="abtn ghost" type="button" data-mdel="' + m.id + '" style="margin-left:auto">REMOVE</button></div>' +
          '<p style="white-space:pre-wrap;font-size:14px">' + esc(m.body) + '</p>' +
          '<details><summary style="cursor:pointer;font-size:13px;font-weight:700">Read by ' + read + ' of ' + m.people.length + (m.needs_ack ? ' · confirmed by ' + ack : '') + ' · alert reached ' + (m.pushed || 0) + ' phone' + (m.pushed === 1 ? '' : 's') + '</summary>' +
          '<div style="font-size:13px;display:flex;flex-direction:column;gap:2px;margin-top:4px">' + m.people.map(function (p) { return '<span>' + esc(p.name) + ': ' + (p.ack_at ? '✓ confirmed ' + esc(when(p.ack_at)) : p.read_at ? 'read ' + esc(when(p.read_at)) : 'not read yet') + '</span>'; }).join('') + '</div></details></div>';
      }).join('') : '<p style="color:#6B5A45">No messages yet.</p>');
    $('rm-form').onsubmit = function (e) {
      e.preventDefault(); var b = this.querySelector('button[type=submit]');
      var body = { rider_id: $('rm-to').value || null, kind: $('rm-kind').value, title: $('rm-title').value.trim(), body: $('rm-body').value.trim() };
      if (!body.title || !body.body) return A.toast('Add a title and a message.', true);
      b.disabled = true;
      call('msg_send', body).then(function (j) { b.disabled = false; if (j.error) return A.toast(j.error, true); A.toast('Sent to ' + j.riders + ' rider' + (j.riders === 1 ? '' : 's') + ' ✓'); call('msg_list').then(function (r) { if (!r.error) msgs = r; drawMsgs(); }); });
    };
    Array.prototype.forEach.call($('rpay-body').querySelectorAll('[data-mdel]'), function (b) {
      b.onclick = function () { if (!confirm('Remove this message from the riders’ app?')) return; call('msg_delete', { id: +b.dataset.mdel }).then(function (j) { if (j.error) return A.toast(j.error, true); msgs.messages = msgs.messages.filter(function (m) { return m.id !== +b.dataset.mdel; }); drawMsgs(); }); };
    });
  }

  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('rpay-modal') && !$('rpay-modal').hidden) close(); });
  window.TBBRiderPay = { load: load, profile: profile };
})();
