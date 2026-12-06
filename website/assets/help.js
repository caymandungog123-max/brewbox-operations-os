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
})();
