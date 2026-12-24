// The pages behind the map. Each one states what a figure measures, over what period, and how sure it is.
import { bars, el, intervals, num, pct, shareTrend } from './charts.js';

const get = async (p) => { const r = await fetch(`api/${p}`); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const h = (tag, text) => el(tag, { textContent: text });
const soft = (text) => el('p', { className: 'soft', textContent: text });
const count = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
const link = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent: text });
const key = (...items) => el('div', { className: 'key' }, ...items.map(([color, text]) => el('span', {}, el('i', { className: `dot ${color}` }), text)));
function table(head, rows) {
  return el('div', { className: 'wide' }, el('table', { className: 'data' }, el('thead', {}, el('tr', {}, ...head.map((t) => el('th', { scope: 'col', textContent: t })))),
    el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c, i) => el(i ? 'td' : 'th', {}, ...(Array.isArray(c) ? c : [c ?? 'Not published']))))))));
}
const ci = (d) => (d.lo == null ? pct(d.p) : `${pct(d.p)} (${pct(d.lo)} to ${pct(d.hi)})`);
const ago = (t) => { if (!t) return 'never'; const s = Math.round((Date.now() - t) / 1000); return s < 90 ? `${Math.max(s, 0)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const month = (crawl) => { const [, , y, w] = crawl.split('-'); return new Date(Date.UTC(+y, 0, 4 + (w - 1) * 7)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const date = (d) => new Date(`${d}T12:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

async function crawlers() {
  const c = await get('crawlers'), out = [];
  const info = new Map(c.registry.map((r) => [r.name, r]));
  out.push(h('h2', 'What AI crawlers are doing, and who only pretends to be one'),
    el('p', { className: 'lead', textContent: 'No public feed shows AI crawlers across the whole web. These are four separate, real views of them. Each measures something different, so they are never added together.' }));

  const pot = c.honeypot;
  out.push(h('h3', 'Who is really behind the crawler names'));
  if (pot.rows.length) {
    const rows = pot.rows.map((r) => ({ ...r, total: r.genuine + r.impostor + r.unverifiable })).sort((a, b) => b.total - a.total);
    const ai = rows.filter((r) => !/Search engine/.test(info.get(r.crawler).cls)), g = ai.reduce((s, r) => s + r.genuine, 0), f = ai.reduce((s, r) => s + r.impostor, 0);
    out.push(soft(`Requests to volunteer honeypots, ${pot.days.length > 1 ? `${date(pot.days[0])} to ` : ''}${date(pot.days.at(-1))}. Each address was checked against the operator’s official list, then discarded. ${g + f ? `Of ${num(g + f)} requests naming an AI crawler that could be checked, ${pct(f, g + f)} came from somewhere else.` : ''} Honeypots attract attackers, and one attacker can send thousands of requests, so expect far fewer fakes on an ordinary site.`),
      key(['agent', 'Genuine'], ['bot', 'Fake'], ['unknown', 'Cannot be checked']),
      bars(rows.map((r) => ({ label: r.crawler, note: info.get(r.crawler).provider, value: `${count(r.total, 'request')}${!r.fake ? '' : r.fake.n < 20 ? `, ${r.impostor} fake` : `, ${pct(r.fake.p)} fake`}`,
        parts: [{ v: r.genuine / r.total, color: 'agent' }, { v: r.impostor / r.total, color: 'bot' }, { v: r.unverifiable / r.total, color: 'unknown' }],
        tip: [`Genuine: ${num(r.genuine)}`, `Fake: ${num(r.impostor)}`, `Cannot be checked: ${num(r.unverifiable)}`] })), 1.03));
  } else out.push(soft('Collecting the last ten days, one gentle request at a time. The first day appears after about a minute.'));

  out.push(h('h3', 'Which crawlers websites shut out'));
  if (c.robots.length) {
    const last = c.robots.at(-1), first = c.robots.length > 1 ? c.robots[0] : null;
    const rows = c.registry.map((r) => ({ r, now: last.crawlers[r.name].blocked, was: first?.crawlers[r.name].blocked })).filter((x) => x.now && x.now.p > 0).sort((a, b) => b.now.p - a.now.p);
    const max = Math.max(...rows.map((x) => Math.max(x.now.hi, x.was?.p ?? 0))) * 1.05;
    out.push(soft(`Share of websites whose robots.txt closes the whole site to each crawler. Sampled: ${num(last.sites)} random sites with rules from the ${month(last.crawl)} crawl${first ? `, compared with ${num(first.sites)} from ${month(first.crawl)}` : ''}. Bars show 95% intervals. This is what sites ask for, not proof that crawlers obey.`),
      el('div', { className: 'key' }, el('span', {}, el('i', { className: 'dot agent' }), month(last.crawl)), ...(first ? [el('span', {}, '○ ', month(first.crawl))] : [])),
      intervals(rows.map(({ r, now, was }) => ({ label: r.name, note: r.provider, now, was, value: ci(now),
        tip: [`Now: ${ci(now)}`, was && `${month(first.crawl)}: ${ci(was)}`, was && (now.lo > was.hi || now.hi < was.lo ? 'The change is larger than sampling error.' : 'The change is within sampling error.'), r.purposeText] })), max),
      soft(`${ci(last.wildcard)} close their site to every crawler. ${c.robots.length} crawls sampled so far.`));
  } else out.push(soft('Sampling robots.txt files from Common Crawl. The first results take a minute or two.'));

  out.push(h('h3', 'Real visits to one real website'));
  if (c.goaccess) {
    const g = c.goaccess, rows = [...g.rows].sort((a, b) => b.hits - a.hits);
    out.push(el('p', { className: 'soft' }, `GoAccess publishes a report on its own site’s traffic. From ${g.from.replaceAll('/', ' ')} to ${g.to.replaceAll('/', ' ')} it served ${num(g.total)} requests, and ${pct(g.crawlers + (g.ai ?? 0), g.total)} came from crawlers. One site cannot stand for the web, and names are as claimed because addresses are hidden. Source: `, link('https://rt.goaccess.io/', 'rt.goaccess.io'), '.'),
      key(['agent', 'AI crawler'], ['bot', 'Search engine crawler']),
      bars(rows.map((r) => { const i = info.get(r.crawler), search = /Search engine/.test(i.cls); return { label: r.crawler, note: i.purposeText, value: `${count(r.hits, 'request')}, ${count(r.sources, 'visitor')}`, parts: [{ v: r.hits, color: search ? 'bot' : 'agent' }] }; })));
  } else out.push(soft('Loading the report…'));

  out.push(h('h3', 'Live visits to your own website'));
  if (c.mysite) {
    const m = c.mysite, sum = {};
    for (const r of m.crawlers) { const x = (sum[r.crawler] ??= { genuine: 0, impostor: 0, unverifiable: 0 }); x[r.verdict] += r.hits; }
    const rows = Object.entries(sum).map(([n, r]) => ({ n, r, t: r.genuine + r.impostor + r.unverifiable })).sort((a, b) => b.t - a.t);
    out.push(soft('Counted from your access log. Addresses are checked in memory and never saved.'));
    if (rows.length) out.push(key(['agent', 'Genuine'], ['bot', 'Fake'], ['unknown', 'Cannot be checked']), bars(rows.map(({ n, r, t }) => ({ label: n, note: info.get(n).provider, value: count(t, 'request'), parts: [{ v: r.genuine, color: 'agent' }, { v: r.impostor, color: 'bot' }, { v: r.unverifiable, color: 'unknown' }] }))));
    else out.push(soft('No known crawler has visited yet.'));
  } else out.push(el('p', { className: 'soft' }, 'If you run a site, this shows GPTBot, ClaudeBot and others as they visit, with fakes marked. Start with ', h('code', 'ACCESS_LOG=/path/to/access.log npm start'), '.'));
  if (c.radar) out.push(h('h3', 'AI crawlers across Cloudflare’s network'), soft('Share of AI bot requests over the last 7 days, as published by Cloudflare Radar.'), bars(c.radar.slice(0, 15).map((r) => ({ label: r.n, value: pct(r.share), parts: [{ v: r.share, color: 'agent' }] }))));
  else out.push(el('p', { className: 'soft' }, 'For the widest view, Cloudflare Radar covers millions of sites. It needs a free API token: ', h('code', 'CLOUDFLARE_API_TOKEN=… npm start'), '. That connection is written but has not been tried with a real token.'));

  out.push(el('p', { className: 'note', textContent: 'A crawler visit is not AI use. It does not show that a page entered a training set, or that any model learned from it.' }));
  out.push(h('h3', 'Crawler registry'), soft('Purposes come from each operator’s own documentation, checked on the date shown. A user agent is only a claim; the address list is what proves it.'),
    table(['Crawler', 'Operator', 'What it is for', 'How it is proven', 'Checked'], c.registry.map((r) => [
      [r.docs ? link(r.docs, r.name) : r.name], r.provider, [r.purposeText, ...(r.note ? [el('small', { textContent: r.note })] : [])],
      r.robotsOnly ? 'Never makes requests' : r.list ? [`${num(r.list.count)} address ranges`, el('small', { textContent: `fetched ${ago(r.list.fetched)}${r.rdns ? ', reverse DNS too' : ''}` })] : r.ranges ? 'List not loaded' : 'No list published here',
      [r.checked, el('small', { textContent: r.basis === 'official' ? 'official documentation' : 'press reports only' })]])));
  return out;
}

let choice = { a: 'bluesky', b: 'mastodon' };
async function compare() {
  const [{ sources }, hist] = await Promise.all([get('sources'), get('history')]);
  const live = sources.filter((s) => s.map && s.summary), out = [], nowHour = Math.floor(Date.now() / 3600_000);
  out.push(h('h2', 'How automated is each platform?'),
    el('p', { className: 'lead', textContent: 'Last 10 minutes, grouped by kind. Even inside a group, platforms can count different things, so check a pair at the bottom of the page before comparing them.' }),
    key(['bot', 'Declared: they say so'], ['suspect', 'Suspected: inferred from behaviour'], ['unknown', 'Modelled: if hidden bots are as easy to spot as declared ones']));
  for (const group of [...new Set(live.map((s) => s.group))]) {
    const mine = live.filter((s) => s.group === group);
    out.push(h('h3', group === 'Developer' ? 'Developer platforms' : `${group} platforms`), bars(mine.map((s) => {
      const x = s.summary, sus = x.groups.suspect / x.n, m = x.hidden?.modelled, extra = m ? Math.max(0, m.p - x.declared.p - sus) : 0;
      return { label: s.name, note: `${s.sampled ? 'Sample' : 'Complete feed'}, ${num(x.n)} ${s.unit}`, parts: [{ v: x.declared.p, color: 'bot' }, { v: sus, color: 'suspect' }, { v: extra, color: 'unknown' }],
        value: s.id === 'hn' ? 'has no bot labels' : `${ci(x.declared)} declared`,
        tip: [`Declared (${x.kind}): ${ci(x.declared)}`, `Suspected (inferred): ${pct(sus)}`, m ? `Modelled total: ${pct(m.p)} (${pct(m.lo)} to ${pct(m.hi)})` : `No modelled total. ${x.hidden?.why ?? 'This source has no account data.'}`, m && `If hidden bots are half as easy to spot: ${pct(x.hidden.halfAsEasy)}`, s.limits] };
    }), 1));
    out.push(el('div', { className: 'cols' }, ...mine.filter((s) => hist[s.id] && s.id !== 'hn').map((s) => el('div', {}, h('h4', s.name), el('small', { textContent: 'Declared share by hour' }), shareTrend(hist[s.id], nowHour, s.name)))));
  }
  const pick = (k) => { const e = el('select', { 'aria-label': k === 'a' ? 'First source' : 'Second source' }, ...live.map((s) => el('option', { value: s.id, textContent: s.name }))); e.value = choice[k]; e.onchange = () => { choice[k] = e.value; ask(); }; return e; };
  const answer = el('p', { id: 'answer' });
  async function ask() {
    const r = await get(`compare?a=${choice.a}&b=${choice.b}`);
    if (!r.ok) { answer.textContent = `Not a fair comparison. ${r.reason}`; return; }
    const [hi, lo] = r.d >= 0 ? [r.a, r.b] : [r.b, r.a], d = Math.abs(r.d) * 100;
    const [x, y] = r.d >= 0 ? [r.lo, r.hi] : [-r.hi, -r.lo];
    answer.textContent = `${hi.name}: ${pct(hi.p)} declared. ${lo.name}: ${pct(lo.p)}. ${r.clear ? `The gap is ${d.toFixed(1)} points (95% interval ${(x * 100).toFixed(1)} to ${(y * 100).toFixed(1)}).` : 'The gap is within sampling error, so there is no clear difference.'} ${r.note}`;
  }
  out.push(h('h3', 'Compare two sources'), el('div', { className: 'pick' }, pick('a'), 'with', pick('b')), answer);
  await ask();
  return out;
}

async function sourcesView() {
  const [{ sources, rejected, incidents }, inf] = await Promise.all([get('sources'), get('infrastructure')]);
  const running = sources.filter((s) => s.health.state !== 'setup'), good = running.filter((s) => s.health.state === 'ok').length;
  const LABEL = { ok: 'Working', failing: 'Failing', stale: 'No new data', waiting: 'Starting', setup: 'Needs setup' };
  const latest = (f) => f?.points?.at(-1)?.perMin;
  return [
    h('h2', `${good} of ${running.length} sources working`),
    el('p', { className: 'lead', textContent: 'This covers places that publish usable data. It is not the whole web, and nothing here should be read as a share of the internet.' }),
    el('div', { className: 'wide' }, table(['Source', 'Status', 'What it covers', 'Type', 'Records', 'Limits'], sources.map((s) => [
      [s.url ? link(s.url, s.name) : s.name, el('small', { textContent: s.provider })],
      [el('span', { className: `state ${s.health.state}`, textContent: LABEL[s.health.state] }), el('small', { textContent: s.health.state === 'setup' ? s.setup : s.health.error ?? (s.health.open.length ? s.health.open.join(', ') : `last success ${ago(Math.max(s.health.okAt, s.health.dataAt))}`) })],
      [s.coverage, el('small', { textContent: `${s.method}. Updates: ${s.every.toLowerCase()}.` })],
      [s.category, el('small', { textContent: s.sampled ? 'Sampled' : 'Complete' }), el('small', { textContent: `Reliability: ${s.reliability.toLowerCase()}` })],
      [s.health.seen ? num(s.health.seen) : '–', el('small', { textContent: s.health.seen ? `${num(s.health.dups)} duplicates dropped, ${num(s.health.bad)} malformed` : '' })],
      [s.limits, el('small', { textContent: `Licence: ${s.licence}` })]]))),
    h('h3', 'What went wrong, and when'), soft('Collection faults are kept apart from real changes. Minutes with a fault are stored as missing, never as zero.'),
    incidents.length ? table(['Source', 'What happened', 'Detail', 'Started', 'Ended'], incidents.slice(0, 25).map((i) => [i.name, i.text, i.detail, new Date(i.began).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), i.ended ? new Date(i.ended).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Still open'])) : soft('Nothing yet.'),
    h('h3', 'The machinery underneath'), soft('Busy infrastructure is not the same as busy people or bots. These show the web being changed, with no way to tell by whom.'),
    el('div', { className: 'cols' },
      el('div', {}, h('h4', latest(inf.npm) != null ? `${num(latest(inf.npm))} a minute` : 'Measuring…'), soft('Package changes in the npm registry')),
      el('div', {}, h('h4', latest(inf.certs) != null ? `${num(latest(inf.certs))} a minute` : 'Measuring…'), soft('Entries added to one large certificate log')),
      el('div', {}, h('h4', inf.scans ? `${num(inf.scans.sources)} addresses` : 'Loading…'), soft(inf.scans ? `caught probing ${num(inf.scans.sensors)} targets on ${date(inf.scans.date)}, ${(inf.scans.records / 1e6).toFixed(1)} million attempts` : ''))),
    h('h3', 'Checked and turned down'), table(['Source', 'Why'], rejected),
  ];
}

async function method() {
  const [m, { sources }] = await Promise.all([get('method'), get('sources')]);
  const live = sources.filter((s) => s.map), b = m.config.bands, r = m.config.rules, cal = m.config.calibrated;
  const tested = live.filter((s) => s.summary?.tested >= 5);
  return [
    h('h2', 'How a verdict is reached'),
    el('p', { className: 'lead', textContent: 'An account that declares itself automated is believed. For everyone else, several independent signs are weighed. Without enough evidence the answer is Unknown, not “person”.' }),
    el('div', { className: 'cols' },
      el('div', {}, h('h4', 'Suspected bot'), soft(`Score of ${r.suspectMinScore} or more from at least ${r.suspectMinFamilies} different kinds of evidence. One odd habit is never enough. Suspects are counted, never named.`)),
      el('div', {}, h('h4', 'Probably a person'), soft(`Score of ${r.humanMinScore} or more towards ordinary use. No source here can prove someone is human, so “Verified human” is always empty.`)),
      el('div', {}, h('h4', 'Never final'), soft('Each new action re-judges the account. If the verdict changes, its earlier actions move with it.'))),
    h('h3', 'Is it any good? A test that never stops'),
    soft('Bots that declare themselves are judged again with the declaration hidden. That shows how many the signals catch, and how many would have passed for people. Hidden bots are probably harder to catch than these, and the Bluesky and wiki weights were set from similar accounts, so their catch rates are flattering. Where nothing is caught, the signals do not work on that source, so no hidden share is modelled for it.'),
    tested.length ? table(['Source', 'Declared bots tested', 'Caught', 'Mistaken for people', 'Suspected if the bar were 61, 75 or 85'], tested.map((s) => { const x = s.summary; return [s.name, num(x.tested), `${num(x.caught)} (${pct(x.caught, x.tested)})`, ci(x.mistakenRate), Object.values(x.sensitivity).map((v) => pct(v, x.n)).join(', ')]; })) : soft('Waiting for enough declared bots to test against.'),
    h('h3', 'The evidence'), soft(`Measured weights compare ${cal.bluesky.declaredBots} declared Bluesky bots with ${num(cal.bluesky.undeclared)} other accounts, and ${cal.wiki.flaggedBots} flagged wiki bots with ${cal.wiki.unflagged} other editors, on ${date(cal.date)}. Those are small samples. Judged weights are estimates. All of them can be changed in config/classification.json.`),
    table(['Sign', 'Points to', 'Strength', 'Kind', 'Basis'], Object.values(m.config.signals).map((s) => [s.text, s.lr > 1 ? 'Automation' : 'A person', `${s.lr > 1 ? s.lr : (1 / s.lr).toFixed(1)}× more likely`, s.family, s.basis])),
    soft(`Scores: up to ${b.insufficient} insufficient, ${b.weak} weak, ${b.moderate} moderate, ${b.strong} strong, above that very strong.`),
    h('h3', 'What each source counts'), table(['Source', 'One event is', 'One actor is', 'A bot is recognised by'], live.map((s) => [s.name, s.event, s.actor, s.marker])),
    h('h3', 'Words used here'), table(['Word', 'Meaning'], [
      ['Observed', 'Counted directly from a complete feed.'], ['Sampled', 'Counted from part of a feed. The interval covers chance, not bias in which posts arrive.'],
      ['Inferred', 'Judged from evidence, such as suspected bots.'], ['Modelled', 'Calculated from an assumption, which is always stated.']]),
    h('h3', 'Kinds of visitor'), soft('Platforms show accounts, so they use the first five. The rest need request logs, and apply when you connect your own site.'),
    el('p', { className: 'soft', textContent: `${Object.values(m.classes).join(', ')}.` }),
  ];
}

const VIEWS = { crawlers, compare, sources: sourcesView, method };
export function startViews() {
  let turn = 0;
  async function show(refresh = false) {
    const id = location.hash.slice(1) in VIEWS ? location.hash.slice(1) : 'map', mine = ++turn;
    for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== id;
    for (const a of document.querySelectorAll('nav a')) a.hash === `#${id}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    if (id === 'map') return;
    const page = document.getElementById(id), box = page.firstElementChild;
    if (refresh && (document.hidden || page.contains(document.activeElement) || String(getSelection()))) return; // Don't pull the page from under someone using it.
    if (!refresh && !box.children.length) box.replaceChildren(soft('Loading…'));
    try { const kids = await VIEWS[id](); if (mine === turn) { const y = page.scrollTop; box.replaceChildren(...kids); page.scrollTop = y; } } catch (err) {
      console.error(err);
      if (mine === turn && !refresh) box.replaceChildren(h('h2', 'This page could not load'), soft('Check that the local server is still running, then reload.'));
    }
  }
  addEventListener('hashchange', () => show());
  setInterval(() => show(true), 15_000);
  show();
}
