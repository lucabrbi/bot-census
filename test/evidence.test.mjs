import assert from 'node:assert/strict';
import { test } from 'node:test';
import { descHint, lifetimeRate, nameHint, parseChangesets, readBluesky, readGithub, readLemmy, readMastodon, readOsm, readWiki } from '../src/classify.mjs';
import { groupOf, isClockwork, judge, weigh } from '../src/evidence.mjs';
import { checkObservation } from '../src/schema.mjs';

test('one signal alone never makes a suspect', () => {
  for (const id of ['rate100', 'nameHint', 'descHint', 'noLang', 'clockwork', 'burst']) assert.notEqual(weigh([id]).cls, 'probable_auto', id);
});
test('signals from one family count once', () => {
  assert.equal(weigh(['nameHint', 'descHint']).cls, 'unknown');
  assert.equal(weigh(['nameHint', 'descHint']).score, weigh(['descHint']).score);
});
test('independent signals add up to a suspect, with the evidence kept', () => {
  const v = weigh(['rate100', 'noLang', 'linkOnly']);
  assert.equal(v.cls, 'probable_auto');
  assert.deepEqual(v.evidence.map((e) => e.id).sort(), ['linkOnly', 'noLang', 'rate100']);
});
test('a busy, chatty person is not a suspect', () => {
  assert.notEqual(judge({ traits: { rate: 120, reply: true, langSet: true } }).cls, 'probable_auto');
});
test('no evidence is Unknown, never a person', () => {
  const v = judge({ traits: {} });
  assert.deepEqual([v.cls, v.score, groupOf(v)], ['unknown', 0, 'unknown']);
});
test('ordinary use reads as probably a person', () => assert.equal(judge({ traits: { rate: 4, reply: true, langSet: true } }).cls, 'probable_human'));
test('conflicting evidence stays Unknown', () => assert.equal(judge({ traits: { noLang: true, reply: true } }).cls, 'unknown'));
test('a declaration wins but the blind verdict is recorded for testing', () => {
  const v = judge({ declared: { group: 'bot', name: 'b', why: 'w', score: 90 }, traits: { rate: 300, noLang: true } });
  assert.deepEqual([v.cls, groupOf(v), v.blind], ['verified_auto', 'bot', 'probable_auto']);
});
test('clockwork needs steady gaps, enough of them, and not second-rounding', () => {
  const at = (gap, jitter) => Array.from({ length: 12 }, (_, i) => i * gap + jitter(i));
  assert.equal(isClockwork(at(60_000, () => 0)), true);
  assert.equal(isClockwork(at(60_000, (i) => ((i * 7919) % 11) * 9000)), false);
  assert.equal(isClockwork(at(1000, () => 0)), false);
  assert.equal(isClockwork([1, 2, 3]), false);
});
test('hints: words, not fragments; denials are respected', () => {
  assert.ok(nameHint('weather-bot.example') && nameHint('cityalerts') === false && nameHint('NewsBot'));
  assert.ok(!nameHint('abbott') && !nameHint('robothello'));
  assert.ok(descHint('Automated posts') && !descHint("I'm not a bot") && !descHint('robotics'));
});
test('a brand-new account has no lifetime rate', () => {
  const now = Date.parse('2026-12-24');
  assert.equal(lifetimeRate(500, '2026-12-23', now), null);
  assert.equal(lifetimeRate(100, '2026-12-14', now), 10);
});

const wiki = (o) => ({ type: 'edit', title: 'Cat', title_url: 'https://x/Cat', user: 'Ann', server_name: 'en.wikipedia.org', comment: '', bot: false, timestamp: 1, meta: { id: '1' }, ...o });
test('undeclared accounts carry no name, text or link beyond the private actor key', () => {
  const post = { rkey: 'r', at: 1, reply: false, langs: true, whole: false, link: false };
  const seen = [readWiki(wiki()), readBluesky({ did: 'did:1', handle: 'ann.example', labels: [] }, post),
    readMastodon({ uri: 'u', created_at: '2026-01-01', account: { acct: 'ann', bot: false, created_at: '2020-01-01' } }, 'mas.to')];
  for (const o of seen) { assert.ok(o && !o.declared); assert.ok(!('n' in o)); }
});
test('wiki: flag, tool, section edit, echo', () => {
  assert.equal(readWiki(wiki({ bot: true, user: 'CatBot' })).declared.name, 'CatBot');
  assert.equal(readWiki(wiki({ comment: 'QuickStatements 3.0' })).declared.name, 'QuickStatements');
  assert.equal(readWiki(wiki({ comment: '/* History */ typo' })).traits.sectionEdit, true);
  assert.equal(readWiki(wiki({ comment: '/* wbsetclaim-create:2||1 */', server_name: 'www.wikidata.org' })).traits.sectionEdit, false);
  assert.equal(readWiki(wiki({ type: 'categorize' })), null);
});
const gh = (login, payload = {}) => ({ id: '1', type: 'PushEvent', actor: { login }, repo: { name: 'a/b' }, payload });
test('github: app, agent branch as its own actor, lookalike names', () => {
  assert.equal(readGithub(gh('cursor[bot]')).declared.group, 'agent');
  const o = readGithub(gh('ann', { ref: 'refs/heads/claude/fix' }));
  assert.deepEqual([o.actor, o.declared.score], ['ann#claude', 75]);
  assert.equal(readGithub(gh('claude')).declared, undefined);
  assert.equal(readGithub(gh('ann', { ref: 'refs/heads/constructor/x' })).declared, undefined);
  assert.equal(readGithub(gh('ann', { ref: null })).declared, undefined);
});
test('bluesky: unlisted bots are counted but not named', () => {
  const o = readBluesky({ did: 'd', handle: 'secret.example', labels: [{ val: 'bot' }, { val: '!no-unauthenticated' }] }, { rkey: 'r' });
  assert.ok(o.declared && !o.url && !JSON.stringify(o.declared).includes('secret'));
});
test('lemmy and osm declarations', () => {
  const c = { name: 'b', actor_id: 'https://l.example/u/b', bot_account: true };
  assert.equal(readLemmy('post', { creator: c, post: { ap_id: 'x', name: 't', published: '2026-01-01T00:00:00Z' } }).declared.name, 'b@l.example');
  const [a, b] = parseChangesets('<osm><changeset id="1" uid="2" user="A &amp; B" created_at="2026-01-01T00:00:00Z" num_changes="3"><tag k="bot" v="yes"/></changeset><changeset id="2" uid="3" user="x" created_at="2026-01-01T00:00:00Z" num_changes="1"/></osm>');
  assert.equal(readOsm(a).declared.name, 'A & B');
  assert.equal(readOsm(b).declared, undefined);
});
test('malformed observations are refused', () => {
  assert.throws(() => checkObservation({ src: 'wiki' }), /actor/);
  assert.throws(() => checkObservation({ src: 'wiki', actor: 'a', declared: { group: 'human', name: 'x', why: 'y', score: 9 } }), /declaration/);
});
test('declared bots keep their traits, so the blind test is fair', () => {
  assert.equal(readWiki(wiki({ bot: true, user: 'CatBot' })).traits.nameHint, true);
  assert.equal(readMastodon({ uri: 'u', created_at: '2026-01-01', account: { acct: 'newsbot', bot: true, created_at: '2020-01-01' } }, 'mas.to').traits.nameHint, true);
});
