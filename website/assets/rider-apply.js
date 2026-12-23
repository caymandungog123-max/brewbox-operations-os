/* The Brew Box — public rider application.
   Details (no SMS/email check; the owner approves every rider) → 3 LIVE camera photos (ID, driver's license, face with blink) → motorcycle → submit.
   The phone itself reads the ID text (Tesseract.js) and checks for one live face that blinks (MediaPipe).
   Those are flags for the owner, who reviews every application; nothing here approves anyone automatically. */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var SHOT = { id: null, license: null, selfie: null }, CHECK = { live_camera: true };
  var stream = null, camKind = null, landmarker = null, raf = 0, blinkSeen = false, eyesOpenSeen = false, faceOk = false, oneFace = false;

  function toast(t) { var e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { e.hidden = true; }, 3800); }
  function msg(id, t, kind) { var e = $(id); e.hidden = !t; e.textContent = t || ''; e.className = 'msg ' + (kind === 'bad' ? 'm-bad' : kind === 'ok' ? 'm-ok' : 'm-info'); }
  var esc = function (t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var CUR = 2;
  function step(n, fromBack) {
    [2, 3, 4, 5].forEach(function (i) { $('s' + i).hidden = i !== n; });
    [2, 3, 4].forEach(function (i) { $('st' + i).classList.toggle('on', i <= n); });
    // each step is a browser history entry, so the phone's Back button goes to the previous step instead of leaving the page
    if (!fromBack && n !== CUR) { try { history.pushState({ rstep: n }, '', location.pathname + location.search); } catch (_e) {} }
    CUR = n; if (n < 5) saveDraft(); else clearDraft();
    if (n === 4 && $('who4')) $('who4').innerHTML = 'Applying as <b>' + esc($('full_name').value.trim()) + '</b> · mobile <b>' + esc(normPhone($('phone').value)) + '</b> · <a href="#" id="who4c">change</a>';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- draft: keeps the applicant's details and photos on this phone until they submit ---------- */
  var DKEY = 'tbb_rider_draft_v1', FIELDS = ['phone', 'full_name', 'birthdate', 'email', 'address', 'id_type', 'vehicle_model', 'vehicle_color', 'plate_no'];
  function idb(fn) {
    return new Promise(function (ok) {
      try {
        var r = indexedDB.open('tbb_rider', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
        r.onsuccess = function () { var tx = r.result.transaction('kv', 'readwrite'), st = tx.objectStore('kv'), out = fn(st); tx.oncomplete = function () { ok(out && out.result); }; tx.onerror = function () { ok(null); }; };
        r.onerror = function () { ok(null); };
      } catch (_e) { ok(null); }
    });
  }
  function saveDraft() {
    try {
      var d = { step: CUR, at: Date.now(), check: CHECK, f: {} };
      FIELDS.forEach(function (k) { d.f[k] = $(k).value; }); d.f.agree = $('agree').checked; d.f.agree_terms = $('agree_terms').checked;
      localStorage.setItem(DKEY, JSON.stringify(d));
    } catch (_e) {}
  }
  function savePhotos() { idb(function (st) { st.put(SHOT, 'shots'); }); }
  function clearDraft() { try { localStorage.removeItem(DKEY); } catch (_e) {} idb(function (st) { st.delete('shots'); }); }
  function restoreDraft() {
    var d = null; try { d = JSON.parse(localStorage.getItem(DKEY) || 'null'); } catch (_e) {}
    if (!d || Date.now() - d.at > 3 * 86400000) return;
    FIELDS.forEach(function (k) { if (d.f && d.f[k] != null && $(k)) $(k).value = d.f[k]; });
    if (d.f) { $('agree').checked = !!d.f.agree; $('agree_terms').checked = !!d.f.agree_terms; }
    if (d.check) Object.keys(d.check).forEach(function (k) { CHECK[k] = d.check[k]; });
    var req; try { req = indexedDB.open('tbb_rider', 1); } catch (_e) { req = null; }
    if (req) {
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () {
        try {
          var g = req.result.transaction('kv').objectStore('kv').get('shots');
          g.onsuccess = function () {
            var sh = g.result || {};
            ['id', 'license', 'selfie'].forEach(function (k) {
              if (sh[k]) { SHOT[k] = sh[k]; $('im-' + k).src = sh[k]; $('sh-' + k).classList.add('done'); $('tx-' + k).textContent = '✓ Photo saved. Retake it if it’s not clear.'; }
            });
          };
        } catch (_e) {}
      };
    }
    var n = Math.min(Math.max(Number(d.step) || 2, 2), 4);
    if (FIELDS.some(function (k) { return d.f && d.f[k]; })) $('restart').hidden = false;
    if (n > 2) { step(n); toast('Welcome back — your application is right where you left it.'); }
  }
  document.addEventListener('input', function (e) { if (e.target && FIELDS.concat('agree', 'agree_terms').indexOf(e.target.id) > -1) saveDraft(); });
  document.addEventListener('change', function (e) { if (e.target && FIELDS.concat('agree', 'agree_terms').indexOf(e.target.id) > -1) saveDraft(); });
  window.addEventListener('popstate', function (e) {
    if (!$('cam').hidden) { stopCam(); return; } // Back while the camera is open just closes the camera
    var n = e.state && e.state.rstep ? e.state.rstep : 2;
    if (CUR === 5) return;
    step(Math.min(n, 4), true);
  });
  function fieldErr(name, text) {
    var f = $('f-' + name); if (!f) return;
    f.classList.toggle('err', !!text); var b = f.querySelector('.bad'); if (b) { b.hidden = !text; b.textContent = text || ''; }
  }
  function clearErrs() { Array.prototype.forEach.call(document.querySelectorAll('.field.err'), function (f) { f.classList.remove('err'); var b = f.querySelector('.bad'); if (b) b.hidden = true; }); }
  function showErrs(fields) {
    var first = null;
    Object.keys(fields || {}).forEach(function (k) { fieldErr(k, fields[k]); if (!first) first = $('f-' + k) || $('sh-' + k.replace('_photo', '')); });
    if (fields && (fields.id_photo || fields.license_photo || fields.selfie)) msg('m4', 'Please take the photos in step 3 again.', 'bad');
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  $('pw-show').addEventListener('click', function () { var i = $('password'); i.type = i.type === 'password' ? 'text' : 'password'; this.textContent = i.type === 'password' ? 'SHOW' : 'HIDE'; });
  function normPhone(v) { var d = String(v || '').replace(/\D/g, ''); if (d.indexOf('63') === 0 && d.length === 12) d = '0' + d.slice(2); if (d.length === 10 && d[0] === '9') d = '0' + d; return d; }

  /* ---------- 2. about you ---------- */
  function passErr() {
    var pw = $('password').value, dg = pw.replace(/\D/g, '');
    return pw.length < 6 ? 'Create a password with at least 6 letters or numbers.' : /^(.)\1+$/.test(pw) || (dg === pw && normPhone($('phone').value).indexOf(dg) > -1) ? 'That one is too easy to guess. Mix a word and numbers, like kape2468.' : '';
  }
  function age(bd) { var d = new Date(bd + 'T00:00:00'), n = new Date(), a = n.getFullYear() - d.getFullYear(); var m = n.getMonth() - d.getMonth(); if (m < 0 || (m === 0 && n.getDate() < d.getDate())) a--; return a; }
  $('next2').addEventListener('click', function () {
    clearErrs(); var bad = false;
    if (!/^09\d{9}$/.test(normPhone($('phone').value))) { fieldErr('phone', 'Enter your mobile number, e.g. 0917 123 4567.'); bad = true; }
    if (passErr()) { fieldErr('password', passErr()); bad = true; }
    var nm = $('full_name').value.trim().replace(/\s+/g, ' ');
    if (!/^[A-Za-zÑñÀ-ÿ][A-Za-zÑñÀ-ÿ .'-]{2,79}$/.test(nm) || nm.split(' ').length < 2) { fieldErr('full_name', 'Type your full name exactly as on your ID.'); bad = true; }
    var bd = $('birthdate').value; if (!bd) { fieldErr('birthdate', 'Enter your birthdate.'); bad = true; } else if (age(bd) < 18) { fieldErr('birthdate', 'Riders must be at least 18 years old.'); bad = true; }
    var em = $('email').value.trim(); if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { fieldErr('email', 'Check your email, or leave it blank.'); bad = true; }
    if ($('address').value.trim().length < 5) { fieldErr('address', 'Enter your barangay and town.'); bad = true; }
    if (bad) return;
    // ask the store now if this mobile can apply, so nobody takes photos for nothing
    var nb = this; nb.disabled = true; nb.textContent = 'CHECKING…';
    T.post('rider-apply', { action: 'precheck', phone: normPhone($('phone').value) }).then(function (r) {
      nb.disabled = false; nb.textContent = 'NEXT';
      if (r && r.error) { fieldErr('phone', r.error); $('phone').focus(); return; }
      step(3);
    }).catch(function () { nb.disabled = false; nb.textContent = 'NEXT'; step(3); });
  });
  $('restart').addEventListener('click', function () {
    if (!confirm('Clear this form and start a new application?')) return;
    clearDraft(); location.replace(location.pathname);
  });

  /* ---------- 3. live camera ---------- */
  function stopCam() { cancelAnimationFrame(raf); if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; $('cam').hidden = true; document.body.style.overflow = ''; }
  $('camx').addEventListener('click', function () { if (history.state && history.state.rcam) history.back(); else stopCam(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-cam]'), function (b) { b.addEventListener('click', function () { openCam(b.dataset.cam); }); });

  // Keep the shutter button on screen in in-app browsers (Messenger, Facebook) where 100vh is taller than what you see.
  function fitCam() {
    var c = $('cam'), h = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    c.style.height = h + 'px'; c.style.setProperty('--camBar', c.querySelector('.bar').offsetHeight + 'px');
  }
  window.addEventListener('resize', function () { if (!$('cam').hidden) fitCam(); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', function () { if (!$('cam').hidden) fitCam(); });
  function openCam(kind) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast('This browser can’t open the camera. Please use Chrome or Safari on your phone.');
    camKind = kind; blinkSeen = false; eyesOpenSeen = false; faceOk = false; oneFace = false;
    $('guide').className = 'guide ' + (kind === 'selfie' ? 'face' : 'idcard');
    try { history.pushState({ rstep: CUR, rcam: 1 }, '', location.pathname + location.search); } catch (_e) {}
    $('say').textContent = 'Starting camera…'; $('snap').disabled = true; $('cam').hidden = false; document.body.style.overflow = 'hidden'; fitCam();
    navigator.mediaDevices.getUserMedia({ video: { facingMode: kind === 'selfie' ? 'user' : { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }).then(function (s) {
      stream = s; var v = $('vid'); v.srcObject = s; v.style.transform = kind === 'selfie' ? 'scaleX(-1)' : ''; return v.play();
    }).then(function () {
      if (kind === 'selfie') { $('say').textContent = 'Loading face check…'; return faceLoop(); }
      $('say').textContent = kind === 'id' ? 'Fit the FRONT of your ID inside the box, then tap the button.' : 'Fit the FRONT of your driver’s license inside the box, then tap the button.';
      $('snap').disabled = false;
    }).catch(function (e) {
      stopCam(); toast(e && e.name === 'NotAllowedError' ? 'Camera blocked. Allow camera access for this site in your browser settings, then try again.' : 'Couldn’t open the camera. Please try again.');
    });
  }

  function loadFace() {
    if (landmarker) return Promise.resolve(landmarker);
    var V = '1.5.0';
    return import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + V + '/vision_bundle.mjs').then(function (m) {
      return m.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + V + '/wasm').then(function (fs) {
        return m.FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' }, runningMode: 'VIDEO', numFaces: 2, outputFaceBlendshapes: true });
      });
    }).then(function (l) { landmarker = l; return l; });
  }
  function faceLoop() {
    return loadFace().then(function () {
      var v = $('vid'), last = -1;
      (function tick() {
        if (!stream) return;
        if (v.readyState >= 2 && v.currentTime !== last) {
          last = v.currentTime;
          var r = null; try { r = landmarker.detectForVideo(v, performance.now()); } catch (e) { r = null; }
          var n = r && r.faceLandmarks ? r.faceLandmarks.length : 0;
          oneFace = n === 1; faceOk = n >= 1;
          if (n === 0) $('say').textContent = 'Put your face inside the oval.';
          else if (n > 1) $('say').textContent = 'Only you in the photo, please.';
          else {
            var bs = {}; ((r.faceBlendshapes[0] || {}).categories || []).forEach(function (c) { bs[c.categoryName] = c.score; });
            var shut = Math.min(bs.eyeBlinkLeft || 0, bs.eyeBlinkRight || 0) > 0.55, open = Math.max(bs.eyeBlinkLeft || 0, bs.eyeBlinkRight || 0) < 0.3;
            if (open) eyesOpenSeen = true;
            if (eyesOpenSeen && shut) blinkSeen = true;
            $('say').textContent = blinkSeen ? '✓ Great. Look at the camera and tap the button.' : 'Now BLINK slowly once. Remove glasses, mask and cap.';
          }
          $('snap').disabled = !(oneFace && blinkSeen);
        }
        raf = requestAnimationFrame(tick);
      })();
    }).catch(function () {
      // face check couldn't load on this phone: still allow the live photo; the owner sees it was not checked
      $('say').textContent = 'Face check unavailable on this phone. Look straight at the camera and tap the button.'; $('snap').disabled = false;
    });
  }

  // The part of the video that sits inside the on-screen box (video is shown with object-fit: cover).
  function boxRect(v) {
    var vw = v.videoWidth, vh = v.videoHeight, er = v.getBoundingClientRect(), gr = $('guide').getBoundingClientRect();
    var sc = Math.max(er.width / vw, er.height / vh), ox = (er.width - vw * sc) / 2, oy = (er.height - vh * sc) / 2, pad = 0.06;
    var x = (gr.left - er.left - ox) / sc, y = (gr.top - er.top - oy) / sc, w = gr.width / sc, h = gr.height / sc;
    x -= w * pad; y -= h * pad; w *= 1 + 2 * pad; h *= 1 + 2 * pad;
    x = Math.max(0, x); y = Math.max(0, y); w = Math.min(vw - x, w); h = Math.min(vh - y, h);
    return w > 50 && h > 50 ? { x: x, y: y, w: w, h: h } : { x: 0, y: 0, w: vw, h: vh };
  }
  $('snap').addEventListener('click', function () {
    var v = $('vid'), w = v.videoWidth, h = v.videoHeight; if (!w) return;
    var kind = camKind, r = kind === 'selfie' ? { x: 0, y: 0, w: w, h: h } : boxRect(v);
    var max = kind === 'selfie' ? 900 : 1600, k = Math.min(1, max / Math.max(r.w, r.h));
    if (kind !== 'selfie' && Math.max(r.w, r.h) * k < 1000) k = Math.max(k, 1000 / Math.max(r.w, r.h)); // keep the card big enough to read
    var c = document.createElement('canvas'); c.width = Math.round(r.w * k); c.height = Math.round(r.h * k);
    var x = c.getContext('2d'); if (kind === 'selfie') { x.translate(c.width, 0); x.scale(-1, 1); } x.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
    var data = c.toDataURL('image/jpeg', 0.88);
    if (kind === 'selfie') { CHECK.face_found = faceOk; CHECK.one_face = oneFace; CHECK.blink_seen = blinkSeen; }
    if (history.state && history.state.rcam) history.back(); else stopCam();
    SHOT[kind] = data; $('im-' + kind).src = data; $('sh-' + kind).classList.add('done'); savePhotos(); saveDraft();
    if (kind === 'selfie') { $('tx-selfie').textContent = blinkSeen ? '✓ Live face with blink checked.' : 'Photo taken.'; return; }
    readCard(kind, c);
  });

  /* ID text reading on the phone → name and birthdate match (flags only) */
  var tess = null;
  function ocrLib() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (tess) return tess;
    tess = new Promise(function (ok, no) { var s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'; s.onload = function () { ok(window.Tesseract); }; s.onerror = no; document.head.appendChild(s); });
    return tess;
  }
  var MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  function birthFound(text, bd) {
    if (!bd) return false;
    var p = bd.split('-'), y = p[0], m = p[1], d = p[2], mi = Number(m) - 1, t = text.toUpperCase().replace(/\s+/g, ' ');
    var pats = [y + '[/\\-. ]' + m + '[/\\-. ]' + d, m + '[/\\-. ]' + d + '[/\\-. ]' + y, d + '[/\\-. ]' + m + '[/\\-. ]' + y,
      MONTHS[mi] + '[A-Z]*\\.? ?0?' + Number(d) + ',? ' + y, '0?' + Number(d) + ' ' + MONTHS[mi] + '[A-Z]*\\.?,? ' + y];
    return pats.some(function (p2) { return new RegExp(p2).test(t); });
  }
  function nameScore(text, name) {
    var t = ' ' + text.toUpperCase().replace(/[^A-ZÑ ]/g, ' ').replace(/\s+/g, ' ') + ' ';
    var parts = name.toUpperCase().replace(/[^A-ZÑ ]/g, ' ').split(/\s+/).filter(function (w) { return w.length >= 2; });
    if (!parts.length) return 0;
    return Math.round(100 * parts.filter(function (w) { return t.indexOf(w) > -1; }).length / parts.length);
  }
  function readCard(kind, canvas) {
    var tx = $('tx-' + kind); tx.textContent = 'Reading your card…';
    // grayscale + stronger contrast so small print on the card reads better
    var g = document.createElement('canvas'); g.width = canvas.width; g.height = canvas.height;
    var gx = g.getContext('2d'); gx.drawImage(canvas, 0, 0);
    try {
      var im = gx.getImageData(0, 0, g.width, g.height), px = im.data;
      for (var i = 0; i < px.length; i += 4) { var l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; l = Math.max(0, Math.min(255, (l - 128) * 1.6 + 128)); px[i] = px[i + 1] = px[i + 2] = l; }
      gx.putImageData(im, 0, 0);
    } catch (_e) { g = canvas; }
    ocrLib().then(function (Tz) { return Tz.recognize(g, 'eng'); }).then(function (r) {
      var text = (r && r.data && r.data.text) || '', nm = $('full_name').value.trim(), sc = nameScore(text, nm);
      if (kind === 'id') { CHECK.id_name_match = sc; CHECK.id_birthdate_found = birthFound(text, $('birthdate').value); CHECK.id_text_sample = text.replace(/\s+/g, ' ').slice(0, 200); }
      else CHECK.license_name_match = sc;
      tx.textContent = sc >= 60 ? '✓ We can read your name on it.' : 'We couldn’t read your name clearly. Retake it in better light, or keep it if it’s sharp.';
      saveDraft();
    }).catch(function () { tx.textContent = 'Photo taken. (Couldn’t read the text on this phone. The owner will check it.)'; });
  }

  $('next3').addEventListener('click', function () {
    clearErrs(); msg('m3', '');
    if (!$('id_type').value) return fieldErr('id_type', 'Choose which ID you’re showing.');
    var miss = ['id', 'license', 'selfie'].filter(function (k) { return !SHOT[k]; });
    if (miss.length) return msg('m3', 'Please take all three photos: ' + miss.map(function (k) { return { id: 'ID', license: 'driver’s license', selfie: 'face' }[k]; }).join(', ') + '.', 'bad');
    step(4);
  });

  /* ---------- 4. submit ---------- */
  document.addEventListener('click', function (e) { if (e.target && e.target.id === 'who4c') { e.preventDefault(); step(2); $('phone').focus(); } });
  $('submit').addEventListener('click', function () {
    clearErrs(); msg('m4', '');
    if (!$('agree').checked) return msg('m4', 'Please tick the box to agree to the privacy notice.', 'bad');
    if (!$('agree_terms').checked) return msg('m4', 'Please read and tick the box to accept the Independent rider terms.', 'bad');
    var pw = $('password').value; if (passErr()) { step(2); fieldErr('password', pw ? passErr() : 'Please type your password again. For your safety it isn’t saved while you fill in the form.'); $('password').focus(); return; }
    var b = this; b.disabled = true; b.textContent = 'SENDING…';
    T.post('rider-apply', {
      action: 'submit', phone: normPhone($('phone').value), full_name: $('full_name').value.trim(), birthdate: $('birthdate').value, email: $('email').value.trim(), address: $('address').value.trim(),
      id_type: $('id_type').value, vehicle_model: $('vehicle_model').value.trim(), vehicle_color: $('vehicle_color').value.trim(), plate_no: $('plate_no').value,
      id_photo: SHOT.id, license_photo: SHOT.license, selfie: SHOT.selfie, checks: CHECK, password: pw, agree: true, agree_terms: true
    }).then(function (r) {
      b.disabled = false; b.textContent = 'SUBMIT APPLICATION';
      if (r.ok) {
        clearDraft(); try { localStorage.setItem('tbb-rider-login', normPhone($('phone').value)); localStorage.setItem('tbb_rider_wait', JSON.stringify({ ref: r.ref, wait: r.wait })); } catch (_e) {}
        // the rider app shows the waiting screen, and signs them in by itself once approved
        var home = /onrender\.com$/.test(location.hostname) ? 'https://rider-tbb.onrender.com' : '';
        location.replace(home + '/rider.html#wait=' + encodeURIComponent(r.ref + '.' + r.wait)); return;
      }
      if (r.fields) {
        var f = r.fields;
        if (f.phone || f.password || f.full_name || f.birthdate || f.email || f.address) step(2); else if (f.id_type || f.id_photo || f.license_photo || f.selfie) step(3);
        showErrs(f); if (f.id_photo || f.license_photo || f.selfie) msg('m3', 'Please take the marked photo again.', 'bad');
        return;
      }
      msg('m4', r.error || 'We couldn’t send your application. Please try again.', 'bad');
    }).catch(function () { b.disabled = false; b.textContent = 'SUBMIT APPLICATION'; msg('m4', 'No connection. Your details are still here — try again.', 'bad'); });
  });
  try { history.replaceState({ rstep: 2 }, '', location.pathname + location.search); } catch (_e) {}
  restoreDraft();
})();
