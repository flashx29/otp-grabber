# Outlook setup (Microsoft Graph)

How to get "Connect Outlook" working in your own build. It stays **hidden** until a Microsoft client ID is set in `.env`.
Everything below is free, and nothing has to be reviewed or approved by Microsoft before it works. Gmail needs none of this.

## 1. Load the extension and get its redirect URL

Microsoft only sends sign-ins back to URLs you registered, and the URL depends on your extension's ID.

```bash
pnpm install
pnpm build            # Chrome
pnpm build:firefox    # Firefox
```

- **Chrome:** `chrome://extensions` → Developer mode → **Load unpacked** → `.output/chrome-mv3`. Copy the **ID** shown on
  the extension's card. Your redirect URL is `https://<your-extension-id>.chromiumapp.org/`.
- **Firefox:** `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → `.output/firefox-mv3/manifest.json` →
  **Inspect** → console → run `browser.identity.getRedirectURL()`. It prints your redirect URL.

Keep the trailing `/`: the URL has to match exactly.

**Keep the Chrome ID the same.** Chrome derives an unpacked extension's ID from its folder, so moving the project changes the
ID and the redirect URL. To fix the ID, generate your own key once, then rebuild and load the extension again:

```bash
mkdir -p .keys
openssl genrsa -out .keys/chrome-dev.pem 2048
openssl rsa -in .keys/chrome-dev.pem -pubout -outform DER | openssl base64 -A > .keys/chrome-public-key.txt
```

`.keys/` is gitignored. Never share the `.pem` file.

## 2. Register the app

<https://portal.azure.com> → **App registrations** → **New registration**

| Field | Value |
|---|---|
| Name | Any name; users see it when they sign in |
| Supported account types | **Accounts in any organizational directory and personal Microsoft accounts** (covers outlook.com, hotmail, live, and work/school Microsoft 365) |
| Redirect URI → platform | **Single-page application (SPA)**, not "Web" (SPA = no client secret, PKCE) |
| Redirect URI → value | Your redirect URL from step 1 |

Using both browsers? App → **Authentication** → the same **Single-page application** platform → **Add URI** → the other URL.

## 3. API permissions

App → **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions**:

- `Mail.Read`: read mail (see [Outlook in the README](../README.md#outlook-microsoft-graph) for what is read)
- `User.Read`: get the account's email address to show in the popup
- `offline_access`: refresh tokens, so the user isn't asked to sign in every hour

(`openid` and `profile` are added automatically.) No admin consent is needed for personal accounts.

## 4. Client ID → `.env`

App → **Overview** → copy **Application (client) ID**, then in the project:

```bash
cp .env.example .env    # skip if you already have one
# edit .env:  WXT_MS_CLIENT_ID=<your client ID>
pnpm build && pnpm build:firefox
```

## 5. Test

- Reload the extension, open the popup → **Connect Outlook** → sign in → the account appears in the list.
- Send a code email to that Outlook address → it should show in the popup within a few seconds.

If sign-in fails with a redirect URI error, the URL registered in Azure doesn't exactly match the extension's. Compare it with
what `chrome.identity.getRedirectURL()` (Firefox: `browser.identity.getRedirectURL()`) prints in the extension's background
console, including the trailing `/`.

## Publishing your own version

- The Chrome Web Store assigns a new extension ID on first upload. Add `https://<store-id>.chromiumapp.org/` as another SPA
  redirect URI.
- Optional: App → **Branding & properties** → set **Publisher domain**, then **Publisher verification** (needs a Microsoft
  partner account). It removes the "unverified" label on Microsoft's consent screen.

## Notes

- Microsoft refresh tokens for SPA apps last **24 hours**. After that the extension tries a silent sign-in with the
  browser's Microsoft session; if that also fails, the account shows **Expired** with a **Reconnect** button, which
  goes straight to that account's sign-in. So a user who isn't signed in to Microsoft in the browser reconnects
  about once a day. This can't be avoided in code: the longer-lived tokens of the "Mobile and desktop" platform
  can't be redeemed from a browser extension (Microsoft only allows cross-origin token requests for SPA redirect URIs).
- Disconnecting removes the tokens from the browser. Microsoft has no per-app sign-out for this kind of app; a user who
  wants to withdraw consent does it at <https://account.live.com/consent/Manage> (personal) or My Apps (work/school).
- Drafts and the Sent Items folder are skipped; all other folders (including Junk) are read. A code you email to
  yourself still shows up, from the copy that arrives in the inbox.
- Work/school accounts: some organisations block third-party apps — their IT admin must approve OTP Grabber.
- Code: `utils/outlook.ts` (sign-in + Graph), merged into the code list in `utils/codes.ts`.
