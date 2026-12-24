import { PR_AGENTS, describePr, readGithub } from '../classify.mjs';
import { Seen, iso } from '../util.mjs';
const headers = (env) => ({ accept: 'application/vnd.github+json', ...(env.GITHUB_TOKEN ? { authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) });

export function github(ctx) {
  const every = ctx.env.GITHUB_TOKEN ? 20_000 : 65_000; // 60 requests an hour without a token.
  ctx.loop('github', async () => {
    const list = await ctx.get('https://api.github.com/events?per_page=100', { headers: headers(ctx.env) });
    ctx.drip(ctx.valid('github', list, (e) => e.id && e.actor.login && e.repo.name && e.type).map(readGithub), every, ctx.observe);
    return every;
  });
}
// Counts pull requests with GitHub search, which allows ten requests a minute without a token.
export function prs(ctx) {
  const seen = new Seen(), counts = { recent: {}, day: {} }, all = { n: null, q: '' };
  const recent = [...PR_AGENTS, all].map((a) => ({ a, span: 'recent' })), day = [...PR_AGENTS, all].map((a) => ({ a, span: 'day' }));
  // The day totals move slowly, so two are refreshed for every full pass over the recent ones.
  const plan = [...recent, day[0], day[5], day[1], day[2], day[3], day[4], ...recent, day[0], day[5], ...recent, day[1], day[2], ...recent, day[3], day[4]];
  let i = 0;
  ctx.loop('prs', async () => {
    const { a, span } = plan[i % plan.length], wantItems = a.n && span === 'recent';
    const q = new URLSearchParams({ q: `is:pr ${a.q} created:>${iso(Date.now() - (span === 'day' ? 86_400_000 : 600_000))}`, sort: 'created', order: 'desc', per_page: wantItems ? '20' : '1' });
    const r = await ctx.get(`https://api.github.com/search/issues?${q}`, { headers: headers(ctx.env) });
    if (!Number.isInteger(r.total_count)) { ctx.quality.shape('prs', false); throw new Error('Reply has no total'); }
    ctx.quality.shape('prs', true);
    i++;
    if (!r.incomplete_results) { // A timed-out search undercounts, so keep the previous figure.
      counts[span][a.n ?? 'all'] = r.total_count;
      ctx.quality.data('prs');
      ctx.setFact('prs', { ...counts, agents: PR_AGENTS.map(({ n, why }) => ({ n, why })) });
      if (span === 'recent') ctx.setGauge(counts.recent);
    }
    if (wantItems) ctx.drip(r.items.filter((x) => seen.isNew(x.html_url)).map((x) => describePr(a, x)).filter(Boolean), 60_000, (ev) => ctx.census.note(ev));
    return 7500;
  });
}
