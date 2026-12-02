/* The Brew Box — My Brew Box Club page */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function tok() { try { return localStorage.getItem('tbb_member'); } catch (e) { return null; } }
  function clear() { try { localStorage.removeItem('tbb_member'); } catch (e) {} }
  function none() { $('a-loading').hidden = true; $('a-card').hidden = true; $('a-none').hidden = false; }
  function draw(r) {
    $('a-loading').hidden = true; $('a-none').hidden = true; $('a-card').hidden = false;
    $('a-name').textContent = r.name; $('a-points').textContent = r.points.toLocaleString('en-PH');
    $('a-since').textContent = 'Member since ' + new Date(r.since).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' }) + ' · ' + r.phone;
    var p = r.program || {};
    $('a-how').innerHTML = p.enabled && p.points_per_peso > 0 ? 'You earn <strong>1 point for every ₱' + Math.round(1 / p.points_per_peso) + '</strong> on paid orders, online and at the counter.' + (p.redeem_note ? '<br>' + esc(p.redeem_note) : '') : 'Points will start soon — we’ll let you know.';
    $('a-hist').innerHTML = r.history.length ? r.history.map(function (h) { return '<div style="display:flex;justify-content:space-between;gap:10px;border-top:1px solid #E6D7BC;padding:8px 0"><span>' + esc(h.reason) + '<br><span style="font-size:12px;color:#6B5A45">' + new Date(h.created_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) + '</span></span><strong style="color:' + (h.delta > 0 ? '#2F4D18' : '#8A2A14') + '">' + (h.delta > 0 ? '+' : '') + h.delta + '</strong></div>'; }).join('') : '<p style="color:#6B5A45">No points activity yet.</p>';
    $('a-mkt').checked = !!r.marketing;
  }
  function load() { var t = tok(); if (!t) return none(); T.post('member', { action: 'me', token: t }).then(function (r) { if (r.token) draw(r); else { if (r._status === 404) clear(); none(); } }).catch(function () { $('a-loading').textContent = 'We couldn’t reach our system. Please refresh.'; }); }
  $('a-join').addEventListener('click', function () { if (window.TBBClub) window.TBBClub.join(); });
  $('a-mkt').addEventListener('change', function () {
    var el = this; el.disabled = true;
    T.post('member', { action: 'marketing', token: tok(), marketing: el.checked }).then(function (r) { el.disabled = false; if (r.token) { draw(r); $('a-msg').textContent = r.marketing ? 'You’ll get our promos.' : 'Promos stopped. You can turn them back on anytime.'; } });
  });
  $('a-signout').addEventListener('click', function () { if (window.confirm('Remove your membership from this phone? Your points stay safe.')) { clear(); location.href = 'index.html'; } });
  $('a-delete').addEventListener('click', function () {
    if (!window.confirm('Delete your Brew Box Club membership and all your points? This can’t be undone.')) return;
    T.post('member', { action: 'delete', token: tok() }).then(function (r) { if (r.deleted) { clear(); $('a-card').innerHTML = '<p style="font-size:18px">Your membership has been deleted. Salamat for being with us.</p>'; } else $('a-msg').textContent = r.error || 'Something went wrong.'; });
  });
  $('a-privacy').innerHTML = window.TBB_PRIVACY || '';
  load();
})();
