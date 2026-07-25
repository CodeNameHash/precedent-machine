// WP-V5-016 (step 14) — the refusal guard: dimensions the index does not type.
//
// Principle: the ledger records DISCLOSED CONDUCT with a verbatim span. It does
// not record intent, secrecy, mental state, or anyone's evaluation of whether
// conduct was reasonable, aggressive, or in good faith. A question whose SUBJECT
// is one of those dimensions cannot be answered by any predicate over the
// registries — and the honest failure is better than the adjacent-but-wrong
// concept that would otherwise score highest.
//
// This guard runs FIRST, before the lexicon, precisely because the wrong-but-
// adjacent match is the failure mode: "the CEO negotiated behind the board's
// back" contains "board" and "negotiat*", which score against board_rejected_bid
// and standstill_negotiation. Scoring is not the arbiter here; the dimension is.
//
// Every entry names the untyped dimension and cites why. This table describes
// what the DATA MODEL omits — it is not a topic blocklist, and it never grows
// to cover questions that are merely hard.

'use strict';

/**
 * @typedef {object} UntypedMarker
 * @property {string} id
 * @property {RegExp} pattern matched against the normalized question
 * @property {string} dimension the untyped dimension the question asks about
 * @property {string} why
 */

/** @type {UntypedMarker[]} */
const UNTYPED_MARKERS = [
  {
    id: 'secrecy_concealment',
    pattern: /\b(behind (the |their |his |her )?\w+(?:'s)? back|secretly|in secret|covertly|without (?:telling|informing|disclosing to|the knowledge of)|concealed|hid (?:from|the)|kept (?:it )?(?:quiet|hidden))\b/,
    dimension: 'concealment / undisclosed conduct',
    why: 'The ledger types conduct that a filing narrates. Conduct that was concealed is by construction not in the narrative, and "was it concealed" is not an attribute of any action type.',
  },
  {
    id: 'mental_state',
    pattern: /\b(think|thought|believe[ds]?|felt|feel|worried|concerned about|intended to|intention|motive|really wanted|privately)\b/,
    dimension: 'internal mental state',
    why: 'Actions carry a typed valence and posture, never a party\'s or advisor\'s internal view. What someone thought is not disclosed conduct.',
  },
  {
    id: 'subjective_characterization',
    pattern: /\b(most |more |least |overly |too |unusually |especially )?(aggressive|reasonable|unreasonable|harsh|soft|tough|savvy|clever|smart|weak|strong)(ly|ness)?\b/,
    dimension: 'subjective characterization of conduct',
    why: 'No registry dimension grades conduct on an evaluative scale. Ranking parties or advisors by adjectives would be the compiler inventing a measure.',
  },
  {
    id: 'accusation',
    // The doubled-consonant forms are spelled both ways in practice
    // ("sandbaged"), and a refusal must not depend on the user spelling an
    // accusation correctly.
    pattern: /\b(sandbag(?:g?ed|g?ing)?|lowball(?:ed|ing)?|misled|misrepresent(?:ed|ation)?|lied|deceiv(?:ed|ing)|manipulat(?:ed|ing|ion)|colluded|collusion)\b/,
    dimension: 'accusation of improper conduct',
    why: 'An accusation is a characterization of conduct, not a typed action. The underlying disclosed act may be typed; the accusation is not.',
  },
  {
    id: 'legal_conclusion',
    pattern: /\b(bad[- ]faith|good[- ]faith|breach(?:ed|ing)? (?:of )?(?:its |their |his |her )?(?:fiduciary )?dut(?:y|ies)|fiduciary breach|unlawful|illegal|violat(?:ed|ion) of (?:its |their )?dut)\b/,
    dimension: 'legal conclusion',
    why: 'Whether conduct was in bad faith or breached a duty is an adjudicated conclusion, not a fact the extractor can read off a filing.',
  },
];

/**
 * @param {string} normalized normalized question text
 * @returns {{id: string, dimension: string, why: string, fragment: string}|null}
 */
function untypedDimension(normalized) {
  for (const m of UNTYPED_MARKERS) {
    const hit = m.pattern.exec(normalized);
    if (hit) {
      return { id: m.id, dimension: m.dimension, why: m.why, fragment: hit[0].trim() };
    }
  }
  return null;
}

module.exports = { UNTYPED_MARKERS, untypedDimension };
