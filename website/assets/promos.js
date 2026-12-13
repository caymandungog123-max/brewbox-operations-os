/* Live promos, bundles and ads from the back office Marketing tab (items 11-12).
   Reads only rows that are switched on and inside their dates (enforced by database policy). */
(function () {
  var T = window.TBB, box = document.getElementById('tbb-promos'); if (!T || !box) return;
  var where = box.getAttribute('data-place') || 'home';
  var pub = function (p) { return T.SUPABASE_URL + '/storage/v1/object/public/marketing/' + p.split('/').map(encodeURIComponent).join('/'); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var AUD = { members: 'Club members', silver: 'Silver & up', gold: 'Gold & up', platinum: 'Platinum' };
  var safeLink = function (u) { return /^(https:\/\/|\/|[a-z0-9-]+\.html)/i.test(u || '') ? u : ''; };
  Promise.all([
    T.rest('ads?select=id,title,media_path,media_kind,link_url,placement&placement=in.(' + where + ',both)&order=sort,created_at.desc&limit=6').catch(function () { return []; }),
    T.rest('promos?select=id,kind,title,body,price,was_price,photo_path,audience,ends_at&order=sort,created_at.desc&limit=8').catch(function () { return []; })
  ]).then(function (r) {
    var ads = r[0] || [], promos = r[1] || [];
    if (!ads.length && !promos.length) return;
    var h = '<div style="max-width:1296px;margin:0 auto;display:flex;flex-direction:column;gap:18px">';
    ads.forEach(function (a) {
      var m = a.media_kind === 'video'
        ? '<video src="' + pub(a.media_path) + '" autoplay muted loop playsinline preload="metadata" style="display:block;width:100%;max-height:420px;object-fit:cover" aria-label="' + esc(a.title) + '"></video>'
        : '<img src="' + pub(a.media_path) + '" alt="' + esc(a.title) + '" loading="lazy" style="display:block;width:100%;max-height:420px;object-fit:cover">';
      var link = safeLink(a.link_url);
      h += link ? '<a href="' + esc(link) + '" style="display:block;border-radius:24px;overflow:hidden">' + m + '</a>' : '<div style="border-radius:24px;overflow:hidden">' + m + '</div>';
    });
    if (promos.length) {
      h += '<div><h2 style="font:500 clamp(26px,3vw,34px) Fraunces,Georgia,serif;margin:0 0 14px">Promos &amp; bundles</h2><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px">';
      promos.forEach(function (p) {
        h += '<article style="background:#FFFFFF;border:1px solid #E6D7BC;border-radius:22px;overflow:hidden;display:flex;flex-direction:column">' +
          (p.photo_path ? '<img src="' + pub(p.photo_path) + '" alt="" loading="lazy" style="width:100%;aspect-ratio:4/3;object-fit:cover">' : '') +
          '<div style="padding:16px 18px;display:flex;flex-direction:column;gap:6px;flex:1">' +
          '<span style="font-size:11px;font-weight:700;letter-spacing:.14em;color:#3F6421">' + (p.kind === 'bundle' ? 'BUNDLE' : 'PROMO') + (AUD[p.audience] ? ' · ' + esc(AUD[p.audience]).toUpperCase() : '') + '</span>' +
          '<h3 style="font:600 20px Fraunces,Georgia,serif;margin:0">' + esc(p.title) + '</h3>' +
          (p.body ? '<p style="margin:0;font-size:14px;color:#4A3B2C">' + esc(p.body) + '</p>' : '') +
          (p.price != null ? '<div style="font-weight:700;font-size:18px">' + T.peso(p.price) + (p.was_price ? ' <s style="font-weight:400;font-size:14px;color:#6B5A45">' + T.peso(p.was_price) + '</s>' : '') + '</div>' : '') +
          (p.ends_at ? '<span style="font-size:12.5px;color:#6B5A45">Until ' + new Date(p.ends_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) + '</span>' : '') +
          '</div></article>';
      });
      h += '</div></div>';
    }
    box.innerHTML = h + '</div>'; box.hidden = false;
  });
})();
