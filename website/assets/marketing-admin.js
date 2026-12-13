/* Back office › Marketing (website items 11-12): promos & bundles, picture/video ads, email/SMS campaigns.
   Rights are enforced by the database ('marketing' permission policies) and admin-api; this page only draws. */
(function () {
  var A = window.TBBAdm; if (!A || !document.getElementById('t-marketing')) return;
  var sb = A.sb, esc = A.esc, toast = A.toast, $ = function (id) { return document.getElementById(id); };
  var promos = [], loaded = false, countTimer = null, lastCount = null;
  var pub = function (p) { return window.TBB.SUPABASE_URL + '/storage/v1/object/public/marketing/' + p.split('/').map(encodeURIComponent).join('/'); };
  var iso = function (v) { return v ? new Date(v).toISOString() : null; };
  var local = function (v) { if (!v) return ''; var d = new Date(v); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  var when = function (v) { return v ? new Date(v).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
  var peso = function (n) { return n == null ? '' : '₱' + Number(n).toLocaleString('en-PH'); };
  function rid() { var a = new Uint8Array(9); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  function shrink(file, max) {
    return new Promise(function (res, rej) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () { var k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); c.toBlob(function (b) { b ? res(b) : rej(new Error('Could not read that picture.')); }, 'image/jpeg', 0.85); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('Could not read that picture.')); };
      img.src = url;
    });
  }
  function upload(folder, file) {
    var isVid = /^video\/(mp4|webm)$/.test(file.type), isImg = /^image\/(jpeg|png|webp)$/.test(file.type);
    if (!isVid && !isImg) return Promise.reject(new Error('Use a JPG, PNG or WebP picture, or an MP4/WebM video.'));
    if (isVid && file.size > 30 * 1024 * 1024) return Promise.reject(new Error('That video is over 30 MB. Trim or compress it first.'));
    var ext = isVid ? (file.type === 'video/mp4' ? 'mp4' : 'webm') : 'jpg', path = folder + '/' + rid() + '.' + ext;
    return (isVid ? Promise.resolve(file) : shrink(file, 1600)).then(function (blob) {
      return sb.storage.from('marketing').upload(path, blob, { contentType: isVid ? file.type : 'image/jpeg', upsert: false });
    }).then(function (r) { if (r.error) throw new Error('Upload failed: ' + r.error.message); return { path: path, kind: isVid ? 'video' : 'image' }; });
  }
  function fail(e) { toast((e && e.message) || 'Something went wrong. Try again.', true); }
  function check(r) { if (r.error) throw new Error(r.error.message); return r.data; }

  /* ---------- promos & bundles ---------- */
  function loadPromos() {
    return sb.from('promos').select('*').order('sort').order('created_at', { ascending: false }).then(check).then(function (d) {
      promos = d || [];
      var now = Date.now();
      $('mk-plist').innerHTML = promos.length ? promos.map(function (p) {
        var live = p.active && (!p.starts_at || Date.parse(p.starts_at) <= now) && (!p.ends_at || Date.parse(p.ends_at) > now);
        return '<div class="tm" data-id="' + p.id + '" style="display:flex;flex-direction:row;gap:12px;align-items:center;flex-wrap:wrap">' +
          (p.photo_path ? '<img src="' + esc(pub(p.photo_path)) + '" alt="" width="64" height="48" style="width:64px;height:48px;object-fit:cover;border-radius:8px">' : '') +
          '<div style="flex:1;min-width:200px"><strong>' + esc(p.title) + '</strong> <span class="chip">' + (p.kind === 'bundle' ? 'Bundle' : 'Promo') + '</span> ' + (live ? '<span class="pill ok">LIVE</span>' : p.active ? '<span class="pill wait">SCHEDULED / ENDED</span>' : '<span class="pill">OFF</span>') +
          '<div style="font-size:13px;color:#4A3B2C">' + esc([peso(p.price), p.audience !== 'all' ? 'for ' + p.audience : '', p.starts_at ? 'from ' + when(p.starts_at) : '', p.ends_at ? 'until ' + when(p.ends_at) : ''].filter(Boolean).join(' · ')) + '</div></div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="abtn" type="button" data-pedit>EDIT</button><button class="abtn ghost" type="button" data-ptoggle>' + (p.active ? 'SWITCH OFF' : 'SWITCH ON') + '</button><button class="abtn ghost" type="button" data-pdel>DELETE</button></div></div>';
      }).join('') : '<p style="color:#6B5A45">No promos yet.</p>';
      var sel = $('mk-cpromo'), cur = sel.value;
      sel.innerHTML = '<option value="">None</option>' + promos.map(function (p) { return '<option value="' + p.id + '">' + esc(p.title) + '</option>'; }).join('');
      sel.value = cur;
    }).catch(fail);
  }
  function clearPromo() { ['mk-pid', 'mk-ptitle', 'mk-pbody', 'mk-pprice', 'mk-pwas', 'mk-pstart', 'mk-pend', 'mk-pphoto'].forEach(function (k) { $(k).value = ''; }); $('mk-pkind').value = 'promo'; $('mk-paud').value = 'all'; $('mk-pactive').checked = true; $('mk-psave').textContent = 'SAVE PROMO'; }
  $('mk-pclear').onclick = clearPromo;
  $('mk-pform').addEventListener('submit', function (e) {
    e.preventDefault();
    var title = $('mk-ptitle').value.trim(); if (title.length < 2) return toast('Give the promo a title.', true);
    var num = function (id) { var v = $(id).value.trim(); return v === '' ? null : Math.round(Number(v)); };
    var row = { kind: $('mk-pkind').value, title: title, body: $('mk-pbody').value.trim() || null, price: num('mk-pprice'), was_price: num('mk-pwas'), audience: $('mk-paud').value, starts_at: iso($('mk-pstart').value), ends_at: iso($('mk-pend').value), active: $('mk-pactive').checked, updated_at: new Date().toISOString() };
    if (row.starts_at && row.ends_at && row.ends_at <= row.starts_at) return toast('The end must be after the start.', true);
    var id = $('mk-pid').value, file = $('mk-pphoto').files[0], b = $('mk-psave'); b.disabled = true;
    (file ? upload('promos', file).then(function (u) { if (u.kind !== 'image') throw new Error('Promos take a picture, not a video. Put videos under Ads.'); row.photo_path = u.path; }) : Promise.resolve())
      .then(function () { return id ? sb.from('promos').update(row).eq('id', id) : sb.from('promos').insert(row); })
      .then(check).then(function () { toast('Promo saved.'); clearPromo(); loadPromos(); })
      .catch(fail).then(function () { b.disabled = false; });
  });
  $('mk-plist').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var id = b.closest('[data-id]').dataset.id, p = promos.filter(function (x) { return x.id === id; })[0]; if (!p) return;
    if (b.hasAttribute('data-pedit')) {
      $('mk-pid').value = p.id; $('mk-pkind').value = p.kind; $('mk-ptitle').value = p.title; $('mk-pbody').value = p.body || ''; $('mk-pprice').value = p.price == null ? '' : p.price; $('mk-pwas').value = p.was_price == null ? '' : p.was_price; $('mk-paud').value = p.audience; $('mk-pstart').value = local(p.starts_at); $('mk-pend').value = local(p.ends_at); $('mk-pactive').checked = p.active; $('mk-psave').textContent = 'SAVE CHANGES';
      $('mk-pform').scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
    }
    if (b.hasAttribute('data-ptoggle')) { sb.from('promos').update({ active: !p.active, updated_at: new Date().toISOString() }).eq('id', id).then(check).then(loadPromos).catch(fail); return; }
    if (b.hasAttribute('data-pdel')) {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'TAP AGAIN TO DELETE'; return; }
      sb.from('promos').delete().eq('id', id).then(check).then(function () { if (p.photo_path) sb.storage.from('marketing').remove([p.photo_path]); toast('Promo deleted.'); loadPromos(); }).catch(fail);
    }
  });

  /* ---------- ads ---------- */
  var ads = [];
  function loadAds() {
    return sb.from('ads').select('*').order('sort').order('created_at', { ascending: false }).then(check).then(function (d) {
      ads = d || [];
      $('mk-alist').innerHTML = ads.length ? ads.map(function (a) {
        var m = a.media_kind === 'video' ? '<video src="' + esc(pub(a.media_path)) + '" muted playsinline preload="metadata" width="120" height="68" style="width:120px;height:68px;object-fit:cover;border-radius:8px;background:#000"></video>' : '<img src="' + esc(pub(a.media_path)) + '" alt="" width="120" height="68" style="width:120px;height:68px;object-fit:cover;border-radius:8px">';
        return '<div class="tm" data-id="' + a.id + '" style="display:flex;flex-direction:row;gap:12px;align-items:center;flex-wrap:wrap">' + m +
          '<div style="flex:1;min-width:200px"><strong>' + esc(a.title) + '</strong> <span class="chip">' + (a.media_kind === 'video' ? 'Video' : 'Picture') + ' · ' + ({ home: 'Home', menu: 'Menu', both: 'Home + menu' }[a.placement]) + '</span> ' + (a.active ? '<span class="pill ok">ON</span>' : '<span class="pill">OFF</span>') +
          '<div style="font-size:13px;color:#4A3B2C">' + esc([a.link_url ? '→ ' + a.link_url : '', a.starts_at ? 'from ' + when(a.starts_at) : '', a.ends_at ? 'until ' + when(a.ends_at) : ''].filter(Boolean).join(' · ')) + '</div></div>' +
          '<div style="display:flex;gap:6px"><button class="abtn ghost" type="button" data-atoggle>' + (a.active ? 'SWITCH OFF' : 'SWITCH ON') + '</button><button class="abtn ghost" type="button" data-adel>DELETE</button></div></div>';
      }).join('') : '<p style="color:#6B5A45">No ads yet.</p>';
    }).catch(fail);
  }
  $('mk-aform').addEventListener('submit', function (e) {
    e.preventDefault();
    var title = $('mk-atitle').value.trim(), file = $('mk-afile').files[0], link = $('mk-alink').value.trim();
    if (title.length < 2) return toast('Give the ad a title.', true);
    if (!file) return toast('Choose a picture or video.', true);
    if (link && !/^(https:\/\/|\/|[a-z0-9-]+\.html)/i.test(link)) return toast('Links must start with https:// or be a page like menu.html.', true);
    var b = $('mk-asave'); b.disabled = true; $('mk-aprog').textContent = 'Uploading…';
    upload('ads', file).then(function (u) {
      return sb.from('ads').insert({ title: title, media_path: u.path, media_kind: u.kind, link_url: link || null, placement: $('mk-aplace').value, starts_at: iso($('mk-astart').value), ends_at: iso($('mk-aend').value) });
    }).then(check).then(function () { toast('Ad uploaded and switched on.'); ['mk-atitle', 'mk-afile', 'mk-alink', 'mk-astart', 'mk-aend'].forEach(function (k) { $(k).value = ''; }); loadAds(); })
      .catch(fail).then(function () { b.disabled = false; $('mk-aprog').textContent = ''; });
  });
  $('mk-alist').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var id = b.closest('[data-id]').dataset.id, a = ads.filter(function (x) { return x.id === id; })[0]; if (!a) return;
    if (b.hasAttribute('data-atoggle')) { sb.from('ads').update({ active: !a.active }).eq('id', id).then(check).then(loadAds).catch(fail); return; }
    if (b.hasAttribute('data-adel')) {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'TAP AGAIN TO DELETE'; return; }
      sb.from('ads').delete().eq('id', id).then(check).then(function () { sb.storage.from('marketing').remove([a.media_path]); toast('Ad deleted.'); loadAds(); }).catch(fail);
    }
  });

  /* ---------- campaigns ---------- */
  var sender = { has_key: false, marketing_from: null }, camps = [];
  var M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  $('mk-cbday').innerHTML = '<option value="">Any</option>' + M.map(function (m, i) { return '<option value="' + (i + 1) + '">' + m + '</option>'; }).join('');
  function audience() {
    var a = {}, t = $('mk-ctier').value, bd = $('mk-cbday').value, act = $('mk-cact').value;
    if (t !== 'all') a.tier = t; if (bd) a.birthday_month = Number(bd);
    if (act === 'a30') a.active_days = 30; else if (act) a.inactive_days = Number(act.slice(1));
    return a;
  }
  function audText(a) { a = a || {}; return [a.tier ? a.tier[0].toUpperCase() + a.tier.slice(1) + ' tier' : 'All tiers', a.birthday_month ? 'birthday in ' + M[a.birthday_month - 1] : '', a.active_days ? 'ordered in last ' + a.active_days + ' days' : '', a.inactive_days ? 'no order in ' + a.inactive_days + ' days' : ''].filter(Boolean).join(' · '); }
  function count(chan, aud) { return sb.rpc('campaign_count', { p_channel: chan, p_aud: aud }).then(check); }
  function liveCount() {
    clearTimeout(countTimer); $('mk-count').textContent = 'Counting…';
    countTimer = setTimeout(function () {
      var chan = $('mk-cchan').value;
      count(chan, audience()).then(function (n) { lastCount = n; $('mk-count').textContent = 'This reaches ' + n + ' customer' + (n === 1 ? '' : 's') + ' (opted in, with ' + (chan === 'email' ? 'an email address' : 'a mobile number') + ').'; })
        .catch(function (e) { $('mk-count').textContent = 'Could not count: ' + ((e && e.message) || 'try again'); });
    }, 300);
  }
  function smsLen() { var n = $('mk-cbody').value.length, sms = $('mk-cchan').value === 'sms'; $('mk-clen').textContent = sms ? n + ' characters · ' + Math.max(1, Math.ceil(n / 153)) + ' text' + (n > 160 ? 's' : '') + ' per person' : n + ' / 2000'; }
  ['mk-cchan', 'mk-ctier', 'mk-cbday', 'mk-cact'].forEach(function (k) { $(k).addEventListener('change', function () { $('mk-csubj-w').hidden = $('mk-cchan').value !== 'email'; smsLen(); liveCount(); }); });
  $('mk-cbody').addEventListener('input', smsLen);
  function drawSender() {
    var s = sender, owner = A.isOwner();
    $('mk-sender').innerHTML = '<strong>Email sending:</strong> ' + (s.has_key && s.marketing_from ? '✓ Ready. Sends from <code>' + esc(s.marketing_from) + '</code>.' : (!s.has_key ? 'Not ready: the Resend email key isn’t set (Payments tab). ' : '') + (!s.marketing_from ? 'Not ready: no sender address on your own domain yet. ' : '')) +
      '<br><strong>SMS:</strong> not connected yet. You can draft texts and see the count; sending starts once an SMS provider is connected.' +
      (owner ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:flex-end"><div class="field" style="flex:1;min-width:240px"><label for="mk-from">Sender address (owner only)</label><input id="mk-from" maxlength="120" placeholder="The Brew Box &lt;promos@yourdomain.com&gt;" value="' + esc(s.marketing_from || '') + '"></div><button class="abtn primary" id="mk-fromsave" type="button">SAVE SENDER</button></div>' : '');
    var fb = $('mk-fromsave'); if (fb) fb.onclick = function () {
      fb.disabled = true;
      A.api('marketing_sender', { marketing_from: $('mk-from').value.trim() }).then(function (d) { fb.disabled = false; if (d.error) return toast(d.error, true); sender = d; drawSender(); drawCamps(); toast('Sender saved.'); }).catch(function (e) { fb.disabled = false; fail(e); });
    };
  }
  function loadSender() { return A.api('marketing_sender').then(function (d) { if (d.error) return toast(d.error, true); sender = d; drawSender(); }).catch(fail); }
  function drawCamps() {
    var ready = sender.has_key && sender.marketing_from;
    $('mk-clist').innerHTML = camps.length ? camps.map(function (c) {
      var st = { draft: '<span class="pill">DRAFT</span>', sending: '<span class="pill wait">SENDING</span>', sent: '<span class="pill ok">SENT</span>', failed: '<span class="pill bad">FAILED</span>' }[c.status];
      var act = c.status !== 'draft' ? '' : c.channel === 'email'
        ? '<button class="abtn primary" type="button" data-csend' + (ready ? '' : ' disabled title="Set up email sending first"') + '>SEND NOW…</button><button class="abtn ghost" type="button" data-cdel>DELETE</button>'
        : '<button class="abtn" type="button" data-ccount>COUNT</button><span style="font-size:13px;color:#6B5A45">Sends once an SMS provider is connected.</span><button class="abtn ghost" type="button" data-cdel>DELETE</button>';
      return '<div class="tm" data-id="' + c.id + '" style="display:flex;flex-direction:column;gap:6px">' +
        '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span><strong>' + esc(c.name) + '</strong> <span class="chip">' + (c.channel === 'email' ? 'Email' : 'SMS') + '</span></span>' + st + '</div>' +
        '<div style="font-size:13px;color:#4A3B2C">' + esc(audText(c.audience)) + (c.status !== 'draft' ? ' · ' + (c.sent_count || 0) + ' of ' + (c.recipients || 0) + ' sent' + (c.failed_count ? ', ' + c.failed_count + ' failed' : '') + (c.sent_at ? ' · ' + when(c.sent_at) : '') : ' · saved ' + when(c.created_at)) + '</div>' +
        (c.last_error ? '<div class="err">' + esc(c.last_error) + '</div>' : '') +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center" data-row>' + act + '</div></div>';
    }).join('') : '<p style="color:#6B5A45">No campaigns yet.</p>';
  }
  function loadCamps() { return sb.from('campaigns').select('*').order('created_at', { ascending: false }).limit(50).then(check).then(function (d) { camps = d || []; drawCamps(); }).catch(fail); }
  $('mk-cform').addEventListener('submit', function (e) {
    e.preventDefault();
    var chan = $('mk-cchan').value, name = $('mk-cname').value.trim(), body = $('mk-cbody').value.trim(), subj = $('mk-csubj').value.trim();
    if (name.length < 2) return toast('Name the campaign.', true);
    if (body.length < 2) return toast('Write the message.', true);
    if (chan === 'email' && !subj) return toast('Add an email subject.', true);
    var b = $('mk-csave'); b.disabled = true;
    sb.from('campaigns').insert({ channel: chan, name: name, subject: chan === 'email' ? subj : null, body: body, promo_id: chan === 'email' ? ($('mk-cpromo').value || null) : null, audience: audience() })
      .then(check).then(function () { toast('Draft saved. Send it from the list below.'); ['mk-cname', 'mk-cbody', 'mk-csubj'].forEach(function (k) { $(k).value = ''; }); smsLen(); loadCamps(); })
      .catch(fail).then(function () { b.disabled = false; });
  });
  $('mk-clist').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var row = b.closest('[data-id]'), id = row.dataset.id, c = camps.filter(function (x) { return x.id === id; })[0]; if (!c) return;
    var bar = row.querySelector('[data-row]');
    if (b.hasAttribute('data-cdel')) {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'TAP AGAIN TO DELETE'; return; }
      sb.from('campaigns').delete().eq('id', id).then(check).then(function () { toast('Draft deleted.'); loadCamps(); }).catch(fail); return;
    }
    if (b.hasAttribute('data-ccount')) { b.disabled = true; count(c.channel, c.audience).then(function (n) { b.disabled = false; b.textContent = n + ' CUSTOMER' + (n === 1 ? '' : 'S'); }).catch(function (er) { b.disabled = false; fail(er); }); return; }
    if (b.hasAttribute('data-csend')) {
      b.disabled = true;
      count('email', c.audience).then(function (n) {
        if (!n) { b.disabled = false; return toast('No opted-in customers match this list.', true); }
        bar.innerHTML = '<strong>Send “' + esc(c.subject || c.name) + '” to ' + n + ' customer' + (n === 1 ? '' : 's') + ' now? This can’t be undone.</strong><button class="abtn primary" type="button" data-cgo="' + n + '">YES, SEND TO ' + n + '</button><button class="abtn ghost" type="button" data-cno>CANCEL</button>';
      }).catch(function (er) { b.disabled = false; fail(er); });
      return;
    }
    if (b.hasAttribute('data-cno')) { drawCamps(); return; }
    if (b.hasAttribute('data-cgo')) {
      b.disabled = true; b.textContent = 'SENDING…';
      A.api('campaign_send', { id: id, expect: Number(b.dataset.cgo) }).then(function (d) {
        if (d.error) toast(d.error, true); else toast('Sent to ' + (d.sent || 0) + ' customer' + (d.sent === 1 ? '' : 's') + (d.failed ? ', ' + d.failed + ' failed' : '') + '.');
        loadCamps();
      }).catch(function (er) { fail(er); loadCamps(); });
    }
  });

  window.TBBMarketing = {
    load: function () {
      if (!A.can('marketing')) return;
      if (!loaded) { loaded = true; smsLen(); }
      loadPromos(); loadAds(); loadSender().then(loadCamps); liveCount();
    }
  };
  // the tab may already be open from the URL (#marketing) before this file loaded
  if (location.hash === '#marketing' && !$('t-marketing').hidden) window.TBBMarketing.load();
})();
