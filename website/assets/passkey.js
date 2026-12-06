/* The Brew Box — fingerprint / face sign-in (passkeys).
   The fingerprint or face never leaves the phone: the phone signs a one-time challenge and our server checks it
   with the passkey's public key. Works in Chrome / Safari and in the installed app. */
(function () {
  'use strict';
  var T = window.TBB; if (!T) return;
  var FLAG = 'tbb_pk';   // this phone has turned on fingerprint sign-in before (only a hint for showing the button)
  function b64u(buf) { var s = '', b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64u(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var bin = atob(s), a = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a.buffer; }
  function flag(v) { try { if (v) localStorage.setItem(FLAG, '1'); else if (v === false) localStorage.removeItem(FLAG); return localStorage.getItem(FLAG) === '1'; } catch (e) { return false; } }
  function supported() { return !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create); }
  function platform() {
    if (!supported() || !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return Promise.resolve(false);
    return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(function () { return false; });
  }
  function fail(r, fallback) { var e = new Error((r && r.error) || fallback); e.code = r && r.code; throw e; }
  function cancelled(e) { return e && (e.name === 'NotAllowedError' || e.name === 'AbortError'); }

  // Turn on fingerprint sign-in for the signed-in member on this phone.
  function register(token) {
    return T.post('member', { action: 'pk_reg_options', token: token }).then(function (r) {
      if (!r.options) fail(r, 'Could not start fingerprint setup.');
      var o = r.options;
      var pub = {
        rp: o.rp, user: { id: unb64u(o.user.id), name: o.user.name, displayName: o.user.displayName }, challenge: unb64u(o.challenge),
        pubKeyCredParams: o.pubKeyCredParams, timeout: o.timeout, attestation: o.attestation || 'none',
        authenticatorSelection: o.authenticatorSelection, excludeCredentials: []
      };
      return navigator.credentials.create({ publicKey: pub }).then(function (c) {
        var resp = {
          id: c.id, rawId: b64u(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
          response: { clientDataJSON: b64u(c.response.clientDataJSON), attestationObject: b64u(c.response.attestationObject), transports: c.response.getTransports ? c.response.getTransports() : [] }
        };
        return T.post('member', { action: 'pk_reg_verify', token: token, cid: r.cid, response: resp, label: (navigator.userAgentData && navigator.userAgentData.platform) || 'Phone' });
      });
    }).then(function (m) { if (!m.token) fail(m, 'Could not turn on fingerprint sign-in.'); flag(true); return m; });
  }

  // Sign in with fingerprint / face. Resolves with the member (and saves the token on this phone).
  function signIn() {
    return T.post('member', { action: 'pk_auth_options' }).then(function (r) {
      if (!r.options) fail(r, 'Could not start fingerprint sign-in.');
      var o = r.options;
      return navigator.credentials.get({ publicKey: { challenge: unb64u(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification, allowCredentials: [] } }).then(function (c) {
        var resp = {
          id: c.id, rawId: b64u(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults ? c.getClientExtensionResults() : {},
          response: { clientDataJSON: b64u(c.response.clientDataJSON), authenticatorData: b64u(c.response.authenticatorData), signature: b64u(c.response.signature), userHandle: c.response.userHandle ? b64u(c.response.userHandle) : null }
        };
        return T.post('member', { action: 'pk_auth_verify', cid: r.cid, response: resp });
      });
    }).then(function (m) {
      if (!m.token) { if (m.code === 'pk_unknown') flag(false); fail(m, 'Fingerprint sign-in didn’t work.'); }
      try { localStorage.setItem('tbb_member', m.token); } catch (e) {}
      flag(true); return m;
    });
  }

  window.TBBPasskey = { supported: supported, platform: platform, register: register, signIn: signIn, flag: flag, cancelled: cancelled };
})();
