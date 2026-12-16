// Content scripts ask the background for the rules and the "never on this site" list:
// the extension's storage (which also holds Outlook sign-in tokens) is closed to them.
import type { PageInfo } from './messages';
import { DEFAULT_CONFIG } from './remoteConfig';

export async function getPageInfo(): Promise<PageInfo> {
  try {
    const info = (await browser.runtime.sendMessage({ type: 'otpg:pageInfo' })) as PageInfo | undefined;
    if (info?.config && Array.isArray(info.blocked)) return info;
  } catch {
    /* background unavailable: use the built-in rules */
  }
  return { config: DEFAULT_CONFIG, blocked: [] };
}
