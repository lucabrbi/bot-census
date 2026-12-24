// The rolling ten-minute window. Accounts are held in memory under one-time codes, and only counts leave it.
import { createHmac, randomBytes } from 'node:crypto';
import { CONFIG, groupOf, judge } from './evidence.mjs';
import { checkObservation, GROUPS } from './schema.mjs';
import { clusterShare, hiddenAutomation, wilson } from './stats.mjs';
import { Seen } from './util.mjs';

export const BUCKET_MS = 10_000;
export const WINDOW_BUCKETS = 60;
const NAMED = 120, LOG = 400;
const ANY = ['reply', 'sectionEdit', 'langSet', 'toolBatch', 'interactive', 'nameHint', 'descHint']; // true if ever seen
const ALL = ['linkOnly', 'noLang', 'roundMs']; // true only if seen every time

export class Census {
  constructor({ quality, now = Date.now } = {}) {
    Object.assign(this, { quality, now });
    this.salt = randomBytes(32);     // New on every start, so codes cannot be matched across runs or reversed.
    this.actors = new Map(); this.discs = new Map(); this.changed = new Map();
    this.minute = new Map(); this.seen = new Map(); this.log = []; this.fresh = []; this.touched = new Set();
    this.bucket = 0;
  }
  code(src, actor) { return createHmac('sha256', this.salt).update(`${src}\0${actor}`).digest('base64url').slice(0, 16); }

  observe(o) {
    checkObservation(o);
    if (o.id != null) {
      if (!this.seen.has(o.src)) this.seen.set(o.src, new Seen(20_000));
      if (!this.seen.get(o.src).isNew(o.id)) { this.quality?.duplicate(o.src); return false; }
    }
    this.quality?.data(o.src, o.at);
    const t = this.now(), bucket = Math.floor(t / BUCKET_MS), code = this.code(o.src, o.actor);
    let a = this.actors.get(code);
    if (!a) this.actors.set(code, (a = { src: o.src, b: new Map(), count: 0, times: [], traits: {}, declared: null, disc: null }));
    a.b.set(bucket, (a.b.get(bucket) || 0) + 1); a.count++;
    if (o.at) { a.times.push(o.at); if (a.times.length > 40) a.times.shift(); }
    const tr = o.traits ?? {};
    if (tr.rate != null) a.traits.rate = tr.rate;
    for (const k of ANY) if (tr[k]) a.traits[k] = true;
    for (const k of ALL) if (tr[k] != null) a.traits[k] = (a.traits[k] ?? true) && tr[k];
    if (o.declared) a.declared = o.declared;
    this.place(a, 1);
    const m = `${o.src}|${groupOf(a.verdict)}`;
    this.minute.set(m, (this.minute.get(m) || 0) + 1);
    if (o.declared) this.note({ p: o.src, k: o.declared.group, n: this.discs.get(a.disc).n, w: o.what, u: o.url });
    return true;
  }
  note(ev) { const x = { ...ev, t: this.now() }; this.log.push(x); this.fresh.push(x); if (this.log.length > LOG) this.log.shift(); }

  // Re-judges an account and moves all its actions if the verdict changed, so no verdict is final.
  place(a, added = 0) {
    a.verdict = judge(a);
    const group = groupOf(a.verdict);
    let name = null;
    if (a.declared) {
      name = a.declared.name;
      if (!this.discs.has(`${a.src}|${group}|${name}`)) {
        let used = 0;
        for (const d of this.discs.values()) if (d.p === a.src && d.n) used++;
        if (used >= NAMED) name = 'Other bots';
      }
    }
    const key = `${a.src}|${group}|${name ?? ''}`;
    if (a.disc === key) { if (added) this.bump(key, added, added); return; }
    if (a.disc) this.bump(a.disc, -(a.count - added));
    if (!this.discs.has(key)) {
      this.discs.set(key, { key, p: a.src, k: group, n: name, why: a.declared ? (name === 'Other bots' ? 'Bots with few actions, grouped together' : a.declared.why) : null, score: a.declared?.score ?? null, c: 0 });
    }
    a.disc = key;
    this.bump(key, a.count, added);
  }
  bump(key, by, adds = 0) {
    const d = this.discs.get(key);
    d.c += by;
    const ch = this.changed.get(key) ?? { adds: 0 };
    ch.adds += adds;
    this.changed.set(key, ch);
  }

  // Exact counts from a provider, shown as they are instead of being added up here.
  gauge(src, items) {
    for (const { k, n = null, why = null, score = null, c } of items) {
      const key = `${src}|${k}|${n ?? ''}`;
      if (!this.discs.has(key)) { if (!c) continue; this.discs.set(key, { key, p: src, k, n, why, score, c: 0, fixed: true }); }
      const by = c - this.discs.get(key).c;
      if (by) this.bump(key, by, Math.max(by, 0));
    }
  }

  expire() {
    const bucket = Math.floor(this.now() / BUCKET_MS);
    if (bucket === this.bucket) return;
    this.bucket = bucket;
    const oldest = bucket - WINDOW_BUCKETS;
    for (const [code, a] of this.actors) {
      let gone = 0;
      for (const [b, n] of a.b) { if (b > oldest) break; gone += n; a.b.delete(b); }
      if (!gone) continue;
      a.count -= gone; this.bump(a.disc, -gone);
      if (!a.count) this.actors.delete(code);
    }
  }
  takeMinute() { const rows = [...this.minute].map(([k, n]) => [...k.split('|'), n]); this.minute.clear(); return rows; }

  // What changed since the last call, for browsers that already have a snapshot.
  delta() {
    this.expire();
    const discs = [];
    for (const [key, { adds }] of this.changed) {
      const d = this.discs.get(key);
      discs.push(d.sent ? { key, c: d.c, a: adds } : { key, p: d.p, k: d.k, n: d.n, why: d.why, score: d.score, c: d.c, a: adds });
      d.sent = true;
      if (!d.c) this.discs.delete(key);
    }
    this.changed.clear();
    const events = this.fresh; this.fresh = [];
    return { discs, events };
  }
  snapshot() { return [...this.discs.values()].filter((d) => d.c).map(({ key, p, k, n, why, score, c }) => ({ key, p, k, n, why, score, c })); }

  // Per-source shares, uncertainty, and a continuous test of the signals with declarations hidden.
  summary(sources) {
    const by = {};
    for (const a of this.actors.values()) {
      const s = (by[a.src] ??= { n: 0, actors: 0, groups: Object.fromEntries(Object.keys(GROUPS).map((g) => [g, 0])), clusters: [], tested: 0, caught: 0, mistaken: 0, signals: {}, sensitivity: Object.fromEntries(CONFIG.rules.sensitivity.map((t) => [t, 0])) });
      const g = groupOf(a.verdict), declared = g === 'agent' || g === 'bot';
      s.n += a.count; s.actors++; s.groups[g] += a.count;
      if (sources[a.src]?.sampled) s.clusters.push({ y: declared ? a.count : 0, n: a.count });
      if (declared) { s.tested++; if (a.verdict.blind === 'probable_auto') s.caught++; if (a.verdict.blind === 'probable_human') s.mistaken++; }
      // How many would be suspected if the bar were set elsewhere.
      if (!declared && a.verdict.lean > 0 && a.verdict.evidence.filter((e) => e.llr > 0).length >= CONFIG.rules.suspectMinFamilies) for (const t of CONFIG.rules.sensitivity) if (a.verdict.score >= t) s.sensitivity[t] += a.count;
      if (g === 'suspect') for (const e of a.verdict.evidence) if (e.llr > 0) s.signals[e.id] = (s.signals[e.id] || 0) + 1;
    }
    for (const [id, s] of Object.entries(by)) {
      const declared = s.groups.agent + s.groups.bot;
      s.kind = sources[id]?.sampled ? 'sampled' : 'observed';
      s.declared = s.kind === 'sampled' ? clusterShare(s.clusters) : { p: declared / s.n, n: s.n };
      s.hidden = hiddenAutomation({ declared, suspected: s.groups.suspect, total: s.n, caught: s.caught, tested: s.tested });
      s.mistakenRate = wilson(s.mistaken, s.tested);
      delete s.clusters;
    }
    return by;
  }
}
