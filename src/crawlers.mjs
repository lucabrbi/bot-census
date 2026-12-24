// Registry of crawlers, and the checks that tell a real one from something using its name.
// A user agent is only a claim. `ranges` and `rdns` are what turn a claim into an identification.
const CHECKED = '2026-12-24';
const C = (name, provider, purpose, cls, o = {}) => ({ name, provider, purpose, cls, token: name, checked: CHECKED, basis: 'official', ...o, match: new RegExp(o.pattern ?? name.replace(/[-]/g, '\\-'), 'i') });
const OPENAI = 'https://developers.openai.com/api/docs/bots';
const ANTHROPIC = 'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler';
const ANTHROPIC_IP = 'https://claude.com/crawling/bots.json';
const PPLX = 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers';
const AMAZON = 'https://developer.amazon.com/amazonbot', AMAZON_IP = 'https://amzndevresources.com/amazonbot';
const GOOGLE = 'https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers';
const META = 'https://developers.facebook.com/docs/sharing/webmasters/web-crawlers';

export const PURPOSES = {
  training: 'Collects pages that may train AI models', search: 'Builds a search index for AI answers', user: 'Fetches a page because a user asked',
  websearch: 'General search engine', archive: 'Open web archive, widely reused for AI training', mixed: 'Several uses, including possible AI training', optout: 'Only a robots.txt switch; never makes requests',
};
export const CRAWLERS = [
  C('GPTBot', 'OpenAI', 'training', 'ai_training', { docs: OPENAI, ranges: 'https://openai.com/gptbot.json' }),
  C('OAI-SearchBot', 'OpenAI', 'search', 'ai_retrieval', { docs: OPENAI, ranges: 'https://openai.com/searchbot.json' }),
  C('ChatGPT-User', 'OpenAI', 'user', 'ai_retrieval', { docs: OPENAI, ranges: 'https://openai.com/chatgpt-user.json' }),
  C('ClaudeBot', 'Anthropic', 'training', 'ai_training', { docs: ANTHROPIC, ranges: ANTHROPIC_IP, note: 'Anthropic publishes one address list for all its bots' }),
  C('Claude-SearchBot', 'Anthropic', 'search', 'ai_retrieval', { docs: ANTHROPIC, ranges: ANTHROPIC_IP }),
  C('Claude-User', 'Anthropic', 'user', 'ai_retrieval', { docs: ANTHROPIC, ranges: ANTHROPIC_IP }),
  C('PerplexityBot', 'Perplexity', 'search', 'ai_retrieval', { docs: PPLX, ranges: 'https://www.perplexity.ai/perplexitybot.json' }),
  C('Perplexity-User', 'Perplexity', 'user', 'ai_retrieval', { docs: PPLX, ranges: 'https://www.perplexity.ai/perplexity-user.json' }),
  C('Google-Extended', 'Google', 'optout', 'ai_training', { docs: GOOGLE, robotsOnly: true }),
  C('Amazonbot', 'Amazon', 'mixed', 'ai_training', { docs: AMAZON, ranges: `${AMAZON_IP}/amazonbot-ip-addresses.json` }),
  C('Amzn-SearchBot', 'Amazon', 'search', 'ai_retrieval', { docs: AMAZON, ranges: `${AMAZON_IP}/searchbot-ip-addresses.json` }),
  C('Amzn-User', 'Amazon', 'user', 'ai_retrieval', { docs: AMAZON, ranges: `${AMAZON_IP}/amznuser-ip-addresses.json` }),
  C('Meta-ExternalAgent', 'Meta', 'mixed', 'ai_training', { docs: META }),
  C('Meta-ExternalFetcher', 'Meta', 'user', 'ai_retrieval', { docs: META }),
  C('Bytespider', 'ByteDance', 'mixed', 'ai_training', { basis: 'reported', note: 'No official documentation found. Purpose is as widely reported.' }),
  C('CCBot', 'Common Crawl', 'archive', 'ai_training', { docs: 'https://commoncrawl.org/ccbot', ranges: 'https://index.commoncrawl.org/ccbot.json', rdns: ['.crawl.commoncrawl.org'] }),
  C('Applebot-Extended', 'Apple', 'optout', 'ai_training', { docs: 'https://support.apple.com/en-us/119829', robotsOnly: true }),
  C('Applebot', 'Apple', 'websearch', 'search_crawler', { docs: 'https://support.apple.com/en-us/119829', ranges: 'https://search.developer.apple.com/applebot.json', rdns: ['.applebot.apple.com'], note: 'Pages may also train Apple’s models unless Applebot-Extended is disallowed' }),
  C('Googlebot', 'Google', 'websearch', 'search_crawler', { docs: GOOGLE, ranges: 'https://developers.google.com/static/crawling/ipranges/common-crawlers.json', rdns: ['.googlebot.com', '.google.com'] }),
  C('bingbot', 'Microsoft', 'websearch', 'search_crawler', { docs: 'https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0', ranges: 'https://www.bing.com/toolbox/bingbot.json', rdns: ['.search.msn.com'] }),
  C('DuckDuckBot', 'DuckDuckGo', 'websearch', 'search_crawler', { docs: 'https://duckduckgo.com/duckduckgo-help-pages/results/duckduckbot', ranges: 'https://duckduckgo.com/duckduckbot.json' }),
];
export const byName = new Map(CRAWLERS.map((c) => [c.name, c]));
export const isAi = (c) => c.cls !== 'search_crawler';
// Applebot-Extended precedes Applebot in the list, so the longer name wins.
export const identify = (ua) => CRAWLERS.find((c) => !c.robotsOnly && c.match.test(ua || '')) ?? null;
// One request naming several unrelated crawlers cannot be honest.
export const namesIn = (ua) => new Set(CRAWLERS.filter((c) => !c.robotsOnly && c.match.test(ua || '')).map((c) => c.provider));

// ---------- addresses ----------
export function parseIp(text) {
  const s = String(text).trim().replace(/^::ffff:(?=\d+\.)/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) {
    const p = s.split('.').map(Number);
    return p.every((x) => x < 256) ? { v: 4, n: p.reduce((t, x) => t * 256n + BigInt(x), 0n) } : null;
  }
  if (!/^[0-9a-f:]+$/i.test(s) || !s.includes(':') || s.split('::').length > 2) return null;
  const [l, r] = s.split('::'), left = l ? l.split(':') : [], right = r ? r.split(':') : [];
  const gap = 8 - left.length - right.length;
  if (s.includes('::') ? gap < 1 : left.length !== 8) return null;
  const parts = [...left, ...Array(s.includes('::') ? gap : 0).fill('0'), ...right];
  return parts.every((x) => /^[0-9a-f]{1,4}$/i.test(x)) ? { v: 6, n: parts.reduce((t, x) => t * 65536n + BigInt(`0x${x}`), 0n) } : null;
}
export function parseRanges(json) {
  const out = [];
  for (const p of json?.prefixes ?? []) {
    const [addr, bits] = String(p.ipv4Prefix ?? p.ipv6Prefix ?? '').split('/');
    const ip = parseIp(addr);
    if (!ip) continue;
    const size = ip.v === 4 ? 32 : 128, len = bits === undefined ? size : Number(bits);
    if (!(len >= 8 && len <= size)) continue; // Ignore absurdly wide entries: they would verify anyone.
    out.push({ v: ip.v, shift: BigInt(size - len), n: ip.n >> BigInt(size - len) });
  }
  if (!out.length) throw new Error('No usable address ranges in list');
  return out;
}
export const inRanges = (ip, ranges) => ranges.some((r) => r.v === ip.v && ip.n >> r.shift === r.n);

// 'genuine': address is on the operator's list. 'impostor': it is not, or several names are claimed at once.
// 'unverifiable': the operator publishes nothing to check, or the list could not be fetched.
export function verify(crawler, ua, address, ranges) {
  if (namesIn(ua).size > 1) return 'impostor';
  const list = ranges.get(crawler.ranges), ip = parseIp(address);
  if (!list || !ip) return 'unverifiable';
  return inRanges(ip, list) ? 'genuine' : 'impostor';
}
// Reverse lookup, then forward again. Either one alone can be faked by whoever controls the address.
export async function confirmDns(crawler, address, { reverse, resolve }) {
  try {
    for (const host of await reverse(address)) {
      if (crawler.rdns?.some((s) => host.toLowerCase().endsWith(s)) && (await resolve(host)).includes(address)) return true;
    }
  } catch {}
  return false;
}

// ---------- robots.txt ----------
// Returns which registry crawlers a robots.txt names, and which it shuts out of the whole site.
const TOKENS = new Map(CRAWLERS.map((c) => [c.token.toLowerCase(), c.name]));
export function readRobots(text) {
  const named = new Set(), blocked = new Set();
  let agents = [], open = false, rules = [], blocksAll = false;
  const close = () => {
    if (rules.some((r) => !r.allow && /^\/\*?$/.test(r.path)) && !rules.some((r) => r.allow && r.path)) for (const a of agents) a === '*' ? (blocksAll = true) : blocked.add(a);
    agents = []; rules = [];
  };
  for (const raw of text.split(/\r\n|\r|\n/).slice(0, 5000)) {
    const m = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(raw);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!open) close();
      open = true;
      const name = val === '*' ? '*' : TOKENS.get(val.toLowerCase().split('/')[0]);
      if (name) { agents.push(name); if (name !== '*') named.add(name); }
    } else if (key === 'allow' || key === 'disallow') { open = false; rules.push({ allow: key === 'allow', path: val }); }
  }
  close();
  return { named: [...named], blocked: [...blocked], blocksAll };
}
