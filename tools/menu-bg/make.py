"""Swap the flat green (#0E3F29) behind each menu poster and pour video for the
textured "Our Signatures" banner background. Only the background changes: product,
text and motion stay as they are.

  python3 tools/menu-bg/make.py            # all items
  python3 tools/menu-bg/make.py asin-tibook  # one item

Reads  website/assets/img/poster/*.jpg and website/assets/vid/*.mp4
Writes website/assets/img/poster-tx/*.jpg and website/assets/vid-tx/*.mp4
Needs numpy, scipy, Pillow and ffmpeg.
"""
import os, sys, subprocess
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'website', 'assets')
FLAT = np.array([14, 63, 41], float)
W, H = 640, 800
T0, T1 = 10.0, 34.0   # full swap below T0, fades out by T1 (keeps edges soft)

def lerp_stops(t, stops):
    t = np.clip(t, 0, 1); out = np.zeros(t.shape + (3,))
    for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
        m = (t >= p0) & (t <= p1); f = ((t - p0) / (p1 - p0))[m][:, None]
        out[m] = np.array(c0) * (1 - f) + np.array(c1) * f
    return out

def hexrgb(h): return [int(h[i:i + 2], 16) for i in (1, 3, 5)]

def background():
    y, x = np.mgrid[0:H, 0:W].astype(float)
    # same colors as .mband: radial glow behind the product, dark at the edges
    r = np.sqrt(((x - W * .5) / (W * .78)) ** 2 + ((y - H * .46) / (H * .70)) ** 2)
    bg = lerp_stops(r, [(0, hexrgb('#4F7A2C')), (.40, hexrgb('#2B4A16')), (.70, hexrgb('#182D09')), (1.0, hexrgb('#10200A'))])
    g = np.clip(1 - np.sqrt(((x - W * .5) / (W * .36)) ** 2 + ((y - H * .46) / (W * .36)) ** 2) / .68, 0, 1)
    bg = bg * (1 - .30 * g[..., None]) + np.array([242, 181, 68]) * .30 * g[..., None]  # soft gold glow
    tile = Image.open(os.path.join(ROOT, 'img', 'weave.jpg')).convert('RGB').resize((180, 180), Image.LANCZOS)
    tw = np.asarray(tile, float); reps = (H // 180 + 2, W // 180 + 2, 1)
    tex = np.tile(tw, reps)[(180 - (H % 180)) // 2:][:H, (180 - (W % 180)) // 2:][:, :W]
    bg = bg * .93 + tex * .07  # weave at 7%, like the banner
    return bg

BG = background()
DELTA = BG - FLAT
WDIR = np.array([255., 255, 255]) - FLAT; WDIR2 = WDIR @ WDIR

def swap(rgb):
    a = rgb.astype(float)
    d = np.sqrt(((a - FLAT) ** 2).sum(-1))
    near = d < T1
    lab, _ = ndimage.label(near)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    region = np.isin(lab, edge[edge > 0])  # only background that touches the frame edge (cup prints stay)
    w = np.clip((T1 - d) / (T1 - T0), 0, 1) * region
    # white titles that fade in sit half-mixed with the green: un-mix them so the new
    # background shows through by the same amount (only next to the background, not on the product)
    v = a - FLAT; t = (v @ WDIR) / WDIR2
    resid = np.sqrt(((v - t[..., None] * WDIR) ** 2).sum(-1))
    cand = (resid < 16) & (t > 0) & (t < 1) & ndimage.binary_dilation(region, iterations=8)
    w = np.maximum(w, np.where(cand, 1 - t, 0))
    w = ndimage.gaussian_filter(w, .6)
    return np.clip(a + DELTA * w[..., None], 0, 255).astype(np.uint8)

def do_poster(slug):
    src = os.path.join(ROOT, 'img', 'poster', slug + '.jpg')
    out = os.path.join(ROOT, 'img', 'poster-tx', slug + '.jpg')
    im = np.asarray(Image.open(src).convert('RGB'))
    Image.fromarray(swap(im)).save(out, quality=86, optimize=True, progressive=True)

def do_video(slug):
    src = os.path.join(ROOT, 'vid', slug + '.mp4')
    out = os.path.join(ROOT, 'vid-tx', slug + '.mp4')
    probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'csv=p=0', src], capture_output=True, text=True).stdout.strip().split(',')
    w, h, fps = int(probe[0]), int(probe[1]), probe[2]
    assert (w, h) == (W, H), (slug, w, h)
    dec = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', fps, '-i', '-',
                            '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], stdin=subprocess.PIPE)
    n = W * H * 3
    while True:
        buf = dec.stdout.read(n)
        if len(buf) < n: break
        enc.stdin.write(swap(np.frombuffer(buf, np.uint8).reshape(H, W, 3)).tobytes())
    enc.stdin.close(); enc.wait(); dec.wait()

if __name__ == '__main__':
    os.makedirs(os.path.join(ROOT, 'img', 'poster-tx'), exist_ok=True)
    os.makedirs(os.path.join(ROOT, 'vid-tx'), exist_ok=True)
    slugs = sys.argv[1:] or sorted(f[:-4] for f in os.listdir(os.path.join(ROOT, 'img', 'poster')) if f.endswith('.jpg'))
    for s in slugs:
        do_poster(s)
        if os.path.exists(os.path.join(ROOT, 'vid', s + '.mp4')): do_video(s)
        print('done', s, flush=True)
