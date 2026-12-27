# Back office training videos

The step videos on the back office tab **How to handle orders** (`website/assets/vid/training/`).
They are drawn frame by frame from `make.py` (screens, button words, captions) with demo data only,
so they can be remade in a minute when a button changes. No browser or real orders are used.

```
# fonts (once): Manrope and Fraunces from github.com/google/fonts into /tmp/fonts
mkdir -p /tmp/fonts
curl -sfL -o /tmp/fonts/Manrope.ttf  "https://raw.githubusercontent.com/google/fonts/main/ofl/manrope/Manrope%5Bwght%5D.ttf"
curl -sfL -o /tmp/fonts/Fraunces.ttf "https://raw.githubusercontent.com/google/fonts/main/ofl/fraunces/Fraunces%5BSOFT,WONK,opsz,wght%5D.ttf"
pip install pillow   # and ffmpeg with libx264
python3 tools/training-videos/make.py            # all videos + lessons.json
python3 tools/training-videos/make.py dine-in    # one video
```

After remaking, bump `?v=` in `website/assets/training.js` so phones load the new files.
`lessons.json` holds the written steps shown under each video; it comes from the same captions.
