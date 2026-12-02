/* The Brew Box — scroll reveals + scroll-driven menu videos */
(function () {
class DCLogic { constructor() { this.props = {}; this.state = null; } setState() {} }

class Component extends DCLogic {
  startReveal() {
    if (typeof window === 'undefined' || this._rv) return;
    const root = document.querySelector('.tbb');
    if (!root) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !('IntersectionObserver' in window)) return;
    if (!document.getElementById('tbb-rv-css')) {
      const st = document.createElement('style');
      st.id = 'tbb-rv-css';
      st.textContent = 'html{scroll-behavior:smooth}' +
        '[data-rv]{opacity:0;transform:translateY(32px) scale(.985);transition:opacity .9s cubic-bezier(.2,.7,.2,1),transform 1.1s cubic-bezier(.2,.7,.2,1);transition-delay:var(--rvd,0ms);will-change:opacity,transform}' +
        '[data-rv][data-in]{opacity:1;transform:none}';
      document.head.appendChild(st);
    }
    const h = () => window.innerHeight || document.documentElement.clientHeight || 800;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.setAttribute('data-in', ''); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0 });
    const SEL = 'section h1, section h2, section > div > div > p, section .card, section .vcard, section .pcard, section .photo, section article, section .ph';
    let ready = false;
    const tag = () => {
      root.querySelectorAll(SEL).forEach((el) => {
        if (el.hasAttribute('data-rv') || (el.parentElement && el.parentElement.closest('[data-rv]')) || el.closest('[role="dialog"]') || el.closest('header') || el.closest('nav')) return;
        const sibs = el.parentElement ? Array.prototype.filter.call(el.parentElement.children, (c) => c.matches(SEL)) : [];
        const i = Math.max(0, sibs.indexOf(el));
        el.style.setProperty('--rvd', ((i % 4) * 90) + 'ms');
        const r = el.getBoundingClientRect();
        el.setAttribute('data-rv', '');
        if (r.top < h() * 0.92 && r.bottom > 0) {
          if (ready) requestAnimationFrame(() => requestAnimationFrame(() => el.setAttribute('data-in', '')));
          else el.setAttribute('data-in', '');
          return;
        }
        io.observe(el);
      });
    };
    tag();
    ready = true;
    let t = 0;
    const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(tag, 60); });
    mo.observe(root, { childList: true, subtree: true });
    this._rv = { io: io, mo: mo };
  }
  stopReveal() {
    if (this._rv) { this._rv.io.disconnect(); this._rv.mo.disconnect(); this._rv = null; }
  }
  componentDidMount() {
    this.startReveal();
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const conn = navigator.connection || {};
    if ((mq && mq.matches) || conn.saveData) return;
    const st = this._scrub = { idle: 0, settle: false, raf: 0 };
    const vh = () => window.innerHeight || document.documentElement.clientHeight || 800;
    const vw = () => window.innerWidth || document.documentElement.clientWidth || 1200;
    const tick = () => {
      st.raf = 0;
      let busy = false;
      const h = vh(), w = vw();
      document.querySelectorAll('video[data-scrub]').forEach((v) => {
        const r = v.getBoundingClientRect();
        const inView = r.bottom > h * 0.04 && r.top < h * 0.96 && r.right > 0 && r.left < w;
        if (!inView) {
          if (v._hi) { v._done = false; v._hi = 0; if (!v.paused) v.pause(); try { v.currentTime = 0; } catch (e) {} }
          return;
        }
        if (v.preload !== 'auto') { v.preload = 'auto'; try { v.load(); } catch (e) {} }
        const d = v.duration;
        if (!d || isNaN(d) || v.readyState < 2) { busy = true; return; }
        const end = d - 0.05;
        const p = Math.max(0, Math.min(1, (h - r.top) / (h * 0.55 + r.height * 0.5)));
        if (st.settle) v._done = true;
        const target = v._done ? end : Math.max(v._hi || 0, p * end);
        v._hi = Math.max(target, 0.001);
        const diff = target - v.currentTime;
        if (diff > 0.04) {
          const want = Math.max(0.85, Math.min(2.4, diff * 1.8));
          v._rate = (v._rate || 1) + (want - (v._rate || 1)) * 0.18;
          if (Math.abs(v.playbackRate - v._rate) > 0.05) v.playbackRate = v._rate;
          if (v.paused) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
          busy = true;
        } else if (!v.paused) { v.pause(); }
      });
      if (busy) st.raf = requestAnimationFrame(tick);
    };
    const kick = () => { if (!st.raf) st.raf = requestAnimationFrame(tick); };
    st.on = () => {
      st.settle = false;
      clearTimeout(st.idle);
      st.idle = setTimeout(() => { st.settle = true; kick(); }, 260);
      kick();
    };
    if ('IntersectionObserver' in window) {
      const pre = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { const v = e.target; if (v.preload !== 'auto') { v.preload = 'auto'; try { v.load(); } catch (x) {} } pre.unobserve(v); } }), { rootMargin: '900px 0px' });
      const watch = () => document.querySelectorAll('video[data-scrub]:not([data-pre])').forEach((v) => { v.setAttribute('data-pre', ''); pre.observe(v); });
      watch(); new MutationObserver(watch).observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener('scroll', st.on, { passive: true, capture: true });
    window.addEventListener('resize', st.on, { passive: true });
  }
  componentWillUnmount() {
    this.stopReveal();
    const st = this._scrub;
    if (!st) return;
    window.removeEventListener('scroll', st.on, { capture: true });
    window.removeEventListener('resize', st.on);
    clearTimeout(st.idle);
    if (st.raf) cancelAnimationFrame(st.raf);
  }
}

function start() { try { new Component().componentDidMount(); } catch (e) { console.error(e); } }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
