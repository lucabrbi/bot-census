// Classifies visitors to a website from its access log, using what they claim, where they come from and how they behave.
import { identify, verify } from './crawlers.mjs';

const LINE = /^(\S+) \S+ \S+ \[([^\]]+)\] "(?:([A-Z]+) (\S*)[^"]*|[^"]*)" (\d{3}) \S+(?: "([^"]*)" "((?:[^"\\]|\\.)*)")?/;
const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
export function parseLine(line) {
  const m = LINE.exec(line);
  if (!m) return null;
  const d = /^(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(m[2]);
  if (!d) return null;
  const mon = MONTHS.indexOf(d[2]) / 3;
  if (mon < 0) return null;
  const off = (d[7] === '-' ? -1 : 1) * (Number(d[8]) * 60 + Number(d[9]));
  return { ip: m[1], at: Date.UTC(+d[3], mon, +d[1], +d[4], +d[5], +d[6]) - off * 60_000, method: m[3] ?? '', path: m[4] ?? '', status: +m[5], ua: m[7] ?? '' };
}

const MONITORS = /UptimeRobot|Pingdom|StatusCake|Site24x7|BetterUptime|Better Stack|DatadogSynthetics|updown\.io|HetrixTools/i;
const DRIVERS = /HeadlessChrome|PhantomJS|Puppeteer|Playwright|Selenium|Electron\/.*Headless/i;
const SCRIPTS = /^$|^-$|curl\/|wget\/|python-requests|python-urllib|aiohttp|httpx|Go-http-client|okhttp|axios\/|node-fetch|undici|libwww|Java\/|Scrapy|colly|Ruby|PHP\//i;
const OTHER_BOTS = /bot\b|crawler|spider|slurp|fetcher|archiver/i;
const PROBES = /\/\.env|\/\.git|wp-login|xmlrpc\.php|wp-config|phpmyadmin|\/cgi-bin|\/actuator|\.\.\/|%2e%2e|etc\/passwd|\/vendor\/phpunit|\/solr\/|\/boaform|\.(?:bak|sql|old)(?:$|\?)/i;
const ASSET = /\.(?:css|js|mjs|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|map|mp4|webm)(?:$|\?)/i;

export const emptySession = (ip, ua) => ({ ip, ua, n: 0, times: [], assets: 0, errors: 0, probes: 0, robots: false, paths: new Set() });
export function addRequest(s, r) {
  s.n++; s.times.push(r.at); if (s.times.length > 200) s.times.shift();
  if (ASSET.test(r.path)) s.assets++;
  if (r.status >= 400) s.errors++;
  if (PROBES.test(r.path)) s.probes++;
  if (/^\/robots\.txt/.test(r.path)) s.robots = true;
  if (s.paths.size < 500) s.paths.add(r.path);
  return s;
}
function spacing(times) {
  if (times.length < 10) return null;
  const t = [...times].sort((a, b) => a - b), g = t.slice(1).map((x, i) => x - t[i]), mean = g.reduce((a, b) => a + b, 0) / g.length;
  return { mean, cv: mean ? Math.sqrt(g.reduce((a, x) => a + (x - mean) ** 2, 0) / g.length) / mean : 0 };
}

// `sharedIp`: several different browsers use this address, so it is likely an office, VPN or mobile network.
export function classifySession(s, { ranges = new Map(), sharedIp = false, dnsConfirmed = false } = {}) {
  const ev = [], add = (id, text) => ev.push({ id, text });
  const out = (cls, score, extra = {}) => ({ cls, score, evidence: ev, crawler: null, verdict: null, ...extra });
  const crawler = identify(s.ua);
  if (s.probes) add('probe', `${s.probes} requests for files attackers look for`);
  if (crawler) {
    let verdict = verify(crawler, s.ua, s.ip, ranges);
    if (verdict !== 'genuine' && dnsConfirmed) verdict = 'genuine';
    add('claimed', `Calls itself ${crawler.name}`);
    const x = { crawler: crawler.name, verdict };
    if (verdict === 'genuine') { add('address', `Address belongs to ${crawler.provider}`); return out(crawler.cls, 97, x); }
    if (verdict === 'impostor') { add('address', `Address is not one of ${crawler.provider}’s`); return s.probes ? out('malicious', 92, x) : out('probable_auto', 85, x); }
    add('address', `${crawler.provider} publishes no address list to check against`);
    return s.probes ? out('malicious', 80, x) : out(crawler.cls, 55, x);
  }
  if (s.probes >= 2 || (s.probes && s.probes / s.n > 0.3)) return out('malicious', 85);
  if (DRIVERS.test(s.ua)) { add('driver', 'User agent names a browser automation tool'); return out('browser_automation', 85); }
  const sp = spacing(s.times), steady = sp && sp.cv < 0.15 && sp.mean > 2000;
  if (MONITORS.test(s.ua)) { add('monitor', 'User agent names a monitoring service'); if (steady) add('clockwork', 'Requests arrive at a fixed interval'); return out('monitor', steady ? 85 : 65); }
  if (SCRIPTS.test(s.ua)) { add('script', 'User agent is a scripting library, or empty'); return s.n >= 20 && s.paths.size >= 15 ? out('scraper', 80) : out('probable_auto', 70); }
  if (OTHER_BOTS.test(s.ua)) { add('selfnamed', 'User agent calls itself a bot'); return out('probable_auto', 75); }

  // From here the visitor claims to be an ordinary browser. One odd habit is not enough to call it a bot.
  let pts = 0;
  if (steady) { add('clockwork', 'Requests arrive at a fixed interval'); pts += 35; }
  if (sp && s.n >= 60 && sp.mean < 1000 && s.assets / s.n < 0.1) { add('fast', 'Many pages a minute'); pts += sharedIp ? 10 : 30; }
  // Refreshing one page loads nothing new because browsers cache, so this needs several pages.
  if (s.n >= 15 && s.assets === 0 && s.paths.size >= 5) { add('noassets', 'Never loads images, styles or scripts'); pts += 30; }
  if (s.robots) { add('robots', 'Read robots.txt, which browsers do not'); pts += 30; }
  if (s.n >= 20 && s.errors / s.n > 0.5) { add('errors', 'Most requests fail'); pts += 15; }
  if (sharedIp) { add('shared', 'Address is shared by several browsers, so volume counts for less'); }
  if (pts >= 60) return s.paths.size >= 15 ? out('scraper', Math.min(pts, 80)) : steady && s.paths.size <= 3 ? out('monitor', Math.min(pts, 70)) : out('probable_auto', Math.min(pts, 80));
  if (!pts && s.n >= 3 && s.assets / s.n > 0.3) { add('assets', 'Loads pages the way a browser does'); return out('probable_human', 65); }
  return out('unknown', pts);
}
