// Statistics used by the dashboard. All shares are fractions from 0 to 1.
const Z = 1.96;
const clamp = (x) => Math.max(0, Math.min(1, x));

export function wilson(k, n, z = Z) {
  if (!n) return null;
  const p = k / n, d = 1 + z * z / n, mid = (p + z * z / (2 * n)) / d;
  const half = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { p, lo: clamp(mid - half), hi: clamp(mid + half), n };
}

// Share with a 95% interval when observations come in clumps (one busy account, one archive file).
// clusters: [{ y: hits, n: size }]. Treating clumped rows as independent would give intervals that are too narrow.
export function clusterShare(clusters, z = Z) {
  const cs = clusters.filter((c) => c.n > 0), m = cs.length;
  const n = cs.reduce((s, c) => s + c.n, 0), y = cs.reduce((s, c) => s + c.y, 0);
  if (!n) return null;
  const p = y / n;
  if (m < 2) return { p, lo: 0, hi: 1, n, clusters: m };
  // With no variation the ratio formula gives a zero-width interval, so fall back to Wilson on the clusters.
  if (y === 0 || y === n) { const w = wilson(y ? m : 0, m, z); return { p, lo: w.lo, hi: w.hi, n, clusters: m }; }
  const v = (m / (m - 1)) * cs.reduce((s, c) => s + (c.y - p * c.n) ** 2, 0) / n ** 2;
  // Interval on the logit scale keeps it inside 0–1.
  const se = Math.sqrt(v) / (p * (1 - p)), l = Math.log(p / (1 - p)), inv = (x) => 1 / (1 + Math.exp(-x));
  return { p, lo: inv(l - z * se), hi: inv(l + z * se), n, clusters: m };
}

// How automated could a feed be, given how often the signals catch bots that do declare themselves?
// Assumes hidden bots are as easy to spot as declared ones. They are probably harder, so `halfAsEasy` tests that.
export function hiddenAutomation({ declared, suspected, total, caught, tested }) {
  if (!total) return null;
  const out = { declared: declared / total, flagged: (declared + suspected) / total, recall: null, modelled: null, halfAsEasy: null };
  if (tested < 20) return { ...out, why: `Needs 20 declared bots to test against, has ${tested}.` };
  const r = wilson(caught, tested);
  // Dividing by a tiny or uncertain catch rate would turn noise into an estimate.
  if (r.lo < 0.1) return { ...out, recall: r, why: `The signals catch only ${caught} of ${tested} declared bots here, too few to estimate hidden ones.` };
  if (!suspected) return { ...out, recall: r, why: 'Nothing undeclared looks suspicious here, which does not prove there are no hidden bots.' };
  const at = (rec) => clamp((declared + Math.min(total - declared, suspected / rec)) / total);
  return { ...out, recall: r, modelled: { p: at(r.p), lo: at(r.hi), hi: at(r.lo) }, halfAsEasy: at(r.p / 2) };
}

export function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
// Distance from the usual level in robust standard deviations. Null means too little history to judge.
export function robustZ(value, history, min = 15) {
  if (history.length < min) return null;
  const med = median(history), mad = median(history.map((x) => Math.abs(x - med))) * 1.4826;
  return (value - med) / Math.max(mad, Math.sqrt(Math.max(med, 1))); // Never below counting noise.
}

// Two shares may be compared only when they describe the same kind of thing.
export function comparable(a, b, need = 30) {
  const no = (reason) => ({ ok: false, reason });
  if (a.id === b.id) return no('Pick two different sources.');
  if (a.group !== b.group) return no(`${a.name} measures ${a.unit}; ${b.name} measures ${b.unit}. They belong to different groups, so a difference between them would not mean anything.`);
  if (a.unit !== b.unit) return no(`The units differ: ${a.unit} against ${b.unit}.`);
  if (a.marker !== b.marker) return no(`Automation is recognised differently: ${a.marker} against ${b.marker}.`);
  for (const s of [a, b]) if ((s.n ?? 0) < need) return no(`${s.name} has only ${s.n ?? 0} observations so far; at least ${need} are needed.`);
  const sampled = [a, b].filter((s) => s.sampled).map((s) => s.name);
  return { ok: true, note: sampled.length ? `Compare the shares, not the totals: ${sampled.join(' and ')} ${sampled.length > 1 ? 'are samples' : 'is a sample'}.` : 'Both are complete feeds.' };
}
// Newcombe interval for a difference between two shares, built from each share's own interval.
export function shareDifference(a, b) {
  const d = a.p - b.p;
  const lo = d - Math.hypot(a.p - a.lo, b.hi - b.p), hi = d + Math.hypot(a.hi - a.p, b.p - b.lo);
  return { d, lo, hi, clear: lo > 0 || hi < 0 };
}
