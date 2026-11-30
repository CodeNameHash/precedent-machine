'use strict';

const { searchTerms, wordingPattern, normal } = require('./search-wording');

function focusRange(source, query, budget) {
  const terms = [...new Set(searchTerms(query))].sort((a, b) => b.length - a.length);
  if (!terms.length) return null;
  const matches = [...source.matchAll(new RegExp(wordingPattern(terms), 'giu'))]
    .map(match => ({ start: match.index, end: match.index + match[0].length, term: normal(match[0]) }));
  const counts = new Map(), spanBudget = Math.max(1, Math.floor(budget * 0.65));
  let left = 0, best = null;
  for (let right = 0; right < matches.length; right++) {
    const match = matches[right];
    counts.set(match.term, (counts.get(match.term) || 0) + 1);
    while (left < right && (match.end - matches[left].start > spanBudget || counts.get(matches[left].term) > 1)) {
      const term = matches[left++].term, remaining = counts.get(term) - 1;
      if (remaining) counts.set(term, remaining); else counts.delete(term);
    }
    const candidate = { start: matches[left].start, end: match.end, count: counts.size };
    if (!best || candidate.count > best.count || candidate.count === best.count
      && candidate.end - candidate.start < best.end - best.start) best = candidate;
  }
  return best;
}

function sourceExcerpt(text, query = '', limit = 320) {
  const source = typeof text === 'string' ? text : '';
  const budget = Number.isFinite(limit) && limit > 0 ? Math.max(1, Math.floor(limit)) : 320;
  if (source.length <= budget) return { text: source, start: 0, end: source.length, truncated: false };
  const focus = focusRange(source, query, budget);
  const before = focus ? Math.max(0, Math.floor((budget - (focus.end - focus.start)) * 0.45)) : 0;
  const initialStart = focus ? Math.max(0, focus.start - before) : 0;
  const initialEnd = Math.min(source.length, initialStart + budget);
  const windowStart = Math.max(0, initialEnd - budget), allowance = 32;
  const words = [...source.matchAll(/\S+/gu)].map(match => ({ start: match.index, end: match.index + match[0].length }));
  let first = words.findIndex(word => word.end > windowStart);
  if (first < 0) return { text: source.slice(0, initialEnd), start: 0, end: initialEnd, truncated: initialEnd < source.length };
  if (words[first].start < windowStart - allowance && first + 1 < words.length) first++;
  let last = first;
  while (last + 1 < words.length && words[last + 1].start < initialEnd) last++;
  if (words[last].end > initialEnd + allowance && last > first) last--;
  // One indivisible token can exceed the budget; never publish half a source word.
  const start = windowStart === 0 ? 0 : words[first].start;
  const end = initialEnd === source.length ? source.length : words[last].end;
  return { text: source.slice(start, end), start, end, truncated: start > 0 || end < source.length };
}

module.exports = { sourceExcerpt };
