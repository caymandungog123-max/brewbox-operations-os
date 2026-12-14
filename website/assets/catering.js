/* Moments with TBB — catering page. Content comes from the back office (catering_settings);
   drinks and cup sizes come live from our menu. Inquiries go to the member function, never straight to the database. */
(function () {
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var FOOD = ['Food', 'Pasta', 'Desserts', 'Pastries'];
  var st = null, eventType = '';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function phToday(add) { return new Date(Date.now() + 8 * 3600e3 + (add || 0) * 864e5).toISOString().slice(0, 10); }
  function chip(label, group, single) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = label; b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () {
      if (single) { Array.prototype.forEach.call(group.querySelectorAll('.chip'), function (x) { x.setAttribute('aria-pressed', 'false'); }); b.setAttribute('aria-pressed', 'true'); eventType = label; err('event_type'); }
      else b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    });
    group.appendChild(b); return b;
  }
  function picked(box) { return Array.prototype.map.call(box.querySelectorAll('.chip[aria-pressed="true"]'), function (b) { return b.textContent; }); }
  function err(k, m) { var e = $('e-' + k); if (!e) return; e.textContent = m || ''; e.hidden = !m; var i = $('ct-' + ({ event_date: 'date', event_type: 'types', hours: 'hours' }[k] || k)); if (i) i.setAttribute('aria-invalid', m ? 'true' : 'false'); }

  function applySettings(s) {
    st = s || {};
    if (st.headline) { $('ct-headline').textContent = st.headline; document.title = st.headline + ' — Coffee Bar Catering · The Brew Box'; }
    if (st.tagline) $('ct-tagline').textContent = st.tagline;
    if (st.intro) $('ct-intro').textContent = st.intro;
    var hl = Array.isArray(st.highlights) ? st.highlights : [];
    $('ct-highlights').innerHTML = hl.map(function (h, i) { return '<div class="hl"><b>' + String(i + 1).padStart(2, '0') + '</b><span style="font-size:17px">' + esc(h) + '</span></div>'; }).join('');
    var pk = Array.isArray(st.packages) ? st.packages.filter(function (p) { return p && p.name; }) : [];
    $('ct-pk-wrap').hidden = !pk.length; $('ct-pkg-field').hidden = !pk.length;
    $('ct-packages').innerHTML = pk.map(function (p) { return '<article class="pk"><h3 style="font-size:24px">' + esc(p.name) + '</h3>' + (p.price_note ? '<div style="font-weight:800;color:#3F6421">' + esc(p.price_note) + '</div>' : '') + (p.description ? '<p style="color:#4A3B2C;font-size:15px">' + esc(p.description) + '</p>' : '') + '</article>'; }).join('');
    $('ct-pkg').innerHTML = '<option value="">Help me choose</option>' + pk.map(function (p) { return '<option>' + esc(p.name) + '</option>'; }).join('');
    var types = Array.isArray(st.event_types) && st.event_types.length ? st.event_types : ['Wedding', 'Birthday', 'Corporate event', 'Other'];
    var tbox = $('ct-types'); tbox.innerHTML = ''; types.forEach(function (t) { chip(t, tbox, true); });
    var rules = [];
    if (st.min_pax) rules.push('Minimum ' + st.min_pax + ' guests');
    if (st.lead_days) rules.push('book at least ' + st.lead_days + ' days ahead');
    if (st.note) rules.push(st.note);
    $('ct-rules').hidden = !rules.length; $('ct-rules').textContent = rules.join(' · ');
    $('ct-date').min = phToday(st.lead_days || 0); $('ct-date').max = phToday(730);
    if (st.min_pax) $('ct-pax').min = st.min_pax;
    var closed = st.accepting === false; $('ct-closed').hidden = !closed; $('ct-form').hidden = closed;
  }
  function applyMenu(list) {
    var drinks = (list || []).filter(function (p) { return p.available !== false && FOOD.indexOf(p.category) < 0; });
    var box = $('ct-drinks'); box.innerHTML = '';
    if (!drinks.length) { box.innerHTML = '<span class="hint">Tell us your favorites in Customizations below.</span>'; return; }
    var cats = []; drinks.forEach(function (p) { if (cats.indexOf(p.category) < 0) cats.push(p.category); });
    cats.forEach(function (c) {
      var wrap = document.createElement('div'); wrap.style.cssText = 'width:100%;display:flex;flex-wrap:wrap;gap:8px;align-items:center';
      var h = document.createElement('span'); h.className = 'hint'; h.style.cssText = 'width:100%;font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:11.5px;margin-top:4px'; h.textContent = c; wrap.appendChild(h);
      drinks.filter(function (p) { return p.category === c; }).forEach(function (p) { chip(p.name, wrap, false); });
      box.appendChild(wrap);
    });
    var sizes = []; drinks.forEach(function (p) { (p.sizes || []).forEach(function (z) { if (z && z.label && sizes.indexOf(z.label) < 0) sizes.push(z.label); }); });
    var sb = $('ct-sizes'); sb.innerHTML = ''; sizes.forEach(function (z) { chip(z, sb, false); });
    if (!sizes.length) sb.innerHTML = '<span class="hint">We’ll suggest sizes with your quote.</span>';
  }

  // settings first (they say which drinks are offered and which photos to show), then the menu
  var sP = T.rest('catering_settings?id=eq.1&select=*').then(function (r) { return r && r[0]; }).catch(function () { return {}; });
  var mP = T.rest('products?select=id,name,category,sizes,available,sort&order=sort').catch(function () { return []; });
  sP.then(function (s) {
    applySettings(s);
    var M = T.SUPABASE_URL + '/storage/v1/object/public/site-media/';
    if (s && s.hero_path) { $('ct-hero-img').src = M + s.hero_path; $('ct-hero-wrap').hidden = false; } // no default hero photo: shows only when one is uploaded in the back office
    if (s && s.photo2_path) $('ct-p2-img').src = M + s.photo2_path;
    mP.then(function (list) { var pick = s && Array.isArray(s.drinks) && s.drinks.length ? s.drinks : null; applyMenu(pick ? (list || []).filter(function (p) { return pick.indexOf(p.id) > -1; }) : list); });
  });

  $('ct-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var ph = $('ct-phone').value.replace(/[\s-]/g, ''); if (ph.indexOf('+63') === 0) ph = '0' + ph.slice(3);
    var body = {
      action: 'catering', name: $('ct-name').value.trim(), phone: ph, email: $('ct-email').value.trim(),
      event_type: eventType, celebrants: $('ct-celebrants').value.trim(), concept: $('ct-concept').value.trim(),
      event_date: $('ct-date').value, start_time: $('ct-time').value, hours: $('ct-hours').value, venue: $('ct-venue').value.trim(), city: $('ct-city').value.trim(),
      pax: $('ct-pax').value, drinks: picked($('ct-drinks')), sizes: picked($('ct-sizes')), package: $('ct-pkg').value,
      customizations: $('ct-custom').value.trim(), notes: $('ct-notes').value.trim(), agree: $('ct-agree').checked,
    };
    var ok = true;
    function need(k, cond, m) { err(k, cond ? '' : m); if (!cond) ok = false; }
    need('event_type', !!body.event_type, 'Choose the type of event.');
    need('event_date', !!body.event_date && body.event_date >= $('ct-date').min, body.event_date ? 'Please pick a later date.' : 'Pick the event date.');
    need('venue', body.venue.length >= 3, 'Tell us where the event is.');
    need('pax', Number(body.pax) >= 1, 'How many guests are you expecting?');
    need('name', body.name.length >= 2, 'Please enter your name.');
    need('phone', /^09\d{9}$/.test(ph), 'Enter a valid PH mobile number, e.g. 0917 123 4567.');
    need('email', !body.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email), 'That email doesn’t look right.');
    need('agree', body.agree, 'Please agree so we can contact you about your event.');
    $('ct-err').hidden = true;
    if (!ok) { var first = document.querySelector('#ct-form .err:not([hidden])'); if (first) first.closest('.field, fieldset, label, span').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('ct-err').textContent = 'Please check the highlighted details.'; $('ct-err').hidden = false; return; }
    var btn = $('ct-send'); btn.disabled = true; btn.textContent = 'SENDING…';
    T.post('member', body).then(function (r) {
      btn.disabled = false; btn.textContent = 'SEND MY EVENT DETAILS';
      if (r && r.ok) {
        $('ct-form').hidden = true; $('ct-done-name').textContent = body.name.split(' ')[0]; $('ct-done-ref').textContent = r.ref;
        var d = $('ct-done'); d.hidden = false; d.focus(); d.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (r && r.fields) Object.keys(r.fields).forEach(function (k) { err(k, r.fields[k]); });
      $('ct-err').textContent = (r && r.error) || 'Something went wrong. Please try again or call 0926 288 6064.'; $('ct-err').hidden = false;
    }).catch(function () { btn.disabled = false; btn.textContent = 'SEND MY EVENT DETAILS'; $('ct-err').textContent = 'We couldn’t send it right now. Please call or text 0926 288 6064.'; $('ct-err').hidden = false; });
  });
})();
