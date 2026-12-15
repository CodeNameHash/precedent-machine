// WP-V5-015 — the candidate fetch must be COMPLETE under a pinned release.
//
// The M1 re-verify blocker: in as-of mode the executor strips mutable
// predicates and fetches the cohort, and a fixed DEFAULT_CANDIDATE_LIMIT of
// 500 silently dropped 118 of the corpus's 618 live positions — a pinned
// corpus-wide flagship answered 3 rows against a published 5, with no
// exclusion entry and no capped flag. Per-deal replay stayed green throughout,
// which is why the drift verifier never saw it.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute } = require('../../lib/query-exec');
const { AS_OF_CANDIDATE_CEILING, DEFAULT_CANDIDATE_LIMIT } = require('../../lib/query-exec/select');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

// A dedicated release for the bulk fixtures: l2_revisions.id is a global
// identity, so a cohort of hundreds of rows needs a watermark high enough to
// give every row a unique as-of revision id below it and a unique drift
// revision id above it (II.2: every row_version has exactly one explaining
// revision — a fixture that skips one would make the executor fall back to
// live state and prove nothing).
const BULK_RELEASE_ID = 'rel-bulk';
const BULK_WATERMARK = 1000000;

/**
 * A cohort deliberately larger than any fetch limit: `size` positions spread
 * over the release deals, every one of them a real match at the watermark.
 */
function bigCohort(size, { stanceAtWatermark = 'countered', stanceLive = 'countered' } = {}) {
  const t = build();
  const deals = Object.keys(t.releases.find((r) => r.release_id === RELEASE_ID).deal_watermarks);
  t.releases.push({
    release_id: BULK_RELEASE_ID,
    created_at: '2026-07-21T00:00:00Z',
    publish_run_ids: ['run-publish-bulk'],
    vocab_version_id: 'vv-1',
    extractor_versions: ['v1.0-actions'],
    deal_watermarks: Object.fromEntries(deals.map((d) => [d, BULK_WATERMARK])),
  });
  for (let i = 0; i < size; i += 1) {
    const dealId = deals[i % deals.length];
    const id = `P-BULK-${i}`;
    const base = {
      id,
      deal_id: dealId,
      mention_id: 'M-B',
      occurrence_id: null,
      action_id: 'A-EX-RESP',
      counterparty_actor_id: 'ACT-1',
      term_key: 'exclusivity',
      proposed_label: null,
      value_text: 'exclusivity terms',
      value_numeric: null,
      value_unit: null,
      value_struct: null,
      proposed_by_actor_id: 'ACT-2',
      directed_at_actor_id: 'ACT-1',
      channel: 'letter',
      proposal_group_id: 'PG-B',
      stated_on: '2022-04-12',
      date_kind: 'stated',
      is_final: false,
      _resolver_version: 'v3',
      superseded_at: null,
      lineage_key: `lk:${id}`,
    };
    t.positions.push({ ...base, stance: stanceLive, row_version: 2 });
    t.l2_revisions.push(
      {
        id: 1000 + i, // <= watermark: the as-of state
        table_name: 'positions',
        row_id: id,
        row_version: 1,
        cause: 'resolver',
        row: { ...base, stance: stanceAtWatermark, row_version: 1 },
      },
      {
        id: BULK_WATERMARK + 1 + i, // > watermark: the post-release edit
        table_name: 'positions',
        row_id: id,
        row_version: 2,
        cause: 'resolver',
        row: { ...base, stance: stanceLive, row_version: 2 },
      }
    );
  }
  return t;
}

const STANCE_QUERY = {
  kind: 'FILTER_LIST',
  level: 'deal',
  select: {
    union: [
      {
        source: 'positions',
        where: [
          { field: 'term_key', op: 'eq', value: 'exclusivity' },
          { field: 'stance', op: 'in', value: ['rejected', 'countered'] },
        ],
      },
    ],
  },
  limit_contract: { page_size: 5000 },
};

test('a pinned cohort larger than the old 500 limit is fetched COMPLETE', async () => {
  const size = DEFAULT_CANDIDATE_LIMIT + 118; // the exact shape of the live miss
  const res = await execute(STANCE_QUERY, { client: new FakeRest(bigCohort(size)), release_id: BULK_RELEASE_ID });
  assert.equal(res.rows.length, size, 'every candidate in the cohort answers');
  assert.ok(
    !res.coverage.exclusions.some((e) => e.reason === 'candidates_truncated'),
    'a complete fetch reports no truncation'
  );
});

test('completeness holds for rows that only match AT THE WATERMARK', async () => {
  // Every row was corrected away live — under the release they must all answer,
  // and none of them can be reached by a live-state filter.
  const size = DEFAULT_CANDIDATE_LIMIT + 60;
  const t = bigCohort(size, { stanceAtWatermark: 'countered', stanceLive: 'recital' });
  const asOf = await execute(STANCE_QUERY, { client: new FakeRest(t), release_id: BULK_RELEASE_ID });
  const live = await execute(STANCE_QUERY, { client: new FakeRest(t) });
  assert.equal(asOf.rows.length, size);
  assert.ok(live.rows.length < size, 'live head reflects the corrections');
});

test('exceeding the runaway ceiling is a LOUD typed disclosure, never a silent miss', async () => {
  const size = 30;
  const res = await execute(STANCE_QUERY, {
    client: new FakeRest(bigCohort(size)),
    release_id: BULK_RELEASE_ID,
    // ctx.limit is threaded through as the ceiling; a tiny one forces the case
    // without building a 20k-row fixture.
    candidate_ceiling: 10,
  });
  const t = res.coverage.exclusions.find((e) => e.reason === 'candidates_truncated');
  assert.ok(t, 'truncation must be disclosed');
  assert.equal(t.count.unit, 'count');
  assert.ok(res.rows.length <= 10);
});

test('the ceiling is a runaway guard, an order of magnitude above the corpus', () => {
  assert.ok(AS_OF_CANDIDATE_CEILING >= 20000);
  assert.ok(AS_OF_CANDIDATE_CEILING > DEFAULT_CANDIDATE_LIMIT * 20);
});

test('live head still uses the small page AND now discloses when it fills it', async () => {
  const c = new FakeRest(bigCohort(DEFAULT_CANDIDATE_LIMIT + 20));
  const res = await execute(STANCE_QUERY, { client: c });
  const fetch = c.calls.find((call) => call.table === 'positions');
  assert.match(fetch.query, new RegExp(`limit=${DEFAULT_CANDIDATE_LIMIT}`), 'live head page is unchanged');
  assert.ok(
    res.coverage.exclusions.some((e) => e.reason === 'candidates_truncated'),
    'filling the live-head page is disclosed rather than silently dropped'
  );
});

test('the pinned fetch asks for one row past the ceiling so an overrun is detectable', async () => {
  const c = new FakeRest(bigCohort(2));
  await execute(STANCE_QUERY, { client: c, release_id: BULK_RELEASE_ID });
  const fetch = c.calls.find((call) => call.table === 'positions');
  assert.match(fetch.query, new RegExp(`limit=${AS_OF_CANDIDATE_CEILING + 1}`));
  assert.match(fetch.query, /deal_id=in\.\(/, 'still bounded by the release deal set');
});

test('a corpus-wide pinned answer equals the sum of its per-deal answers', async () => {
  // This is exactly the invariant the blocker broke: verify-releases.js replays
  // per deal, serving executes corpus-wide, and the two disagreed.
  const t = bigCohort(DEFAULT_CANDIDATE_LIMIT + 118);
  const deals = Object.keys(t.releases.find((r) => r.release_id === BULK_RELEASE_ID).deal_watermarks);
  const wide = await execute(STANCE_QUERY, { client: new FakeRest(t), release_id: BULK_RELEASE_ID });
  let perDealTotal = 0;
  for (const dealId of deals) {
    // eslint-disable-next-line no-await-in-loop
    const one = await execute(STANCE_QUERY, { client: new FakeRest(t), release_id: BULK_RELEASE_ID, deal_ids: [dealId] });
    perDealTotal += one.rows.length;
  }
  assert.equal(wide.rows.length, perDealTotal);
});
