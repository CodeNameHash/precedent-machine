// WP-V5-016 (step 14) — the deterministic lexicon: question form → Query IR.
//
// This is the fast path, and it is the path that must carry the flagship
// experience ("How do people phrase turning down exclusivity?" → cited examples
// with no model in the loop). It is pure in-memory pattern matching over the
// registries loaded by registry.js — no I/O, no model, no corpus scan.
//
// RULE DISCIPLINE (binding, Principle 7):
//   1. A rule may only name a key that registry.js verified exists. Every rule
//      below routes its vocabulary through actionType()/attrValue()/statKey()/
//      conceptFor(), which throw if the key is not in db/seeds/vocab/.
//   2. A concept-backed rule NEVER rewrites the concept's owner-approved
//      compiled_predicate. It selects the concept; the predicate travels as
//      seeded. If a question needs a different predicate, that is a vocabulary
//      request for Ben, not a compiler liberty.
//   3. Triggers are grounded in the target's OWN registry text — its key,
//      display_label, definition, or (for concepts) text_signature. A trigger
//      is a way of SAYING the registry entry, never a new meaning for it.
//   4. `known_gaps` declares, per rule, the part of a question the vocabulary
//      genuinely cannot express. Those fragments are disclosed on every
//      compile — the compiler never quietly drops half a question.

'use strict';

const {
  actionType,
  attrValue,
  conceptFor,
  statKey,
  contentTokens,
  rankStats,
} = require('./registry');

const { phrasebook, filterList, sequence, aggregate } = require('./ir');
const { registerPatterns, registerPrefixes } = require('./fuzzy');
const { UNTYPED_MARKERS } = require('./untyped');

/* ----------------------------- match helpers ------------------------------ */

/**
 * Run a group of alternative patterns; return the first hit with its span, or
 * null. Spans feed unmatched-fragment computation.
 */
function firstHit(text, patterns) {
  for (const p of patterns) {
    const m = p.exec(text);
    if (m) return { text: m[0], start: m.index, end: m.index + m[0].length, pattern: p.source };
  }
  return null;
}

/**
 * `all` = every group must hit (AND across groups, OR within a group).
 * Returns {hits: [...spans]} or null.
 */
function matchGroups(text, groups) {
  const hits = [];
  for (const group of groups) {
    // Every alternative that fires is recorded, not just the first: the spans
    // drive unmatched-fragment reporting, and a word the rule DID read must
    // not be reported back to the user as unread.
    const groupHits = [];
    for (const p of group) {
      for (const m of text.matchAll(new RegExp(p.source, `${p.flags.replace('g', '')}g`))) {
        groupHits.push({ text: m[0], start: m.index, end: m.index + m[0].length, pattern: p.source });
      }
    }
    if (!groupHits.length) return null;
    hits.push(...groupHits);
  }
  return hits;
}

const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

function parseCount(word) {
  if (word === undefined || word === null) return null;
  const w = String(word).toLowerCase();
  if (/^\d+$/.test(w)) return Number(w);
  return Object.prototype.hasOwnProperty.call(NUMBER_WORDS, w) ? NUMBER_WORDS[w] : null;
}

/* ------------------------------- the rules -------------------------------- */

/**
 * A rule is {id, target, match(ctx) -> candidate|null}. `target` is metadata
 * for the scoreboard; `match` returns the candidate the compiler ranks.
 *
 * Candidate shape:
 *   {rule_id, outcome, concept_key?, ir, matched{}, confidence, spans[], known_gaps[]}
 */

/** Concept-backed rule factory: the concept's seeded predicate, unmodified. */
function conceptRule(id, conceptKey, groups, opts = {}) {
  const concept = conceptFor(conceptKey); // Principle 7 gate
  return {
    id,
    target: { type: 'concept', key: conceptKey, kind: concept.compiled_predicate.kind },
    patterns: [...groups.flat(), ...((opts.demoteIf && opts.demoteIf.patterns) || [])],
    match(ctx) {
      const hits = matchGroups(ctx.normalized, groups);
      if (!hits) return null;
      const bonus = opts.quotedTermOfArt && ctx.quoted.some((q) => opts.quotedTermOfArt.test(q)) ? 0.05 : 0;
      // A question that names a thing AND asks what followed it is a question
      // about the sequence, not about the thing's phrasing. The single-concept
      // reading stays on the ballot as an alternate — it is demoted, never
      // suppressed, because the user may well have meant it.
      const demoted = opts.demoteIf && firstHit(ctx.normalized, opts.demoteIf.patterns) ? opts.demoteIf.delta : 0;
      return {
        rule_id: id,
        outcome: 'concept_hit',
        concept_key: conceptKey,
        // The owner-approved predicate, verbatim. Rule 2 above.
        ir: JSON.parse(JSON.stringify(concept.compiled_predicate)),
        matched: {
          concepts: [{
            key: concept.key,
            label: concept.label,
            version: concept.version,
            status: concept.status,
            definition: concept.definition,
          }],
        },
        confidence: Math.max(0.05, Math.min(0.98, (opts.confidence ?? 0.9) + bonus - demoted)),
        demoted: demoted ? { delta: demoted, reason: opts.demoteIf.reason } : null,
        spans: hits,
        known_gaps: (opts.knownGaps || []).map((g) => ({ ...g })),
      };
    },
  };
}

/** Literal typed rule factory: outcome (b) — an echoed registry-key query. */
function literalRule(id, { groups, build, confidence = 0.8, target, knownGaps = [] }) {
  return {
    id,
    target,
    patterns: groups.flat(),
    match(ctx) {
      const hits = matchGroups(ctx.normalized, groups);
      if (!hits) return null;
      const built = build(ctx, hits);
      if (!built) return null;
      return {
        rule_id: id,
        outcome: 'literal_typed_query',
        concept_key: null,
        ir: built.ir,
        matched: built.matched,
        confidence: built.confidence ?? confidence,
        spans: hits,
        known_gaps: [...knownGaps, ...(built.known_gaps || [])],
      };
    },
  };
}

// --- shared phrase groups (grounded in registry labels/definitions) --------

const G = {
  exclusivity: [/\bexclusiv\w*/],
  decline: [/\b(turn(?:ing|ed)? down|declin\w*|refus\w*|reject\w*|say(?:ing)? no|not (?:willing|prepared|agree) to|would not (?:agree|grant)|no exclusivity|without exclusivity|push(?:ing|ed)? back on)\b/],
  process: [/\b(process|discussion|discussions|talk|talks|negotiation|negotiations|deal)\b/],
  ending: [/\b(end(?:ing|ed|s)?|terminat(?!ion fee|ion fees)\w*|break(?:ing)? off|broke off|call(?:ing|ed)? (?:it|the process) off|wind(?:ing)? (?:it )?down|withdrew|withdraw\w*|pull(?:ed|ing)? out|walk(?:ed|ing)? away)\b/],
  pause: [/\b(paus\w*|dormant|stall\w*|went quiet|on hold|hiatus|idle|went dark|lull|quiet period)\b/],
  resume: [/\b(restart\w*|resum\w*|re-?engag\w*|picked (?:it )?back up|start(?:ed)? (?:up )?again|came back to the table|reopen\w*|re-?open\w*)\b/],
  board: [/\b(boards?|directors?|special committees?|committees?)\b/],
  bidOrOffer: [/\b(bid|bids|offer|offers|proposal|proposals|price)\b/],
  // "determines not to accept" / "resolved not to proceed" are how filings
  // (and Ben, 2026-07-27) word a board rejection — the bare "not accept\w*"
  // alternative missed the infinitive form ("not TO accept").
  rejectWord: [/\b(reject\w*|turn(?:ing|ed)? down|declin\w*|inadequate|not accept\w*|not to accept|determin\w* not to (?:accept|proceed)|resolv\w* not to (?:accept|proceed)|refus\w*|unacceptable|too low)\b/],
  deadline: [/\b(deadline|deadlines|ultimatum|expir\w*|take[- ]it[- ]or[- ]leave[- ]it|drop dead date|by \d{1,2}\s*(?:am|pm)|time limit)\b/],
  impose: [/\b(impos\w*|set|setting|gave|give|giving|press\w*|apply|applied|put)\b/],
  advisor: [/\b(advisor|advisors|adviser|advisers|banker|bankers|financial advisor)\b/],
  disclose: [/\b(disclos\w*|conflict|conflicts|prior relationship|relationships?|connection)\b/],
  phrasebookForm: [/\b(how (?:do|does|are|is)|phras\w*|word(?:ed|ing)?|language|example|examples|show me|show)\b/],
};

const RULES = [
  /* ---- concept-backed (the 20 concepts that answer golden questions) ---- */

  conceptRule('exclusivity_declined', 'exclusivity_declined', [G.exclusivity, G.decline], { confidence: 0.93 }),

  conceptRule('process_ended', 'process_ended', [G.process, G.ending], {
    confidence: 0.86,
  }),

  conceptRule('dormant_then_resumed', 'dormant_then_resumed', [G.pause, G.resume], { confidence: 0.92 }),

  conceptRule('best_and_final', 'best_and_final', [[/\bbest and final\b/]], {
    confidence: 0.9,
    quotedTermOfArt: /best and final/,
    demoteIf: {
      patterns: [/\b(followed by|was followed|then|anyway|another (?:raise|bid|increase)|rais(?:e|ed|ing)|increas(?:e|ed|ing))\b/],
      delta: 0.1,
      reason: 'the question asks what FOLLOWED the best-and-final claim, which is a SEQUENCE reading',
    },
  }),

  conceptRule('board_rejected_bid', 'board_rejected_bid', [G.board, G.rejectWord, G.bidOrOffer], { confidence: 0.9 }),

  conceptRule('deadline_pressure', 'deadline_pressure', [G.deadline, G.impose], { confidence: 0.88 }),

  conceptRule('cvr_proposal', 'cvr_proposal', [[/\bcvrs?\b|contingent value right\w*|earn[- ]?out\w*|milestone payment\w*/]], {
    confidence: 0.9,
  }),

  conceptRule('topping_bid', 'topping_bid', [
    [/\b(topping bid\w*|topping|interlop\w*|competing (?:bid|offer|proposal))\b/],
    [/\b(after (?:the )?sign\w*|post[- ]sign\w*|once (?:the deal|it) was signed|arrived after)\b/],
  ], { confidence: 0.9 }),

  conceptRule('matching_rights_exercise', 'matching_rights_exercise', [
    [/\bmatch(?:ing)? right\w*|right to match|match(?:ed|ing)? the (?:bid|offer|proposal)|match window\b/],
  ], { confidence: 0.92 }),

  conceptRule('leak_response', 'leak_response', [
    [/\b(leak\w*|press (?:report|leak|story)|media report\w*|rumor\w*|rumour\w*|news (?:report|story))\b/],
  ], { confidence: 0.88 }),

  conceptRule('data_room_access', 'data_room_access', [
    [/\b(data[ -]?room|diligence access|access to (?:the )?(?:data|diligence|information)|granting access|due diligence access)\b/],
  ], { confidence: 0.9 }),

  conceptRule('standstill_negotiation', 'standstill_negotiation', [
    [/\b(standstill\w*|don'?t ask don'?t waive|dadw)\b/],
  ], { confidence: 0.92 }),

  conceptRule('termination_fee_negotiation', 'termination_fee_negotiation', [
    [/\b(termination fee\w*|break(?:[- ]?up)? fee\w*|reverse termination fee\w*)\b/],
  ], { confidence: 0.92 }),

  conceptRule('information_refusal', 'information_refusal', [
    [/\b(refus\w*|declin\w*|withh?(?:e|o)ld\w*|would not provid\w*|did not provid\w*|not provid\w*|denied)\b/],
    [/\b(information|data|projection\w*|document\w*|material\w*|answer\w*|access)\b/],
  ], { confidence: 0.88 }),

  conceptRule('activist_involvement', 'activist_involvement', [
    [/\b(activist\w*|proxy contest\w*|proxy fight\w*|13d|shareholder campaign|hostile shareholder)\b/],
  ], {
    confidence: 0.85,
    knownGaps: [{
      fragment_kind: 'party_relationship',
      note: 'party_relationships[kind=activist] is not an IR selector source (III.0 sources are actions, positions, postures, track_phases, deal_phases), so a party that is an activist but takes no typed action or posture is not reachable from this predicate.',
    }],
  }),

  conceptRule('price_floor_push', 'price_floor_push', [
    [/\b(price floor|floor price|minimum price|will not (?:go|sell|engage) below|would not (?:go|sell|engage) below|push\w* for (?:a )?(?:higher|better|floor)|demand\w* (?:a )?(?:higher|better) price|improvement demand\w*)\b/],
  ], { confidence: 0.88 }),

  conceptRule('special_committee_process', 'special_committee_process', [
    [/\b(special committees?|independent committees?|transaction committees?)\b/],
  ], { confidence: 0.94 }),

  conceptRule('walk_and_return', 'walk_and_return', [
    [/\b(walk(?:ed|ing)? (?:away|out)?|left the table|terminat\w*|withdrew|pull(?:ed)? out)\b/],
    [/\b(came? back|come back|return\w*|re-?engag\w*|resum\w*|reappear\w*)\b/],
  ], {
    confidence: 0.89,
    knownGaps: [{
      fragment_kind: 'package_comparison',
      note: 'The "came back LOWER" comparison is a consideration-package post-filter, not an IR predicate — III.0 selectors cannot compare the economics of two packages across a sequence. The sequence returns walk→return pairs; the price direction is not filtered.',
    }],
  }),

  conceptRule('unsolicited_reopen', 'unsolicited_reopen', [
    [/\bunsolicited\b/],
    [/\b(after|once|following|conclud\w*|ended|standalone|terminat\w*|walked away)\b/],
  ], { confidence: 0.9 }),

  conceptRule('superior_proposal_flow', 'superior_proposal_flow', [
    [/\b(superior proposal\w*|superior offer\w*|change of recommendation|recommendation chang\w*|chang\w* (?:its |their )?recommendation)\b/],
  ], { confidence: 0.9 }),

  /* ---- literal typed queries (outcome (b)) ---- */

  // Golden #13. `track_count` is the FILTER_LIST deal-filter for leaf tracks
  // (II.4: deal-level counts sum over leaf tracks only) = distinct bidders.
  literalRule('bidder_count_filter', {
    target: { type: 'deal_filter', key: 'track_count', kind: 'FILTER_LIST' },
    groups: [
      [/\b(?:more than|over|at least|fewer than|less than|no more than|exactly)\s+(\w+)\s+bidder/, /\b(\w+)\s+or more bidder/],
      [/\bbidder/],
    ],
    build(ctx, hits) {
      const span = hits[0].text;
      const numMatch = /(?:more than|over|at least|fewer than|less than|no more than|exactly)\s+(\w+)|\b(\w+)\s+or more/.exec(span);
      const n = parseCount(numMatch && (numMatch[1] || numMatch[2]));
      if (n === null) return null;
      let op = 'gte';
      let value = n;
      if (/more than|over/.test(span)) value = n + 1;
      else if (/fewer than|less than/.test(span)) { op = 'lte'; value = n - 1; }
      else if (/no more than/.test(span)) { op = 'lte'; value = n; }
      else if (/exactly/.test(span)) { op = 'eq'; value = n; }
      if (value < 0) return null;
      return {
        ir: filterList({
          dealFilters: [{
            field: 'track_count',
            op,
            value,
            note: 'track_count counts LEAF tracks per II.4 — one leaf track per distinct counterparty, cohort children counted, split parents not double-counted.',
          }],
          level: 'deal',
        }),
        matched: { deal_filters: [{ field: 'track_count', op, value }] },
        confidence: 0.84,
      };
    },
  }),

  // Ben, 2026-07-27: "how are management projections given to the board" got
  // a refusal — the vocabulary DOES track this (projections_delivered,
  // board_reviewed_projections are signed F6/F7 types) but no rule reached
  // them. A literal typed query over the two signed keys, advisor_disclosure
  // style. "updated"/"revised" questions land here too:
  // board_reviewed_projections[disposition=directed_revisions] rows are in
  // the result set; a finer changed-vs-initial predicate would need new
  // vocabulary (a Ben-approved seed), which this rule does not invent.
  literalRule('projections_flow', {
    target: { type: 'action_types', key: 'projections_flow', kind: 'PHRASEBOOK' },
    groups: [
      [/\b(projections?|forecasts?|financial model\w*)\b/],
      [/\b(given|gave|deliver\w*|present\w*|provid\w*|shar(?:e|ed|ing)|review\w*|updat\w*|revis\w*|prepar\w*|approv\w*|boards?|committees?|management)\b/],
    ],
    build() {
      const keys = [actionType('projections_delivered'), actionType('board_reviewed_projections')];
      return {
        ir: phrasebook({
          level: 'deal',
          union: [{
            source: 'actions',
            where: [{ field: 'action_type', op: 'in', value: keys }],
            note: 'No owner-approved concept covers projections flow; this is a literal typed query over the two signed projection types (delivery + board review, incl. disposition=directed_revisions rows for updated projections).',
          }],
        }),
        matched: { action_types: keys },
        confidence: 0.82,
      };
    },
    knownGaps: [{
      fragment_kind: 'projection_change_typing',
      note: 'The ledger records that projections were delivered and that a board review directed revisions; it does not type WHAT changed between projection sets. Characterising changes at a high level is a vocabulary request (new attrs), not a compiler liberty.',
    }],
  }),

  // Golden #17. Both keys are signed F5 advisor-governance types.
  literalRule('advisor_disclosure', {
    target: { type: 'action_types', key: 'advisor_disclosure', kind: 'PHRASEBOOK' },
    groups: [G.advisor, G.disclose],
    build() {
      const keys = [actionType('advisor_disclosure_letter_delivered'), actionType('advisor_conflict_disclosed')];
      return {
        ir: phrasebook({
          level: 'deal',
          union: [{
            source: 'actions',
            where: [{ field: 'action_type', op: 'in', value: keys }],
            note: 'No owner-approved concept covers advisor disclosure; this is a literal typed query over the two signed F5 disclosure types.',
          }],
        }),
        matched: { action_types: keys },
        confidence: 0.82,
      };
    },
  }),

  // Golden #23: best-and-final followed by another raise. `bid_revised` was
  // ABSORBED into ioi_submitted[revision=revised] by taxonomy v1.1 item 1 —
  // emitting bid_revised would be inventing a retired key.
  literalRule('best_and_final_then_raise', {
    target: { type: 'sequence', key: 'best_and_final_then_revised_bid', kind: 'SEQUENCE' },
    groups: [
      [/\bbest and final\b/],
      [/\b(followed by|then|anyway|another (?:raise|bid|increase)|rais\w*|increas\w*|bump\w*|went (?:up|higher)|improv\w*)\b/],
    ],
    build() {
      return {
        ir: sequence({
          level: 'track',
          steps: [
            {
              source: 'postures',
              where: [{ field: 'posture_type', op: 'eq', value: attrValue('posture', 'best_and_final') }],
              note: 'Step 0 — the term-of-art posture (concept best_and_final, composed as its step 0 per that concept\'s own note).',
            },
            {
              source: 'actions',
              where: [
                { field: 'action_type', op: 'eq', value: actionType('ioi_submitted') },
                {
                  field: 'revision',
                  op: 'eq',
                  value: attrValue('revision', 'revised'),
                  note: 'v1.1 item 1: ioi_submitted absorbed the dropped bid_revised type; a revision is ioi_submitted[revision=revised].',
                },
              ],
              note: 'Step 1 — the raise that followed the "final" bid.',
            },
          ],
          gaps: [{ between: [0, 1], min_days: 0, note: 'The raise must fall after the best-and-final claim under every consistent date assignment.' }],
        }),
        matched: {
          concepts: [{ key: 'best_and_final', label: conceptFor('best_and_final').label, role: 'step_0_source' }],
          action_types: ['ioi_submitted'],
          attributes: [{ dimension: 'posture', value: 'best_and_final' }, { dimension: 'revision', value: 'revised' }],
        },
        confidence: 0.92,
      };
    },
    knownGaps: [{
      fragment_kind: 'same_bidder_binding',
      note: 'level=track binds both steps to one counterparty track, which is the closest expressible form of "the same bidder raised anyway". There is no actor-identity predicate in III.0.',
    }],
  }),

  // Generic AGGREGATE: an aggregate-intent question resolved against the
  // signed stat registry (II.9). Goldens #14 and #15 land here.
  literalRule('stat_lookup', {
    target: { type: 'stat', key: '(registry-ranked)', kind: 'AGGREGATE' },
    groups: [
      [/\b(median|average|mean|typical|what (?:share|percentage|percent|proportion|fraction)|how often|how many .* on average|rate of|prevalence|distribution)\b/],
    ],
    build(ctx) {
      const ranked = rankStats(ctx.tokens, 3).filter((s) => s.hits >= 2 || s.score >= 1.5);
      if (!ranked.length) return null;
      const top = ranked[0];
      return {
        ir: aggregate({ statKey: statKey(top.key) }),
        matched: { stats: [{ stat_key: top.key, display_label: top.display_label, score: top.score }] },
        confidence: Math.min(0.88, 0.6 + 0.07 * top.hits),
      };
    },
  }),
];

/* ------------------------- generic registry fallback ---------------------- */

// Deliberately absent: a "match the closest action type and hope" rule. The
// packet is explicit — never map to a wrong-but-adjacent predicate silently.
// Unmatched questions become typed failures with nearest_concepts, which is
// what the LLM fallback lane exists to improve on.

/* --------------------------- spelling vocabulary -------------------------- */

// The typo corrector protects and targets EXACTLY the vocabulary this matcher
// looks for — the rule patterns above plus the untyped-dimension markers — so
// the two can never drift into disagreement. Registered at load, once.
registerPatterns([
  ...RULES.flatMap((r) => r.patterns || []),
  // The whole shared phrase-group table, not only the groups a rule currently
  // wires up: G is the matcher's vocabulary, and a word it knows how to read
  // must never be "corrected" into something else.
  ...Object.values(G).flat(),
  ...UNTYPED_MARKERS.map((m) => m.pattern),
]);

// Actor nouns are matched as stems by the compiler's disclosure layer, so they
// are protected as prefixes: "sellers"/"targets"/"bidders" are understood
// words, not misspellings of registry terms.
registerPrefixes([
  'bidder', 'buyer', 'seller', 'target', 'acquirer', 'acquiror', 'purchaser',
  'company', 'management', 'ceo', 'cfo', 'chairman', 'founder', 'sponsor',
  'advisor', 'adviser', 'banker', 'lawyer', 'counsel', 'shareholder',
  'stockholder', 'investor',
]);

module.exports = { RULES, G, parseCount, NUMBER_WORDS, matchGroups, firstHit };
