import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { parseGoaccess, pickFiles, readRobotsArchive, tallyHoneypot } from '../src/adapters/crawlers.mjs';
import { CRAWLERS, byName, confirmDns, identify, inRanges, parseIp, parseRanges, readRobots, verify } from '../src/crawlers.mjs';
import { addRequest, classifySession, emptySession, parseLine } from '../src/logs.mjs';

const GPT = byName.get('GPTBot'), UA = { gpt: 'Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)', chrome: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36' };
const ranges = new Map(CRAWLERS.filter((c) => c.ranges).map((c) => [c.ranges, parseRanges({ prefixes: [{ ipv4Prefix: '192.0.2.0/24' }, { ipv6Prefix: '2001:db8::/32' }] })]));

test('addresses: v4, v6, mapped, junk', () => {
  const r = ranges.get(GPT.ranges);
  assert.ok(inRanges(parseIp('192.0.2.255'), r) && !inRanges(parseIp('192.0.3.0'), r));
  assert.ok(inRanges(parseIp('2001:db8::1'), r) && inRanges(parseIp('::ffff:192.0.2.1'), r));
  for (const bad of ['', '1.2.3', '1.2.3.999', '::1::2', 'example.com', '1:2:3']) assert.equal(parseIp(bad), null, bad);
});
test('ranges: single addresses allowed, absurd or empty lists refused', () => {
  assert.equal(parseRanges({ prefixes: [{ ipv4Prefix: '100.24.149.244' }] }).length, 1);
  assert.throws(() => parseRanges({ prefixes: [{ ipv4Prefix: '0.0.0.0/0' }] }));
  assert.throws(() => parseRanges({}));
});
test('verdicts: genuine, impostor, several names at once, no list', () => {
  assert.equal(verify(GPT, UA.gpt, '192.0.2.9', ranges), 'genuine');
  assert.equal(verify(GPT, UA.gpt, '198.51.100.1', ranges), 'impostor');
  assert.equal(verify(GPT, 'GPTBot ClaudeBot', '192.0.2.9', ranges), 'impostor');
  assert.equal(verify(byName.get('Bytespider'), 'Bytespider', '192.0.2.9', ranges), 'unverifiable');
  assert.equal(verify(GPT, UA.gpt, '192.0.2.9', new Map()), 'unverifiable', 'a list that failed to load accuses no one');
});
test('identity: longest names, robots-only tokens, version changes, strangers', () => {
  assert.equal(identify('Claude-SearchBot/1.0').name, 'Claude-SearchBot');
  assert.equal(identify('GPTBot/9.9; something new').name, 'GPTBot');
  assert.equal(identify('Google-Extended'), null);
  assert.equal(identify(UA.chrome), null); assert.equal(identify(undefined), null);
});
test('DNS must agree in both directions', async () => {
  const c = byName.get('Googlebot'), reverse = async () => ['crawl-1.googlebot.com'];
  assert.equal(await confirmDns(c, '192.0.2.1', { reverse, resolve: async () => ['192.0.2.1'] }), true);
  assert.equal(await confirmDns(c, '192.0.2.1', { reverse, resolve: async () => ['203.0.113.5'] }), false);
  assert.equal(await confirmDns(c, '192.0.2.1', { reverse: async () => ['googlebot.com.evil.example'], resolve: async () => ['192.0.2.1'] }), false);
  assert.equal(await confirmDns(c, '192.0.2.1', { reverse: async () => { throw new Error('down'); }, resolve: async () => [] }), false);
});
test('robots.txt: groups, partial rules, comments, allow overrides', () => {
  const r = readRobots('User-agent: GPTBot\nUser-agent: CCBot # both\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /private\n\nUser-agent: PerplexityBot\nDisallow:\n\nUser-agent: *\nDisallow: /tmp');
  assert.deepEqual(r.named.sort(), ['CCBot', 'ClaudeBot', 'GPTBot', 'PerplexityBot']);
  assert.deepEqual([r.blocked.sort(), r.blocksAll], [['CCBot', 'GPTBot'], false]);
  assert.deepEqual(readRobots('User-agent: GPTBot\r\nDisallow: /\r\nAllow: /blog').blocked, []);
  assert.equal(readRobots('User-agent: *\rDisallow: /').blocksAll, true);
  assert.deepEqual(readRobots('Disallow: /\n<html>').named, []);
});
test('archive reader skips errors, web pages and repeated hosts', () => {
  const rec = (url, status, body) => `WARC/1.0\r\nWARC-Type: response\r\nWARC-Target-URI: ${url}\r\n\r\nHTTP/1.1 ${status}\r\nContent-Type: text/plain\r\n\r\n${body}\r\n\r\n`;
  const rules = 'User-agent: GPTBot\nDisallow: /';
  const s = readRobotsArchive(gzipSync(rec('https://a.example/robots.txt', '200 OK', rules) + rec('https://www.a.example/robots.txt', '200 OK', rules) + rec('https://b.example/robots.txt', '404 Not Found', rules) + rec('https://c.example/robots.txt', '200 OK', '<html>User-agent: x')));
  assert.deepEqual([...s.keys()], ['a.example']);
  assert.deepEqual(s.get('a.example').blocked, ['GPTBot']);
});
test('file choice is repeatable and unique', () => {
  const a = pickFiles('CC-MAIN-2026-51', 100_000);
  assert.deepEqual(a, pickFiles('CC-MAIN-2026-51', 100_000)); assert.equal(new Set(a).size, 8);
  assert.notDeepEqual(a, pickFiles('CC-MAIN-2026-47', 100_000)); assert.equal(pickFiles('x', 3).length, 3);
});
test('honeypot tally keeps counts, not addresses', () => {
  const rows = [['192.0.2.1'], ['198.51.100.1'], ['198.51.100.1']].map(([source]) => ({ source, user_agent: UA.gpt }));
  const out = tallyHoneypot(rows, GPT, ranges);
  assert.deepEqual(out.map((r) => [r.verdict, r.hits, r.sources]), [['genuine', 1, 1], ['impostor', 2, 1]]);
  assert.ok(!JSON.stringify(out).includes('198.51'));
});
test('goaccess page: a changed layout is an error, not zero', () => {
  assert.throws(() => parseGoaccess('<html>new design</html>'), /not found/);
  const j = { general: { valid_requests: 10, start_date: 'a', end_date: 'b' }, browsers: { data: [{ data: 'AI Crawlers', hits: { count: 4 }, items: [{ data: 'GPTBot/1.4', hits: { count: 3 }, visitors: { count: 1 } }, { data: 'GPTBot/1.3', hits: { count: 1 }, visitors: { count: 1 } }] }] } };
  assert.deepEqual(parseGoaccess(`<script>var json_data = ${JSON.stringify(j)};</script>`).rows, [{ crawler: 'GPTBot', verdict: 'claimed', hits: 4, sources: 2 }]);
});

// ---------- access logs: a labelled synthetic set. It measures the rules, never real traffic. ----------
let seed = 42; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const T0 = Date.UTC(2026, 11, 24);
function session(ip, ua, n, { gap = () => 20_000 * -Math.log(rnd() || 0.5), path = () => '/', status = () => 200 } = {}) {
  const s = emptySession(ip, ua); let at = T0;
  for (let i = 0; i < n; i++) { at += gap(i); addRequest(s, { at, path: path(i), status: status(i) }); }
  return s;
}
const page = (i) => (i % 4 ? `/static/${i}.js` : `/post/${i}`);
const fixed = { gap: () => 60_000 + rnd() * 500 };
const LABELLED = [
  ...Array.from({ length: 60 }, (_, i) => ['human', session(`203.0.113.${i}`, UA.chrome, 4 + Math.floor(rnd() * 60), { path: page })]),
  ...Array.from({ length: 20 }, (_, i) => ['human', session('203.0.113.250', `${UA.chrome} v${i}`, 80, { path: page, gap: () => 900 * rnd() }), true]), // office behind one address
  ...Array.from({ length: 10 }, (_, i) => ['human', session(`203.0.113.${100 + i}`, UA.chrome, 2, { path: () => '/' })]), // too little to tell
  ...CRAWLERS.filter((c) => c.ranges).map((c) => ['auto', session('192.0.2.7', `${c.name}/1.0`, 30, { path: (i) => `/p/${i}` })]),
  ...CRAWLERS.filter((c) => c.ranges).map((c) => ['auto', session('198.51.100.7', `${c.name}/1.0`, 5)]),
  ...['curl/8.1', 'python-requests/2.32', '', 'Scrapy/2.11'].map((ua) => ['auto', session('198.51.100.8', ua, 40, { path: (i) => `/p/${i}` })]),
  ['auto', session('198.51.100.9', 'Mozilla/5.0 HeadlessChrome/140.0', 20, { path: page })],
  ['auto', session('198.51.100.10', 'UptimeRobot/2.0', 50, fixed)],
  ['auto', session('198.51.100.11', UA.chrome, 40, { ...fixed, path: (i) => `/p/${i}` })], // bot dressed as a browser
  ['auto', session('198.51.100.12', UA.chrome, 200, { gap: () => 300 + rnd() * 400, path: (i) => `/p/${i}` })],
  ['auto', session('198.51.100.13', UA.chrome, 5, { path: () => '/.env' })],
  ['auto', session('198.51.100.14', UA.chrome, 40, { path: page })], // perfect imitation: expected to be missed
];
const isAuto = (cls) => !['probable_human', 'verified_human', 'unknown'].includes(cls);
test('labelled log set: precision, recall and error rates', (t) => {
  let tp = 0, fp = 0, fn = 0, tn = 0, unknown = 0;
  for (const [label, s, sharedIp = false] of LABELLED) {
    const v = classifySession(s, { ranges, sharedIp }), auto = isAuto(v.cls);
    if (v.cls === 'unknown') unknown++;
    if (label === 'auto') auto ? tp++ : fn++; else auto ? fp++ : tn++;
  }
  const n = LABELLED.length;
  t.diagnostic(`n=${n} precision=${(tp / (tp + fp)).toFixed(3)} recall=${(tp / (tp + fn)).toFixed(3)} falsePositiveRate=${(fp / (fp + tn)).toFixed(3)} falseNegativeRate=${(fn / (fn + tp)).toFixed(3)} unknown=${(unknown / n).toFixed(3)}`);
  assert.equal(fp, 0, 'no person may be called a bot');
  assert.ok(tp / (tp + fn) > 0.9); assert.equal(fn, 1, 'only the perfect imitation is missed');
});
test('log cases: disguise, shared address, fake crawler, unknown bot, one odd habit', () => {
  const run = (s, o) => classifySession(s, { ranges, ...o });
  const steady = run(session('198.51.100.11', UA.chrome, 40, { ...fixed, path: (i) => `/p/${i}` }));
  assert.equal(steady.cls, 'scraper'); assert.ok(steady.evidence.length >= 2);
  assert.equal(run(session('192.0.2.7', UA.gpt, 3)).cls, 'ai_training');
  assert.equal(run(session('198.51.100.7', UA.gpt, 3)).cls, 'probable_auto');
  assert.equal(run(session('198.51.100.7', UA.gpt, 3, { path: () => '/.env' })).cls, 'malicious');
  assert.equal(run(session('198.51.100.7', 'NewThingBot/1.0', 3)).cls, 'probable_auto');
  assert.equal(run(session('203.0.113.9', UA.chrome, 30, fixed)).cls, 'unknown', 'a page left auto-refreshing: two hints from one habit');
  assert.equal(run(session('192.0.2.7', 'Googlebot/2.1', 3)).cls, 'search_crawler');
});
test('log lines: combined, common, IPv6, time zones, junk', () => {
  const r = parseLine('2001:db8::1 - - [24/Dec/2026:15:00:00 +0100] "GET /a?b=1 HTTP/1.1" 200 12 "-" "GPTBot/1.4"');
  assert.deepEqual([r.ip, r.path, r.status, r.ua, r.at], ['2001:db8::1', '/a?b=1', 200, 'GPTBot/1.4', Date.UTC(2026, 11, 24, 14)]);
  assert.equal(parseLine('1.2.3.4 - - [24/Dec/2026:15:00:00 +0000] "GET / HTTP/1.1" 200 12').ua, '');
  assert.equal(parseLine('1.2.3.4 - - [24/Dec/2026:15:00:00 +0000] "\\x16\\x03" 400 0 "-" "-"').status, 400);
  assert.equal(parseLine('garbage'), null);
});
