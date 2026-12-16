import { findCode, invalidateCodes, markUsed, pickCode, refreshCodes, type FoundCode } from '@/utils/codes';
import { CONFIG_KEY, getRemoteConfig, numbers, refreshRemoteConfig } from '@/utils/remoteConfig';
import { CLEAR_CLIPBOARD_KEY, clearClipboardIn } from '@/utils/clipboard';
import { senderMatchesSite, type DomainRules } from '@/utils/extract';
import { BLOCKED_KEY, blockSite, getBlockedSites } from '@/utils/sites';
import type { BgMessage, FillResult, PageInfo, PageMessage } from '@/utils/messages';
import { connectOutlook, removeOutlookAccount } from '@/utils/outlook';

const MENU_ID = 'otpg-fill';
// How long the shortcut / right-click waits for the email, how often it looks, and how old a code
// may already be (you may have clicked "send" first) come from the config: see NUMBERS.timing.
const POLL_ALARM = 'otpg-poll'; // keeps the toolbar badge current
const CLEAR_CLIPBOARD_ALARM = 'otpg-clear-clipboard';
const CONFIG_ALARM = 'otpg-config'; // remote rules, once an hour

export default defineBackground(() => {
  // storage.local holds the Outlook sign-in tokens: keep it away from content scripts, which run
  // inside web pages. They get what they need (rules, blocked sites) through 'otpg:pageInfo'.
  // (Chrome; storage.session is already closed to them by default.)
  try {
    const local = browser.storage.local as unknown as { setAccessLevel?: (o: { accessLevel: string }) => Promise<void> };
    local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })?.catch(() => {});
  } catch {
    /* not supported in this browser */
  }

  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.create({ id: MENU_ID, title: 'Fill code with OTP Grabber', contexts: ['editable'] }, () => {
      void browser.runtime.lastError; // already there after an update
    });
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === MENU_ID && tab?.id != null) fillTab(tab.id, { frameId: info.frameId ?? 0 });
  });

  browser.commands.onCommand.addListener(async (command) => {
    if (command !== 'fill-code') return;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.id != null) fillTab(tab.id);
  });

  browser.runtime.onStartup.addListener(syncInlineScript);
  browser.runtime.onInstalled.addListener(syncInlineScript);

  // Check mail every minute so the badge shows new codes without opening the popup;
  // remote rules (off-list sites, sender aliases, field selectors, switches) hourly.
  // Checked each time the background starts: browsers can drop alarms.
  // Also after a config change: the periods are config values (timing.mailCheckMinutes / configCheckMinutes).
  const ensureAlarm = async (name: string, periodInMinutes: number) => {
    if ((await browser.alarms.get(name))?.periodInMinutes !== periodInMinutes) browser.alarms.create(name, { periodInMinutes });
  };
  const ensureAlarms = async () => {
    const { timing } = numbers(await getRemoteConfig());
    await ensureAlarm(POLL_ALARM, timing.mailCheckMinutes);
    await ensureAlarm(CONFIG_ALARM, timing.configCheckMinutes);
  };
  ensureAlarms();
  browser.runtime.onStartup.addListener(() => void refreshRemoteConfig());
  browser.runtime.onInstalled.addListener(() => void refreshRemoteConfig());

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    invalidateCodes(); // accounts, pauses or rules changed
    if (changes[CONFIG_KEY]) {
      syncInlineScript();
      ensureAlarms();
    }
    if (changes[CONFIG_KEY] || changes[BLOCKED_KEY]) tellPages();
  });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === CONFIG_ALARM) refreshRemoteConfig();
    if (alarm.name === POLL_ALARM) refreshCodes().catch(() => {});
    if (alarm.name === CLEAR_CLIPBOARD_ALARM) clearClipboard().catch(() => {});
  });
  browser.permissions.onRemoved.addListener(syncInlineScript);
  browser.permissions.onAdded.addListener(syncInlineScript);

  // sendResponse + "return true" rather than returning a promise: works in every Chrome version.
  browser.runtime.onMessage.addListener((msg: BgMessage, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || typeof msg?.type !== 'string') return;
    if (msg.type.startsWith('otpg:offscreen')) return; // for the offscreen document, not us
    handle(msg, sender).then(sendResponse, () => sendResponse(undefined));
    return true;
  });
});

// ---------- messages ----------

const POPUP_PAGE = browser.runtime.getURL('/popup.html');
const INLINE_PAGE = browser.runtime.getURL('/suggest.html');

async function handle(msg: BgMessage, sender: Browser.runtime.MessageSender): Promise<unknown> {
  // Content scripts run inside web pages, so they may only ask for these.
  if (msg.type === 'otpg:pageInfo') {
    const info: PageInfo = { config: await getRemoteConfig(), blocked: await getBlockedSites() };
    return info;
  }
  if (msg.type === 'otpg:cancelFill') {
    if (sender.tab?.id != null) searches.delete(sender.tab.id);
    return;
  }
  if (msg.type === 'otpg:confirmedFill') return confirmedFill(msg.id, sender);
  if (msg.type.startsWith('otpg:inline')) return handleInline(msg, sender);

  // Everything else (codes, accounts, settings) is for the popup only.
  if (!sender.url?.startsWith(POPUP_PAGE)) return;

  if (msg.type === 'otpg:getCodes') return refreshCodes();
  // Runs here, not in the popup: the popup closes when Microsoft's sign-in window takes focus.
  if (msg.type === 'otpg:connectOutlook')
    return connectOutlook(msg.email).then(
      (email) => ({ ok: true, email }),
      (err) => ({ ok: false, error: String(err?.message ?? err) }),
    );
  if (msg.type === 'otpg:removeOutlook') return removeOutlookAccount(msg.email).then(() => ({ ok: true }));
  if (msg.type === 'otpg:copied') {
    // Clear the copied code from the clipboard after a minute (unless switched off in Settings).
    const { [CLEAR_CLIPBOARD_KEY]: on } = await browser.storage.local.get(CLEAR_CLIPBOARD_KEY);
    const { timing } = numbers(await getRemoteConfig());
    if (on !== false) browser.alarms.create(CLEAR_CLIPBOARD_ALARM, { delayInMinutes: timing.clipboardClearMinutes });
    else browser.alarms.clear(CLEAR_CLIPBOARD_ALARM);
    return;
  }
  if (msg.type === 'otpg:getSuggestEnabled') return suggestEnabled();
  if (msg.type === 'otpg:setSuggestEnabled') {
    await browser.storage.local.set({ [SUGGEST_KEY]: msg.enabled });
    await syncInlineScript();
    return suggestEnabled();
  }
  if (msg.type === 'otpg:fillActiveTab') {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const chosen = await findCode(msg.id);
    if (tab?.id == null || !chosen) return { ok: false };
    return { ok: await fillTab(tab.id, { chosen }) };
  }
}

/** Open tabs re-read the rules / blocked sites (they can't watch the storage themselves). */
async function tellPages() {
  for (const tab of await browser.tabs.query({}))
    if (tab.id != null) browser.tabs.sendMessage(tab.id, { type: 'otpg:pageInfoChanged' } satisfies PageMessage).catch(() => {});
}

// ---------- inline dropdown ("Suggest codes in fields") ----------

const SUGGEST_KEY = 'suggestEnabled';
const INLINE_SCRIPT_ID = 'otpg-inline';
const ALL_SITES = { origins: ['<all_urls>'] };

async function suggestEnabled(): Promise<boolean> {
  const { [SUGGEST_KEY]: on } = await browser.storage.local.get(SUGGEST_KEY);
  // On by default (all-sites access is granted at install); only an explicit "off" turns it off.
  return on !== false && (await getRemoteConfig()).features.suggest && (await browser.permissions.contains(ALL_SITES));
}

// Install, the first config write and a popup toggle can all trigger a sync at once: run them one after another.
let syncChain: Promise<void> = Promise.resolve();
function syncInlineScript(): Promise<void> {
  const run = syncChain.then(doSyncInlineScript);
  syncChain = run.catch(() => {});
  return run;
}

/** Registers the inline script on all sites only while the setting is on and access is granted. */
async function doSyncInlineScript() {
  const want = await suggestEnabled();
  const existing = await browser.scripting.getRegisteredContentScripts({ ids: [INLINE_SCRIPT_ID] });
  if (want && !existing.length) {
    await browser.scripting.registerContentScripts([
      {
        id: INLINE_SCRIPT_ID,
        matches: ['<all_urls>'],
        excludeMatches: ['https://mail.google.com/*'],
        js: ['/content-scripts/inline.js'],
        runAt: 'document_idle',
        allFrames: true,
        persistAcrossSessions: true,
      },
    ]);
  } else if (!want && existing.length) {
    await browser.scripting.unregisterContentScripts({ ids: [INLINE_SCRIPT_ID] });
  }
}

/** Which frame in each tab currently shows the dropdown (service worker may restart, so persist). */
const inlineKey = (tabId: number) => `inline:${tabId}`;
type InlineOpen = { frameId: number; host?: string; nonce: string };

async function handleInline(msg: BgMessage, sender: Browser.runtime.MessageSender) {
  const tabId = sender.tab?.id;
  if (tabId == null || !('nonce' in msg) || typeof msg.nonce !== 'string' || !msg.nonce) return;
  const fromInlinePage = sender.url?.startsWith(INLINE_PAGE) ?? false;
  const { [inlineKey(tabId)]: open } = (await browser.storage.session.get(inlineKey(tabId))) as Record<
    string,
    InlineOpen | undefined
  >;

  // From the content script in the page
  if (msg.type === 'otpg:inlineOpen') {
    if (fromInlinePage) return;
    const host = sender.url ? new URL(sender.url).hostname : undefined;
    await browser.storage.session.set({ [inlineKey(tabId)]: { frameId: sender.frameId ?? 0, host, nonce: msg.nonce } });
    return;
  }
  if (msg.type === 'otpg:inlineClosed') {
    // Only the frame that opened it may close it: another frame of the tab may have opened its own since.
    if (open?.nonce === msg.nonce) await browser.storage.session.remove(inlineKey(tabId));
    return;
  }

  // Everything below must come from our own dropdown page, opened by our content script
  // (it knows the nonce), never from a website or a copy of the page a website framed.
  if (!fromInlinePage || open?.nonce !== msg.nonce) return;
  const frameId = open.frameId;

  if (msg.type === 'otpg:inlineContext') return { host: open.host };
  if (msg.type === 'otpg:inlineCodes') return refreshCodes();
  if (msg.type === 'otpg:inlineResize')
    return send(tabId, frameId, { type: 'otpg:inlineResize', height: msg.height, compact: msg.compact });
  if (msg.type === 'otpg:inlineClose') return send(tabId, frameId, { type: 'otpg:inlineClose' });
  if (msg.type === 'otpg:inlineHidden') return send(tabId, frameId, { type: 'otpg:inlineHidden' });
  if (msg.type === 'otpg:inlineFill') {
    const found = await findCode(msg.id);
    if (!found) return send(tabId, frameId, { type: 'otpg:inlineClose' });
    const res = await ask(tabId, frameId, { type: 'otpg:inlineFill', code: found.code });
    if (res?.ok) await markUsed(found.id); // only a code that really went in is used up
    return;
  }
  if (msg.type === 'otpg:inlineNever') {
    if (open.host) await blockSite(open.host); // open tabs hear about it through tellPages()
    return send(tabId, frameId, { type: 'otpg:inlineClose' });
  }
}

// ---------- on-demand fill (menu, shortcut, popup) ----------

function send(tabId: number, frameId: number, msg: PageMessage) {
  return browser.tabs.sendMessage(tabId, msg, { frameId }).catch(() => {});
}

/** Sends a fill request and waits for the content script's answer. */
function ask(tabId: number, frameId: number, msg: PageMessage): Promise<FillResult | undefined> {
  return browser.tabs.sendMessage(tabId, msg, { frameId }).catch(() => undefined) as Promise<FillResult | undefined>;
}

/** Notices always show in the top frame: a code field's own frame can be tiny. */
function status(tabId: number, text: string, opts: { sticky?: boolean; cancel?: boolean } = {}) {
  return send(tabId, 0, { type: 'otpg:status', text, ...opts });
}

/** `clicked`: chosen by the user with the right-click menu (the clicked field gets the code). */
type Frame = { frameId: number; host?: string; clicked?: boolean };

/**
 * Puts the fill script into every frame of the tab and finds the frame to fill: the given one
 * (right-click), else the frame whose focused field is a code field, else one that has a code
 * field, else the top frame. Undefined when the page can't be scripted (browser pages, the
 * web store, PDF viewer).
 */
async function prepare(tabId: number, wantFrame?: number): Promise<Frame | undefined> {
  try {
    await browser.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['/content-scripts/fill.js'] });
  } catch {
    try {
      await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ['/content-scripts/fill.js'] });
    } catch {
      return;
    }
  }
  type Probe = { score: number; host: string };
  let frames: { frameId: number; probe: Probe }[] = [];
  try {
    const results = await browser.scripting.executeScript({
      target: { tabId, allFrames: true },
      // The fill script left this function in the frame (same isolated world).
      func: () => (globalThis as unknown as { __otpGrabberProbe?: () => Promise<Probe> }).__otpGrabberProbe?.(),
    });
    frames = results.flatMap((r) => (r.result ? [{ frameId: r.frameId, probe: r.result as Probe }] : []));
  } catch {
    /* fall through to the top frame */
  }
  const hostOf = (id: number) => frames.find((f) => f.frameId === id)?.probe.host || undefined;
  if (wantFrame != null) return { frameId: wantFrame, host: hostOf(wantFrame), clicked: true };
  // Highest score wins; the top frame wins a tie.
  const best = [...frames].sort((a, b) => b.probe.score - a.probe.score || a.frameId - b.frameId)[0];
  const frameId = best && best.probe.score > 0 ? best.frameId : 0;
  return { frameId, host: hostOf(frameId) };
}

/** Types the code into the frame and reports the outcome in the top frame. */
async function deliver(tabId: number, frame: Frame, c: FoundCode) {
  const res = await ask(tabId, frame.frameId, { type: 'otpg:fill', code: c.code, clicked: frame.clicked });
  if (res?.ok) {
    await markUsed(c.id); // only a code that really went in is used up
    return status(tabId, `✓ Filled code from ${c.sender}`);
  }
  // The code itself is never written into the page's notices.
  if (res?.reason === 'noField')
    return status(tabId, 'No code field found. Click the field and try again, or copy the code from the OTP Grabber popup.');
  return status(tabId, "The page didn't accept the code. Copy it from the OTP Grabber popup and type it in.");
}

/** A code waiting for "Fill anyway?" in a tab. Kept across service-worker restarts. */
const confirmKey = (tabId: number) => `confirm:${tabId}`;

/** Anti-phishing: a code whose sender doesn't match the site is only filled after the user confirms. */
async function fillOrConfirm(tabId: number, frame: Frame, c: FoundCode, matched: boolean) {
  if (matched) return deliver(tabId, frame, c);
  await browser.storage.session.set({ [confirmKey(tabId)]: { id: c.id, frameId: frame.frameId, clicked: frame.clicked } });
  return send(tabId, 0, { type: 'otpg:confirm', id: c.id, sender: c.sender });
}

async function confirmedFill(id: string, sender: Browser.runtime.MessageSender) {
  const tabId = sender.tab?.id;
  if (tabId == null || sender.frameId !== 0) return;
  const { [confirmKey(tabId)]: pending } = (await browser.storage.session.get(confirmKey(tabId))) as Record<
    string,
    { id: string; frameId: number; clicked?: boolean } | undefined
  >;
  await browser.storage.session.remove(confirmKey(tabId));
  if (!pending || pending.id !== id) return; // we never asked about this code in this tab
  const c = await findCode(id);
  if (!c) return status(tabId, 'That code has expired. Request a new one.');
  return deliver(tabId, { frameId: pending.frameId, clicked: pending.clicked }, c);
}

/** The inbox search running in each tab; starting a new one or pressing Cancel ends the old one. */
const searches = new Map<number, symbol>();

/** Resolves to false when the page can't be filled at all; the search itself runs on. */
async function fillTab(tabId: number, opts: { frameId?: number; chosen?: FoundCode } = {}): Promise<boolean> {
  const frame = await prepare(tabId, opts.frameId);
  if (!frame) return false;
  const cfg = await getRemoteConfig();
  const aliases = cfg.senderAliases;
  const domains: DomainRules = { sharedHosts: cfg.sharedHosts, countrySuffixes: cfg.countrySuffixes };

  // The user picked a specific code in the popup.
  if (opts.chosen) {
    searches.delete(tabId);
    void fillOrConfirm(tabId, frame, opts.chosen, senderMatchesSite(opts.chosen.sender, frame.host, aliases, domains));
    return true;
  }
  void search(tabId, frame, aliases, domains);
  return true;
}

async function search(tabId: number, frame: Frame, aliases: Record<string, string[]>, domains: DomainRules) {
  const mine = Symbol();
  searches.set(tabId, mine);
  const { timing } = numbers(await getRemoteConfig());
  const tries = Math.max(1, Math.round(timing.searchSeconds / timing.searchEverySeconds));
  const notBefore = Date.now() - timing.lookbackMinutes * 60_000;
  status(tabId, 'Looking for your code in your inbox…', { sticky: true, cancel: true });

  for (let i = 0; i < tries; i++) {
    const result = await refreshCodes();
    if (searches.get(tabId) !== mine) return; // cancelled, or a newer search took over
    if (result.error) {
      searches.delete(tabId);
      return status(
        tabId,
        result.error === 'notSignedIn'
          ? 'Sign in to Gmail in this browser first.'
          : result.error === 'noPermission'
            ? 'Open the OTP Grabber popup and allow Gmail access.'
            : "Couldn't reach your inbox. Check your connection and try again.",
      );
    }

    const pick = pickCode(result.codes, frame.host, notBefore, aliases, domains);
    if (pick) {
      searches.delete(tabId);
      return fillOrConfirm(tabId, frame, pick.code, pick.matched);
    }
    if (i < tries - 1) await new Promise((r) => setTimeout(r, timing.searchEverySeconds * 1000));
  }
  if (searches.get(tabId) !== mine) return;
  searches.delete(tabId);
  status(tabId, 'No new code arrived in your inbox yet. Try again in a moment.');
}

// ---------- clipboard ----------

async function clearClipboard() {
  // Firefox: the background page has a DOM.
  if (typeof document !== 'undefined') return clearClipboardIn(document);
  // Chrome: service worker has no DOM — use an offscreen document.
  const url = browser.runtime.getURL('/offscreen.html');
  const contexts = await browser.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT' as never], documentUrls: [url] });
  if (!contexts?.length)
    await browser.offscreen.createDocument({ url, reasons: ['CLIPBOARD' as never], justification: 'Clear a copied one-time code' });
  await browser.runtime.sendMessage({ type: 'otpg:offscreenClearClipboard' });
  await browser.offscreen.closeDocument().catch(() => {});
}
