// WP7: eval set generation and judging (docs/spec/wp/WP7-feedback.md §Eval
// set generation). Verify item covered here: a hallucination correction
// becomes a negative fixture immediately (fixtureFromCorrection is what the
// build reads), and the judge fails an extraction that reproduces it.

const test = require('node:test');
const assert = require('node:assert');
const { fixtureFromCorrection, evaluateFixture } = require('../lib/feedback/evalset');

const EVENT = { filing_version_id: 'fv1', char_start: 100, char_end: 400, event_type: 'nda_signed', date_start: '2025-03-01' };

test('hallucination correction -> negative fixture (within one build)', () => {
  const f = fixtureFromCorrection({ id: 'c1', correction_type: 'hallucination', correction_payload: {} }, EVENT);
  assert.equal(f.kind, 'negative');
  assert.equal(f.event_type, 'nda_signed');
  // candidate that reproduces the retracted event fails
  assert.equal(evaluateFixture(f, [{ char_start: 120, char_end: 380, event_type: 'nda_signed' }]).pass, false);
  // candidate that no longer produces it passes
  assert.equal(evaluateFixture(f, [{ char_start: 500, char_end: 600, event_type: 'nda_signed' }]).pass, true);
  // a different event type at the same span is fine
  assert.equal(evaluateFixture(f, [{ char_start: 120, char_end: 380, event_type: 'board_meeting' }]).pass, true);
});

test('missing_event correction -> positive fixture', () => {
  const f = fixtureFromCorrection(
    {
      id: 'c2',
      correction_type: 'missing_event',
      correction_payload: { filing_version_id: 'fv1', char_start: 900, char_end: 1100, event_type: 'exclusivity_granted', verbatim_span: 'x' },
    },
    null
  );
  assert.equal(f.kind, 'positive');
  assert.equal(evaluateFixture(f, []).pass, false);
  assert.equal(evaluateFixture(f, [{ char_start: 950, char_end: 1050, event_type: 'exclusivity_granted' }]).pass, true);
  assert.equal(evaluateFixture(f, [{ char_start: 950, char_end: 1050, event_type: 'nda_signed' }]).pass, false);
});

test('wrong_type correction -> type fixture (produce X, not Y)', () => {
  const f = fixtureFromCorrection(
    { id: 'c3', correction_type: 'wrong_type', correction_payload: { event_type: 'board_meeting' } },
    EVENT
  );
  assert.equal(f.kind, 'type');
  assert.equal(f.wrong_type, 'nda_signed');
  assert.equal(f.expected_type, 'board_meeting');
  assert.equal(evaluateFixture(f, [{ char_start: 100, char_end: 400, event_type: 'board_meeting' }]).pass, true);
  // still emitting the old wrong type at the span fails, even alongside the right one
  assert.equal(
    evaluateFixture(f, [
      { char_start: 100, char_end: 400, event_type: 'board_meeting' },
      { char_start: 100, char_end: 400, event_type: 'nda_signed' },
    ]).pass,
    false
  );
  assert.equal(evaluateFixture(f, [{ char_start: 100, char_end: 400, event_type: 'nda_signed' }]).pass, false);
});

test('wrong_date correction -> date fixture', () => {
  const f = fixtureFromCorrection(
    { id: 'c4', correction_type: 'wrong_date', correction_payload: { date_start: '2025-03-02' } },
    EVENT
  );
  assert.equal(f.kind, 'date');
  assert.equal(evaluateFixture(f, [{ char_start: 100, char_end: 400, event_type: 'nda_signed', date_start: '2025-03-02' }]).pass, true);
  assert.equal(evaluateFixture(f, [{ char_start: 100, char_end: 400, event_type: 'nda_signed', date_start: '2025-03-01' }]).pass, false);
});

test('wrong_actor and other corrections produce no fixture', () => {
  assert.equal(fixtureFromCorrection({ id: 'c5', correction_type: 'wrong_actor', correction_payload: {} }, EVENT), null);
  assert.equal(fixtureFromCorrection({ id: 'c6', correction_type: 'other', correction_payload: {} }, EVENT), null);
});
