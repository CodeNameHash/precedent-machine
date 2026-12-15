// WP8 drafting canon — lexical retrieval (BM25).
//
// Spec (docs/spec/wp/WP8-drafting-canon.md) asks for pgvector embeddings via
// the enterprise Claude endpoint, with a local sentence-transformer fallback.
// Deviation (recorded in the WP8 PR, same posture as WP5's domain-LM
// deviation): this environment has no embedding endpoint (the LLM backend is
// the claude CLI, which does not expose embeddings) and no Python runtime in
// the app, so retrieval is Okapi BM25 over the two corpora with LLM query
// expansion supplying recall. The corpus is small (~1.1k narrative spans,
// ~12.5k PM provisions) so the index builds in-process per query surface.
//
// Honesty floor: BM25 always returns *something*, so a candidate only counts
// as a real match if it matches >= 2 distinct query terms AND at least one of
// them is rare (idf above the "appears in <= ~12.5% of docs" line) or it
// matches >= 4 terms. Everything below the floor is dropped, which is what
// lets the pipeline return an honest `insufficient_corpus` instead of three
// vaguely-related board meetings.

const { tokenize } = require('../mining/phrasing');

const STOPWORDS = new Set([
  'the', 'of', 'and', 'to', 'a', 'in', 'that', 'on', 'for', 'with', 'as', 'by',
  'was', 'were', 'be', 'been', 'being', 'is', 'are', 'at', 'its', 'it', 'or',
  'an', 'from', 'would', 'will', 'had', 'has', 'have', 'this', 'these', 'those',
  'their', 'which', 'other', 'into', 'such', 'any', 'each', 'than', 'then',
  'there', 'also', 'certain', 'may', 'mr', 'ms', 'dr',
  // question scaffolding ("how do we phrase X?")
  'how', 'do', 'we', 'phrase', 'say', 'typically', 'our', 'you', 'i', 'what',
  'when', 'where', 'usually', 'draft', 'write', 'describe', 'disclose',
]);

const K1 = 1.4;
const B = 0.75;
// A term is "rare" (an anchor) if it appears in at most this fraction of docs.
const ANCHOR_DF_FRACTION = 0.125;
// Below this corpus size, term rarity carries no signal and the anchor rule
// is skipped (the >= 2 matched-terms floor still applies).
const MIN_CORPUS_FOR_ANCHOR = 25;

/** Content terms only: lowercase word tokens minus stopwords/punctuation. */
function contentTerms(text) {
  const out = [];
  const seen = new Set();
  for (const tok of tokenize(text)) {
    if (!/^[a-z0-9]/.test(tok)) continue;
    if (STOPWORDS.has(tok)) continue;
    if (seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

/**
 * Build a BM25 index. docs: [{id, text, ...}] — extra fields are carried
 * through untouched on search hits.
 */
function buildIndex(docs) {
  const df = new Map();
  const entries = docs.map((doc) => {
    const tokens = tokenize(doc.text).filter((t) => /^[a-z0-9]/.test(t) && !STOPWORDS.has(t));
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return { doc, tf, len: tokens.length };
  });
  const n = entries.length;
  const avgLen = n ? entries.reduce((s, e) => s + e.len, 0) / n : 0;
  const idf = (term) => {
    const d = df.get(term) || 0;
    return Math.log((n - d + 0.5) / (d + 0.5) + 1);
  };
  const anchorDf = n * ANCHOR_DF_FRACTION;
  const anchorIdf = Math.log((n - anchorDf + 0.5) / (anchorDf + 0.5) + 1);
  return { entries, df, n, avgLen, idf, anchorIdf };
}

/**
 * Cheap morphological variants (both de-inflect and re-inflect) so
 * "request" matches "requested" and "reduce" matches "reduced" without a
 * stemmed index. Nonsense variants are harmless: they occur in no doc.
 */
function variantsOf(term) {
  const out = new Set([term]);
  const stems = new Set([term]);
  if (term.length > 4) {
    if (term.endsWith('ies')) stems.add(term.slice(0, -3) + 'y');
    if (term.endsWith('es')) stems.add(term.slice(0, -2));
    if (term.endsWith('s') && !term.endsWith('ss')) stems.add(term.slice(0, -1));
    if (term.endsWith('ed')) {
      stems.add(term.slice(0, -2));
      stems.add(term.slice(0, -1));
    }
    if (term.endsWith('ing')) {
      stems.add(term.slice(0, -3));
      stems.add(term.slice(0, -3) + 'e');
    }
  }
  for (const s of stems) {
    out.add(s);
    if (s.length < 3) continue;
    if (s.endsWith('y')) out.add(s.slice(0, -1) + 'ies');
    if (s.endsWith('e')) {
      out.add(s + 'd');
      out.add(s + 's');
      out.add(s.slice(0, -1) + 'ing');
    } else {
      out.add(s + 's');
      out.add(s + 'es');
      out.add(s + 'ed');
      out.add(s + 'ing');
    }
  }
  return [...out];
}

/**
 * Search the index with pre-extracted query terms.
 * Returns hits above the honesty floor, sorted by score desc:
 *   [{doc, score, matched_terms: [..], anchor_terms: [..]}]
 *
 * opts.requireGroups: [[termA, termB], [termC, ...]] — a doc must contain at
 * least one term (or variant) from EVERY group. This is how a stance-laden
 * question ("the target REFUSED to sign an NDA") avoids returning the topic
 * with the opposite stance (NDA signed): one group pins the topic, one the
 * stance.
 */
function search(index, terms, opts = {}) {
  const minMatched = opts.minMatched ?? Math.min(2, terms.length);
  const requireAnchor = (opts.requireAnchor ?? true) && index.n >= MIN_CORPUS_FOR_ANCHOR;
  const requireGroups = (opts.requireGroups || []).map((group) => group.flatMap(variantsOf));
  const limit = opts.limit ?? 50;
  const termVariants = terms.map((t) => ({ term: t, variants: variantsOf(t) }));

  const hits = [];
  for (const entry of index.entries) {
    if (requireGroups.length && !requireGroups.every((group) => group.some((t) => entry.tf.has(t)))) {
      continue;
    }
    let score = 0;
    const matched = [];
    const anchors = [];
    for (const { term, variants } of termVariants) {
      // Best-variant contribution: a term counts once, at its strongest form.
      let best = 0;
      let bestIdf = 0;
      for (const v of variants) {
        const f = entry.tf.get(v) || 0;
        if (f === 0) continue;
        const vIdf = index.idf(v);
        const s = vIdf * ((f * (K1 + 1)) / (f + K1 * (1 - B + B * (entry.len / (index.avgLen || 1)))));
        if (s > best) {
          best = s;
          bestIdf = vIdf;
        }
      }
      if (best === 0) continue;
      score += best;
      matched.push(term);
      if (bestIdf >= index.anchorIdf) anchors.push(term);
    }
    if (score <= 0 || matched.length < minMatched) continue;
    if (requireAnchor && anchors.length === 0 && matched.length < 4) continue;
    hits.push({ doc: entry.doc, score, matched_terms: matched, anchor_terms: anchors });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

module.exports = { contentTerms, buildIndex, search, variantsOf, STOPWORDS, ANCHOR_DF_FRACTION, MIN_CORPUS_FOR_ANCHOR };
