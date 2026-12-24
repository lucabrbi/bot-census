const NS = 'http://www.w3.org/2000/svg';
export const num = (n) => Math.round(n).toLocaleString('en');
export const pct = (a, b = 1) => { const v = (a / b) * 100; return !v ? '0%' : `${v >= 10 ? Math.round(v) : v.toFixed(1)}%`; };

export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v != null) k in e ? (e[k] = v) : e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
export function svg(tag, attrs = {}, text) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
}

const tip = document.getElementById('tip');
export function showTip(ev, title, ...lines) {
  tip.replaceChildren(el('b', { textContent: title }), ...lines.filter(Boolean).map((t) => el('div', { textContent: t })));
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  const x = Math.max(8, Math.min(ev.clientX + 14, innerWidth - r.width - 8));
  const y = ev.clientY + 18 + r.height > innerHeight ? ev.clientY - r.height - 12 : ev.clientY + 18;
  tip.style.transform = `translate(${x}px, ${Math.max(8, y)}px)`;
}
export const hideTip = () => { tip.hidden = true; };

export function prTable(box, prs) {
  const all = prs.day.all;
  const rows = prs.agents.filter((a) => prs.day[a.n] != null).sort((a, b) => prs.day[b.n] - prs.day[a.n]);
  if (!rows.length) return;
  box.replaceChildren(bars(rows.map((a) => ({ label: a.n, value: num(prs.day[a.n]), parts: [{ v: prs.day[a.n], color: 'agent' }], tip: [all && `${pct(prs.day[a.n], all)} of all public pull requests`, a.why] }))));
  // A partial total would look like a small share, so wait until every agent is counted.
  if (all && rows.length === prs.agents.length) box.append(el('p', { className: 'soft', textContent: `Together ${pct(rows.reduce((s, a) => s + prs.day[a.n], 0), all)} of all ${num(all)} public pull requests` }));
  else box.append(el('p', { className: 'soft', textContent: `Counted ${rows.length} of ${prs.agents.length} agents so far` }));
}

const dayName = (d, opts) => new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T12:00Z`)
  .toLocaleDateString('en-GB', { timeZone: 'UTC', ...opts });

export function pageviewChart(box, lead, days) {
  if (!days.length) return;
  const last = days.at(-1), machines = (d) => d.spider + d.automated, all = (d) => d.user + machines(d);
  lead.textContent = `${pct(machines(last), all(last))} of page views on ${dayName(last.d, { weekday: 'long', day: 'numeric', month: 'long' })} were machines`;
  const W = 326, H = 130, base = H - 18, left = 34, step = (W - left) / days.length;
  const max = Math.max(...days.map(all)), unit = 5e8, topv = Math.ceil(max / unit) * unit;
  const y = (v) => base - (v / topv) * (base - 6);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Daily Wikipedia page views by people and machines' });
  for (let v = 0; v <= topv; v += unit) {
    s.append(svg('line', { class: 'grid', x1: left, x2: W, y1: y(v), y2: y(v) }),
      svg('text', { x: left - 6, y: y(v) + 4, 'text-anchor': 'end' }, v ? `${v / 1e9}B` : '0'));
  }
  days.forEach((d, i) => {
    const x = left + i * step + 3, w = step - 6, yp = y(d.user), yt = y(all(d));
    s.append(svg('rect', { x, y: yp, width: w, height: base - yp, style: 'fill:var(--unknown)' }),
      svg('path', { d: `M${x} ${yp - 2}V${yt + 3}q0 -3 3 -3h${w - 6}q3 0 3 3V${yp - 2}z`, style: 'fill:var(--bot)' }));
    if (i % 4 === 1) s.append(svg('text', { x: x + w / 2, y: H - 3, 'text-anchor': 'middle' }, dayName(d.d, { day: 'numeric', month: 'short' })));
    const hit = svg('rect', { class: 'hit', x: x - 3, y: 0, width: step, height: base });
    hit.addEventListener('pointermove', (e) => showTip(e, dayName(d.d, { weekday: 'long', day: 'numeric', month: 'long' }),
      `People: ${num(d.user / 1e6)} million`, `Crawlers that say so: ${num(d.spider / 1e6)} million`,
      `Machines that do not say so: ${num(d.automated / 1e6)} million`));
    hit.addEventListener('pointerleave', hideTip);
    s.append(hit);
  });
  const key = (cls, t) => el('span', {}, el('i', { className: `dot ${cls}` }), t);
  box.replaceChildren(s, el('div', { className: 'key' }, key('bot', 'Machines'), key('unknown', 'People')));
}

// Minutes when a feed was down are hatched, so a fault never looks like a quiet minute.
export function minuteChart(box, rows, nowMin) {
  const N = 120, W = 326, H = 96, base = H - 18, left = 34, step = (W - left) / N;
  const pts = rows.map((r) => ({ ...r, i: r.m - (nowMin - N) })).filter((r) => r.i >= 0 && r.i < N);
  if (!pts.length) { box.replaceChildren(el('p', { className: 'soft', textContent: 'The first full minute is on its way.' })); return; }
  const rough = Math.max(...pts.map((p) => p.bots + p.suspect), 10), mag = 10 ** Math.floor(Math.log10(rough));
  const topv = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= rough), y = (v) => base - (v / topv) * (base - 6);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Declared and suspected machine actions per minute over the last two hours' });
  for (const v of [0, topv / 2, topv]) s.append(svg('line', { class: 'grid', x1: left, x2: W, y1: y(v), y2: y(v) }), svg('text', { x: left - 6, y: y(v) + 4, 'text-anchor': 'end' }, num(v)));
  for (const p of pts) {
    const x = left + p.i * step, w = step - 0.6;
    if (p.down.length) s.append(svg('rect', { x, y: 6, width: step, height: base - 6, class: 'fault' }));
    s.append(svg('rect', { x, y: y(p.bots), width: w, height: base - y(p.bots), style: 'fill:var(--bot)' }), svg('rect', { x, y: y(p.bots + p.suspect), width: w, height: y(p.bots) - y(p.bots + p.suspect), style: 'fill:var(--suspect)' }));
  }
  s.append(svg('text', { x: left, y: H - 3 }, '2 hours ago'), svg('text', { x: W, y: H - 3, 'text-anchor': 'end' }, 'now'));
  const hit = svg('rect', { x: left, y: 0, width: W - left, height: base, fill: 'transparent' });
  hit.addEventListener('pointermove', (e) => {
    const b = hit.getBoundingClientRect(), i = Math.floor(((e.clientX - b.left) / b.width) * N), p = pts.find((q) => q.i === i);
    const time = new Date((nowMin - N + i) * 60_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (!p) return showTip(e, time, 'Not collected');
    showTip(e, time, `Declared: ${num(p.bots)}`, `Suspected: ${num(p.suspect)}`, p.down.length ? `Incomplete: ${p.down.join(', ')}` : 'All feeds healthy');
  });
  hit.addEventListener('pointerleave', hideTip);
  s.append(hit);
  box.replaceChildren(s);
}

// Horizontal bars. rows: [{ label, note, parts: [{ v, color, name }], value, tip }]
export function bars(rows, max = Math.max(...rows.map((r) => r.parts.reduce((s, p) => s + p.v, 0)))) {
  return el('table', { className: 'bars' }, ...rows.map((r) => {
    const track = el('div', { className: 'track' });
    for (const p of r.parts.filter((q) => q.v > 0)) { const i = el('i'); i.style.width = `${(p.v / max) * 100}%`; i.style.background = `var(--${p.color})`; track.append(i); }
    const tr = el('tr', {}, el('th', { scope: 'row' }, r.label, ...(r.note ? [el('small', { textContent: r.note })] : [])), el('td', { className: 'bar' }, track), el('td', { className: 'val', textContent: r.value }));
    if (r.tip) { tr.onpointermove = (e) => showTip(e, r.label, ...r.tip); tr.onpointerleave = hideTip; }
    return tr;
  }));
}

// Shares with their 95% intervals. rows: [{ label, now: {p, lo, hi}, was, value, tip }]
export function intervals(rows, max) {
  const x = (v) => `${Math.min(v / max, 1) * 100}%`;
  return el('table', { className: 'bars' }, ...rows.map((r) => {
    const track = el('div', { className: 'track line' });
    const put = (cls, left, width) => { const i = el('i', { className: cls }); i.style.left = x(left); if (width != null) i.style.width = x(width); track.append(i); };
    if (r.now.lo != null) put('ci', r.now.lo, Math.min(r.now.hi, max) - r.now.lo);
    if (r.was) put('was', r.was.p);
    put('now', r.now.p);
    const tr = el('tr', {}, el('th', { scope: 'row' }, r.label, ...(r.note ? [el('small', { textContent: r.note })] : [])), el('td', { className: 'bar' }, track), el('td', { className: 'val', textContent: r.value }));
    tr.onpointermove = (e) => showTip(e, r.label, ...r.tip); tr.onpointerleave = hideTip;
    return tr;
  }));
}

// Share over time. Hours with under half their minutes collected are left as gaps.
export function shareTrend(rows, nowHour, name) {
  const N = 72, W = 300, H = 84, base = H - 16, left = 36, x = (i) => left + (i / (N - 1)) * (W - left - 4);
  const good = rows.filter((r) => r.good >= 30 && r.n >= 30 && r.h < nowHour + 1).map((r) => ({ ...r, i: r.h - (nowHour - N + 1), p: r.declared / r.n })).filter((r) => r.i >= 0);
  if (!good.length) return el('p', { className: 'soft', textContent: 'Needs half an hour of collection.' });
  const topv = [0.05, 0.1, 0.25, 0.5, 1].find((v) => v >= Math.max(...good.map((r) => r.p))), y = (v) => base - (v / topv) * (base - 6);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Declared automated share of ${name}, last three days` });
  for (const v of [0, topv]) s.append(svg('line', { class: 'grid', x1: left, x2: W, y1: y(v), y2: y(v) }), svg('text', { x: left - 5, y: y(v) + 4, 'text-anchor': 'end' }, pct(v)));
  let d = '', prev = null;
  for (const r of good) { d += `${prev === r.i - 1 ? 'L' : 'M'}${x(r.i)} ${y(r.p)}`; prev = r.i; }
  s.append(svg('path', { d, class: 'trend' }));
  for (const r of good) {
    const c = svg('circle', { cx: x(r.i), cy: y(r.p), r: 3, style: 'fill:var(--bot)' }), hit = svg('rect', { x: x(r.i) - 3, y: 0, width: 6, height: base, fill: 'transparent' });
    hit.addEventListener('pointermove', (e) => showTip(e, new Date(r.h * 3600_000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }), `${pct(r.p)} declared`, `${num(r.n)} observed`)); hit.addEventListener('pointerleave', hideTip);
    s.append(c, hit);
  }
  s.append(svg('text', { x: left, y: H - 2 }, '3 days ago'), svg('text', { x: W, y: H - 2, 'text-anchor': 'end' }, 'now'));
  return s;
}
