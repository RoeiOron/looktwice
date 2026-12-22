# Demo links

Sample links for trying LookTwice. Every address uses the reserved `.test` ending, so none of them leads to a real website. If a link does open, Chrome shows a "This site can't be reached" page.

Load the extension as described in the [README](../README.md#develop), then reload this page.

## Safe: no badge

| Link | Why |
|---|---|
| [Clan forum](https://clan-forum.test/) | No brand name or bait words |
| [Patch notes](https://news.example.test/patch-notes) | Ordinary subdomain and path |

## Medium risk: "LookTwice: Suspicious"

These links get a badge and open normally.

| Link | Why |
|---|---|
| [Roblox login](https://roblex.test/) | One letter away from `roblox` |
| [Steam Community](https://steamcommunity.test/) | Official name on a different ending |
| [Fortnite club](https://fortnite-club.test/) | Official name plus an extra word |

## High risk: "LookTwice: High risk"

These links get a badge, and clicking one opens the warning page first.

| Link | Why |
|---|---|
| [Roblox rewards](https://roblox.com.rewards.example.test/) | Starts with `roblox.com`, but the real site is `example.test` |
| [Discord](https://d1sc0rd.test/) | Digits in place of letters |
| [Discord invite](https://discord.com@example.test/) | Text before `@` poses as the site |
| [Discord Nitro](https://discord-nitro.test/) | Brand name combined with a bait word |

## What to check

1. Medium- and high-risk links have a badge, and safe links don't. Hover over a badge to see the main reason.
2. Click a high-risk link. The warning page opens instead of the destination.
3. **Go back** returns to this page.
4. **Continue anyway** opens that link once. The next click on it shows the warning again.

LookTwice is rule-based and covers link clicks on regular web pages only. See [Known gaps](../README.md#known-gaps).
