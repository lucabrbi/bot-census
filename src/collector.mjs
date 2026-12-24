// Runs every adapter and turns what they collect into what the dashboard asks for.
import { ADAPTERS } from './adapters/index.mjs';
import { Census } from './census.mjs';
import { PR_AGENTS } from './classify.mjs';
import { CRAWLERS, PURPOSES } from './crawlers.mjs';
import { CONFIG } from './evidence.mjs';
import { Quality, incidentText } from './quality.mjs';
import { REJECTED, SOURCES } from './registry.mjs';
import { CLASSES, GROUPS, VERSION } from './schema.mjs';
import { clusterShare, comparable, shareDifference, wilson } from './stats.mjs';
import { makeContext } from './util.mjs';

export class Collector {
  constructor({ store, now = Date.now, env = process.env, fetch, adapters = ADAPTERS }) {
    Object.assign(this, { store, now, adapters });
    this.quality = new Quality(SOURCES, store, now);
    this.census = new Census({ quality: this.quality, now });
    this.facts = {}; this.dirty = new Set(); this.summary = {}; this.running = false;
    this.minute = Math.floor(now() / 60_000);
    this.ctx = makeContext({ census: this.census, quality: this.quality, store, env, ...(fetch && { fetch }),
      setFact: (k, v) => { this.facts[k] = v; this.dirty.add(k); }, setGauge: (r) => this.setPrs(r), running: () => this.running });
  }
  start() {
    this.running = true;
    for (const [id, run] of Object.entries(this.adapters)) {
      try { run(this.ctx); } catch (err) { this.quality.start(id); this.quality.fail(id, err.message); } // One broken source never stops the rest.
    }
    this.timers = [setInterval(() => this.tick(), 1000), setInterval(() => this.summarise(), 5000), setInterval(() => this.store.prune(this.now()), 3600_000)];
  }
  stop() { this.running = false; this.timers?.forEach(clearInterval); this.flushMinute(false); }

  setPrs(recent) {
    this.prs = recent;
    const agents = PR_AGENTS.filter((a) => recent[a.n] != null), items = agents.map((a) => ({ k: 'agent', n: a.n, why: a.why, score: 75, c: recent[a.n] }));
    // The remainder only means something once every agent has been counted.
    if (recent.all != null && agents.length === PR_AGENTS.length) items.push({ k: 'unknown', c: Math.max(0, recent.all - items.reduce((s, x) => s + x.c, 0)) });
    this.census.gauge('prs', items);
  }
  tick() {
    this.quality.tick();
    const m = Math.floor(this.now() / 60_000);
    if (m !== this.minute) this.flushMinute(true);
  }
  // A minute cut short by a stop or a pause is stored with what it saw, but marked as incomplete.
  flushMinute(whole) {
    const shares = Object.fromEntries(Object.entries(this.summary).filter(([, s]) => s.n > 200).map(([id, s]) => [id, s.declared.p]));
    const coverage = this.quality.closeMinute(this.minute, shares).map(([id, ok]) => [id, ok && whole]);
    this.store.addMinute(this.minute, this.census.takeMinute(), coverage);
    this.minute = Math.floor(this.now() / 60_000);
  }
  summarise() {
    const s = this.census.summary(SOURCES);
    if (this.prs?.all) {
      const agent = PR_AGENTS.reduce((t, a) => t + (this.prs[a.n] ?? 0), 0);
      s.prs = { n: this.prs.all, actors: null, groups: { agent, bot: 0, suspect: 0, human: 0, unknown: Math.max(0, this.prs.all - agent) }, kind: 'observed', declared: { p: agent / this.prs.all, n: this.prs.all }, hidden: null };
    }
    this.summary = s; this.dirty.add('summary');
  }
  snapshot() {
    return { now: this.now(), discs: this.census.snapshot(), log: this.census.log.slice(-200), facts: this.publicFacts(), summary: this.summary, sources: this.sources(), minutes: this.minutes(120) };
  }
  // Large research facts are served by /api/crawlers instead of being pushed to every page.
  publicFacts() { const { robots, honeypot, goaccess, ranges, mysite, radar, ...rest } = this.facts; return rest; }
  delta() {
    const { discs, events } = this.census.delta(), msg = {};
    if (discs.length) msg.discs = discs;
    if (events.length) msg.events = events;
    if (this.dirty.has('summary')) { msg.summary = this.summary; msg.sources = this.sources(); }
    if ([...this.dirty].some((d) => d !== 'summary')) msg.facts = this.publicFacts();
    this.dirty.clear();
    return Object.keys(msg).length ? { ...msg, now: this.now() } : null;
  }
  sources() { return this.quality.report(); }

  // Per minute: declared and suspected machines, and whether every live feed was healthy.
  minutes(back) {
    const from = Math.floor(this.now() / 60_000) - back, out = new Map();
    const at = (m) => { if (!out.has(m)) out.set(m, { m, bots: 0, suspect: 0, rest: 0, down: [] }); return out.get(m); };
    for (const r of this.store.minutes(from)) at(r.minute)[r.grp === 'agent' || r.grp === 'bot' ? 'bots' : r.grp === 'suspect' ? 'suspect' : 'rest'] += r.n;
    for (const c of this.store.coverage(from)) if (!c.ok && c.src !== 'prs') at(c.minute).down.push(SOURCES[c.src]?.name ?? c.src);
    return [...out.values()].sort((a, b) => a.m - b.m);
  }

  api = {
    minutes: () => this.minutes(120),
    sources: () => ({ sources: Object.values(SOURCES).map((s) => ({ ...s, staleMs: undefined, health: this.quality.report()[s.id], summary: this.summary[s.id] ?? null })), rejected: REJECTED,
      incidents: this.store.incidents().map((i) => ({ ...i, text: incidentText(i.type), name: SOURCES[i.src]?.name ?? 'Collector' })) }),
    method: () => ({ version: VERSION, classes: CLASSES, groups: GROUPS, config: CONFIG }),
    infrastructure: () => ({ npm: this.facts.npm ?? null, certs: this.facts.certs ?? null, scans: this.facts.scans ?? null }),
    history: () => {
      const from = Math.floor(this.now() / 3600_000) - 72, rows = {};
      for (const r of this.store.hours(from)) { const x = ((rows[r.src] ??= {})[r.hour] ??= { h: r.hour, declared: 0, n: 0, good: 0 }); x.n += r.n; if (r.grp === 'agent' || r.grp === 'bot') x.declared += r.n; }
      for (const c of this.store.coverageHours(from)) if (rows[c.src]?.[c.hour]) rows[c.src][c.hour].good = c.good;
      return Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, Object.values(v)]));
    },
    compare: (q) => {
      const pick = (id) => { const s = SOURCES[id], x = this.summary[id]; return s?.map ? { ...s, n: x?.n ?? 0, p: x?.declared?.p, lo: x?.declared?.lo ?? x?.declared?.p, hi: x?.declared?.hi ?? x?.declared?.p } : null; };
      const a = pick(q.get('a')), b = pick(q.get('b'));
      if (!a || !b) return { ok: false, reason: 'Pick two sources from the list.' };
      const verdict = comparable(a, b);
      return verdict.ok ? { ...verdict, ...shareDifference(a, b), a: { name: a.name, p: a.p }, b: { name: b.name, p: b.p } } : verdict;
    },
    crawlers: () => this.crawlers(),
  };

  crawlers() {
    const files = this.facts.robots ?? [], crawls = {};
    for (const f of files) (crawls[f.crawl] ??= []).push(f);
    const share = (fs, name, i) => clusterShare(fs.map((f) => ({ y: f.counts[name]?.[i] ?? 0, n: f.sites })));
    const robots = Object.entries(crawls).sort(([a], [b]) => a.localeCompare(b)).map(([crawl, fs]) => ({
      crawl, files: fs.length, sites: fs.reduce((s, f) => s + f.sites, 0), wildcard: share(fs, '*', 1),
      crawlers: Object.fromEntries(CRAWLERS.map((c) => [c.name, { named: share(fs, c.token, 0), blocked: share(fs, c.token, 1) }])),
    }));
    const pots = this.facts.honeypot ?? [], sum = {};
    for (const r of pots) { const x = (sum[r.crawler] ??= { crawler: r.crawler, genuine: 0, impostor: 0, unverifiable: 0 }); x[r.verdict] += r.hits; }
    const days = [...new Set(pots.map((r) => r.day))].sort();
    return {
      registry: CRAWLERS.map(({ match, cls, ...c }) => ({ ...c, cls: CLASSES[cls], purposeText: PURPOSES[c.purpose], list: (this.facts.ranges ?? {})[c.ranges] ?? null })),
      robots, honeypot: { days, rows: Object.values(sum).map((r) => ({ ...r, fake: wilson(r.impostor, r.impostor + r.genuine) })), daily: pots },
      goaccess: this.facts.goaccess ?? null, mysite: this.facts.mysite ?? null, radar: this.facts.radar ?? null,
    };
  }
}
