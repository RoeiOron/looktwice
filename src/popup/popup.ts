/**
 * Toolbar popup: the current page's verdict, and the trusted-sites list.
 *
 * Trusting a flagged site takes two steps and states its scope (the site and all
 * its subdomains). popup.html?url=… previews any address, for screenshots and testing.
 */

import { detect, type RiskLevel, type Verdict } from "../detector";
import { addToAllowlist, getAllowlist, removeFromAllowlist } from "../shared/allowlist";

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const LEVEL_LABEL: Record<RiskLevel, string> = {
  safe: "Looks safe",
  low: "Probably fine",
  medium: "Suspicious",
  high: "Likely phishing",
};

let currentUrl = "";

function element(tag: string, text: string): HTMLElement {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

async function render(): Promise<void> {
  const allowlist = await getAllowlist();
  renderVerdict(detect(currentUrl, { allowlist }), allowlist);
  renderTrustedSites(allowlist);
}

function renderVerdict(verdict: Verdict, allowlist: string[]): void {
  byId("verdict").dataset.level = verdict.level;
  byId("level").textContent = LEVEL_LABEL[verdict.level];
  byId("score").textContent = verdict.hostname ? `risk ${verdict.score}/100` : "";
  byId("host").textContent = verdict.displayHostname || "This page isn't a website";
  byId("reasons").replaceChildren(...verdict.reasons.map((reason) => element("li", reason.message)));
  renderTrustControls(verdict, allowlist);
}

function renderTrustControls(verdict: Verdict, allowlist: string[]): void {
  const trustButton = byId<HTMLButtonElement>("toggle-trust");
  const confirmButton = byId<HTMLButtonElement>("confirm-trust");
  const cancelButton = byId<HTMLButtonElement>("cancel-trust");
  const note = byId("trust-note");

  const site = verdict.registrableDomain;
  const trusted = allowlist.includes(site);
  const risky = verdict.level === "medium" || verdict.level === "high";

  // Nothing to override on safe or low-risk pages, unless the site is already trusted.
  trustButton.hidden = !site || (!trusted && !risky);
  confirmButton.hidden = cancelButton.hidden = note.hidden = true;
  trustButton.textContent = trusted ? `Stop trusting ${site}` : `Trust ${site}…`;

  trustButton.onclick = async () => {
    if (trusted) {
      await removeFromAllowlist(site);
      await render();
      return;
    }
    // Step 1 of 2: explain the scope and ask for confirmation.
    trustButton.hidden = true;
    note.textContent = `LookTwice will stop warning about ${site} and every subdomain of it, on all pages, until you remove it below.`;
    confirmButton.textContent = `Yes, trust ${site}`;
    note.hidden = confirmButton.hidden = cancelButton.hidden = false;
    cancelButton.focus();
  };

  confirmButton.onclick = async () => {
    await addToAllowlist(site);
    await render();
  };

  cancelButton.onclick = () => renderVerdict(verdict, allowlist);
}

function renderTrustedSites(list: string[]): void {
  byId("empty").hidden = list.length > 0;
  byId("allowlist").replaceChildren(...list.map((domain) => {
    const row = element("li", domain);
    const removeButton = element("button", "Remove") as HTMLButtonElement;
    removeButton.type = "button";
    removeButton.onclick = async () => {
      await removeFromAllowlist(domain);
      await render();
    };
    row.append(removeButton);
    return row;
  }));
}

async function start(): Promise<void> {
  const preview = new URLSearchParams(location.search).get("url");
  if (preview) {
    currentUrl = preview;
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentUrl = tab?.url ?? "";
  }
  await render();
}

void start();
