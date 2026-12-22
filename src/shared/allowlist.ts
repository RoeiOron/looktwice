/**
 * The user's trusted sites ("Trusted sites" in the popup).
 * Stored in chrome.storage.sync under "allowlist", so it follows the Chrome
 * profile when Chrome sync is on. Renaming the key would orphan existing lists.
 */

const KEY = "allowlist";

export async function getAllowlist(): Promise<string[]> {
  const data = await chrome.storage.sync.get(KEY);
  const list: unknown = data[KEY];
  if (!Array.isArray(list)) return [];
  return list.filter((entry): entry is string => typeof entry === "string");
}

export async function addToAllowlist(domain: string): Promise<string[]> {
  const list = await getAllowlist();
  const site = domain.toLowerCase();
  const next = list.includes(site) ? list : [...list, site].sort();
  await chrome.storage.sync.set({ [KEY]: next });
  return next;
}

export async function removeFromAllowlist(domain: string): Promise<string[]> {
  const site = domain.toLowerCase();
  const next = (await getAllowlist()).filter((entry) => entry !== site);
  await chrome.storage.sync.set({ [KEY]: next });
  return next;
}

export function onAllowlistChange(callback: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && KEY in changes) callback();
  });
}
