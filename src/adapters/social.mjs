import { readBluesky, readHn, readLemmy, readMastodon, slimPost, slimProfile } from '../classify.mjs';
import { sleep } from '../util.mjs';

export function bluesky(ctx) {
  const TTL = 6 * 3600_000, known = new Map(), waiting = new Map();
  let lookupFailing = null;
  (async () => {
    let fails = 0;
    while (ctx.running) {
      const dids = [...waiting.keys()].slice(0, 25);
      if (!dids.length) { await sleep(300); continue; }
      try {
        const q = dids.map((d) => `actors=${encodeURIComponent(d)}`).join('&');
        const { profiles } = await ctx.get(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles?${q}`);
        for (const p of ctx.valid('bluesky', profiles, (x) => x.did && x.handle && x.createdAt)) {
          known.set(p.did, { p: slimProfile(p), at: Date.now() });
          if (known.size > 60_000) known.delete(known.keys().next().value);
        }
        // Accounts the lookup doesn't return stay uncounted instead of being guessed.
        for (const did of dids) { const hit = known.get(did); if (hit) for (const post of waiting.get(did)) ctx.observe(readBluesky(hit.p, post)); waiting.delete(did); }
        fails = 0; if (lookupFailing) { lookupFailing = null; ctx.quality.ok('bluesky'); }
        await sleep(waiting.size > 200 ? 150 : 400);
      } catch (err) {
        // Posts wait in the queue, so one failed request loses nothing. Repeated ones are a fault.
        if (fails++ || err.limited) { lookupFailing = `Profile lookups: ${err.message}`; ctx.quality.fail('bluesky', lookupFailing, err.limited); }
        await sleep(err.waitMs ?? Math.min(1000 * 3 ** (fails - 1), 300_000));
      }
    }
  })();
  const HOSTS = ['jetstream2.us-east', 'jetstream1.us-east', 'jetstream2.us-west', 'jetstream1.us-west'];
  let attempt = 0;
  ctx.loop('bluesky', () => new Promise((_, reject) => {
    const ws = new WebSocket(`wss://${HOSTS[attempt++ % HOSTS.length]}.bsky.network/subscribe?wantedCollections=app.bsky.feed.post`);
    let last = Date.now();
    const end = (msg) => { clearInterval(dog); try { ws.close(); } catch {} reject(new Error(msg)); };
    const dog = setInterval(() => { if (!ctx.running) end('Stopped'); else if (Date.now() - last > 30_000) end('Stream went quiet, reconnecting'); }, 5000);
    ws.onopen = () => { if (!lookupFailing) ctx.quality.ok('bluesky'); };
    ws.onerror = () => end('Connection failed, retrying');
    ws.onclose = () => end('Connection closed, reconnecting');
    ws.onmessage = ({ data }) => {
      last = Date.now();
      let e; try { e = JSON.parse(data); } catch { return; }
      if (e.kind !== 'commit' || e.commit?.operation !== 'create') return;
      const post = slimPost(e), hit = known.get(e.did);
      if (hit && Date.now() - hit.at < TTL) return ctx.observe(readBluesky(hit.p, post));
      if (waiting.has(e.did)) waiting.get(e.did).push(post); else if (waiting.size < 5000) waiting.set(e.did, [post]);
    };
  }));
}

export function mastodon(ctx) {
  const HOSTS = ['mas.to', 'fosstodon.org'], since = {};
  ctx.loop('mastodon', async () => {
    const got = await Promise.allSettled(HOSTS.map(async (host) => {
      const list = await ctx.get(`https://${host}/api/v1/timelines/public?limit=40${since[host] ? `&since_id=${since[host]}` : ''}`);
      if (!Array.isArray(list)) throw new Error('Unexpected reply');
      if (list[0]) since[host] = encodeURIComponent(list[0].id);
      return ctx.valid('mastodon', list, (s) => s.uri && s.account.acct && s.created_at).map((s) => readMastodon(s, host));
    }));
    ctx.drip(got.flatMap((r) => r.value ?? []), 30_000, ctx.observe);
    const bad = got.findIndex((r) => r.status === 'rejected');
    if (bad >= 0) throw new Error(`${HOSTS[bad]}: ${got[bad].reason.message}`);
    return 30_000;
  });
}

export function lemmy(ctx) {
  ctx.loop('lemmy', async () => {
    const base = 'https://lemmy.world/api/v3', q = 'list?type_=All&sort=New&limit=50';
    const [{ comments }, { posts }] = await Promise.all([ctx.get(`${base}/comment/${q}`), ctx.get(`${base}/post/${q}`)]);
    // On the first poll the list reaches further back than the ten-minute window.
    const recent = (x, k) => Date.parse(x[k].published) > Date.now() - 600_000;
    const read = (k, list) => ctx.valid('lemmy', list, (x) => x.creator.actor_id && x[k].ap_id && x[k].published && 'bot_account' in x.creator).filter((x) => recent(x, k)).map((x) => readLemmy(k, x));
    ctx.drip([...read('comment', comments), ...read('post', posts)], 60_000, ctx.observe);
    return 60_000;
  });
}

export function hn(ctx) {
  ctx.loop('hn', async () => {
    const from = Math.floor(Date.now() / 1000) - 900;
    const { hits } = await ctx.get(`https://hn.algolia.com/api/v1/search_by_date?tags=(story,comment)&hitsPerPage=500&numericFilters=created_at_i>${from}`);
    ctx.drip(ctx.valid('hn', hits, (h) => h.objectID && h.author && h.created_at_i && h._tags).map(readHn), 60_000, ctx.observe);
    return 60_000;
  });
}
