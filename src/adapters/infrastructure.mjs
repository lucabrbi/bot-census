import { day } from '../util.mjs';

// Both feeds are ever-growing counters, so activity is the difference between two readings.
function counter(ctx, id, read) {
  let last = null;
  const points = [];
  ctx.loop(id, async () => {
    const value = await read(), t = Date.now();
    if (!Number.isSafeInteger(value)) { ctx.quality.shape(id, false); throw new Error('Counter missing from reply'); }
    ctx.quality.shape(id, true); ctx.quality.data(id);
    if (last && value < last.value) { last = null; points.length = 0; } // Counter was reset; start again.
    // A long pause would smear many minutes into one point, so it is left out.
    if (last && t - last.t < 180_000) { points.push({ t, perMin: Math.round(((value - last.value) * 60_000) / (t - last.t)) }); if (points.length > 120) points.shift(); }
    last = { value, t };
    ctx.setFact(id, { points: [...points] });
    return 60_000;
  });
}
export const npm = (ctx) => counter(ctx, 'npm', async () => (await ctx.get('https://replicate.npmjs.com/')).update_seq);
export const certs = (ctx) => counter(ctx, 'certs', async () => {
  const half = 1 + Math.floor((Date.now() - Date.UTC(2026, 11, 16)) / (182.5 * 86_400_000)); // Shards cover half-years from mid-December 2026.
  const shard = `${2027 + Math.floor((half - 1) / 2)}h${((half - 1) % 2) + 1}`;
  return Number((await ctx.get(`https://mon.willow.ct.letsencrypt.org/${shard}/checkpoint`, { as: 'text' })).split('\n')[1]);
});
export function scans(ctx) {
  ctx.loop('scans', async () => {
    const rows = await ctx.get(`https://isc.sans.edu/api/dailysummary/${day(Date.now() - 14 * 86_400_000)}/${day(Date.now() - 86_400_000)}?json`);
    const days = ctx.valid('scans', rows, (r) => r.date && +r.records > 0).map((r) => ({ date: r.date, records: +r.records, sources: +r.sources, sensors: +r.targets }));
    if (!days.length) throw new Error('No daily summary yet');
    ctx.setFact('scans', { ...days.at(-1), days });
    return 3600_000;
  });
}
