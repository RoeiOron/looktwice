# Demo links

Load the extension, then open this page on GitHub. All lookalikes use the reserved `.test` ending, so they can't open a real site.

| Link | Expected |
|---|---|
| [Real Steam Community](https://steamcommunity.com/) | No badge |
| [Brand name in front of another site](https://roblox.example.test/) | No badge (known limit) |
| [One-letter typo](https://roblex.test/) | Suspicious |
| [Misspelling in front of another site](https://rolobx.example.test/) | Suspicious |
| [Brand plus bait word](https://free-robux.test/) | Suspicious |
| [Lookalike characters](https://d1sc0rd.test/) | High risk, warning page on click |
| [Official domain as decoration](https://steamcommunity.com.example.test/login) | High risk, warning page on click |
| [Text before the @](https://discord.com@example.test/) | High risk, warning page on click |

After **Continue anyway** the browser shows an error, because the address doesn't exist.
