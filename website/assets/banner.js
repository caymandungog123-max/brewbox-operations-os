/* The Brew Box — Home banner slides, shared by the Home page (home.js), the back office preview (banner-preview.html) and
   Back office → Home banner ads (ads-admin.js). One renderer, so the preview is exactly what customers get.
   Templates: drink (menu-style slide with the cup on the right), photo (full picture behind the words),
   announce (words on a brand color), poster (your finished picture, nothing drawn over it). */
(function (root) {
  'use strict';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }

  // Where the banner box sits (same as the Home page CSS below). Phone: 88% of the screen less the side margins, 250–300 px tall.
  // From 760 px wide: the full content width (up to 1100 px) and 380 px tall.
  var SIZES = {
    phone: { w: 1200, h: 1000, safe: [1080, 880], shown: 'about 305 × 250 on a 390-px-wide phone', note: 'Phones up to 759 px wide' },
    pc: { w: 2200, h: 760, safe: [1800, 680], shown: '1100 × 380 on a laptop or PC', note: 'Tablets, laptops and PCs 760 px and wider' },
    cutout: { w: 1000, h: 1250, note: 'Drink template cup photo: transparent background (PNG or WebP), the cup filling the height' }
  };
  // What each template takes, and the most characters that always fit on a 360-px phone
  var TEMPLATES = {
    drink: { name: 'Signature drink', about: 'Like the Sikwate slide: words on the left, the cup on the right, round price badge.', fields: ['product', 'kicker', 'title', 'body', 'cta', 'price', 'theme', 'cutout'], max: { kicker: 24, title: 24, body: 90, cta: 18 } },
    photo: { name: 'Full photo', about: 'Your photo fills the banner, with a dark fade on the left so the words stay readable.', fields: ['product', 'kicker', 'title', 'body', 'cta', 'price', 'photos'], max: { kicker: 24, title: 24, body: 90, cta: 18 } },
    announce: { name: 'Announcement', about: 'Words only on a brand color. For events, new hours, catering or store news.', fields: ['product', 'kicker', 'title', 'body', 'cta', 'theme'], max: { kicker: 24, title: 40, body: 140, cta: 18 } },
    poster: { name: 'Finished poster', about: 'A picture you designed yourself (e.g. in Canva), shown as it is. Make one for phone and one for PC with the size guide.', fields: ['product', 'alt', 'photos'], max: { title: 40 } }
  };
  var THEMES = { forest: 'Forest green', night: 'Coffee brown', cream: 'Cream', gold: 'Gold' };

  var CSS =
    '.ah-car{position:relative}.ah-track{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none;-webkit-overflow-scrolling:touch;padding:4px 2px 10px}' +
    '.ah-track::-webkit-scrollbar{display:none}' +
    '.ah-slide{flex:0 0 min(88%,1100px);scroll-snap-align:center;position:relative;border-radius:28px;overflow:hidden;min-height:clamp(250px,64vw,300px);background:radial-gradient(90% 80% at 70% 40%,#3F6421 0%,#182D09 60%,#0E1D05 100%);color:#F5EEDF;text-decoration:none;display:block;box-shadow:0 18px 40px rgba(24,45,9,.22)}' +
    '@media (min-width:760px){.ah-slide{flex-basis:100%;min-height:380px}}' +
    '.ah-slide:before{content:"";position:absolute;inset:0;background:url(assets/img/weave.jpg) center/280px;opacity:.06}' +
    '.ah-slide img{position:absolute;right:-8%;bottom:-4%;height:96%;max-width:62%;object-fit:contain;filter:drop-shadow(0 26px 30px rgba(0,0,0,.45));transition:transform 1.2s cubic-bezier(.16,1,.3,1)}' +
    '@media (min-width:760px){.ah-slide img{right:6%;height:96%}}' +
    '.ah-slide.on img{animation:ahFloat 6s ease-in-out infinite}' +
    '.ah-slide img.ph{right:0;bottom:0;width:100%;height:100%;max-width:none;object-fit:cover;filter:none;animation:none !important}.ah-promo .ah-cap{max-width:80%}.ah-promo:has(img.ph):after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(16,32,10,.9) 0%,rgba(16,32,10,.55) 55%,rgba(16,32,10,0) 100%)}.ah-promo .ah-cap{z-index:2}' +
    '@keyframes ahFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}' +
    '.ah-cap{position:relative;z-index:1;padding:clamp(18px,4vw,44px);display:flex;flex-direction:column;gap:8px;max-width:min(60%,460px)}' +
    '.ah-kick{font-size:11px;font-weight:800;letter-spacing:.2em;color:#F2B544}' +
    '.ah-name{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(30px,6.5vw,58px);line-height:1;margin:0;color:#FBF8F2;text-shadow:0 4px 18px rgba(0,0,0,.25)}' +
    '.ah-desc{font-size:13.5px;line-height:1.5;color:#E6D7BC;font-style:italic}' +
    '.ah-go{align-self:flex-start;margin-top:6px;display:inline-flex;align-items:center;gap:8px;min-height:42px;padding:0 18px;white-space:nowrap;border-radius:999px;background:#F5EEDF;color:#182D09;font-weight:800;font-size:13px;letter-spacing:.08em}' +
    '.ah-price{position:absolute;z-index:1;right:clamp(14px,3vw,28px);bottom:clamp(14px,3vw,28px);width:clamp(78px,16vw,124px);aspect-ratio:1;border-radius:50%;background:#F2B544;color:#182D09;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 0 0 5px rgba(242,181,68,.35),0 12px 24px rgba(0,0,0,.3);transform:rotate(-8deg);text-align:center;line-height:1.05}' +
    '.ah-price small{font-size:10px;font-weight:800;letter-spacing:.08em}.ah-price b{font-size:clamp(20px,4vw,32px);font-weight:900}' +
    '.ah-dots{display:flex;justify-content:center;gap:7px}.ah-dots button{width:8px;height:8px;border-radius:99px;border:0;padding:0;background:#CDBF9F;cursor:pointer;transition:width .35s ease,background .35s ease}.ah-dots button[aria-current=true]{width:24px;background:#182D09}' +
    '.ah-ad .ah-bg{position:absolute;inset:0;display:block}.ah-ad .ah-bg img,.ah-ad .ah-bg source{position:absolute;inset:0;width:100%;height:100%;max-width:none;right:auto;bottom:auto;object-fit:cover;filter:none;animation:none !important}' +
    '.ah-t-photo:after{content:"";position:absolute;inset:0;z-index:0;background:linear-gradient(90deg,rgba(16,32,10,.92) 0%,rgba(16,32,10,.6) 50%,rgba(16,32,10,0) 85%)}' +
    '.ah-t-poster:before,.ah-t-photo:before{display:none}.ah-t-poster{background:#182D09}' +
    '.ah-t-announce .ah-cap{max-width:min(92%,760px)}.ah-t-announce .ah-name{font-size:clamp(28px,5.6vw,52px);line-height:1.05}.ah-t-announce .ah-desc{font-style:normal;font-size:14.5px}' +
    '.ah-t-announce .ah-mark{position:absolute;right:-6%;bottom:-14%;width:min(52%,420px);opacity:.09;pointer-events:none}' +
    '.th-night{background:radial-gradient(90% 80% at 70% 40%,#5A3A22 0%,#2A1A0E 60%,#160D06 100%)}' +
    '.th-cream{background:radial-gradient(90% 80% at 70% 40%,#FFFFFF 0%,#F5EEDF 55%,#E6D7BC 100%);color:#182D09}' +
    '.th-gold{background:radial-gradient(90% 80% at 70% 40%,#F8CF73 0%,#F2B544 55%,#D99A24 100%);color:#182D09}' +
    '.th-cream .ah-name,.th-gold .ah-name{color:#182D09;text-shadow:none}.th-cream .ah-desc,.th-gold .ah-desc{color:#4A3B2C}' +
    '.th-cream .ah-kick{color:#3F6421}.th-gold .ah-kick{color:#182D09}.th-cream .ah-go,.th-gold .ah-go{background:#182D09;color:#F5EEDF}' +
    '.th-gold .ah-price{background:#182D09;color:#F2B544;box-shadow:0 0 0 5px rgba(24,45,9,.25),0 12px 24px rgba(0,0,0,.25)}' +
    '.ah-slide.ah-t-poster img,.ah-slide.ah-t-photo img{animation:none !important}';
  if (root.document && !root.document.getElementById('tbb-banner-css')) {
    var st = root.document.createElement('style'); st.id = 'tbb-banner-css'; st.textContent = CSS; root.document.head.appendChild(st);
  }

  function minPrice(p) {
    var pr = ((p && p.sizes) || []).map(function (z) { return Number(z.price) || 0; }).filter(Boolean);
    return pr.length ? { min: Math.min.apply(null, pr), many: pr.length > 1 } : null;
  }
  function badge(label, amount) { return '<div class="ah-price" aria-hidden="true"><small>' + esc(label) + '</small><b>' + peso(amount) + '</b></div>'; }
  function pic(ad, media, cls, eager) {
    var ph = ad.image_phone ? media + ad.image_phone : '', pc = ad.image_pc ? media + ad.image_pc : '';
    var a = ph || pc, b = pc || ph; if (!a) return '';
    var alt = cls === 'ah-bg' && ad.template === 'poster' ? esc(ad.title || '') : '';
    return '<picture class="' + cls + '">' + (b !== a ? '<source media="(min-width:760px)" srcset="' + esc(b) + '">' : '') +
      '<img src="' + esc(a) + '" alt="' + alt + '" loading="' + (eager ? 'eager' : 'lazy') + '"></picture>';
  }

  // One ad → one slide. prods = the menu (for the linked item's name, photo and price). opts: { media, eager, preview }
  function slide(ad, prods, opts) {
    opts = opts || {}; var media = opts.media || '';
    var p = ad.product_id && (prods || []).filter(function (x) { return x.id === ad.product_id; })[0];
    var href = ad.product_id ? 'menu.html#p=' + encodeURIComponent(ad.product_id) : (ad.link || 'menu.html');
    var t = TEMPLATES[ad.template] ? ad.template : 'drink';
    var title = ad.title || (p && p.name) || '', body = ad.body != null && ad.body !== '' ? ad.body : (t === 'drink' && p && p.description) || '';
    var kick = ad.kicker || (t === 'drink' ? (p && p.tag) || 'MADE FOR SHARING' : '');
    var cls = 'ah-slide ah-ad ah-t-' + t + (t === 'drink' || t === 'announce' ? ' th-' + (THEMES[ad.theme] ? ad.theme : 'forest') : '');
    var attrs = ' data-ad="' + esc(ad.id || '') + '" href="' + esc(opts.preview ? '#' : href) + '" aria-label="' + esc(title || 'The Brew Box') + '"';
    if (t === 'poster') return '<a class="' + cls + '"' + attrs + '>' + pic(ad, media, 'ah-bg', opts.eager) + '</a>';
    var cap = '<div class="ah-cap">' + (kick ? '<span class="ah-kick">' + esc(String(kick).toUpperCase()) + '</span>' : '') + '<h2 class="ah-name">' + esc(title) + '</h2>' +
      (body ? '<p class="ah-desc">' + esc(body) + '</p>' : '') + '<span class="ah-go">' + esc(String(ad.cta_label || 'Order now').toUpperCase()) + ' →</span></div>';
    var img = '', price = '';
    if (t === 'drink') {
      var own = ad.image_phone || ad.image_pc;
      img = own ? pic(ad, media, 'ah-cut', opts.eager).replace('<picture class="ah-cut">', '<picture class="ah-cut" style="display:contents">')
        : p && p.media && p.media.slug ? '<img src="assets/img/hero/' + esc(p.media.slug) + '.webp" alt="" loading="' + (opts.eager ? 'eager' : 'lazy') + '">' : '';
      var mp = minPrice(p);
      if (ad.price) price = badge(ad.price_label || 'ONLY', ad.price); else if (mp) price = badge(ad.price_label || (mp.many ? 'FROM' : 'ONLY'), mp.min);
    } else if (t === 'photo') {
      img = pic(ad, media, 'ah-bg', opts.eager);
      if (ad.price) price = badge(ad.price_label || 'ONLY', ad.price);
    } else {
      img = '<img class="ah-mark" src="assets/img/logo-mark.svg" alt="">';
    }
    return '<a class="' + cls + '"' + attrs + '>' + img + cap + price + '</a>';
  }

  // a signature drink from the menu (the slides the Home page always had)
  function product(p, i) {
    var mp = minPrice(p);
    return '<a class="ah-slide" href="menu.html#p=' + encodeURIComponent(p.id) + '" aria-label="' + esc(p.name) + ', order now">' +
      '<img src="assets/img/hero/' + esc(p.media.slug) + '.webp" alt="" loading="' + (i ? 'lazy' : 'eager') + '">' +
      '<div class="ah-cap"><span class="ah-kick">' + esc(p.tag || 'MADE FOR SHARING') + '</span><h2 class="ah-name">' + esc(p.name) + '</h2>' +
      (p.description ? '<p class="ah-desc">' + esc(p.description) + '</p>' : '') + '<span class="ah-go">ORDER NOW →</span></div>' +
      (mp ? badge(mp.many ? 'FROM' : 'ONLY', mp.min) : '') + '</a>';
  }

  root.TBBBanner = { slide: slide, product: product, SIZES: SIZES, TEMPLATES: TEMPLATES, THEMES: THEMES, css: CSS, esc: esc };
})(typeof window !== 'undefined' ? window : this);
