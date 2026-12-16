// Finds which stored feedback points are about the same thing as a piece of text.
// Cheap, deterministic first pass. The LLM only judges the few
// candidates it returns.

const STOP = new Set(`a an and are as at be been but by can could did do does for from had has have
how i if in into is it its just let lets may might more most must no not now of on or our out over
please should so some such than that the their them then there these they this those through to too
under up us use used using via was we were what when where which while who why will with would you your
also any all each every get got make made new need needs only other same see still want wants yes
issue ticket task story bug epic page team client feedback round think feel looks look like bit little really maybe`.split(/\s+/));

function stem(word) {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ied')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Lowercase content words, stemmed, without stop words. */
export function tokens(text) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .match(/[a-z0-9][a-z0-9+#.-]*[a-z0-9+#]|[a-z0-9]/g) || [];
  const out = [];
  for (const w of words) {
    if (w.length < 2 || STOP.has(w) || /^\d+$/.test(w)) continue;
    out.push(stem(w));
  }
  return out;
}

/**
 * Rank points by how many rare words they share with the text.
 * Returns [{ point, score, shared }] best first.
 */
export function rankPoints(text, points, { limit = 6, minScore = 0.9 } = {}) {
  const query = new Set(tokens(text));
  if (query.size === 0 || points.length === 0) return [];

  const docs = points.map((d) => ({ point: d, words: new Set(tokens(`${d.text} ${d.topic || ''}`)) }));
  const df = new Map();
  for (const { words } of docs) for (const w of words) df.set(w, (df.get(w) || 0) + 1);
  const n = docs.length;

  const ranked = [];
  for (const { point, words } of docs) {
    let score = 0;
    const shared = [];
    for (const w of words) {
      if (!query.has(w)) continue;
      score += Math.log(1 + (n + 1) / (df.get(w) || 1));
      shared.push(w);
    }
    if (shared.length === 0) continue;
    // Favour points where a good share of their words appear in the text.
    score *= 0.6 + 0.4 * (shared.length / Math.max(words.size, 1));
    if (score >= minScore) ranked.push({ point, score: Math.round(score * 100) / 100, shared });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit);
}
