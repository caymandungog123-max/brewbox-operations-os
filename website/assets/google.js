/* The Brew Box — "Continue with Google" for customers.
   Google checks who they are (and asks for their own 2-step code if they turned it on); our server then links or creates
   their Brew Box profile and hands back the member card. The Google session itself is used once and thrown away. */
(function () {
  'use strict';
  var T = window.TBB, on = null;
  function enabled() {
    if (on) return on;
    on = fetch(T.SUPABASE_URL + '/auth/v1/settings', { headers: { apikey: T.SUPABASE_KEY } })
      .then(function (r) { return r.json(); }).then(function (s) { return !!(s && s.external && s.external.google); }).catch(function () { return false; });
    return on;
  }
  function start(next) {
    try { if (next) sessionStorage.setItem('tbb_g_next', next); } catch (e) {}
    var back = location.origin + '/account.html';
    location.href = T.SUPABASE_URL + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(back);
  }
  // Coming back from Google: the one-time token is in the address bar — take it and wipe it straight away.
  function takeReturn() {
    var h = location.hash.replace(/^#/, ''); if (!/access_token=|error=/.test(h)) return null;
    var q = {}; h.split('&').forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) q[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); });
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
    var next = null; try { next = sessionStorage.getItem('tbb_g_next'); sessionStorage.removeItem('tbb_g_next'); } catch (e) {}
    if (q.error) return { error: q.error_description || 'Google sign-in was cancelled.', next: next };
    return q.access_token ? { token: q.access_token, next: next } : null;
  }
  var ICON = '<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.8 6C12.3 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17z"/><path fill="#FBBC05" d="M10.4 28.8c-.5-1.4-.8-3-.8-4.8s.3-3.3.8-4.8l-7.8-6C1 16.4 0 20.1 0 24s1 7.6 2.6 10.8l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.7-3.9-13.6-9.7l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>';
  function button(label) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'gbtn';
    b.innerHTML = ICON + '<span>' + (label || 'Continue with Google') + '</span>';
    b.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:12px;width:100%;min-height:52px;border-radius:999px;border:1px solid #CDBF9F;background:#fff;color:#1F1F1F;font:700 15px Manrope,system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.06)';
    return b;
  }
  window.TBBGoogle = { enabled: enabled, start: start, takeReturn: takeReturn, button: button };
})();
