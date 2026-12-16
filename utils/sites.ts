// Sites where the user chose "Never on this site" for the inline dropdown.
export const BLOCKED_KEY = 'blockedSites';

export async function getBlockedSites(): Promise<string[]> {
  const { [BLOCKED_KEY]: v } = await browser.storage.local.get(BLOCKED_KEY);
  return Array.isArray(v) ? v : [];
}

export async function blockSite(host: string) {
  const all = new Set(await getBlockedSites());
  all.add(host.toLowerCase());
  await browser.storage.local.set({ [BLOCKED_KEY]: [...all] });
}

export async function clearBlockedSites() {
  await browser.storage.local.set({ [BLOCKED_KEY]: [] });
}

export async function unblockSite(host: string) {
  const left = (await getBlockedSites()).filter((h) => h !== host.toLowerCase());
  await browser.storage.local.set({ [BLOCKED_KEY]: left });
}
