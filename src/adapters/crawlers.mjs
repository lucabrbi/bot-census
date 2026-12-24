import { promises as dns } from 'node:dns';
import { open, stat } from 'node:fs/promises';
import { gunzipSync, constants } from 'node:zlib';
import { CRAWLERS, confirmDns, identify, parseRanges, readRobots, verify } from '../crawlers.mjs';
import { addRequest, classifySession, emptySession, parseLine } from '../logs.mjs';
import { day, sleep } from '../util.mjs';

export const RANGES = new Map(); // list URL -> parsed ranges
let rangesReady; export const haveRanges = new Promise((r) => { rangesReady = r; });

export function ranges(ctx) {
  const urls = [...new Set(CRAWLERS.map((c) => c.ranges).filter(Boolean))];
  ctx.loop('ranges', async () => {
    const info = ctx.store.fact('ranges')?.value ?? {}, failed = [];
    await Promise.all(urls.map(async (url) => {
      try {
        const json = await ctx.get(url), list = parseRanges(json);
        RANGES.set(url, list);
        info[url] = { count: list.length, published: json.creationTime ?? null, fetched: Date.now() };
      } catch (err) { failed.push(`${new URL(url).host}: ${err.message}`); } // The last good list stays in use.
    }));
    ctx.store.setFact('ranges', info); ctx.setFact('ranges', info);
    rangesReady();
    if (failed.length) throw new Error(failed.join('; '));
    return 86_400_000;
  });
}

// Tallies one day of honeypot rows. Addresses are used for the check and then dropped.
export function tallyHoneypot(rows, crawler, ranges) {
  const out = {};
  for (const r of rows) {
    if (identify(r.user_agent)?.name !== crawler.name) continue;
    const v = verify(crawler, r.user_agent, r.source, ranges), t = (out[v] ??= { hits: 0, ips: new Set() });
    t.hits++; t.ips.add(r.source);
  }
  return Object.entries(out).map(([verdict, t]) => ({ crawler: crawler.name, verdict, hits: t.hits, sources: t.ips.size }));
}
const HONEYPOT_DAYS = 10;
export function honeypot(ctx) {
  ctx.loop('honeypot', async () => {
    await haveRanges;
    const publish = () => ctx.setFact('honeypot', ctx.store.crawlerDays('honeypot', day(Date.now() - 31 * 86_400_000)));
    publish();
    const done = new Set(ctx.store.fact('honeypotDays')?.value ?? []);
    for (let back = 1; back <= HONEYPOT_DAYS; back++) {
      const d = day(Date.now() - back * 86_400_000);
      if (done.has(d)) continue;
      const rows = [];
      for (const c of CRAWLERS.filter((x) => !x.robotsOnly)) {
        const got = await ctx.get(`https://isc.sans.edu/api/webhoneypotreportsbyua/${encodeURIComponent(c.name)}/${d}?json`, { timeout: 45_000 });
        if (!Array.isArray(got)) throw new Error('Unexpected reply');
        rows.push(...tallyHoneypot(ctx.valid('honeypot', got, (r) => r.user_agent && r.source && r.date === d), c, RANGES));
        await sleep(1500); // A volunteer-run service: go gently.
      }
      if (!ctx.running) return 0;
      ctx.store.setCrawlerDay('honeypot', d, rows);
      ctx.quality.ok('honeypot');
      done.add(d); ctx.store.setFact('honeypotDays', [...done].sort().slice(-60));
      publish();
    }
    return 3600_000;
  });
}

// Reads WARC records and returns one result per site that served a real robots.txt.
export function readRobotsArchive(buffer) {
  const text = gunzipSync(buffer, { finishFlush: constants.Z_SYNC_FLUSH }).toString('latin1');
  const sites = new Map();
  for (const rec of text.split(/(?:^|\r\n\r\n)WARC\/1\.\d\r\n/)) {
    if (!/^WARC-Type: response\r?$/m.test(rec)) continue;
    const host = /^WARC-Target-URI: <?https?:\/\/([^/\r\n>]+)/m.exec(rec)?.[1]?.toLowerCase().replace(/^www\./, '');
    const http = rec.indexOf('\r\n\r\n'), body = rec.indexOf('\r\n\r\n', http + 4);
    if (!host || body < 0 || !/^HTTP\/\S+ 200/.test(rec.slice(http + 4, http + 24))) continue;
    const txt = rec.slice(body + 4);
    if (/^\s*</.test(txt) || !/^\s*user-agent\s*:/im.test(txt)) continue; // Error pages and empty files state no rules.
    if (!sites.has(host)) sites.set(host, readRobots(txt));
  }
  return sites;
}
const FILES_PER_CRAWL = 8;
export function pickFiles(crawl, total, n = FILES_PER_CRAWL) {
  // Repeatable pseudo-random choice, so a restart keeps the same sample and anyone can check it.
  let h = 2166136261; for (const ch of crawl) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const out = new Set();
  while (out.size < Math.min(n, total)) { h = Math.imul(h ^ (h >>> 15), 2246822507) + 0x9e3779b9 | 0; out.add((h >>> 0) % total); }
  return [...out];
}
export function robots(ctx) {
  const root = 'https://data.commoncrawl.org/';
  const publish = () => ctx.setFact('robots', ctx.store.robotsFiles());
  ctx.loop('robots', async () => {
    publish();
    const list = ctx.valid('robots', await ctx.get('https://index.commoncrawl.org/collinfo.json'), (c) => c.id);
    const ids = list.map((c) => c.id).filter((id) => /^CC-MAIN-\d{4}-\d\d$/.test(id));
    // The newest crawl plus earlier ones about half a year apart.
    const want = [ids[0]], ago = (id) => { const [, , y, w] = id.split('-'); return +y * 52 + +w; };
    for (const id of ids) if (want.length < 6 && ago(want.at(-1)) - ago(id) >= 25) want.push(id);
    const have = new Set(ctx.store.robotsFiles().map((r) => r.file));
    for (const id of want) {
      const paths = gunzipSync(await ctx.get(`${root}crawl-data/${id}/robotstxt.paths.gz`, { as: 'buffer' })).toString().trim().split('\n');
      for (const n of pickFiles(id, paths.length)) {
        if (!ctx.running) return 0;
        if (have.has(paths[n])) continue;
        const res = await ctx.get(root + paths[n], { as: 'raw', headers: { range: 'bytes=0-3999999' }, timeout: 90_000 });
        const sites = readRobotsArchive(Buffer.from(await res.arrayBuffer()));
        const counts = {}; let wildcard = 0;
        for (const s of sites.values()) {
          if (s.blocksAll) wildcard++;
          for (const c of s.named) (counts[c] ??= [0, 0])[0]++;
          for (const c of s.blocked) (counts[c] ??= [0, 0])[1]++;
        }
        ctx.store.addRobotsFile(id, paths[n], sites.size, { ...counts, '*': [0, wildcard] });
        publish(); ctx.quality.ok('robots');
        await sleep(1000);
      }
    }
    return 86_400_000;
  });
}

export function parseGoaccess(html) {
  const m = /json_data\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/.exec(html);
  if (!m) throw new Error('Report data not found in page');
  const j = JSON.parse(m[1]), rows = [];
  for (const g of j.browsers.data) for (const i of g.items ?? []) {
    const c = identify(i.data);
    if (c) rows.push({ crawler: c.name, verdict: 'claimed', hits: i.hits.count, sources: i.visitors.count });
  }
  const merged = new Map();
  for (const r of rows) { const x = merged.get(r.crawler); if (x) { x.hits += r.hits; x.sources += r.sources; } else merged.set(r.crawler, { ...r }); }
  const group = (n) => j.browsers.data.find((g) => g.data === n)?.hits.count ?? null;
  return { rows: [...merged.values()], total: j.general.valid_requests, from: j.general.start_date, to: j.general.end_date, crawlers: group('Crawlers'), ai: group('AI Crawlers') };
}
export function goaccess(ctx) {
  ctx.loop('goaccess', async () => {
    const r = parseGoaccess(await ctx.get('https://rt.goaccess.io/', { as: 'text', timeout: 60_000 }));
    ctx.quality.shape('goaccess', r.rows.length > 0 && r.total > 0);
    ctx.store.setCrawlerDay('goaccess', r.to, r.rows);
    ctx.setFact('goaccess', r);
    return 86_400_000;
  });
}

// Follows an access log like `tail -F`. Lines already in the file are read once, up to 20 MB back.
export function mysite(ctx) {
  const file = ctx.env.ACCESS_LOG;
  if (!file) { ctx.quality.setup('mysite'); return; }
  const sessions = new Map(), browsersAt = new Map(), confirmed = new Map(); let pos = null, inode, rest = '';
  const read = async () => {
    const st = await stat(file);
    if (inode !== st.ino || (pos ?? 0) > st.size) { inode = st.ino; pos = pos == null ? Math.max(0, st.size - 20_000_000) : 0; rest = ''; }
    const fh = await open(file);
    try {
      while (pos < st.size) {
        const { bytesRead, buffer } = await fh.read(Buffer.alloc(Math.min(1 << 20, st.size - pos)), 0, undefined, pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const lines = (rest + buffer.toString('latin1', 0, bytesRead)).split('\n'); rest = lines.pop();
        for (const r of ctx.valid('mysite', lines.filter(Boolean), (l) => parseLine(l)).map(parseLine)) {
          ctx.quality.data('mysite');
          const d = day(r.at), key = `${d}|${r.ip}|${r.ua}`;
          if (!sessions.has(key)) sessions.set(key, { ...emptySession(r.ip, r.ua), day: d });
          addRequest(sessions.get(key), r);
          if (!browsersAt.has(r.ip)) browsersAt.set(r.ip, new Set());
          browsersAt.get(r.ip).add(r.ua);
          if (sessions.size > 200_000) sessions.delete(sessions.keys().next().value);
        }
      }
    } finally { await fh.close(); }
  };
  ctx.loop('mysite', async () => {
    await haveRanges; await read();
    const days = {}, classes = {};
    for (const s of sessions.values()) {
      const c = identify(s.ua);
      if (c?.rdns && !confirmed.has(s.ip)) confirmed.set(s.ip, await confirmDns(c, s.ip, { reverse: (a) => dns.reverse(a), resolve: async (h) => (await dns.lookup(h, { all: true })).map((x) => x.address) }));
      const v = classifySession(s, { ranges: RANGES, sharedIp: browsersAt.get(s.ip).size >= 4, dnsConfirmed: confirmed.get(s.ip) });
      (classes[s.day] ??= {})[v.cls] = (classes[s.day][v.cls] || 0) + s.n;
      if (v.crawler) { const t = ((days[s.day] ??= {})[`${v.crawler}|${v.verdict}`] ??= { hits: 0, ips: new Set() }); t.hits += s.n; t.ips.add(s.ip); }
    }
    for (const [d, m] of Object.entries(days)) ctx.store.setCrawlerDay('mysite', d, Object.entries(m).map(([k, t]) => ({ crawler: k.split('|')[0], verdict: k.split('|')[1], hits: t.hits, sources: t.ips.size })));
    const today = day(Date.now());
    for (const [k, s] of sessions) if (s.day < day(Date.now() - 2 * 86_400_000)) sessions.delete(k);
    ctx.setFact('mysite', { classes, today, crawlers: ctx.store.crawlerDays('mysite', day(Date.now() - 31 * 86_400_000)) });
    return 5000;
  });
}

// Written from Cloudflare's API documentation; not yet run against the live API, which needs a free token.
export function radar(ctx) {
  const token = ctx.env.CLOUDFLARE_API_TOKEN;
  if (!token) { ctx.quality.setup('radar'); return; }
  ctx.loop('radar', async () => {
    const r = await ctx.get('https://api.cloudflare.com/client/v4/radar/ai/bots/summary/user_agent?dateRange=7d', { headers: { authorization: `Bearer ${token}` } });
    const shares = Object.entries(r.result?.summary_0 ?? {}).map(([n, p]) => ({ n, share: Number(p) / 100 })).filter((x) => Number.isFinite(x.share));
    ctx.quality.shape('radar', shares.length > 0);
    if (!shares.length) throw new Error('Reply has no crawler shares');
    ctx.setFact('radar', shares.sort((a, b) => b.share - a.share));
    return 3600_000;
  });
}
