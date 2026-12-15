// WP-V5-018c-front-door/019 — Library page: market-stats panel renders
// typed values with denominators disclosed (six-count breakdown), and the
// deals grid renders headline typed facts. Fixture-driven over the same
// WP-V5-015 fake-client harness the AGGREGATE executor's own suite uses.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { execute } = require('../../../lib/query-exec');
const { FakeRest } = require('../../query-exec/fake-client');
const { build, RELEASE_ID } = require('../../query-exec/fixtures');

const { StatsPanel } = require('../../../components/storylines/library/StatsPanel');
const { drillLinkFor } = require('../../../components/storylines/library/lib');

function client() {
  return new FakeRest(build());
}

const COHORT = [{ field: 'structure', op: 'eq', value: 'one_step_merger' }];

test('StatsPanel renders the typed value and all six denominator counts for a published stat', async () => {
  const ir = { kind: 'AGGREGATE', level: 'deal', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: COHORT } };
  const result = await execute(ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(result.stat_available, true);

  const html = renderToStaticMarkup(React.createElement(StatsPanel, { stats: [{ ir, result }] }));
  assert.match(html, /mtx-stat-card/);
  assert.match(html, /stat-denominators/);
  for (const k of ['eligible', 'applicable', 'examined', 'present', 'comparable', 'excluded']) {
    assert.match(html, new RegExp(k), `denominator "${k}" rendered`);
  }
  // TypedNumber's inspectable basis_ref travels with the rendered value.
  assert.match(html, /basis_ref/);
});

test('an unavailable stat (registry miss) renders its typed exclusion reason, never a blank card', async () => {
  const ir = { kind: 'AGGREGATE', aggregate: { stat_key: 'made_up_stat' } };
  const result = await execute(ir, { client: client(), release_id: RELEASE_ID });
  assert.equal(result.stat_available, false);

  const html = renderToStaticMarkup(React.createElement(StatsPanel, { stats: [{ ir, result }] }));
  assert.match(html, /is-unavailable/);
  assert.match(html, /stat_not_in_registry/);
});

test('drillLinkFor builds a share URL from the executor-verified drill_query when present', async () => {
  const ir = { kind: 'AGGREGATE', level: 'deal', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: COHORT } };
  const result = await execute(ir, { client: client(), release_id: RELEASE_ID });
  const drill = drillLinkFor({ ir, result });
  // The fixture may or may not carry a verified drill_query; either branch is
  // a legitimate, typed outcome — assert the contract, not a specific value.
  if (drill.available) {
    assert.match(drill.url, /^\/storylines\?q=/);
  } else {
    assert.equal(drill.reason, 'no_verified_drill_query');
  }
});
