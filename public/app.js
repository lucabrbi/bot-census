import { el, hideTip, minuteChart, num, pageviewChart, pct, prTable, showTip } from './charts.js';
import { Swarm } from './swarm.js';
import { startViews } from './views.js';

const $ = (id) => document.getElementById(id);
const HIVES = [
  { id: 'bluesky', title: 'Bluesky posts', at: [0.6, 0.32], mid: [0.58, 0.32], narrow: [0.45, 0.22] },
  { id: 'prs', title: 'GitHub pull requests', at: [0.56, 0.76], mid: [0.42, 0.78], narrow: [0.55, 0.42] },
  { id: 'wiki', title: 'Wikipedia and Wikidata edits', at: [0.24, 0.56], mid: [0.17, 0.52], narrow: [0.35, 0.57] },
  { id: 'github', title: 'Other GitHub activity', at: [0.89, 0.62], mid: [0.88, 0.39], narrow: [0.72, 0.7] },
  { id: 'mastodon', title: 'Mastodon posts', at: [0.88, 0.16], mid: [0.88, 0.62], narrow: [0.28, 0.75] },
  { id: 'osm', title: 'OpenStreetMap edits', at: [0.13, 0.84], mid: [0.12, 0.84], narrow: [0.72, 0.82] },
  { id: 'lemmy', title: 'Lemmy posts', at: [0.89, 0.39], mid: [0.88, 0.14], narrow: [0.28, 0.88] },
  { id: 'hn', title: 'Hacker News', at: [0.88, 0.86], mid: [0.88, 0.85], narrow: [0.72, 0.91] },
];
const NAMES = Object.fromEntries(HIVES.map((h) => [h.id, h.title]));
const KIND = { agent: 'AI agent', bot: 'Declared bot', suspect: 'Suspected bots', human: 'Probably people', unknown: 'Unknown' };
const WHY = {
  suspect: 'At least two independent signs of automation, but no bot label. Counted, never named.',
  human: 'Several signs of ordinary use, such as replying to people. Not proof.',
  unknown: 'Not enough evidence either way. Hidden bots are in here.',
};

const root = document.documentElement, systemDark = matchMedia('(prefers-color-scheme: dark)');
let saved = localStorage.getItem('theme'), swarm;
const applyTheme = () => { root.dataset.theme = saved || (systemDark.matches ? 'dark' : 'light'); swarm?.readTheme(); };
applyTheme();
swarm = new Swarm($('stage'), $('dots'), $('marks'), $('hives'), HIVES);
systemDark.addEventListener('change', applyTheme);
$('theme').onclick = () => { saved = root.dataset.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('theme', saved); applyTheme(); };

let clock = 0, discs = new Map(), log = [], facts = {}, sources = {}, summary = {}, minutes = [], queue = [];
const now = () => Date.now() + clock;
const draw = (d, adds) => swarm.set(d.key, { p: d.p, k: d.k, name: d.n, why: d.why ?? WHY[d.k], score: d.score }, d.c, adds);

function loadSnapshot(s) {
  clock = s.now - Date.now();
  ({ facts, summary, sources, minutes } = s);
  const old = discs;
  discs = new Map(s.discs.map((d) => [d.key, d]));
  for (const [key, d] of old) if (!discs.has(key)) draw({ ...d, c: 0 });
  discs.forEach((d) => draw(d));
  log = s.log; queue = [];
  $('log').replaceChildren(...log.slice(-12).reverse().map(logRow));
  renderFacts(); tick(); drawMinutes();
}
function loadDelta(d) {
  clock = d.now - Date.now();
  for (const x of d.discs ?? []) {
    const have = discs.get(x.key);
    if (!have && x.p == null) continue; // Its description was in a message this page missed.
    const disc = Object.assign(have ?? {}, x);
    draw(disc, x.a);
    if (x.c) discs.set(x.key, disc); else discs.delete(x.key);
  }
  for (const ev of d.events ?? []) { log.push(ev); queue.push(ev); }
  if (log.length > 1200) log.splice(0, log.length - 800);
  if (queue.length > 60) queue.splice(0, queue.length - 60);
  if (d.summary) { summary = d.summary; sources = d.sources; }
  if (d.facts) { facts = d.facts; renderFacts(); }
}
const es = new EventSource('stream');
es.addEventListener('snapshot', (e) => loadSnapshot(JSON.parse(e.data)));
es.onmessage = (e) => loadDelta(JSON.parse(e.data));
es.onerror = () => { $('window').textContent = 'Lost the local server. Start it again with “npm start”.'; };

const range = (d) => `${pct(d.p)} declared${d.lo == null ? '' : ` (${Math.round(d.lo * 100)} to ${Math.round(d.hi * 100)}%)`}`;
function tick() {
  if (es.readyState !== 1) return;
  const all = [...discs.values()], sum = (f) => all.filter(f).reduce((s, d) => s + d.c, 0);
  $('total').textContent = num(sum((d) => d.k === 'agent' || d.k === 'bot'));
  const suspects = sum((d) => d.k === 'suspect');
  $('window').textContent = `observed on eight platforms in the last 10 minutes${suspects ? `, plus ${num(suspects)} by suspected bots` : ''}`;
  for (const h of swarm.hives) {
    const s = summary[h.id], health = sources[h.id];
    const trouble = health && !['ok', 'waiting'].includes(health.state);
    h.el.lastChild.textContent = trouble ? `Source down: ${health.error ?? 'no new data'}`
      : !s || (h.id === 'prs' && !s.groups.unknown) ? 'counting…'
      : h.id === 'hn' ? `no bot labels exist\n${num(s.n)} posts`
      : `${range(s.declared)}\n${s.kind === 'sampled' ? 'sample of ' : 'of '}${num(s.n)}`;
  }
  swarm.measure();
  renderBusy(all.filter((d) => d.k === 'agent' || d.k === 'bot'));
}
setInterval(tick, 1000);
const drawMinutes = () => minuteChart($('minutes'), minutes, Math.floor(now() / 60_000));
let minuteSeen = 0;
setInterval(() => { // The finished minute comes from the server, which knows whether it was complete.
  const m = Math.floor(now() / 60_000);
  if (m === minuteSeen) return;
  minuteSeen = m;
  setTimeout(async () => { try { minutes = await (await fetch('api/minutes')).json(); drawMinutes(); } catch {} }, 2500);
}, 1000);

const busyRows = [];
function renderBusy(machines) {
  const top = machines.sort((a, b) => b.c - a.c).slice(0, 12);
  top.forEach((d, i) => { // Rows are reused so keyboard focus survives the refresh.
    let row = busyRows[i];
    if (!row) {
      const dot = el('i'), name = el('span', { className: 'n' }), count = el('span', { className: 'c' }), button = el('button', { type: 'button' }, dot, name, count);
      row = busyRows[i] = { dot, name, count, button, li: el('li', {}, button) };
      button.onclick = () => inspect(row.d);
      $('busy').append(row.li);
    }
    row.d = d; row.li.hidden = false; row.dot.className = `dot ${d.k}`;
    row.name.textContent = d.n; row.button.title = `${d.n}, ${NAMES[d.p]}`; row.count.textContent = num(d.c);
  });
  for (let i = top.length; i < busyRows.length; i++) busyRows[i].li.hidden = true;
}
function logRow(ev) {
  const what = /^https:\/\//.test(ev.u || '') ? el('a', { href: ev.u, target: '_blank', rel: 'noopener noreferrer', textContent: ev.w }) : el('span', { className: 'soft', textContent: ev.w });
  return el('li', {}, el('i', { className: `dot ${ev.k}` }), `${ev.n} `, what);
}
setInterval(() => { // Readable pace: AI agents go first, then whatever is newest.
  if (!queue.length || $('log').matches(':hover, :focus-within') || document.hidden) return;
  const i = queue.findIndex((e) => e.k === 'agent'), ev = i >= 0 ? queue.splice(i, 1)[0] : queue.pop();
  $('log').prepend(logRow(ev));
  while ($('log').children.length > 12) $('log').lastChild.remove();
}, 900);

function inspect(d) {
  swarm.selected = d.key;
  const s = summary[d.p], named = d.n != null;
  $('iname').textContent = d.n ?? KIND[d.k];
  $('iwhy').textContent = `${named ? KIND[d.k] : num(d.c) + ' actions'} on ${NAMES[d.p]}. ${d.why ?? WHY[d.k]}${named && !/[.”]$/.test(d.why) ? '.' : ''}${d.score ? ` Confidence ${d.score} of 100.` : ''}`;
  const mine = named ? log.filter((e) => e.p === d.p && e.k === d.k && e.n === d.n).slice(-8).reverse().map(logRow) : [];
  if (d.k === 'suspect' && s?.signals) {
    mine.push(...Object.entries(s.signals).sort((a, b) => b[1] - a[1]).map(([id, n]) => el('li', { textContent: `${SIGNALS[id] ?? id}: ${num(n)} account${n === 1 ? "" : "s"}` })));
  }
  $('ilog').replaceChildren(...mine);
  if (!mine.length && named) $('ilog').append(el('li', { className: 'soft', textContent: 'No recent examples kept.' }));
  $('inspect').hidden = false;
  document.querySelector('aside').scrollTo({ top: 0 });
}
const SIGNALS = {};
fetch('api/method').then((r) => r.json()).then((m) => { for (const [id, s] of Object.entries(m.config.signals)) SIGNALS[id] = s.text; }).catch(() => {});
const closeInspect = () => { swarm.selected = null; $('inspect').hidden = true; };
$('close').onclick = closeInspect;
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeInspect(); });

function renderFacts() {
  if (facts.prs) prTable($('prs'), facts.prs);
  if (facts.pageviews) pageviewChart($('pageviews'), $('pvlead'), facts.pageviews);
}
const at = (e) => { const r = $('stage').getBoundingClientRect(); return swarm.pick(e.clientX - r.left, e.clientY - r.top); };
$('marks').addEventListener('pointermove', (e) => {
  const d = swarm.hover = at(e);
  $('marks').style.cursor = d ? 'pointer' : '';
  if (!d) return hideTip();
  showTip(e, d.name ?? KIND[d.k], `${d.name ? KIND[d.k] + ', ' : ''}${num(d.n)} in the last 10 minutes`, d.why, d.score && `Confidence ${d.score} of 100`);
});
$('marks').addEventListener('pointerleave', () => { swarm.hover = null; hideTip(); });
$('marks').addEventListener('click', (e) => { const d = at(e); d ? inspect(discs.get(d.key)) : closeInspect(); });
$('rest').onchange = (e) => { swarm.showRest = e.target.checked; if (!e.target.checked && /\|(human|unknown)\|/.test(swarm.selected ?? '')) closeInspect(); };
startViews();
