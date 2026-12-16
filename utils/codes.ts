import { accountKey, getPausedAccounts, type MailAccount } from './accounts';
import { emailRules, extractCode, senderMatchesSite, type DomainRules } from './extract';
import { fetchAllFeeds, NotSignedInError, type FeedEntry } from './feed';
import { fetchOutlookFeeds, listOutlookAccounts, MS_CLIENT_ID } from './outlook';
import { getRemoteConfig, numbers } from './remoteConfig';

export interface FoundCode {
  id: string;
  code: string;
  /** Already filled once — not suggested or auto-filled again */
  used?: boolean;
  sender: string;
  senderName: string;
  subject: string;
  receivedAt: number;
  /** Inbox the code arrived in (shown in the popup) */
  account?: string;
  /** accountKey(provider, email), used to hide codes from paused accounts */
  accountKey?: string;
}

export interface CodesResult {
  codes: FoundCode[];
  /** Set only when no mailbox at all could be read. */
  error?: 'notSignedIn' | 'noPermission' | 'unreachable';
  /** Every Gmail account signed in to this browser + every connected Outlook account */
  accounts: MailAccount[];
  /** on: can connect and read. paused: switched off for everyone for now. off: this build has no Outlook. */
  outlook: 'on' | 'paused' | 'off';
}

/** How long a code stays listed (config: timing.codeMaxAgeMinutes). */
async function maxAgeMs() {
  return numbers(await getRemoteConfig()).timing.codeMaxAgeMinutes * 60_000;
}
const CACHE_KEY = 'codes';

// Opening an email in Gmail marks it read and drops it from the feed,
// so remember every code we have seen while it is still fresh.
async function loadCache(): Promise<FoundCode[]> {
  const { [CACHE_KEY]: v } = await browser.storage.session.get(CACHE_KEY);
  return Array.isArray(v) ? v : [];
}

async function saveCache(codes: FoundCode[]) {
  await browser.storage.session.set({ [CACHE_KEY]: codes });
}

// ---------- used codes ----------

const USED_KEY = 'usedCodeIds';

async function usedIds(): Promise<Set<string>> {
  const { [USED_KEY]: v } = await browser.storage.session.get(USED_KEY);
  return new Set(Array.isArray(v) ? v : []);
}

/** Remember that a code was filled, so it isn't suggested or auto-filled again. */
export async function markUsed(id: string) {
  last = undefined;
  usedChanges++;
  const ids = await usedIds();
  ids.add(id);
  await browser.storage.session.set({ [USED_KEY]: [...ids].slice(-200) });
  const cached = await loadCache();
  await saveCache(cached.map((c) => (c.id === id ? { ...c, used: true } : c)));
  await updateBadge(cached.map((c) => (c.id === id ? { ...c, used: true } : c)));
}

// ---------- toolbar badge ----------


/** Orange number on the toolbar icon = fresh, unused codes/links. */
export async function updateBadge(codes: FoundCode[]) {
  const windowMs = numbers(await getRemoteConfig()).timing.badgeMinutes * 60_000;
  const n = codes.filter((c) => !c.used && Date.now() - c.receivedAt < windowMs).length;
  try {
    await browser.action.setBadgeBackgroundColor({ color: '#F26522' });
    await browser.action.setBadgeText({ text: n ? String(n) : '' });
    browser.action.setBadgeTextColor?.({ color: '#FFFFFF' });
  } catch {
    /* action API not available in this context */
  }
}

export async function hasGmailPermission(): Promise<boolean> {
  return browser.permissions.contains({ origins: ['https://mail.google.com/*'] });
}

/** A code we have already found, by its id. */
export async function findCode(id: string): Promise<FoundCode | undefined> {
  const maxAge = await maxAgeMs();
  return (await loadCache()).find((c) => c.id === id && Date.now() - c.receivedAt < maxAge);
}

// The popup, every open dropdown, the fill search and the badge alarm all ask for codes on their
// own timers. Share one mailbox read between them, and reuse a result that is a moment old.
let inflight: Promise<CodesResult> | undefined;
let last: { at: number; result: CodesResult } | undefined;
// Counts markUsed calls: a mailbox read that was already running when a code got used
// would otherwise bring that code back as unused.
let usedChanges = 0;

/** Forget the last result (accounts, pauses or used codes changed). */
export function invalidateCodes() {
  last = undefined;
}

export async function refreshCodes(): Promise<CodesResult> {
  if (inflight) return inflight;
  const reuseMs = numbers(await getRemoteConfig()).timing.reuseSeconds * 1000;
  if (inflight) return inflight; // someone started a read while we looked up the setting
  if (last && Date.now() - last.at < reuseMs) return last.result;
  const usedAtStart = usedChanges;
  inflight = readMailboxes()
    .then(async (result) => {
      if (usedAtStart !== usedChanges) {
        const used = await usedIds();
        result = { ...result, codes: result.codes.map((c) => ({ ...c, used: used.has(c.id) })) };
        await saveCache(result.codes);
        await updateBadge(result.codes);
      }
      last = { at: Date.now(), result };
      return result;
    })
    .finally(() => {
      inflight = undefined;
    });
  return inflight;
}

async function readMailboxes(): Promise<CodesResult> {
  const now = Date.now();
  const cfg = await getRemoteConfig();
  const { timing, mail } = numbers(cfg);
  const MAX_AGE_MS = timing.codeMaxAgeMinutes * 60_000;
  const cached = (await loadCache()).filter((c) => now - c.receivedAt < MAX_AGE_MS);
  const paused = await getPausedAccounts();
  const accounts: MailAccount[] = [];
  const sources: { account: string; key: string; entries: FeedEntry[] }[] = [];

  // Gmail: unread-mail feed with the browser's Gmail session
  let gmailError: CodesResult['error'];
  if (!(await hasGmailPermission())) gmailError = 'noPermission';
  else {
    try {
      for (const f of await fetchAllFeeds(mail.gmailAccounts)) {
        const email = f.accountEmail ?? `Gmail account ${f.accountIndex + 1}`;
        const key = accountKey('gmail', email);
        const watching = !paused.has(key);
        accounts.push({ provider: 'gmail', email, watching });
        if (watching) sources.push({ account: email, key, entries: f.entries });
      }
    } catch (err) {
      gmailError = err instanceof NotSignedInError ? 'notSignedIn' : 'unreachable';
    }
  }

  // Outlook: Microsoft Graph for each connected account
  // (can be switched off remotely, e.g. if Microsoft changes something and reads start failing)
  const outlookOn = !!MS_CLIENT_ID && cfg.features.outlook;
  const isPaused = (email: string) => paused.has(accountKey('outlook', email));
  if (outlookOn)
    for (const f of await fetchOutlookFeeds(now - MAX_AGE_MS, isPaused, { messages: mail.outlookMessages, bodyChars: mail.outlookBodyChars }))
      sources.push({ account: f.accountEmail, key: accountKey('outlook', f.accountEmail), entries: f.entries });
  // Connected accounts stay listed while Outlook is paused for everyone, so they don't seem to vanish.
  const outlookAccounts = MS_CLIENT_ID ? await listOutlookAccounts() : [];
  for (const a of outlookAccounts)
    accounts.push({ provider: 'outlook', email: a.email, watching: !isPaused(a.email), needsReconnect: outlookOn && !!a.needsReconnect });

  const byId = new Map(cached.map((c) => [c.id, c]));
  const rules = emailRules(cfg.email);
  for (const src of sources) {
    for (const e of src.entries) {
      if (now - e.issuedAt >= MAX_AGE_MS || byId.has(e.id)) continue;
      const code = extractCode(e.title, e.summary, rules, e.summaryCut);
      if (code)
        byId.set(e.id, {
          id: e.id,
          code,
          sender: e.authorEmail,
          senderName: e.authorName,
          subject: e.title,
          receivedAt: e.issuedAt,
          account: src.account,
          accountKey: src.key,
        });
    }
  }
  const used = await usedIds();
  const codes = [...byId.values()]
    .filter((c) => c.code) // drop any old sign-in-link entries left in the cache
    .filter((c) => !c.accountKey || !paused.has(c.accountKey))
    .map((c) => ({ ...c, used: used.has(c.id) }))
    .sort((a, b) => b.receivedAt - a.receivedAt);
  await saveCache(codes);
  await updateBadge(codes);
  return {
    codes,
    accounts,
    // Only block the UI when nothing could be read (e.g. no Gmail and no Outlook connected)
    error: accounts.length ? undefined : gmailError,
    outlook: outlookOn ? 'on' : MS_CLIENT_ID ? 'paused' : 'off',
  };
}

/** Newest code whose sender matches the site wins; otherwise the newest code, flagged as unmatched. */
export function pickCode(
  codes: FoundCode[],
  host?: string,
  notBefore = 0,
  aliases: Record<string, string[]> = {},
  more: DomainRules = {},
) {
  const fresh = codes.filter((c) => !c.used && c.receivedAt >= notBefore);
  const matched = fresh.find((c) => senderMatchesSite(c.sender, host, aliases, more));
  if (matched) return { code: matched, matched: true };
  return fresh[0] ? { code: fresh[0], matched: false } : undefined;
}
