/* The Brew Box — Rewards tab: member card, tier progress, live treats from Marketing (promos table), points vouchers */
(function () {
  'use strict';
  var T = window.TBB, $ = function (id) { return document.getElementById(id); };
  var MEDIA = T.SUPABASE_URL + '/storage/v1/object/public/site-media/';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function tok() { try { return localStorage.getItem('tbb_member'); } catch (e) { return null; } }
  var KIND = { promo: 'PROMO', bundle: 'BUNDLE', reward: 'MEMBER REWARD', event: 'EVENT' };

  var css = document.createElement('style');
  css.textContent =
    'body{background:#10200A}main{background:#10200A}' +
    '#rw{position:relative;color:#F5EEDF;font-family:Manrope,system-ui,sans-serif;padding:clamp(22px,4vw,48px) clamp(16px,5vw,72px) 48px;background:radial-gradient(120% 60% at 90% 0%,#3F6421 0%,#182D09 45%,#10200A 100%);overflow:hidden}' +
    '#rw:before{content:"";position:absolute;inset:0;background:url(assets/img/weave.jpg) center/300px;opacity:.05;pointer-events:none}' +
    '#rw *{box-sizing:border-box}.rw-in{position:relative;max-width:760px;margin:0 auto;display:flex;flex-direction:column;gap:18px}' +
    '.rw-top{display:flex;justify-content:space-between;align-items:flex-end;gap:12px}' +
    '.rw-kick{font-size:11px;font-weight:800;letter-spacing:.22em;color:#F2B544}' +
    '.rw-h{font:600 clamp(30px,6vw,46px)/1.05 Fraunces,Georgia,serif;margin:6px 0 0;color:#FBF8F2}' +
    '.rw-qrbtn{all:unset;cursor:pointer;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid rgba(242,181,68,.6);color:#F2D9A6;font-weight:800;font-size:12.5px;letter-spacing:.1em}' +
    '.rw-card{position:relative;border-radius:26px;padding:22px 22px 20px;min-height:200px;display:flex;flex-direction:column;justify-content:space-between;gap:14px;overflow:hidden;box-shadow:0 24px 50px rgba(0,0,0,.4),inset 0 0 0 1px rgba(255,255,255,.12);transition:transform .6s cubic-bezier(.16,1,.3,1)}' +
    '.rw-card[data-tier=silver]{background:linear-gradient(135deg,#5E6B57 0%,#9AA392 45%,#4B5645 100%)}' +
    '.rw-card[data-tier=gold]{background:linear-gradient(135deg,#7A5418 0%,#E3B04B 45%,#8C6420 100%)}' +
    '.rw-card[data-tier=platinum]{background:linear-gradient(135deg,#1E2B33 0%,#8EA3AE 45%,#26343C 100%)}' +
    '.rw-card[data-tier=guest]{background:linear-gradient(135deg,#2A4417 0%,#3F6421 50%,#182D09 100%)}' +
    '.rw-card:after{content:"";position:absolute;top:-60%;left:-40%;width:60%;height:220%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.28),transparent);transform:rotate(18deg);animation:rwShine 5.5s ease-in-out infinite}' +
    '@keyframes rwShine{0%,60%{left:-60%}100%{left:130%}}' +
    '.rw-c-row{display:flex;justify-content:space-between;align-items:center;gap:10px;position:relative;z-index:1}' +
    '.rw-tier{font-size:12px;font-weight:900;letter-spacing:.24em;background:rgba(0,0,0,.25);padding:7px 14px;border-radius:999px}' +
    '.rw-pts{position:relative;z-index:1;display:flex;align-items:baseline;gap:8px}.rw-pts b{font:600 clamp(44px,10vw,64px)/1 Fraunces,Georgia,serif;letter-spacing:-.01em}.rw-pts span{font-weight:700;opacity:.85}' +
    '.rw-c-foot{font-weight:700;font-size:14px}.rw-c-foot #rw-worth{background:#F5EEDF;color:#182D09;border-radius:999px;padding:6px 12px;font-weight:900}' +
    '.rw-qr{position:relative;z-index:1;background:#fff;color:#182D09;border-radius:18px;padding:14px;display:flex;flex-direction:column;align-items:center;gap:6px}' +
    '.rw-prog{background:rgba(245,238,223,.07);border:1px solid rgba(201,217,168,.22);border-radius:20px;padding:16px}' +
    '.rw-prog-l{display:flex;justify-content:space-between;gap:10px;font-size:14px;font-weight:700}.rw-prog-l b{color:#F2B544}' +
    '.rw-bar{height:12px;border-radius:99px;background:rgba(245,238,223,.14);margin:10px 0;overflow:hidden}.rw-bar i{display:block;height:100%;width:0;border-radius:99px;background:linear-gradient(90deg,#C9D9A8,#F2B544);transition:width 1.4s cubic-bezier(.16,1,.3,1)}' +
    '.rw-prog p{margin:0;font-size:13.5px;color:#E6D7BC;line-height:1.5}' +
    '.rw-join{background:rgba(245,238,223,.07);border:1px solid rgba(242,181,68,.35);border-radius:20px;padding:18px;display:flex;flex-direction:column;gap:10px}.rw-join p{margin:0;color:#E6D7BC;line-height:1.5}' +
    '.rw-btn{all:unset;cursor:pointer;text-align:center;min-height:50px;border-radius:999px;background:#F2B544;color:#182D09;font-weight:900;letter-spacing:.1em;font-size:13.5px}' +
    '.rw-link{color:#C9D9A8;font-weight:700;text-align:center;font-size:14px}' +
    '.rw-sec{display:flex;align-items:center;justify-content:space-between;margin-top:10px}.rw-sec h2{font:600 clamp(22px,4.4vw,28px) Fraunces,Georgia,serif;margin:0;color:#FBF8F2}' +
    '.rw-live{display:inline-flex;align-items:center;gap:7px;font-size:11px;font-weight:900;letter-spacing:.2em;color:#C9D9A8}.rw-live i{width:8px;height:8px;border-radius:50%;background:#7BD46A;box-shadow:0 0 0 0 rgba(123,212,106,.7);animation:rwPulse 1.8s infinite}' +
    '@keyframes rwPulse{70%{box-shadow:0 0 0 10px rgba(123,212,106,0)}100%{box-shadow:0 0 0 0 rgba(123,212,106,0)}}' +
    '.rw-feed{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}' +
    '.rw-empty{color:#C9BFA8;margin:0;padding:18px;border:1px dashed rgba(201,191,168,.4);border-radius:18px;text-align:center}' +
    '.rw-p{position:relative;display:flex;flex-direction:column;border-radius:22px;overflow:hidden;background:#F5EEDF;color:#182D09;text-decoration:none;box-shadow:0 16px 34px rgba(0,0,0,.35);opacity:0;transform:translateY(24px) scale(.98);transition:opacity .7s ease var(--d,0s),transform .8s cubic-bezier(.16,1,.3,1) var(--d,0s)}' +
    '.rw-p.in{opacity:1;transform:none}.rw-p:active{transform:scale(.98)}' +
    '.rw-p .ph{position:relative;aspect-ratio:16/10;background:radial-gradient(circle at 60% 40%,#3F6421,#182D09);overflow:hidden}' +
    '.rw-p .ph img{width:100%;height:100%;object-fit:cover;transition:transform 1.2s cubic-bezier(.16,1,.3,1)}.rw-p .ph img.cut{object-fit:contain;padding:10px;filter:drop-shadow(0 14px 16px rgba(0,0,0,.4))}' +
    '.rw-p:hover .ph img{transform:scale(1.05)}' +
    '.rw-p .tag{position:absolute;left:12px;top:12px;background:#F2B544;color:#182D09;font-size:10.5px;font-weight:900;letter-spacing:.16em;border-radius:999px;padding:6px 10px}' +
    '.rw-p .tg{position:absolute;right:12px;top:12px;background:rgba(16,32,10,.8);color:#F2D9A6;font-size:10.5px;font-weight:800;letter-spacing:.1em;border-radius:999px;padding:6px 10px}' +
    '.rw-p .tx{padding:14px 16px 16px;display:flex;flex-direction:column;gap:6px}.rw-p .k{font-size:11px;font-weight:800;letter-spacing:.16em;color:#A8874E}' +
    '.rw-p h3{font:600 21px/1.15 Fraunces,Georgia,serif;margin:0}.rw-p p{margin:0;font-size:14px;color:#4A3B2C;line-height:1.45}' +
    '.rw-p .ft{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:6px}.rw-p .cta{font-weight:900;font-size:12.5px;letter-spacing:.1em;background:#182D09;color:#F5EEDF;border-radius:999px;padding:10px 16px}.rw-p .end{font-size:12px;color:#8C7B63;font-weight:700}' +
    '.rw-vouch{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}' +
    '.rw-v{border-radius:16px;padding:14px;background:repeating-linear-gradient(135deg,#F5EEDF 0 12px,#EFE4CF 12px 24px);color:#182D09;border:2px dashed #C9A35A;display:flex;flex-direction:column;gap:2px}.rw-v b{font:600 26px Fraunces,Georgia,serif}.rw-v span{font-size:12px;font-weight:700;color:#6B5A45}' +
    '.rw-v.off{opacity:.45;filter:grayscale(.6)}' +
    '.rw-ben{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}.rw-ben li{background:rgba(245,238,223,.07);border-radius:14px;padding:12px 14px;padding-left:40px;position:relative;color:#F5EEDF;line-height:1.45}.rw-ben li:before{content:"✦";position:absolute;left:14px;color:#F2B544}' +
    '.rw-wal{background:linear-gradient(135deg,#F5EEDF 0%,#EFE4CF 100%);color:#182D09;border-radius:24px;padding:18px;display:flex;flex-direction:column;gap:10px;box-shadow:0 18px 36px rgba(0,0,0,.3)}' +
    '.rw-w-top{display:flex;justify-content:space-between;align-items:flex-start}.rw-wal .rw-kick{color:#A8874E}.rw-w-bal{display:flex;align-items:baseline;gap:8px}.rw-w-bal b{font:600 clamp(34px,8vw,46px)/1.1 Fraunces,Georgia,serif}.rw-w-bal span{font-weight:700;color:#6B5A45}.rw-w-ico{font-size:34px}' +
    '.rw-w-note,.rw-w-how,.rw-w-terms{margin:0;font-size:13.5px;line-height:1.45;color:#4A3B2C}.rw-w-terms{font-size:12px;color:#6B5A45}' +
    '.rw-w-top-ups{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.rw-w-top-ups button{all:unset;cursor:pointer;text-align:center;min-height:50px;border-radius:16px;background:#182D09;color:#F5EEDF;font-weight:900;font-size:15px;transition:transform .2s ease}.rw-w-top-ups button:active{transform:scale(.96)}.rw-w-top-ups button[disabled]{opacity:.5;cursor:default}' +
    '.rw-w-msg{margin:0;font-weight:800;font-size:14px;color:#3F6421}.rw-w-msg.bad{color:#8A2A14}' +
    '.rw-w-top-ups[hidden],.rw-wal [hidden]{display:none!important}' +
    '.rw-w-pin summary{cursor:pointer;font-weight:800;font-size:14px;min-height:36px;display:flex;align-items:center}.rw-w-pin{display:flex;flex-direction:column;gap:8px}' +
    '.rw-w-pinrow{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-top:6px}.rw-w-pinrow label{display:flex;flex-direction:column;gap:4px;font-size:12.5px;font-weight:700;color:#4A3B2C}' +
    '.rw-w-pinrow input,.rw-w-pin textarea{font:inherit;font-size:16px;border:1.5px solid #C9B48E;border-radius:12px;padding:10px 12px;background:#FFFDF8;color:#182D09}.rw-w-pinrow input{width:96px;letter-spacing:.4em;text-align:center}.rw-w-pin textarea{width:100%;box-sizing:border-box;margin-top:6px}' +
    '.rw-w-pin button{all:unset;cursor:pointer;text-align:center;min-height:44px;padding:0 16px;border-radius:14px;background:#182D09;color:#F5EEDF;font-weight:900;font-size:14px;margin-top:6px}.rw-w-pin button[disabled]{opacity:.5}' +
    '.rw-w-hist summary{cursor:pointer;font-weight:800;font-size:14px;min-height:36px;display:flex;align-items:center}.rw-w-hist ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}.rw-w-hist li{display:flex;justify-content:space-between;gap:10px;border-top:1px solid #E6D7BC;padding:8px 0;font-size:13.5px}.rw-w-hist li b.plus{color:#3F6421}.rw-w-hist li b.minus{color:#8A2A14}' +
    '@media (prefers-reduced-motion:reduce){.rw-card:after,.rw-live i{animation:none}.rw-p{opacity:1;transform:none}}';
  document.head.appendChild(css);

  var ME = null, PROMOS = [];
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -6% 0px' }) : null;

  function countUp(el, to) {
    var from = Number(el.dataset.v || 0); el.dataset.v = to;
    if (from === to || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = Number(to).toLocaleString('en-PH'); return; }
    var t0 = performance.now(), d = 1100;
    (function step(t) { var k = Math.min(1, (t - t0) / d), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(from + (to - from) * e).toLocaleString('en-PH'); if (k < 1) requestAnimationFrame(step); })(t0);
  }

  function member(r) {
    ME = r && !r.error && tok() ? r : null;
    var c = (ME && ME.club) || {};
    var tier = ME ? (c.enabled ? (c.tier || 'silver') : 'silver') : 'guest';
    $('rw-card').dataset.tier = tier;
    $('rw-join').hidden = !!ME; $('rw-qrbtn').hidden = !ME;
    if (ME) wLoad();
    if (!ME) { $('rw-h').textContent = 'Your rewards'; $('rw-tier').textContent = 'GUEST'; $('rw-name').textContent = 'Join free to start earning'; $('rw-worth').textContent = '₱0 off'; $('rw-prog').hidden = true; feed(); return; }
    var first = ME.first_name || String(ME.name || '').split(' ')[0];
    $('rw-h').textContent = first ? first + '’s rewards' : 'Your rewards';
    $('rw-tier').textContent = String(c.enabled ? (c.label || c.tier) : (ME.tier_label || 'Member')).toUpperCase();
    $('rw-name').textContent = ME.name || ''; countUp($('rw-pts'), Number(ME.points || 0));
    $('rw-worth').textContent = peso(c.points_value || 0) + ' off';
    if (c.enabled) {
      $('rw-prog').hidden = false;
      if (c.next_tier) {
        $('rw-prog-l').textContent = peso(c.rolling_spend) + ' of ' + peso(c.next_min_spend) + ' to ' + c.next_label; $('rw-prog-p').textContent = (c.progress_pct || 0) + '%';
        $('rw-gap').textContent = 'Spend ' + peso(c.gap) + ' more within ' + c.window_months + ' months to unlock ' + c.next_label + ' and earn faster.';
        setTimeout(function () { $('rw-fill').style.width = Math.min(100, c.progress_pct || 0) + '%'; }, 120);
      } else { $('rw-prog-l').textContent = 'You’re at our highest tier'; $('rw-prog-p').textContent = '★'; $('rw-gap').textContent = 'Thank you for being one of our closest regulars.'; setTimeout(function () { $('rw-fill').style.width = '100%'; }, 120); }
      $('rw-bar').setAttribute('aria-valuenow', c.progress_pct || 100);
      // points → ₱ vouchers you can use on your bill
      var per = Number(c.redeem_points) || 0, val = Number(c.redeem_value) || 0, pts = Number(ME.points || 0);
      if (per && val) {
        var n = Math.floor(pts / per), show = Math.max(3, Math.min(n + 1, 6)), out = '';
        for (var i = 1; i <= show; i++) out += '<div class="rw-v' + (i <= n ? '' : ' off') + '"><b>' + peso(val * i) + '</b><span>' + (per * i).toLocaleString('en-PH') + ' pts · ' + (i <= n ? 'ready — ask the cashier' : 'need ' + (per * i - pts).toLocaleString('en-PH') + ' more') + '</span></div>';
        $('rw-vouch').innerHTML = out; $('rw-redeem').hidden = false;
      }
      var ben = String(ME.tier_benefits || '').split(/\n|;/).map(function (x) { return x.trim(); }).filter(Boolean);
      ben.unshift('Earn ' + (c.multiplier || 1) + '× points — every ' + peso(c.peso_per_point) + ' spent = 1 point');
      $('rw-ben').innerHTML = ben.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join(''); $('rw-ben').hidden = $('rw-ben-h').hidden = false;
    }
    feed();
  }

  function feed() {
    var tier = ME && ME.club && ME.club.enabled ? ME.club.tier : null;
    var list = PROMOS.filter(function (p) { return !p.tiers || !p.tiers.length || (tier && p.tiers.indexOf(tier) > -1); });
    var box = $('rw-feed');
    if (!list.length) { box.innerHTML = '<p class="rw-empty">No promos running right now — new treats land here the moment our team posts them.</p>'; return; }
    box.innerHTML = '';
    list.forEach(function (p, i) {
      var href = p.product_id ? 'menu.html#p=' + encodeURIComponent(p.product_id) : (p.link || 'menu.html');
      var img = p.image_path ? '<img src="' + MEDIA + esc(p.image_path) + '" alt="" loading="lazy">' : p.prod && p.prod.media && p.prod.media.slug ? '<img class="cut" src="assets/img/cut/' + esc(p.prod.media.slug) + '.webp" alt="" loading="lazy">' : '';
      var end = p.ends_at ? 'Until ' + new Date(p.ends_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) : '';
      var tiers = p.tiers && p.tiers.length ? p.tiers.map(function (t) { return t.charAt(0).toUpperCase() + t.slice(1); }).join(' & ') + ' only' : '';
      var a = document.createElement('a'); a.className = 'rw-p'; a.href = href; a.style.setProperty('--d', (Math.min(i, 5) * 0.07) + 's');
      a.innerHTML = '<div class="ph">' + img + '<span class="tag">' + esc(KIND[p.kind] || 'PROMO') + '</span>' + (tiers ? '<span class="tg">👑 ' + esc(tiers) + '</span>' : '') + '</div>' +
        '<div class="tx">' + (p.kicker ? '<span class="k">' + esc(p.kicker) + '</span>' : '') + '<h3>' + esc(p.title) + '</h3>' + (p.body ? '<p>' + esc(p.body) + '</p>' : '') +
        '<div class="ft"><span class="end">' + esc(end) + '</span><span class="cta">' + esc(String(p.cta_label || 'Order now').toUpperCase()) + ' →</span></div></div>';
      box.appendChild(a); if (io) io.observe(a); else a.classList.add('in');
    });
  }

  var sig = '';
  function loadPromos() {
    return T.rest('promos?select=id,kind,kicker,title,body,image_path,product_id,link,cta_label,tiers,ends_at,sort&order=sort.asc,starts_at.desc').then(function (rows) {
      rows = rows || [];
      var s = JSON.stringify(rows); if (s === sig) return; sig = s; // only redraw when Marketing changed something
      var ids = rows.map(function (r) { return r.product_id; }).filter(Boolean);
      var done = ids.length ? T.rest('products?select=id,media&id=in.(' + ids.map(encodeURIComponent).join(',') + ')') : Promise.resolve([]);
      return done.then(function (ps) { var by = {}; (ps || []).forEach(function (p) { by[p.id] = p; }); rows.forEach(function (r) { r.prod = by[r.product_id]; }); PROMOS = rows; feed(); });
    }).catch(function () { if (!PROMOS.length) $('rw-feed').innerHTML = '<p class="rw-empty">We couldn’t load promos. Check your connection.</p>'; });
  }

  /* ---------- TBB Wallet ---------- */
  var KINDN = { topup: 'Loaded', spend: 'Order', refund: 'Returned to wallet', expire: 'Expired', adjust: 'Adjustment by the store' };
  var WAL = null;
  function wMsg(t, bad) { var m = $('rw-w-msg'); m.hidden = !t; m.textContent = t || ''; m.classList.toggle('bad', !!bad); }
  function wDraw(w) {
    if (!w || w.error) return;
    WAL = w;
    // hidden until the owner opens top-ups, unless the member already has a balance or history
    var show = w.enabled || Number(w.balance) > 0 || (w.history || []).length;
    $('rw-wal').hidden = !show; if (!show) return;
    $('rw-w-bal').textContent = peso(w.balance);
    var amts = w.enabled && w.verified ? (w.amounts || []) : [];
    $('rw-w-ups').innerHTML = amts.map(function (a) { return '<button type="button" data-amt="' + Number(a) + '">+ ' + esc(peso(a)) + '</button>'; }).join('');
    $('rw-w-ups').hidden = !amts.length; $('rw-w-how').hidden = !amts.length;
    $('rw-w-note').textContent = !w.enabled ? 'Top-ups are paused for now. Your balance is safe and you can still pay with it.'
      : !w.verified ? 'Verify your mobile number in your account first, then you can load your wallet.'
      : 'Load once, then pay any app order in one tap. ₱1 loaded is ₱1 to spend, up to ' + peso(w.max_balance) + ' in your wallet and ' + peso(w.daily_load) + ' loaded a day.';
    $('rw-w-pin-sum').textContent = w.pin_set ? 'Change your wallet PIN' : 'Set your wallet PIN';
    $('rw-w-cur-l').hidden = !w.pin_set;
    $('rw-w-pin-why').textContent = 'Orders over ' + peso(w.pin_over) + ' ask for this 4-digit PIN, so nobody else can spend your balance.';
    if (!w.pin_set && Number(w.balance) > 0) $('rw-w-pin').open = true;
    if (location.hash === '#wallet' && !wDraw.jumped) { wDraw.jumped = true; setTimeout(function () { $('rw-wal').scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 150); }
    $('rw-w-ask-send').disabled = !!w.open_request; if (w.open_request) $('rw-w-ask-send').textContent = 'The owner has your message';
    $('rw-w-list').innerHTML = (w.history || []).length ? w.history.map(function (h) { return '<li><span>' + esc(KINDN[h.kind] || h.kind) + ' · ' + new Date(h.created_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) + '</span><b class="' + (h.amount >= 0 ? 'plus' : 'minus') + '">' + (h.amount >= 0 ? '+' : '−') + peso(Math.abs(h.amount)) + '</b></li>'; }).join('') : '<li><span>No wallet activity yet.</span></li>';
  }
  function wLoad() { if (!tok()) { $('rw-wal').hidden = true; return; } T.post('member', { action: 'wallet_status', token: tok() }).then(wDraw).catch(function () {}); }
  $('rw-w-ups').addEventListener('click', function (e) {
    var b = e.target.closest('[data-amt]'); if (!b || !tok()) return;
    var all = this.querySelectorAll('button'); Array.prototype.forEach.call(all, function (x) { x.disabled = true; }); wMsg('Opening the secure payment page…');
    T.post('member', { action: 'wallet_topup', token: tok(), amount: Number(b.dataset.amt) }).then(function (r) {
      if (r.url) { location.href = r.url; return; }
      Array.prototype.forEach.call(all, function (x) { x.disabled = false; }); wMsg(r.error || 'We couldn’t start the top-up.', true);
    }).catch(function () { Array.prototype.forEach.call(all, function (x) { x.disabled = false; }); wMsg('No connection. Please try again.', true); });
  });
  $('rw-w-pin-save').addEventListener('click', function () {
    var btn = this, pin = $('rw-w-new').value.trim(), cur = $('rw-w-cur').value.trim();
    if (!/^\d{4}$/.test(pin)) { wMsg('Your PIN is 4 numbers.', true); return; }
    if (WAL && WAL.pin_set && !/^\d{4}$/.test(cur)) { wMsg('Type your current PIN first.', true); return; }
    btn.disabled = true;
    T.post('member', { action: 'wallet_pin', token: tok(), pin: pin, current: cur }).then(function (r) {
      btn.disabled = false;
      if (r.error) { wMsg(r.error, true); return; }
      $('rw-w-new').value = ''; $('rw-w-cur').value = ''; $('rw-w-pin').open = false; wMsg('✓ Your wallet PIN is saved.'); wLoad();
    }).catch(function () { btn.disabled = false; wMsg('No connection. Please try again.', true); });
  });
  $('rw-w-ask-send').addEventListener('click', function () {
    var btn = this, note = $('rw-w-ask-note').value.trim();
    if (note.length < 5) { wMsg('Write a few words so the owner knows how to help.', true); return; }
    btn.disabled = true;
    T.post('member', { action: 'wallet_request', token: tok(), note: note }).then(function (r) {
      if (r.error) { btn.disabled = false; wMsg(r.error, true); return; }
      $('rw-w-ask-note').value = ''; $('rw-w-ask').open = false; wMsg('✓ Sent. The owner will get back to you.'); wLoad();
    }).catch(function () { btn.disabled = false; wMsg('No connection. Please try again.', true); });
  });
  // back from the payment page: confirm with the server (which asks Maya) until the top-up lands
  (function () {
    var m = /[?&]topup=([A-Z0-9-]{6,30})/.exec(location.search); if (!m || !tok()) return;
    try { history.replaceState(null, '', location.pathname); } catch (e) {}
    var ref = m[1], tries = 0; wMsg('Checking your top-up…');
    (function check() {
      T.post('member', { action: 'wallet_check', token: tok(), ref: ref }).then(function (r) {
        if (r.wallet) wDraw(r.wallet);
        if (r.status === 'paid') { wMsg('✓ ' + peso(r.amount) + ' added to your TBB Wallet.'); return; }
        if (r.status === 'failed' || r.status === 'expired') { wMsg('That payment didn’t go through. Nothing was charged to your wallet.', true); return; }
        if (r.status === 'held') { wMsg('We received a different amount from what you chose, so the owner will check it and add it to your wallet. You don’t need to pay again.', true); return; }
        if (++tries < 20) setTimeout(check, 3000); else wMsg('Still waiting for your bank to confirm. Your balance updates as soon as it does.');
      }).catch(function () { if (++tries < 20) setTimeout(check, 3000); });
    })();
  })();

  $('rw-joinbtn').addEventListener('click', function () { if (window.TBBClub) window.TBBClub.join(); else location.href = 'account.html'; });
  $('rw-qrbtn').addEventListener('click', function () {
    var q = $('rw-qr'), open = q.hidden; q.hidden = !open; this.setAttribute('aria-expanded', String(open));
    if (open && ME && window.qrcode) { var c = qrcode(0, 'M'); c.addData(ME.card_no || ''); c.make(); q.innerHTML = c.createSvgTag({ cellSize: 6, margin: 2, scalable: true }).replace('<svg ', '<svg role="img" aria-label="Your member QR" style="width:200px;height:200px" ') + '<strong style="letter-spacing:.12em">' + esc(ME.card_no || '') + '</strong><span style="font-size:12px;color:#6B5A45">Show this at the counter to earn and use points</span>'; }
  });

  window.addEventListener('tbb:member', function (e) { member(e.detail); });
  if (window.TBBClub && window.TBBClub.me) member(window.TBBClub.me); else member(null);
  if (tok() && !(window.TBBClub && window.TBBClub.me)) T.post('member', { action: 'me', token: tok() }).then(function (r) { if (r && !r.error) member(r); }).catch(function () {});
  loadPromos(); wLoad();
  // proactive: new marketing promos appear without a reload
  setInterval(function () { if (!document.hidden) loadPromos(); }, 45000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) loadPromos(); });
})();
