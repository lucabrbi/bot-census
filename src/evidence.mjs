// Scores how strongly the evidence points to automation or to a person. No single signal decides.
import { readFileSync } from 'node:fs';
export const CONFIG = JSON.parse(readFileSync(new URL('../config/classification.json', import.meta.url), 'utf8'));

// Spread of the gaps between actions: people are irregular, schedulers are not.
export function isClockwork(times) {
  if (times.length < 8) return false;
  const t = [...times].sort((a, b) => a - b), gaps = [];
  for (let i = 1; i < t.length; i++) gaps.push(t[i] - t[i - 1]);
  const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  if (mean < 5000) return false; // Feeds stamp whole seconds, so short gaps look regular by accident.
  const sd = Math.sqrt(gaps.reduce((s, g) => s + (g - mean) ** 2, 0) / gaps.length);
  return sd / mean < 0.15;
}

export function signalsFor({ traits = {}, times = [], count = 0 }) {
  const out = [], t = traits;
  if (t.rate != null) {
    if (t.rate > 100) out.push('rate100'); else if (t.rate > 50) out.push('rate50'); else if (t.rate <= 20) out.push('rateLow');
  }
  for (const k of ['nameHint', 'descHint', 'linkOnly', 'noLang', 'roundMs', 'langSet', 'reply', 'sectionEdit', 'toolBatch', 'interactive']) {
    if (t[k]) out.push(k);
  }
  if (count >= 60) out.push('burst');
  if (isClockwork(times)) out.push('clockwork');
  return out;
}

// Signals in one family overlap, so each family contributes only its strongest in either direction.
export function weigh(signals, cfg = CONFIG) {
  const best = new Map();
  for (const id of signals) {
    const s = cfg.signals[id];
    if (!s) throw new Error(`Unknown signal ${id}`);
    const llr = Math.log(s.lr) * cfg.damping, key = `${s.family}|${Math.sign(llr)}`;
    if (!best.has(key) || Math.abs(llr) > Math.abs(best.get(key).llr)) best.set(key, { id, family: s.family, llr, text: s.text });
  }
  const evidence = [...best.values()];
  const total = evidence.reduce((s, e) => s + e.llr, 0);
  const score = Math.round(100 * (1 - Math.exp(-Math.abs(total) / cfg.scale)));
  const autoFamilies = evidence.filter((e) => e.llr > 0).length;
  const { suspectMinScore, suspectMinFamilies, humanMinScore } = cfg.rules;
  const cls = total > 0 && score >= suspectMinScore && autoFamilies >= suspectMinFamilies ? 'probable_auto'
    : total < 0 && score >= humanMinScore ? 'probable_human' : 'unknown';
  return { cls, score, lean: Math.sign(total), evidence };
}

export function judge(actor, cfg = CONFIG) {
  const blind = weigh(signalsFor(actor), cfg); // The verdict with any declaration ignored.
  if (!actor.declared) return { ...blind, blind: blind.cls };
  const { group, why, score } = actor.declared;
  return {
    cls: score >= 85 ? 'verified_auto' : 'probable_auto', score, lean: 1, group,
    evidence: [{ id: 'declared', family: 'declared', text: why }], blind: blind.cls,
  };
}
export const groupOf = (v) => v.group ?? ({ probable_auto: 'suspect', probable_human: 'human' }[v.cls] ?? 'unknown');
