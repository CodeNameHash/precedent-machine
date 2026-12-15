// R5 interests unit tests — the §7 M2 fixture gate (DATA-MODEL-V2.md):
// the Metsera contingent_payout / voting-agreement rows must NOT become
// interests; the Dyax Centerview and Covance Goldman clearances MUST.
// Fixture spans are verbatim from the live corpus extraction. No DB/LLM.
const test = require('node:test');
const assert = require('node:assert');
const { resolveInterests } = require('../lib/resolve/interests');
const { INTEREST_INCLUSIONS, INTEREST_EXCLUSIONS, TERM_KEYS } = require('../lib/resolve/taxonomy');

let nextId = 0;
function mention(over) {
  nextId += 1;
  return { id: `m-${nextId}`, verbatim_span: '', narrative_summary: null, actors: [], ...over };
}

// --- Metsera false positives (deal 885edae5…, verbatim) ---

const METSERA_CVR_SPEND = mention({
  event_type: 'contingent_payout_disclosed',
  verbatim_span:
    'Also on September 21, 2025, representatives of Paul, Weiss and representatives of Wachtell Lipton shared execution versions of the Pfizer transaction documents which reflected, among other things: (i) Pfizer’s agreement to spend $1.5 billion towards the achievement of the CVR milestones subject to certain exceptions and fallaway provisions,',
  actors: [
    { actor_id: 'a-pfizer', role: 'bidder', name: 'Pfizer' },
    { actor_id: 'a-metsera', role: 'target', name: 'Metsera' },
  ],
});

const METSERA_VOTING = mention({
  event_type: 'related_party_agreement_disclosed',
  verbatim_span:
    'The September 8 Pfizer Proposal also indicated that entities affiliated with ARCH Venture Partners and Validae Health, L.P. would be required to enter into voting and support agreements for the proposed transaction as a condition to signing.',
  actors: [
    { actor_id: 'a-pfizer', role: 'bidder', name: 'Pfizer' },
    { actor_id: 'a-arch', role: 'target_shareholder', name: 'ARCH Venture Partners' },
    { actor_id: 'a-validae', role: 'target_shareholder', name: 'Validae Health, L.P.' },
  ],
});

// --- Dyax / Covance true positives (deals 448e524f… / 4f015417…, verbatim) ---

const DYAX_CENTERVIEW = mention({
  event_type: 'financial_advisor_conflict_cleared',
  verbatim_span:
    'A representative of Centerview confirmed for the board of directors that it had done no prior work for Shire and was not engaged on any current assignment for Shire.',
  actors: [
    { actor_id: 'a-centerview', role: 'target_financial_advisor', name: 'Centerview' },
    { actor_id: 'a-shire', role: 'bidder', name: 'Shire' },
  ],
});

const COVANCE_GS_DISCLOSED = mention({
  event_type: 'financial_advisor_conflict_disclosed',
  verbatim_span:
    'The Covance board also considered that Goldman Sachs was not acting as an advisor or otherwise working with Company B on any transaction with Covance, but that the other transaction being considered by Company B would not proceed if Company B were to be acquired by Covance. The Covance board discussed that while this could raise a potential conflict of interest for Goldman Sachs, it concluded that Covance was likely to make a decision between a transaction with Company A or Company B relatively quickly and therefore this potential conflict would be eliminated in the very near term.',
  actors: [
    { actor_id: 'a-gs', role: 'target_financial_advisor', name: 'Goldman Sachs & Co. LLC' },
    { actor_id: 'a-companyb', role: 'other', name: 'Company B' },
    { actor_id: 'a-covboard', role: 'target', name: 'Board (Covance)' },
  ],
});

const COVANCE_GS_CLEARED = mention({
  event_type: 'financial_advisor_conflict_cleared',
  verbatim_span:
    'After discussion, the Covance board concluded that the work that Goldman Sachs was doing for Company B was not likely to have any notable impact on the advice it would receive from Goldman Sachs, and that these considerations did not outweigh the significant benefits of maintaining Goldman Sachs as financial advisor in discussions with Company A.',
  actors: [
    { actor_id: 'a-gs', role: 'target_financial_advisor', name: 'Goldman Sachs & Co. LLC' },
    { actor_id: 'a-covboard', role: 'target', name: 'Board (Covance)' },
  ],
});

test('§7 fixture: Metsera CVR spend commitment is excluded as a deal mechanic (D5)', () => {
  const { interests, excluded } = resolveInterests({ mentions: [METSERA_CVR_SPEND] });
  assert.strictEqual(interests.length, 0);
  assert.deepStrictEqual(excluded[0], {
    mention_id: METSERA_CVR_SPEND.id,
    event_type: 'contingent_payout_disclosed',
    reason: 'deal_mechanic_contingency',
  });
});

test('§7 fixture: Metsera voting/support agreement rows never become interests (D5)', () => {
  const { interests, excluded } = resolveInterests({ mentions: [METSERA_VOTING] });
  assert.strictEqual(interests.length, 0);
  assert.strictEqual(excluded[0].reason, 'voting_support_agreement');
});

test('§7 fixture: Dyax Centerview clearance IS an interest, status cleared', () => {
  const { interests } = resolveInterests({ mentions: [DYAX_CENTERVIEW] });
  assert.strictEqual(interests.length, 1);
  const row = interests[0];
  assert.strictEqual(row.holder_actor_id, 'a-centerview');
  assert.strictEqual(row.status, 'cleared');
  assert.strictEqual(row.counterparty_actor_id, 'a-shire');
  assert.ok(['advisor_prior_engagement', 'advisor_concurrent_engagement'].includes(row.interest_kind));
  assert.deepStrictEqual(row.source_mention_ids, [DYAX_CENTERVIEW.id]);
});

test('§7 fixture: Covance Goldman disclosure + clearance merge into one cleared interest', () => {
  const { interests } = resolveInterests({
    mentions: [COVANCE_GS_DISCLOSED, COVANCE_GS_CLEARED],
  });
  assert.strictEqual(interests.length, 1);
  const row = interests[0];
  assert.strictEqual(row.holder_actor_id, 'a-gs');
  assert.strictEqual(row.status, 'cleared'); // clearance outranks disclosure
  assert.strictEqual(row.interest_kind, 'advisor_concurrent_engagement'); // "was doing for Company B"
  assert.deepStrictEqual(row.source_mention_ids, [COVANCE_GS_DISCLOSED.id, COVANCE_GS_CLEARED.id]);
});

test('invariant §5.4: no identified holder -> review-queue flag, never a row', () => {
  const holderless = mention({
    event_type: 'director_conflict_disclosed',
    verbatim_span: 'The board considered whether any director had a conflict of interest.',
    actors: [{ actor_id: 'a-board', role: 'target', name: 'Board' }],
  });
  const { interests, flags, excluded } = resolveInterests({ mentions: [holderless] });
  assert.strictEqual(interests.length, 0);
  assert.ok(flags.some((f) => f.flag === 'interest_missing_holder'));
  assert.strictEqual(excluded[0].reason, 'no_identified_holder');
});

test('R5: director recusal and ownership map to their kinds/statuses', () => {
  const recusal = mention({
    event_type: 'director_recusal',
    verbatim_span: 'Mr. Smith recused himself from the deliberations.',
    actors: [{ actor_id: 'a-smith', role: 'director', name: 'Mr. Smith' }],
  });
  const ownership = mention({
    event_type: 'director_ownership_disclosed',
    verbatim_span: 'Ms. Jones beneficially owns shares of Parent common stock.',
    actors: [
      { actor_id: 'a-jones', role: 'director', name: 'Ms. Jones' },
      { actor_id: 'a-parent', role: 'bidder', name: 'Parent' },
    ],
  });
  const { interests } = resolveInterests({ mentions: [recusal, ownership] });
  const rec = interests.find((r) => r.holder_actor_id === 'a-smith');
  assert.strictEqual(rec.status, 'recused');
  const own = interests.find((r) => r.holder_actor_id === 'a-jones');
  assert.strictEqual(own.interest_kind, 'director_ownership');
  assert.strictEqual(own.counterparty_actor_id, 'a-parent');
});

test('taxonomy config drives R5: rules live in taxonomy.js, not resolver code', () => {
  // The adjustable surface exists and is data-shaped (user may re-cut it).
  assert.ok(INTEREST_INCLUSIONS.financial_advisor_conflict_cleared);
  assert.ok(
    INTEREST_EXCLUSIONS.some(
      (r) => r.event_type === 'contingent_payout_disclosed' && r.always === true
    )
  );
  assert.ok(
    INTEREST_EXCLUSIONS.some(
      (r) => r.event_type === 'related_party_agreement_disclosed' && r.spanRe instanceof RegExp
    )
  );
  // term_key registry (Phase-1 corpus scan) drives TERM_KEYS; the §4.1 core
  // vocabulary survives the re-cut (some names updated in the consolidation).
  for (const key of [
    'termination_fee',
    'reverse_termination_fee',
    'matching_rights',
    'exclusivity',
    'mac_definition',
    'financing_condition',
    'antitrust_efforts',
    'go_shop',
    'fiduciary_out',
    'consideration_mix',
  ]) {
    assert.ok(TERM_KEYS.includes(key), `TERM_KEYS missing ${key}`);
  }
});
