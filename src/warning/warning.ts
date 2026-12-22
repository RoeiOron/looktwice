/**
 * The full-page warning shown before a high-risk link opens.
 *
 * The page asks the service worker for the details ("show") and sends the user's
 * choice ("back" or "continue"). It never sees the destination URL itself, only
 * the parts needed to explain the risk.
 */

import type { AddressPart, Verdict } from "../detector";
import { renderHostname } from "../shared/hostname";

type Details = Pick<Verdict, "hostname" | "displayHostname" | "registrableDomain" | "brand" | "reasons"> & {
  address: AddressPart[];
};
type Action = "show" | "back" | "continue";

const byId = (id: string) => document.getElementById(id)!;
const backButton = byId("back") as HTMLButtonElement;
const continueButton = byId("continue") as HTMLButtonElement;
let hasDetails = false;

const MAX_EXTRA_REASONS = 4;

const PART_LABEL: Record<AddressPart["kind"], string> = { bait: "Bait", extra: "Extra words", site: "Real site" };
const PART_CLASS: Record<AddressPart["kind"], string> = { bait: "bait", extra: "extra", site: "real" };

function send(action: Action): Promise<unknown> {
  return chrome.runtime.sendMessage({ type: "warning-action", action });
}

function show(...ids: string[]): void {
  for (const id of ids) byId(id).hidden = false;
}

function hide(...ids: string[]): void {
  for (const id of ids) byId(id).hidden = true;
}

function span(className: string, ...children: (Node | string)[]): HTMLElement {
  const node = document.createElement("span");
  node.className = className;
  node.append(...children);
  return node;
}

/** Shows which part of the address is bait and which part is the site that opens. */
function renderAddress(parts: AddressPart[]): void {
  byId("address").replaceChildren(...parts.map((part) => span(
    `ltw-seg ltw-seg--${PART_CLASS[part.kind]}`,
    span("ltw-seg-text", part.text),
    span("ltw-seg-tag", PART_LABEL[part.kind]),
  )));
  if (parts.length > 1) byId("address-label").textContent = "Read the address from the right";
}

function render(details: Details): void {
  const site = details.registrableDomain || details.hostname;
  byId("heading").replaceChildren("This link opens ", span("ltw-h1-site", site), details.brand ? `, not ${details.brand}` : "");

  const [mainReason, ...otherReasons] = details.reasons;
  byId("lead").textContent = mainReason?.message ?? "LookTwice stopped this link because the address looks risky.";

  renderAddress(details.address);
  renderHostname(byId("hostname"), details.hostname);
  const display = byId("display");
  display.hidden = details.displayHostname === details.hostname;
  renderHostname(display, `Shown as: ${details.displayHostname}`);

  byId("reasons").replaceChildren(...otherReasons.slice(0, MAX_EXTRA_REASONS).map((reason) => {
    const item = document.createElement("li");
    item.textContent = reason.message;
    return item;
  }));
  byId("more").hidden = otherReasons.length === 0;

  show("severity", "destination", "advice", "continue", "once");
  backButton.focus();
}

/** Shown when the warning expired, was already used, or was opened by copying its address. */
function renderUnavailable(): void {
  hasDetails = false;
  continueButton.hidden = true;
  byId("card").classList.add("ltw-unavailable");
  byId("severity").textContent = "No longer available";
  byId("heading").textContent = "This warning is no longer available";
  byId("lead").textContent = "No website was opened from this warning. That doesn't mean the link is safe. Go back or open the game's official site directly.";
  show("severity");
  hide("destination", "more", "advice", "once");
}

async function choose(action: "back" | "continue"): Promise<void> {
  backButton.disabled = continueButton.disabled = true;
  try {
    if (hasDetails && await send(action) === true) return;
  } catch {
    // Fall through to a safe exit.
  }
  if (action === "back") {
    if (history.length > 1) history.back();
    else location.replace("about:blank");
  } else {
    renderUnavailable();
  }
  backButton.disabled = continueButton.disabled = false;
}

backButton.addEventListener("click", () => { void choose("back"); });
continueButton.addEventListener("click", (event) => {
  if (event.isTrusted && hasDetails) void choose("continue");
});

async function start(): Promise<void> {
  try {
    const details = await send("show") as Details | null;
    if (!details?.hostname) return renderUnavailable();
    hasDetails = true;
    render(details);
  } catch {
    renderUnavailable();
  }
}

void start();
