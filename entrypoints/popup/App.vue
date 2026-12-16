<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { CodesResult, FoundCode } from '@/utils/codes';
import { setWatching, type MailAccount } from '@/utils/accounts';
import MailIcon from './MailIcon.vue';
import { BLOCKED_KEY, clearBlockedSites, getBlockedSites, unblockSite } from '@/utils/sites';
import { getRemoteConfig, numbers, versionLess } from '@/utils/remoteConfig';
import { CLEAR_CLIPBOARD_KEY } from '@/utils/clipboard';

const state = ref<CodesResult | null>(null);
const loading = ref(true);
const copied = ref<string | null>(null);
let timer: number | undefined;

// The background didn't answer (it may be restarting); the next check usually succeeds.
const loadFailed = ref(false);
async function load() {
  try {
    const res = await browser.runtime.sendMessage({ type: 'otpg:getCodes' });
    if (res) state.value = res;
    loadFailed.value = !res;
  } catch {
    loadFailed.value = true;
  }
  loading.value = false;
}

async function grant() {
  // Must run from a user click. Needed on Firefox, where host access is opt-in.
  const ok = await browser.permissions.request({ origins: ['https://mail.google.com/*'] });
  if (ok) load();
}

const suggest = ref(false);

const connecting = ref(false);
const connectError = ref('');
/** `email`: reconnect that account (goes straight to its sign-in instead of the account picker). */
async function connect(email?: string) {
  if (state.value?.outlook !== 'on') return;
  connecting.value = true;
  connectError.value = '';
  let res: { ok?: boolean; error?: string } | undefined;
  try {
    res = await browser.runtime.sendMessage({ type: 'otpg:connectOutlook', email });
  } catch {
    res = undefined;
  }
  connecting.value = false;
  if (!res?.ok) connectError.value = res?.error ?? 'Could not connect Outlook.';
  load();
}
// Disconnecting Outlook removes its sign-in, so ask first.
const confirmRemove = ref<string | null>(null);
const cancelBtn = ref<HTMLButtonElement>();
watch(confirmRemove, async (v) => {
  if (v) {
    await nextTick();
    cancelBtn.value?.focus(); // safe default, and lets Esc close the dialog
  }
});
async function disconnect() {
  const email = confirmRemove.value;
  confirmRemove.value = null;
  if (!email) return;
  await browser.runtime.sendMessage({ type: 'otpg:removeOutlook', email });
  load();
}

// Pause / resume reading an account
async function toggleWatch(a: MailAccount) {
  a.watching = !a.watching; // instant feedback; load() confirms
  await setWatching(a.provider, a.email, a.watching);
  load();
}
// Which inbox a code arrived in: only worth showing when there's more than one account.
const showSource = computed(() => (state.value?.accounts.length ?? 0) > 1);
const providerOf = (c: FoundCode) => (c.accountKey?.startsWith('outlook:') ? 'outlook' : 'gmail');

const watchingLabel = computed(() => {
  const all = state.value?.accounts ?? [];
  const on = all.filter((a) => a.watching && !a.needsReconnect).length;
  if (!all.length) return 'No accounts yet';
  if (on === all.length) return `Watching ${on === 1 ? '1 account' : `${on} accounts`}`;
  return `Watching ${on} of ${all.length} accounts`;
});

// Alt+Shift+O is Option+Shift+O on macOS
const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
const shortcutKeys = isMac ? ['⌥', '⇧', 'O'] : ['Alt', 'Shift', 'O'];

async function toggleSuggest() {
  if (!suggest.value) {
    // Must be requested from this click. Chrome/Firefox show "read and change data on all websites".
    const ok = await browser.permissions.request({ origins: ['<all_urls>'] });
    if (!ok) return;
  }
  suggest.value = await browser.runtime.sendMessage({ type: 'otpg:setSuggestEnabled', enabled: !suggest.value });
}

async function copy(c: FoundCode) {
  await navigator.clipboard.writeText(c.code);
  // Background clears the clipboard again in a minute.
  browser.runtime.sendMessage({ type: 'otpg:copied' });
  copied.value = c.id;
  setTimeout(() => (copied.value = null), 1500);
}

// Set when the current tab can't be filled (browser pages, the web store, a PDF).
const fillError = ref('');
async function fill(c: FoundCode) {
  fillError.value = '';
  let res: { ok?: boolean } | undefined;
  try {
    res = await browser.runtime.sendMessage({ type: 'otpg:fillActiveTab', id: c.id });
  } catch {
    res = undefined;
  }
  if (res?.ok) return window.close();
  fillError.value = "OTP Grabber can't fill on this page. Use Copy and paste the code instead.";
}

// The list shows the three newest codes; the rest are one click away.
const showAll = ref(false);
// Config numbers (codes shown, how often to check, clipboard delay); built-ins until the config loads.
const n = ref(numbers());
const shownCodes = computed(() =>
  showAll.value ? state.value?.codes ?? [] : (state.value?.codes ?? []).slice(0, n.value.ui.popupCodes),
);
const clearAfter = computed(() => {
  const m = n.value.timing.clipboardClearMinutes;
  return m === 1 ? '1 minute' : `${m} minutes`;
});

// Emptying the clipboard a minute after Copy removes whatever is on it by then, so it can be switched off.
const clearClipboard = ref(true);
async function toggleClearClipboard() {
  clearClipboard.value = !clearClipboard.value;
  await browser.storage.local.set({ [CLEAR_CLIPBOARD_KEY]: clearClipboard.value });
}

// Sites where the dropdown was turned off with "Never on this site"
const blockedSites = ref<string[]>([]);
async function resetBlocked() {
  await clearBlockedSites();
}
async function turnOnFor(host: string) {
  await unblockSite(host);
}

// Settings panel (gear in the header)
const settingsOpen = ref(false);
const onStorage = (changes: Record<string, { newValue?: unknown }>, area: string) => {
  if (area === 'local' && changes[BLOCKED_KEY]) {
    const v = changes[BLOCKED_KEY].newValue;
    blockedSites.value = Array.isArray(v) ? v : [];
  }
};

function ago(ts: number) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`;
}

// Shown when this version is older than the minimum the team set (e.g. after a Gmail change).
const updateNotice = ref<string | null>(null);
// The dropdown can be switched off for everyone (e.g. while a problem is fixed); say so instead of a dead switch.
const suggestPaused = ref(false);
async function checkVersion() {
  const cfg = await getRemoteConfig();
  n.value = numbers(cfg);
  suggestPaused.value = !cfg.features.suggest;
  const mine = browser.runtime.getManifest().version;
  updateNotice.value =
    cfg.minVersion && versionLess(mine, cfg.minVersion)
      ? cfg.updateMessage || 'A newer version of OTP Grabber is available. Update it to keep codes working.'
      : null;
}

onMounted(async () => {
  await checkVersion();
  suggest.value = await browser.runtime.sendMessage({ type: 'otpg:getSuggestEnabled' });
  blockedSites.value = await getBlockedSites();
  clearClipboard.value = (await browser.storage.local.get(CLEAR_CLIPBOARD_KEY))[CLEAR_CLIPBOARD_KEY] !== false;
  browser.storage.onChanged.addListener(onStorage);
  load();
  timer = window.setInterval(load, n.value.timing.popupEverySeconds * 1000);
});
onUnmounted(() => {
  clearInterval(timer);
  browser.storage.onChanged.removeListener(onStorage);
});
</script>

<template>
  <main>
    <header>
      <img src="/logo-small.svg" alt="" width="28" height="28" />
      <h1>OTP Grabber</h1>
      <button
        class="gear"
        :class="{ on: settingsOpen }"
        :title="settingsOpen ? 'Close settings' : 'Settings'"
        aria-label="Settings"
        :aria-expanded="settingsOpen"
        @click="settingsOpen = !settingsOpen"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            fill="currentColor"
            d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6a.5.5 0 0 0 .1-.6l-2-3.5a.5.5 0 0 0-.6-.2l-2.5 1a7.6 7.6 0 0 0-1.7-1L14.4 2.4A.5.5 0 0 0 14 2h-4a.5.5 0 0 0-.5.4l-.4 2.7a7.6 7.6 0 0 0-1.7 1l-2.5-1a.5.5 0 0 0-.6.2l-2 3.5a.5.5 0 0 0 .1.6L4.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6a.5.5 0 0 0-.1.6l2 3.5c.1.2.4.3.6.2l2.5-1c.5.4 1.1.7 1.7 1l.4 2.7c0 .2.2.4.5.4h4c.2 0 .4-.2.5-.4l.4-2.7c.6-.3 1.2-.6 1.7-1l2.5 1c.2.1.5 0 .6-.2l2-3.5a.5.5 0 0 0-.1-.6L19.4 13ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z"
          />
        </svg>
        <span v-if="blockedSites.length" class="gear-badge">{{ blockedSites.length }}</span>
      </button>
    </header>

    <p v-if="updateNotice" class="update-banner" role="status">{{ updateNotice }}</p>

    <template v-if="settingsOpen">
      <div class="view-title">
        <button class="back" aria-label="Back" @click="settingsOpen = false">←</button>
        <h2>Settings</h2>
      </div>

      <h3 class="group">Code dropdown</h3>
      <section class="group-card">
        <label class="row-setting">
          <span class="text">
            <b>Suggest codes in fields</b>
            <span v-if="suggestPaused" class="sub">Paused for now by OTP Grabber. It will come back on by itself.</span>
            <span v-else class="sub">Shows your latest codes under code fields</span>
          </span>
          <input type="checkbox" role="switch" :checked="suggest" :disabled="suggestPaused" @click.prevent="toggleSuggest" />
        </label>
        <!-- Mini mock-up of the in-page dropdown (decorative) -->
        <div class="pv-box" :class="{ off: !suggest }" aria-hidden="true">
          <span class="pv-label">Preview</span>
          <div class="pv-input"><span class="pv-caret" /></div>
          <div class="pv-menu">
            <div class="pv-brand"><img src="/logo-small.svg" alt="" width="10" height="10" />OTP Grabber</div>
            <div class="pv-item">
              <span class="pv-code">482913</span>
              <span class="pv-from">GitHub · 12s ago</span>
              <span class="pv-fill">Fill</span>
            </div>
          </div>
        </div>

        <div class="divider" />
        <div class="sub-head">
          <b>Turned off on</b>
          <span v-if="blockedSites.length" class="count">{{ blockedSites.length }}</span>
        </div>
        <p v-if="!blockedSites.length" class="sub">None. Pick “Never on …” in the dropdown to hide it on a site.</p>
        <ul v-else class="site-list">
          <li v-for="h in blockedSites" :key="h">
            <span class="site" :title="h">{{ h }}</span>
            <button class="text-btn" @click="turnOnFor(h)">Turn on</button>
          </li>
        </ul>
        <button v-if="blockedSites.length > 1" class="text-btn all" @click="resetBlocked">Turn on for all sites</button>
      </section>

      <h3 class="group">Copy</h3>
      <section class="group-card">
        <label class="row-setting">
          <span class="text">
            <b>Clear the clipboard after {{ clearAfter }}</b>
            <span class="sub">So a copied code doesn't stay there. Anything you copy in that time is cleared too.</span>
          </span>
          <input type="checkbox" role="switch" :checked="clearClipboard" @click.prevent="toggleClearClipboard" />
        </label>
      </section>

      <h3 class="group">Right-click &amp; shortcut</h3>
      <section class="group-card">
        <div class="text">
          <b>Fill any code field</b>
          <span class="sub">
            Right-click the field, or press
            <span class="keys"><kbd v-for="k in shortcutKeys" :key="k">{{ k }}</kbd></span>
          </span>
        </div>
        <!-- Mini mock-up of the right-click menu (decorative) -->
        <div class="pv-box ctx" aria-hidden="true">
          <span class="pv-label">Preview</span>
          <div class="pv-input"><span class="pv-caret" /></div>
          <div class="pv-ctx">
            <div class="pv-ctx-item muted">Paste</div>
            <div class="pv-ctx-sep" />
            <div class="pv-ctx-item active">
              <img src="/logo-small.svg" alt="" width="11" height="11" />Fill code with OTP Grabber
            </div>
            <svg class="pv-cursor" viewBox="0 0 12 16" width="11" height="15">
              <path d="M1 1 L1 13 L4 10 L6.5 15 L8.5 14 L6 9 L10 9 Z" fill="#111" stroke="#fff" stroke-width="1" />
            </svg>
          </div>
        </div>
      </section>
    </template>

    <template v-else>
      <section v-if="state" class="accounts">
        <div class="acc-head">
          <span class="acc-title"><span class="dot" :class="{ off: !state.accounts.some((a) => a.watching) }" />{{ watchingLabel }}</span>
          <button v-if="state.outlook === 'on'" class="small" :disabled="connecting" @click="connect()">
            {{ connecting ? 'Connecting…' : state.accounts.some((a) => a.provider === 'outlook') ? '+ Outlook' : 'Connect Outlook' }}
          </button>
        </div>
        <ul v-if="state.accounts.length" class="acc-list">
          <li
            v-for="a in state.accounts"
            :key="`${a.provider}:${a.email}`"
            :class="{ paused: !a.watching && !a.needsReconnect, expired: a.needsReconnect }"
          >
            <MailIcon :provider="a.provider" />
            <span class="acc-email" :title="`${a.provider === 'gmail' ? 'Gmail' : 'Outlook'} · ${a.email}`">{{ a.email }}</span>
            <span v-if="a.needsReconnect" class="acc-tag warn" title="Outlook sign-in expired">Expired</span>
            <span v-else-if="!a.watching" class="acc-tag">Paused</span>
            <button v-if="a.needsReconnect" class="small" :disabled="connecting" @click="connect(a.email)">Reconnect</button>
            <input
              v-else
              type="checkbox"
              role="switch"
              class="mini"
              :checked="a.watching"
              :aria-label="`Watch ${a.email} for codes`"
              :title="a.watching ? 'Watching for codes · click to pause' : 'Paused · click to watch again'"
              @click.prevent="toggleWatch(a)"
            />
            <button
              v-if="a.provider === 'outlook'"
              class="acc-x"
              title="Disconnect this Outlook account"
              :aria-label="`Disconnect ${a.email}`"
              @click="confirmRemove = a.email"
            >✕</button>
            <span v-else class="acc-x" aria-hidden="true" />
          </li>
        </ul>
        <p v-if="state.outlook === 'paused' && state.accounts.some((a) => a.provider === 'outlook')" class="sub">
          Outlook is paused for now by OTP Grabber. It will come back on by itself.
        </p>
        <p v-if="connectError" class="err">{{ connectError }}</p>
      </section>

      <div v-if="confirmRemove" class="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-title" @click.self="confirmRemove = null" @keydown.esc="confirmRemove = null">
        <div class="dialog">
          <h2 id="dlg-title">Disconnect Outlook?</h2>
          <p>
            OTP Grabber will stop reading codes from <b>{{ confirmRemove }}</b> and forget its sign-in.
            You can connect it again any time.
          </p>
          <p class="sub">To stop for a while instead, use the switch to pause it.</p>
          <div class="dialog-actions">
            <button ref="cancelBtn" @click="confirmRemove = null">Cancel</button>
            <button class="danger" @click="disconnect">Disconnect</button>
          </div>
        </div>
      </div>

      <section class="codes">
        <p v-if="loading" class="empty"><span class="spinner" /> Checking your email…</p>

        <div v-else-if="state?.error === 'noPermission'" class="notice">
          <p>OTP Grabber needs access to Gmail to read your unread verification emails.</p>
          <button class="primary" @click="grant">Allow Gmail access</button>
        </div>

        <div v-else-if="state?.error === 'notSignedIn'" class="notice">
          <p>You're not signed into Gmail in this browser.</p>
          <a href="https://mail.google.com" target="_blank">Open Gmail and sign in →</a>
        </div>

        <p v-else-if="state?.error" class="notice">Couldn't reach Gmail. Check your internet connection; OTP Grabber keeps trying.</p>

        <p v-else-if="!state && loadFailed" class="notice">OTP Grabber is starting up. One moment…</p>

        <p v-if="fillError" class="notice" role="alert">{{ fillError }}</p>

        <template v-if="!loading && state">
          <div v-if="!state.codes.length && !state.error" class="empty">
            <span class="spinner" />
            <span>
              <b>Waiting for a code…</b>
              <span class="sub">Codes from the last {{ n.timing.codeMaxAgeMinutes }} minutes show up here.</span>
            </span>
          </div>
          <ul>
            <li v-for="c in shownCodes" :key="c.id" :class="{ used: c.used }">
              <div class="meta">
                <span class="code">{{ c.code }}</span>
                <span class="sender" :title="c.subject">
                  {{ c.senderName || c.sender }} · {{ c.used ? 'used · ' : '' }}{{ ago(c.receivedAt) }}
                </span>
                <span
                  v-if="showSource && c.account"
                  class="source"
                  :title="`Received in ${providerOf(c) === 'gmail' ? 'Gmail' : 'Outlook'}: ${c.account}`"
                >
                  <MailIcon :provider="providerOf(c)" :size="13" />
                  <span>{{ c.account }}</span>
                </span>
              </div>
              <div class="actions">
                <button @click="copy(c)">{{ copied === c.id ? 'Copied ✓' : 'Copy' }}</button>
                <button class="primary" @click="fill(c)">Fill</button>
              </div>
            </li>
          </ul>
          <button v-if="state.codes.length > n.ui.popupCodes" class="text-btn more" @click="showAll = !showAll">
            {{ showAll ? 'Show fewer' : `Show all ${state.codes.length} codes` }}
          </button>
        </template>
      </section>
    </template>
  </main>
</template>

<style scoped>
main { padding: 12px 16px; display: grid; gap: 8px; }

header { display: flex; align-items: center; gap: 10px; }
main { position: relative; }
.gear { all: unset; margin-left: auto; position: relative; width: 30px; height: 30px; display: grid; place-items: center;
  border-radius: 8px; color: var(--muted); cursor: pointer; }
.gear:hover, .gear.on { background: var(--card); color: var(--fg); }
.gear:focus-visible { outline: 2px solid var(--brand); }
.gear-badge { position: absolute; top: 1px; right: 0; min-width: 14px; height: 14px; padding: 0 3px; box-sizing: border-box;
  border-radius: 7px; background: var(--brand); color: #fff; font: 700 9px/14px system-ui; text-align: center; }
.view-title { display: flex; align-items: center; gap: 8px; }
.view-title h2 { margin: 0; font-size: 15px; }
.back { all: unset; cursor: pointer; width: 26px; height: 26px; display: grid; place-items: center; border-radius: 8px;
  font-size: 16px; color: var(--muted); }
.back:hover { background: var(--card); color: var(--fg); }
/* Settings: labelled groups, one card each */
.group { margin: 6px 2px -2px; font-size: 11px; font-weight: 700; letter-spacing: 0.4px; text-transform: uppercase;
  color: var(--muted); }
.group-card { background: var(--card); border-radius: 12px; padding: 12px 14px; font-size: 14px; display: grid; gap: 10px; }
.group-card .text { display: grid; gap: 2px; }
.group-card p.sub { margin: 0; }
.row-setting { display: flex; align-items: center; justify-content: space-between; gap: 12px; cursor: pointer; }
.row-setting .text { display: grid; gap: 2px; }
.divider { height: 1px; background: var(--btn); margin: 0 -14px; }
.sub-head { display: flex; align-items: center; gap: 6px; font-size: 13px; margin-bottom: -4px; }
.count { min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; border-radius: 9px; background: var(--brand);
  color: #fff; font: 700 10.5px/18px system-ui; text-align: center; }
.site-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0; max-height: 160px; overflow-y: auto; }
.site-list li { display: flex; align-items: center; gap: 8px; padding: 4px 0; background: none; border-radius: 0; }
.site-list li + li { border-top: 1px solid var(--btn); }
.site { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.text-btn { all: unset; cursor: pointer; flex: none; color: var(--brand); font-size: 12.5px; font-weight: 600;
  padding: 3px 6px; border-radius: 6px; }
.text-btn:hover { background: var(--btn); }
.text-btn.all { justify-self: start; margin: -4px 0 0 -6px; }
.text-btn.more { justify-self: center; margin-top: 6px; }
.codes { display: grid; gap: 8px; }
.accounts p.sub { margin: 0; }

/* Framed, labelled previews so the examples don't read as real controls */
.pv-box { position: relative; border: 1px dashed var(--btn); border-radius: 10px; padding: 20px 12px 12px;
  transition: opacity 0.15s, filter 0.15s; }
.pv-box.off { opacity: 0.45; filter: grayscale(1); }
.pv-box .pv-label { position: absolute; top: 5px; left: 10px; margin: 0; font-size: 9.5px; letter-spacing: 0.4px;
  text-transform: uppercase; }
.pv-box.ctx { padding-bottom: 14px; }
h1 { font-size: 17px; font-weight: 700; margin: 0; white-space: nowrap; }

.accounts { display: grid; gap: 6px; font-size: 13px; }
.acc-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.acc-title { display: flex; align-items: center; gap: 8px; font-weight: 600; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #16a34a; flex: none; }
.dot.off { background: var(--muted); }
.acc-list { list-style: none; margin: 0; padding: 4px; display: grid; gap: 0; background: var(--card); border-radius: 12px; }
.acc-list li { display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 8px; min-height: 24px;
  background: none; justify-content: flex-start; }
.acc-email { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acc-list li.paused .acc-email, .acc-list li.paused .mail-icon { opacity: 0.5; }
.acc-tag { flex: none; font-size: 11px; color: var(--muted); }
.acc-tag.warn { color: #b45309; font-weight: 600; }
.acc-x { all: unset; flex: none; width: 20px; height: 20px; display: grid; place-items: center; font-size: 11px;
  color: var(--muted); border-radius: 50%; cursor: pointer; }
span.acc-x { cursor: default; }
button.acc-x:hover { background: var(--btn); color: var(--fg); }
input[role='switch'].mini { width: 30px; height: 18px; border-radius: 9px; }
input[role='switch'].mini::after { top: 3px; left: 3px; width: 12px; height: 12px; }
input[role='switch'].mini:checked::after { transform: translateX(12px); }

.modal { position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; padding: 16px;
  background: rgba(17, 24, 39, 0.45); }
.dialog { background: var(--bg); color: var(--fg); border-radius: 14px; padding: 16px; width: 100%; box-sizing: border-box;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.3); }
.dialog h2 { margin: 0 0 8px; font-size: 16px; }
.dialog p { margin: 0 0 8px; font-size: 13px; overflow-wrap: anywhere; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
button.danger { background: #dc2626; color: #fff; }
button.danger:hover { background: #b91c1c; }
button.small { padding: 5px 10px; font-size: 12px; flex: none; }
button:disabled { opacity: 0.6; cursor: default; }
.err { margin: 0; color: #dc2626; font-size: 12px; }

.empty { display: flex; gap: 12px; align-items: center; margin: 0; padding: 12px 14px; border: 1px dashed var(--btn);
  border-radius: 12px; font-size: 14px; }
.empty > span:last-child { display: grid; gap: 2px; }
.sub { color: var(--muted); font-size: 12.5px; font-weight: 400; }

.update-banner { margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; font-size: 13px;
  background: color-mix(in srgb, var(--brand) 14%, var(--card)); border: 1px solid color-mix(in srgb, var(--brand) 45%, transparent); }
.notice { background: var(--card); border-radius: 12px; padding: 12px 14px; font-size: 14px; margin: 0; }
.notice p { margin: 0 0 10px; }

ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
li { display: flex; align-items: center; justify-content: space-between; gap: 10px;
  background: var(--card); border-radius: 12px; padding: 8px 14px; }
.meta { display: grid; gap: 2px; min-width: 0; }
li.used { opacity: 0.6; }
.code { font: 700 20px/1.1 ui-monospace, 'SF Mono', Menlo, monospace; letter-spacing: 2px; }
.sender { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.source { display: flex; align-items: center; gap: 5px; color: var(--muted); font-size: 11.5px; min-width: 0; }
.source span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.actions { display: flex; gap: 6px; flex: none; }

button { border: 0; border-radius: 8px; padding: 8px 12px; font: 600 13px system-ui; cursor: pointer;
  background: var(--btn); color: inherit; }
button.primary { background: var(--brand); color: #fff; }
button.primary:hover { background: var(--brand-dark); }

input[role='switch'] { appearance: none; flex: none; width: 38px; height: 22px; border-radius: 11px; margin: 0;
  background: var(--btn); position: relative; cursor: pointer; transition: background 0.15s; }
input[role='switch']::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px;
  border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.25); transition: transform 0.15s; }
input[role='switch']:checked { background: var(--brand); }
input[role='switch']:checked::after { transform: translateX(16px); }

.pv-label { font-size: 10px; font-weight: 600; color: var(--muted); margin-bottom: 3px; }
.pv-input { height: 24px; border-radius: 6px; background: var(--bg); border: 1.5px solid var(--brand);
  display: flex; align-items: center; padding: 0 8px; }
.pv-caret { width: 1.5px; height: 12px; background: var(--fg); }
.pv-menu { margin-top: 4px; background: var(--bg); border: 1px solid var(--btn); border-radius: 8px; padding: 5px 6px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12); }
.pv-brand { display: flex; align-items: center; gap: 4px; font-size: 8.5px; font-weight: 700; color: var(--muted);
  text-transform: uppercase; letter-spacing: 0.3px; padding: 0 2px 3px; }
.pv-item { display: flex; align-items: center; gap: 8px; padding: 4px; border-radius: 6px; background: var(--card); }
.pv-code { font: 700 12px/1 ui-monospace, 'SF Mono', Menlo, monospace; letter-spacing: 1px; }
.pv-from { flex: 1; font-size: 10px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pv-fill { font-size: 10px; font-weight: 600; color: #fff; background: var(--brand); padding: 2px 7px; border-radius: 4px; }

.keys { display: inline-flex; gap: 3px; vertical-align: 1px; margin-left: 2px; }
.pv-ctx { position: relative; width: 190px; margin: 3px 0 0 40px; background: var(--bg); border: 1px solid var(--btn);
  border-radius: 7px; padding: 4px; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16); font-size: 10.5px; }
.pv-ctx-item { display: flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 4px; }
.pv-ctx-item.muted { color: var(--muted); }
.pv-ctx-item.active { background: var(--brand); color: #fff; font-weight: 600; }
.pv-ctx-item.active img { background: #fff; border-radius: 3px; padding: 1px; }
.pv-ctx-sep { height: 1px; background: var(--btn); margin: 3px 4px; }
.pv-cursor { position: absolute; right: 26px; bottom: -2px; }
kbd { font: 600 11px system-ui; padding: 2px 6px; border-radius: 5px; background: var(--card);
  border: 1px solid var(--btn); color: var(--fg); }

.spinner { width: 16px; height: 16px; border: 2px solid var(--btn); border-top-color: var(--brand);
  border-radius: 50%; animation: spin 0.8s linear infinite; flex: none; }
@keyframes spin { to { transform: rotate(360deg); } }
</style>
