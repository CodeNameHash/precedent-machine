// WP-V5-015 — M1 adversarial gate fix: the low-recall banner is ON BY DEFAULT.
//
// The defect this suite pins: the banner used to require an injected eval
// ledger, none exists, so it could never fire — and an absence-shaped answer
// ("0 deals where the board rejected the first offer", when board rejections
// are typed as proposal_response_given) shipped looking like a finding.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { subjectsFromIr, lowRecallBanner } = require('../../lib/query-exec/banner');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client(mutate) {
  const tables = build();
  if (mutate) mutate(tables);
  return new FakeRest(tables);
}

const ALL_KINDS = {
  PHRASEBOOK: { kind: 'PHRASEBOOK', concept_ref: 'exclusivity_declined', limit_contract: { page_size: 25, per_deal_cap: 3 } },
  SEQUENCE: {
    kind: 'SEQUENCE',
    sequence: {
      steps: [
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_paused' }] },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
      ],
      gaps: [{ between: [0, 1], min_days: 60 }],
    },
  },
  FILTER_LIST: { kind: 'FILTER_LIST', deal_filters: [{ field: 'structure', op: 'eq', value: 'tender_offer' }] },
  AGGREGATE: { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: [{ field: 'structure', op: 'eq', value: 'one_step_merger' }] } },
  DEAL_VIEW: { kind: 'DEAL_VIEW', deal_id: 'D-EX' },
  TEXT_SEARCH: { kind: 'TEXT_SEARCH', text: 'declined exclusivity' },
};

for (const [name, ir] of Object.entries(ALL_KINDS)) {
  test(`${name}: every envelope carries a banner when nothing certifies recall`, async () => {
    const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
    assert.ok(res.banner, `${name} must carry a banner at M1 (no eval ledger exists)`);
    assert.equal(typeof res.banner.message, 'string');
    assert.ok(res.banner.message.length > 0);
    assert.equal(res.banner.level, 'warning');
    assert.equal(res.banner.certified, false);
    assert.equal(typeof res.banner.absence_shaped, 'boolean');
    assert.ok(Array.isArray(res.banner.subjects));
    assert.ok(['coverage_low', 'text_search_not_typed'].includes(res.banner.code));
  });
}

// ---- the reviewer's concrete harm case ----

const BOARD_REJECT = {
  kind: 'FILTER_LIST',
  level: 'deal',
  select: {
    union: [
      {
        source: 'actions',
        where: [
          { field: 'action_type', op: 'eq', value: 'board_determination_made' },
          { field: 'valence', op: 'eq', value: 'reject' },
        ],
      },
    ],
  },
  limit_contract: { page_size: 50 },
};

test('the absence-shaped answer is banner-warned and names what was searched for', async () => {
  // The corpus has one board_determination_made row, valence take_no_action —
  // exactly the reviewer's case. The compiled query matches nothing.
  const res = await execute(BOARD_REJECT, {
    client: client((t) => {
      t.actions.push({
        ...t.actions[0],
        id: 'A-BOARD-1',
        action_type: 'board_determination_made',
        valence: 'take_no_action',
        verbatim_span: 'the Board determined to take no action at that time',
      });
    }),
    release_id: RELEASE_ID,
  });
  assert.equal(res.rows.length, 0, 'the harm case: zero rows');
  assert.ok(res.banner, 'zero rows must not ship unwarned');
  assert.equal(res.banner.absence_shaped, true);
  assert.match(res.banner.message, /zero results mean nothing typed in the ledger/);
  assert.match(res.banner.message, /board_determination_made/);
  assert.deepEqual(res.banner.subjects.map((s) => s.key), ['board_determination_made']);
});

test('subjects come from the compiled predicate, not from the returned rows', () => {
  assert.deepEqual(subjectsFromIr(BOARD_REJECT), ['board_determination_made']);
  assert.deepEqual(subjectsFromIr(ALL_KINDS.SEQUENCE), ['discussions_paused', 'discussions_resumed']);
  assert.deepEqual(subjectsFromIr(ALL_KINDS.AGGREGATE), ['exclusivity_grant_rate']);
  assert.deepEqual(subjectsFromIr(ALL_KINDS.PHRASEBOOK), ['exclusivity_declined']);
});

test('subjects include concept-expanded branches and requires_prior inner selectors', async () => {
  const res = await execute(ALL_KINDS.PHRASEBOOK, { client: client(), release_id: RELEASE_ID });
  const keys = res.banner.subjects.map((s) => s.key);
  assert.ok(keys.includes('exclusivity_declined'), 'the concept key itself');
  assert.ok(keys.includes('exclusivity'), 'the position branch term_key');
  assert.ok(keys.includes('exclusivity_requested'), 'the requires_prior inner selector type');
});

test('a non-empty answer still carries the banner, without the absence clause', async () => {
  const res = await execute(ALL_KINDS.PHRASEBOOK, { client: client(), release_id: RELEASE_ID });
  assert.ok(res.rows.length > 0);
  assert.equal(res.banner.absence_shaped, false);
  assert.ok(!/zero results mean/.test(res.banner.message));
  assert.match(res.banner.message, /^coverage: low — extraction recall for /);
});

test('suppression needs positive evidence for every subject', async () => {
  const ledger = {
    board_determination_made: { recall_class: 'measured', note: 'certified in eval run 7' },
  };
  const res = await execute(BOARD_REJECT, { client: client(), release_id: RELEASE_ID, recall_ledger: ledger });
  assert.equal(res.banner, null, 'a fully certified predicate suppresses the banner');
});

test('a partially certified predicate still warns, naming only the uncertified subjects', async () => {
  const res = await execute(ALL_KINDS.SEQUENCE, {
    client: client(),
    release_id: RELEASE_ID,
    recall_ledger: { discussions_paused: { recall_class: 'measured' } },
  });
  assert.deepEqual(res.banner.subjects.map((s) => s.key), ['discussions_resumed']);
  assert.equal(res.banner.source, 'eval_ledger');
});

test('a below-bar ledger entry is uncertified, not certified', async () => {
  const res = await execute(BOARD_REJECT, {
    client: client(),
    release_id: RELEASE_ID,
    recall_ledger: { board_determination_made: { recall_class: 'below_bar', note: '0.41 recall' } },
  });
  assert.ok(res.banner);
  assert.equal(res.banner.subjects[0].recall_class, 'below_bar');
  assert.equal(res.banner.subjects[0].note, '0.41 recall');
});

test('the ledger may be an async loader and is asked only for the subjects in play', async () => {
  const asked = [];
  const loader = async (keys) => {
    asked.push(keys);
    return { discussions_paused: { recall_class: 'measured' }, discussions_resumed: { recall_class: 'measured' } };
  };
  const res = await execute(ALL_KINDS.SEQUENCE, { client: client(), release_id: RELEASE_ID, recall_ledger: loader });
  assert.equal(res.banner, null);
  assert.deepEqual(asked[0], ['discussions_paused', 'discussions_resumed']);
});

test('the banner message is deterministic template output, never invented prose', async () => {
  const a = await execute(BOARD_REJECT, { client: client(), release_id: RELEASE_ID });
  const b = await execute(BOARD_REJECT, { client: client(), release_id: RELEASE_ID });
  assert.equal(a.banner.message, b.banner.message);
  assert.equal(
    a.banner.message,
    'coverage: low — extraction recall for board_determination_made not yet certified — ' +
      'zero results mean nothing typed in the ledger, not that it did not happen'
  );
  assert.equal(a.banner.template, 'coverage: low — extraction recall for {subjects} not yet certified');
});

test('an empty-subject query still warns rather than certifying by silence', async () => {
  const banner = await lowRecallBanner({ ledger: { anything: { recall_class: 'measured' } }, subjects: [], rowCount: 0 });
  assert.ok(banner, 'no subjects cannot certify anything');
  assert.equal(banner.message, 'coverage: low — extraction recall not yet certified — zero results mean nothing typed in the ledger, not that it did not happen');
});

test('TEXT_SEARCH keeps its fallback-lane label and gains the shared banner fields', async () => {
  const res = await execute(ALL_KINDS.TEXT_SEARCH, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.banner.code, 'text_search_not_typed');
  assert.equal(res.banner.typed_answer, false);
  assert.match(res.banner.message, /text search, not typed answer/);
});

test('an unpublished DEAL_VIEW is absence-shaped and warned', async () => {
  const res = await execute({ kind: 'DEAL_VIEW', deal_id: 'D-TOP' }, { client: client(), release_id: RELEASE_ID });
  assert.equal(res.published, false);
  assert.equal(res.banner.absence_shaped, true);
});

test('an unpublished AGGREGATE cohort is absence-shaped and warned', async () => {
  const res = await execute(
    { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: [{ field: 'structure', op: 'eq', value: 'consent_solicitation' }] } },
    { client: client(), release_id: RELEASE_ID }
  );
  assert.equal(res.exclusion_reason, 'cohort_not_published');
  assert.equal(res.banner.absence_shaped, true);
  assert.deepEqual(res.banner.subjects.map((s) => s.key), ['exclusivity_grant_rate']);
});

test('the banner survives the serving envelope contract the UI reads', async () => {
  // ../pages/storylines/index.js renders `execResult.banner.message`; a missing
  // message would fall back to JSON.stringify, which is what the gate caught.
  for (const ir of Object.values(ALL_KINDS)) {
    const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
    assert.equal(typeof res.banner.message, 'string');
    assert.ok(!/^\{/.test(res.banner.message), 'message must be human text, not a serialized object');
  }
});
