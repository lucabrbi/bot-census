<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/banner-dark.png">
  <img alt="Bot Census: a live map of bots and AI agents on the public web" src="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/banner-light.png">
</picture>

# Bot Census

A live picture of bots and AI agents on the public web. Every dot is one real action from the last ten minutes. Nothing is simulated. The banner above is the map itself, with its labels hidden and colours brightened.

- **Orange**: AI coding agents such as Codex, Cursor, Devin and GitHub Copilot
- **Blue**: bots that say they are bots
- **Light blue** (dark blue in the dark theme): suspected bots, judged from behaviour
- **Green**: probably people
- **Grey**: unknown

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/diagram-dark.png">
  <img alt="Sources feed evidence, evidence leads to one of five verdicts, and the results fill five pages" src="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/diagram-light.png">
</picture>

## Run it

Needs Node 22.13 or newer. There is nothing to install.

```bash
npm start
```

Then open http://localhost:4177. On a Mac you can double-click `start.command` instead.

The map takes ten minutes to fill. On first start the program also samples 48 robots.txt archive files (roughly 70 MB) and reads ten days of honeypot reports slowly, which takes several minutes. Results are kept, so this happens once.

| Variable | Effect |
|---|---|
| `PORT` | Use a port other than 4177 |
| `DB` | Where to keep the database. Default `data/census.db` |
| `ACCESS_LOG` | Path to your site's nginx or Apache log. Shows which AI crawlers visit it, and which are fakes |
| `GITHUB_TOKEN` | Polls GitHub activity every 20 s instead of 65 s. No scopes needed |
| `CLOUDFLARE_API_TOKEN` | Adds Cloudflare Radar's AI bot shares. Written from the documentation, never tried with a real token |

## Pages

| Page | Shows |
|---|---|
| Map | Eight platforms live, with details for any disc you select |
| AI crawlers | Genuine and fake crawlers, who blocks them, and visits to one real site |
| Compare | Declared, suspected and modelled shares, with trends. Refuses unfair comparisons and says why |
| Sources | Status, coverage, limits, licence and faults for every source |
| Method | The evidence, its weights, and a continuous test of how well it works |

**Compare**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/compare-dark.png">
  <img alt="Compare page showing declared, suspected and modelled bot shares for each platform" src="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/compare-light.png">
</picture>

**Sources**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/sources-dark.png">
  <img alt="Sources page showing status, coverage and limits for each source" src="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/sources-light.png">
</picture>

**Method**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/method-dark.png">
  <img alt="Method page explaining how a verdict is reached and how often it is right" src="https://cdn.jsdelivr.net/gh/lucabrbi/bot-census@main/docs/method-light.png">
</picture>

Screenshots taken on 24 December 2026. Live figures will differ.

## What the figures mean

- **Observed**: counted from a complete feed.
- **Sampled**: counted from part of a feed. The 95% interval covers chance, not bias in which items arrive.
- **Inferred**: judged from evidence, such as suspected bots.
- **Modelled**: calculated from an assumption that is stated beside it.

## Limits

- The sources are places that publish usable data. No figure here is a share of the whole internet.
- Hidden bots can be suspected but not proven. Most accounts stay Unknown.
- The signals do not yet work on GitHub, Lemmy, OpenStreetMap or Hacker News, so hidden bots there are inside Unknown.
- Agent signatures can be missed or copied. A pull request signed by two agents counts for both.
- Honeypots attract attackers, so their share of fake crawlers is far above a normal site's.
- A crawler visit is not AI use, and does not show that a page was used for training.
- The dashboard loses anything that happens while it is not running. Those minutes show as gaps.

## Privacy

Accounts that do not declare themselves automated are counted, never named. Their names, posts and links do not reach the page or the database. Network addresses are used for one check and then dropped. The database holds counts only. The server listens only on this computer.

## Deployment

It is built to run on your own computer. Before putting it on a public server, add a reverse proxy with a login, because the program has none. It must keep running to collect history, needs outgoing HTTPS and WebSocket access, used about 190 MB of memory in testing, and must be able to write to `data/`.

## Code

| File | Job |
|---|---|
| `src/registry.mjs` | Describes every source |
| `src/adapters/` | Reads each source |
| `src/classify.mjs`, `src/evidence.mjs` | Turn a record into evidence, then a verdict |
| `config/classification.json` | Weights and thresholds you can change |
| `src/crawlers.mjs`, `src/logs.mjs` | Crawler registry, address checks, access logs |
| `src/census.mjs`, `src/store.mjs` | The ten-minute window and the SQLite history |
| `src/quality.mjs` | Tells collection faults from real changes |
| `src/stats.mjs` | Intervals, the hidden-bot model, comparison rules |
| `src/collector.mjs`, `server.mjs` | Run everything and serve the page |

To add a source, describe it in `registry.mjs`, add a function with the same id in `src/adapters/`, and list it in `adapters/index.mjs`. A test fails if either half is missing.

Run the tests with `npm test`. They use no network. What changed in version 2, and how sure to be of it, is in [REPORT.md](REPORT.md).

## Author

Created by Luca Barbieri.
