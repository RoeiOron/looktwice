/**
 * Content script: runs inside every http(s) page.
 *
 * 1. Badges medium- and high-risk links, including links added after load.
 * 2. Stops clicks on high-risk links before the browser navigates, and asks the
 *    service worker to show the warning page instead.
 *
 * Reads link addresses only; never page text or form fields.
 */

import { detect, type Verdict } from "../detector";
import { getAllowlist, onAllowlistChange } from "../shared/allowlist";
import { webLink } from "../shared/web-link";

// ─── Scoring, with a small cache ─────────────────────────────────────────────

const MAX_CACHED = 512;
const MAX_CACHED_URL_LENGTH = 2048;

const verdicts = new Map<string, Verdict>();
let allowlist: string[] = [];

function score(url: URL): Verdict {
  const key = url.href.split("#", 1)[0]!; // the #fragment doesn't affect the verdict
  const cached = verdicts.get(key);
  if (cached) return cached;

  const verdict = detect(key, { allowlist });
  if (key.length <= MAX_CACHED_URL_LENGTH) {
    if (verdicts.size >= MAX_CACHED) {
      const oldest = verdicts.keys().next().value!;
      verdicts.delete(oldest);
    }
    verdicts.set(key, verdict);
  }
  return verdict;
}

function isWarned(verdict: Verdict | null): verdict is Verdict {
  return verdict !== null && (verdict.level === "medium" || verdict.level === "high");
}

// ─── Badges ──────────────────────────────────────────────────────────────────

interface Badge {
  host: HTMLElement; // what's inserted into the page
  tag: HTMLElement; // the visible label, inside a closed shadow root so page CSS can't restyle it
}

const BADGE_STYLE = [
  "display:inline-block", "vertical-align:baseline", "white-space:nowrap",
  "margin-inline-start:.35em", "padding:.12em .45em",
  "border:1px solid currentColor", "border-radius:.35em",
  "letter-spacing:normal", "text-transform:none",
  "font:600 11px/1.4 system-ui,sans-serif",
].join(";");

const badges = new WeakMap<HTMLAnchorElement, Badge>();

/** Adds, updates or removes the badge on one link. */
function label(anchor: HTMLAnchorElement): void {
  const url = anchor.isConnected && anchor.hasAttribute("href") ? webLink(anchor.href) : null;
  const verdict = url ? score(url) : null;
  let badge = badges.get(anchor);

  if (!isWarned(verdict)) {
    badge?.host.remove();
    badges.delete(anchor);
    return;
  }

  if (!badge) {
    badge = createBadge();
    badges.set(anchor, badge);
  }
  const high = verdict.level === "high";
  badge.tag.textContent = high ? "LookTwice: High risk" : "LookTwice: Suspicious";
  badge.tag.style.color = high ? "#8d1b24" : "#674400";
  badge.tag.style.background = high ? "#fff0f1" : "#fff7dc";
  badge.host.title = `${verdict.hostname}: ${verdict.reasons[0]?.message ?? "Check this link before opening"}`;
  place(anchor, badge.host);
}

function createBadge(): Badge {
  const host = document.createElement("span");
  host.setAttribute("data-looktwice-badge", "");
  const tag = document.createElement("span");
  tag.style.cssText = BADGE_STYLE;
  host.attachShadow({ mode: "closed" }).append(tag);
  return { host, tag };
}

// The badge goes inside the link so it moves and wraps with it. If the link clips
// it (fixed-width buttons, overflow:hidden), it goes right after the link instead,
// and stays there so re-labelling doesn't flip it back.
const placedAfter = new WeakSet<HTMLAnchorElement>();

function place(anchor: HTMLAnchorElement, host: HTMLElement): void {
  if (placedAfter.has(anchor)) {
    if (host.previousSibling !== anchor) anchor.after(host);
    return;
  }
  if (host.parentNode !== anchor) anchor.append(host);
  if (isClipped(anchor, host)) {
    placedAfter.add(anchor);
    anchor.after(host);
  }
}

function isClipped(anchor: HTMLAnchorElement, host: HTMLElement): boolean {
  const link = anchor.getBoundingClientRect();
  const badge = host.getBoundingClientRect();
  if (badge.width === 0) return false;
  const style = getComputedStyle(anchor);
  const clips = style.overflowX !== "visible" || style.overflowY !== "visible";
  const sticksOut = badge.right > link.right + 1 || badge.bottom > link.bottom + 1 || badge.left < link.left - 1;
  return clips && sticksOut;
}

// ─── Scanning the page ───────────────────────────────────────────────────────
// Links are queued and labelled in small time slices so large pages stay responsive.

const SLICE_MS = 8;
const SLICE_DELAY_MS = 16;

const queue = new Set<HTMLAnchorElement>();
let timer: number | undefined;

function enqueueLinksIn(root: Document | Element): void {
  if (root instanceof HTMLAnchorElement) queue.add(root);
  root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((anchor) => queue.add(anchor));
}

function schedule(): void {
  if (timer !== undefined || queue.size === 0) return;
  timer = window.setTimeout(processQueue, SLICE_DELAY_MS);
}

function processQueue(): void {
  timer = undefined;
  const deadline = performance.now() + SLICE_MS;
  for (const anchor of queue) {
    queue.delete(anchor);
    label(anchor);
    if (performance.now() >= deadline) break;
  }
  schedule();
}

function rescan(): void {
  enqueueLinksIn(document);
  schedule();
}

// A <base href> change alters every relative link, so it triggers a full rescan.
let pageBase = document.baseURI;

function watchPage(): void {
  const observer = new MutationObserver((changes) => {
    if (pageBase !== document.baseURI) {
      pageBase = document.baseURI;
      rescan();
    }
    for (const change of changes) {
      if (change.target instanceof HTMLAnchorElement) queue.add(change.target); // href changed
      change.addedNodes.forEach((node) => {
        const isOurBadge = node instanceof Element && node.hasAttribute("data-looktwice-badge");
        if (node instanceof Element && !isOurBadge) enqueueLinksIn(node);
      });
      // Re-check removed links so a badge placed after a link doesn't outlive it.
      change.removedNodes.forEach((node) => {
        if (node instanceof Element) enqueueLinksIn(node);
      });
    }
    schedule();
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
}

// ─── Trusted sites ───────────────────────────────────────────────────────────

let allowlistRevision = 0;

async function refreshAllowlist(): Promise<void> {
  const revision = ++allowlistRevision;
  try {
    const next = await getAllowlist();
    if (revision !== allowlistRevision) return; // a newer refresh started meanwhile
    allowlist = next;
    verdicts.clear();
    rescan();
  } catch {
    // Storage unavailable: keep the last known list.
  }
}

// ─── Stopping high-risk clicks ───────────────────────────────────────────────

const SAME_TAB_TARGETS = ["_self", "_top", "_parent"];

/** Runs before the page's own handlers (capture phase) for left and middle clicks. */
function onClick(event: MouseEvent): void {
  if (!event.isTrusted) return; // ignore clicks synthesized by page scripts
  const expectedButton = event.type === "click" ? 0 : 1; // auxclick → middle button
  if (event.button !== expectedButton) return;

  const anchor = event.composedPath().find((item) => item instanceof HTMLAnchorElement);
  if (!anchor?.hasAttribute("href")) return;
  const url = webLink(anchor.href);
  if (!url || score(url).level !== "high") return;

  // Block the navigation and the page's own handlers, then hand over to the service worker.
  event.preventDefault();
  event.stopImmediatePropagation();
  chrome.runtime.sendMessage({ type: "warn-link", url: url.href, separate: opensSeparately(event, anchor) })
    .then((ok: unknown) => { if (ok !== true) showDeliveryError(); }, showDeliveryError);
}

/** True when the click would have opened a new tab or window. */
function opensSeparately(event: MouseEvent, anchor: HTMLAnchorElement): boolean {
  if (event.type === "auxclick" || event.ctrlKey || event.metaKey || event.shiftKey) return true;
  const baseTarget = document.querySelector("base[target]")?.getAttribute("target");
  const target = (anchor.getAttribute("target") ?? baseTarget ?? "").toLowerCase();
  return target !== "" && !SAME_TAB_TARGETS.includes(target);
}

/** Fallback when the warning page can't be opened; the click stays blocked either way. */
function showDeliveryError(): void {
  if (document.querySelector("[data-looktwice-notice]")) return;
  const host = document.createElement("div");
  host.setAttribute("data-looktwice-notice", "");
  const notice = document.createElement("div");
  notice.setAttribute("role", "alert");
  notice.style.cssText = "position:fixed;z-index:2147483647;inset:auto 1rem 1rem auto;max-width:min(32rem,90vw);padding:1rem;background:#fff0f1;color:#621321;border:1px solid #972532;border-radius:10px;font:600 14px/1.5 system-ui";
  notice.textContent = "LookTwice stopped a high-risk link, but couldn't open the warning. Open the game's official site directly instead.";
  host.attachShadow({ mode: "closed" }).append(notice);
  document.documentElement.append(host);
  setTimeout(() => host.remove(), 7000);
}

// ─── Start ───────────────────────────────────────────────────────────────────

watchPage();
window.addEventListener("click", onClick, { capture: true, passive: false });
window.addEventListener("auxclick", onClick, { capture: true, passive: false });
window.addEventListener("popstate", rescan);
rescan();
onAllowlistChange(() => { void refreshAllowlist(); });
void refreshAllowlist();
