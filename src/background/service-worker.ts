/**
 * Service worker: the extension's background process.
 *
 * - Shows a toolbar badge ("!" medium, "!!" high) for the current page of each tab.
 * - Opens the warning page when the content script reports a high-risk click, and
 *   carries out the user's choice on it (Go back / Continue anyway).
 *
 * It never trusts the page: every request is re-checked here before anything opens.
 */

import { detect, splitAddress, type RiskLevel } from "../detector";
import { getAllowlist, onAllowlistChange } from "../shared/allowlist";
import { webLink } from "../shared/web-link";
import { warningKey, WARNING_MAX_AGE, type WarningState } from "../shared/warning-state";

// ─── Toolbar badge ───────────────────────────────────────────────────────────

const TOOLBAR_BADGE: Record<RiskLevel, { text: string; color: string }> = {
  safe: { text: "", color: "#000000" },
  low: { text: "", color: "#000000" },
  medium: { text: "!", color: "#d97706" },
  high: { text: "!!", color: "#dc2626" },
};

async function updateToolbarBadge(tabId: number, url: string | undefined): Promise<void> {
  if (!url) return;
  const verdict = detect(url, { allowlist: await getAllowlist() });
  const badge = TOOLBAR_BADGE[verdict.level];
  await chrome.action.setBadgeText({ tabId, text: badge.text });
  if (badge.text) await chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color });
}

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url || change.status === "complete") void updateToolbarBadge(tabId, tab.url);
});

onAllowlistChange(async () => {
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined) void updateToolbarBadge(tab.id, tab.url);
  }
});

// ─── Opening a warning ───────────────────────────────────────────────────────

const warningPage = chrome.runtime.getURL("warning.html");
const warningAddress = (token: string) => `${warningPage}#${token}`;

// Tabs with a request in flight, so a double click can't open two warnings
// or apply two decisions.
const openingFrom = new Set<number>(); // source tabs
const loadingWarning = new Set<number>(); // warning tabs still navigating to the page
const deciding = new Set<number>(); // warning tabs applying Go back / Continue

/** Handles "warn-link" from a content script. Resolves true once the warning is showing. */
async function openWarning(sender: chrome.runtime.MessageSender, rawUrl: unknown, separate: boolean): Promise<boolean> {
  const sourceTab = sender.tab?.id;
  const url = webLink(rawUrl);
  const fromTopFrame = sender.frameId === 0 && webLink(sender.url) !== null;
  if (sourceTab === undefined || !url || !fromTopFrame || openingFrom.has(sourceTab)) return false;

  openingFrom.add(sourceTab);
  let warningTab: number | undefined;
  try {
    // Re-check: only high-risk links get a warning, whatever the page claims.
    if (detect(url.href, { allowlist: await getAllowlist() }).level !== "high") return false;
    // Don't replace a tab that has already navigated somewhere else.
    if ((await chrome.tabs.get(sourceTab)).url !== sender.url) return false;

    if (separate) {
      warningTab = (await chrome.tabs.create({ openerTabId: sourceTab, url: "about:blank" })).id;
    } else {
      warningTab = sourceTab;
    }
    if (warningTab === undefined) return false;

    loadingWarning.add(warningTab);
    const state: WarningState = { token: crypto.randomUUID(), url: url.href, separate, openedAt: Date.now() };
    await chrome.storage.session.set({ [warningKey(warningTab)]: state });
    await chrome.tabs.update(warningTab, { url: warningAddress(state.token) });
    return true;
  } catch {
    if (warningTab !== undefined) {
      await chrome.storage.session.remove(warningKey(warningTab)).catch(() => {});
      if (separate) await chrome.tabs.remove(warningTab).catch(() => {});
    }
    return false;
  } finally {
    openingFrom.delete(sourceTab);
    if (warningTab !== undefined) loadingWarning.delete(warningTab);
  }
}

// ─── The warning page's requests ─────────────────────────────────────────────

type WarningAction = "show" | "back" | "continue";

/** The pending warning for this tab, if the request really comes from its live, unexpired page. */
async function readWarning(tabId: number, pageUrl: string | undefined): Promise<WarningState | null> {
  const key = warningKey(tabId);
  const state = (await chrome.storage.session.get(key))[key] as WarningState | undefined;
  if (!state) return null;
  if (pageUrl !== warningAddress(state.token)) return null; // stale or copied page
  if (Date.now() - state.openedAt > WARNING_MAX_AGE) return null; // expired
  const tab = await chrome.tabs.get(tabId);
  return tab.url === pageUrl ? state : null;
}

async function handleWarningAction(sender: chrome.runtime.MessageSender, action: WarningAction): Promise<unknown> {
  const tabId = sender.tab?.id;
  const fromWarningPage = sender.frameId === 0 && sender.url?.startsWith(`${warningPage}#`) === true;
  if (tabId === undefined || !fromWarningPage) return null;

  const isDecision = action !== "show";
  if (isDecision && deciding.has(tabId)) return false;
  if (isDecision) deciding.add(tabId);
  try {
    const state = await readWarning(tabId, sender.url);
    const destination = state ? webLink(state.url) : null;
    if (!state || !destination) return null;

    if (action === "show") {
      // Detector verdict without the trusted list: this warning was already confirmed high-risk.
      const verdict = detect(destination.href);
      return {
        hostname: verdict.hostname,
        displayHostname: verdict.displayHostname,
        registrableDomain: verdict.registrableDomain,
        brand: verdict.brand,
        reasons: verdict.reasons,
        address: splitAddress(destination.href),
      };
    }

    // A decision uses the warning up; it can't be replayed.
    await chrome.storage.session.remove(warningKey(tabId));
    if (action === "continue") {
      await chrome.tabs.update(tabId, { url: destination.href });
    } else if (state.separate) {
      await chrome.tabs.remove(tabId);
    } else {
      await chrome.tabs.goBack(tabId).catch(() => chrome.tabs.update(tabId, { url: "about:blank" }));
    }
    return true;
  } finally {
    deciding.delete(tabId);
  }
}

// ─── Messages ────────────────────────────────────────────────────────────────
// Returning true from the listener keeps the reply channel open for the async answer.

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id || typeof message !== "object" || message === null || !("type" in message)) return;

  if (message.type === "warn-link" && "url" in message && "separate" in message) {
    openWarning(sender, message.url, message.separate === true).then(reply, () => reply(false));
    return true;
  }

  if (message.type === "warning-action" && "action" in message && isWarningAction(message.action)) {
    handleWarningAction(sender, message.action).then(reply, () => reply(null));
    return true;
  }
});

function isWarningAction(value: unknown): value is WarningAction {
  return value === "show" || value === "back" || value === "continue";
}

// ─── Cleanup ─────────────────────────────────────────────────────────────────
// Forget a pending destination as soon as its tab navigates away or closes.

chrome.tabs.onUpdated.addListener((tabId, change) => {
  const url = change.url;
  const leftWarning = !!url && url !== "about:blank" && !url.startsWith(`${warningPage}#`);
  if (leftWarning && !loadingWarning.has(tabId)) {
    void chrome.storage.session.remove(warningKey(tabId)).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(warningKey(tabId)).catch(() => {});
});
