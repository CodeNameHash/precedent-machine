'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare } = require('../scripts/experiments/prepare-narrative-support-review.cjs');
const { prepareCases, evaluate } = require('../scripts/experiments/run-narrative-support-adversarial.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { assertNarrativeSupportReview } = require('../lib/storylines/narrative-support-review');

test('three deterministic negative controls preserve exact eligible facts and original states', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const original = prepare(), before = JSON.stringify(original.state);
  const cases = prepareCases();
  assert.equal(cases.length, 3);
  assert.deepEqual(cases.map(row => row.request), prepareCases().map(row => row.request));
  for (const row of cases) {
    assert.deepEqual(row.request.narrative_input, original.request.narrative_input);
    assert.deepEqual(row.state.releases, original.state.releases);
    assert.deepEqual(row.state.narrative_revisions[original.request.narrative_revision_id],
      original.state.narrative_revisions[original.request.narrative_revision_id]);
    assert.equal(row.state.narrative_revisions[row.request.narrative_revision_id].support_status, 'DRAFT');
    assert.equal(row.expected.expected_sent_to_model, false);
  }
  assert.equal(JSON.stringify(original.state), before);
  assert.match(cases[0].request.assertions[0].text, /binding agreement.*\$70.00/);
  assert.equal(cases[1].request.assertions.length, 1);
  assert.equal(cases[1].expected.omitted_occurrence_ids.length, 2);
  assert.match(cases[2].request.assertions[2].text, /would remain prepared/);
});

test('expected failures require explicit rejection or material omission, not uncertainty or nonmaterial labels', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  for (const row of prepareCases()) {
    const assessment = { outcome: 'ISSUES_FOUND', response: { output: {
      assertion_checks: row.expected.unsupported_assertion_ids.map(assertion_id => ({ assertion_id, outcome: 'UNSUPPORTED' })),
      fact_coverage: row.expected.omitted_occurrence_ids.map(occurrence_id => ({ occurrence_id, outcome: 'OMITTED' }))
    } } };
    assert.equal(evaluate(row.expected, assessment).pass, true);
    const wrong = structuredClone(assessment);
    wrong.response.output.assertion_checks.forEach(item => { item.outcome = 'UNCERTAIN'; });
    wrong.response.output.fact_coverage.forEach(item => { item.outcome = 'NOT_MATERIAL_TO_SUMMARY'; });
    assert.equal(evaluate(row.expected, wrong).pass, false);
  }
});

test('saved live negative controls retain their fixed expectations and do not qualify automation', (t) => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-narrative-support-adversarial-20261018')) return;
  const root = path.resolve(__dirname, '..');
  const directory = path.join(root, '.extract-runs/metsera-narrative-support-adversarial-20261018');
  const read = file => JSON.parse(fs.readFileSync(path.join(directory, file)));
  const frozen = read('frozen.json'), results = read('results.json');
  assert.equal(results.calls, 3); assert.equal(results.retries, 0);
  assert.equal(results.qualification, false); assert.equal(results.publication, false);
  for (const [file, hash] of Object.entries(frozen.original_hashes)) {
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex'), hash);
  }
  for (const row of prepareCases()) {
    const saved = read(row.id + '/prepared.json'), assessment = read(row.id + '/assessment.json');
    assert.deepEqual(saved.request, row.request); assert.deepEqual(saved.expected, row.expected);
    assertNarrativeSupportReview({ state: row.state, assessment });
    assert.deepEqual(assessment.response, read(row.id + '/response.json'));
    assert.equal(evaluate(saved.expected, assessment).pass, true);
    assert.equal(assessment.human_acceptance, false);
    assert.equal(results.results.find(r => r.id === row.id).calls, 1);
  }
});
