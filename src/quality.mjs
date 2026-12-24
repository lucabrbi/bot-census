// Watches every source and tells a change in the world apart from a fault in collection.
import { robustZ } from './stats.mjs';

const TEXT = {
  failure: 'Source not answering', rate_limit: 'Rate limited', stale: 'No new data', schema: 'Data format changed',
  duplicates: 'Unusually many duplicates', clock: 'Timestamps out of range', gap: 'Collector was paused',
  spike: 'Activity well above usual', drop: 'Activity well below usual', drift: 'Mix of verdicts shifted',
};
export const COLLECTION_FAULTS = ['failure', 'rate_limit', 'stale', 'schema', 'gap'];

export class Quality {
  constructor(sources, store, now = Date.now) {
    Object.assign(this, { sources, store, now });
    this.s = {}; this.open = new Map(); this.lastTick = now();
    for (const id of Object.keys(sources)) this.s[id] = { state: 'waiting', error: null, okAt: null, dataAt: null, startedAt: null, seen: 0, dups: 0, bad: 0, badTimes: 0, recent: [], dirty: false, volume: 0 };
    store.closeLeftovers(now());
  }
  start(id) { this.s[id].startedAt = this.now(); this.s[id].dirty = true; }
  setup(id) { this.s[id].state = 'setup'; }
  ok(id) { const s = this.s[id]; s.state = 'ok'; s.error = null; s.okAt = this.now(); this.clear(id, 'failure'); this.clear(id, 'rate_limit'); }
  fail(id, message, limited = false) {
    const s = this.s[id];
    s.state = 'failing'; s.error = message; s.dirty = true;
    this.raise(id, limited ? 'rate_limit' : 'failure', message);
  }
  // Record shape check. A field that vanishes from most records means the provider changed its format.
  shape(id, good) {
    const s = this.s[id];
    s.recent.push(good); if (s.recent.length > 100) s.recent.shift();
    if (!good) s.bad++;
    const bad = s.recent.filter((x) => !x).length / s.recent.length;
    if (s.recent.length >= 20 && bad > 0.2) { s.dirty = true; this.raise(id, 'schema', `${Math.round(bad * 100)}% of recent records lack an expected field`); } else if (bad < 0.05) this.clear(id, 'schema');
  }
  data(id, eventTime) {
    const s = this.s[id], t = this.now();
    s.dataAt = t; s.seen++; s.volume++;
    if (eventTime != null && (!Number.isFinite(eventTime) || eventTime > t + 600_000 || eventTime < t - 86_400_000)) s.badTimes++;
  }
  duplicate(id) { this.s[id].dups++; }

  raise(src, type, detail) {
    const key = `${src}|${type}`;
    if (this.open.has(key)) return;
    this.open.set(key, this.store.openIncident(src, type, this.now(), detail ?? TEXT[type]));
  }
  clear(src, type) {
    const key = `${src}|${type}`, id = this.open.get(key);
    if (id == null) return;
    this.store.closeIncident(id, this.now()); this.open.delete(key);
  }

  // Every second: notice pauses (the computer slept) and quiet sources.
  tick() {
    const t = this.now(), pause = t - this.lastTick;
    this.lastTick = t;
    if (pause > 20_000) {
      const id = this.store.openIncident('collector', 'gap', t - pause, `Nothing was collected for ${Math.round(pause / 1000)} s, most likely because the computer slept`);
      this.store.closeIncident(id, t);
      for (const s of Object.values(this.s)) s.dirty = true;
    }
    for (const [id, s] of Object.entries(this.s)) {
      if (!s.startedAt || s.state === 'setup') continue;
      const quiet = t - Math.max((this.sources[id].live ? s.dataAt : s.okAt) ?? 0, s.startedAt);
      if (quiet > this.sources[id].staleMs) { s.dirty = true; this.raise(id, 'stale', `No new data for ${Math.round(quiet / 1000)} s`); } else this.clear(id, 'stale');
    }
    return pause > 20_000;
  }

  // At each minute's end: is this minute trustworthy, and is it unusual?
  // Returns [src, ok] pairs. A minute that is not ok is stored as missing, never as zero.
  closeMinute(minute, shares = {}) {
    const out = [];
    for (const [id, s] of Object.entries(this.s)) {
      if (!this.sources[id].map || !s.startedAt) continue;
      const ok = s.state === 'ok' && !s.dirty && s.startedAt < minute * 60_000;
      if (ok && id !== 'prs') {
        const z = robustZ(s.volume, this.store.usualMinutes(id, minute));
        for (const [type, hit] of [['spike', z > 6], ['drop', z < -6]]) {
          if (hit) this.raise(id, type, `${s.volume} in the last minute, ${Math.abs(z).toFixed(0)} deviations from usual. The source is healthy, so this looks real.`); else if (z != null) this.clear(id, type);
        }
      }
      const total = s.seen + s.dups;
      if (total > 500 && s.dups / total > 0.9) this.raise(id, 'duplicates'); else this.clear(id, 'duplicates');
      if (s.seen > 100 && s.badTimes / s.seen > 0.2) this.raise(id, 'clock', `${s.badTimes} of ${s.seen} records`); else this.clear(id, 'clock');
      const d = shares[id];
      if (ok && d) {
        s.usualShare = s.usualShare == null ? d : s.usualShare * 0.99 + d * 0.01;
        if (Math.abs(d - s.usualShare) > 0.25) this.raise(id, 'drift', `Automated share is ${Math.round(d * 100)}%, usually ${Math.round(s.usualShare * 100)}%`); else this.clear(id, 'drift');
      }
      out.push([id, ok]);
      s.volume = 0; s.dirty = false;
    }
    return out;
  }
  report() {
    return Object.fromEntries(Object.entries(this.s).map(([id, s]) => [id, {
      state: s.state === 'ok' && this.open.has(`${id}|stale`) ? 'stale' : s.state,
      error: s.error, okAt: s.okAt, dataAt: s.dataAt, seen: s.seen, dups: s.dups, bad: s.bad,
      open: [...this.open.keys()].filter((k) => k.startsWith(`${id}|`)).map((k) => TEXT[k.split('|')[1]]),
    }]));
  }
}
export const incidentText = (t) => TEXT[t] ?? t;
