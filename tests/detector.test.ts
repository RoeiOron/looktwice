import { describe, expect, it } from "vitest";
import {
  decodePunycode,
  defaultConfig,
  detect,
  editDistance,
  hasMixedScripts,
  levelFor,
  parseTarget,
  skeleton,
  type RiskLevel,
} from "../src/detector";

describe("building blocks", () => {
  it("decodes punycode", () => {
    expect(decodePunycode("mnchen-3ya")).toBe("münchen");
    expect(decodePunycode("80ak6aa92e")).toBe("аррӏе"); // Cyrillic "apple" lookalike
  });

  it("computes edit distance with transpositions", () => {
    expect(editDistance("steam", "steam")).toBe(0);
    expect(editDistance("steam", "stema")).toBe(1);
    expect(editDistance("roblox", "rob1ox")).toBe(1);
    expect(editDistance("discord", "dicsord")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
  });

  it("maps lookalike characters to the same skeleton", () => {
    expect(skeleton("dіscоrd")).toBe(skeleton("discord")); // Cyrillic і, о
    expect(skeleton("d1sc0rd")).toBe(skeleton("discord"));
    expect(skeleton("steamcornmunity")).toBe(skeleton("steamcommunity"));
    expect(skeleton("rοblοx")).toBe(skeleton("roblox")); // Greek ο
  });

  it("spots mixed alphabets", () => {
    expect(hasMixedScripts("rоblox")).toBe(true);
    expect(hasMixedScripts("roblox")).toBe(false);
    expect(hasMixedScripts("пример")).toBe(false);
  });

  it("parses URLs and bare hostnames", () => {
    expect(parseTarget("https://steamcommunity.com.evil.xyz/login")).toMatchObject({
      registrableDomain: "evil.xyz",
      subdomain: "steamcommunity.com",
      label: "evil",
    });
    expect(parseTarget("Steamcommunity.COM.")?.hostname).toBe("steamcommunity.com");
    expect(parseTarget("http://xn--rblox-jye.com")?.unicodeHostname).toBe("rоblox.com");
    expect(parseTarget("chrome://extensions")).toBeNull();
    expect(parseTarget("")).toBeNull();
  });

  it("maps scores to levels", () => {
    expect(levelFor(0)).toBe("safe");
    expect(levelFor(15)).toBe("low");
    expect(levelFor(40)).toBe("medium");
    expect(levelFor(70)).toBe("high");
  });
});

// [input, expected level, a reason code that must be present]
const cases: [string, RiskLevel, string?][] = [
  // Official domains and their subdomains
  ["https://steamcommunity.com/tradeoffer/new/?partner=1", "safe", "official"],
  ["store.steampowered.com", "safe", "official"],
  ["https://www.roblox.com/games/123", "safe", "official"],
  ["https://discord.gg/abc123", "safe", "official"],
  ["https://discord.gift/xyz", "safe", "official"],
  ["https://store.epicgames.com/free-games", "safe", "official"],
  ["https://us.battle.net/login", "safe", "official"],
  ["https://help.steampowered.com/", "safe", "official"],

  // Ordinary non-gaming sites stay quiet
  ["https://github.com/microsoft/vscode", "safe"],
  ["https://en.wikipedia.org/wiki/Steam_engine", "safe"],
  ["https://www.freecodecamp.org", "safe"],
  ["https://www.bbc.co.uk/news", "safe"],

  // Typosquats
  ["https://steamcommunlty.com/id/xyz", "high", "homoglyph"], // l for i
  ["https://stearncommunity.com", "high", "homoglyph"],
  ["https://steamcommnuity.com", "medium", "typosquat"],
  ["https://robiox.com", "high", "homoglyph"],
  ["https://roblex.com", "medium", "typosquat"],
  ["https://dicsord.com", "medium", "typosquat"],
  ["https://epicgarnes.com", "high", "homoglyph"],

  // Homoglyphs / IDN
  ["https://xn--rblox-jye.com", "high", "mixed-scripts"], // rоblox with Cyrillic о
  ["https://d1sc0rd.com", "high", "homoglyph"],
  ["https://steamc0mmunity.com", "high", "homoglyph"],

  // Brand on another TLD
  ["https://steamcommunity.ru/login", "high", "other-tld"],
  ["https://roblox.xyz", "high", "other-tld"],

  // Subdomain tricks
  ["https://steamcommunity.com.evil.xyz/login", "high", "subdomain-impersonation"],
  ["https://steamcommunity.com-trade.ru", "high", "subdomain-impersonation"],
  ["https://login.roblox.com.secure-verify.top", "high", "subdomain-impersonation"],
  ["https://discord.free-gifts.site", "high", "subdomain-brand"], // v0.3: real brand spelling in a subdomain is a brand mention,

  // Combosquats and lure words
  ["https://discord-nitro.gift", "high", "brand-combo"],
  ["https://free-robux.xyz", "high", "brand-name"],
  ["https://steamcommunitygift.com", "medium", "brand-combo"],
  ["https://robloxden.com", "low", "brand-combo"], // fan sites stay below the warning line,
  ["https://roblox-rewards.club/claim", "high", "brand-combo"],
  ["https://csgo-skins-giveaway.top", "high", "brand-name"],
  ["https://freeskins.live", "medium", "lure-keyword"],

  // Misc
  ["http://185.244.25.10/steam/login", "medium", "ip-address"],
];

describe("detect()", () => {
  it.each(cases)("%s -> %s", (input, level, code) => {
    const v = detect(input);
    expect(v.level, JSON.stringify(v.reasons)).toBe(level);
    if (code) expect(v.reasons.map((r) => r.code)).toContain(code);
  });

  it("names the brand being imitated", () => {
    expect(detect("https://stearncommunity.com").brand).toBe("Steam");
    expect(detect("https://xn--rblox-jye.com").brand).toBe("Roblox");
  });

  it("shows the real (punycode) address in the reason", () => {
    const v = detect("https://xn--rblox-jye.com");
    expect(v.displayHostname).toBe("rоblox.com");
    expect(v.reasons.some((r) => r.message.includes("xn--rblox-jye.com"))).toBe(true);
  });

  it("caps the score at 100", () => {
    expect(detect("https://login.steamcommunity.com.free-skins-giveaway-claim.xyz").score).toBe(100);
  });

  it("respects the allowlist, including subdomains", () => {
    expect(detect("https://roblox-rewards.club", { allowlist: ["roblox-rewards.club"] }).level).toBe("safe");
    expect(detect("https://a.b.roblox-rewards.club", { allowlist: ["roblox-rewards.club"] }).reasons[0]?.code).toBe("allowlisted");
  });

  it("flags blocklisted domains with a custom config", () => {
    const config = { ...defaultConfig, blocklist: ["totally-normal.com"] };
    const v = detect("https://shop.totally-normal.com", { config });
    expect(v.level).toBe("high");
    expect(v.reasons[0]?.code).toBe("blocklisted");
  });

  it("ignores non-web URLs", () => {
    expect(detect("chrome://settings").reasons[0]?.code).toBe("not-web");
    expect(detect("mailto:a@b.com").level).toBe("safe");
  });
});
