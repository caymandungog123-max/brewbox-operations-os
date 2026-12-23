/* Customer order page: where the rider is before leaving the store, the rider's photo of the order,
   "I RECEIVED MY ORDER" (deliveries the store handles itself), and "Something wrong?" reports with a photo (24 hours). */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); }, ref, token, o = null, d = null, at = 0, last = '', busy = false, open = false, draft = { kind: '', note: '', img: null };
  var KINDS = [['spill', '💧 Spilled or damaged'], ['wrong_item', '🔁 Wrong item'], ['missing_item', '❓ Missing item'], ['quality', '👎 Taste or quality'], ['late', '⏱ Came late'], ['other', '💬 Other concern']];
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function when(i) { return new Date(i).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  function post(b) { b.ref = ref; b.token = token; return T.post('order-care', b); }
  var G = 'border:0;cursor:pointer;border-radius:999px;min-height:52px;padding:0 20px;font:800 15px Manrope,system-ui,sans-serif;letter-spacing:.04em;', CARD = 'background:#FFFFFF;border:1px solid #E6D7BC;border-radius:20px;padding:16px;display:flex;flex-direction:column;gap:12px';
  function slot(id, before) { var e = $(id); if (!e) { e = document.createElement('section'); e.id = id; e.hidden = true; before.parentNode.insertBefore(e, before); } return e; }
  function load(force) {
    if (busy || (!force && Date.now() - at < 12000)) return; busy = true; at = Date.now();
    post({ action: 'status' }).then(function (r) {
      busy = false; if (!r || r.error) return; if (r.closed) return shut(r); d = r; draw();
      var s = [r.to_store_at, r.picked_at, r.received_at, r.store_team, r.backout && r.backout.why].join('|'); if (s !== last) { last = s; if (window.TBBOrderPoll) window.TBBOrderPoll(); }
    }).catch(function () { busy = false; });
  }
  // cancelled or voided: the order leaves this phone, stops sharing the location, and only a short note stays
  var over = false;
  function shut(r) {
    if (over) return; over = true;
    try { localStorage.setItem('tbb_orders', JSON.stringify(JSON.parse(localStorage.getItem('tbb_orders') || '[]').filter(function (x) { return x.ref !== ref; }))); var l = JSON.parse(localStorage.getItem('tbb_last_order') || '{}'); if (l.ref === ref) localStorage.removeItem('tbb_last_order'); } catch (e) {}
    if (window.TBBOrderStop) window.TBBOrderStop(); if (window.TBBDelivery && TBBDelivery.stop) TBBDelivery.stop();
    var c = $('content'); c.innerHTML = '<div style="background:#fff;border-radius:24px;padding:32px 22px;text-align:center;display:flex;flex-direction:column;gap:14px;align-items:center;max-width:520px;margin:0 auto"><h1 style="font-size:28px;line-height:1.15">' + (r.closed === 'customer' ? 'You cancelled this order' : 'This order was cancelled') + '</h1><p style="margin:0;color:#4A3B2C;font-size:16px">' + esc(ref) + (r.closed === 'customer' ? '. Nothing more to do. Hope to see you soon po!' : ' was closed by the store. Nothing more to do on your side.') + '</p>' +
      (r.paid ? '<p style="margin:0;background:#FBF3E2;border-radius:14px;padding:12px 14px;font-size:15px">Already paid? Please call us and our team will help you with your payment.</p>' : '') +
      '<a class="btn" href="menu.html" style="background:#182D09;color:#F5EEDF">ORDER AGAIN</a><a class="btn" href="tel:09262886064" style="box-shadow:inset 0 0 0 1px #182D09;color:#182D09">☎ CALL THE STORE</a></div>';
    window.scrollTo(0, 0);
  }
  function draw() {
    var chat = $('chat'); if (!chat || !d) return;
    var ph = slot('oc-photo', chat);
    ph.hidden = !d.photo_url;
    if (d.photo_url && ph.dataset.p !== d.photo_url.split('?')[0]) { ph.dataset.p = d.photo_url.split('?')[0]; ph.style.cssText = CARD; ph.innerHTML = '<strong style="font-size:17px">📷 Your order, before it left the store</strong><a href="' + esc(d.photo_url) + '" target="_blank" rel="noopener"><img alt="Photo of your packed order, taken by your rider" src="' + esc(d.photo_url) + '" style="width:100%;max-height:420px;object-fit:cover;border-radius:14px;display:block;background:#EFE6D3"></a>'; }
    var rc = slot('oc-recv', chat); rc.hidden = !(d.can_receive || (d.received_at && o.status !== 'completed'));
    if (!rc.hidden) {
      rc.style.cssText = CARD;
      rc.innerHTML = d.can_receive ? '<strong style="font-size:17px">Got your order?</strong><p style="margin:0;font-size:14px;color:#4A3B2C">Tap this once the order is in your hands.</p><button type="button" id="oc-got" style="' + G + 'background:#3F8A2C;color:#fff;width:100%">✓ I RECEIVED MY ORDER</button><p id="oc-got-err" class="err" hidden style="margin:0;color:#8A2A14;font-weight:600;font-size:14px"></p>'
        : '<strong style="font-size:17px">✓ Salamat po! Enjoy your order.</strong><p style="margin:0;font-size:14px;color:#4A3B2C">The store is confirming your cash payment.</p>';
      var g = $('oc-got'); if (g) g.onclick = function () { g.disabled = true; post({ action: 'received' }).then(function (r) { if (r.error) { g.disabled = false; $('oc-got-err').textContent = r.error; $('oc-got-err').hidden = false; return; } load(true); if (window.TBBOrderPoll) window.TBBOrderPoll(); }).catch(function () { g.disabled = false; $('oc-got-err').textContent = 'No connection. Please try again.'; $('oc-got-err').hidden = false; }); };
    }
    drawProblem(slot('oc-prob', chat));
  }
  function drawProblem(b) {
    b.hidden = !(d.can_report || d.problems.length); if (b.hidden) return;
    b.style.cssText = CARD;
    b.innerHTML = d.problems.map(function (p) {
      return '<div style="background:#FBF3E2;border-radius:14px;padding:12px;display:flex;gap:12px">' + (p.photo_url ? '<a href="' + esc(p.photo_url) + '" target="_blank" rel="noopener"><img alt="Your photo" src="' + esc(p.photo_url) + '" style="width:64px;height:64px;object-fit:cover;border-radius:10px;display:block"></a>' : '') +
        '<div style="font-size:14px"><strong>' + esc(p.kind) + '</strong>' + (p.note ? '<br>' + esc(p.note) : '') + '<br><span style="color:' + (p.resolved_at ? '#2B6A1F' : '#8A5A00') + ';font-weight:700">' + (p.resolved_at ? '✓ Settled by our team' + (p.reply ? ': ' + esc(p.reply) : '') : 'Our team got this and will reply in the chat below.') + '</span></div></div>';
    }).join('') + (!d.can_report ? '' : !open ? '<div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap"><span style="font-size:14.5px;flex:1 1 190px"><strong>' + (d.problems.length ? 'Another concern?' : 'Is everything okay with your order?') + '</strong><br><span style="color:#6B5A45">Send a photo until ' + esc(when(d.report_until)) + '.</span></span><button type="button" id="oc-open" style="' + G + 'background:#F5EEDF;color:#182D09">📷 REPORT A PROBLEM</button></div>'
      : '<strong style="font-size:18px">Sorry about that. What happened?</strong><div role="radiogroup" aria-label="What went wrong" style="display:flex;gap:8px;flex-wrap:wrap">' + KINDS.map(function (k) { var on = draft.kind === k[0]; return '<button type="button" role="radio" aria-checked="' + on + '" data-k="' + k[0] + '" style="border:0;cursor:pointer;border-radius:999px;min-height:44px;padding:0 14px;font:700 14px Manrope,system-ui,sans-serif;' + (on ? 'background:#182D09;color:#F5EEDF' : 'background:#F5EEDF;color:#182D09') + '">' + k[1] + '</button>'; }).join('') + '</div>' +
        '<label for="oc-note" style="font-size:14px;font-weight:700">Tell us more</label><textarea id="oc-note" maxlength="600" rows="3" placeholder="e.g. The latte spilled inside the bag" style="font:inherit;font-size:16px;border:1px solid #CDBF9F;border-radius:14px;padding:10px 14px;width:100%">' + esc(draft.note) + '</textarea>' +
        (draft.img ? '<div style="display:flex;gap:12px;align-items:center"><img alt="Your photo" src="' + draft.img + '" style="width:84px;height:84px;object-fit:cover;border-radius:12px"><button type="button" id="oc-rm" style="' + G + 'background:#F5EEDF;color:#182D09;min-height:44px">REMOVE PHOTO</button></div>' : '<label for="oc-file" style="' + G + 'background:#F5EEDF;color:#182D09;display:flex;align-items:center;justify-content:center">📷 ADD A PHOTO</label>') +
        '<input id="oc-file" type="file" accept="image/*" style="position:absolute;opacity:0;width:1px;height:1px"><p id="oc-err" hidden style="margin:0;color:#8A2A14;font-weight:600;font-size:14px"></p>' +
        '<div style="display:flex;gap:10px"><button type="button" id="oc-send" style="' + G + 'background:#182D09;color:#F5EEDF;flex:1">SEND TO THE STORE</button><button type="button" id="oc-close" style="' + G + 'background:transparent;color:#182D09">CANCEL</button></div>');
    var q = function (id) { return $(id); }, redraw = function () { if (q('oc-note')) draft.note = q('oc-note').value; drawProblem(b); }, err = function (t) { q('oc-err').textContent = t; q('oc-err').hidden = false; };
    if (q('oc-open')) q('oc-open').onclick = function () { open = true; redraw(); };
    if (!q('oc-send')) return;
    b.querySelectorAll('[data-k]').forEach(function (k) { k.onclick = function () { draft.kind = k.dataset.k; redraw(); }; });
    q('oc-close').onclick = function () { open = false; redraw(); }; if (q('oc-rm')) q('oc-rm').onclick = function () { draft.img = null; redraw(); };
    q('oc-file').onchange = function () { var f = this.files[0]; if (f) shrink(f).then(function (u) { draft.img = u; redraw(); }, function () { err('That photo couldn’t be read. Please try another one.'); }); };
    q('oc-send').onclick = function () {
      draft.note = q('oc-note').value.trim(); if (!draft.kind) return err('Pick what went wrong first.');
      var s = this; s.disabled = true; s.textContent = 'SENDING…';
      post({ action: 'problem', kind: draft.kind, note: draft.note, image: draft.img }).then(function (r) { if (r.error) { s.disabled = false; s.textContent = 'SEND TO THE STORE'; return err(r.error); } open = false; draft = { kind: '', note: '', img: null }; load(true); if (window.TBBOrderPoll) window.TBBOrderPoll(); })
        .catch(function () { s.disabled = false; s.textContent = 'SEND TO THE STORE'; err('No connection. Your report is still here, please try again.'); });
    };
  }
  function shrink(f) { return new Promise(function (ok, no) { var u = URL.createObjectURL(f), im = new Image(); im.onload = function () { var k = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.82)); }; im.onerror = no; im.src = u; }); }
  var was = null;
  window.TBBCare = {
    shrink: shrink, data: function () { return d; },
    update: function (order, r, t) { o = order; ref = r; token = t; if (over) return; if (o.status === 'cancelled') return shut({ closed: o.cancelled_by === 'customer' ? 'customer' : 'store', paid: o.payment_status === 'paid' || o.payment_status === 'refunded' }); load(was !== o.status); was = o.status; }
  };
})();
