// Per-account "watch" switch. Paused accounts stay listed but their codes are never shown or filled.
// (A paused Outlook account isn't contacted at all. Gmail's feed is still fetched, because that is
// how we learn which Gmail accounts are signed in; its entries are thrown away unread.)
export type Provider = 'gmail' | 'outlook';

export interface MailAccount {
  provider: Provider;
  email: string;
  watching: boolean;
  /** Outlook only: sign-in expired, user must reconnect */
  needsReconnect?: boolean;
}

export const PAUSED_KEY = 'pausedAccounts';

/** "gmail:me@gmail.com" — the same address can be both a Gmail and an Outlook (Microsoft) account. */
export const accountKey = (provider: Provider, email: string) => `${provider}:${email.toLowerCase()}`;

export async function getPausedAccounts(): Promise<Set<string>> {
  const { [PAUSED_KEY]: v } = await browser.storage.local.get(PAUSED_KEY);
  return new Set(Array.isArray(v) ? v : []);
}

export async function setWatching(provider: Provider, email: string, watching: boolean) {
  const paused = await getPausedAccounts();
  const key = accountKey(provider, email);
  if (watching) paused.delete(key);
  else paused.add(key);
  await browser.storage.local.set({ [PAUSED_KEY]: [...paused] });
}
