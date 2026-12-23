// Labeled regression set (v0.3). Inputs are strings only; nothing is fetched.
// Lookalikes use reserved .test / .invalid / .example names or plain strings.
// "warn" means medium or high (the levels that show a badge); "quiet" means safe or low.

import { describe, expect, it } from "vitest";
import { detect, parseTarget, splitAddress } from "../src/detector";

type Expect = "safe" | "quiet" | "warn" | "high";

function check(input: string, want: Expect, code?: string) {
  const v = detect(input);
  const why = `${input} -> ${v.level} ${v.score} ${JSON.stringify(v.reasons.map((r) => r.code))}`;
  if (want === "safe") expect(v.level, why).toBe("safe");
  if (want === "quiet") expect(["safe", "low"], why).toContain(v.level);
  if (want === "warn") expect(["medium", "high"], why).toContain(v.level);
  if (want === "high") expect(v.level, why).toBe("high");
  if (code) expect(v.reasons.map((r) => r.code), why).toContain(code);
}

const table = (rows: [string, Expect, string?][]) => it.each(rows)("%s -> %s", (i, w, c) => check(i, w, c));

describe("official hosts and their real subdomains", () => {
  table([
    ["https://store.steampowered.com/app/730", "safe", "official"],
    ["https://help.steampowered.com/en/", "safe", "official"],
    ["https://steamcommunity.com/tradeoffer/new/", "safe", "official"],
    ["https://www.roblox.com/home", "safe", "official"],
    ["https://create.roblox.com/docs", "safe", "official"],
    ["https://cdn.discordapp.com/attachments/1/2/a.png", "safe", "official"],
    ["https://discord.gg/invite", "safe", "official"],
    ["https://store.epicgames.com/en-US/free-games", "safe", "official"],
    ["https://eu.battle.net/login", "safe", "official"],
    ["https://www.twitch.tv/directory", "safe", "official"],
  ]);
});

describe("legitimate brand mentions and fan sites stay below the warning line", () => {
  table([
    ["https://roblox.fandom.com/wiki/Robux", "quiet"], // v0.3: was medium
    ["https://minecraft.fandom.com/wiki/Creeper", "quiet"], // v0.3: was medium
    ["https://steamcharts.com/app/730", "quiet"], // v0.3: was medium (2-edit "typo" of steamgames)
    ["https://steamdb.info/app/730/", "quiet"],
    ["https://discordbots.org/", "quiet"],
    ["https://robloxden.com/", "quiet"],
    ["https://www.reddit.com/r/roblox/comments/abc/free_robux_scam_warning/", "safe"],
    ["https://en.wikipedia.org/wiki/Steam_(service)", "safe"],
    ["https://github.com/discord/discord-api-docs", "safe"],
    ["https://www.youtube.com/watch?v=abc", "safe"],
  ]);
});

describe("unrelated sites", () => {
  table([
    ["https://example.com/", "safe"],
    ["https://news.ycombinator.com/", "safe"],
    ["https://www.bbc.co.uk/news", "safe"],
    ["https://docs.example.test/getting-started", "safe"],
    ["https://www.freecodecamp.org/", "quiet"],
  ]);
});

describe("synthetic lookalikes", () => {
  table([
    ["https://steamcommunity.com.example.test/login", "warn", "subdomain-impersonation"],
    ["https://steamcommunity.com-trade.invalid/", "warn", "subdomain-impersonation"],
    ["https://login.roblox.com.verify.example.test/", "warn", "subdomain-impersonation"],
    ["https://stearncommunity.test/", "high", "homoglyph"],
    ["https://d1sc0rd.test/", "high", "homoglyph"],
    ["https://steamcommnuity.test/", "warn", "typosquat"],
    ["https://r0blox.example.test/", "warn", "subdomain-impersonation"],
    ["https://free-robux.test/", "warn", "brand-name"],
    ["https://discord-nitro.invalid/", "warn", "brand-combo"],
    ["https://discord.com@example.test/", "high", "userinfo-trick"], // v0.3: was safe
    ["https://steamcommunity.com%40login@example.test/", "high", "userinfo-trick"],
  ]);

  it("names the real destination in the userinfo reason", () => {
    const v = detect("https://discord.com@example.test/");
    expect(v.hostname).toBe("example.test");
    expect(v.reasons[0]?.message).toContain("example.test");
  });

  it("does not match a brand domain inside a longer label", () => {
    // "idea.com" contains "ea.com" but is not EA.
    expect(detect("https://idea.com.example.test/").reasons.map((r) => r.code)).not.toContain("subdomain-impersonation");
  });
});

describe("URL normalization", () => {
  table([
    ["HTTPS://STORE.STEAMPOWERED.COM/", "safe", "official"], // case
    ["https://steamcommunity.com./id/x", "safe", "official"], // trailing dot
    ["https://steamcommunity.com:8443/", "safe", "official"], // port
    ["steamcommunity.com", "safe", "official"], // bare host
    ["https://ROBLOX.ＣＯＭ/", "safe", "official"], // full-width letters fold to ASCII
    ["https://steamcommunity。com/", "safe", "official"], // ideographic full stop
    ["javascript:alert(1)", "safe", "not-web"],
    ["data:text/html,hi", "safe", "not-web"],
    ["ftp://roblox.com/", "safe", "not-web"],
    ["https://", "safe", "not-web"],
    ["https://exa mple.test/", "safe", "not-web"],
    ["", "safe", "not-web"],
  ]);

  it("reports the normalized hostname", () => {
    expect(parseTarget("https://Steamcommunity.COM.:443/x")?.hostname).toBe("steamcommunity.com");
    expect(parseTarget("https://discord.com@example.test/")?.userinfo).toBe("discord.com");
  });
});

describe("registrable-domain boundaries", () => {
  it.each([
    ["https://a.b.c.example.test/", "example.test"],
    ["https://shop.example.co.uk/", "example.co.uk"],
    ["https://steamcommunity.com.example.test/", "example.test"],
    ["https://steamcommunity.com-trade.invalid/", "com-trade.invalid"],
  ])("%s -> %s", (input, domain) => {
    expect(parseTarget(input)?.registrableDomain).toBe(domain);
  });

  table([
    ["https://steamcommunity.co.uk/", "warn", "other-tld"],
    ["https://notsteamcommunity.test/", "quiet"],
  ]);
});

describe("Unicode and mixed-script names given as strings", () => {
  table([
    ["https://rоblox.test/", "high", "mixed-scripts"], // Cyrillic о
    ["https://ѕteamcommunity.test/", "high", "homoglyph"], // Cyrillic ѕ
    ["https://discоrd.example.test/", "warn", "subdomain-impersonation"], // lookalike as subdomain
    ["https://日本.example/", "quiet", "non-ascii"], // non-Latin name alone is not a warning
    ["https://пример.test/", "quiet"],
  ]);
});

describe("ordinary words near official names", () => {
  table([
    ["https://switch.com/", "safe"], // one letter from twitch
    ["https://discard.com/", "safe"], // discord
    ["https://facet.com/", "safe"], // faceit
    ["https://bottle.com/", "safe"], // battle
    ["https://bottle.net/", "safe"],
    ["https://battle.com/", "safe"],
    ["https://switch.example.test/", "safe"],
    ["https://www.nintendo.co.jp/", "safe", "official"],
    ["https://www.playstation.net/", "safe", "official"],
  ]);
});

describe("Battle.net is still protected", () => {
  table([
    ["https://batle.net/", "warn", "typosquat"],
    ["https://batt1e.net/", "high", "homoglyph"],
    ["https://battle-net.test/", "high", "homoglyph"],
    ["https://battle-net-login.test/", "warn"],
    ["https://battlenet.test/", "warn", "other-tld"],
    ["https://battle.net.example.test/", "warn", "subdomain-impersonation"],
  ]);
});

describe("misspellings in front of another site, and rearranged letters", () => {
  table([
    ["https://rolobx.example.test/", "warn", "subdomain-impersonation"],
    ["https://roblex.example.test/", "warn", "subdomain-impersonation"],
    ["https://rolobx.test/", "warn", "typosquat"],
    // Known limit: the correctly spelled brand is common on community sites, so it stays quiet.
    ["https://roblox.example.test/", "quiet", "subdomain-brand"],
  ]);
});

describe("brands added in v0.3.3", () => {
  table([
    ["https://pubgmobile.com/", "safe", "official"],
    ["https://www.nintendo.de/", "safe", "official"],
    ["https://account.hoyoverse.com/", "safe", "official"],
    ["https://pubg-event.test/", "warn"],
    ["https://hoyovers3.test/", "high", "homoglyph"],
    ["https://free-fire-garena.test/", "warn"],
    // Real sites that sit close to a protected name.
    ["https://www.fortinet.com/", "safe"],
    ["https://www.arena.net/", "safe"],
    ["https://www.gardena.com/", "safe"],
    ["https://smart.com/", "safe"],
    ["https://neon.com/", "safe"],
  ]);
});

describe("shared hosting is judged by the hosted site (v0.4.0)", () => {
  table([
    ["https://free-robux.blogspot.com/", "warn"],
    ["https://event-freefire.duckdns.org/", "warn"],
    ["https://roblox.github.io/", "quiet", "subdomain-brand"], // could be a fan project
    ["https://my-project.github.io/", "safe"],
  ]);

  it("names the hosted site, not the host", () => {
    expect(parseTarget("https://free-robux.duckdns.org/")?.registrableDomain).toBe("free-robux.duckdns.org");
  });
});

describe("glued brand names and item bait (v0.4.0)", () => {
  table([
    ["https://pubgmobile927.test/", "warn", "brand-number"],
    ["https://eventpubg.test/", "warn", "brand-bait"],
    ["https://freenitro.test/", "warn", "item-bait"],
    // Not enough alone: fan sites, and "free" inside "freefire" is not bait.
    ["https://pubgmap.test/", "quiet"],
    ["https://freefirewiki.test/", "quiet"],
    ["https://nitro-coffee.test/", "quiet"],
    ["https://warena.test/", "safe"], // typos keep the first letter
    ["https://ゲームabc.test/", "quiet"], // Japanese + Latin is normal
  ]);
});

describe("misspelled brand words (v0.5.1)", () => {
  table([
    ["https://staem.test/", "warn", "typosquat"], // swapped letters
    ["https://st3am-login.test/", "warn", "typosquat"], // lookalike character
    ["https://orckstar.test/", "warn", "typosquat"],
    ["https://rockstr-login.test/", "warn", "typosquat"],
    ["https://pokemogo.test/", "warn", "typosquat"],
    ["https://d1sc0rd-nitro.test/", "warn", "homoglyph"],
    ["https://dota2-market.test/", "warn", "brand-combo"],
    ["https://staem.example.test/", "warn", "subdomain-impersonation"],
    // Real words one letter from a short brand.
    ["https://stream.test/", "safe"],
    ["https://team.test/", "safe"],
    ["https://stem.test/", "safe"],
    ["https://box.test/", "safe"],
    ["https://rockstor.test/", "safe"],
  ]);
});

describe("page paths and official sites (v0.5.1)", () => {
  table([
    // An article's address must not turn a fan site into a warning.
    ["https://nintendolife.com/news/nintendo-switch-free-games", "quiet"],
    ["https://minecraftshop.com/collections/skins", "safe", "official"],
    ["https://www.garena.kr/", "safe", "official"],
    ["https://www.garena.co.id/", "safe", "official"],
    ["https://pokemongo.com/", "safe", "official"],
  ]);
});

describe("splitAddress() separates bait from the real site", () => {
  it.each([
    ["https://roblox.com.rewards.example.test/", "bait:roblox.com extra:.rewards. site:example.test"],
    ["https://login.steamcommunity.com.example.test/x", "extra:login. bait:steamcommunity.com extra:. site:example.test"],
    ["https://r0blox.example.test/", "bait:r0blox extra:. site:example.test"],
    ["https://discord.com@example.test/", "bait:discord.com@ site:example.test"],
    ["https://staem.example.test/", "bait:staem extra:. site:example.test"],
    ["https://d1sc0rd.test/", "site:d1sc0rd.test"],
    ["https://www.example.test/", "extra:www. site:example.test"],
    ["http://185.244.25.10/steam", "site:185.244.25.10"],
    ["not a url", ""],
  ])("%s", (input, expected) => {
    expect(splitAddress(input).map((part) => `${part.kind}:${part.text}`).join(" ")).toBe(expected);
  });
});
