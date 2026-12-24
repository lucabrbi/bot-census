// The contract every adapter and view shares. Raise VERSION when a stored meaning changes.
export const VERSION = 2;

export const CLASSES = {
  verified_human: 'Verified human', probable_human: 'Probable human', unknown: 'Unknown',
  probable_auto: 'Probable automated system', verified_auto: 'Verified automated system',
  search_crawler: 'Search engine crawler', ai_training: 'AI training crawler', ai_retrieval: 'AI search or retrieval crawler',
  monitor: 'Monitoring bot', scraper: 'Scraper', browser_automation: 'Browser automation',
  malicious: 'Malicious automation', infrastructure: 'Platform infrastructure',
};

// The five groups drawn on the map.
export const GROUPS = {
  agent: 'AI agent', bot: 'Declared bot', suspect: 'Suspected bots', human: 'Probably people', unknown: 'Unknown',
};

export const KINDS = ['observed', 'sampled', 'estimated', 'extrapolated', 'modelled', 'inferred'];

export const band = (score, b) => score <= b.insufficient ? 'insufficient' : score <= b.weak ? 'weak'
  : score <= b.moderate ? 'moderate' : score <= b.strong ? 'strong' : 'very strong';

// Throws on a malformed observation, so a broken adapter shows up instead of skewing counts.
export function checkObservation(o) {
  if (!o || typeof o.src !== 'string' || !o.src) throw new TypeError('observation needs src');
  if (o.actor == null || o.actor === '') throw new TypeError('observation needs actor');
  if (o.declared) {
    const { group, name, why, score } = o.declared;
    if (!['agent', 'bot'].includes(group) || !name || !why || !(score > 0 && score <= 100)) throw new TypeError('bad declaration');
  }
  return o;
}
