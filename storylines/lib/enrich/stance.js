// positions.stance derivation (REBUILD-ROADMAP II.3 positions, Principle 7).
//
// The F2 column `positions.stance` records HOW the stating party holds the term
// at the moment of the position row. Its vocabulary is the attribute-registry
// dimension `position_stance` (db/seeds/vocab/attributes.json):
//
//     proposed | countered | rejected | granted | withdrawn
//
// Nothing here invents a value: STANCE_VALUES below is asserted against the
// seed registry by the test suite, and a derivation that would emit anything
// else throws.
//
// DERIVATION CONTRACT (honesty first — "no defaults masquerading as data"):
//   1. An explicit, hand-adjudicated override (cited span) wins.
//   2. `proposal_response_given` carries its own disposition in actions.valence
//      (accept -> granted, reject -> rejected, counter -> countered). A
//      defer/absent valence is NOT a stance; the row stays null.
//   3. Lexical evidence in the position's verbatim-grounded `value_text` wins
//      over the action-type default, because the sentence says what the party
//      did with the term ("did not accept", "countered with", "the parties
//      agreed"). Every lexical rule records the matched phrase as evidence.
//   4. Otherwise the OWNING ACTION TYPE is used only where the action type IS
//      itself the speech act (an IOI proposes; an executed document binds; an
//      exclusivity grant grants).
//   5. Deliberative contexts (board_met, negotiation_session_held, …) carry no
//      default at all: a board noting a counterparty's term is not a stance.
//      Those rows stay null with a TYPED reason, which is data, not silence.
//
// Pure module: no DB, no env, no I/O.

'use strict';

const STANCE_VALUES = ['proposed', 'countered', 'rejected', 'granted', 'withdrawn'];

/** Typed reasons for a deliberate null (never a bare blank). */
const NULL_REASONS = {
  deliberative_no_speech_act:
    'owning action is a deliberation/evaluation (board, committee, negotiation session) and the span records no stance-bearing speech act for this term',
  advisory_not_a_party_stance:
    'owning action is an advisory act (fairness opinion) — the term is described, not held by a negotiating party',
  response_valence_indeterminate:
    'proposal_response_given whose valence is defer/absent — the response carries no per-term disposition',
  action_type_unmapped:
    'owning action type has no stance semantics in this pass and the span carries no lexical evidence',
  no_owning_action:
    'position row is not attached to a current action (step-6 attachment gap) — stance would be unsourced',
};

/* -------------------------------- lexicon --------------------------------- */
// Ordered; first match wins. Each entry: [stance, regex, rule-id].
// Regexes are written against the position's value_text, which is the
// verbatim-grounded statement of the position (II.3).

const LEXICON = [
  // --- rejected ---
  ['rejected', /\bnot willing to\b/i, 'lex.not_willing'],
  ['rejected', /\bunwilling to\b/i, 'lex.unwilling'],
  ['rejected', /\bwould not agree\b/i, 'lex.would_not_agree'],
  ['rejected', /\bwould not (?:be )?(?:willing|prepared)\b/i, 'lex.would_not_be_willing'],
  ['rejected', /\bnot prepared to (?:agree|accept|proceed)\b/i, 'lex.not_prepared_to_agree'],
  ['rejected', /\b(?:did|would) not accept\b/i, 'lex.did_not_accept'],
  ['rejected', /\bdeclined\b/i, 'lex.declined'],
  ['rejected', /\breject(?:ed|ion|s)\b/i, 'lex.rejected'],
  ['rejected', /\bnot acceptable\b/i, 'lex.not_acceptable'],
  ['rejected', /\bdetermined not to pursue\b/i, 'lex.determined_not_to_pursue'],
  ['rejected', /\bwould not make any commitment\b/i, 'lex.no_commitment'],
  ['rejected', /\b(?:was|were) insufficient\b/i, 'lex.insufficient'],
  ['rejected', /\binadequate\b/i, 'lex.inadequate'],
  ['rejected', /\bnon-exclusive basis\b/i, 'lex.non_exclusive_basis'],
  ['rejected', /\bwith no exclusivity period\b/i, 'lex.no_exclusivity_period'],
  ['rejected', /\bdeleted the\b/i, 'lex.deleted_provision'],

  // --- withdrawn ---
  // Deliberately narrow: a bare "withdrawn" appears inside term CONDITIONS
  // ("an alternative acquisition proposal … was not withdrawn as of such
  // date"), which is not a stance held by the stating party.
  ['withdrawn', /\bwithdrew (?:its|the|their)\b/i, 'lex.withdrew'],
  ['withdrawn', /\b(?:proposal|offer|bid|provision|term|request) was withdrawn\b/i, 'lex.was_withdrawn'],
  ['withdrawn', /\bno longer (?:pursuing|seeking|prepared)\b/i, 'lex.no_longer'],

  // --- countered ---
  // A stated ceiling short of the ask is a counter, not a refusal of the term.
  ['countered', /\bwould not exceed\b/i, 'lex.would_not_exceed'],
  ['countered', /\bcounter(?:ed|-offer|offer|proposal)\b/i, 'lex.countered'],
  // "counter Bain's proposal with … one week of exclusivity" — the verb form
  // the bare /counter(ed)/ rule misses.
  ['countered', /\bcounter\s+\S+(?:’s|'s)?\s+proposal\b/i, 'lex.counter_partys_proposal'],
  ['countered', /\bwould need to\b/i, 'lex.would_need_to'],
  ['countered', /\bmust not\b/i, 'lex.must_not'],
  ['countered', /\bshould be increased\b/i, 'lex.should_be_increased'],
  ['countered', /\bsuggestion was to increase\b/i, 'lex.suggestion_to_increase'],
  ['countered', /\blonger than it was prepared to agree\b/i, 'lex.longer_than_prepared'],
  ['countered', /\brather than\b/i, 'lex.rather_than'],
  ['countered', /\binstead\b/i, 'lex.instead'],
  ['countered', /\bcompromise\b/i, 'lex.compromise'],
  ['countered', /\bseek(?:ing)? (?:an adjustment|to improve)\b/i, 'lex.seek_improvement'],
  ['countered', /\bimproved proposal\b/i, 'lex.improved_proposal'],
  ['countered', /\bbracketed\b/i, 'lex.bracketed'],
  ['countered', /\breinserted\b/i, 'lex.reinserted'],
  ['countered', /\badjusted the\b/i, 'lex.adjusted'],
  ['countered', /\blowered the\b/i, 'lex.lowered'],
  ['countered', /\bincreas(?:ed|ing) the\b/i, 'lex.increased'],

  // --- granted ---
  // "accepted"/"acceptance of" must govern a term object — "the SkyWater Board
  // … accepted such offer" inside a standstill fall-away is not a stance.
  ['granted', /\b(?:accepted|acceptance of) (?:the|an|a|its|their)\b/i, 'lex.accepted'],
  ['granted', /\b(?:was|would be|is) acceptable\b/i, 'lex.acceptable'],
  ['granted', /\bthe parties (?:agreed|tentatively agreed|signed)\b/i, 'lex.parties_agreed'],
  ['granted', /\bprepared to proceed on the basis\b/i, 'lex.proceed_on_basis'],
];

// Deliberative families (board / committee / negotiation session) do two very
// different things in one span: they RECITE what the counterparty proposed,
// and they STATE what the deliberating party will do about it. Only the second
// is a stance the deliberating party holds.
//
// The ledger already distinguishes them: on a recital the position is
// attributed to the counterparty itself (proposed_by_actor_id ===
// counterparty_actor_id — "Party 2's proposal included an exclusivity period of
// over a month"), whereas on a stance row the deal side is the proposer
// (proposed_by = Board, directed_at = Party 2 — "a month long period of
// exclusivity was longer than it was prepared to agree to"). M1 adversarial
// review caught the failure of ignoring this: a recital of the REQUEST was
// being served as a decline of it.
const DELIBERATIVE = new Set(['board_met', 'special_committee_met', 'negotiation_session_held']);

function isCounterpartyRecital(input) {
  const by = input.proposed_by_actor_id || null;
  const cp = input.counterparty_actor_id || null;
  return Boolean(by && cp && by === cp);
}

/* ---------------------------- action-type map ----------------------------- */
// Only action types whose type IS the speech act get a default.
const TYPE_DEFAULT = {
  // the act of putting a term forward
  ioi_submitted: 'proposed',
  approach_made: 'proposed',
  term_position_stated: 'proposed',
  draft_exchanged: 'proposed',
  exclusivity_requested: 'proposed',
  process_letter_issued: 'proposed',
  market_check_outreach_made: 'proposed',
  deadline_imposed: 'proposed',
  diligence_request_issued: 'proposed',
  // the act of answering with different terms
  counterproposal_made: 'countered',
  match_right_exercised: 'countered',
  // the act of conceding / binding the term
  exclusivity_granted: 'granted',
  exclusivity_extended: 'granted',
  diligence_access_granted: 'granted',
  document_executed: 'granted',
  consortium_permission_conveyed: 'granted',
  superior_proposal_notice_given: 'granted',
  public_statement_issued: 'granted',
};

const TYPE_RULE = {
  proposed: 'type.speech_act_proposes',
  countered: 'type.speech_act_counters',
  granted: 'type.term_in_force',
};

const VALENCE_STANCE = { accept: 'granted', reject: 'rejected', counter: 'countered' };

const NULL_BY_TYPE = {
  board_met: 'deliberative_no_speech_act',
  special_committee_met: 'deliberative_no_speech_act',
  negotiation_session_held: 'deliberative_no_speech_act',
  fairness_opinion_delivered: 'advisory_not_a_party_stance',
};

/* ------------------------------ derivation -------------------------------- */

/**
 * Derive one position's stance.
 * @param {{action_type: string|null, valence: string|null, value_text: string|null}} input
 * @returns {{stance: string|null, rule: string, evidence: string|null, reason: string|null}}
 */
function deriveStance(input) {
  const actionType = input.action_type || null;
  const valence = input.valence || null;
  const text = input.value_text || '';

  if (!actionType) {
    return nullResult('no_owning_action', 'null.no_owning_action');
  }

  // 2. explicit response disposition
  if (actionType === 'proposal_response_given') {
    const s = VALENCE_STANCE[valence];
    if (s) return ok(s, 'valence.proposal_response_given', valence);
    return nullResult('response_valence_indeterminate', 'null.response_valence');
  }

  // 3. lexical evidence from the verbatim-grounded statement. This outranks
  //    the direction test below: when a deliberation recites the counterparty's
  //    own move ("Shire … would not agree to a hell-or-high-water obligation"),
  //    the stance stated IS that party's, and the row already names it as
  //    proposer, so the attribution stays correct.
  for (const [stance, re, rule] of LEXICON) {
    const m = re.exec(text);
    if (m) return ok(stance, rule, m[0]);
  }

  // 4. direction test: inside a deliberation, a term attributed to the
  //    counterparty with no stance-bearing verb is a RECITAL of that party's
  //    proposal, not a position the deliberating party takes on it. It is
  //    served as what it is — proposed, by the party the row names as proposer.
  if (DELIBERATIVE.has(actionType) && isCounterpartyRecital(input)) {
    return ok('proposed', 'direction.recital_of_counterparty_term', null);
  }

  // 5. action-type speech act
  const def = TYPE_DEFAULT[actionType];
  if (def) return ok(def, TYPE_RULE[def], null);

  // 6. typed null
  const reason = NULL_BY_TYPE[actionType] || 'action_type_unmapped';
  return nullResult(reason, `null.${reason}`);
}

function ok(stance, rule, evidence) {
  if (!STANCE_VALUES.includes(stance)) {
    throw new Error(`stance '${stance}' is not a position_stance registry value`);
  }
  return { stance, rule, evidence: evidence || null, reason: null };
}

function nullResult(reason, rule) {
  if (!NULL_REASONS[reason]) throw new Error(`unknown null reason '${reason}'`);
  return { stance: null, rule, evidence: null, reason };
}

module.exports = {
  STANCE_VALUES,
  NULL_REASONS,
  LEXICON,
  TYPE_DEFAULT,
  DELIBERATIVE,
  deriveStance,
};
