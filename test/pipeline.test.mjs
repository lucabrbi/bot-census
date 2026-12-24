import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ADAPTERS } from '../src/adapters/index.mjs';
import { sseData } from '../src/adapters/knowledge.mjs';
import { BUCKET_MS, Census, WINDOW_BUCKETS } from '../src/census.mjs';
import { Collector } from '../src/collector.mjs';
import { Quality } from '../src/quality.mjs';
import { SOURCES } from '../src/registry.mjs';
import { comparable } from '../src/stats.mjs';
import { Store } from '../src/store.mjs';
import { HttpError, Seen, makeContext } from '../src/util.mjs';

const T0 = 1_800_000_000_000;
const clock = (t = T0) => { const f = () => f.t; f.t = t; return f; };
const bot = (n, id) => ({ src: 'wiki', id, actor: n, what: 'edited', declared: { group: 'bot', name: n, why: 'flag', score: 95 } });

test('census: duplicates dropped, window expires, totals stay consistent', () => {
  const now = clock(), c = new Census({ now });
  assert.equal(c.observe(bot('B', 1)), true); assert.equal(c.observe(bot('B', 1)), false);
  c.observe({ src: 'wiki', id: 2, actor: 'ann' });
  assert.deepEqual(c.delta().discs.map((d) => [d.key, d.c]), [['wiki|bot|B', 1], ['wiki|unknown|', 1]]);
  assert.equal(c.delta().discs.length, 0);
  now.t += BUCKET_MS * (WINDOW_BUCKETS + 1);
  assert.deepEqual(c.delta().discs.map((d) => d.c), [0, 0]); assert.equal(c.actors.size, 0);
});
test('census: a verdict reverses when new evidence arrives, moving earlier actions', () => {
  const c = new Census({ now: clock() });
  c.observe({ src: 'bluesky', id: 1, actor: 'x', traits: { noLang: true, langSet: false } });
  assert.equal(c.snapshot()[0].k, 'unknown');
  c.observe({ src: 'bluesky', id: 2, actor: 'x', traits: { noLang: true, langSet: false, rate: 200 } });
  assert.deepEqual(c.snapshot().map((d) => [d.k, d.c]), [['suspect', 2]]);
  c.observe({ src: 'bluesky', id: 3, actor: 'x', traits: { noLang: false, langSet: true, rate: 200, reply: true } });
  assert.deepEqual(c.snapshot().map((d) => [d.k, d.c]), [['unknown', 3]]);
});
test('census: nothing sent to the page names an undeclared account', () => {
  const c = new Census({ now: clock() });
  for (let i = 0; i < 3; i++) c.observe({ src: 'bluesky', id: i, actor: 'did:secret', what: 'private words', url: 'https://secret.example', traits: { rate: 300, noLang: true } });
  const out = JSON.stringify([c.delta(), c.snapshot(), c.summary(SOURCES), c.log]);
  assert.ok(out.includes('suspect') && !/secret|private words/.test(out));
});
test('census: summary marks samples and gives them an interval', () => {
  const c = new Census({ now: clock() });
  for (let i = 0; i < 40; i++) { c.observe({ ...bot(`b${i % 5}`, `m${i}`), src: 'mastodon' }); c.observe({ src: 'mastodon', id: `p${i}`, actor: `p${i}` }); c.observe(bot(`w${i}`, i)); }
  const s = c.summary(SOURCES);
  assert.equal(s.mastodon.kind, 'sampled'); assert.ok(s.mastodon.declared.lo < 0.5 && s.mastodon.declared.hi > 0.5);
  assert.equal(s.wiki.kind, 'observed'); assert.equal(s.wiki.declared.lo, undefined);
  assert.equal(s.wiki.mistakenRate.p, 0);
});
test('census: provider counts replace, not add', () => {
  const c = new Census({ now: clock() });
  c.gauge('prs', [{ k: 'agent', n: 'Codex', c: 10 }]); c.gauge('prs', [{ k: 'agent', n: 'Codex', c: 7 }]);
  assert.equal(c.snapshot()[0].c, 7);
});

test('quality: a pause, an outage and a real surge are told apart', () => {
  const now = clock(T0 - (T0 % 60_000)), store = new Store(), q = new Quality(SOURCES, store, now);
  const minute = (n) => { for (let i = 0; i < 60; i++) { now.t += 1000; for (let k = 0; k < n; k++) q.data('wiki', now.t); q.tick(); } const m = now.t / 60_000 - 1; const cov = q.closeMinute(m); store.addMinute(m, [['wiki', 'bot', n * 60]], cov); return Object.fromEntries(cov).wiki; };
  q.start('wiki'); q.ok('wiki'); minute(2);
  for (let i = 0; i < 20; i++) assert.equal(minute(2), true);
  const types = () => store.incidents().map((i) => [i.src, i.type]);
  assert.deepEqual(types(), []);
  minute(40); assert.deepEqual(types(), [['wiki', 'spike']]);
  minute(2);
  q.fail('wiki', 'HTTP 500'); assert.equal(minute(0), false, 'an outage is missing data'); assert.ok(types().some((t) => t[1] === 'failure') && !types().some((t) => t[1] === 'drop'));
  q.ok('wiki'); minute(2); assert.equal(store.incidents().find((i) => i.type === 'failure').ended != null, true);
  now.t += 600_000; q.tick(); assert.ok(types().some((t) => t[0] === 'collector' && t[1] === 'gap')); assert.equal(minute(2), false);
});
test('quality: missing fields, silence and bad clocks are reported', () => {
  const now = clock(), store = new Store(), q = new Quality(SOURCES, store, now), has = (t) => store.incidents().some((i) => i.type === t);
  q.start('wiki'); q.ok('wiki');
  for (let i = 0; i < 40; i++) q.shape('wiki', i < 20); assert.ok(has('schema'));
  for (let i = 0; i < 200; i++) q.data('wiki', 5); q.closeMinute(T0 / 60_000 + 5); assert.ok(has('clock'));
  for (let i = 0; i < 70; i++) { now.t += 1000; q.tick(); } assert.ok(has('stale')); assert.equal(q.report().wiki.state, 'stale');
});
test('store: missing minutes stay missing, and counts add across a restart', () => {
  const s = new Store();
  s.addMinute(100, [['wiki', 'bot', 5]], [['wiki', true]]); s.addMinute(100, [['wiki', 'bot', 3]], [['wiki', false]]);
  assert.equal(s.minutes(0)[0].n, 8); assert.equal(s.coverage(0)[0].ok, 0); assert.equal(s.hours(0)[0].n, 8);
  assert.equal(s.minutes(101).length, 0);
});
test('store: database survives reopening and holds no identities', () => {
  const dir = mkdtempSync(join(tmpdir(), 'census-'));
  try {
    const f = join(dir, 'd', 'c.db'); let s = new Store(f);
    s.setCrawlerDay('honeypot', '2026-12-01', [{ crawler: 'GPTBot', verdict: 'genuine', hits: 2, sources: 1 }]);
    s.setCrawlerDay('honeypot', '2026-12-01', [{ crawler: 'GPTBot', verdict: 'genuine', hits: 3, sources: 1 }]); s.close();
    s = new Store(f); assert.equal(s.crawlerDays('honeypot')[0].hits, 3); s.close();
  } finally { rmSync(dir, { recursive: true }); }
});

test('every source down: the app runs, says so, and shows no numbers', async () => {
  const store = new Store(), { wiki, bluesky, ...polled } = ADAPTERS; // These two hold their own connections.
  const c = new Collector({ store, env: {}, adapters: polled, fetch: async () => { throw new Error('offline'); } });
  c.start(); await new Promise((r) => setTimeout(r, 100));
  c.summarise(); c.flushMinute(true);
  const h = c.sources();
  for (const id of Object.keys(polled).filter((x) => !['mysite', 'radar', 'honeypot'].includes(x))) assert.equal(h[id].state, 'failing', id);
  assert.deepEqual([h.mysite.state, h.radar.state], ['setup', 'setup']);
  assert.equal(c.snapshot().discs.length, 0); assert.ok(store.coverage(0).every((r) => !r.ok));
  for (const [name, f] of Object.entries(c.api)) assert.ok(JSON.stringify(f(new URLSearchParams())), name);
  c.stop();
});
test('one adapter that crashes on start does not stop the others', () => {
  const c = new Collector({ store: new Store(), env: {}, adapters: { npm: () => { throw new Error('bug'); }, certs: (ctx) => ctx.quality.ok('certs') } });
  c.start(); assert.equal(c.sources().npm.error, 'bug'); assert.equal(c.sources().certs.state, 'ok'); c.stop();
});
test('rate limits are honoured from the reply', () => {
  const e = new HttpError(new Response('', { status: 429, headers: { 'retry-after': '120' } }));
  assert.deepEqual([e.limited, e.waitMs], [true, 120_000]);
});
const replyWith = (body) => async () => Response.json(body);
test('radar: reads the documented reply and rejects a changed one', async () => {
  const run = async (body) => {
    const store = new Store(), c = new Collector({ store, env: { CLOUDFLARE_API_TOKEN: 'test' }, adapters: { radar: ADAPTERS.radar }, fetch: replyWith(body) });
    c.start(); await new Promise((r) => setTimeout(r, 30)); c.stop(); return c;
  };
  assert.deepEqual((await run({ result: { summary_0: { GPTBot: '30.5', ClaudeBot: '20' } } })).facts.radar[0], { n: 'GPTBot', share: 0.305 });
  assert.equal((await run({ result: {} })).sources().radar.state, 'failing');
});
test('your own log: read, verified, followed, and free of addresses', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'census-'));
  try {
    const f = join(dir, 'access.log'), d = new Date(), mon = d.toLocaleString('en', { month: 'short', timeZone: 'UTC' });
    const line = (ip, ua) => `${ip} - - [${String(d.getUTCDate()).padStart(2, '0')}/${mon}/${d.getUTCFullYear()}:00:00:01 +0000] "GET / HTTP/1.1" 200 1 "-" "${ua}"\n`;
    writeFileSync(f, line('192.0.2.5', 'GPTBot/1.4') + line('198.51.100.77', 'GPTBot/1.4'));
    let steps = 0;
    const store = new Store(), facts = {}, q = new Quality(SOURCES, store), live = { on: true };
    const ctx = makeContext({ census: null, quality: q, store, setFact: (k, v) => { facts[k] = v; }, env: { ACCESS_LOG: f }, running: () => live.on, fetch: replyWith({ prefixes: [{ ipv4Prefix: '192.0.2.0/24' }] }),
      wait: async () => { if (facts.mysite && ++steps === 1) appendFileSync(f, line('192.0.2.6', 'GPTBot/1.4')); await new Promise((r) => setTimeout(r, 5)); } });
    ADAPTERS.ranges(ctx); ADAPTERS.mysite(ctx);
    await new Promise((r) => setTimeout(r, 250)); live.on = false;
    const by = Object.fromEntries(facts.mysite.crawlers.map((r) => [r.verdict, r.hits]));
    assert.deepEqual(by, { genuine: 2, impostor: 1 }); assert.ok(!JSON.stringify(facts.mysite).includes('198.51'));
  } finally { rmSync(dir, { recursive: true }); }
});
test('every adapter is described, and every described source has an adapter', () => {
  assert.deepEqual(Object.keys(ADAPTERS).sort(), Object.keys(SOURCES).sort());
  for (const s of Object.values(SOURCES)) for (const k of ['name', 'provider', 'category', 'method', 'every', 'coverage', 'reliability', 'licence', 'limits', 'event', 'actor', 'unit']) assert.ok(s[k], `${s.id} lacks ${k}`);
});
test('Seen forgets oldest first', () => { const s = new Seen(2); assert.deepEqual(['a', 'b', 'a', 'c', 'a'].map((x) => s.isNew(x)), [true, true, false, true, true]); });
test('stream parser joins split chunks and split characters', async () => {
  const b = new TextEncoder().encode('event: m\ndata: {"a":"é"}\n\ndata: 2\n'), out = [];
  for await (const d of sseData([b.slice(0, 22), b.slice(22, 23), b.slice(23)])) out.push(d);
  assert.deepEqual(out, ['{"a":"é"}', '2']);
});
test('one map changeset is never compared with one wiki edit', () => {
  assert.match(comparable({ ...SOURCES.osm, n: 1000 }, { ...SOURCES.wiki, n: 1000 }).reason, /units differ/);
});
