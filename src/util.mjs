export const UA = 'bot-census/2.0 (local activity viewer)';
// Unreferenced, so a source waiting to retry never keeps a stopped program running.
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());

export class HttpError extends Error {
  constructor(res) {
    super(`HTTP ${res.status}`);
    this.status = res.status;
    if (res.status === 403 || res.status === 429) {
      const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000 - Date.now();
      const after = Number(res.headers.get('retry-after')) * 1000;
      this.limited = true;
      this.message = 'Rate limited, waiting';
      this.waitMs = Math.min(Math.max(after || 0, res.headers.get('x-ratelimit-remaining') === '0' ? reset : 0, 30_000), 3_600_000);
    }
  }
}

// Remembers the last `max` ids it was shown.
export class Seen {
  constructor(max = 5000) { this.max = max; this.set = new Set(); }
  isNew(id) {
    if (this.set.has(id)) return false;
    this.set.add(id);
    if (this.set.size > this.max) this.set.delete(this.set.values().next().value);
    return true;
  }
}

export const clip = (s, max = 110) => {
  const chars = [...String(s ?? '').replace(/\s+/g, ' ').trim()];
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
};
export const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
export const day = (ms) => iso(ms).slice(0, 10);

// What adapters are given. `fetch` and `wait` can be swapped in tests.
export function makeContext({ census, quality, store, setFact, setGauge, fetch: f = fetch, wait = sleep, env = process.env, running = () => true }) {
  const ctx = {
    census, quality, store, setFact, setGauge, env,
    get running() { return running(); },
    observe: (o) => census.observe(o),
    async get(url, { headers = {}, as = 'json', timeout = 25_000 } = {}) {
      const res = await f(url, { headers: { 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) });
      if (!res.ok) { await res.body?.cancel(); throw new HttpError(res); }
      return as === 'json' ? res.json() : as === 'text' ? res.text() : as === 'raw' ? res : Buffer.from(await res.arrayBuffer());
    },
    // Runs `step` until stopped. It returns ms until its next run; failures back off up to five minutes.
    async loop(id, step) {
      if (!quality.s[id].startedAt) quality.start(id);
      let fails = 0;
      while (running()) {
        let ms;
        try { ms = await step(); fails = 0; quality.ok(id); } catch (err) {
          if (!running()) return;
          ms = err.waitMs ?? Math.min(5000 * 2 ** fails++, 300_000);
          quality.fail(id, err.message, err.limited);
        }
        await wait(ms);
      }
    },
    // Keeps records that have every named field and reports the rest as a format problem.
    valid(id, list, test) { return list.filter((x) => { let good = false; try { good = Boolean(test(x)); } catch {} quality.shape(id, good); return good; }); },
    // Spreads a polled batch over `ms`, so a poll doesn't land as one clump.
    drip(items, ms, emit) { items.forEach((x, i) => setTimeout(() => running() && emit(x), (i / items.length) * ms).unref?.()); },
  };
  return ctx;
}
