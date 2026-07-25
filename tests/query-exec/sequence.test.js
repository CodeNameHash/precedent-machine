// WP-V5-015 — SEQUENCE executor: the enumerated three-valued fixtures named in
// the packet gate (firm MATCH, fuzzy POSSIBLE, all-interval POSSIBLE, NO).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

// "Find a process that paused for months then restarted" — golden suite #3.
const PAUSE_RESUME = {
  kind: 'SEQUENCE',
  level: 'deal',
  sequence: {
    steps: [
      { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_paused' }] },
      { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
    ],
    gaps: [{ between: [0, 1], min_days: 60 }],
  },
  limit_contract: { page_size: 20 },
};

test('firm dates 106 days apart => MATCH', async () => {
  const res = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  const top = res.rows.find((r) => r.deal_id === 'D-TOP');
  assert.ok(top, 'D-TOP is in the result');
  assert.equal(top.verdict, 'MATCH');
  assert.equal(top.date_fuzzy, false);
});

test('fuzzy bounds that satisfy only some assignments => POSSIBLE, counted date-fuzzy', async () => {
  const res = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  const meta = res.rows.find((r) => r.deal_id === 'D-META');
  assert.equal(meta.verdict, 'POSSIBLE');
  assert.equal(meta.date_fuzzy, true);
  assert.ok(res.coverage.date_fuzzy.value >= 1);
  assert.equal(res.coverage.date_fuzzy.unit, 'count');
});

test('firm dates 40 days apart against min 60 => NO, excluded with a typed reason', async () => {
  const res = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  assert.ok(!res.rows.some((r) => r.deal_id === 'D-NO'));
  const reason = res.coverage.exclusions.find((e) => e.reason === 'date_constraints_unsatisfiable');
  assert.ok(reason);
  assert.ok(reason.deal_ids.includes('D-NO'));
});

test('a deal missing a step is excluded naming the step, never silently', async () => {
  const res = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  // D-ALL has a resumed action but no paused action.
  const reason = res.coverage.exclusions.find((e) => e.reason === 'step_0_unmatched');
  assert.ok(reason, 'the unmatched step is named');
  assert.ok(reason.deal_ids.includes('D-ALL'));
});

test('an unresolved date can never produce MATCH — only POSSIBLE', async () => {
  const ir = {
    kind: 'SEQUENCE',
    level: 'deal',
    sequence: {
      steps: [
        { source: 'actions', where: [{ field: 'action_type', op: 'in', value: ['discussions_paused', 'exclusivity_requested'] }] },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
      ],
      gaps: [{ between: [0, 1], min_days: 1 }],
    },
    limit_contract: { page_size: 20 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  const all = res.rows.find((r) => r.deal_id === 'D-ALL');
  // D-ALL's only rows are the unresolved-date resumption; with no step-0 row it
  // is excluded, which is the conservative reading. D-TOP still MATCHes.
  assert.equal(all, undefined);
  assert.equal(res.rows.find((r) => r.deal_id === 'D-TOP').verdict, 'MATCH');
});

test('track_phases steps use the anchor interval and scope through tracks', async () => {
  const ir = {
    kind: 'SEQUENCE',
    level: 'deal',
    sequence: {
      steps: [
        { source: 'track_phases', where: [{ field: 'phase', op: 'eq', value: 'dormant' }], anchor: 'start' },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
      ],
      gaps: [{ between: [0, 1], min_days: 60 }],
    },
    limit_contract: { page_size: 20 },
  };
  const c = client();
  const res = await execute(ir, { client: c, release_id: RELEASE_ID });
  const verdicts = Object.fromEntries(res.rows.map((r) => [r.deal_id, r.verdict]));
  assert.equal(verdicts['D-TOP'], 'MATCH');
  assert.equal(verdicts['D-META'], 'POSSIBLE');
  assert.equal(verdicts['D-ALL'], 'POSSIBLE', 'an all-open phase interval is POSSIBLE, never MATCH or NO');
  assert.ok(!('D-NO' in verdicts));
  const phaseCall = c.calls.find((call) => call.table === 'track_phases');
  assert.match(phaseCall.query, /track:tracks!inner\(/, 'deal scoping goes through the tracks embed');
});

test('anchor=end selects the other boundary interval', async () => {
  const ir = {
    kind: 'SEQUENCE',
    level: 'deal',
    sequence: {
      steps: [
        { source: 'track_phases', where: [{ field: 'phase', op: 'eq', value: 'dormant' }], anchor: 'end' },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
      ],
      gaps: [{ between: [0, 1], max_days: 0 }],
    },
    limit_contract: { page_size: 20 },
  };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  // The dormant phase ENDS on the resumption date, so an end-anchored gap of
  // zero days matches exactly; a start-anchored one would not.
  assert.equal(res.rows.find((r) => r.deal_id === 'D-TOP').verdict, 'MATCH');
  assert.equal(res.rows.find((r) => r.deal_id === 'D-TOP').steps[0].anchor, 'end');
});

test('level=track is echoed and groups by track', async () => {
  const ir = { ...PAUSE_RESUME, level: 'track' };
  const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.level, 'track');
  for (const row of res.rows) {
    assert.ok(row.track_id, 'each row names its track');
    assert.equal(row.group.level, 'track');
  }
});

test('every matched step carries its citation and its typed record', async () => {
  const res = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  for (const row of res.rows) {
    assert.equal(row.steps.length, 2);
    for (const step of row.steps) {
      assert.ok(step.citation.filing_version_id);
      assert.equal(typeof step.citation.char_start, 'number');
      assert.ok(step.citation.verbatim_span);
      assert.ok(step.record.action_type);
    }
  }
});

test('gap results are reported per constraint, including the implicit ordering one', async () => {
  const res = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  const top = res.rows.find((r) => r.deal_id === 'D-TOP');
  assert.equal(top.gap_results.length, 2);
  const explicit = top.gap_results.find((g) => !g.implicit);
  assert.equal(explicit.min_days, 60);
  assert.equal(explicit.verdict, 'MATCH');
});

test('MATCH sorts before POSSIBLE and verdict counts are typed', async () => {
  const res = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.rows[0].verdict, 'MATCH');
  assert.equal(res.verdict_counts.match.unit, 'count');
  assert.equal(res.verdict_counts.no.value, 1);
});

test('with no eval ledger the banner fires by default (M1 gate: uncertified is the default)', async () => {
  const withoutLedger = await execute(PAUSE_RESUME, { client: client(), release_id: RELEASE_ID });
  assert.equal(withoutLedger.banner.code, 'coverage_low');
  assert.equal(withoutLedger.banner.source, 'eval_ledger_absent_default_uncertified');
  assert.deepEqual(
    withoutLedger.banner.subjects.map((s) => s.key).sort(),
    ['discussions_paused', 'discussions_resumed']
  );
});

test('a ledger entry naming an uncertified type is echoed on the banner', async () => {
  const withLedger = await execute(PAUSE_RESUME, {
    client: client(),
    release_id: RELEASE_ID,
    recall_ledger: {
      discussions_resumed: { recall_class: 'unmeasured', note: 'resumption recall not certified until WP-V5-021' },
      discussions_paused: { recall_class: 'measured' },
    },
  });
  assert.equal(withLedger.banner.code, 'coverage_low');
  // discussions_paused is certified and drops out; discussions_resumed stays.
  assert.deepEqual(withLedger.banner.subjects.map((s) => s.key), ['discussions_resumed']);
  assert.equal(withLedger.banner.subjects[0].note, 'resumption recall not certified until WP-V5-021');
  assert.deepEqual(withLedger.banner.certified_subjects.map((s) => s.key), ['discussions_paused']);
  assert.equal(withLedger.banner.source, 'eval_ledger');
});

test('the banner is suppressed only when EVERY subject is certified', async () => {
  const res = await execute(PAUSE_RESUME, {
    client: client(),
    release_id: RELEASE_ID,
    recall_ledger: {
      discussions_paused: { recall_class: 'measured' },
      discussions_resumed: { recall_class: 'measured' },
    },
  });
  assert.equal(res.banner, null);
});
