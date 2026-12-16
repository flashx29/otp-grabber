# OTP Grabber — store listing images

| File | Size | Content |
|---|---|---|
| `screenshot-1.png` | 1280×800 | Hero: "Your login codes, filled in one click" + the real popup |
| `screenshot-2.png` | 1280×800 | Inline "Suggest codes in fields" dropdown under a code field (fake "Northwind" login page) |
| `screenshot-3.png` | 1280×800 | Right-click menu "Fill code with OTP Grabber" + Alt+Shift+O / ⌥⇧O |
| `screenshot-4.png` | 1280×800 | Works with Gmail and Outlook (no extra login for Gmail) + popup with an Outlook account |
| `screenshot-5.png` | 1280×800 | Privacy: codes never leave your browser, asks first when the sender doesn't match the site |
| `promo-small-440x280.png` | 440×280 | Small promo tile: logo + name + tagline |

1280×800 works for both the Chrome Web Store and Firefox Add-ons.

The listing text is in `DESCRIPTION.txt`.

## Source

`source/` holds one HTML page per image (`<name>.html` → `<name>.png`) plus:

- `common.css` — shared brand styles (Inter 800/900 from Google Fonts, brand colors, browser-window mock)
- `assets/` — copies of `branding/logo.svg` and `branding/logo-small.svg`
- `mock/mock.js` — fake `chrome.*` API so the real `popup.html` / `suggest.html` render outside the extension (edit the sample codes here)
- `fit.js` — sizes popup iframes to the popup's real height
- `render.mjs` — renders every page to PNG with headless Chromium (Playwright)

The popup and dropdown in the screenshots are the **real built extension UI**, loaded in iframes.

## Re-render

From `store/`, one-time setup (tooling is gitignored):

```sh
mkdir -p .tooling && cd .tooling
echo '{"name":"store-tooling","private":true,"type":"module"}' > package.json
npm i -D playwright && npx playwright install chromium
cd .. && rm -rf .tooling/ext && cp -R ../.output/chrome-mv3 .tooling/ext   # needs a built extension (pnpm build)
```

Then:

```sh
node source/render.mjs                 # all images
node source/render.mjs screenshot-2    # just one
```

`render.mjs` stages `source/` into the extension folder, generates mocked popup/suggest pages, serves it with
`python3 -m http.server` on 127.0.0.1:8765 (override with `PORT=`), screenshots each page at exact size, then
stops the server and cleans up. Use `OTPG_EXT=/path/to/chrome-mv3` to point at a different build.
