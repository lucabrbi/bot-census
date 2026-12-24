import { gunzipSync } from 'node:zlib';
import { parseChangesets, readOsm, readWiki } from '../classify.mjs';
import { HttpError, UA, iso } from '../util.mjs';

export async function* sseData(chunks) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of chunks) {
    buf += dec.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trimEnd();
      buf = buf.slice(nl + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
}
export function wiki(ctx) {
  ctx.loop('wiki', async () => {
    const ctl = new AbortController();
    let dog = setTimeout(() => ctl.abort(), 30_000);
    try {
      const res = await fetch('https://stream.wikimedia.org/v2/stream/recentchange', { headers: { 'user-agent': UA, accept: 'text/event-stream' }, signal: ctl.signal });
      if (!res.ok) throw new HttpError(res);
      ctx.quality.ok('wiki');
      for await (const data of sseData(res.body)) {
        if (!ctx.running) return 0;
        clearTimeout(dog); dog = setTimeout(() => ctl.abort(), 30_000);
        let e; try { e = JSON.parse(data); } catch { continue; }
        for (const x of ctx.valid('wiki', [e], (y) => y.type && y.user && y.server_name && y.timestamp && y.meta)) { const o = readWiki(x); if (o) ctx.observe(o); }
      }
    } catch (err) { if (ctl.signal.aborted) throw new Error('Stream went quiet, reconnecting'); throw err; } finally { clearTimeout(dog); }
    return 1000; // The server closes streams every so often; just reconnect.
  });
}
export function osm(ctx) {
  const root = 'https://planet.openstreetmap.org/replication/changesets';
  let next = null;
  ctx.loop('osm', async () => {
    const latest = Number(/sequence: (\d+)/.exec(await ctx.get(`${root}/state.yaml`, { as: 'text' }))?.[1]);
    if (!latest) throw new Error('No sequence number in state file');
    next = Math.max(next ?? latest - 1, latest - 9); // After a pause, catch up on ten minutes at most.
    for (; next <= latest; next++) {
      const path = String(next).padStart(9, '0').replace(/(...)(...)(...)/, '$1/$2/$3');
      const sets = parseChangesets(gunzipSync(await ctx.get(`${root}/${path}.osm.gz`, { as: 'buffer' })).toString());
      ctx.drip(ctx.valid('osm', sets, (c) => c.id && c.uid && c.created_at).filter((c) => +c.num_changes > 0).map(readOsm), 50_000, ctx.observe);
    }
    return 60_000;
  });
}
export function pageviews(ctx) {
  ctx.loop('pageviews', async () => {
    const d = (back) => iso(Date.now() - back * 86_400_000).slice(0, 10).replaceAll('-', '') + '00';
    const base = 'https://wikimedia.org/api/rest_v1/metrics/pageviews/aggregate/all-projects/all-access';
    const [user, spider, automated] = await Promise.all(['user', 'spider', 'automated'].map(async (agent) => {
      const { items } = await ctx.get(`${base}/${agent}/daily/${d(15)}/${d(0)}`);
      return new Map(ctx.valid('pageviews', items, (x) => x.timestamp && Number.isFinite(x.views)).map((x) => [x.timestamp.slice(0, 8), x.views]));
    }));
    ctx.setFact('pageviews', [...user.keys()].filter((k) => spider.has(k) && automated.has(k)).sort().slice(-14).map((k) => ({ d: k, user: user.get(k), spider: spider.get(k), automated: automated.get(k) })));
    return 3600_000;
  });
}
