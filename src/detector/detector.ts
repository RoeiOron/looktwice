/**
 * Link risk scoring.
 *
 *   detect("https://steamcommunity.com.evil.xyz/login")
 *   // → { level: "high", score: 80, reasons: [...] }
 *
 * Trusted and official hosts return early as safe. Every other host runs through
 * a fixed sequence of checks; each finding adds a weighted reason (see POINTS).
 * The capped sum maps to a risk level.
 *
 * Pure string logic: no browser or network APIs, so it is unit-tested directly.
 */

import officialData from "../data/official-domains.json";
import blocklistData from "../data/blocklist.json";
import heuristicsData from "../data/heuristics.json";
import { editDistance } from "./levenshtein";
import { hasMixedScripts, hasNonAscii, skeleton } from "./homoglyph";
import { isSameOrSubdomain, parseTarget, type ParsedTarget } from "./normalize";

// ─── Types ───────────────────────────────────────────────────────────────────

export type RiskLevel = "safe" | "low" | "medium" | "high";

export interface Reason {
  code: ReasonCode;
  message: string; // user-facing explanation
  weight: number; // points added to the score
}

export type ReasonCode =
  | "not-web" // not an http(s) URL
  | "official"
  | "allowlisted" // trusted by the user
  | "blocklisted"
  | "ip-address"
  | "non-ascii"
  | "mixed-scripts" // e.g. Latin + Cyrillic in one label
  | "homoglyph" // visually identical to an official name
  | "typosquat"
  | "other-tld" // official name, different suffix
  | "brand-combo" // official name plus extra words
  | "brand-name" // brand keyword in an unrelated domain
  | "subdomain-impersonation"
  | "subdomain-brand"
  | "suspicious-tld"
  | "lure-keyword"
  | "lure-path"
  | "deep-subdomain"
  | "many-hyphens"
  | "brand-bait" // brand + lure keyword
  | "item-bait" // in-game item + lure keyword
  | "brand-number" // brand followed by a number
  | "userinfo-trick"; // "brand.com@other.site"

export interface Verdict {
  hostname: string; // ASCII (punycode) form
  displayHostname: string; // Unicode form
  registrableDomain: string; // eTLD+1, e.g. "evil.xyz"
  score: number; // 0–100
  level: RiskLevel;
  reasons: Reason[]; // highest weight first
  brand?: string; // brand owned (official) or imitated (lookalike)
}

/** Data the detector scores against; defaults come from src/data/. */
export interface DetectorConfig {
  official: Record<string, string[]>; // brand → official domains
  blocklist: string[];
  brands: string[];
  lureKeywords: string[];
  suspiciousTlds: string[];
  distinctiveBrands: string[]; // made-up names, so finding one inside another word is no accident
  gameItems: string[]; // in-game items and currencies scams promise
  ordinaryWords: string[]; // real words that sit one typo away from an official name
}

export interface DetectOptions {
  allowlist?: string[]; // user-trusted domains ("Trusted sites" in the popup)
  config?: DetectorConfig; // override for tests
}

export const defaultConfig: DetectorConfig = {
  official: officialData,
  blocklist: blocklistData.domains,
  brands: heuristicsData.brands,
  lureKeywords: heuristicsData.lureKeywords,
  suspiciousTlds: heuristicsData.suspiciousTlds,
  distinctiveBrands: heuristicsData.distinctiveBrands,
  gameItems: heuristicsData.gameItems,
  ordinaryWords: heuristicsData.ordinaryWords,
};

// ─── Points and levels ───────────────────────────────────────────────────────

/** Points per finding. All tuning happens here. */
const POINTS = {
  blocklisted: 100,
  textBeforeAtNamesBrand: 70, // discord.com@evil.test
  textBeforeAt: 30, // anything@evil.test
  ipAddress: 30,
  nonEnglishLetters: 20,
  mixedAlphabets: 30,
  looksIdentical: 70, // d1sc0rd, stearncommunity ("rn" looks like "m")
  oneLetterTypo: 60, // roblex
  twoLetterTypo: 50, // long names, or the same letters rearranged: rolobx
  officialNameOtherEnding: 55, // steamcommunity.ru
  officialNamePlusWords: 50, // discord-nitro
  officialNameInsideLongerName: 35, // robloxden: often a fan site, so kept low
  brandWord: 40, // free-robux
  misspelledBrandWord: 45, // staem-login, st3am-login
  brandInsideWord: 15, // steamdb
  distinctiveBrandInside: 35, // pubgmap: often a fan site, so not enough alone
  officialDomainInFront: 65, // steamcommunity.com.evil.xyz
  lookalikeInFront: 55, // r0blox.evil.test, rolobx.evil.test
  brandInFront: 30, // roblox.fandom.com: fan sites do this too
  manySubdomains: 10,
  cheapEnding: 15,
  baitWordEach: 10,
  baitWordMax: 30,
  pathWordEach: 5,
  pathWordMax: 15,
  manyHyphens: 10,
  brandPlusBait: 10,
  itemPlusBait: 20, // freenitro
  brandPlusNumber: 10, // pubgmobile927
};

export const THRESHOLDS = { low: 15, medium: 40, high: 70 } as const;

export function levelFor(score: number): RiskLevel {
  if (score >= THRESHOLDS.high) return "high";
  if (score >= THRESHOLDS.medium) return "medium";
  if (score >= THRESHOLDS.low) return "low";
  return "safe";
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export function detect(input: string, options: DetectOptions = {}): Verdict {
  const config = options.config ?? defaultConfig;
  const target = parseTarget(input);

  if (!target) {
    return {
      hostname: "",
      displayHostname: "",
      registrableDomain: "",
      score: 0,
      level: "safe",
      reasons: [{ code: "not-web", message: "Not a web address", weight: 0 }],
    };
  }

  const names = {
    hostname: target.hostname,
    displayHostname: target.unicodeHostname,
    registrableDomain: target.registrableDomain,
  };

  // Trusted and official hosts (including their subdomains) short-circuit as safe.
  const trusted = (options.allowlist ?? []).find((site) => isSameOrSubdomain(target.hostname, site.toLowerCase()));
  if (trusted) {
    const reason: Reason = { code: "allowlisted", message: `You allowed ${trusted}`, weight: 0 };
    return { ...names, score: 0, level: "safe", reasons: [reason] };
  }

  const officialNames = officialNamesFrom(config);
  const official = officialNames.find((entry) => isSameOrSubdomain(target.hostname, entry.domain));
  if (official) {
    const reason: Reason = { code: "official", message: `Official ${official.brand} domain`, weight: 0 };
    return { ...names, score: 0, level: "safe", reasons: [reason], brand: official.brand };
  }

  // Order matters: the brand+bait and path checks depend on earlier findings.
  const found: Findings = { reasons: [] };
  checkBlocklist(target, config, found);
  checkTextBeforeAt(target, officialNames, config, found);
  checkIpAddress(target, found);
  checkLetters(target, found);
  checkLookalikeName(target, officialNames, config, found);
  checkSubdomain(target, officialNames, config, found);
  checkCheapEnding(target, config, found);
  checkBaitWords(target, config, found);
  checkHyphens(target, found);
  checkBrandPlusBait(target, config, found);
  checkItemPlusBait(target, config, found);
  checkBrandPlusNumber(target, config, found);
  checkPath(target, config, found);

  const score = Math.min(100, totalPoints(found));
  found.reasons.sort((a, b) => b.weight - a.weight);

  return { ...names, score, level: levelFor(score), reasons: found.reasons, brand: found.brand };
}

// ─── Shared helpers ──────────────────────────────────────────────────────────

interface Findings {
  reasons: Reason[];
  brand?: string; // imitated brand, if identified
}

function add(found: Findings, code: ReasonCode, weight: number, message: string): void {
  found.reasons.push({ code, weight, message });
}

function totalPoints(found: Findings): number {
  return found.reasons.reduce((sum, reason) => sum + reason.weight, 0);
}

/** Sets the imitated brand unless an earlier check already did. */
function suspectBrand(found: Findings, brand: string | undefined): void {
  if (found.brand === undefined) found.brand = brand;
}

export interface OfficialName {
  domain: string; // "steamcommunity.com"
  brand: string; // "Steam"
  label: string; // "steamcommunity"; "battlenet" for battle.net
  spansSuffix: boolean; // label includes the suffix, because the name alone is an ordinary word
  skel: string; // homoglyph skeleton of label
}

// Built once per config object.
let preparedFor: DetectorConfig | null = null;
let prepared: OfficialName[] = [];

export function officialNamesFrom(config: DetectorConfig): OfficialName[] {
  if (preparedFor === config) return prepared;
  prepared = [];
  for (const [brand, domains] of Object.entries(config.official)) {
    for (const domain of domains) {
      const name = domain.slice(0, domain.indexOf("."));
      const spansSuffix = config.ordinaryWords.includes(name);
      const label = spansSuffix ? domain.replaceAll(".", "") : name;
      prepared.push({ domain, brand, label, spansSuffix, skel: skeleton(label) });
    }
  }
  preparedFor = config;
  return prepared;
}

/** Letter-only words: "free-robux2" → ["free", "robux"]. */
function wordsIn(text: string): string[] {
  return text.split(/[^\p{L}]+/u).filter((word) => word !== "");
}

/** Pieces between dots and hyphens, digits kept: "st3am-login" → ["st3am", "login"]. */
function piecesOf(text: string): string[] {
  return text.split(/[.\-_]+/).filter((piece) => piece !== "");
}

/**
 * True when `domain` occurs in `host` on label boundaries, followed by "." or "-".
 * Matches "steamcommunity.com" in "steamcommunity.com.evil.xyz";
 * does not match "ea.com" in "idea.com.evil.xyz".
 */
function containsDomain(host: string, domain: string): boolean {
  let at = host.indexOf(domain);
  while (at !== -1) {
    const before = at === 0 ? "." : host[at - 1];
    const after = host[at + domain.length];
    const startsCleanly = before === "." || before === "-";
    const endsCleanly = after === "." || after === "-";
    if (startsCleanly && endsCleanly) return true;
    at = host.indexOf(domain, at + 1);
  }
  return false;
}

// ─── Checks ──────────────────────────────────────────────────────────────────

function checkBlocklist(target: ParsedTarget, config: DetectorConfig, found: Findings): void {
  const listed = config.blocklist.some((site) => isSameOrSubdomain(target.hostname, site.toLowerCase()));
  if (listed) add(found, "blocklisted", POINTS.blocklisted, "Domain is on the LookTwice blocklist");
}

/** "https://discord.com@evil.test/" opens evil.test: the part before "@" is userinfo. */
function checkTextBeforeAt(target: ParsedTarget, officialNames: OfficialName[], config: DetectorConfig, found: Findings): void {
  const before = target.userinfo;
  if (!before) return;

  const words = wordsIn(before);
  const named = officialNames.find((entry) => before.includes(entry.domain) || words.includes(entry.label));
  const brandWord = config.brands.find((brand) => words.includes(brand));

  if (named || brandWord) {
    suspectBrand(found, named?.brand);
    add(found, "userinfo-trick", POINTS.textBeforeAtNamesBrand,
      `The text before "@" (${before}) is not the site. This link opens ${target.registrableDomain}`);
  } else {
    add(found, "userinfo-trick", POINTS.textBeforeAt,
      `The address hides extra text before "@". This link opens ${target.registrableDomain}`);
  }
}

function checkIpAddress(target: ParsedTarget, found: Findings): void {
  if (target.isIp) add(found, "ip-address", POINTS.ipAddress, "Link points to a raw IP address instead of a domain name");
}

/** IDN hosts, and labels that mix scripts. */
function checkLetters(target: ParsedTarget, found: Findings): void {
  if (!hasNonAscii(target.unicodeHostname)) return;
  add(found, "non-ascii", POINTS.nonEnglishLetters, `Uses non-English characters (real address: ${target.hostname})`);

  const parts = target.unicodeHostname.split(".");
  if (parts.some(hasMixedScripts)) {
    add(found, "mixed-scripts", POINTS.mixedAlphabets, "Mixes alphabets in one name, a common way to fake a familiar domain");
  }
}

interface NameMatch {
  code: ReasonCode;
  weight: number;
  official: OfficialName;
}

/**
 * Compares the registrable label ("evil" in evil.xyz) and each word in it against
 * official names. Falls back to brand keywords ("free-robux") when nothing matches.
 */
function checkLookalikeName(target: ParsedTarget, officialNames: OfficialName[], config: DetectorConfig, found: Findings): void {
  if (target.isIp) return;

  const matches: NameMatch[] = [];
  const wholeName = closestOfficialName(target.label, true, officialNames, config);
  if (wholeName) matches.push(wholeName);
  // "batle.net" only resembles "battle.net" when the suffix is part of the comparison.
  if (!config.ordinaryWords.includes(target.label)) {
    const withSuffix = target.registrableDomain.replaceAll(".", "");
    const spanning = officialNames.filter((entry) => entry.spansSuffix);
    const suffixMatch = closestOfficialName(withSuffix, false, spanning, config);
    if (suffixMatch) matches.push(suffixMatch);
  }
  for (const word of new Set([...wordsIn(target.label), ...piecesOf(target.label)])) {
    if (word === target.label) continue;
    const wordMatch = closestOfficialName(word, false, officialNames, config);
    if (wordMatch) matches.push(wordMatch);
  }

  const best = strongest(matches);
  if (best?.code === "other-tld" && target.onSharedHost) {
    // "roblox.github.io" is as likely a fan project as "roblox.fandom.com".
    suspectBrand(found, best.official.brand);
    add(found, "subdomain-brand", POINTS.brandInFront, `Puts the brand "${target.label}" on shared hosting (${target.publicSuffix})`);
    return;
  }
  if (best) {
    // A direct name match is the strongest brand signal, so it overrides earlier guesses.
    found.brand = best.official.brand;
    add(found, best.code, best.weight, describeMatch(best));
    return;
  }

  const words = wordsIn(target.label.toLowerCase());
  const brandWord = config.brands.find((brand) => words.includes(brand));
  if (brandWord) {
    add(found, "brand-name", POINTS.brandWord, `Uses the gaming brand "${brandWord}" in a non-official domain`);
    return;
  }
  const misspelled = misspelledBrandIn(target.label, config);
  if (misspelled) {
    add(found, "typosquat", POINTS.misspelledBrandWord, `Misspelling of the gaming brand "${misspelled}"`);
    return;
  }
  const distinctive = distinctiveBrandIn(target.label, config);
  if (distinctive) {
    add(found, "brand-name", POINTS.distinctiveBrandInside, `Contains the gaming brand "${distinctive}"`);
    return;
  }
  const brandInside = config.brands.find((brand) => brand.length >= 5 && target.label.includes(brand));
  if (brandInside) add(found, "brand-name", POINTS.brandInsideWord, `Contains the gaming brand "${brandInside}"`);
}

/** Best official-name match for a label (isWholeName) or a word within it. */
function closestOfficialName(
  name: string, isWholeName: boolean, officialNames: OfficialName[], config: DetectorConfig,
): NameMatch | null {
  const skel = skeleton(name);
  const matches: NameMatch[] = [];

  for (const official of officialNames) {
    // Official name on a non-official domain.
    if (name === official.label) {
      if (official.label.length >= 4) {
        matches.push(isWholeName
          ? { code: "other-tld", weight: POINTS.officialNameOtherEnding, official }
          : { code: "brand-combo", weight: POINTS.officialNamePlusWords, official });
      }
      continue;
    }

    // Same skeleton: "d1sc0rd", "stearncommunity".
    if (official.label.length >= 4 && skel === official.skel) {
      matches.push({ code: "homoglyph", weight: POINTS.looksIdentical, official });
      continue;
    }

    const typo = typoWeight(name, official, config);
    if (typo > 0) {
      matches.push({ code: "typosquat", weight: typo, official });
    } else if (isWholeName && official.label.length >= 6 && skel.includes(official.skel)) {
      matches.push({ code: "brand-combo", weight: POINTS.officialNameInsideLongerName, official });
    }
  }
  return strongest(matches);
}

/** Points for `name` being a misspelling of an official name, or 0 if it isn't one. */
export function typoWeight(name: string, official: OfficialName, config: DetectorConfig): number {
  if (official.label.length < 6 || config.ordinaryWords.includes(name)) return 0;

  if (Math.abs(name.length - official.label.length) > 3) return 0; // too different to be a typo

  const skel = skeleton(name);
  // Typosquats keep the first letter; without this, "arena" is a typo of "garena".
  if (skel[0] !== official.skel[0]) return 0;
  const typos = editDistance(skel, official.skel);
  if (typos === 1) return POINTS.oneLetterTypo;
  // Distance 2 only for long names; shorter ones collide with real sites
  // ("steamcharts" vs "steamgames").
  if (typos === 2 && official.label.length >= 12) return POINTS.twoLetterTypo;
  if (official.label.length >= 6 && isRearranged(skel, official.skel)) return POINTS.twoLetterTypo;
  return 0;
}

/** The brand keyword that a piece of `text` misspells, if any. */
export function misspelledBrandIn(text: string, config: DetectorConfig): string | undefined {
  const pieces = piecesOf(text.toLowerCase());
  return config.brands.find((brand) => pieces.some((piece) => misspellsBrand(piece, brand, config)));
}

/**
 * Stricter than typoWeight, because brand keywords are short: "stream" and "team"
 * are both one letter from "steam". Only long keywords accept any one-letter typo.
 */
function misspellsBrand(word: string, brand: string, config: DetectorConfig): boolean {
  if (word === brand || brand.length < 5 || config.ordinaryWords.includes(word)) return false;
  const skel = skeleton(word);
  const brandSkel = skeleton(brand);
  if (skel === brandSkel) return true; // st3am
  const isOneTypo = Math.abs(skel.length - brandSkel.length) <= 1 && editDistance(skel, brandSkel) === 1;
  if (!isOneTypo) return false;
  if (isRearranged(word, brand)) return true; // staem
  return brand.length >= 8 && skel[0] === brandSkel[0]; // rockstr
}

/** Same letters in another order: "rolobx" vs "roblox". */
function isRearranged(a: string, b: string): boolean {
  if (a === b || a.length !== b.length) return false;
  return [...a].sort().join("") === [...b].sort().join("");
}

/** Highest weight; first wins on ties. */
function strongest(matches: NameMatch[]): NameMatch | null {
  let best: NameMatch | null = null;
  for (const match of matches) {
    if (best === null || match.weight > best.weight) best = match;
  }
  return best;
}

function describeMatch(match: NameMatch): string {
  const real = match.official.domain;
  const brand = match.official.brand;
  switch (match.code) {
    case "homoglyph": return `Looks almost identical to ${real} but is a different site`;
    case "typosquat": return `Misspelling of ${real}`;
    case "other-tld": return `Uses the ${brand} name on a different ending (real site: ${real})`;
    case "brand-combo": return `Adds words to the ${brand} name (real site: ${real})`;
    default: return `Imitates ${real}`;
  }
}

/**
 *   steamcommunity.com.evil.xyz  official domain as a prefix
 *   r0blox.evil.test             lookalike or misspelled label as a prefix
 *   roblox.fandom.com            real brand as a prefix: common on fan sites, so low weight
 */
function checkSubdomain(target: ParsedTarget, officialNames: OfficialName[], config: DetectorConfig, found: Findings): void {
  if (!target.subdomain) return;
  const sub = target.subdomain.toLowerCase();

  // Search the full host so "steamcommunity.com-trade.ru" (eTLD+1: com-trade.ru) matches.
  const host = target.unicodeHostname;
  const domainInFront = officialNames.find((entry) =>
    sub === entry.domain || sub.endsWith(`.${entry.domain}`) || containsDomain(host, entry.domain));

  if (domainInFront) {
    suspectBrand(found, domainInFront.brand);
    add(found, "subdomain-impersonation", POINTS.officialDomainInFront,
      `Starts with "${domainInFront.domain}" but the real site is ${target.registrableDomain}`);
  } else {
    const parts = piecesOf(sub);
    const words = wordsIn(sub);
    const lookalike = officialNames.find((entry) =>
      entry.label.length >= 4 && parts.some((part) =>
        part !== entry.label && (skeleton(part) === entry.skel || typoWeight(part, entry, config) > 0)));
    const misspelled = misspelledBrandIn(sub, config);
    const exactName = officialNames.find((entry) => entry.label.length >= 4 && words.includes(entry.label));
    const brandWord = exactName?.label ?? config.brands.find((brand) => words.includes(brand))
      ?? distinctiveBrandIn(sub, config);

    if (lookalike) {
      suspectBrand(found, lookalike.brand);
      add(found, "subdomain-impersonation", POINTS.lookalikeInFront,
        `Puts a lookalike of "${lookalike.label}" in front of an unrelated site (${target.registrableDomain})`);
    } else if (misspelled) {
      add(found, "subdomain-impersonation", POINTS.lookalikeInFront,
        `Puts a misspelling of "${misspelled}" in front of an unrelated site (${target.registrableDomain})`);
    } else if (brandWord) {
      add(found, "subdomain-brand", POINTS.brandInFront,
        `Puts the brand "${brandWord}" in front of an unrelated site (${target.registrableDomain})`);
    }
  }

  if (sub.split(".").length >= 4) add(found, "deep-subdomain", POINTS.manySubdomains, "Unusually long chain of subdomains");
}

function checkCheapEnding(target: ParsedTarget, config: DetectorConfig, found: Findings): void {
  const ending = target.publicSuffix.split(".").pop() ?? "";
  if (config.suspiciousTlds.includes(ending)) {
    add(found, "suspicious-tld", POINTS.cheapEnding, `Ends in .${ending}, popular with throwaway scam sites`);
  }
}

function distinctiveBrandIn(text: string, config: DetectorConfig): string | undefined {
  return config.distinctiveBrands.find((brand) => text.includes(brand));
}

/** Lure keywords that aren't also brand names. */
function baitWords(config: DetectorConfig): string[] {
  return config.lureKeywords.filter((word) => !config.brands.includes(word));
}

function baitWordsInAddress(target: ParsedTarget, config: DetectorConfig): string[] {
  // Remove brand names first, so "freefire" doesn't count as the bait word "free".
  let address = `${target.subdomain}.${target.label}`.toLowerCase();
  for (const brand of config.distinctiveBrands) {
    if (!config.lureKeywords.includes(brand)) address = address.replaceAll(brand, " ");
  }
  const words = wordsIn(address);
  // Short keywords must match whole words ("gen"); longer ones may be embedded ("freerobux").
  return baitWords(config).filter((bait) => words.includes(bait) || (bait.length >= 4 && address.includes(bait)));
}

/** Drops words already covered by a longer one: "reward, rewards" → "rewards". */
function longestOnly(words: string[]): string[] {
  return words.filter((word) => !words.some((other) => other !== word && other.includes(word)));
}

function checkBaitWords(target: ParsedTarget, config: DetectorConfig, found: Findings): void {
  const inAddress = baitWordsInAddress(target, config);
  if (inAddress.length > 0) {
    const points = Math.min(POINTS.baitWordMax, inAddress.length * POINTS.baitWordEach);
    add(found, "lure-keyword", points, `Bait words in the address: ${longestOnly(inAddress).join(", ")}`);
  }
}

function checkHyphens(target: ParsedTarget, found: Findings): void {
  const hyphens = target.label.split("-").length - 1;
  if (hyphens >= 3) add(found, "many-hyphens", POINTS.manyHyphens, "Many hyphens in the domain name");
}

function mentionsBrand(found: Findings): boolean {
  const brandCodes: ReasonCode[] = [
    "userinfo-trick", "homoglyph", "typosquat", "other-tld", "brand-combo",
    "brand-name", "subdomain-impersonation", "subdomain-brand",
  ];
  return found.reasons.some((reason) => brandCodes.includes(reason.code));
}

/** Brand + lure ("free-robux", "steam-gift"). */
function checkBrandPlusBait(target: ParsedTarget, config: DetectorConfig, found: Findings): void {
  if (mentionsBrand(found) && baitWordsInAddress(target, config).length > 0) {
    add(found, "brand-bait", POINTS.brandPlusBait, "Combines a gaming brand with bait words");
  }
}

/** In-game item + another lure, without a brand name ("freenitro", "gift-nitro"). */
function checkItemPlusBait(target: ParsedTarget, config: DetectorConfig, found: Findings): void {
  if (mentionsBrand(found)) return;
  const bait = baitWordsInAddress(target, config);
  const item = config.gameItems.find((word) => bait.includes(word));
  const other = bait.find((word) => !config.gameItems.includes(word));
  if (item && other) add(found, "item-bait", POINTS.itemPlusBait, `Offers "${item}" together with "${other}"`);
}

/** Throwaway sites are often numbered: "pubgmobile927.net", "freefire55373.example". */
function checkBrandPlusNumber(target: ParsedTarget, config: DetectorConfig, found: Findings): void {
  const address = `${target.subdomain}.${target.label}`;
  if (distinctiveBrandIn(address, config) && /\d{2,}/.test(address)) {
    add(found, "brand-number", POINTS.brandPlusNumber, "Puts a number next to a gaming brand, common for throwaway sites");
  }
}

/**
 * Words after the domain add points only to a raw IP or an address that already earns a warning.
 * Otherwise any article on a fan site ("nintendolife.com/news/free-games") would get one.
 */
function checkPath(target: ParsedTarget, config: DetectorConfig, found: Findings): void {
  if (totalPoints(found) < THRESHOLDS.medium && !target.isIp) return;
  const inAddress = baitWordsInAddress(target, config);
  const candidates = [...baitWords(config), ...config.brands];
  const inPath = candidates.filter((word) => word.length >= 4 && target.path.includes(word) && !inAddress.includes(word));
  if (inPath.length > 0) {
    const points = Math.min(POINTS.pathWordMax, inPath.length * POINTS.pathWordEach);
    add(found, "lure-path", points, `Bait words in the page path: ${inPath.slice(0, 4).join(", ")}`);
  }
}
