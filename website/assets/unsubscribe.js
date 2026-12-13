/* One-tap unsubscribe from marketing emails/SMS. The link carries a private per-customer token in the # part
   (never sent to servers in logs); the database function marketing_unsubscribe() turns marketing off for it. */
(function () {
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var tok = (location.hash || '').slice(1);
  var ok = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tok);
  if (!ok) { $('u-go').hidden = true; $('u-msg').textContent = 'This link is incomplete. Open the Unsubscribe link from the email again.'; return; }
  $('u-go').onclick = function () {
    $('u-go').disabled = true; $('u-msg').textContent = 'Working…';
    fetch(T.SUPABASE_URL + '/rest/v1/rpc/marketing_unsubscribe', { method: 'POST', headers: { apikey: T.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_token: tok }) })
      .then(function (r) { return r.json().catch(function () { return null; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) throw new Error('fail');
        $('u-h').textContent = 'You’re unsubscribed'; $('u-p').textContent = x.j === false ? 'This link was already used or has expired. If promos keep coming, reply to the email and we’ll fix it.' : 'No more promo emails or texts. Salamat!';
        $('u-go').hidden = true; $('u-msg').textContent = '';
      })
      .catch(function () { $('u-go').disabled = false; $('u-msg').textContent = 'Could not reach the server. Try again.'; });
  };
})();
