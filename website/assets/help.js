/* The Brew Box — Help & Support request form */
(function () {
  'use strict';
  var T = window.TBB, f = document.getElementById('ask'); if (!T || !f) return;
  function err(k, m) { var el = f.querySelector('[data-e="' + k + '"]'); if (el) { el.textContent = m || ''; el.hidden = !m; } }
  try { var me = JSON.parse(localStorage.getItem('tbb_me') || 'null'); if (me) { if (me.name) f.name.value = me.name; if (me.phone) f.phone.value = me.phone; } } catch (e) {}
  var q = location.search.match(/[?&]ref=([A-Za-z0-9-]{4,30})/); if (q) { f.order_ref.value = q[1].toUpperCase(); f.topic.value = 'order'; }
  f.addEventListener('submit', function (e) {
    e.preventDefault(); ['topic', 'name', 'phone', 'order_ref', 'message', 'form'].forEach(function (k) { err(k, ''); });
    var btn = f.querySelector('button[type=submit]'); btn.disabled = true;
    var tok = null; try { tok = localStorage.getItem('tbb_member'); } catch (x) {}
    T.post('member', { action: 'support', token: tok, topic: f.topic.value, name: f.name.value, phone: f.phone.value, order_ref: f.order_ref.value, message: f.message.value }).then(function (r) {
      btn.disabled = false;
      if (r.ok) { f.reset(); var d = document.getElementById('h-done'); d.textContent = 'Salamat! We got your request (no. ' + r.id + '). We’ll call or text you soon.'; d.hidden = false; return; }
      if (r.fields) Object.keys(r.fields).forEach(function (k) { err(k, r.fields[k]); });
      err('form', r.error || 'Something went wrong. Please call us.');
    }).catch(function () { btn.disabled = false; err('form', 'We couldn’t reach our system. Please call us at 0926 288 6064.'); });
  });

  /* In-app call to the store: rings the back office (counter / KDS screen). Falls back to a normal phone call. */
  var cb = document.getElementById('call-app');
  if (cb && window.RTCPeerConnection && navigator.mediaDevices) {
    cb.hidden = false;
    var load = function (src) { return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); };
    var busy = false;
    cb.addEventListener('click', function (e) {
      e.preventDefault(); if (busy) return; busy = true;
      var me = {}; try { me = JSON.parse(localStorage.getItem('tbb_me') || 'null') || {}; } catch (x) {}
      var tok = null; try { tok = localStorage.getItem('tbb_member'); } catch (x) {}
      var name = me.name || (f.name.value || '').trim() || 'Customer', phone = me.phone || (f.phone.value || '').trim();
      Promise.all([window.supabase ? null : load('assets/supabase-2.45.4.js?v=202612071640'), window.TBBCall ? null : load('assets/tbbcall.js?v=202612140900')]).then(function () {
        return T.post('crm', { action: 'call_store', name: name, phone: phone, token: tok });
      }).then(function (r) {
        if (!r.ok) { busy = false; if (confirm((r.error || 'The in-app call isn’t available right now.') + ' Call 0926 288 6064 instead?')) location.href = 'tel:+639262886064'; return; }
        var rt = window.supabase.createClient(T.SUPABASE_URL, T.SUPABASE_KEY, { auth: { persistSession: false } });
        var ch = rt.channel('sup:' + r.key, { config: { broadcast: { self: false } } }), started = 0, answered = false;
        var end = function (st, secs) { T.post('crm', { action: 'call_end', key: r.key, status: st, secs: secs || 0 }).catch(function () {}); };
        var call = TBBCall.create({ channel: ch, me: 'customer', myName: name, them: { name: 'The Brew Box', phone: '09262886064' }, log: function (kind, secs) {
          if (kind === 'connected') { answered = true; end('answered'); }
          if (kind === 'ended') { end('ended', secs); busy = false; setTimeout(function () { rt.removeChannel(ch); }, 3000); }
          if (kind === 'missed' || kind === 'failed' || kind === 'declined') { if (!answered) end('missed'); busy = false; }
        } });
        ch.subscribe(function (st) { if (st === 'SUBSCRIBED' && !started) { started = 1; setTimeout(function () { call.call(); }, 600); } });
        setTimeout(function () { if (!answered) { end('missed'); busy = false; } }, 60000); // no answer or declined: the team sees a missed call to return
      }).catch(function () { busy = false; location.href = 'tel:+639262886064'; });
    });
  }
})();
