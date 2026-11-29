// WP8 — the 10 seed phrasing questions for MVP gate 7 (PLAN.md).
// The WP8 spec does not enumerate the ten, so these follow the gate's own
// example ("how do we say the target refused to sign an NDA?") plus the
// patterns an M&A partner actually asks about, all answerable (or honestly
// not) from the Background-narrative corpus.
//
// `terms` are deterministic expansion terms — the same vocabulary the LLM
// query-parse step produces, pinned here so the gate-7 harness is
// reproducible without an LLM call. `event_types` are ranking boosts, not
// filters. `require` groups are hard facets: an exemplar must contain at
// least one term from every group, which is what keeps a refusal question
// from being answered with the opposite stance (see lib/canon/retrieve.js).

const SEED_QUESTIONS = [
  {
    id: 'target_refused_nda',
    question: 'How do we say the target refused to sign an NDA?',
    terms: ['nda', 'confidentiality', 'agreement', 'declined', 'refused', 'unwilling', 'sign', 'execute', 'enter', 'standstill'],
    require: [
      ['nda', 'confidentiality', 'standstill'],
      ['declined', 'refused', 'unwilling', 'rejected', 'not', 'without'],
    ],
    event_types: ['nda_signed', 'outreach_by_bidder', 'negotiation_meeting'],
  },
  {
    id: 'exclusivity_request_rejected',
    question: 'How do we say the board declined a request for exclusivity?',
    terms: ['exclusivity', 'exclusive', 'exclusively', 'declined', 'refused', 'rejected', 'grant', 'negotiate', 'request'],
    require: [
      ['exclusivity', 'exclusive', 'exclusively'],
      ['declined', 'refused', 'rejected', 'denied', 'unwilling', 'not'],
    ],
    event_types: ['exclusivity_requested', 'exclusivity_granted', 'board_meeting'],
  },
  {
    id: 'advisor_conflict_cleared',
    question: "How do we say the financial advisor's conflicts were reviewed and cleared?",
    terms: ['relationships', 'disclosure', 'conflicts', 'conflict', 'material', 'prior', 'engagements', 'letter', 'advisor', 'confirmed'],
    require: [['relationships', 'relationship', 'conflicts', 'conflict', 'disclosure']],
    event_types: ['financial_advisor_conflict_cleared', 'financial_advisor_disclosure_letter_delivered'],
  },
  {
    id: 'board_rejected_price_inadequate',
    question: 'How do we say the board rejected the offer price as inadequate?',
    terms: ['inadequate', 'undervalued', 'undervalues', 'insufficient', 'rejected', 'price', 'proposal', 'value', 'determined'],
    require: [['inadequate', 'undervalued', 'undervalues', 'undervalue', 'insufficient', 'rejected', 'low']],
    event_types: ['board_meeting', 'indication_received'],
  },
  {
    id: 'market_check',
    question: 'How do we describe the market check that was (or was not) conducted?',
    terms: ['market', 'check', 'solicit', 'solicitation', 'solicited', 'contacted', 'outreach', 'potential', 'acquirers', 'parties', 'alternative'],
    require: [['market', 'solicit', 'solicitation', 'solicited', 'contacted']],
    event_types: ['outreach_by_target', 'board_meeting'],
  },
  {
    id: 'projections_shared_under_nda',
    question: 'How do we say management projections were shared under an NDA?',
    terms: ['projections', 'forecasts', 'management', 'provided', 'shared', 'confidentiality', 'agreement', 'financial', 'pursuant'],
    require: [['projections', 'forecasts']],
    event_types: ['management_projections_delivered'],
  },
  {
    id: 'fiduciary_out',
    question: 'How do we describe the fiduciary out being considered or exercised?',
    terms: ['fiduciary', 'duties', 'superior', 'proposal', 'unsolicited', 'permitted', 'obligations', 'consistent'],
    require: [['fiduciary']],
    event_types: ['board_meeting'],
  },
  {
    id: 'cvr_bridging_valuation_gap',
    question: 'How do we describe a CVR bridging the valuation gap?',
    terms: ['cvr', 'contingent', 'value', 'right', 'rights', 'milestone', 'milestones', 'gap', 'bridge', 'valuation'],
    require: [['cvr', 'contingent']],
    event_types: ['negotiation_meeting', 'indication_received'],
  },
  {
    id: 'special_committee_rationale',
    question: 'How do we state the rationale for forming a special committee?',
    terms: ['special', 'committee', 'formed', 'formation', 'independent', 'disinterested', 'conflicts', 'evaluate', 'directors'],
    require: [['committee']],
    event_types: ['special_committee_formed'],
  },
  {
    id: 'termination_fee_negotiated_down',
    question: 'How do we describe the termination fee being negotiated down?',
    terms: ['termination', 'fee', 'reduced', 'reduce', 'lower', 'lowered', 'negotiated', 'amount', 'breakup'],
    require: [
      ['termination', 'breakup'],
      ['reduced', 'reduce', 'lower', 'lowered', 'decreased', 'decrease'],
    ],
    event_types: ['negotiation_meeting', 'board_meeting'],
  },
];

module.exports = { SEED_QUESTIONS };
