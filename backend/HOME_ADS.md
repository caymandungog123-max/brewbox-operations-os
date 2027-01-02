# Home banner ads

Back office → **🖼 Home banner ads** (Owner only). The big slides at the top of the customer Home page.

- **Designs** (`website/assets/banner.js`, shared by the Home page, the preview and the back office):
  `drink` (like the Sikwate slide: words left, cup right, price badge), `photo` (full picture, words on a dark fade),
  `announce` (words on a brand color), `poster` (a finished picture, nothing drawn over it).
- **Sizes**: phone picture 1200 × 1000 px (safe area 1080 × 880, shown about 305 × 250), PC picture 2200 × 760 px
  (safe area 1800 × 680, shown 1100 × 380 from 760 px wide), drink cup 1000 × 1250 transparent. Guide pictures in
  `website/assets/img/ad-guides/`. The editor previews each ad in frames 390, 1024 and 1440 px wide (`banner-preview.html`).
- **Schedule** (Philippine time): start, optional end, days of the week, optional daily hours (can pass midnight).
  The row policy on `home_ads` only returns ads running now, so the Home page shows and removes them by itself.
- **Results** (`home_ad_results()`, Owner only): views and taps once per visitor per day (`ad_track`), orders placed within
  24 h of a tap by the same visitor, checked with the order's ref + token (`ad_order`), cancelled/voided/test left out;
  all store orders while it ran vs the same span before. Verdict: too early (< 100 views), working (≥ 3% taps and an order),
  weak (< 1% taps), else OK.
- `store_settings.home_menu_slides` keeps the 4 signature drink slides after the ads (on by default).
- Tests: `backend/test/run_home_ads.sh` (SQL), `node backend/test/home_ads_jsdom.js .` (pages).
