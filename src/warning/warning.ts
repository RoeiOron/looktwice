/**
 * The full-page warning shown before a high-risk link opens.
 *
 * The page asks the service worker for the details ("show") and sends the user's
 * choice ("back" or "continue"). It never sees the destination URL itself, only
 * the parts needed to explain the risk.
 */

import type { Verdict } from "../detector";

type Details = Pick<Verdict, "hostname" | "displayHostname" | "registrableDomain" | "brand" | "reasons">;
type Action = "show" | "back" | "continue";

const byId = (id: string) => document.getElementById(id)!;
const backButton = byId("back") as HTMLButtonElement;
const continueButton = byId("continue") as HTMLButtonElement;
let hasDetails = false;

const MAX_EXTRA_REASONS = 4;

function send(action: Action): Promise<unknown> {
  return chrome.runtime.sendMessage({ type: "warning-action", action });
}

function show(...ids: string[]): void {
  for (const id of ids) byId(id).hidden = false;
}

function hide(...ids: string[]): void {
  for (const id of ids) byId(id).hidden = true;
}

/** Writes a hostname with line-break opportunities after each dot. */
function renderHostname(element: HTMLElement, name: string): void {
  const parts = name.split(".");
  const nodes: Node[] = [];
  parts.forEach((part, index) => {
    const isLast = index === parts.length - 1;
    nodes.push(document.createTextNode(isLast ? part : `${part}.`));
    if (!isLast) nodes.push(document.createElement("wbr"));
  });
  element.replaceChildren(...nodes);
}

function render(details: Details): void {
  const site = details.registrableDomain || details.hostname;
  byId("heading").textContent = details.brand
    ? `This link opens ${site}, not ${details.brand}`
    : `This link opens ${site}`;

  const [mainReason, ...otherReasons] = details.reasons;
  byId("lead").textContent = mainReason?.message ?? "LookTwice stopped this link because the address looks risky.";

  renderHostname(byId("site"), site);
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
  byId("heading").textContent = "This warning is no longer available";
  byId("lead").textContent = "No website was opened from this warning. Go back or open the game's official site directly.";
  hide("severity", "destination", "more", "advice", "once");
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
