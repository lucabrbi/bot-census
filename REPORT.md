# Engineering report, version 2

Work done on 24 December 2026. Live figures were read that day and will have changed since.

## The four original limits

### 1. Only a few platforms were covered: SUBSTANTIALLY REDUCED

- **Root cause.** Sources were written into one file with no shared contract, so each new one meant editing the counting code.
- **Change.** A registry and adapters. Version 1 used nine feeds; there are now 18 described sources. 16 run without setup and two are optional.
- **Evidence.** All 16 returned real data in live runs. Lemmy, Hacker News, OpenStreetMap, npm, certificate logs, honeypots, Common Crawl, GoAccess and the crawler address lists are new.
- **Still uncertain.** Reddit, X, Facebook, Instagram, TikTok and YouTube offer no open feed used here. No figure is a share of the whole internet.

### 2. Disguised bots counted as people: PARTIALLY REDUCED

- **Root cause.** The code had two outcomes. Anything without a bot label became a person.
- **Change.** Undeclared accounts are now suspected, probably human or Unknown, based on independent evidence. Declared bots are judged again with the label hidden, which measures the catch rate continuously.
- **Evidence.** In one ten-minute Bluesky window, 240 posts came from suspected bots, and the signals caught 49 of 96 declared bots with the label hidden. Five were mistaken for people.
- **Still uncertain.** The Bluesky weights came from 28 declared bots seen the same day, so that catch rate is flattering. There is no ground truth for hidden bots, so real precision on live platforms is unknown. The signals caught 0 of 16 declared bots on GitHub, 0 of 6 on Lemmy and 15 of 82 on wikis in that window. Hacker News and OpenStreetMap had none to test against.

### 3. Samples made comparisons misleading: SUBSTANTIALLY REDUCED

- **Root cause.** Every share was drawn as if it had equal standing, whatever its coverage or unit.
- **Change.** Each source declares its unit, group, bot marker and coverage. Samples carry 95% intervals that allow for one account posting many times. Unlike sources are refused, with the reason.
- **Evidence.** Bluesky against wikis, GitHub events against pull requests, and map changesets against wiki edits are all refused. Tests cover each rule, and a simulation confirms that the intervals contain the truth about 95% of the time.
- **Still uncertain.** Intervals do not cover selection bias. Mastodon is two servers, not the network.

### 4. AI crawlers visible only as Wikipedia totals: SUBSTANTIALLY REDUCED

- **Root cause.** No source named individual crawlers, and nothing checked whether a name was true.
- **Change.** A registry of 21 crawlers, daily address lists from operators, and four separate views: honeypots, robots.txt, one public site report, and your own log.
- **Evidence.** 16 crawlers have address lists loaded. In two days of honeypot data, GPTBot was genuine in 11 of 12 requests, while none of 4,746 requests naming ChatGPT-User came from OpenAI's listed addresses. Sites closing entirely to GPTBot rose from 1.1% (0.9 to 1.4) in June 2024 to 3.1% (2.9 to 3.4) in December 2026.
- **Still uncertain.** No free, open feed shows crawler traffic across the web. BLOCKED BY EXTERNAL CONSTRAINT for that part: Cloudflare Radar comes closest and needs a token.

## 1. Original architecture

A small Node server read nine feeds in `sources.mjs`, counted them in `hub.mjs`, kept a JSON history, and streamed raw events to a browser that did its own counting.

## 2. Root causes

Listed under each limit above. The common one was that a record held a yes-or-no bot flag, with no evidence, coverage or health beside it.

## 3. Sources investigated

The 18 in the registry, and the seven turned down below.

## 4. Integrations implemented

| Status | Sources |
|---|---|
| Run live | Bluesky, Mastodon, Lemmy, Hacker News, Wikimedia edits, OpenStreetMap, GitHub events, GitHub pull requests, npm, certificate log, Wikipedia page views, internet scans, honeypots, robots.txt, GoAccess, crawler addresses |
| Tested with a made-up log and real address lists | Your own website |
| Tested only with an example reply from the documentation | Cloudflare Radar |

## 5. Integrations rejected

| Source | Reason |
|---|---|
| Reddit | 403 without a login, and restrictive terms |
| Stack Exchange | Recent counts came back as zero |
| HTTP Archive | Needs a Google Cloud account; Common Crawl answers the same question |
| Internet Archive | Records archiving, not visitors |
| OpenStreetMap tile logs | No longer published |
| Search engine reports | Only shown to each site's owner |
| Public RSS feeds | Nothing separates people from automation |

## 6. Classification improvements

- 13 classes, with Unknown as a normal result. Platforms use the first five. The others need request logs.
- A suspect needs a score of 75 and at least two different kinds of evidence. The Method page shows results at 61 and 85 too.
- Verdicts reverse when new evidence arrives, and earlier actions move with them.
- Weights and thresholds are in `config/classification.json`, each marked as measured or judged.
- On 132 labelled, made-up log sessions: precision 1.000, recall 0.976, false positives 0, false negatives 0.024, unknown 0.076. I wrote those cases, so they show that the rules work as intended, not how they perform on real traffic.

## 7. Statistical improvements

- Wilson intervals, and intervals that allow for clumped data.
- A model of hidden automation, with a second result assuming hidden bots are half as easy to spot. It assumes every suspect is a bot, and its interval covers only the catch rate, not sampling error.
- The model gives no estimate when the signals catch too few declared bots.
- Unusual rises and falls are judged against each source's own history.

## 8. AI crawler improvements

- Purpose, documentation, address list and date checked for each crawler. Training, search and user-requested visits are kept apart.
- A visitor claiming several operators at once is marked fake. A crawler with no list is marked "cannot be checked", never fake.
- For your own log, reverse DNS must agree in both directions.
- The page states that a visit is not AI use and does not prove training.

## 9. Database changes

`data/history.json` is replaced by SQLite in `data/census.db`, using Node's built-in module. Tables: minutes, hours, coverage, incidents, crawler_days, robots_files, facts. The old file is left in place but not imported, because its definitions differ.

## 10. API changes

The event stream now sends finished counts instead of raw events. New read-only addresses under `/api/`: sources, method, minutes, history, compare, crawlers, infrastructure.

## 11. Dashboard changes

The map gained three platforms and three kinds of account. Four pages are new: AI crawlers, Compare, Sources and Method. Missing minutes are shaded or left blank, never drawn as zero. The map, hide switch, details panel, pull request table, page views and themes from version 1 remain.

## 12. Tests executed

59 automated tests: classification, statistics, crawler checks, logs, adapters, normalisation, duplicates, missing data, storage and dashboard data. There were also live runs of the 16 sources, and browser checks in light, dark and narrow layouts.

## 13. Test results

59 of 59 pass in about half a second. Problems that testing found, now fixed:

- A page that refreshes itself was called a monitoring bot.
- Declared wiki bots lost their evidence before the hidden-label test, so it always scored zero.
- The hidden-bot model gave a falsely certain answer on wikis, where the signals are weak.
- Map changesets could be compared with wiki edits.
- One failed Bluesky profile request marked the whole minute as faulty. Now only repeated failures do, and queued posts are still counted.

The hourly trend charts were checked with made-up rows only, because they need half an hour of collection.

## 14. Performance

About 1% of a processor and 165 to 190 MB of memory in runs of under three minutes. The map drew about 120 frames a second. Behaviour over days has not been tested.

## 15. Security and privacy

- The server listens only on this computer and refuses other hostnames. Files outside the page folder return 404.
- Tokens are read from the environment and never stored or sent to the page.
- Undeclared accounts are counted, never named. Addresses are checked, then dropped.
- No fingerprinting, no login bypass, and rate limits are honoured.

## 16. Remaining limitations

- Most accounts are Unknown, and hidden bots cannot be estimated on GitHub, Lemmy, Hacker News or OpenStreetMap.
- The honeypot figures come from machines that attract attackers. One attacker can dominate a day.
- GoAccess is one site, and its report covered 12 to 18 December.
- Meta and ByteDance crawlers cannot be checked.
- History exists only for times when the program was running.

## 17. Recommended next steps

1. Label a few hundred undeclared accounts by hand, to measure real precision.
2. Recalibrate the weights over several days, then test them on a different week.
3. Add a free Cloudflare token to test Radar and widen crawler coverage.
4. Connect a real website's log.
5. Leave it running for a week to check stability and fill the trends.
