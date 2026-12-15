const test = require('node:test');
const assert = require('node:assert');

const {
  laneForEvent,
  buildScale,
  scaleTicks,
  stackLane,
  processGaps,
  sectionMarks,
  sectionForOffsets,
} = require('../lib/ui/timeline');

test('laneForEvent: fixed event-type lanes win over actors', () => {
  assert.equal(
    laneForEvent({ event_type: 'outreach_by_bidder', event_actors: [{ role: 'target' }] }),
    'bidder'
  );
  assert.equal(laneForEvent({ event_type: 'board_meeting', event_actors: [] }), 'target');
  assert.equal(laneForEvent({ event_type: 'litigation_filed', event_actors: [] }), 'other');
});

test('laneForEvent: advisor families split by side', () => {
  assert.equal(
    laneForEvent({
      event_type: 'financial_advisor_conflict_disclosed',
      event_actors: [{ role: 'target' }, { role: 'target_financial_advisor' }],
    }),
    'target_advisors'
  );
  assert.equal(
    laneForEvent({
      event_type: 'legal_counsel_engaged',
      event_actors: [{ role: 'bidder_legal_counsel' }],
    }),
    'bidder_advisors'
  );
  // No actors extracted at all -> defaults to target side, never throws.
  assert.equal(laneForEvent({ event_type: 'financial_advisor_engaged' }), 'target_advisors');
});

test('laneForEvent: joint principal events land in the target lane', () => {
  assert.equal(
    laneForEvent({ event_type: 'nda_signed', event_actors: [{ role: 'target' }, { role: 'bidder' }] }),
    'target'
  );
  assert.equal(
    laneForEvent({ event_type: 'activist_position_disclosed', event_actors: [{ role: 'activist' }] }),
    'other'
  );
});

test('buildScale + ticks map dates to 0..1', () => {
  const scale = buildScale([
    { date_start: '2024-01-01', date_end: null },
    { date_start: '2024-12-31', date_end: null },
  ]);
  assert.equal(scale.t('2024-01-01'), 0);
  assert.equal(scale.t('2024-12-31'), 1);
  assert.ok(scale.t('2024-07-01') > 0.45 && scale.t('2024-07-01') < 0.55);
  const ticks = scaleTicks(scale, 3);
  assert.equal(ticks.length, 3);
  assert.equal(ticks[0].label, '2024-01-01');
  assert.equal(ticks[2].label, '2024-12-31');
});

test('buildScale: no dated events -> null', () => {
  assert.equal(buildScale([{ date_start: null, date_end: null }]), null);
});

test('stackLane pushes colliding markers to new rows', () => {
  const rows = stackLane(
    [
      { t0: 0.1, t1: 0.1 },
      { t0: 0.105, t1: 0.105 }, // too close -> row 1
      { t0: 0.5, t1: 0.5 }, // far -> back to row 0
    ],
    0.02
  );
  assert.deepEqual(rows, [0, 1, 0]);
});

test('processGaps pairs pause with the next resume', () => {
  const gaps = processGaps([
    { id: 'p1', event_type: 'process_paused', date_start: '2024-02-01' },
    { id: 'r1', event_type: 'process_resumed', date_start: '2024-03-15' },
    { id: 'p2', event_type: 'process_paused', date_start: '2024-06-01' },
  ]);
  assert.equal(gaps.length, 2);
  assert.deepEqual([gaps[0].start, gaps[0].end], ['2024-02-01', '2024-03-15']);
  assert.equal(gaps[1].end, null); // unpaired pause stays visible, open-ended
});

test('sectionMarks clips to range, relativizes offsets, drops overlaps', () => {
  const events = [
    { id: 'a', char_start: 110, char_end: 120 },
    { id: 'b', char_start: 115, char_end: 130 }, // overlaps a -> dropped
    { id: 'c', char_start: 150, char_end: 160 },
    { id: 'd', char_start: 90, char_end: 105 }, // outside section -> dropped
  ];
  const marks = sectionMarks(events, 100, 200);
  assert.deepEqual(
    marks.map((m) => [m.id, m.start, m.end]),
    [
      ['a', 10, 20],
      ['c', 50, 60],
    ]
  );
});

test('sectionForOffsets finds the containing section, skips _meta', () => {
  const map = { _meta: { path: 'proxy' }, background: [100, 200], reasons_for_the_merger: [200, 300] };
  assert.equal(sectionForOffsets(map, 110, 150), 'background');
  assert.equal(sectionForOffsets(map, 250, 260), 'reasons_for_the_merger');
  assert.equal(sectionForOffsets(map, 350, 360), null);
});
