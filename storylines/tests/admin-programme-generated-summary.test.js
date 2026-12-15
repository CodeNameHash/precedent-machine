const test = require('node:test');
const assert = require('node:assert/strict');

const { summariseGeneratedArtifacts } = require('../lib/admin/programme-generated-summary');

test('generated summary fails closed on unknown member states', () => {
  const summary = summariseGeneratedArtifacts({
    plan: { ok: true },
    completion: { ok: true },
    results: [
      {
        path: 'docs/reports/w13-tranches/W13-T001.json',
        value: {
          members: [
            { member_id: 'deal-001', state: 'accepted' },
            { member_id: 'deal-002', state: 'mystery' }
          ]
        }
      }
    ],
    missing: [],
    terminalOutcomes: ['accepted'],
    nonTerminalOutcomes: ['repair_pending'],
    validatedReady: false,
    validationError: 'W13/W13-T001/deal-002 has unknown state mystery'
  });
  assert.equal(summary.ready, false);
  assert.equal(summary.memberCount, 2);
  assert.equal(summary.unknownCount, 1);
  assert.deepEqual(summary.unknownStates, ['mystery 1']);
  assert.equal(summary.validationError, 'W13/W13-T001/deal-002 has unknown state mystery');
});

test('generated summary surfaces exact missing artefact paths', () => {
  const summary = summariseGeneratedArtifacts({
    plan: null,
    completion: null,
    results: [],
    missing: [
      'docs/reports/public-universe-plan.json',
      'docs/reports/public-universe-completion.json',
      'docs/reports/public-universe-tranches'
    ],
    terminalOutcomes: ['accepted'],
    nonTerminalOutcomes: ['repair_pending'],
    validatedReady: false,
    validationError: 'W13 complete generated parent lacks docs/reports/public-universe-plan.json'
  });
  assert.equal(summary.ready, false);
  assert.deepEqual(summary.missing, [
    'docs/reports/public-universe-plan.json',
    'docs/reports/public-universe-completion.json',
    'docs/reports/public-universe-tranches'
  ]);
});

test('generated summary treats malformed result payloads as unknown and not ready', () => {
  const summary = summariseGeneratedArtifacts({
    plan: { ok: true },
    completion: { ok: true },
    results: [
      { path: 'docs/reports/w9-tranches/W9-T001.json', value: null }
    ],
    missing: [],
    terminalOutcomes: ['ready'],
    nonTerminalOutcomes: ['repair_pending', 'pending_review'],
    validatedReady: false,
    validationError: 'W9/W9-T001 result has unsupported schema version'
  });
  assert.equal(summary.ready, false);
  assert.equal(summary.malformedResultCount, 1);
  assert.equal(summary.unknownCount, 1);
  assert.deepEqual(summary.outcomeCounts, {});
});
