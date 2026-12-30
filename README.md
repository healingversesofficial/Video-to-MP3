# ڤیدیۆ بۆ دەنگ (Video to MP3)

ئەپێک بۆ گۆڕینی ڤیدیۆ بۆ فایلی دەنگی. لەناو وێبگەڕدا کار دەکات، لەسەر مۆبایل و کۆمپیوتەر، و دەتوانرێت وەک ئەپ دابمەزرێنرێت. ڤیدیۆکان بۆ هیچ سێرڤەرێک نانێردرێن.

- **جۆرەکان:** MP3، M4A، WAV، FLAC، OGG، OPUS، AAC، WMA، AIFF، AC3
- چوار ئاستی کوالێتی، و بڕینی بەشێک لە ڤیدیۆکە
- چەند فایلێک پێکەوە، و پاشەکەوتکردنی هەمووی بە ZIP
- دوای یەکەم گۆڕین، بەبێ ئینتەرنێتیش کار دەکات

## کارپێکردن

پێویستت بە Node.js 22 یان نوێترە.

```sh
npm install
npm start        # http://localhost:8080
```

## بڵاوکردنەوە

هەر گۆڕانکارییەک بگاتە برانچی `main`، خۆکارانە لەسەر GitHub Pages بڵاو دەبێتەوە: <https://healingversesofficial.github.io/Video-to-MP3/>. تەنها یەک جار پێویستە لە Settings ← Pages ← Source، «GitHub Actions» هەڵبژێردرێت.

دەتوانیت فۆڵدەری `dist/` (بەرهەمی `npm run build`) لەسەر هەر هۆستێکی ستاتیکی تریش دابنێیت. بۆ دامەزراندن وەک ئەپ و کارکردن بەبێ ئینتەرنێت، دەبێت ناونیشانەکە `https` بێت.

## ئەپی ئەندرۆید (APK)

```sh
npm install && npm run build
cd android && ./gradlew assembleRelease   # app/build/outputs/apk/release/
```

پێویستی بە JDK 17 تا 24 (باشترینیان 21) و Android SDK هەیە. بۆ واژۆکردنی APKەکە، فایلی `android/keystore.properties` دروست بکە (`storeFile`، `storePassword`، `keyAlias`، `keyPassword`). کلیلەکە و ئەم فایلە هەرگیز مەخە ناو ڕیپۆکە، و کۆپییەکیان بپارێزە: بەبێ هەمان کلیل ناتوانرێت ئەپە دامەزراوەکە نوێ بکرێتەوە.

## For developers

A static site with no framework or bundler. Conversion is FFmpeg compiled to WebAssembly (`@ffmpeg/core`), run in a worker.

| Path | What it does |
| --- | --- |
| `app/js/formats.js` | Output formats and their ffmpeg arguments; add a format here |
| `app/js/worker.js`, `file-bridge.js` | Run one conversion, reading the video from disk in windows |
| `app/js/engine.js` | Downloads the engine once and starts a worker per file |
| `app/js/main.js` | The page: file list, queue, saving, all visible text |
| `android/` | The same site packed into an Android app with no internet permission; raise `versionCode` for each release |
| `scripts/build.mjs` | Copies the app, engine and fonts into `dist/` |

`npm test` converts real samples to every format and needs `ffmpeg`, `ffprobe` and `python3`. `npm run test:e2e` drives the built app in Chromium and also needs Playwright. `tests/android/smoke.mjs` uses the APK on an Android emulator; the "Android app" workflow runs it on pull requests.

`@ffmpeg/core` is GPL-2.0-or-later, so distributing the built app carries that licence's terms. The Noto fonts are under the OFL.
