/**
 * Splits an address into the parts a person should read differently:
 *
 *   roblox.com.rewards.example.test  →  roblox.com | .rewards. | example.test
 *                                       bait         extra       site
 */

import { defaultConfig, misspelledBrandIn, officialNamesFrom, typoWeight, type DetectorConfig } from "./detector";
import { skeleton } from "./homoglyph";
import { parseTarget } from "./normalize";

export interface AddressPart {
  kind: "bait" | "extra" | "site"; // familiar name, filler, the site that really opens
  text: string;
}

export function splitAddress(input: string, config: DetectorConfig = defaultConfig): AddressPart[] {
  const target = parseTarget(input);
  if (!target) return [];

  const site: AddressPart = { kind: "site", text: target.registrableDomain };
  const prefix = target.hostname.slice(0, target.hostname.length - target.registrableDomain.length);
  const parts: AddressPart[] = [];

  // "discord.com@example.test": everything before "@" is decoration.
  if (target.userinfo) parts.push({ kind: "bait", text: `${target.userinfo}@` });

  const bait = baitIn(prefix, config);
  const at = bait ? prefix.indexOf(bait) : -1;
  if (bait && at !== -1) {
    const before = prefix.slice(0, at);
    const after = prefix.slice(at + bait.length);
    if (before) parts.push({ kind: "extra", text: before });
    parts.push({ kind: "bait", text: bait });
    if (after) parts.push({ kind: "extra", text: after });
  } else if (prefix) {
    parts.push({ kind: "extra", text: prefix });
  }
  return [...parts, site];
}

/** The official domain, or the label that imitates one, inside the text before the real site. */
function baitIn(prefix: string, config: DetectorConfig): string | undefined {
  const officialNames = officialNamesFrom(config);
  const domain = officialNames.find((entry) => `.${prefix}`.includes(`.${entry.domain}.`));
  if (domain) return domain.domain;

  return prefix.split(".").find((label) =>
    config.distinctiveBrands.some((brand) => label.includes(brand))
    || misspelledBrandIn(label, config) !== undefined
    || officialNames.some((entry) => entry.label.length >= 4
      && (skeleton(label) === entry.skel || typoWeight(label, entry, config) > 0)));
}
