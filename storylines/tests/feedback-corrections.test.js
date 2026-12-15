// WP7: corrections capture — validation and the pure corrected-row builder.
// Contract under test: corrections never mutate an event in place; the
// replacement row copies provenance verbatim and carries a human version tag.

const test = require('node:test');
const assert = require('node:assert');
const {
  validateCorrectionInput,
  buildCorrectedRow,
  humanVersion,
  isHumanVersion,
  CorrectionError,
} = require('../lib/feedback/corrections');

const EVENT = {
  id: 'e1',
  deal_id: 'd1',
  filing_version_id: 'fv1',
  char_start: 100,
  char_end: 400,
  event_type: 'indication_received',
  date_start: '2025-06-02',
  date_end: null,
  date_expression: null,
  verbatim_span: 'On June 2, 2025, the bidder sent a non-binding proposal.',
  narrative_summary: null,
  price_per_share: 30,
  price_total_usd: null,
  price_note: null,
  canonical_event_id: null,
  hallucination_check_passed: true,
  unverified_reason: null,
  _extractor_version: 'extractor-v0.3.0',
  _confidence: 0.9,
};
const ACTORS = [
  { actor_id: 'a1', role: 'bidder', is_related_party: false, related_party_type: null, role_notes: null },
  { actor_id: 'a2', role: 'target', is_related_party: false, related_party_type: null, role_notes: null },
];

test('validate: rejects unknown types and missing payload fields', () => {
  assert.throws(() => validateCorrectionInput({ correction_type: 'nope', event_id: 'e1' }), CorrectionError);
  assert.throws(() => validateCorrectionInput({ correction_type: 'wrong_type', event_id: 'e1' }), CorrectionError);
  assert.throws(() => validateCorrectionInput({ correction_type: 'wrong_date', event_id: 'e1', correction_payload: {} }), CorrectionError);
  assert.throws(() => validateCorrectionInput({ correction_type: 'hallucination' }), CorrectionError); // needs event_id
  // missing_event without provenance is rejected (PLAN.md non-negotiable #2)
  assert.throws(
    () => validateCorrectionInput({ correction_type: 'missing_event', correction_payload: { event_type: 'nda_signed' } }),
    CorrectionError
  );
  assert.throws(
    () =>
      validateCorrectionInput({
        correction_type: 'missing_event',
        correction_payload: { filing_version_id: 'fv1', char_start: 10, char_end: 5, event_type: 'nda_signed', verbatim_span: 'x' },
      }),
    CorrectionError
  );
});

test('validate: accepts each well-formed correction type', () => {
  for (const input of [
    { correction_type: 'wrong_type', event_id: 'e1', correction_payload: { event_type: 'board_meeting' } },
    { correction_type: 'wrong_date', event_id: 'e1', correction_payload: { date_start: '2025-06-03' } },
    { correction_type: 'wrong_actor', event_id: 'e1', correction_payload: { old_actor_id: 'a1', new_actor_id: 'a9' } },
    { correction_type: 'hallucination', event_id: 'e1' },
    {
      correction_type: 'missing_event',
      correction_payload: { filing_version_id: 'fv1', char_start: 0, char_end: 50, event_type: 'nda_signed', verbatim_span: 'x' },
    },
    { correction_type: 'other', event_id: 'e1', correction_payload: {} },
  ]) {
    assert.doesNotThrow(() => validateCorrectionInput(input), input.correction_type);
  }
});

test('wrong_type: replacement row changes only event_type, keeps provenance verbatim', () => {
  const { row, actors } = buildCorrectedRow(EVENT, ACTORS, 'wrong_type', { event_type: 'board_meeting' }, 'corr-1234-5678');
  assert.equal(row.event_type, 'board_meeting');
  assert.equal(row.filing_version_id, EVENT.filing_version_id);
  assert.equal(row.char_start, EVENT.char_start);
  assert.equal(row.char_end, EVENT.char_end);
  assert.equal(row.verbatim_span, EVENT.verbatim_span);
  assert.equal(row.date_start, EVENT.date_start);
  assert.deepEqual(actors, ACTORS);
  assert.ok(isHumanVersion(row._extractor_version));
});

test('wrong_date: replacement row changes only the dates', () => {
  const { row } = buildCorrectedRow(EVENT, ACTORS, 'wrong_date', { date_start: '2025-06-03' }, 'corr-1');
  assert.equal(row.date_start, '2025-06-03');
  assert.equal(row.event_type, EVENT.event_type);
  assert.equal(row.verbatim_span, EVENT.verbatim_span);
});

test('wrong_actor: substitutes the actor, keeps the rest of the roster', () => {
  const { actors } = buildCorrectedRow(EVENT, ACTORS, 'wrong_actor', { old_actor_id: 'a1', new_actor_id: 'a9' }, 'corr-1');
  assert.deepEqual(actors.map((a) => a.actor_id).sort(), ['a2', 'a9']);
  assert.equal(actors.find((a) => a.actor_id === 'a9').role, 'bidder');
  assert.throws(
    () => buildCorrectedRow(EVENT, ACTORS, 'wrong_actor', { old_actor_id: 'missing', new_actor_id: 'a9' }, 'corr-1'),
    CorrectionError
  );
});

test('hallucination and other produce no replacement row', () => {
  assert.equal(buildCorrectedRow(EVENT, ACTORS, 'hallucination', {}, 'corr-1'), null);
  assert.equal(buildCorrectedRow(EVENT, ACTORS, 'other', {}, 'corr-1'), null);
});

test('human version tags are per-correction and recognizable', () => {
  assert.notEqual(humanVersion('aaaaaaaa-1'), humanVersion('bbbbbbbb-2'));
  assert.ok(isHumanVersion(humanVersion('aaaaaaaa-1')));
  assert.ok(!isHumanVersion('extractor-v0.3.0'));
});
