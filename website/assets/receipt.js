/* The Brew Box — reads the reference number from a payment receipt screenshot (GCash, Maya, bank apps).
   Text recognition runs on the customer's own phone (Tesseract.js); the picture is not sent anywhere to be read.
   The customer always sees the number and can correct it before sending. */
(function () {
  'use strict';
  var SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  var loading = null;
  function lib() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (loading) return loading;
    loading = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = SRC; s.async = true; s.crossOrigin = 'anonymous';
      s.onload = function () { res(window.Tesseract); }; s.onerror = function () { loading = null; rej(new Error('ocr_load')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  var LABEL = /(ref(erence)?\.?\s*(no|number|num|#|id|code)?\.?|transaction\s*(id|no|number|ref)|trace\s*(no|number)|instapay\s*ref|invoice\s*(no|number)|txn\s*(id|no))\s*[:#.\-]?\s*/i;
  // Pull the most likely reference number out of the receipt's text.
  function pick(text) {
    var lines = String(text || '').split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var clean = function (s) { return s.replace(/(\d)[Oo]/g, '$10').replace(/[Oo](\d)/g, '0$1').replace(/[^A-Za-z0-9]/g, ''); };
    for (var i = 0; i < lines.length; i++) {
      var m = LABEL.exec(lines[i]);
      if (!m) continue;
      var rest = lines[i].slice(m.index + m[0].length);
      var cand = (rest.match(/[A-Za-z0-9][A-Za-z0-9 \-]{4,40}/) || [''])[0];
      if (clean(cand).length < 6 && lines[i + 1]) cand = (lines[i + 1].match(/[A-Za-z0-9][A-Za-z0-9 \-]{4,40}/) || [''])[0];
      cand = clean(cand);
      if (cand.length >= 6 && cand.length <= 30 && /\d{4,}/.test(cand)) return cand;
    }
    // No label found: take the longest run of digits that isn't a phone number, date or amount.
    var best = '';
    (String(text).match(/\d[\d ]{8,30}\d/g) || []).forEach(function (g) {
      var d = g.replace(/\s/g, '');
      if (/^(09|639)\d{9}$/.test(d) || /^20\d{6}$/.test(d)) return;
      if (d.length > best.length && d.length <= 30) best = d;
    });
    return best.length >= 10 ? best : '';
  }
  function read(dataUrl) {
    return lib().then(function (T) {
      return T.recognize(dataUrl, 'eng').then(function (r) { return pick(r && r.data && r.data.text); });
    }).catch(function () { return ''; });
  }
  window.TBBReceipt = { read: read, pick: pick };
})();
