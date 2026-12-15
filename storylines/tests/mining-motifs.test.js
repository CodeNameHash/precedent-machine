// WP5 Level 2: sequence building, windowed subsequence matching, motif
// mining and absence detection.

const test = require('node:test');
const assert = require('node:assert');
const { buildSequence, matchPattern, minePatterns, findAbsences } = require('../lib/mining/motifs');

function item(type, date, id) {
  return { type, date, event_id: id || `${type}@${date}` };
}

test('buildSequence: verified+dated only, date-ordered, consecutive dups collapsed', () => {
  const events = [
    { id: 'e3', event_type: 'board_meeting', date_start: '2024-02-01', hallucination_check_passed: true, char_start: 10 },
    { id: 'e1', event_type: 'nda_signed', date_start: '2024-01-01', hallucination_check_passed: true, char_start: 5 },
    { id: 'e2', event_type: 'nda_signed', date_start: '2024-01-15', hallucination_check_passed: true, char_start: 8 },
    { id: 'bad', event_type: 'board_meeting', date_start: '2024-01-20', hallucination_check_passed: false, char_start: 9 },
    { id: 'undated', event_type: 'board_meeting', date_start: null, hallucination_check_passed: true, char_start: 1 },
  ];
  const seq = buildSequence(events);
  assert.deepStrictEqual(seq.map((i) => i.type), ['nda_signed', 'board_meeting']);
  assert.strictEqual(seq[0].event_id, 'e1'); // first of the collapsed run
});

test('matchPattern enforces the 60-day window between matched steps', () => {
  const seq = [
    item('nda_signed', '2024-01-01'),
    item('indication_received', '2024-02-15'),
    item('board_meeting', '2024-06-01'),
  ];
  assert.ok(matchPattern(seq, ['nda_signed', 'indication_received']));
  // indication -> board gap is > 60 days
  assert.strictEqual(matchPattern(seq, ['nda_signed', 'indication_received', 'board_meeting']), null);
  assert.strictEqual(matchPattern(seq, ['board_meeting', 'nda_signed']), null); // order matters
});

test('minePatterns finds motifs above support with per-deal citations', () => {
  const mkSeq = (start) => [
    item('nda_signed', start),
    item('indication_received', addDays(start, 10)),
    item('board_meeting', addDays(start, 20)),
  ];
  const deals = [
    { deal_id: 'd1', target: 'T1', sequence: mkSeq('2024-01-01') },
    { deal_id: 'd2', target: 'T2', sequence: mkSeq('2023-05-01') },
    { deal_id: 'd3', target: 'T3', sequence: mkSeq('2022-09-01') },
    { deal_id: 'd4', target: 'T4', sequence: [item('board_meeting', '2024-01-01')] },
  ];
  const patterns = minePatterns(deals, { minSupport: 0.5 });
  const full = patterns.find((p) => p.pattern.join(',') === 'nda_signed,indication_received,board_meeting');
  assert.ok(full, `expected full motif, got ${JSON.stringify(patterns.map((p) => p.pattern))}`);
  assert.strictEqual(full.support_count, 3);
  assert.strictEqual(full.support, 0.75);
  assert.strictEqual(full.deals[0].event_ids.length, 3);
  // closed-pattern filter: sub-motif with identical support is suppressed
  assert.ok(!patterns.some((p) => p.pattern.join(',') === 'nda_signed,indication_received'));
});

test('findAbsences reports deals that skipped a high-support motif', () => {
  const patterns = [
    {
      pattern: ['nda_signed', 'board_meeting'],
      support: 0.75,
      support_count: 3,
      total_deals: 4,
      deals: [{ deal_id: 'd1' }, { deal_id: 'd2' }, { deal_id: 'd3' }],
    },
  ];
  const deals = ['d1', 'd2', 'd3', 'd4'].map((id) => ({ deal_id: id, target: id.toUpperCase(), sequence: [] }));
  const absences = findAbsences(patterns, deals, { absenceSupport: 0.6 });
  assert.strictEqual(absences.length, 1);
  assert.strictEqual(absences[0].deal_id, 'd4');
  // below-threshold motifs generate no absence noise
  assert.strictEqual(findAbsences(patterns, deals, { absenceSupport: 0.9 }).length, 0);
});

function addDays(date, days) {
  const d = new Date(Date.parse(date) + days * 86400000);
  return d.toISOString().slice(0, 10);
}
