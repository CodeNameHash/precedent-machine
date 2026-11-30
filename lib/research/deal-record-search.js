'use strict';

const { hasNativeReview } = require('./native-review-route');
const { storyKeys } = require('./native-deal-links');

function searchSources(deal) {
  return {agreement: deal === 'd13' || hasNativeReview(deal), process: Object.hasOwn(storyKeys, deal)};
}

function fold(value) {
  return String(value ?? '').replace(/[’‘]/g,"'").replace(/[‐‑–—]/g,'-').replace(/\s+/g,' ').trim().toLowerCase();
}

function snippet(text, term) {
  const clean = String(text || '').replace(/\s+/g,' ').trim();
  const at = Math.max(0,fold(clean).indexOf(term));
  const start = Math.max(0, at - 55);
  const end = Math.min(clean.length, Math.max(start + 168, at + term.length + 32));
  return (start ? '…' : '') + clean.slice(start,end) + (end < clean.length ? '…' : '');
}

function fieldHits(rows, term) {
  const unique = new Set();
  const needle = fold(term);
  return (rows || []).filter(row => {
    const key = [row.category,fold(row.label),fold(row.value)].join('\u001f');
    if (unique.has(key)) return false;
    const text = [row.label,row.value,row.category,row.origin,row.location,row.definition,row.sourceName,
      ...(row.evidence || []).flatMap(entry => [entry.label,entry.value,entry.quote,entry.note])];
    if (!text.some(value => fold(value).includes(needle))) return false;
    unique.add(key);
    return true;
  });
}

module.exports = { searchSources, fold, snippet, fieldHits };
