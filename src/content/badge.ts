/**
 * The badge next to a risky link, and the card that explains it.
 *
 * Both live in a closed shadow root, so the page's CSS can't restyle them and its
 * scripts can't read them. The card uses the popover API: it is drawn above the
 * page and can't be cut off by the link's container.
 */

import type { Verdict } from "../detector";

export interface Badge {
  host: HTMLElement; // the element inserted into the page
  show(verdict: Verdict): void;
  remove(): void;
}

const CARD_WIDTH = 272;
const CARD_DELAY_MS = 120;
const GAP = 8;

const FONT = `-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif`;
const DIAMOND = `content:"!";display:grid;place-items:center;flex:none;font-weight:900;line-height:1;
  clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%)`;

// "!important" on :host keeps page rules such as "a span { display: block }" out.
const CSS = `
:host{all:initial!important;display:inline-block!important;vertical-align:-4px!important;
  margin-inline-start:6px!important;white-space:nowrap!important}
.tag{display:inline-flex;align-items:center;gap:5px;box-sizing:border-box;height:20px;padding:0 8px;
  font:700 11px/1 ${FONT};letter-spacing:.02em;cursor:help}
.suspicious .tag{color:#5C4300;background:linear-gradient(180deg,#FFEFC0,#FFE29A);
  border:1px solid #8A6500;border-radius:999px}
.suspicious .tag::before{content:"▲";font-size:8px}
.high .tag{color:#fff;background:linear-gradient(180deg,#C21436,#A50E2A);border-radius:4px;padding:0 11px 0 6px;
  clip-path:polygon(0 0,calc(100% - 7px) 0,100% 7px,100% 100%,0 100%)}
.high .tag::before{${DIAMOND};width:15px;height:15px;font-size:10px;color:#A50E2A;background:#fff}
.card{position:fixed;inset:auto;margin:0;box-sizing:border-box;width:${CARD_WIDTH}px;padding:14px 16px 15px;
  pointer-events:none;white-space:normal;text-align:start;font:400 13px/1.5 ${FONT};color:#CFC7F2;
  background:linear-gradient(165deg,#2A2070,#1B1547 70%);border:1px solid #5A4BA8;border-radius:16px;
  box-shadow:0 18px 44px -12px rgba(5,3,24,.55),0 2px 10px rgba(5,3,24,.3)}
.level{display:flex;align-items:center;gap:7px;font-weight:800;font-size:11px;letter-spacing:.08em;
  text-transform:uppercase;color:#FFE29A}
.level::before{content:"▲"}
.high .level{color:#FFD7DE}
.high .level::before{${DIAMOND};width:18px;height:18px;font-size:11px;color:#fff;background:#C21436}
.brand{margin-inline-start:auto;font-weight:700;letter-spacing:0;text-transform:none;color:#CFC7F2}
.opens{display:block;margin-top:9px;font-size:12px}
.site{display:block;font:700 16px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#fff;
  overflow-wrap:anywhere}
.reason{display:block;margin-top:5px}
`;

// One stylesheet shared by every badge. Unlike a <style> element, it isn't subject to the page's CSP.
let sheet: CSSStyleSheet | undefined;

function sharedSheet(): CSSStyleSheet {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
  }
  return sheet;
}

function span(className: string, text = ""): HTMLSpanElement {
  const node = document.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

/** Creates the badge for one link. The card opens on hover, or when the link gets keyboard focus. */
export function createBadge(anchor: HTMLAnchorElement): Badge {
  const host = document.createElement("span");
  host.setAttribute("data-looktwice-badge", "");
  host.setAttribute("role", "img");
  const root = host.attachShadow({ mode: "closed" });
  root.adoptedStyleSheets = [sharedSheet()];

  const box = span("");
  const tag = span("tag");
  box.append(tag);
  root.append(box);

  let verdict: Verdict | undefined;
  let card: HTMLElement | undefined;
  let timer: number | undefined;

  const closeCard = () => {
    clearTimeout(timer);
    card?.remove();
    card = undefined;
    window.removeEventListener("scroll", closeCard, true);
    window.removeEventListener("keydown", closeOnEscape, true);
  };
  const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") closeCard(); };

  const openCard = () => {
    if (card || !verdict || !host.isConnected) return;
    card = buildCard(verdict);
    box.append(card);
    card.showPopover();
    positionCard(card, tag);
    window.addEventListener("scroll", closeCard, true);
    window.addEventListener("keydown", closeOnEscape, true);
  };
  const openSoon = () => {
    clearTimeout(timer);
    timer = window.setTimeout(openCard, CARD_DELAY_MS);
  };
  const onFocus = () => { if (anchor.matches(":focus-visible")) openCard(); };

  host.addEventListener("mouseenter", openSoon);
  host.addEventListener("mouseleave", closeCard);
  anchor.addEventListener("focus", onFocus);
  anchor.addEventListener("blur", closeCard);

  return {
    host,
    show(next) {
      if (next === verdict) return;
      closeCard();
      verdict = next;
      box.className = next.level === "high" ? "high" : "suspicious";
      tag.textContent = levelText(next);
      host.setAttribute("aria-label", `LookTwice: ${levelText(next)}. This link opens ${next.registrableDomain}. ${reasonText(next)}`);
    },
    remove() {
      closeCard();
      anchor.removeEventListener("focus", onFocus);
      anchor.removeEventListener("blur", closeCard);
      host.remove();
    },
  };
}

const levelText = (verdict: Verdict) => (verdict.level === "high" ? "High risk" : "Suspicious");
const reasonText = (verdict: Verdict) => verdict.reasons[0]?.message ?? "Check this link before opening";

function buildCard(verdict: Verdict): HTMLElement {
  const card = span("card");
  card.setAttribute("popover", "manual");
  const level = span("level", levelText(verdict));
  level.append(span("brand", "LookTwice"));
  card.append(level, span("opens", "This link opens"), span("site", verdict.registrableDomain), span("reason", reasonText(verdict)));
  return card;
}

/** Above the badge when there is room, otherwise below, and always inside the window. */
function positionCard(card: HTMLElement, tag: HTMLElement): void {
  const badge = tag.getBoundingClientRect();
  const height = card.offsetHeight;
  const above = badge.top - height - GAP;
  const maxLeft = document.documentElement.clientWidth - CARD_WIDTH - GAP;
  card.style.top = `${above >= GAP ? above : badge.bottom + GAP}px`;
  card.style.left = `${Math.max(GAP, Math.min(badge.left, maxLeft))}px`;
}
