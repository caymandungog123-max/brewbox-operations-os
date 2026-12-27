"""Draws the back-office training videos frame by frame (no browser needed).

Each video is a list of steps. A step is a screen (cards, buttons, pills drawn in the
back office's own colours and button words), the id of the button to tap, and a caption.
The pointer glides to the button, the button glows while the caption is read, then it is
tapped and the next screen appears. Demo data only.

Run:  python3 tools/training-videos/make.py   (needs Pillow + ffmpeg, fonts in /tmp/fonts)
"""
import math, os, shutil, subprocess, tempfile
from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 720   # logical size; frames are drawn Z times bigger
TOP_H = 64
CAP_Y = 588
Z = 1
PORTRAIT = False
FPS = 15


def configure(portrait=False):
    """Landscape 1280x720 for the back office, or portrait 720x1280 (360x640 drawn at 2x) for phones."""
    global W, H, CAP_Y, Z, PORTRAIT
    PORTRAIT = portrait
    if portrait: W, H, CAP_Y, Z = 360, 640, 450, 2
    else: W, H, CAP_Y, Z = 1280, 720, 588, 1
    _fc.clear()


class LF:
    def __init__(self, real, size): self.real, self.size = real, size


class ZDraw:
    """ImageDraw that takes logical coordinates and draws them Z times bigger, so phone frames stay sharp."""
    def __init__(self, img): self.d = ImageDraw.Draw(img)
    def _b(self, box): return [v * Z for v in box]
    def text(self, xy, t, font, fill): self.d.text((xy[0] * Z, xy[1] * Z), t, font=font.real, fill=fill)
    def textlength(self, t, font): return self.d.textlength(t, font=font.real) / Z
    def rectangle(self, box, fill=None): self.d.rectangle(self._b(box), fill=fill)
    def rounded_rectangle(self, box, r, fill=None, outline=None, width=0):
        self.d.rounded_rectangle(self._b(box), r * Z, fill=fill, outline=outline, width=int(width * Z))
    def ellipse(self, box, fill=None, outline=None, width=0): self.d.ellipse(self._b(box), fill=fill, outline=outline, width=int(width * Z))
    def line(self, pts, fill=None, width=1): self.d.line(self._b(pts), fill=fill, width=int(width * Z))


def canvas(w, h, col): return Image.new('RGB', (int(w * Z), int(h * Z)), col)
FONT_DIR = os.environ.get('TBB_FONTS', '/tmp/fonts')

C = {
    'bg': '#FBF8F2', 'ink': '#182D09', 'cream': '#F5EEDF', 'muted': '#6B5A45', 'brown': '#4A3B2C',
    'line': '#CDBF9F', 'soft': '#EFE6D3', 'white': '#FFFFFF', 'green': '#3F6421', 'ok': '#3F8A2C',
    'red': '#B3261E', 'amber': '#FFB703', 'blue': '#0E4A7A', 'take': '#B5562B',
}
TONES = {
    'ok': ('#E4ECD5', '#2F4D18'), 'wait': ('#F4E2C4', '#7A4A12'), 'bad': ('#F3D9D2', '#8A2A14'),
    'new': ('#182D09', '#F5EEDF'), 'ready': ('#3F6421', '#FFFFFF'), 'n': ('#EFE6D3', '#4A3B2C'),
    'dine': ('#182D09', '#F5EEDF'), 'deliv': ('#0E4A7A', '#FFFFFF'), 'take': ('#B5562B', '#FFFFFF'),
}
BANNERS = {
    'info': ('#E3EEFF', '#0A4DB8'), 'warn': ('#FFF4D6', '#6A4A00'), 'bad': ('#F3D9D2', '#8A2A14'),
    'ok': ('#E4F2DC', '#2B6A1F'), 'deliv': ('#EEF4FA', '#183A5A'), 'note': ('#FFF4D6', '#5A3D06'),
}
BTN = {  # bg, text, border
    'primary': ('#182D09', '#F5EEDF', None), 'default': ('#EFE6D3', '#182D09', None),
    'ghost': (None, '#182D09', '#CDBF9F'), 'red': ('#B3261E', '#FFFFFF', None),
    'ok': ('#3F8A2C', '#FFFFFF', None), 'go': ('#3F6421', '#FFFFFF', None),
    'link': (None, '#6B5A45', None),
}

_fc = {}
def font(size, weight='Bold', serif=False):
    key = (size, weight, serif)
    if key not in _fc:
        f = ImageFont.truetype(os.path.join(FONT_DIR, 'Fraunces.ttf' if serif else 'Manrope.ttf'), int(round(size * Z)))
        if serif:
            f.set_variation_by_axes([48, 500, 0, 0])
        else:
            f.set_variation_by_name(weight)
        _fc[key] = LF(f, size)
    return _fc[key]

def tw(d, text, f):
    return d.textlength(text, font=f)

def wrap(d, text, f, width):
    out = []
    for para in text.split('\n'):
        words, line = para.split(' '), ''
        for w in words:
            t = (line + ' ' + w).strip()
            if tw(d, t, f) <= width or not line:
                line = t
            else:
                out.append(line); line = w
        out.append(line)
    return out

def mix(c1, c2, t):
    a = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]; b = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    return '#%02X%02X%02X' % tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


class Layout:
    """Measures and draws one screen. Returns the box of every element with an id."""

    def __init__(self, d, x, width):
        self.d, self.x, self.w, self.boxes = d, x, width, {}

    def block(self, el, x, y, w, draw, pressed=None):
        d, kind = self.d, el[0]
        pr = pressed or set()
        if kind == 'gap':
            return el[1]
        if kind == 'h':
            f = font(el[2] if len(el) > 2 else 30, serif=True)
            lines = wrap(d, el[1], f, w)
            for i, ln in enumerate(lines):
                if draw: d.text((x, y + i * (f.size + 6)), ln, font=f, fill=C['ink'])
            return len(lines) * (f.size + 6)
        if kind == 'p':
            size = el[3] if len(el) > 3 else 18
            f = font(size, el[4] if len(el) > 4 else 'Medium')
            col = el[2] if len(el) > 2 and el[2] else C['brown']
            lines = wrap(d, el[1], f, w)
            for i, ln in enumerate(lines):
                if draw: d.text((x, y + i * (size + 8)), ln, font=f, fill=col)
            return len(lines) * (size + 8) - 4
        if kind == 'ref':  # big order number + type badge + time
            ref, otype, label, when = el[1], el[2], el[3], el[4]
            f = font(26, 'ExtraBold'); fb = font(17, 'ExtraBold')
            if draw: d.text((x, y + 4), ref, font=f, fill=C['ink'])
            bx = x + tw(d, ref, f) + 16
            bw = tw(d, label, fb) + 34
            bg, fg = TONES[otype]
            if draw:
                d.rounded_rectangle([bx, y, bx + bw, y + 40], 20, fill=bg)
                d.text((bx + 17, y + 9), label, font=fb, fill=fg)
                ft = font(16, 'SemiBold'); d.text((x + w - tw(d, when, ft), y + 10), when, font=ft, fill=C['muted'])
            return 44
        if kind == 'pills':
            f = font(13, 'ExtraBold'); cx = x
            for text, tone in el[1]:
                pw = tw(d, text, f) + 24
                bg, fg = TONES[tone]
                if draw:
                    d.rounded_rectangle([cx, y, cx + pw, y + 28], 14, fill=bg)
                    d.text((cx + 12, y + 6), text, font=f, fill=fg)
                cx += pw + 8
            if len(el) > 2: self.boxes[el[2]] = (x - 4, y - 4, cx, y + 32)
            return 28
        if kind == 'who':
            f = font(18, 'Bold'); f2 = font(18, 'Medium')
            if draw:
                d.text((x, y), el[1], font=f, fill=C['ink'])
                d.text((x + tw(d, el[1], f) + 10, y), '· ' + el[2], font=f2, fill=C['green'])
            return 26
        if kind == 'lines':
            fq = font(22, 'ExtraBold'); fn = font(21, 'ExtraBold'); fm = font(15, 'Bold'); yy = y
            for qty, name, meta in el[1]:
                if draw:
                    d.rounded_rectangle([x, yy, x + 54, yy + 36], 10, fill=C['ink'])
                    q = qty + '×'; d.text((x + 27 - tw(d, q, fq) / 2, yy + 4), q, font=fq, fill=C['cream'])
                    d.text((x + 68, yy + 2), name, font=fn, fill=C['ink'])
                    if meta: d.text((x + 68, yy + 30), meta, font=fm, fill='#5B4A35')
                yy += 58 if meta else 46
            return yy - y - 6
        if kind == 'total':
            f = font(20, 'ExtraBold')
            if draw:
                d.text((x, y), el[1], font=f, fill=C['ink'])
                d.text((x + w - tw(d, el[2], f), y), el[2], font=f, fill=C['ink'])
            return 28
        if kind in ('banner', 'new'):
            if kind == 'new':
                f = font(20, 'ExtraBold'); lines = [el[1] if len(el) > 1 else 'NEW ORDER']
                bg, fg = '#FFD84D', '#3A2A00'
            else:
                bg, fg = BANNERS[el[2]]
                f = font(17, 'Bold'); lines = wrap(d, el[1], f, w - 28)
            hh = len(lines) * (f.size + 7) + 18
            if draw:
                d.rounded_rectangle([x, y, x + w, y + hh], 12, fill=bg)
                for i, ln in enumerate(lines):
                    lx = x + (w - tw(d, ln, f)) / 2 if kind == 'new' else x + 14
                    d.text((lx, y + 10 + i * (f.size + 7)), ln, font=f, fill=fg)
            if len(el) > 3 and el[3]: self.boxes[el[3]] = (x, y, x + w, y + hh)
            return hh
        if kind == 'btns':
            f = font(15, 'ExtraBold'); cx, cy = x, y; rowh = 46
            for b in el[1]:
                bid, label, style = b[0], b[1], b[2]
                full = len(b) > 3 and b[3] == 'full'
                bw = w if full else tw(d, label, f) + 40
                if style == 'link': bw = tw(d, label, f) + 8
                if cx + bw > x + w and cx > x:
                    cx = x; cy += rowh + 10
                bg, fg, bd = BTN[style]
                if bid in pr and bg: bg = mix(bg, '#000000', .25)
                if draw:
                    if bg or bd:
                        d.rounded_rectangle([cx, cy, cx + bw, cy + rowh], 23, fill=bg, outline=bd, width=2 if bd else 0)
                    if style == 'link':
                        d.text((cx + 4, cy + 13), label, font=font(15, 'SemiBold'), fill=fg)
                        d.line([cx + 4, cy + 33, cx + bw - 4, cy + 33], fill=fg, width=1)
                    else:
                        d.text((cx + (bw - tw(d, label, f)) / 2, cy + 13), label, font=f, fill=fg)
                self.boxes[bid] = (cx, cy, cx + bw, cy + rowh)
                cx += bw + 10
            return cy + rowh - y
        if kind == 'toggle':  # ('toggle', id, title, small, on)
            on = el[4]
            ft = font(18, 'Bold'); fs = font(15, 'Medium')
            lines = wrap(d, el[3], fs, w - 90) if el[3] else []
            hh = max(40, 28 + len(lines) * 21)
            if draw:
                sx, sy = x, y + 4
                d.rounded_rectangle([sx, sy, sx + 52, sy + 30], 15, fill=C['ok'] if on else '#CFC6B4')
                kx = sx + 25 if on else sx + 3
                d.ellipse([kx, sy + 3, kx + 24, sy + 27], fill='#FFFFFF')
                d.text((x + 68, y), el[2], font=ft, fill=C['ink'])
                for i, ln in enumerate(lines): d.text((x + 68, y + 26 + i * 21), ln, font=fs, fill=C['muted'])
            self.boxes[el[1]] = (x - 6, y - 4, x + w, y + hh + 2)
            return hh
        if kind == 'field':  # ('field', id, label, value)
            fl = font(14, 'Bold'); fv = font(18, 'SemiBold')
            if draw:
                d.text((x, y), el[2], font=fl, fill=C['ink'])
                d.rounded_rectangle([x, y + 22, x + w, y + 66], 12, fill='#FFFFFF', outline=C['line'], width=2)
                d.text((x + 14, y + 33), el[3], font=fv, fill=C['ink'] if el[3] else '#A89A80')
            self.boxes[el[1]] = (x, y + 20, x + w, y + 68)
            return 68
        if kind == 'row':  # side by side sub-blocks of equal width: ('row', [els...])
            n = len(el[1]); gw = (w - 12 * (n - 1)) / n; hmax = 0
            for i, sub in enumerate(el[1]):
                hmax = max(hmax, self.block(sub, x + i * (gw + 12), y, gw, draw, pressed))
            return hmax
        if kind in ('card', 'box'):
            opts = el[2] if len(el) > 2 else {}
            pad = opts.get('pad', 20)
            inner = w - 2 * pad
            hh = pad + self.stack(el[1], x + pad, y + pad, inner, False, pressed) + pad
            if draw:
                fill = opts.get('fill', '#FFFFFF' if kind == 'card' else '#FBF8F2')
                d.rounded_rectangle([x, y, x + w, y + hh], 20 if kind == 'card' else 14, fill=fill,
                                    outline=opts.get('ring'), width=3 if opts.get('ring') else 0)
                if kind == 'card' and not opts.get('ring'):
                    d.line([x + 18, y + hh, x + w - 18, y + hh], fill='#E6D7BC', width=2)
                self.stack(el[1], x + pad, y + pad, inner, True, pressed)
            if opts.get('id'): self.boxes[opts['id']] = (x, y, x + w, y + hh)
            return hh
        raise ValueError(kind)

    def stack(self, els, x, y, w, draw, pressed=None, gap=12):
        yy = y
        for el in els:
            yy += self.block(el, x, yy, w, draw, pressed) + gap
        return yy - y - gap


def top_bar(d, title, tabs, cur):
    d.rectangle([0, 0, W, TOP_H], fill=C['ink'])
    d.text((28, 18), title, font=font(24, serif=True), fill=C['cream'])
    x = 28 + tw(d, title, font(24, serif=True)) + 30
    f = font(15, 'Bold')
    for t in tabs:
        tw_ = tw(d, t, f) + 30
        if t == cur:
            d.rounded_rectangle([x, 14, x + tw_, 50], 18, fill=C['cream'])
            d.text((x + 15, 22), t, font=f, fill=C['ink'])
        else:
            d.text((x + 15, 22), t, font=f, fill='#C9C2AE')
        x += tw_ + 4


def caption(d, step_no, total, text):
    d.rectangle([0, CAP_Y, W, H], fill=C['ink'])
    fb = font(16, 'ExtraBold')
    badge = 'STEP %d OF %d' % (step_no, total) if step_no else 'TIP'
    bw = tw(d, badge, fb) + 28
    bx = 20 if PORTRAIT else 28
    d.rounded_rectangle([bx, CAP_Y + 22, bx + bw, CAP_Y + 54], 16, fill=C['amber'])
    d.text((bx + 14, CAP_Y + 29), badge, font=fb, fill=C['ink'])
    if PORTRAIT:
        f = font(21, 'Bold'); lines = wrap(d, text, f, W - 40)
        if len(lines) > 4: f = font(18, 'Bold'); lines = wrap(d, text, f, W - 40)
        for i, ln in enumerate(lines):
            d.text((20, CAP_Y + 66 + i * (f.size + 7)), ln, font=f, fill=C['cream'])
        return
    f = font(25, 'Bold')
    lines = wrap(d, text, f, W - 56 - bw - 30)
    if len(lines) > 3:
        f = font(22, 'Bold'); lines = wrap(d, text, f, W - 56 - bw - 30)
    ty = CAP_Y + (H - CAP_Y - len(lines) * (f.size + 8)) / 2
    for i, ln in enumerate(lines):
        d.text((28 + bw + 24, ty + i * (f.size + 8)), ln, font=f, fill=C['cream'])


def draw_pointer(d, x, y, tap=0.0, glow=None):
    if glow:
        x0, y0, x1, y1 = glow
        for i, a in enumerate((10, 7, 4)):
            d.rounded_rectangle([x0 - a, y0 - a, x1 + a, y1 + a], 26, outline=mix('#FFB703', '#FBF8F2', i * .3), width=3)
    if tap > 0:
        r = 18 + 40 * tap
        d.ellipse([x - r, y - r, x + r, y + r], outline=mix('#FFB703', '#FBF8F2', tap), width=5)
    d.ellipse([x - 16, y - 16, x + 16, y + 16], fill='#FFB703', outline='#182D09', width=3)
    d.ellipse([x - 5, y - 5, x + 5, y + 5], fill='#182D09')


def title_card(d, title, sub, kicker):
    d.rectangle([0, 0, W, H], fill=C['ink'])
    m, ts, ss = (28, 38, 19) if PORTRAIT else (80, 64, 26)
    d.text((m, H * .24), kicker, font=font(16 if PORTRAIT else 20, 'ExtraBold'), fill=C['amber'])
    y = H * .24 + 40
    for ln in wrap(d, title, font(ts, serif=True), W - 2 * m):
        d.text((m, y), ln, font=font(ts, serif=True), fill=C['cream']); y += ts * 1.22
    y += 10
    for ln in wrap(d, sub, font(ss, 'Medium'), W - 2 * m):
        d.text((m, y), ln, font=font(ss, 'Medium'), fill='#D9CFB8'); y += ss * 1.4
    foot = 'THE BREW BOX · TRAINING · demo data, not real orders' if PORTRAIT else 'THE BREW BOX · BACK OFFICE TRAINING · demo data, not real orders'
    d.text((m, H - 60), foot, font=font(12 if PORTRAIT else 16, 'Bold'), fill='#8F9A7E')


def ease(t):
    return t * t * (3 - 2 * t)


def render_scene(step, pressed=None):
    """Returns (image, boxes, scroll) for one step's screen."""
    img = canvas(W, H, C['bg'])
    d = ZDraw(img)
    sc = step['screen']
    width = sc.get('width', 820)
    x = (W - width) / 2
    lay = Layout(d, x, width)
    # measure first, then scroll so the target is on screen
    probe = canvas(W, 2000, '#000000'); pd = ZDraw(probe)
    lay.d = pd
    lay.stack(sc['body'], x, 0, width, False)
    lay.boxes = {}
    full_h = lay.stack(sc['body'], x, 0, width, True)
    top = TOP_H + 24
    shift = 0
    t = step.get('tap') or step.get('look')
    if t and t in lay.boxes:
        bottom = lay.boxes[t][3] + top
        if bottom > CAP_Y - 30: shift = bottom - (CAP_Y - 30)
    if sc.get('scroll') is not None: shift = sc['scroll']
    body = canvas(W, max(2000, full_h + 200), C['bg'])
    bd = ZDraw(body)
    lay.d = bd; lay.boxes = {}
    lay.stack(sc['body'], x, 0, width, True, pressed)
    img.paste(body.crop((0, int(shift * Z), int(W * Z), int((shift + CAP_Y - top) * Z))), (0, int(top * Z)))
    d.rectangle([0, 0, W, top], fill=C['bg'])
    top_bar(d, sc.get('title', 'Back office'), sc.get('tabs', []), sc.get('tab'))
    boxes = {k: (v[0], v[1] + top - shift, v[2], v[3] + top - shift) for k, v in lay.boxes.items()}
    return img, boxes


def make_video(name, video, outdir):
    configure(video.get('portrait', False))
    steps = video['steps']
    tmp = tempfile.mkdtemp(prefix='tbbvid-')
    n = 0
    def save(im):
        nonlocal n
        im.save(os.path.join(tmp, '%05d.png' % n)); n += 1
    # title card
    tc = canvas(W, H, C['ink']); title_card(ZDraw(tc), video['title'], video['sub'], video.get('kicker', 'HOW TO'))
    tc.convert('RGB').save(os.path.join(outdir, name + '.jpg'), quality=82)
    for _ in range(int(FPS * 3)): save(tc)
    px, py = W / 2, CAP_Y - 60
    counted = [s for s in steps if not s.get('tip')]
    k = 0
    for s in steps:
        if not s.get('tip'): k += 1
        img, boxes = render_scene(s)
        cap_no = 0 if s.get('tip') else k
        read = max(3.2, len(s['caption']) / 15.0)
        target = s.get('tap') or s.get('look')
        if target and target not in boxes:
            raise SystemExit('%s: no element %r on step %r' % (name, target, s['caption'][:40]))
        def frame(base, ptr=None, tap=0.0, glow=None):
            im = base.copy(); dd = ZDraw(im)
            caption(dd, cap_no, len(counted), s['caption'])
            if ptr: draw_pointer(dd, ptr[0], ptr[1], tap, glow)
            return im
        if not target:
            for _ in range(int(FPS * read)): save(frame(img))
            continue
        b = boxes[target]
        # the pointer rests on the lower right of the button so its words stay readable
        tx, ty = b[2] - 2, b[3] + 4
        if s.get('look'):  # point at something without tapping it
            tx, ty = min(b[2] + 8, W - 24), b[1] + min(24, (b[3] - b[1]) / 2)
        for i in range(int(FPS * .8)):
            e = ease(i / (FPS * .8 - 1))
            save(frame(img, (px + (tx - px) * e, py + (ty - py) * e)))
        for _ in range(int(FPS * read)): save(frame(img, (tx, ty), 0, b))
        if s.get('tap'):
            pimg, _ = render_scene(s, {s['tap']})
            for i in range(int(FPS * .6)): save(frame(pimg, (tx, ty), (i + 1) / (FPS * .6)))
        px, py = tx, ty
    # end card
    ec = canvas(W, H, C['ink']); title_card(ZDraw(ec), video.get('end', 'That’s it.'), video.get('endsub', 'Watch again anytime from How to handle orders in the back office.'), 'DONE')
    for _ in range(int(FPS * 3)): save(ec)
    out = os.path.join(outdir, name + '.mp4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-framerate', str(FPS), '-i', os.path.join(tmp, '%05d.png'),
                    '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-tune', 'stillimage',
                    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], check=True)
    shutil.rmtree(tmp)
    return out, n / FPS
