<h1 align="center">
  <img src="docs/logo.svg" width="120" alt=""><br>
  OTP Grabber
</h1>

<p align="center"><strong>Login codes from Gmail and Outlook, filled in one click.</strong></p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/otp-grabber/illbcbkjbmjkjgmnglihfmeihhgnhfkl"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-install-f26522" alt="Install from the Chrome Web Store"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-f26522" alt="License: GPL-3.0"></a>
  <a href="https://itflash.ro/otp-grabber"><img src="https://img.shields.io/badge/website-itflash.ro-f26522" alt="Website: itflash.ro"></a>
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#use">How to use</a> ·
  <a href="#develop">Develop</a> ·
  <a href="https://itflash.ro/otp-grabber/privacy">Privacy</a> ·
  <a href="https://itflash.ro/otp-grabber">itflash.ro</a>
</p>

<p align="center">
  <img src="docs/example-atlassian.png" width="49%" alt="OTP Grabber suggesting an emailed verification code under the code field on Atlassian's sign-in page">
  <img src="docs/example-jetbrains.png" width="49%" alt="OTP Grabber suggesting an emailed code under the six separate code boxes on JetBrains' login page">
</p>
<p align="center"><em>In real use on Atlassian and JetBrains: the code just emailed, offered right under the field, even when it's split into boxes. Click <strong>Fill</strong> and it's in.</em></p>

Autofill OTP, 2FA and verification codes from your Gmail or Outlook inbox, in Chrome and Firefox. One codebase, built with
[WXT](https://wxt.dev) + Vue.

No login and no OAuth for Gmail: it reads Gmail's unread-mail Atom feed
(`https://mail.google.com/mail/u/N/feed/atom`) with the Gmail session already in your browser.
Codes and emails stay private: they are read and used only in your browser.

## Install

**[Get OTP Grabber from the Chrome Web Store](https://chromewebstore.google.com/detail/otp-grabber/illbcbkjbmjkjgmnglihfmeihhgnhfkl)**

See what it does on the [OTP Grabber website](https://itflash.ro/otp-grabber), or read the [privacy policy](https://itflash.ro/otp-grabber/privacy).

For Firefox, or to run it from source, see [Develop](#develop).

## Use

- Right-click a code field → **Fill code with OTP Grabber**, or press **Alt+Shift+O** (**⌥⇧O** on Mac)
- Or open the popup to see recent codes, then **Copy** / **Fill**

- **Suggest codes in fields** (on by default, switch in the popup's Settings): a Bitwarden-style dropdown under detected
  code fields. The dropdown is an extension iframe, so sites can't read the codes in it.

It keeps checking for about 60 seconds, so you can click it right after "Send code".
If the email's sender doesn't match the site you're on, it asks before filling (anti-phishing). That holds for the
shortcut, the right-click menu, the popup's **Fill** and the dropdown. "Matches" means the same registrable domain
(`mail.github.com` ↔ `github.com`); the same name on `.com` and a country domain also counts (`amazon.com` ↔ `amazon.de`), because
many shops mail from one and run on the other. So if someone else owns a brand's country domain, OTP Grabber won't warn
there. Other endings (`github.io`, `github.co`) don't match. Sites that send codes from another domain are listed in the
remote `senderAliases`.

A click on the dropdown or on "Fill it anyway?" counts only if it has been visible, uncovered and in place for a moment
(0.5 to 1 second), so a page can't hide it or slide it under your mouse.

A code is marked used only after it really went into a field. Notices shown on the page never contain the code.

## Develop

```bash
pnpm install
pnpm dev            # Chrome with hot reload
pnpm dev:firefox    # Firefox
pnpm build && pnpm build:firefox
pnpm zip && pnpm zip:firefox   # store packages (+ sources zip for AMO)
```

`pnpm zip` builds the Chrome Web Store package without the manifest `key` (the store assigns the ID),
in `.output/chrome-mv3-store`, so it never replaces your unpacked dev build.
`pnpm build` uses the key in `.keys/` if you have one, so the unpacked extension keeps a fixed ID for the Outlook
redirect URI. Without it, Chrome derives the ID from the folder.

`make prod` builds `.output/chrome-mv3-prod` with the store's public key (`.keys/chrome-store-public-key.txt`,
from the dashboard → Package → View public key), so it has the published ID `illbcbkjbmjkjgmnglihfmeihhgnhfkl`
and the same Outlook redirect URI: load it unpacked to test exactly like the store version (remove the store
version first; the two share an ID). `make` lists the other targets.
The sources zip has no `.env`: to rebuild the same extension, first create `.env` with `WXT_MS_CLIENT_ID=<client id>` (Outlook)
and `WXT_CONFIG_URL=<rules file address>` (rules updates). Both are optional.

Load manually: Chrome → `chrome://extensions` → Developer mode → Load unpacked → `.output/chrome-mv3`.
Firefox → `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → `.output/firefox-mv3/manifest.json`.
All-sites access is accepted once in the install prompt (Firefox 128+ grants it at install too). If a user later revokes it, the popup shows **Allow Gmail access**.

## Layout

| File | What |
|---|---|
| `utils/feed.ts` | Fetches + parses the Gmail Atom feed for every signed-in account |
| `utils/extract.ts` | Finds the code in subject/preview, sender ↔ site matching |
| `utils/codes.ts` | Caches fresh codes (10 min) in `storage.session`, picks the best one |
| `entrypoints/background.ts` | Context menu, shortcut, polling, injects the fill script, answers messages (popup-only ones are checked by sender) |
| `utils/pageInfo.ts` | How content scripts get the rules and blocked sites (in Chrome they can't read the extension's storage, which holds Outlook tokens) |
| `utils/otpField.ts` | OTP field detection (0–100 score), split-box groups, React-safe filling |
| `entrypoints/fill.content.ts` | Injected on demand (menu/shortcut/popup): fills the focused or best field |
| `entrypoints/inline.content.ts` | Registered on all sites while suggestions are on (default): shows the dropdown on OTP fields |
| `entrypoints/suggest/` | The dropdown UI (Vue, runs inside an extension iframe) |
| `branding/logo.svg` | Logo; `pnpm icons` regenerates `public/icon/*.png` |
| `entrypoints/popup/` | Vue popup |

## Limits

- Gmail: only **unread** inbox emails, and only the subject + short preview. Codes seen once are cached, so opening the email afterwards is fine.
- Outlook: recent emails in every folder, Junk included, read or unread. Previews stop at 255 characters, so for longer emails the text is read too.
- A page can tell that the dropdown is open and, from its size, that a code arrived. It can't read the code or the sender.
- The Atom feed is unofficial; Google could change it.

## Rules updated without a release

Once an hour (and at browser start) the published extension downloads a small rules file (`utils/remoteConfig.ts`):
sites where the dropdown is off, sender aliases (site → domains its code emails come from),
per-site code-field selectors, on/off switches for the dropdown and Outlook, an optional
"please update" notice with a minimum version, and the detection rules: `email` (keywords,
code patterns, minimum score, score points) and `field` (words that mark an input as a code field, page hints,
threshold). Each detection list replaces the built-in one; an empty list keeps the built-in.

The file's address is set with `WXT_CONFIG_URL` in `.env`. Without it, nothing is downloaded and the built-in rules are used;
the published extension uses the project's own server. Invalid or unsafe regexes in the file are ignored.

- Data only. Nothing downloaded is run as code, and every field is validated (`parseConfig`).
- The request carries only the extension version: no codes, emails, accounts or browsing data, no cookies.
  Like any web request, the server sees the IP address and browser; nothing links it to a user.
- Patterns are limited to a shape that can't freeze a page (no `(a+)+`, one `*`/`+`, or two in separate lookaheads, counts up to 20, a cap on how
  many optional parts `?` / `{n,m}` can combine); others are dropped.
- A site can list at most 10 sender-alias domains.
- Numbers are editable too, each within fixed limits (`NUMBERS` in `utils/remoteConfig.ts`): `timing` (how long codes
  stay listed, how long and how often to look for the email, badge, clipboard delay, how often mail and this file are
  checked), `mail` (Outlook messages and body length read, Gmail accounts checked) and `ui` (codes shown, dropdown widths).
  A value outside its limits is ignored, so a typo can't break filling or flood Gmail / Microsoft with requests.
- `email` also takes the context words (`leadInWords`, `leadInLinks`, `phoneWords`, `orderWords`); `field` takes
  `scores` (points per piece of evidence) and `shape` (split-box count, code-like maxlength range).
- `countrySuffixes` adds labels that work like `co` in `bank.co.uk`. Like `sharedHosts`, it only adds.
- Deliberately not in the config: the Microsoft / Gmail / config URLs, OAuth scopes, the regex and alias caps and
  the dropdown's visibility checks. A config edit must not be able to weaken those.
- `sharedHosts` adds domains where anyone can publish under a subdomain (like `github.io`), so pages there never
  match the owner's emails. It only adds to the built-in list in `utils/extract.ts`; it can't remove an entry.
- The file is not signed: whoever controls the server it comes from can change which senders count as matching a site.
- If it can't be fetched, the last good copy (or built-in defaults) is used, so everything keeps working.

## Outlook (Microsoft Graph)

"Connect Outlook" signs in with Microsoft (OAuth + PKCE, no client secret) and reads
**subject, sender and preview** of messages from the last 10 minutes via Microsoft Graph (`Mail.Read`).
When the 255-character preview is cut off, it reads that message's plain text once, so a code near the cut isn't truncated.
It works for outlook.com / hotmail / live and work or school Microsoft 365 accounts.

### Use Outlook in your own build

"Connect Outlook" stays hidden until you add a Microsoft client ID. It's free and needs no review by Microsoft:

1. Build and load the extension, then get its redirect URL (it's different for every Chrome build).
2. Register an app in the [Azure portal](https://portal.azure.com) with that redirect URL and the `Mail.Read` permission.
3. Put the app's client ID in `.env` as `WXT_MS_CLIENT_ID=...` and rebuild.

Full steps: [docs/OUTLOOK_SETUP.md](docs/OUTLOOK_SETUP.md). Gmail needs none of this.

## License

Licensed under the [GNU General Public License v3.0](LICENSE): you can use, change and share this code, but if you
distribute a modified version, you must share its source under the same license.
