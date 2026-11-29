const test = require('node:test');
const assert = require('node:assert');
const { buildGapReport } = require('../lib/draft/gaps');

const COHORT = {
  key: 'all_deals',
  attempted: [],
  cohort: {
    n: 12,
    typical_events_present: [
      { event_type: 'nda_signed', presence_rate: 0.92, deals_present: 11, deals_total: 12,
        example: { deal: 'Shire plc / Dyax Corp.', filing_version_id: 'fv-1', char_start: 10, char_end: 90, verbatim: 'entered into a confidentiality agreement' } },
      { event_type: 'financial_advisor_conflict_cleared', presence_rate: 0.5, deals_present: 6, deals_total: 12, example: null },
      { event_type: 'special_committee_formed', presence_rate: 0.33, deals_present: 4, deals_total: 12, example: null },
      { event_type: 'exclusivity_granted', presence_rate: 0.25, deals_present: 3, deals_total: 12, example: null },
      { event_type: 'board_meeting', presence_rate: 1, deals_present: 12, deals_total: 12, example: null },
    ],
  },
};

function item(eventType, lineNo = 1) {
  return { line_no: lineNo, source_text: 'x', event_type: eventType, background_relevant: true };
}

test('missing high-frequency elements are gapped with citation; present ones are not', () => {
  const r = buildGapReport({ items: [item('board_meeting')], cohortInfo: COHORT, lines: [] });
  const types = r.gaps.map((g) => g.event_type);
  assert.ok(types.includes('nda_signed'));
  assert.ok(types.includes('financial_advisor_conflict_cleared'));
  assert.ok(!types.includes('board_meeting'));
  assert.ok(!types.includes('exclusivity_granted'), 'below-threshold types are not gapped');
  const nda = r.gaps.find((g) => g.event_type === 'nda_signed');
  assert.strictEqual(nda.corpus_frequency, 'present in 11 of 12 corpus deals');
  assert.strictEqual(nda.example.filing_version_id, 'fv-1');
  assert.ok(nda.suggested_question.length > 10);
});

test('special committee is conditional on conflict signals in the chronology', () => {
  const noSignals = buildGapReport({ items: [item('board_meeting')], cohortInfo: COHORT, lines: [] });
  assert.ok(!noSignals.gaps.some((g) => g.event_type === 'special_committee_formed'));

  const withSignals = buildGapReport({
    items: [item('board_meeting')],
    cohortInfo: COHORT,
    lines: [{ line_no: 4, text: 'A director disclosed a related-party ownership interest in the bidder.' }],
  });
  const sc = withSignals.gaps.find((g) => g.event_type === 'special_committee_formed');
  assert.ok(sc, 'special committee gap expected when conflict signals exist');
  assert.strictEqual(sc.conditional, true);
  assert.match(sc.condition_note, /1 chronology line/);
});

test('gaps sort by presence rate descending', () => {
  const r = buildGapReport({ items: [], cohortInfo: COHORT, lines: [] });
  const rates = r.gaps.map((g) => g.presence_rate);
  assert.deepStrictEqual(rates, [...rates].sort((a, b) => b - a));
});
