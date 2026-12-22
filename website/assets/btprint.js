/* The Brew Box back office — printing for order slips and transaction reports.
   Three ways to print, picked once per device and remembered:
   1. Bluetooth (direct): Chrome or Edge on Android, Windows, Mac, ChromeOS and Linux talk to a Bluetooth LE thermal printer (ESC/POS).
      iPhone/iPad Safari cannot do this (Apple does not allow Web Bluetooth), so it is hidden there.
   2. RawBT app (Android): for printers that only speak "classic" Bluetooth. The free RawBT app receives the slip and prints it.
   3. Print dialog: the phone's or computer's own print window (AirPrint on iPhone, Wi-Fi/USB printers, or Save as PDF).
   A slip is built once as a list of lines, then drawn as printer bytes (1, 2) or as a narrow web page (3). */
(function () {
  'use strict';
  var KEY = 'tbb-print-way';
  // Bluetooth LE services that cheap 58/80 mm thermal printers use (asked for up front, as Chrome requires).
  var SERVICES = ['000018f0-0000-1000-8000-00805f9b34fb', '0000ff00-0000-1000-8000-00805f9b34fb', '0000ffe0-0000-1000-8000-00805f9b34fb',
    '0000fee7-0000-1000-8000-00805f9b34fb', '0000ae30-0000-1000-8000-00805f9b34fb', '0000ae00-0000-1000-8000-00805f9b34fb',
    '0000ff80-0000-1000-8000-00805f9b34fb', '0000fff0-0000-1000-8000-00805f9b34fb', '0000ffb0-0000-1000-8000-00805f9b34fb',
    '0000af30-0000-1000-8000-00805f9b34fb', 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    '000018f0-0000-1000-8000-00805f9b34fc'];
  var ua = navigator.userAgent || '';
  var android = /Android/i.test(ua), ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var hasBt = !!(navigator.bluetooth && navigator.bluetooth.requestDevice) && !ios;
  var dev = null, chr = null;

  /* ---------- text helpers ---------- */
  // Thermal printers print plain ASCII well; swap the peso sign and accents so nothing comes out as "?".
  function ascii(s) {
    return String(s == null ? '' : s).replace(/₱/g, 'P').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/×/g, 'x').replace(/…/g, '...')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E\n]/g, '');
  }
  function wrap(s, w) {
    var out = []; String(s).split('\n').forEach(function (para) {
      var line = ''; para.split(/\s+/).forEach(function (word) {
        while (word.length > w) { if (line) { out.push(line); line = ''; } out.push(word.slice(0, w)); word = word.slice(w); }
        if (!word) return;
        if (!line) line = word; else if ((line + ' ' + word).length <= w) line += ' ' + word; else { out.push(line); line = word; }
      });
      out.push(line);
    });
    return out;
  }
  function cols(mm) { return mm === 80 ? 48 : 32; }

  /* ---------- logo: the brand mark, made black on white for paper ---------- */
  var logoCache = {};
  function logo(px) {
    if (logoCache[px]) return logoCache[px];
    logoCache[px] = new Promise(function (res) {
      var img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = function () {
        try {
          var c = document.createElement('canvas'); c.width = px; c.height = px;
          var g = c.getContext('2d'); g.drawImage(img, 0, 0, px, px);
          var d = g.getImageData(0, 0, px, px).data, bits = new Uint8Array(px * px);
          for (var i = 0; i < px * px; i++) bits[i] = d[i * 4 + 3] > 110 ? 1 : 0; // the mark is drawn in cream on clear: anything drawn = black ink
          res({ w: px, h: px, bits: bits });
        } catch (e) { res(null); }
      };
      img.onerror = function () { res(null); };
      img.src = 'assets/img/logo-mark.svg';
    });
    return logoCache[px];
  }

  /* ---------- ESC/POS bytes ---------- */
  function escpos(doc, mm) {
    var W = cols(mm), out = [];
    function push() { for (var i = 0; i < arguments.length; i++) out.push(arguments[i]); }
    function txt(s) { s = ascii(s); for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); }
    push(0x1B, 0x40); // reset
    return Promise.resolve(doc.some(function (l) { return l.t === 'logo'; }) ? logo(mm === 80 ? 192 : 144) : null).then(function (lg) {
      doc.forEach(function (l) {
        var al = l.align === 'center' ? 1 : l.align === 'right' ? 2 : 0;
        if (l.t === 'logo') {
          if (!lg) return;
          var bw = Math.ceil(lg.w / 8); push(0x1B, 0x61, 1, 0x1D, 0x76, 0x30, 0, bw & 255, bw >> 8, lg.h & 255, lg.h >> 8);
          for (var y = 0; y < lg.h; y++) for (var b = 0; b < bw; b++) { var v = 0; for (var k = 0; k < 8; k++) { var x = b * 8 + k; if (x < lg.w && lg.bits[y * lg.w + x]) v |= 0x80 >> k; } out.push(v); }
          push(0x0A); return;
        }
        if (l.t === 'hr') { push(0x1B, 0x61, 0); txt(new Array(W + 1).join(l.ch || '-')); push(0x0A); return; }
        if (l.t === 'feed') { push(0x1B, 0x64, l.n || 1); return; }
        if (l.t === 'cut') { push(0x1B, 0x61, 0, 0x1B, 0x64, 4, 0x1D, 0x56, 0x42, 0x00); return; } // between tickets printed together
        if (l.t === 'row') {
          var w = l.big ? Math.floor(W / 2) : W, r = ascii(l.r), left = wrap(ascii(l.l), Math.max(8, w - r.length - 1));
          push(0x1B, 0x61, 0, 0x1B, 0x45, l.bold ? 1 : 0, 0x1D, 0x21, l.big ? 0x11 : 0);
          left.forEach(function (s, i) { txt(i === left.length - 1 ? s + new Array(Math.max(1, w - s.length - r.length) + 1).join(' ') + r : s); push(0x0A); });
          push(0x1B, 0x45, 0, 0x1D, 0x21, 0); return;
        }
        var ww = l.big ? Math.floor(W / 2) : W;
        push(0x1B, 0x61, al, 0x1B, 0x45, l.bold ? 1 : 0, 0x1D, 0x21, l.big ? 0x11 : 0);
        wrap(ascii(l.s), ww).forEach(function (s) { txt(s); push(0x0A); });
        push(0x1B, 0x45, 0, 0x1D, 0x21, 0);
      });
      push(0x1B, 0x61, 0, 0x1B, 0x64, 4, 0x1D, 0x56, 0x42, 0x00); // feed, then cut where the printer has a cutter
      return new Uint8Array(out);
    });
  }

  /* ---------- page for the print dialog ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function html(doc, mm) {
    var body = doc.map(function (l) {
      var st = 'text-align:' + (l.align || 'left') + ';' + (l.bold ? 'font-weight:700;' : '') + (l.big ? 'font-size:1.45em;' : '');
      if (l.t === 'logo') return '<div style="text-align:center"><img src="assets/img/logo-mark.svg" alt="" style="width:34%;filter:brightness(0);margin:2px auto 4px"></div>';
      if (l.t === 'hr') return '<div style="border-top:1px dashed #000;margin:4px 0"></div>';
      if (l.t === 'feed') return '<div style="height:' + (l.n || 1) * 0.9 + 'em"></div>';
      if (l.t === 'cut') return '<div style="break-after:page;border-top:1px dashed #000;margin:10px 0"></div>';
      if (l.t === 'row') return '<div style="display:flex;justify-content:space-between;gap:8px;' + st + '"><span>' + esc(l.l) + '</span><span style="white-space:nowrap">' + esc(l.r) + '</span></div>';
      return '<div style="' + st + 'white-space:pre-wrap">' + esc(l.s) + '</div>';
    }).join('');
    var width = mm ? mm - 6 + 'mm' : '100%';
    return '<!doctype html><html><head><meta charset="utf-8"><title>Print</title><base href="' + esc(location.href) + '"><style>@page{' + (mm ? 'size:' + mm + 'mm auto;' : '') + 'margin:' + (mm ? '3mm' : '12mm') + '}body{margin:0;font:12px/1.35 "Courier New",monospace;color:#000;background:#fff}.slip{width:' + width + ';max-width:' + (mm ? width : '720px') + ';margin:0 auto}</style></head><body><div class="slip">' + body + '</div></body></html>';
  }
  function dialog(doc, mm) {
    return new Promise(function (res) {
      var f = document.createElement('iframe'); f.setAttribute('aria-hidden', 'true');
      f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      document.body.appendChild(f);
      var d = f.contentDocument; d.open(); d.write(html(doc, mm)); d.close();
      var go = function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) {} setTimeout(function () { f.remove(); res('dialog'); }, 1500); };
      var imgs = d.images, left = imgs.length; if (!left) setTimeout(go, 150);
      Array.prototype.forEach.call(imgs, function (im) { var done = function () { if (--left === 0) setTimeout(go, 100); }; if (im.complete) done(); else { im.onload = done; im.onerror = done; } });
    });
  }

  /* ---------- Bluetooth LE ---------- */
  function findChar(server) {
    return server.getPrimaryServices().then(function (svcs) {
      var tries = svcs.map(function (s) { return s.getCharacteristics().then(function (cs) { return cs.filter(function (c) { return c.properties.write || c.properties.writeWithoutResponse; })[0] || null; }, function () { return null; }); });
      return Promise.all(tries).then(function (found) { var c = found.filter(Boolean)[0]; if (!c) throw new Error('This printer did not offer a way to send it text. Try the RawBT app or the print dialog.'); return c; });
    });
  }
  function connect(pick) {
    if (!hasBt) return Promise.reject(new Error(ios ? 'iPhone and iPad can’t print over Bluetooth from a web page. Use the print dialog instead.' : 'This browser can’t use Bluetooth. Open the back office in Chrome.'));
    if (chr && dev && dev.gatt && dev.gatt.connected && !pick) return Promise.resolve(chr);
    var get = (!pick && dev) ? Promise.resolve(dev)
      : (!pick && navigator.bluetooth.getDevices) ? remembered().catch(pickNew)
      : pickNew();
    return get.then(function (d) {
      dev = d; try { localStorage.setItem('tbb-bt-name', d.name || 'Bluetooth printer'); } catch (e) {}
      d.addEventListener('gattserverdisconnected', function () { chr = null; });
      return d.gatt.connect();
    }).then(findChar).then(function (c) { chr = c; return c; });
  }
  function pickNew() { return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES }); }
  // After a reload, Chrome may still allow the printer paired before (no tap needed). If not, a tap on PAIR is needed again.
  function remembered() {
    var want = ''; try { want = localStorage.getItem('tbb-bt-name') || ''; } catch (e) {}
    return navigator.bluetooth.getDevices().then(function (list) {
      var d = list.filter(function (x) { return !want || x.name === want; })[0] || list[0];
      if (!d) { var er = new Error('Tap PAIR PRINTER once to connect the printer again.'); er.name = 'NeedTap'; throw er; }
      return d;
    });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function send(bytes) {
    return connect(false).then(function (c) {
      var size = 180, p = Promise.resolve();
      for (var i = 0; i < bytes.length; i += size) (function (part) {
        p = p.then(function () { return c.properties.writeWithoutResponse && c.writeValueWithoutResponse ? c.writeValueWithoutResponse(part) : c.writeValue(part); }).then(function () { return sleep(25); });
      })(bytes.slice(i, i + size));
      return p;
    });
  }

  /* ---------- RawBT (Android app) ---------- */
  function rawbtUrl(bytes) {
    var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return 'intent:base64,' + btoa(s) + '#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;';
  }
  function rawbt(bytes) { location.href = rawbtUrl(bytes); return Promise.resolve('rawbt'); }
  // Silent printing with no tap: the "Server for RawBT" app listens on this phone at ws://127.0.0.1:40213.
  // Android only opens another app (RawBT) after a tap, so without that server app an automatic print waits for one tap.
  function rawbtSilent(bytes) {
    return new Promise(function (res, rej) {
      var ws, t = setTimeout(function () { try { ws.close(); } catch (e) {} rej(new Error('RawBT server not reachable')); }, 2500);
      try { ws = new WebSocket('ws://127.0.0.1:40213/'); } catch (e) { clearTimeout(t); return rej(e); }
      ws.onerror = function () { clearTimeout(t); rej(new Error('RawBT server not reachable')); };
      ws.onopen = function () { try { ws.send(rawbtUrl(bytes)); setTimeout(function () { try { ws.close(1000, 'done'); } catch (e) {} }, 300); clearTimeout(t); res('rawbt-server'); } catch (e) { clearTimeout(t); rej(e); } };
    });
  }

  /* ---------- public ---------- */
  function way() { var w = ''; try { w = localStorage.getItem(KEY) || ''; } catch (e) {} if (w === 'bt' && !hasBt) w = ''; if (w === 'rawbt' && !android) w = ''; return w || (hasBt ? 'bt' : 'dialog'); }
  function setWay(w) { try { localStorage.setItem(KEY, w); } catch (e) {} }
  // doc: list of lines; opts.mm: 58 or 80 (paper), opts.way: override; opts.page: true = full-size page in the print dialog (reports)
  function print(doc, opts) {
    opts = opts || {}; var w = opts.way || way(), mm = opts.mm === 80 ? 80 : 58;
    if (w === 'dialog') return dialog(doc, opts.page ? 0 : mm);
    return escpos(doc, mm).then(function (bytes) { return w === 'rawbt' ? rawbt(bytes) : send(bytes).then(function () { return 'bt'; }); });
  }
  function printerName() { try { return dev ? (dev.name || 'Bluetooth printer') : (localStorage.getItem('tbb-bt-name') || ''); } catch (e) { return ''; } }
  function connected() { return !!(dev && dev.gatt && dev.gatt.connected); }

  // For automatic printing (no tap): 'bt' prints only if the printer can connect without a tap; 'rawbt' only through the RawBT server app.
  function printSilent(doc, opts) {
    opts = opts || {}; var w = way(), mm = opts.mm === 80 ? 80 : 58;
    if (w === 'dialog') { var e = new Error('The print dialog needs a tap.'); e.name = 'NeedTap'; return Promise.reject(e); }
    return escpos(doc, mm).then(function (bytes) {
      if (w === 'bt') return send(bytes).then(function () { return 'bt'; }).catch(function (er) { if (er && (er.name === 'SecurityError' || er.name === 'NotFoundError')) er.name = 'NeedTap'; throw er; });
      return rawbtSilent(bytes).catch(function () { var er = new Error('Tap to print with RawBT.'); er.name = 'NeedTap'; throw er; });
    });
  }
  window.TBBPrint = { print: print, printSilent: printSilent, connect: function () { return connect(true); }, way: way, setWay: setWay, printerName: printerName, connected: connected,
    canBluetooth: hasBt, android: android, ios: ios, ascii: ascii, wrap: wrap, cols: cols, _escpos: escpos, _html: html };
})();
