import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOURCES } from '../src/registry.mjs';
import { clusterShare, comparable, hiddenAutomation, median, robustZ, shareDifference, wilson } from '../src/stats.mjs';
const near = (a, b, e = 0.002) => assert.ok(Math.abs(a - b) < e, `${a} is not near ${b}`);

test('Wilson interval matches published values', () => {
  const w = wilson(10, 100); near(w.lo, 0.0552); near(w.hi, 0.1744);
  near(wilson(0, 20).hi, 0.1611); assert.equal(wilson(0, 0), null);
});
test('clumped observations widen the interval', () => {
  const single = Array.from({ length: 200 }, (_, i) => ({ y: i % 4 ? 0 : 1, n: 1 }));
  const clumped = Array.from({ length: 10 }, (_, i) => ({ y: i < 2.5 ? 20 : 0, n: 20 }));
  const a = clusterShare(single), b = clusterShare(clumped);
  assert.ok(b.hi - b.lo > 2 * (a.hi - a.lo));
});
test('cluster interval covers the truth about 95% of the time', () => {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let hit = 0; const runs = 1000, truth = 0.2;
  for (let r = 0; r < runs; r++) {
    const c = Array.from({ length: 80 }, () => { const n = 1 + Math.floor(rnd() * 6); return { n, y: rnd() < truth ? n : 0 }; });
    const w = clusterShare(c); if (w.lo <= truth && truth <= w.hi) hit++;
  }
  assert.ok(hit / runs > 0.92 && hit / runs < 0.98, `covered ${hit / runs}`);
});
test('no hits does not mean certainty', () => assert.ok(clusterShare([{ y: 0, n: 5 }, { y: 0, n: 9 }]).hi > 0.3));
test('one clump gives no usable interval', () => { const c = clusterShare([{ y: 3, n: 9 }]); assert.deepEqual([c.lo, c.hi], [0, 1]); });
test('hidden automation: recovers a known rate, refuses with too few tests', () => {
  // 1000 actions, 50 declared, 100 hidden, signals catch 40%.
  const h = hiddenAutomation({ declared: 50, suspected: 40, total: 1000, caught: 40, tested: 100 });
  near(h.modelled.p, 0.15); assert.ok(h.modelled.lo < 0.15 && h.modelled.hi > 0.15 && h.halfAsEasy > h.modelled.p);
  assert.equal(hiddenAutomation({ declared: 5, suspected: 4, total: 100, caught: 2, tested: 5 }).modelled, null);
  assert.ok(hiddenAutomation({ declared: 10, suspected: 80, total: 100, caught: 25, tested: 50 }).modelled.p <= 1);
});
test('hidden automation: a weak detector gives no estimate instead of a certain one', () => {
  const weak = hiddenAutomation({ declared: 540, suspected: 0, total: 1000, caught: 1, tested: 40 });
  assert.equal(weak.modelled, null); assert.match(weak.why, /only 1 of 40/);
  assert.equal(hiddenAutomation({ declared: 50, suspected: 0, total: 1000, caught: 40, tested: 60 }).modelled, null);
});
test('comparisons are refused unless group, unit, marker and size agree', () => {
  const S = (id, n = 500) => ({ ...SOURCES[id], n });
  assert.ok(comparable(S('bluesky'), S('mastodon')).ok);
  assert.match(comparable(S('bluesky'), S('mastodon')).note, /sample/);
  assert.match(comparable(S('bluesky'), S('github')).reason, /different groups/);
  assert.match(comparable(S('github'), S('prs')).reason, /units differ/);
  assert.match(comparable(S('bluesky'), S('hn')).reason, /recognised differently/);
  assert.match(comparable(S('bluesky'), S('lemmy', 4)).reason, /only 4/);
  assert.ok(!comparable(S('wiki'), S('wiki')).ok);
});
test('share difference reports when it is unclear', () => {
  assert.equal(shareDifference(wilson(10, 100), wilson(12, 100)).clear, false);
  assert.equal(shareDifference(wilson(10, 1000), wilson(300, 1000)).clear, true);
});
test('robust z ignores one outlier and needs history', () => {
  assert.equal(robustZ(5, [1, 2]), null);
  const h = [...Array(20).fill(100), 9999]; assert.ok(robustZ(300, h) > 6 && Math.abs(robustZ(105, h)) < 1);
  assert.equal(median([3, 1, 2]), 2);
});
