/* The Brew Box — public rider application.
   Verify by SMS code or email link → details → 3 LIVE camera photos (ID, driver's license, face with blink) → motorcycle → submit.
   The phone itself reads the ID text (Tesseract.js) and checks for one live face that blinks (MediaPipe).
   Those are flags for the owner, who reviews every application; nothing here approves anyone automatically. */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var TICKET = null, SHOT = { id: null, license: null, selfie: null }, CHECK = { live_camera: true };
  var stream = null, camKind = null, landmarker = null, raf = 0, blinkSeen = false, eyesOpenSeen = false, faceOk = false, oneFace = false;

  function toast(t) { var e = $('toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { e.hidden = true; }, 3800); }
  function msg(id, t, kind) { var e = $(id); e.hidden = !t; e.textContent = t || ''; e.className = 'msg ' + (kind === 'bad' ? 'm-bad' : kind === 'ok' ? 'm-ok' : 'm-info'); }
  function step(n) {
    [0, 1, 2, 3, 4, 5].forEach(function (i) { $('s' + i).hidden = i !== n; });
    [1, 2, 3, 4].forEach(function (i) { $('st' + i).classList.toggle('on', i <= n); });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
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
  function normPhone(v) { var d = String(v || '').replace(/\D/g, ''); if (d.indexOf('63') === 0 && d.length === 12) d = '0' + d.slice(2); if (d.length === 10 && d[0] === '9') d = '0' + d; return d; }

  /* ---------- 1. mobile ---------- */
  $('send').addEventListener('click', function () {
    var p = normPhone($('phone').value), b = this; fieldErr('phone', '');
    if (!/^09\d{9}$/.test(p)) return fieldErr('phone', 'Enter your mobile number, e.g. 0917 123 4567.');
    b.disabled = true; msg('m1', 'Sending your code…');
    T.post('rider-apply', { action: 'otp_send', phone: p }).then(function (r) {
      b.disabled = false;
      if (r.error) return msg('m1', r.error, 'bad');
      msg('m1', 'Code sent to ' + p + '. It expires in 10 minutes.', 'ok'); $('codebox').hidden = false; b.textContent = 'TEXT A NEW CODE'; $('code').focus();
    }).catch(function () { b.disabled = false; msg('m1', 'No connection. Please try again.', 'bad'); });
  });
  function verified(r) {
    TICKET = r.ticket; $('phone').readOnly = true;
    if (r.email) { $('email').value = r.email; $('email').readOnly = true; }
    step(2); $('full_name').focus();
  }

  /* SMS code or email link */
  function vtab(which) {
    $('vt-sms').setAttribute('aria-selected', which === 'sms'); $('vt-email').setAttribute('aria-selected', which === 'email');
    $('vp-sms').hidden = which !== 'sms'; $('vp-email').hidden = which !== 'email'; msg('m1', '');
  }
  $('vt-sms').addEventListener('click', function () { vtab('sms'); });
  $('vt-email').addEventListener('click', function () { vtab('email'); });
  var WAIT = null, pollT = 0;
  function poll() {
    clearTimeout(pollT); if (!WAIT) return;
    T.post('rider-apply', { action: 'email_poll', wait: WAIT }).then(function (r) {
      if (r.state === 'verified' && r.ticket) { WAIT = null; $('ewait').hidden = true; msg('m1', '✓ Email verified.', 'ok'); return verified(r); }
      if (r.state === 'expired') { WAIT = null; $('ewait').hidden = true; return msg('m1', 'That link expired. Send a new one.', 'bad'); }
      pollT = setTimeout(poll, 3000);
    }).catch(function () { pollT = setTimeout(poll, 6000); });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && WAIT) poll(); });
  $('esend').addEventListener('click', function () {
    var p = normPhone($('phone').value), e = $('vemail').value.trim().toLowerCase(), b = this; fieldErr('phone', ''); fieldErr('vemail', '');
    if (!/^09\d{9}$/.test(p)) return fieldErr('phone', 'Enter your mobile number, e.g. 0917 123 4567.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e)) return fieldErr('vemail', 'Enter a valid email address.');
    b.disabled = true; msg('m1', 'Sending your link…');
    T.post('rider-apply', { action: 'email_send', email: e, phone: p }).then(function (r) {
      b.disabled = false;
      if (r.error || !r.wait) return msg('m1', r.error || 'We couldn’t send the email.', 'bad');
      WAIT = r.wait; msg('m1', 'Link sent to ' + e + '. It expires in 30 minutes.', 'ok'); $('ewait').hidden = false; b.textContent = 'SEND A NEW LINK'; poll();
    }).catch(function () { b.disabled = false; msg('m1', 'No connection. Please try again.', 'bad'); });
  });
  /* opened from the email: confirm the link */
  var vq = new URLSearchParams(location.search).get('verify');
  if (vq) {
    history.replaceState(null, '', location.pathname); step(0);
    T.post('rider-apply', { action: 'email_confirm', token: vq }).then(function (r) {
      $('h0').textContent = r.ok ? '✓ Email verified' : 'Link not valid';
      $('m0').textContent = r.ok ? 'Go back to your application page — it continues by itself. You can close this tab.' : (r.error || 'Ask for a new link.');
    }).catch(function () { $('h0').textContent = 'No connection'; $('m0').textContent = 'Open the link again when you’re online.'; });
  }

  $('verify').addEventListener('click', function () {
    var p = normPhone($('phone').value), c = $('code').value.replace(/\D/g, ''), b = this; fieldErr('code', '');
    if (c.length !== 6) return fieldErr('code', 'Enter the 6-digit code.');
    b.disabled = true;
    T.post('rider-apply', { action: 'otp_verify', phone: p, code: c }).then(function (r) {
      b.disabled = false;
      if (!r.ticket) return fieldErr('code', r.error || 'That code isn’t right.');
      verified(r);
    }).catch(function () { b.disabled = false; msg('m1', 'No connection. Please try again.', 'bad'); });
  });

  /* ---------- 2. about you ---------- */
  function age(bd) { var d = new Date(bd + 'T00:00:00'), n = new Date(), a = n.getFullYear() - d.getFullYear(); var m = n.getMonth() - d.getMonth(); if (m < 0 || (m === 0 && n.getDate() < d.getDate())) a--; return a; }
  $('next2').addEventListener('click', function () {
    clearErrs(); var bad = false;
    var nm = $('full_name').value.trim().replace(/\s+/g, ' ');
    if (!/^[A-Za-zÑñÀ-ÿ][A-Za-zÑñÀ-ÿ .'-]{2,79}$/.test(nm) || nm.split(' ').length < 2) { fieldErr('full_name', 'Type your full name exactly as on your ID.'); bad = true; }
    var bd = $('birthdate').value; if (!bd) { fieldErr('birthdate', 'Enter your birthdate.'); bad = true; } else if (age(bd) < 18) { fieldErr('birthdate', 'Riders must be at least 18 years old.'); bad = true; }
    var em = $('email').value.trim(); if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { fieldErr('email', 'Check your email, or leave it blank.'); bad = true; }
    if ($('address').value.trim().length < 5) { fieldErr('address', 'Enter your barangay and town.'); bad = true; }
    if (!bad) step(3);
  });

  /* ---------- 3. live camera ---------- */
  function stopCam() { cancelAnimationFrame(raf); if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; $('cam').hidden = true; document.body.style.overflow = ''; }
  $('camx').addEventListener('click', stopCam);
  Array.prototype.forEach.call(document.querySelectorAll('[data-cam]'), function (b) { b.addEventListener('click', function () { openCam(b.dataset.cam); }); });

  function openCam(kind) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast('This browser can’t open the camera. Please use Chrome or Safari on your phone.');
    camKind = kind; blinkSeen = false; eyesOpenSeen = false; faceOk = false; oneFace = false;
    $('guide').className = 'guide ' + (kind === 'selfie' ? 'face' : 'card');
    $('say').textContent = 'Starting camera…'; $('snap').disabled = true; $('cam').hidden = false; document.body.style.overflow = 'hidden';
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

  $('snap').addEventListener('click', function () {
    var v = $('vid'), w = v.videoWidth, h = v.videoHeight; if (!w) return;
    var max = camKind === 'selfie' ? 900 : 1600, k = Math.min(1, max / Math.max(w, h));
    var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    var x = c.getContext('2d'); if (camKind === 'selfie') { x.translate(c.width, 0); x.scale(-1, 1); } x.drawImage(v, 0, 0, c.width, c.height);
    var data = c.toDataURL('image/jpeg', 0.85), kind = camKind;
    if (kind === 'selfie') { CHECK.face_found = faceOk; CHECK.one_face = oneFace; CHECK.blink_seen = blinkSeen; }
    stopCam();
    SHOT[kind] = data; $('im-' + kind).src = data; $('sh-' + kind).classList.add('done');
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
    ocrLib().then(function (Tz) { return Tz.recognize(canvas, 'eng'); }).then(function (r) {
      var text = (r && r.data && r.data.text) || '', nm = $('full_name').value.trim(), sc = nameScore(text, nm);
      if (kind === 'id') { CHECK.id_name_match = sc; CHECK.id_birthdate_found = birthFound(text, $('birthdate').value); CHECK.id_text_sample = text.replace(/\s+/g, ' ').slice(0, 200); }
      else CHECK.license_name_match = sc;
      tx.textContent = sc >= 60 ? '✓ We can read your name on it.' : 'We couldn’t read your name clearly. Retake it in better light, or keep it if it’s sharp.';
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
  $('submit').addEventListener('click', function () {
    clearErrs(); msg('m4', '');
    if (!$('agree').checked) return msg('m4', 'Please tick the box to agree to the privacy notice.', 'bad');
    var b = this; b.disabled = true; b.textContent = 'SENDING…';
    T.post('rider-apply', {
      action: 'submit', ticket: TICKET, full_name: $('full_name').value.trim(), birthdate: $('birthdate').value, email: $('email').value.trim(), address: $('address').value.trim(),
      id_type: $('id_type').value, vehicle_model: $('vehicle_model').value.trim(), vehicle_color: $('vehicle_color').value.trim(), plate_no: $('plate_no').value,
      id_photo: SHOT.id, license_photo: SHOT.license, selfie: SHOT.selfie, checks: CHECK, agree: true
    }).then(function (r) {
      b.disabled = false; b.textContent = 'SUBMIT APPLICATION';
      if (r.ok) { $('ref').textContent = r.ref; step(5); return; }
      if (r.restart) { msg('m1', r.error, 'bad'); TICKET = null; $('phone').readOnly = false; $('email').readOnly = false; return step(1); }
      if (r.fields) {
        var f = r.fields;
        if (f.full_name || f.birthdate || f.email || f.address) step(2); else if (f.id_type || f.id_photo || f.license_photo || f.selfie) step(3);
        showErrs(f); if (f.id_photo || f.license_photo || f.selfie) msg('m3', 'Please take the marked photo again.', 'bad');
        return;
      }
      msg('m4', r.error || 'We couldn’t send your application. Please try again.', 'bad');
    }).catch(function () { b.disabled = false; b.textContent = 'SUBMIT APPLICATION'; msg('m4', 'No connection. Your details are still here — try again.', 'bad'); });
  });
})();
