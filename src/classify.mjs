// Turns each platform's records into observations: who acted, what they declare, and traits worth weighing.
// Names appear only inside `declared`, so an account that does not declare itself automated is never named.
import { clip } from './util.mjs';

const NAME_HINT = /(?:^|[^a-z])(?:bot|rss|feed|alerts?|auto(?:post|mated)?)(?:[^a-z]|$)|bot$|bot\./i;
const DESC_HINT = /\b(?:bot|automated|auto-?posts?|rss)\b/i;
const NOT_BOT = /\b(?:not|isn['’]?t|no) (?:a |an )?(?:bots?|automated)\b/i;
export const nameHint = (...names) => names.some((n) => NAME_HINT.test(n || ''));
export const descHint = (text) => DESC_HINT.test(text || '') && !NOT_BOT.test(text);
export function lifetimeRate(posts, created, now = Date.now()) {
  const days = (now - Date.parse(created)) / 86_400_000;
  return Number.isFinite(days) && Number.isFinite(posts) && days >= 3 ? posts / days : null; // Too new to judge.
}
const says = (group, name, why, score) => ({ group, name, why, score });

// ---------- Wikimedia ----------
const WIKI_TOOLS = [[/QuickStatements/i, 'QuickStatements'], [/OpenRefine/i, 'OpenRefine']];
export function readWiki(e) {
  // "categorize" entries are echoes of an edit already counted.
  if (!['edit', 'new', 'log'].includes(e.type) || e.meta?.domain === 'canary') return null;
  const c = e.comment || '', verb = e.type === 'new' ? 'created' : e.type === 'log' ? `logged ${e.log_type || 'action'} on` : 'edited';
  const traits = {
    sectionEdit: /\.wikipedia\.org$/.test(e.server_name) && /^\/\*(?! ?wb)/.test(c),
    toolBatch: /OAuth CID|toolforge|toollabs|\bAWB\b|\bJWB\b/i.test(c), nameHint: /bot\b/i.test(e.user),
  };
  const base = { src: 'wiki', traits, id: e.meta?.id, at: e.timestamp * 1000, actor: `${e.server_name}/${e.user}`, what: clip(`${verb} ${e.title} (${e.server_name})`), url: e.title_url };
  if (e.bot) return { ...base, declared: says('bot', e.user, 'Edit carries the wiki’s own bot flag', 95) };
  const tool = WIKI_TOOLS.find(([re]) => re.test(c));
  if (tool) return { ...base, actor: `${base.actor}#${tool[1]}`, declared: says('bot', tool[1], 'Edit summary names a batch-editing tool', 75) };
  return base;
}

// ---------- GitHub ----------
const AI_APPS = {
  'copilot': 'GitHub Copilot', 'copilot-swe-agent': 'GitHub Copilot', 'copilot-pull-request-reviewer': 'GitHub Copilot', 'claude': 'Claude Code',
  'cursor': 'Cursor', 'devin-ai-integration': 'Devin', 'google-labs-jules': 'Jules', 'chatgpt-codex-connector': 'Codex',
  'gemini-code-assist': 'Gemini Code Assist', 'coderabbitai': 'CodeRabbit', 'sourcery-ai': 'Sourcery', 'greptile-apps': 'Greptile',
};
const AI_BRANCHES = { claude: 'Claude Code', codex: 'Codex', copilot: 'GitHub Copilot', cursor: 'Cursor', devin: 'Devin', jules: 'Jules' };
const GH_VERBS = {
  PushEvent: 'pushed to', PullRequestEvent: 'updated a pull request in', IssuesEvent: 'updated an issue in', IssueCommentEvent: 'commented in',
  PullRequestReviewEvent: 'reviewed code in', PullRequestReviewCommentEvent: 'commented on code in', CreateEvent: 'created a branch or tag in',
  DeleteEvent: 'deleted a branch or tag in', ReleaseEvent: 'published a release in', ForkEvent: 'forked', WatchEvent: 'starred', CommitCommentEvent: 'commented on a commit in',
};
export function readGithub(e) {
  const login = e.actor.login, isApp = login.endsWith('[bot]'), key = login.replace(/\[bot\]$/, '').toLowerCase();
  const base = { src: 'github', id: e.id, actor: login, what: clip(`${GH_VERBS[e.type] || 'acted in'} ${e.repo.name}`), url: `https://github.com/${e.repo.name}` };
  // "Copilot" is GitHub's own reserved login; the other names only count as app accounts.
  if ((isApp && Object.hasOwn(AI_APPS, key)) || login === 'Copilot') return { ...base, declared: says('agent', AI_APPS[key], 'Acts through the agent’s own GitHub app', 95) };
  const ref = e.payload?.pull_request?.head?.ref ?? e.payload?.ref;
  const prefix = /^(?:refs\/heads\/)?([a-z]+)\//.exec(typeof ref === 'string' ? ref : '')?.[1];
  if (prefix && Object.hasOwn(AI_BRANCHES, prefix)) {
    // A separate actor, so the same person's other work is not counted as the agent's.
    return { ...base, actor: `${login}#${prefix}`, declared: says('agent', AI_BRANCHES[prefix], `Branch name starts with “${prefix}/”`, 75) };
  }
  if (isApp) return { ...base, declared: says('bot', login.slice(0, -5), 'Account is a GitHub app', 95) };
  return { ...base, traits: { nameHint: nameHint(login) } };
}
export const PR_AGENTS = [
  { n: 'Claude Code', q: '"Generated with Claude Code"', why: 'Description contains “Generated with Claude Code”' },
  { n: 'Codex', q: 'head:codex/', why: 'Branch name starts with “codex/”' }, { n: 'Cursor', q: 'head:cursor/', why: 'Branch name starts with “cursor/”' },
  { n: 'Devin', q: 'head:devin/', why: 'Branch name starts with “devin/”' }, { n: 'GitHub Copilot', q: 'head:copilot/', why: 'Branch name starts with “copilot/”' },
];
export function describePr(agent, item) {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(item?.html_url || '');
  return m && { p: 'prs', k: 'agent', n: agent.n, w: clip(`opened “${item.title}” in ${m[1]}`), u: item.html_url };
}

// ---------- social ----------
export const slimProfile = (p) => ({
  did: p.did, handle: p.handle, labels: p.labels?.map(({ val, neg }) => ({ val, neg })),
  rate: lifetimeRate(p.postsCount, p.createdAt), nameHint: nameHint(p.handle, p.displayName), descHint: descHint(p.description),
});
export function slimPost(e) {
  const r = e.commit.record ?? {}, made = String(r.createdAt ?? '');
  return { rkey: e.commit.rkey, at: e.time_us / 1000, reply: !!r.reply, langs: !!r.langs?.length, whole: /(?:\.0+|:\d\d)(?:Z|[+-]\d\d:?\d\d)$/.test(made),
    link: /external/.test(r.embed?.$type ?? '') || (r.facets ?? []).some((f) => f.features?.some((x) => /#link$/.test(x.$type))) };
}
export function readBluesky(p, post) {
  const base = { src: 'bluesky', id: `${p.did}/${post.rkey}`, at: post.at, actor: p.did };
  const labels = p.labels ?? [];
  const traits = { rate: p.rate, nameHint: p.nameHint, descHint: p.descHint, reply: post.reply, linkOnly: post.link, noLang: !post.langs, langSet: post.langs, roundMs: post.whole };
  if (!labels.some((l) => l.val === 'bot' && !l.neg)) return { ...base, traits };
  // Accounts can ask not to be shown to logged-out viewers. Count them, don't name them.
  const hidden = labels.some((l) => l.val === '!no-unauthenticated');
  return { ...base, traits, what: 'posted', url: hidden ? undefined : `https://bsky.app/profile/${p.did}/post/${post.rkey}`, declared: says('bot', hidden ? 'Unlisted bots' : p.handle, 'Account labels itself a bot', 90) };
}
export function readMastodon(s, host) {
  const a = s.account, acct = a.acct.includes('@') ? a.acct : `${a.acct}@${host}`;
  const base = { src: 'mastodon', id: s.uri, at: Date.parse(s.created_at), actor: acct, traits: {
    rate: lifetimeRate(a.statuses_count, a.created_at), nameHint: nameHint(a.acct.split('@')[0], a.display_name), descHint: descHint(String(a.note ?? '').replace(/<[^>]+>/g, ' ')),
    reply: !!s.in_reply_to_id, linkOnly: !!s.card || /<a [^>]*href="[^"]*"(?![^>]*(?:mention|hashtag))/.test(s.content ?? ''),
  } };
  return a.bot ? { ...base, what: 'posted', url: s.url || undefined, declared: says('bot', acct, 'Account declares itself automated', 90) } : base;
}
export function readLemmy(kind, x) {
  const c = x.creator, item = x[kind], host = new URL(c.actor_id).host;
  const base = { src: 'lemmy', id: item.ap_id, at: Date.parse(item.published), actor: c.actor_id, traits: {
    nameHint: nameHint(c.name, c.display_name), descHint: descHint(c.bio), reply: kind === 'comment',
  } };
  return c.bot_account ? { ...base, what: kind === 'post' ? clip(`posted “${item.name}”`) : 'commented', url: item.ap_id, declared: says('bot', `${c.name}@${host}`, 'Account declares itself automated', 90) } : base;
}
export const readHn = (h) => ({ src: 'hn', id: h.objectID, at: h.created_at_i * 1000, actor: h.author, traits: { nameHint: nameHint(h.author), reply: h._tags.includes('comment') } });

// ---------- OpenStreetMap ----------
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos|#\d+);/g, (_, x) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[x] ?? String.fromCodePoint(+x.slice(1)));
export function parseChangesets(xml) {
  return [...xml.matchAll(/<changeset ([^>]*?)(?:\/>|>([\s\S]*?)<\/changeset>)/g)].map(([, head, body = '']) => {
    const attr = Object.fromEntries([...head.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], decode(m[2])]));
    const tags = Object.fromEntries([...body.matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)].map((m) => [decode(m[1]), decode(m[2])]));
    return { ...attr, tags };
  });
}
export function readOsm(c) {
  const by = c.tags.created_by ?? '';
  const base = { src: 'osm', id: c.id, at: Date.parse(c.created_at), actor: c.uid, what: clip(`made ${c.num_changes} map changes`), url: `https://www.openstreetmap.org/changeset/${c.id}` };
  if (/^(yes|true|1)$/i.test(c.tags.bot ?? '')) return { ...base, declared: says('bot', c.user, 'Changeset is tagged as made by a bot', 90) };
  return { ...base, traits: { interactive: /^(iD|StreetComplete|SCEE|Every ?Door|Vespucci|Go Map|MapComplete|OsmAnd|Organic Maps|CoMaps|Rapid)/i.test(by), nameHint: /bot\b/i.test(c.user ?? ''), toolBatch: /upload\.py|osmapi|bulk|import/i.test(by) } };
}
