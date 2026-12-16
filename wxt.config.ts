import { readFileSync, existsSync } from 'node:fs';
import { defineConfig } from 'wxt';

// Stable Chrome extension ID for unpacked builds, so the Outlook sign-in redirect URL never
// changes. Keys live in .keys/ (gitignored):
// - chrome-public-key.txt: dev ID njmnpmipcpkpghhghhigfkmpdbmfacpc (`pnpm build`)
// - chrome-store-public-key.txt: the Chrome Web Store's key (dashboard → Package → View public key),
//   store ID illbcbkjbmjkjgmnglihfmeihhgnhfkl. `make prod` (OTPG_PROD=1) builds with it into
//   .output/chrome-mv3-prod, to test exactly as the published extension.
const prod = !!process.env.OTPG_PROD;
const chromeKeyFile = prod ? '.keys/chrome-store-public-key.txt' : '.keys/chrome-public-key.txt';
if (prod && !existsSync(chromeKeyFile)) throw new Error(`OTPG_PROD needs ${chromeKeyFile}`);
const chromeKey = existsSync(chromeKeyFile) ? readFileSync(chromeKeyFile, 'utf8').trim() : undefined;

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-vue'],
  // Firefox defaults to MV2 in WXT; use MV3 everywhere (storage.session, scripting).
  manifestVersion: 3,
  // `make prod` and `pnpm zip` get their own folders, so they never replace the dev build
  // loaded in Chrome (a keyless build there changes its ID and breaks Outlook sign-in).
  ...(prod && { outDirTemplate: '{{browser}}-mv{{manifestVersion}}-prod' }),
  ...(!prod && process.env.OTPG_STORE && { outDirTemplate: '{{browser}}-mv{{manifestVersion}}-store' }),
  // AMO sources zip: store listing images aren't needed to rebuild the extension.
  // Hidden files (.env, .env.example, .keys) are left out; README.md says how to set them up.
  zip: { excludeSources: ['store/**', 'docs/STORE_PERMISSIONS.md'] },
  manifest: ({ browser }) => ({
    name: 'OTP Grabber',
    description:
      'Autofill OTP, 2FA and verification codes from Gmail and Outlook. Codes never leave your browser.',
    // identity: Microsoft sign-in window for "Connect Outlook"
    // alarms: check mail every minute for the badge; clear the clipboard 1 min after Copy
    // clipboardWrite (+ offscreen on Chrome): clearing the clipboard from the background
    permissions: [
      'storage',
      'activeTab',
      'scripting',
      'contextMenus',
      'identity',
      'alarms',
      'clipboardWrite',
      // unlimitedStorage: no 5 MB cap on storage.local (Outlook tokens, settings); shows no install warning
      'unlimitedStorage',
      ...(browser === 'firefox' ? [] : ['offscreen']),
    ],
    // All sites, accepted once at install: the Gmail feed (mail.google.com) and the code dropdown
    // ("Suggest codes in fields", on by default) on any site that asks for a code.
    host_permissions: ['<all_urls>'],
    web_accessible_resources: [
      {
        resources: ['suggest.html'],
        matches: ['<all_urls>'],
      },
    ],
    commands: {
      'fill-code': {
        suggested_key: { default: 'Alt+Shift+O' },
        description: 'Fill the latest code into the focused field',
      },
    },
    // Not in store packages (`pnpm zip` sets OTPG_STORE): the Chrome Web Store assigns the ID itself
    // and refuses a manifest with a key.
    ...(browser !== 'firefox' && chromeKey && !process.env.OTPG_STORE && { key: chromeKey }),
    // storage.session, offscreen documents, runtime.getContexts
    ...(browser !== 'firefox' && { minimum_chrome_version: '116' }),
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          // Changing this changes the Outlook redirect URL registered in Azure.
          id: 'otp-grabber@flashit',
          strict_min_version: '128.0',
          // Required by AMO for new extensions: mail is read in the browser and no
          // user data is collected (the hourly rules check sends only the version).
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
});
