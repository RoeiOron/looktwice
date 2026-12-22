# LookTwice

A Chrome extension (Manifest V3, TypeScript, no backend) that warns gamers before they open a lookalike phishing link to Steam, Roblox, Discord, Epic, Battle.net and other gaming sites.

| Subdomain trick | Homoglyph (Cyrillic "о") | Official site |
|---|---|---|
| ![](docs/popup-high.png) | ![](docs/popup-homoglyph.png) | ![](docs/popup-safe.png) |

## What it does

LookTwice adds a small text badge ("LookTwice: Suspicious" or "LookTwice: High risk") to medium- and high-risk links on HTTP(S) pages. The badge sits inside the link, or right after it when the link would cut it off. Hover the badge for the top reason; the popup lists all reasons.

A normal click, Enter key or middle/new-tab click on a **high-risk** link opens a LookTwice warning before the destination loads. The warning leads with the site the link really opens and the main reason. **Go back** is focused and primary. **Continue anyway** opens that link once; it does not add the site to the trusted list, and it stops working once the warning expires (10 minutes). Safe, low and medium links navigate normally.

![LookTwice warning for a synthetic link](docs/looktwice-warning.png)

![Badges on synthetic links](docs/looktwice-link-badges.png)

### Coverage, verified

| Path | Covered | How it's checked |
|---|---|---|
| Click, Enter, middle-click, `target=_blank` on a high-risk link in a regular HTTP(S) page | Warning before load | `scripts/test-warning.py` |
| Links added or changed after load | Badges update, no duplicates, removed with the link | `scripts/test-warning.py` |
| Expired or copied warning page | Can't continue | `scripts/test-warning.py` |
| Address bar, redirects (link shorteners), context-menu "Open link in…", links opened by page scripts, links inside iframes, links opened from the Discord or Steam desktop apps | **Not covered** | Known gaps, see below |

This is **not a browser-wide blocker**, and a missing badge does not mean a site is safe. For pages outside the covered paths, the popup and the toolbar badge (`!` medium, `!!` high) can still show the current page's verdict.

### Permissions and privacy

| Permission | Why | Possible reduction (not applied) |
|---|---|---|
| Site access on `http://*/*`, `https://*/*` (content script) | Read link addresses on pages to badge them and to stop high-risk clicks | Per-site opt-in (for example only discord.com, reddit.com). Smaller install prompt, but links on other sites go unchecked. |
| `tabs` | Read tab URLs for the toolbar badge and the popup, and confirm the source tab hasn't navigated before showing a warning | Drop the per-tab toolbar badge and use `activeTab` for the popup. Needs testing that the warning routing still has the URLs it checks. |
| `storage` | `storage.sync`: the trusted-sites list. `storage.session`: the pending warning (in memory, cleared when the browser closes) | — |

- The risk check runs inside the extension. There is no backend, telemetry, analytics or remote scoring, and no browsing-history log. The content script reads link addresses only, never form fields or page text.
- **Trusted sites use Chrome Sync.** If Chrome sync is on, the list is stored in your Google account and follows your Chrome profile to other devices. Otherwise it stays on this device. Each entry covers that site and all its subdomains.
- A pending warning is bound to one tab, keeps the destination out of the warning page URL, expires after 10 minutes, and is deleted when the tab navigates away or closes.
- The smoke test confirms no page request reaches a high-risk destination before Continue, and that Go back makes none. It watches page requests; DNS lookups or speculative connections that Chrome makes on its own are not covered by the automated test.

### Known gaps

- The navigation paths marked "not covered" above. Covering them needs `webNavigation` or `webRequest` and is left for a later version.
- Phishing pages on legitimate hosts (a "free robux" page on a free site builder) are judged by their hostname only.
- An official domain written in a path (`example.test/steamcommunity.com/login`) isn't flagged, to avoid false positives on redirect and search URLs.
- Badges use fixed light colors and 11px text; on some dark sites they stand out more than they blend in.

## Demo

To try the extension by hand, open the [demo links](docs/demo.md) with it installed. For the offline test and previews:

1. `npm run build`, then load `dist/` in a separate Chrome for Testing profile.
2. Run `python3 scripts/test-warning.py`. It serves a local fixture page with reserved `.test` names and fulfils every request locally, so nothing is fetched from the internet.
3. Or set `LOOKTWICE_SCREENSHOTS=docs` to save the badge, warning and narrow-screen screenshots it walks through.
4. In the popup, preview any address without visiting it: `chrome-extension://<id>/popup.html?url=https://discord.com@example.test/`.

## What it catches

| Trick | Example | Reason code |
|---|---|---|
| Typosquat (edit distance, incl. swapped letters) | `steamcommnuity.com`, `roblex.com` | `typosquat` |
| Lookalike characters (`rn`→`m`, `0`→`o`, `l`/`i`, Cyrillic/Greek) | `stearncommunity.com`, `d1sc0rd.com`, `rоblox.com` | `homoglyph`, `mixed-scripts`, `non-ascii` |
| Official name on another ending | `steamcommunity.ru` | `other-tld` |
| Official domain used as a subdomain, or spanning the domain boundary | `steamcommunity.com.evil.xyz`, `steamcommunity.com-trade.ru`, `r0blox.evil.test` | `subdomain-impersonation` |
| Brand name before an unrelated domain (fan sites do this too, so it scores low alone) | `roblox.fandom.com` | `subdomain-brand` |
| Text before `@` posing as the site | `discord.com@evil.test` | `userinfo-trick` |
| Brand + bait words | `discord-nitro.gift`, `free-robux.xyz` | `brand-combo`, `brand-name`, `lure-keyword`, `brand-bait` |
| Cheap throwaway TLDs | `.xyz`, `.top`, `.club` … | `suspicious-tld` |
| Known bad | anything in `blocklist.json` | `blocklisted` |

Every verdict is `{ score: 0–100, level, reasons[] }`. Levels: `safe` < 15 ≤ `low` < 40 ≤ `medium` < 70 ≤ `high`. Only `medium` and `high` show a warning.

## How it works

```
page (content script)          service worker                 warning page
─────────────────────          ──────────────                 ────────────
scan links → detect()
  medium/high → badge
click high-risk link
  preventDefault ───────────▶  re-run detect()
                               store {token, url} in
                               storage.session (tab-bound)
                               open warning.html#token  ─────▶ "show" → reasons, real site
                                                        ◀───── "back" | "continue"
                               verify token, age, tab;
                               delete state; navigate
```

- `src/detector/` is pure TypeScript with no browser APIs. Everything else is a thin layer around it.
- The page never decides on its own: the service worker re-checks every request, and the warning page only receives what it needs to explain the risk, never the destination URL.
- Scoring weights live in one table (`POINTS` in `detector.ts`); brand, keyword and TLD lists live in `src/data/`.

## Layout

```
src/
  detector/        pure, browser-free detection logic (unit tested)
    detector.ts    scoring engine -> { score, level, reasons }
    normalize.ts   URL -> hostname / registrable domain / subdomain (via tldts)
    homoglyph.ts   visual "skeleton" + mixed-script check
    levenshtein.ts edit distance with transpositions
    punycode.ts    xn-- decoding
  data/            easy-to-edit JSON
    official-domains.json   brand -> official domains (subdomains included automatically)
    blocklist.json          always-flagged domains
    heuristics.json         brand words, bait words, suspicious TLDs
  popup/           toolbar popup: verdict, reasons, trusted-sites list
  background/      service worker: toolbar badge and warning routing
  content/         link scan, inline badges, high-risk click handling
  warning/         full-page extension warning
  shared/          trusted-sites storage, URL and warning-state helpers
tests/             Vitest: detector.test.ts (original 48) + regression.test.ts (62 labeled cases)
scripts/           build (esbuild) and popup screenshots (Playwright)
```

## Develop

```bash
npm ci --ignore-scripts
npm test           # Vitest
npm run typecheck
npm run build      # -> dist/
npm run watch      # rebuild on change
```

Load it: `chrome://extensions` → Developer mode → **Load unpacked** → pick `dist/`.

Preview any URL in the popup without visiting it: open `chrome-extension://<id>/popup.html?url=https://example.com`.

Refresh the screenshots: `npm run build && python3 scripts/screenshots.py` (needs Python Playwright and Chrome).

Run the offline browser smoke test (requires Python Playwright and Chrome for Testing):

```bash
python -m pip install playwright
python -m playwright install chromium
npm run build
python scripts/test-warning.py
```

## Updating the data

- New official domain: add it under its brand in `src/data/official-domains.json`. Subdomains are covered automatically.
- Confirmed phishing domain: add it to `domains` in `src/data/blocklist.json`.
- Legit fan sites that contain a brand name (e.g. `robloxden.com`) score `low` and aren't warned about; users can also trust a site from the popup.

## Roadmap

- [x] Step 1: skeleton, detector + tests, basic popup, toolbar badge
- [x] Step 2: content script, badges on risky links and hover tooltip
- [x] Step 3: full-page confirmation for high-risk link clicks
- [x] v0.3: detector regression set and fixes, clearer warning page, unclipped badges, two-step trust
- [ ] Explore wider navigation coverage before claiming browser-wide protection
- [ ] Page-content check for "free robux / skins" pages hosted on legit platforms (e.g. Google Sites)
- [ ] Icons, store listing

## License

MIT
