# The Brew Box app on Google Play

The app is the website (thebrewbox.onrender.com) in an Android shell (Trusted Web Activity).
Menu, prices, orders, TBB card and fingerprint sign-in all come from the live site, so most updates need no new Play release.

## Already done in this repo
- `website/manifest.webmanifest`, `website/sw.js`, `website/offline.html`: the site installs as an app (Chrome: ⋮ › Install app).
- Icons in `website/assets/img/icon-*.png` — **placeholder made from the current box icon. Replace with The Brew Box logo** (512×512 PNG, plus a "maskable" version with the logo inside the middle 80%).
- `website/.well-known/assetlinks.json` — needs the Play signing fingerprint (step 4). It also lets fingerprint sign-in (passkeys) work inside the app.

## Steps (owner)
1. **Play developer account** in The Brew Box's name: https://play.google.com/console/signup — one-time US$25.
   - *Personal* account: before publishing, a closed test with **at least 12 testers for 14 days** is required.
   - *Organization* account: no 12-tester rule, needs a free D-U-N-S number for the business.
2. **Make the Android package**: open https://www.pwabuilder.com, enter `https://thebrewbox.onrender.com`, choose *Android › Google Play*, package id `com.thebrewbox.app`, app name "The Brew Box". Download the zip (it has the `.aab` file and a signing key — **keep the key and its password safe; never put them in GitHub**).
3. **Play Console › Create app** › upload the `.aab` to *Internal testing* first. Fill in: store listing (logo, feature banner 1024×500, at least 2 phone screenshots), privacy policy URL (`https://thebrewbox.onrender.com/account.html` privacy notice, or a dedicated page), Data safety form (we collect name, mobile, optional email/birthday, order history; no card numbers; passkeys stay on the phone), content rating, target audience.
4. **Link the app to the site**: Play Console › Setup › App signing › copy the SHA-256 fingerprint into `website/.well-known/assetlinks.json` (replace the placeholder) and deploy the site. Without this the app shows a browser bar at the top.
5. Closed test (personal account: 12 testers, 14 days) › apply for production › publish.

## Costs
- Google Play: US$25 once. Nothing monthly.
- Hosting stays as now (Render static site + Supabase).
