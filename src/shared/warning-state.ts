/**
 * A pending warning, kept in chrome.storage.session (memory only) and bound to one tab.
 * The destination URL never appears in the warning page's address; the page only
 * carries a random token that must match this record.
 */
export interface WarningState {
  token: string;
  url: string; // the high-risk destination
  separate: boolean; // shown in its own tab (middle-click, Ctrl-click, target=_blank)
  openedAt: number; // ms since epoch
}

export const warningKey = (tabId: number) => `warning:${tabId}`;

/** After this, Continue no longer works. */
export const WARNING_MAX_AGE = 10 * 60_000;
