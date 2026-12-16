<script lang="ts" setup>
// The dropdown shown under an OTP field. Runs as an extension page inside an
// iframe, so the website cannot read anything shown here.
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import type { CodesResult, FoundCode } from '@/utils/codes';
import { senderMatchesSite } from '@/utils/extract';
import { CONFIRM_MS, STEADY_MS } from '@/utils/guard';
import { getRemoteConfig, numbers } from '@/utils/remoteConfig';
import type { DomainRules } from '@/utils/extract';
import MailIcon from '../popup/MailIcon.vue';

const host = ref<string>();
const state = ref<CodesResult | null>(null);
const aliases = ref<Record<string, string[]>>({});
const domains = ref<DomainRules>({});
// Config numbers (how many codes, how often to check, when to give up); built-ins until the config loads.
const n = ref(numbers());
const root = ref<HTMLElement>();
// False until the background confirms our content script opened this page. A website that
// frames this page itself never gets that far, so it is shown nothing at all.
const trusted = ref(false);
let timer: number | undefined;
let giveUp: number | undefined;

// Secret from our content script (see messages.ts); without it the background ignores us.
// It arrives by postMessage from the page that embeds us, never in the URL. The website is that
// same parent window and can post fake ones (before or after the real one), so a nonce only
// counts once the background has confirmed it; fakes are simply tried and dropped.
let nonce: string | undefined;
const tried = new Set<string>();
let checking: Promise<void> = Promise.resolve();
function offer(candidate: string) {
  if (nonce || tried.has(candidate) || tried.size >= 200) return;
  tried.add(candidate);
  checking = checking.then(async () => {
    if (nonce) return;
    const ctx = await browser.runtime
      .sendMessage({ type: 'otpg:inlineContext', nonce: candidate } as never)
      .catch(() => undefined) as { host?: string } | undefined;
    if (!ctx || nonce) return;
    nonce = candidate;
    await start(ctx);
  });
}
function onMessage(e: MessageEvent) {
  if (e.source !== window.parent || !e.data || typeof e.data !== 'object') return;
  if (typeof e.data.otpgNonce === 'string' && e.data.otpgNonce.length <= 100) offer(e.data.otpgNonce);
  if (e.data.otpgFocus) focusItem(0);
}
window.addEventListener('message', onMessage);

const send = async (msg: Record<string, unknown>) =>
  nonce ? browser.runtime.sendMessage({ ...msg, nonce } as never) : undefined;

const items = computed(() =>
  (state.value?.codes ?? [])
    .filter((c) => !c.used)
    .map((c) => ({ ...c, matched: senderMatchesSite(c.sender, host.value, aliases.value, domains.value) }))
    .sort((a, b) => Number(b.matched) - Number(a.matched) || b.receivedAt - a.receivedAt)
    .slice(0, n.value.ui.dropdownCodes),
);

// Nothing to offer yet: shrink to a small "waiting" pill so the page under the field stays usable.
const waiting = computed(() => !!state.value && !state.value.error && !items.value.length);

async function load() {
  try {
    state.value = (await send({ type: 'otpg:inlineCodes' })) ?? state.value;
  } catch {
    /* background restarting: the next tick tries again */
  }
}

// Is the menu really in front of the user? Chrome can tell us (IntersectionObserver v2): it is
// "visible" only when nothing covers it and no opacity, filter or transform is applied to it by
// the page. Firefox has no such signal; there the content script's own checks apply.
const canTrackVisibility = 'isVisible' in IntersectionObserverEntry.prototype;
let inFront = !canTrackVisibility;
let watcher: IntersectionObserver | undefined;

// A code from a different site's sender asks first (it might be a look-alike site).
const confirmFill = ref<(FoundCode & { matched: boolean }) | null>(null);

// A click right after the list or the question changed was probably aimed at what was there
// before. (The content script does the same when the whole dropdown moves on the page.)
let listAt = performance.now();
let askedAt = 0;
watch(() => items.value.map((c) => c.id).join(), () => (listAt = performance.now()));
watch(confirmFill, () => (askedAt = performance.now()));

function fill(c: FoundCode & { matched: boolean }, confirmed = false) {
  // A page could hide or cover this menu and trick a click into it: fill nothing then.
  const now = performance.now();
  if (confirmed ? now - askedAt < CONFIRM_MS : now - listAt < STEADY_MS) return;
  if (!inFront) return send({ type: 'otpg:inlineHidden' });
  if (!c.matched && !confirmed) {
    confirmFill.value = c;
    return;
  }
  send({ type: 'otpg:inlineFill', id: c.id });
}

// Every code column gets the width of the longest code, so sender columns line up (4- vs 8-digit codes).
const codeChars = computed(() => Math.max(4, ...items.value.map((c) => c.code.length)));

// Which inbox a code arrived in: only shown when there's more than one account (same rule as the popup).
const showSource = computed(() => (state.value?.accounts.length ?? 0) > 1);
const providerOf = (c: FoundCode) => (c.accountKey?.startsWith('outlook:') ? 'outlook' : 'gmail');

// "Never on this site" asks first, inside the dropdown.
const confirmNever = ref(false);

function never() {
  send({ type: 'otpg:inlineNever' });
}

function dismiss() {
  send({ type: 'otpg:inlineClose' });
}

function ago(ts: number) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`;
}

// Keyboard: arrow down from the field lands on the first code; arrows move, Enter fills, Esc closes.
function focusItem(i: number) {
  const rows = [...(root.value?.querySelectorAll<HTMLElement>('.item') ?? [])];
  rows[Math.max(0, Math.min(rows.length - 1, i))]?.focus();
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault();
    return dismiss();
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const rows = [...(root.value?.querySelectorAll<HTMLElement>('.item') ?? [])];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  focusItem(at + (e.key === 'ArrowDown' ? 1 : -1));
}

async function reportSize() {
  await nextTick();
  if (!trusted.value) return;
  const h = Math.ceil(root.value?.getBoundingClientRect().height ?? 64);
  send({ type: 'otpg:inlineResize', height: h, compact: waiting.value });
}

watch([state, host, confirmNever, confirmFill, waiting], reportSize);

// Stop waiting (and checking mail) after a minute without a code: most code fields are for
// authenticator apps, where no email ever comes.
watch(waiting, (w) => {
  clearTimeout(giveUp);
  if (w) giveUp = window.setTimeout(dismiss, n.value.timing.dropdownGiveUpSeconds * 1000);
});

/** Runs once the background has confirmed that our content script opened this page. */
async function start(ctx: { host?: string }) {
  trusted.value = true;
  host.value = ctx.host;
  const cfg = await getRemoteConfig();
  aliases.value = cfg.senderAliases;
  domains.value = { sharedHosts: cfg.sharedHosts, countrySuffixes: cfg.countrySuffixes };
  n.value = numbers(cfg);
  await load();
  timer = window.setInterval(load, n.value.timing.dropdownEverySeconds * 1000); // keep watching for the email to arrive
  await reportSize();
  if (canTrackVisibility && root.value) {
    watcher = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1] as (IntersectionObserverEntry & { isVisible?: boolean }) | undefined;
        inFront = !!last?.isIntersecting && !!last.isVisible;
      },
      { threshold: [0.95], trackVisibility: true, delay: 100 } as IntersectionObserverInit,
    );
    watcher.observe(root.value);
  }
}
onUnmounted(() => {
  clearInterval(timer);
  clearTimeout(giveUp);
  watcher?.disconnect();
  window.removeEventListener('message', onMessage);
});
</script>

<template>
  <div v-if="trusted" ref="root" class="menu" :class="{ compact: waiting }" :style="{ '--code-ch': codeChars }" @keydown="onKey">
    <div v-if="waiting" class="row muted wait">
      <span class="spinner" />
      <span class="grow">Waiting for a code…</span>
      <button class="x" title="Hide for this field (Esc)" aria-label="Hide for this field" @click="dismiss">✕</button>
    </div>

    <template v-else>
      <div class="head">
        <span class="brand"><img src="/logo-small.svg" alt="" width="14" height="14" />OTP Grabber</span>
        <button class="x" title="Hide for this field (Esc)" aria-label="Hide for this field" @click="dismiss">✕</button>
      </div>

      <div v-if="!state" class="row muted">Checking your email…</div>
      <div v-else-if="state.error === 'notSignedIn'" class="row muted">Sign in to Gmail in this browser to get codes.</div>
      <div v-else-if="state.error === 'noPermission'" class="row muted">Open the OTP Grabber popup to allow Gmail access.</div>
      <div v-else-if="state.error" class="row muted">Couldn't reach your inbox. Check your connection.</div>

      <button v-for="c in items" :key="c.id" class="row item" @click="fill(c)">
        <span class="code">{{ c.code }}</span>
        <span class="meta">
          <span class="sender">{{ c.senderName || c.sender }}</span>
          <span :class="c.matched ? 'muted' : 'warn'">
            {{ c.matched ? ago(c.receivedAt) : `${ago(c.receivedAt)} · different site` }}
          </span>
          <span
            v-if="showSource && c.account"
            class="source"
            :title="`Received in ${providerOf(c) === 'gmail' ? 'Gmail' : 'Outlook'}: ${c.account}`"
          >
            <MailIcon :provider="providerOf(c)" :size="12" />
            <span>{{ c.account }}</span>
          </span>
        </span>
        <span class="fill">Fill</span>
      </button>

      <div v-if="confirmFill" class="confirm" role="alertdialog" aria-label="Fill a code from a different site?">
        <p>
          Fill <b>{{ confirmFill.code }}</b> from <b>{{ confirmFill.sender }}</b>?
          <span class="muted">It wasn't sent by {{ host || 'this site' }}. Only fill it if you expected it.</span>
        </p>
        <div class="confirm-actions">
          <button class="btn" @click="confirmFill = null">Cancel</button>
          <button class="btn primary" @click="fill(confirmFill, true)">Fill anyway</button>
        </div>
      </div>

      <div v-if="!confirmNever" class="foot">
        <button class="link" title="Don't show this dropdown on this website again" @click="confirmNever = true">
          Never on {{ host || 'this site' }}
        </button>
      </div>
      <div v-else class="confirm" role="alertdialog" aria-label="Turn off suggestions on this site?">
        <p>
          Stop showing codes on <b>{{ host || 'this site' }}</b>?
          <span class="muted">You can turn it back on from the OTP Grabber popup.</span>
        </p>
        <div class="confirm-actions">
          <button class="btn" @click="confirmNever = false">Cancel</button>
          <button class="btn danger" @click="never">Turn off</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style>
html, body { background: transparent; }
body { margin: 0; overflow: hidden; }
.menu { background: var(--bg); color: var(--fg); border: 1px solid var(--btn); border-radius: 12px;
  font: 13px/1.35 system-ui, sans-serif; padding: 6px; box-sizing: border-box; }
.menu.compact { padding: 2px 4px; border-radius: 10px; }
.wait { padding: 4px 6px; gap: 8px; }
.grow { flex: 1; min-width: 0; }
.head { display: flex; justify-content: space-between; align-items: center; padding: 2px 6px 4px; }
.brand img { border-radius: 3px; }
.brand { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; color: var(--muted); letter-spacing: .3px; text-transform: uppercase; }
.x { all: unset; cursor: pointer; color: var(--muted); font-size: 12px; padding: 2px 4px; border-radius: 4px; }
.x:hover { background: var(--card); }
.x:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
.row { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; }
.item { all: unset; display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px;
  cursor: pointer; width: 100%; box-sizing: border-box; }
.item:hover, .item:focus-visible { background: var(--card); }
.item:focus-visible { outline: 2px solid var(--brand); outline-offset: -2px; }
/* fixed column: --code-ch characters of a monospace font (+1px letter-spacing each) */
.code { font: 600 16px/1 ui-monospace, monospace; letter-spacing: 1px; flex: none;
  width: calc(var(--code-ch, 6) * (1ch + 1px)); white-space: nowrap; }
.meta { display: grid; min-width: 0; flex: 1; }
.sender { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
.muted { color: var(--muted); font-size: 12px; }
.warn { color: #d97706; font-size: 12px; }
.source { display: flex; align-items: center; gap: 4px; color: var(--muted); font-size: 11px; min-width: 0; }
.source span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fill { background: var(--brand); color: #fff; font-weight: 600; font-size: 12px; padding: 4px 10px; border-radius: 6px; }
.foot { display: flex; justify-content: flex-end; padding: 2px 4px 0; }
.link { all: unset; cursor: pointer; color: var(--muted); font-size: 11px; padding: 2px 4px; border-radius: 4px;
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.link:hover { background: var(--card); color: var(--fg); }
.confirm { margin: 4px 2px 2px; padding: 8px; border-radius: 8px; background: var(--card); }
.confirm p { margin: 0 0 8px; font-size: 12px; overflow-wrap: anywhere; }
.confirm .muted { display: block; margin-top: 2px; font-size: 11px; }
.confirm-actions { display: flex; justify-content: flex-end; gap: 6px; }
.btn { all: unset; cursor: pointer; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 6px;
  background: var(--btn); color: var(--fg); }
.btn.danger { background: #dc2626; color: #fff; }
.btn.primary { background: var(--brand); color: #fff; }
.btn:focus-visible, .link:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
.spinner { width: 12px; height: 12px; border: 2px solid var(--btn); border-top-color: var(--brand); border-radius: 50%;
  animation: spin 0.8s linear infinite; flex: none; }
@keyframes spin { to { transform: rotate(360deg); } }
</style>
