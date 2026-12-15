// R4 positions + postures resolver tests, plus the §9 escalation and
// recapped_in behaviours added in resolver v2.0.0. No DB, no LLM.
const test = require('node:test');
const assert = require('node:assert');
const { resolvePositions } = require('../lib/resolve/positions');
const { resolveOccurrences } = require('../lib/resolve/occurrences');
const { resolveDealPure } = require('../lib/resolve');

const FV = 'fv-1';
let nextId = 0;
function mention(over) {
  nextId += 1;
  return {
    id: `m-${nextId}`,
    filing_version_id: FV,
    filing_seq: 0,
    char_start: over.char_start ?? 0,
    char_end: (over.char_start ?? 0) + (over.verbatim_span || 'x').length,
    event_type: 'negotiation_meeting',
    date_start: null,
    date_end: null,
    date_expression: null,
    verbatim_span: 'x',
    mention_kind: 'narration',
    channel: null,
    agreement_type: null,
    positions_payload: null,
    postures_payload: null,
    hallucination_check_passed: true,
    unverified_reason: null,
    actors: [{ actor_id: 'a-target', role: 'target', name: 'Target' }],
    ...over,
  };
}

const PARAS = [...Array(20)].map((_, i) => ({
  filing_version_id: FV,
  para_index: i,
  char_start: i * 200,
  char_end: (i + 1) * 200,
}));

/* ---------------- R4 core ---------------- */

test('R4: one proposal letter with several terms becomes one bundle (shared group key)', () => {
  const letter = mention({
    char_start: 0,
    event_type: 'indication_received',
    date_start: '2014-11-02',
    date_end: '2014-11-02',
    channel: 'letter',
    verbatim_span:
      'On November 2, 2014, Mr. Herring sent a letter proposing an exchange ratio of 0.2686, match rights of five business days, and an expense reimbursement of up to $40 million.',
    actors: [
      { actor_id: 'a-labcorp', role: 'bidder', name: 'LabCorp' },
      { actor_id: 'a-covance', role: 'target', name: 'Covance' },
    ],
    positions_payload: [
      { term_key: 'consideration_mix', value_text: 'an exchange ratio of 0.2686', value_numeric: 0.2686, value_unit: 'ratio', proposed_by_actor_id: 'a-labcorp', directed_at_actor_id: 'a-covance', counterparty_actor_id: null },
      { term_key: 'matching_rights', value_text: 'match rights of five business days', value_numeric: 5, value_unit: 'business_days', proposed_by_actor_id: 'a-labcorp', directed_at_actor_id: 'a-covance', counterparty_actor_id: null },
      { term_key: 'expense_reimbursement', value_text: 'an expense reimbursement of up to $40 million', value_numeric: 40000000, value_unit: 'usd', proposed_by_actor_id: 'a-labcorp', counterparty_actor_id: null },
    ],
  });
  const { occurrences } = resolveOccurrences({ mentions: [letter], paragraphs: PARAS });
  const occurrenceOf = new Map([[letter.id, occurrences[0]]]);
  const { positions, flags } = resolvePositions({ mentions: [letter], occurrenceOf });

  assert.equal(positions.length, 3);
  assert.equal(new Set(positions.map((p) => p.group_key)).size, 1, 'one proposal bundle');
  assert.equal(positions[0].stated_on, '2014-11-02');
  assert.equal(positions[0].date_kind, 'stated');
  assert.equal(positions[0].channel, 'letter');
  // counterparty thread defaults to the bidder that took the position
  assert.ok(positions.every((p) => p.counterparty_actor_id === 'a-labcorp'));
  assert.equal(flags.length, 0);
});

test('R4: positions from different proposers on one occasion form separate bundles', () => {
  const meeting = mention({
    char_start: 0,
    date_start: '2024-06-01',
    date_end: '2024-06-01',
    verbatim_span: 'On June 1, 2024, Bidder proposed a termination fee of 3.5% and Target countered with 2.5%.',
    actors: [
      { actor_id: 'a-bidder', role: 'bidder', name: 'Bidder' },
      { actor_id: 'a-target', role: 'target', name: 'Target' },
    ],
    positions_payload: [
      { term_key: 'termination_fee', value_text: 'a termination fee of 3.5%', value_numeric: 3.5, value_unit: 'pct', proposed_by_actor_id: 'a-bidder' },
      { term_key: 'termination_fee', value_text: 'countered with 2.5%', value_numeric: 2.5, value_unit: 'pct', proposed_by_actor_id: 'a-target' },
    ],
  });
  const { occurrences } = resolveOccurrences({ mentions: [meeting], paragraphs: PARAS });
  const occurrenceOf = new Map([[meeting.id, occurrences[0]]]);
  const { positions } = resolvePositions({ mentions: [meeting], occurrenceOf });
  assert.equal(positions.length, 2);
  assert.equal(new Set(positions.map((p) => p.group_key)).size, 2);
  // the target's counter still belongs to the bidder's negotiation thread
  assert.ok(positions.every((p) => p.counterparty_actor_id === 'a-bidder'));
});

test('R4: unregistered payload term_key demotes to other + proposed_label, flagged', () => {
  const m = mention({
    positions_payload: [
      { term_key: 'ancient_deleted_key', value_text: 'x', proposed_by_actor_id: null },
    ],
  });
  const { positions, flags } = resolvePositions({ mentions: [m], occurrenceOf: new Map() });
  assert.equal(positions[0].term_key, 'other');
  assert.equal(positions[0].proposed_label, 'ancient_deleted_key');
  assert.equal(positions[0].date_kind, 'unresolved');
  assert.ok(flags.some((f) => f.flag === 'position_unregistered_term_key'));
});

test('R4: postures resolve with dating and registry validation', () => {
  const m = mention({
    date_start: '2025-11-07',
    date_end: '2025-11-07',
    channel: 'letter',
    verbatim_span: 'On November 7, 2025, Pfizer stated its proposal would remain open only until 12:01 a.m. on November 8, 2025.',
    actors: [{ actor_id: 'a-pfizer', role: 'bidder', name: 'Pfizer' }],
    postures_payload: [
      { posture_type: 'deadline_ultimatum', description: 'open only until 12:01 a.m. on November 8, 2025', actor_id: 'a-pfizer', directed_at_actor_id: null },
      { posture_type: 'never_registered', description: 'x', actor_id: 'a-pfizer' },
    ],
  });
  const { occurrences } = resolveOccurrences({ mentions: [m], paragraphs: PARAS });
  const occurrenceOf = new Map([[m.id, occurrences[0]]]);
  const { postures, flags } = resolvePositions({ mentions: [m], occurrenceOf });
  assert.equal(postures.length, 2);
  assert.equal(postures[0].posture_type, 'deadline_ultimatum');
  assert.equal(postures[0].stated_on, '2025-11-07');
  assert.equal(postures[0].channel, 'letter');
  assert.equal(postures[1].posture_type, 'other');
  assert.equal(postures[1].proposed_label, 'never_registered');
  assert.ok(flags.some((f) => f.flag === 'posture_unregistered_type'));
});

/* ---------------- §9 escalation + background statements ---------------- */

test('escalation tier 1: undated general-practice narration reclassifies off-timeline', () => {
  const practice = mention({
    char_start: 0,
    event_type: 'board_meeting',
    verbatim_span: 'The board regularly reviews strategic alternatives from time to time as part of its ongoing oversight of the company.',
  });
  const { occurrences, flags, backgroundStatements } = resolveOccurrences({
    mentions: [practice],
    paragraphs: PARAS,
  });
  assert.equal(occurrences.length, 0, 'withdrawn from the timeline');
  assert.equal(backgroundStatements.length, 1);
  assert.equal(backgroundStatements[0].mention_id, practice.id);
  assert.ok(!flags.some((f) => f.flag === 'unresolved_date'));
});

test('escalation tier 3: a genuinely unresolved narration is flagged for the review tray', () => {
  const stray = mention({
    char_start: 0,
    verbatim_span: 'Representatives of the parties discussed transaction structure with Bidder.',
    actors: [{ actor_id: 'a-bidder', role: 'bidder', name: 'Bidder' }],
  });
  const { occurrences, flags } = resolveOccurrences({ mentions: [stray], paragraphs: PARAS });
  assert.equal(occurrences.length, 1);
  assert.equal(occurrences[0].date_kind, 'unresolved');
  assert.ok(flags.some((f) => f.flag === 'unresolved_date' && f.mention_id === stray.id));
});

test('extractor-stamped background statements never enter the timeline (resolveDealPure)', () => {
  const bg = mention({
    char_start: 0,
    event_type: 'board_meeting',
    mention_kind: 'background_statement',
    verbatim_span: 'It is the practice of the board to review strategy annually.',
  });
  const dated = mention({
    char_start: 200,
    date_start: '2024-03-01',
    date_end: '2024-03-01',
    verbatim_span: 'On March 1, 2024, the Target board met with Bidder.',
    actors: [
      { actor_id: 'a-target', role: 'target', name: 'Target' },
      { actor_id: 'a-bidder', role: 'bidder', name: 'Bidder' },
    ],
  });
  const plan = resolveDealPure({ dealId: 'd-1', mentions: [bg, dated], paragraphs: PARAS });
  assert.equal(plan.occurrences.length, 1);
  assert.equal(plan.occurrences[0].primary_mention.id, dated.id);
  assert.deepEqual(plan.backgroundStatements.map((b) => b.mention_id), [bg.id]);
});

/* ---------------- §9 recapped_in ---------------- */

test('recapped_in: a recap inside a dated board meeting points at that meeting occurrence', () => {
  const original = mention({
    char_start: 0,
    event_type: 'indication_received',
    date_start: '2024-04-10',
    date_end: '2024-04-10',
    verbatim_span: 'On April 10, 2024, Party A submitted an indication of interest of $50.00 per share.',
    actors: [{ actor_id: 'a-pa', role: 'bidder', name: 'Party A' }],
  });
  const meeting = mention({
    char_start: 800,
    event_type: 'board_meeting',
    date_start: '2024-05-01',
    date_end: '2024-05-01',
    verbatim_span: 'On May 1, 2024, the board met to review the process to date.',
  });
  const recap = mention({
    char_start: 900, // same paragraph block as the meeting
    event_type: 'indication_received',
    date_start: '2024-04-10',
    date_end: '2024-04-10',
    verbatim_span: 'The board reviewed the terms Party A had previously submitted on April 10, 2024.',
    actors: [{ actor_id: 'a-pa', role: 'bidder', name: 'Party A' }],
  });
  const { occurrences, references } = resolveOccurrences({
    mentions: [original, meeting, recap],
    paragraphs: PARAS,
  });
  assert.equal(references.length, 1);
  const ref = references[0];
  assert.equal(ref.mention_id, recap.id);
  const originalOcc = occurrences.find((o) => o.primary_mention.id === original.id);
  const meetingOcc = occurrences.find((o) => o.primary_mention.id === meeting.id);
  assert.equal(ref.occurrence_key, originalOcc.key, 'recap folds into the original happening');
  assert.equal(ref.recapped_in_occurrence_key, meetingOcc.key, 'retelling anchored to the meeting');
});
