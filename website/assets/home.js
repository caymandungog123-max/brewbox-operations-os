/* The Brew Box — app-style home: greeting, member stats, featured carousel, Delivery / Pick up / Dine in */
(function () {
  'use strict';
  var T = window.TBB;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function peso(n) { return '₱' + Number(n || 0).toLocaleString('en-PH'); }
  function tok() { try { return localStorage.getItem('tbb_member'); } catch (e) { return null; } }
  function greet() { var h = new Date(Date.now() + 8 * 3600e3).getUTCHours(); return h < 12 ? 'Maayong buntag' : h < 18 ? 'Maayong hapon' : 'Maayong gabii'; }
  var FEATURED = ['spanish-latte', 'asin-tibook', 'sikwate', 'bean-box-latte']; // hero photos we have

  var css = document.createElement('style');
  css.textContent =
    '#apphome{background:linear-gradient(180deg,#FFFFFF 0%,#FBF8F2 100%);padding:clamp(20px,4vw,40px) clamp(16px,5vw,72px) clamp(28px,4vw,48px);font-family:Manrope,system-ui,sans-serif;color:#182D09}' +
    '#apphome *{box-sizing:border-box}.ah-in{max-width:1100px;margin:0 auto;display:flex;flex-direction:column;gap:clamp(18px,3vw,28px)}' +
    '.ah-top{display:flex;align-items:center;justify-content:space-between;gap:16px}' +
    '.ah-hi{font-family:Fraunces,Georgia,serif;font-weight:600;font-size:clamp(26px,4.4vw,40px);line-height:1.1;margin:0;color:#182D09}' +
    '.ah-hi small{display:block;font-family:Manrope,system-ui,sans-serif;font-size:14px;font-weight:600;color:#6B5A45;margin-top:4px}' +
    '.ah-av{flex:none;width:58px;height:58px;border-radius:50%;background:#182D09;display:grid;place-items:center;box-shadow:0 0 0 4px #fff,0 0 0 5px #E6D7BC,0 8px 20px rgba(24,45,9,.18);text-decoration:none;color:#F5EEDF;font:700 20px Fraunces,Georgia,serif;overflow:hidden}' +
    '.ah-av img{width:44px;height:44px}' +
    '.ah-sign small{font-size:13px;color:#6B5A45;font-weight:600}.ah-sign .pulse{animation:ahPulse 2s ease-in-out infinite}@keyframes ahPulse{0%,100%{box-shadow:0 0 0 0 rgba(63,100,33,.45)}50%{box-shadow:0 0 0 10px rgba(63,100,33,0)}}' +
    '.ah-bmsg{flex-basis:100%;background:#fff;border:1px solid #E6D7BC;border-radius:16px;padding:12px 14px;font-size:14px;line-height:1.45;color:#4A3B2C;display:flex;flex-direction:column;gap:10px}.ah-bmsg.bad{color:#8A2A14}.ah-bmsg.ok{color:#3F6421;font-weight:800}' +
    '.ah-brow{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.ah-brow button{all:unset;cursor:pointer;min-height:42px;padding:0 16px;border-radius:999px;background:#F2B544;color:#182D09;font-weight:900;font-size:12.5px;letter-spacing:.08em}.ah-brow a{color:#3F6421;font-weight:700}' +
    '.ah-sign{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:-6px}.ah-sign button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:8px;min-height:46px;padding:0 20px;border-radius:999px;background:#182D09;color:#F5EEDF;font-weight:800;font-size:14px;box-shadow:0 8px 20px rgba(24,45,9,.2)}.ah-sign button span{font-size:18px}.ah-sign a{color:#3F6421;font-weight:700;font-size:14px}.ah-sign em{flex-basis:100%;font-style:normal;font-size:13px;color:#8A2A14}' +
    '.ah-wal{display:flex;align-items:center;gap:12px;background:#182D09;color:#F5EEDF;border-radius:20px;padding:14px 16px;text-decoration:none;box-shadow:0 10px 24px rgba(24,45,9,.12)}.ah-wal[hidden]{display:none}' +
    '.ah-wal span{display:flex;flex-direction:column;flex:1;min-width:0}.ah-wal small{font-size:11.5px;font-weight:800;letter-spacing:.12em;color:#F2B544}.ah-wal b{font:600 26px/1.15 Fraunces,Georgia,serif}' +
    '.ah-wal em{font-style:normal;font-weight:900;font-size:13px;background:#F2B544;color:#182D09;border-radius:999px;padding:9px 14px;white-space:nowrap}' +
    '.ah-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(8px,1.6vw,16px)}' +
    '.ah-st{position:relative;background:#fff;border-radius:20px;padding:14px 14px 16px;box-shadow:0 1px 0 #E6D7BC,0 10px 24px rgba(24,45,9,.06);text-decoration:none;color:inherit;overflow:hidden;min-height:92px;display:flex;flex-direction:column;justify-content:space-between;transition:transform .3s ease}' +
    '.ah-st:active{transform:scale(.97)}.ah-st span{font-size:clamp(12px,1.4vw,14px);color:#6B5A45;font-weight:600}' +
    '.ah-st strong{font-size:clamp(19px,3vw,26px);font-weight:800;letter-spacing:-.01em;position:relative;z-index:1}' +
    '.ah-st span{padding-right:34px}.ah-st .ah-ic{position:absolute;top:11px;right:11px;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 32% 26%,#2E4D17,#10200A 72%);box-shadow:inset 0 0 0 1px rgba(226,182,84,.6),0 4px 10px rgba(24,45,9,.18)}.ah-st .ah-ic svg{width:17px;height:17px;display:block}' +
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
    '.ah-ot{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:clamp(8px,2vw,18px)}' +
    '.ah-o{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;-webkit-tap-highlight-color:transparent}' +
    '.ah-o b{font-family:Fraunces,Georgia,serif;font-weight:700;font-size:clamp(17px,3.4vw,26px);letter-spacing:.02em;color:#182D09;text-transform:uppercase}' +
    '.ah-o .ah-ill{width:100%;aspect-ratio:1;max-width:170px;border-radius:50%;background:radial-gradient(circle at 50% 40%,#fff 0%,#F3EBDC 70%);display:grid;place-items:center;box-shadow:inset 0 0 0 1px #E6D7BC;transition:transform .45s cubic-bezier(.2,.9,.3,1.3),box-shadow .3s ease}' +
    '.ah-o:hover .ah-ill,.ah-o:focus-visible .ah-ill{transform:translateY(-4px) scale(1.03);box-shadow:inset 0 0 0 2px #3F6421,0 14px 30px rgba(24,45,9,.14)}' +
    '.ah-o:active .ah-ill{transform:scale(.95)}.ah-o svg{width:82%;height:82%}' +
    '.ah-o small{font-size:12px;color:#6B5A45;font-weight:600}.ah-o[aria-disabled=true]{opacity:.55}' +
    '.ah-bub{position:relative;align-self:flex-start;background:#182D09;color:#F5EEDF;border-radius:999px;padding:12px 22px;font-weight:700;font-size:15px;text-decoration:none;animation:ahBub 2.6s ease-in-out infinite}' +
    '.ah-bub:before{content:"";position:absolute;left:34px;top:-9px;border:10px solid transparent;border-top:0;border-bottom-color:#182D09}' +
    '@keyframes ahBub{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}' +
    '.ah-toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#182D09;color:#F5EEDF;padding:12px 18px;border-radius:14px;font:600 14px Manrope,system-ui,sans-serif;z-index:80;max-width:min(92vw,420px);text-align:center;box-shadow:0 12px 30px rgba(0,0,0,.3)}' +
    '@media (prefers-reduced-motion:reduce){.ah-slide.on img,.ah-bub{animation:none}.ah-track{scroll-behavior:auto}}';
  document.head.appendChild(css);
  document.body.classList.add('app-screen'); window.dispatchEvent(new Event('resize'));

  // Original line illustrations in our colors (our story began on a motorcycle)
  var ILL = {
    delivery: '<svg viewBox="0 0 120 120" aria-hidden="true"><ellipse cx="60" cy="100" rx="42" ry="4" fill="#E6D7BC"/><circle cx="34" cy="88" r="12" fill="none" stroke="#182D09" stroke-width="5"/><circle cx="88" cy="88" r="12" fill="none" stroke="#182D09" stroke-width="5"/><path d="M34 88h20l14-18h16l4 18" fill="none" stroke="#182D09" stroke-width="5" stroke-linejoin="round"/><path d="M70 70l-6-16h-8" fill="none" stroke="#182D09" stroke-width="5" stroke-linecap="round"/><rect x="20" y="56" width="26" height="22" rx="4" fill="#F2B544"/><path d="M27 64h12" stroke="#182D09" stroke-width="3" stroke-linecap="round"/><circle cx="62" cy="30" r="9" fill="#3F6421"/><path d="M56 40c-4 8-4 14 0 22l10 4" fill="none" stroke="#3F6421" stroke-width="7" stroke-linecap="round"/><path d="M60 46l14 6" stroke="#3F6421" stroke-width="5" stroke-linecap="round"/></svg>',
    take_out: '<svg viewBox="0 0 120 120" aria-hidden="true"><ellipse cx="60" cy="102" rx="44" ry="4" fill="#E6D7BC"/><rect x="16" y="66" width="88" height="34" rx="6" fill="#182D09"/><rect x="16" y="62" width="88" height="8" rx="3" fill="#3F6421"/><path d="M50 26h20l-3 34H53z" fill="#F5EEDF" stroke="#182D09" stroke-width="3.5" stroke-linejoin="round"/><path d="M48 26h24" stroke="#182D09" stroke-width="4" stroke-linecap="round"/><path d="M52 40h16" stroke="#F2B544" stroke-width="6"/><path d="M57 18c0-4 6-4 6-8" fill="none" stroke="#C9BFA8" stroke-width="2.5" stroke-linecap="round"/><path d="M28 54c6 0 10 2 14 6M92 54c-6 0-10 2-14 6" stroke="#5B3A24" stroke-width="6" stroke-linecap="round"/><path d="M36 82h16" stroke="#F2B544" stroke-width="4" stroke-linecap="round"/></svg>',
    dine_in: '<svg viewBox="0 0 120 120" aria-hidden="true"><ellipse cx="60" cy="104" rx="44" ry="4" fill="#E6D7BC"/><rect x="18" y="62" width="84" height="8" rx="4" fill="#5B3A24"/><path d="M30 70v32M90 70v32" stroke="#5B3A24" stroke-width="6" stroke-linecap="round"/><path d="M46 40h24v12a12 12 0 0 1-24 0z" fill="#F5EEDF" stroke="#182D09" stroke-width="3.5"/><path d="M70 44h4a5 5 0 0 1 0 10h-5" fill="none" stroke="#182D09" stroke-width="3.5"/><ellipse cx="58" cy="62" rx="20" ry="3" fill="#182D09"/><path d="M52 32c0-4 5-4 5-9M62 32c0-4 5-4 5-9" fill="none" stroke="#C9BFA8" stroke-width="2.5" stroke-linecap="round"/><path d="M80 48l3-10 3 10z" fill="#3F6421"/><rect x="81" y="48" width="4" height="14" fill="#3F6421"/></svg>'
  };

  var sec = document.createElement('section');
  sec.id = 'apphome'; sec.setAttribute('aria-label', 'Order');
  sec.innerHTML = '<div class="ah-in">' +
    '<div class="ah-top"><h1 class="ah-hi" id="ah-hi">' + greet() + ', higala! <small id="ah-sub">Rooted in Mindanao. Made to Be Shared.</small></h1>' +
    '<a class="ah-av" id="ah-av" href="account.html" aria-label="My account"><img src="assets/img/logo-mark.svg" alt=""></a></div>' +
    '<div class="ah-sign" id="ah-sign" hidden></div>' +
    '<div class="ah-stats">' +
    '<a class="ah-st" href="rewards.html"><span>TBB Points</span><strong id="ah-pts">0 pts</strong><i class="ah-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="url(#tbbg-pts)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="tbbg-pts" gradientUnits="userSpaceOnUse" x1="3" y1="3" x2="21" y2="21"><stop offset="0" stop-color="#F6DE9A"/><stop offset=".5" stop-color="#E2B654"/><stop offset="1" stop-color="#B8842A"/></linearGradient></defs><ellipse cx="12" cy="12" rx="5.6" ry="8.2" transform="rotate(35 12 12)"/><path d="M9.2 5.6c3.4 2.2 2.1 6.6 0.6 8.4s-1.6 4.2 0.9 5.4"/></svg></i></a>' +
    '<a class="ah-st" href="rewards.html"><span id="ah-tl">Club tier</span><strong id="ah-tier">Join free</strong><i class="ah-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="url(#tbbg-tier)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="tbbg-tier" gradientUnits="userSpaceOnUse" x1="3" y1="3" x2="21" y2="21"><stop offset="0" stop-color="#F6DE9A"/><stop offset=".5" stop-color="#E2B654"/><stop offset="1" stop-color="#B8842A"/></linearGradient></defs><path d="M4 17.5 3 7.5l5 4 4-6 4 6 5-4-1 10z"/><path d="M4.5 20.5h15"/><circle cx="12" cy="13.5" r="1.1"/></svg></i></a>' +
    '<a class="ah-st" href="rewards.html"><span>Rewards (₱)</span><strong id="ah-worth">₱0</strong><i class="ah-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="url(#tbbg-rwd)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><defs><linearGradient id="tbbg-rwd" gradientUnits="userSpaceOnUse" x1="3" y1="3" x2="21" y2="21"><stop offset="0" stop-color="#F6DE9A"/><stop offset=".5" stop-color="#E2B654"/><stop offset="1" stop-color="#B8842A"/></linearGradient></defs><rect x="4" y="10.5" width="16" height="10" rx="1.6"/><rect x="3" y="7" width="18" height="3.5" rx="1.2"/><path d="M12 7v13.5"/><path d="M12 7C10.6 4.2 7.4 3.6 7.4 5.6S10.2 7 12 7c1.8 0 4.6-.6 4.6-1.4S13.4 4.2 12 7z"/></svg></i></a></div>' +
    '<a class="ah-wal" id="ah-wal" href="rewards.html#wallet" hidden aria-label="TBB Wallet"><span><small>TBB WALLET</small><b id="ah-wbal">₱0</b></span><em id="ah-wcta">LOAD</em></a>' +
    '<div class="ah-car"><div class="ah-track" id="ah-track"></div><div class="ah-dots" id="ah-dots"></div></div>' +
    '<div class="ah-ot">' +
    '<button class="ah-o" type="button" data-ot="delivery"><b>Delivery</b><span class="ah-ill">' + ILL.delivery + '</span><small id="ah-dl-note">To your door</small></button>' +
    '<button class="ah-o" type="button" data-ot="take_out"><b>Pick up</b><span class="ah-ill">' + ILL.take_out + '</span><small>Skip the line</small></button>' +
    '<button class="ah-o" type="button" data-ot="dine_in"><b>Dine in</b><span class="ah-ill">' + ILL.dine_in + '</span><small>Sit with us</small></button></div>' +
    '<a class="ah-bub" href="menu.html">Start ordering your coffee now!</a>' +
    '</div>';
  var strip = document.querySelector('.native');
  if (strip && strip.parentNode) strip.parentNode.insertBefore(sec, strip); else document.body.insertBefore(sec, document.body.firstChild);

  var S = null;
  function toast(t) { var o = document.querySelector('.ah-toast'); if (o) o.remove(); var d = document.createElement('div'); d.className = 'ah-toast'; d.setAttribute('role', 'status'); d.textContent = t; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 3200); }
  function avail(t) { if (!S) return true; return t === 'delivery' ? !!S.delivery && S.store_lat != null : t === 'take_out' ? S.take_out !== false : S.dine_in !== false; }
  Array.prototype.forEach.call(sec.querySelectorAll('[data-ot]'), function (b) {
    b.addEventListener('click', function () {
      var t = b.getAttribute('data-ot');
      if (!avail(t)) return toast(t === 'delivery' ? 'Delivery isn’t open yet. Choose Pick up or Dine in for now.' : 'That’s paused right now. Please choose another option.');
      try { localStorage.setItem('tbb_otype', t); } catch (e) {}
      location.href = 'menu.html?type=' + t;
    });
  });

  /* member stats */
  function fill(r) {
    if (!r || r.error || !tok()) return;
    var first = r.first_name || String(r.me_name || r.name || '').split(' ')[0];
    if (first) document.getElementById('ah-hi').firstChild.nodeValue = greet() + ', ' + first + '! ';
    document.getElementById('ah-sub').textContent = 'Your TBB card is ready at the counter.';
    var c = r.club || {};
    document.getElementById('ah-pts').textContent = Number(r.points || 0).toLocaleString('en-PH') + ' pts';
    document.getElementById('ah-tier').textContent = c.enabled ? (c.label || r.tier_label || 'Silver') : (r.tier_label || 'Member');
    if (c.enabled && c.next_label) document.getElementById('ah-tl').textContent = (c.progress_pct || 0) + '% to ' + c.next_label;
    document.getElementById('ah-worth').textContent = peso(c.points_value || 0);
    var av = document.getElementById('ah-av'); if (first) { av.innerHTML = esc(first.charAt(0).toUpperCase()); }
  }
  window.addEventListener('tbb:member', function (e) { fill(e.detail); });
  // TBB Wallet balance (store credit): shown once top-ups are open, or whenever there is a balance
  function wal() {
    if (!tok() || !window.TBB) return;
    window.TBB.post('member', { action: 'wallet_status', token: tok() }).then(function (w) {
      if (!w || w.error) return;
      var bal = Number(w.balance) || 0, el = document.getElementById('ah-wal');
      el.hidden = !(w.enabled || bal > 0);
      document.getElementById('ah-wbal').textContent = peso(bal);
      document.getElementById('ah-wcta').textContent = w.enabled && w.verified ? (bal > 0 ? 'LOAD · PAY' : 'LOAD NOW') : 'USE IT';
    }).catch(function () {});
  }
  wal();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) wal(); });
  // guests: greet by the name saved at their last order
  if (!tok()) { try { var saved = JSON.parse(localStorage.getItem('tbb_me') || '{}').name; if (saved) document.getElementById('ah-hi').firstChild.nodeValue = greet() + ', ' + String(saved).split(' ')[0] + '! '; } catch (e) {} }

  /* ---------- Face ID / fingerprint: the phone's own lock, nothing to remember ----------
     Signed in, not set up on this phone → one tap turns it on (the phone asks for Face ID / fingerprint once).
     Not signed in → one tap and look / touch. No setup on this phone yet → Join or sign in once, then turn it on. */
  var P = window.TBBPasskey, ua = navigator.userAgent || '';
  var BIO = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document) ? 'Face ID' : /Android/.test(ua) ? 'fingerprint' : 'fingerprint or face';
    var sg = document.getElementById('ah-sign');
  function bioMsg(html, bad) { var m = sg.querySelector('.ah-bmsg') || sg.appendChild(document.createElement('div')); m.className = 'ah-bmsg' + (bad ? ' bad' : ''); m.innerHTML = html; return m; }
  function bioUI() {
    if (!P || !P.supported()) { sg.hidden = true; return; }
    var on = P.flag(), signed = !!tok();
    if (signed && on) { sg.hidden = true; return; } // already signed in on a phone that has it
    sg.hidden = false; sg.classList.toggle('setup', signed);
    sg.innerHTML = signed
      ? '<button type="button" id="ah-bio" class="pulse">Turn on ' + BIO + ' sign-in</button><small>One tap — next time you just ' + (BIO === 'Face ID' ? 'look at your phone' : 'touch your phone') + '.</small>'
      : '<button type="button" id="ah-bio">' + (on ? 'Welcome back — sign in with ' + BIO : 'Sign in with ' + BIO) + '</button>';
    document.getElementById('ah-bio').addEventListener('click', signed ? setup : signIn);
  }
  function setup() {
    var b = this; b.disabled = true; b.classList.remove('pulse');
    P.register(tok()).then(function () {
      sg.innerHTML = '<div class="ah-bmsg ok">✓ ' + BIO + ' sign-in is on for this phone.</div>'; setTimeout(function () { sg.hidden = true; }, 3500);
    }).catch(function (e) { b.disabled = false; if (!P.cancelled(e)) bioMsg(esc((e && e.message) || 'That didn’t work — please try again.'), true); });
  }
  function signIn() {
    var b = this; b.disabled = true;
    P.signIn().then(function () { location.reload(); }).catch(function (e) {
      b.disabled = false;
      // nothing saved on this phone yet (or they closed the prompt): show the one-time way in
      var m = bioMsg('<b>First time on this phone?</b> Sign in once — then turn on ' + BIO + ' and you’re done.' +
        '<span class="ah-g"></span><span class="ah-brow"><button type="button" data-j>JOIN FREE · 30 SEC</button><a href="account.html">I’m already a member</a></span>');
      m.querySelector('[data-j]').addEventListener('click', function () { if (window.TBBClub) window.TBBClub.join(); });
      if (window.TBBGoogle) TBBGoogle.enabled().then(function (ok) { if (!ok) return; var g = TBBGoogle.button(); g.addEventListener('click', function () { TBBGoogle.start('index.html'); }); m.querySelector('.ah-g').appendChild(g); });
    });
  }
  window.addEventListener('tbb:member', function () { setTimeout(bioUI, 400); }); // just joined → offer Face ID right away
  bioUI();

  if (window.TBBClub && window.TBBClub.me) fill(window.TBBClub.me);
  if (!tok()) {
    Array.prototype.forEach.call(sec.querySelectorAll('.ah-st'), function (a) { a.addEventListener('click', function (e) { if (tok() || !window.TBBClub) return; e.preventDefault(); window.TBBClub.join(); }); });
  }

  /* featured carousel (real menu items and prices) */
  var track = document.getElementById('ah-track'), dots = document.getElementById('ah-dots'), idx = 0, timer = null;
  var MEDIA = T.SUPABASE_URL + '/storage/v1/object/public/site-media/';
  function promoSlide(p, prods) { // a live promo from Marketing (back office → Promos & rewards)
    var pr = p.product_id && prods.filter(function (x) { return x.id === p.product_id; })[0];
    var href = p.product_id ? 'menu.html#p=' + encodeURIComponent(p.product_id) : (p.link || 'rewards.html');
    var img = p.image_path ? '<img class="ph" src="' + MEDIA + esc(p.image_path) + '" alt="">' : pr && pr.media && pr.media.slug ? '<img src="assets/img/cut/' + esc(pr.media.slug) + '.webp" alt="">' : '';
    return '<a class="ah-slide ah-promo" href="' + esc(href) + '" aria-label="' + esc(p.title) + '">' + img +
      '<div class="ah-cap"><span class="ah-kick">' + esc(p.kicker || ({ bundle: 'BUNDLE', reward: 'MEMBER REWARD', event: 'EVENT' }[p.kind] || 'PROMO')) + '</span><h2 class="ah-name">' + esc(p.title) + '</h2>' +
      (p.body ? '<p class="ah-desc">' + esc(p.body) + '</p>' : '') + '<span class="ah-go">' + esc(String(p.cta_label || 'Order now').toUpperCase()) + ' →</span></div></a>';
  }
  function slides(list, promos) {
    var by = {}; list.forEach(function (p) { var s = (p.media || {}).slug; if (s) by[s] = p; });
    var picks = FEATURED.map(function (s) { return by[s]; }).filter(function (p) { return p && p.available !== false; });
    promos = (promos || []).filter(function (p) { return !p.tiers || !p.tiers.length; }).slice(0, 4);
    if (!picks.length && !promos.length) { document.querySelector('.ah-car').hidden = true; return; }
    track.innerHTML = promos.map(function (p) { return promoSlide(p, list); }).join('') + picks.map(function (p, i) {
      var pr = (p.sizes || []).map(function (z) { return Number(z.price) || 0; }).filter(Boolean);
      var min = pr.length ? Math.min.apply(null, pr) : 0;
      return '<a class="ah-slide" href="menu.html#p=' + encodeURIComponent(p.id) + '" aria-label="' + esc(p.name) + ', order now">' +
        '<img src="assets/img/hero/' + esc(p.media.slug) + '.webp" alt="" loading="' + (i ? 'lazy' : 'eager') + '">' +
        '<div class="ah-cap"><span class="ah-kick">' + esc(p.tag || 'MADE FOR SHARING') + '</span><h2 class="ah-name">' + esc(p.name) + '</h2>' +
        (p.description ? '<p class="ah-desc">' + esc(p.description) + '</p>' : '') + '<span class="ah-go">ORDER NOW →</span></div>' +
        (min ? '<div class="ah-price" aria-hidden="true"><small>' + (pr.length > 1 ? 'FROM' : 'ONLY') + '</small><b>' + peso(min) + '</b></div>' : '') + '</a>';
    }).join('');
    track.firstElementChild.classList.add('on');
    dots.innerHTML = Array.prototype.map.call(track.children, function (el, i) { return '<button type="button" aria-label="Show ' + esc(el.getAttribute('aria-label') || 'slide ' + (i + 1)) + '" aria-current="' + (i === 0) + '"></button>'; }).join('');
    Array.prototype.forEach.call(dots.children, function (d, i) { d.onclick = function () { go(i); restart(); }; });
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting && e.intersectionRatio > .6) { var i = Array.prototype.indexOf.call(track.children, e.target); idx = i; mark(); } });
    }, { root: track, threshold: [.6] });
    Array.prototype.forEach.call(track.children, function (s) { io.observe(s); });
    track.addEventListener('pointerdown', restart, { passive: true });
    restart();
  }
  function mark() { Array.prototype.forEach.call(track.children, function (s, i) { s.classList.toggle('on', i === idx); }); Array.prototype.forEach.call(dots.children, function (d, i) { d.setAttribute('aria-current', String(i === idx)); }); }
  function go(i) { var s = track.children[i]; if (!s) return; idx = i; track.scrollTo({ left: s.offsetLeft - (track.clientWidth - s.clientWidth) / 2, behavior: 'smooth' }); mark(); }
  function restart() { clearInterval(timer); if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; timer = setInterval(function () { if (document.hidden) return; go((idx + 1) % track.children.length); }, 5200); }

  var promoQ = T.rest('promos?select=id,kind,kicker,title,body,image_path,product_id,link,cta_label,tiers&order=sort.asc,starts_at.desc&limit=8').catch(function () { return []; });
  T.rest('products?select=id,name,tag,description,sizes,media,available,sort&order=sort.asc')
    .then(function (list) { return promoQ.then(function (pr) { slides(list, pr); }); })
    .catch(function () { promoQ.then(function (pr) { slides(window.TBB_FALLBACK || [], pr); }); });
  T.rest('store_settings?select=delivery,store_lat,take_out,dine_in,delivery_fee,ordering_open,maintenance,maintenance_msg,maintenance_until&id=eq.1').then(function (r) {
    S = r && r[0]; if (!S) return;
    // scheduled maintenance: the full notice (status, times, what we're updating) — shown also before it starts and just after it ends
    var mm = document.createElement('div'); mm.setAttribute('data-tbb-maint', ''); mm.hidden = true;
    var top0 = sec.querySelector('.ah-top'); top0.parentNode.insertBefore(mm, top0.nextSibling);
    if (window.TBBMaint) window.TBBMaint.mount(mm);
    if ((S.maintenance && !window.TBBMaint) || (!S.maintenance && S.ordering_open === false)) {
      var mb = document.createElement('div'); mb.setAttribute('role', 'status');
      mb.style.cssText = 'background:#182D09;color:#F5EEDF;border-radius:18px;padding:14px 16px;font-weight:700;font-size:14.5px;line-height:1.45;display:flex;gap:10px;align-items:flex-start';
      mb.innerHTML = '<span aria-hidden="true" style="font-size:20px">🛠</span><span>' + esc(S.maintenance ? (S.maintenance_msg || 'We’re improving our app — online ordering is paused for a moment.') : 'Online ordering is paused right now — you can still order at our counter.') +
        (S.maintenance && S.maintenance_until ? ' Back by ' + esc(new Date(S.maintenance_until).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })) + '.' : '') + '</span>';
      var top = sec.querySelector('.ah-top'); top.parentNode.insertBefore(mb, top.nextSibling);
    }
    if (!avail('delivery')) { var b = sec.querySelector('[data-ot=delivery]'); b.setAttribute('aria-disabled', 'true'); document.getElementById('ah-dl-note').textContent = 'Coming soon'; }
    else document.getElementById('ah-dl-note').textContent = S.delivery_fee ? 'Fee ' + peso(S.delivery_fee) : 'Free delivery';
  }).catch(function () {});
})();
