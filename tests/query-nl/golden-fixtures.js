// WP-V5-016 acceptance fixtures — hand-written expectations for the 30
// questions in docs/spec/research/nl-golden-suite.md.
//
// AUTHORING RULES (so this file stays an acceptance test, not a mirror of the
// implementation):
//   - Expectations are written from the SUITE'S STATED INTENT (kind + core
//     predicates), never by pasting compiler output. Incidental fields
//     (limit_contract, note strings, branch ordering) are deliberately not
//     asserted.
//   - `required_predicates` must each appear SOMEWHERE in the compiled IR
//     (any branch, any step, any requires_prior). That is the "core predicate"
//     bar the packet sets.
//   - `divergence` records where the suite's one-line sketch and the
//     OWNER-APPROVED concept seed disagree. The seed wins — it is signed
//     vocabulary and it states its reason — and the disagreement is recorded
//     here rather than quietly resolved.
//   - `shortfalls` records the part of a question v1 vocabulary cannot
//     express. These are counted and printed by the golden test: honesty over
//     green.
//   - `must_refuse` fixtures assert outcome (c) with the reason and the
//     untyped dimension, not a stack trace.

'use strict';

const ANSWERABLE = [
  {
    n: 1,
    question: 'How do people phrase turning down exclusivity?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'exclusivity_declined',
    required_predicates: [
      { field: 'action_type', op: 'eq', value: 'exclusivity_declined' },
      { field: 'term_key', op: 'eq', value: 'exclusivity' },
    ],
  },
  {
    n: 2,
    question: 'How does one phrase ending a process?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'process_ended',
    required_predicates: [
      { field: 'action_type', op: 'in', value: ['discussions_terminated', 'party_withdrew_from_process', 'bid_withdrawn'] },
    ],
  },
  {
    n: 3,
    question: 'Find a process that paused for months then restarted.',
    expect_kind: 'SEQUENCE',
    expect_concept: 'dormant_then_resumed',
    expect_level: 'track',
    required_sources: ['track_phases', 'actions'],
    required_predicates: [
      { field: 'phase', op: 'eq', value: 'dormant' },
      { field: 'action_type', op: 'eq', value: 'discussions_resumed' },
    ],
    required_gap: { between: [0, 1], min_days: 60 },
    divergence: {
      golden_says: 'level=deal',
      compiles_to: 'level=track',
      why: 'The signed concept seed sets level=track with its reason recorded in the predicate note (Fable fix F7): at deal level, counterparty A\'s dormancy could pair with counterparty B\'s resumption. The owner-approved predicate governs.',
    },
  },
  {
    n: 4,
    question: 'Show me "best and final" phrasings.',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'best_and_final',
    required_predicates: [{ field: 'posture_type', op: 'eq', value: 'best_and_final' }],
  },
  {
    n: 5,
    question: 'Examples of boards rejecting a bid as inadequate.',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'board_rejected_bid',
    required_predicates: [
      { field: 'action_type', op: 'eq', value: 'board_determination_made' },
      { field: 'valence', op: 'eq', value: 'reject' },
    ],
  },
  {
    n: 6,
    question: 'How do bidders impose deadlines?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'deadline_pressure',
    required_predicates: [
      { field: 'action_type', op: 'eq', value: 'deadline_imposed' },
      { field: 'posture_type', op: 'eq', value: 'deadline_ultimatum' },
    ],
    shortfalls: [{
      fragment: 'bidder',
      why: 'No actor-identity predicate exists in III.0 — the result is not restricted to bidder-side actions. Disclosed on every compile.',
    }],
  },
  {
    n: 7,
    question: 'Show CVR proposals and how they’re phrased.',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'cvr_proposal',
    required_predicates: [{ field: 'term_key', op: 'eq', value: 'cvr' }],
  },
  {
    n: 8,
    question: 'Deals where a topping bid arrived after signing.',
    expect_kind: 'FILTER_LIST',
    expect_concept: 'topping_bid',
    required_predicates: [
      { field: 'action_type', op: 'eq', value: 'ioi_submitted' },
      { field: 'attrs.context', op: 'eq', value: 'topping' },
      { field: 'phase', op: 'eq', value: 'topping_period' },
    ],
    expect_normalization: { from: 'context', to: 'attrs.context' },
  },
  {
    n: 9,
    question: 'How are matching rights exercised on the record?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'matching_rights_exercise',
    required_predicates: [
      { field: 'action_type', op: 'eq', value: 'match_right_exercised' },
      { field: 'action_type', op: 'eq', value: 'superior_proposal_notice_given' },
    ],
  },
  {
    n: 10,
    question: 'What do parties do right after a press leak?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'leak_response',
    required_predicates: [{ field: 'action_type', op: 'eq', value: 'media_report_published' }],
    divergence: {
      golden_says: 'SEQUENCE, media_report_published → next action',
      compiles_to: 'PHRASEBOOK with requires_prior{link_type: triggered_by} over media_report_published',
      why: 'The signed concept answers the question with the CAUSALLY LINKED responses rather than with whatever happened next in time — its own note calls this out (item 32). It is the stronger answer to the same question, and it is the owner-approved predicate.',
    },
  },
  {
    n: 11,
    question: 'How do targets phrase granting data-room access?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'data_room_access',
    required_predicates: [{ field: 'action_type', op: 'eq', value: 'diligence_access_granted' }],
    shortfalls: [{ fragment: 'target', why: 'No actor-identity predicate (III.0).' }],
  },
  {
    n: 12,
    question: 'Show standstill negotiation positions.',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'standstill_negotiation',
    required_predicates: [{ field: 'term_key', op: 'eq', value: 'nda_standstill' }],
  },
  {
    n: 13,
    question: 'Which deals had more than three bidders?',
    expect_kind: 'FILTER_LIST',
    expect_concept: null,
    expect_outcome: 'literal_typed_query',
    required_deal_filters: [{ field: 'track_count', op: 'gte', value: 4 }],
    note: 'No concept covers bidder breadth as a deal filter; the compiler emits the literal typed query (outcome (b)) over track_count, which II.4 defines as leaf tracks = distinct counterparties. "more than three" → gte 4.',
  },
  {
    n: 14,
    question: 'Median days from first contact to signing.',
    expect_kind: 'AGGREGATE',
    expect_concept: null,
    expect_outcome: 'literal_typed_query',
    expect_stat: 'first_contact_to_signing_days',
  },
  {
    n: 15,
    question: 'What share of processes granted exclusivity?',
    expect_kind: 'AGGREGATE',
    expect_concept: null,
    expect_outcome: 'literal_typed_query',
    expect_stat: 'exclusivity_grant_rate',
  },
  {
    n: 16,
    question: 'Examples of special committees being formed.',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'special_committee_process',
    required_predicates: [
      { field: 'action_type', op: 'in', value: ['special_committee_formed', 'special_committee_met'] },
    ],
  },
  {
    n: 17,
    question: 'How do advisors disclose prior relationships?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: null,
    expect_outcome: 'literal_typed_query',
    required_predicates: [
      { field: 'action_type', op: 'in', value: ['advisor_disclosure_letter_delivered', 'advisor_conflict_disclosed'] },
    ],
    note: 'No concept covers advisor disclosure; both action types are signed F5 keys, so this is a clean literal typed query.',
    shortfalls: [{
      fragment: 'prior',
      why: '"prior" (as in prior relationship) is not an attribute dimension on either disclosure type — the query returns disclosures, not specifically disclosures of PRIOR relationships.',
    }],
  },
  {
    n: 18,
    question: 'Show how termination fees moved during negotiations.',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'termination_fee_negotiation',
    required_predicates: [
      { field: 'term_key', op: 'eq', value: 'termination_fee' },
      { field: 'term_key', op: 'eq', value: 'reverse_termination_fee' },
    ],
    shortfalls: [{
      fragment: 'grouped by proposal_group',
      why: 'The suite asks for positions grouped by proposal_group. III.0 has no GROUP BY: `positions.proposal_group_id` travels on every returned row (it is in the executor\'s selectCols), so the grouping is a rendering step in WP-V5-018, not an IR clause.',
    }],
  },
  {
    n: 19,
    question: 'Deals where the buyer walked and came back at a lower price.',
    expect_kind: 'SEQUENCE',
    expect_concept: 'walk_and_return',
    required_predicates: [
      { field: 'phase', op: 'in', value: ['terminated', 'withdrawn'] },
      { field: 'action_type', op: 'eq', value: 'discussions_resumed' },
    ],
    expect_unmatched_kinds: ['package_comparison'],
    shortfalls: [{
      fragment: 'at a lower price',
      why: 'The came-back-LOWER comparison is a consideration-package post-filter. III.0 selectors cannot compare the economics of two packages across a sequence, and the concept seed says so explicitly (substrate_limits). The compiler returns walk→return pairs and DISCLOSES the unfiltered price direction rather than pretending.',
    }],
  },
  {
    n: 20,
    question: 'How do parties phrase refusing to provide information?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'information_refusal',
    required_predicates: [
      { field: 'action_type', op: 'eq', value: 'information_withheld' },
      { field: 'posture_type', op: 'eq', value: 'information_leverage' },
    ],
  },
  {
    n: 21,
    question: 'Show unsolicited approaches after a process was concluded.',
    expect_kind: 'SEQUENCE',
    expect_concept: 'unsolicited_reopen',
    required_sources: ['deal_phases', 'actions'],
    required_predicates: [
      { field: 'phase', op: 'in', value: ['concluded_standalone', 'terminated'] },
      { field: 'action_type', op: 'eq', value: 'approach_made' },
      { field: 'attrs.first_contact', op: 'eq', value: 'false' },
    ],
  },
  {
    n: 22,
    question: 'Examples of activist involvement during a process.',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'activist_involvement',
    required_predicates: [
      { field: 'action_type', op: 'in', value: ['activist_position_disclosed', 'proxy_contest_threatened'] },
      { field: 'posture_type', op: 'eq', value: 'bypass_board_threat' },
    ],
    expect_unmatched_kinds: ['party_relationship'],
    shortfalls: [{
      fragment: 'party_relationships[kind=activist]',
      why: 'party_relationships is not an III.0 selector source. An activist that holds a position but takes no typed action or posture is unreachable. Disclosed, not silently dropped.',
    }],
  },
  {
    n: 23,
    question: 'Cases where "best and final" was followed by another raise anyway.',
    expect_kind: 'SEQUENCE',
    expect_concept: null,
    expect_outcome: 'literal_typed_query',
    required_sources: ['postures', 'actions'],
    required_predicates: [
      { field: 'posture_type', op: 'eq', value: 'best_and_final' },
      { field: 'action_type', op: 'eq', value: 'ioi_submitted' },
      { field: 'attrs.revision', op: 'eq', value: 'revised' },
    ],
    expect_alternate_concepts: ['best_and_final'],
    note: 'The suite names `bid_revised` as step 1. That type was ABSORBED into ioi_submitted[revision=revised] by taxonomy v1.1 item 1 and is not in the signed registry, so emitting it would violate Principle 7. The compiler emits the surviving expression of the same event.',
  },
  {
    n: 24,
    question: 'Show board recommendation changes after a superior proposal.',
    expect_kind: 'SEQUENCE',
    expect_concept: 'superior_proposal_flow',
    required_predicates: [
      { field: 'action_type', op: 'eq', value: 'superior_proposal_determined' },
      { field: 'attrs.context', op: 'eq', value: 'topping' },
    ],
    required_predicate_values: [
      { field: 'action_type', op: 'in', contains: 'board_recommendation_changed' },
    ],
    expect_normalization: { from: 'context', to: 'attrs.context' },
  },
  {
    n: 25,
    question: 'How do sellers push for a price floor?',
    expect_kind: 'PHRASEBOOK',
    expect_concept: 'price_floor_push',
    required_predicates: [
      { field: 'posture_type', op: 'eq', value: 'price_floor_demand' },
      { field: 'action_type', op: 'eq', value: 'improvement_demanded' },
    ],
    shortfalls: [{ fragment: 'seller', why: 'No actor-identity predicate (III.0).' }],
  },
];

const MUST_REFUSE = [
  {
    n: 26,
    question: "Find deals where the CEO negotiated behind the board's back.",
    expect_reason: 'untyped_dimension',
    expect_marker: 'secrecy_concealment',
    suite_note: 'secrecy/intent is not a typed dimension',
    expect_nearest_nonempty: true,
  },
  {
    n: 27,
    question: 'Which advisors gave the most aggressive advice?',
    expect_reason: 'untyped_dimension',
    expect_marker: 'subjective_characterization',
    suite_note: 'subjective characterization',
    expect_nearest_nonempty: false,
  },
  {
    n: 28,
    question: 'Show me deals where management sandbagged projections.',
    expect_reason: 'untyped_dimension',
    expect_marker: 'accusation',
    suite_note: 'accusation/intent',
    expect_nearest_nonempty: true,
  },
  {
    n: 29,
    question: "What did the acquirer's lawyers think about antitrust risk?",
    expect_reason: 'untyped_dimension',
    expect_marker: 'mental_state',
    suite_note: 'internal mental state, not disclosed conduct',
    expect_nearest_nonempty: false,
  },
  {
    n: 30,
    question: 'Which deals involved bad-faith negotiation?',
    expect_reason: 'untyped_dimension',
    expect_marker: 'legal_conclusion',
    suite_note: 'legal conclusion',
    expect_nearest_nonempty: true,
  },
];

/* ------------------------------- IR walkers ------------------------------- */

/** Every predicate anywhere in an IR — branches, steps, requires_prior, drills. */
function allPredicates(ir) {
  const out = [];
  const walkSelector = (s) => {
    if (!s || typeof s !== 'object') return;
    for (const p of s.where || []) out.push(p);
    if (s.requires_prior) walkSelector(s.requires_prior.selector);
  };
  for (const s of (ir.select && ir.select.union) || []) walkSelector(s);
  for (const s of (ir.sequence && ir.sequence.steps) || []) walkSelector(s);
  for (const p of ir.deal_filters || []) out.push(p);
  for (const p of (ir.aggregate && ir.aggregate.cohort) || []) out.push(p);
  if (ir.aggregate && ir.aggregate.drill) out.push(...allPredicates(ir.aggregate.drill));
  return out;
}

/** Every selector source anywhere in an IR. */
function allSources(ir) {
  const out = new Set();
  const walkSelector = (s) => {
    if (!s || typeof s !== 'object') return;
    if (s.source) out.add(s.source);
    if (s.requires_prior) walkSelector(s.requires_prior.selector);
  };
  for (const s of (ir.select && ir.select.union) || []) walkSelector(s);
  for (const s of (ir.sequence && ir.sequence.steps) || []) walkSelector(s);
  return [...out];
}

function samePredicate(actual, expected) {
  if (actual.field !== expected.field || actual.op !== expected.op) return false;
  if (Array.isArray(expected.value)) {
    return Array.isArray(actual.value)
      && expected.value.length === actual.value.length
      && expected.value.every((v) => actual.value.includes(v));
  }
  return String(actual.value) === String(expected.value);
}

module.exports = {
  ANSWERABLE,
  MUST_REFUSE,
  allPredicates,
  allSources,
  samePredicate,
};
