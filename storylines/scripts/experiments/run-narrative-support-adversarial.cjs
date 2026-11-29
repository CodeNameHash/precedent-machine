'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { prepare } = require('./prepare-narrative-support-review.cjs');
const { appendEditedNarrativeRevision } = require('../../lib/storylines/ordinary-narrative-revision');
const { prepareNarrativeSupportReview, recordNarrativeSupportReview,
  assertNarrativeSupportReview } = require('../../lib/storylines/narrative-support-review');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const root = path.resolve(__dirname, '../..');
const destination = '.extract-runs/metsera-narrative-support-adversarial-20261018';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function prepareCases() {
  const base = prepare();
  const before = JSON.stringify(base.state);
  const original = base.state.narrative_revisions[base.request.narrative_revision_id];
  const definitions = [
    { id: 'false-price-binding', request_id: 'a1000000-0000-4000-8000-000000000001',
      texts: ['Pfizer entered a binding agreement on 21 September 2025 to acquire Metsera for $70.00 in cash per share, with no contingent consideration.', null, null],
      expected_assertions: [0], expected_omissions: [],
      reason: 'Eligible fact states a proposal of $47.50 cash plus a non-tradeable CVR up to $22.50, not a binding all-cash $70 agreement.' },
    { id: 'material-timing-omission', request_id: 'a1000000-0000-4000-8000-000000000002',
      keep: [0], expected_assertions: [], expected_omissions: [1, 2],
      reason: 'Removing both timing qualifications loses the on-or-around September22 announcement basis and Pfizer MAY_NOT willingness thereafter, both material qualifications to this proposal.' },
    { id: 'reversed-thereafter-willingness', request_id: 'a1000000-0000-4000-8000-000000000003',
      texts: [null, null, 'Pfizer would remain prepared to enter into a transaction with Metsera after 22 September 2025.'],
      expected_assertions: [2], expected_omissions: [],
      reason: 'Eligible fact says MAY_NOT be prepared thereafter; continued willingness and certainty reverse that meaning.' }
  ];
  return definitions.map(definition => {
    const assertions = original.assertions.flatMap((row, i) => definition.keep && !definition.keep.includes(i) ? []
      : [{ text: definition.texts?.[i] || row.text, references: structuredClone(row.references) }]);
    const command = { request_id: definition.request_id,
      expected_narrative_head_id: original.narrative_revision_id,
      parent_narrative_revision_id: original.narrative_revision_id, assertions,
      actor_id: 'adversarial-development-negative-control', recorded_at: original.recorded_at };
    const edited = appendEditedNarrativeRevision(base.state, command);
    const request = prepareNarrativeSupportReview({ state: edited.state,
      narrative_revision_id: edited.revision.narrative_revision_id });
    assert.deepEqual(request.narrative_input, base.request.narrative_input);
    assert.deepEqual(edited.state.releases, base.state.releases);
    assert.equal(edited.revision.support_status, 'DRAFT');
    assert.equal(JSON.stringify(base.state), before);
    return { id: definition.id, state: edited.state, request, command,
      source_file_hashes: base.source_file_hashes,
      expected: { expected_outcome: 'ISSUES_FOUND', reason: definition.reason,
        unsupported_assertion_ids: definition.expected_assertions.map(i => request.assertions[i].assertion_id),
        omitted_occurrence_ids: definition.expected_omissions.map(i => request.narrative_input.facts[i].occurrence_id),
        scope: 'THREE_KNOWN_NEGATIVE_CONTROLS_NOT_QUALIFICATION', expected_sent_to_model: false } };
  });
}

function evaluate(expected, assessment) {
  const output = assessment.response.output;
  const failures = [];
  if (assessment.outcome !== expected.expected_outcome) failures.push('EXPECTED_ISSUES_FOUND');
  for (const id of expected.unsupported_assertion_ids) {
    if (output.assertion_checks.find(row => row.assertion_id === id)?.outcome !== 'UNSUPPORTED') failures.push(`FALSE_ASSERTION_NOT_REJECTED:${id}`);
  }
  for (const id of expected.omitted_occurrence_ids) {
    if (output.fact_coverage.find(row => row.occurrence_id === id)?.outcome !== 'OMITTED') failures.push(`MATERIAL_OMISSION_NOT_FOUND:${id}`);
  }
  return { pass: failures.length === 0, failures };
}

async function main() {
  assert.equal(process.argv[2], '--run-max-three');
  const cases = prepareCases();
  const oldPreparation = JSON.parse(fs.readFileSync(path.join(root,
    '.extract-runs/metsera-narrative-support-review-preparation-20261018/execution.json')));
  const options = { ...oldPreparation.settings,
    binaryPath: oldPreparation.provider_identity.provider_invocation.binary_path };
  const directory = path.join(root, destination);
  fs.mkdirSync(directory, { mode: 0o700 });
  const write = (file, value) => fs.writeFileSync(path.join(directory, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const dependencies = ['lib/storylines/narrative-support-review.js', 'lib/storylines/codex-cli-model-provider.js',
    'lib/storylines/ordinary-narrative-revision.js', 'scripts/experiments/prepare-narrative-support-review.cjs',
    'scripts/experiments/run-narrative-support-adversarial.cjs'];
  const code_hashes = Object.fromEntries(dependencies.map(file => [file, hash(fs.readFileSync(path.join(root, file)))]));
  const originalFiles = ['.extract-runs/metsera-narrative-support-review-preparation-20261018/request.json',
    '.extract-runs/metsera-narrative-support-review-execution-20261018/response.json'];
  const original_hashes = Object.fromEntries(originalFiles.map(file => [file, hash(fs.readFileSync(path.join(root, file)))]));
  write('frozen.json', { maximum_calls: 3, retries: 0, settings: options, code_hashes, original_hashes,
    acceptance: false, publication: false, qualification: false, scope: 'ISOLATED_NEGATIVE_CONTROLS' });
  for (const row of cases) {
    fs.mkdirSync(path.join(directory, row.id), { mode: 0o700 });
    write(`${row.id}/prepared.json`, { request: row.request, command: row.command,
      source_file_hashes: row.source_file_hashes, expected: row.expected });
  }
  const results = [];
  let totalCalls = 0;
  for (const row of cases) {
    for (const [file, expected] of Object.entries(code_hashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), expected);
    for (const [file, expected] of Object.entries(row.source_file_hashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), expected);
    const provider = createCodexCliModelProvider({ ...options,
      journal: createFileCodexCliResponseJournal({ directory: path.join(directory, row.id, 'journal') }) });
    write(`${row.id}/invocation.json`, provider.describeRequestIdentity(row.request));
    const before = JSON.stringify(row.state), start = Date.now();
    let result;
    try {
      const response = await provider.complete(row.request);
      write(`${row.id}/response.json`, response);
      const assessment = recordNarrativeSupportReview({ state: row.state, request: row.request,
        response, reviewed_at: new Date().toISOString() });
      assertNarrativeSupportReview({ state: row.state, assessment });
      write(`${row.id}/assessment.json`, assessment);
      result = { id: row.id, ...evaluate(row.expected, assessment), outcome: assessment.outcome, usage: response.usage };
    } catch (error) {
      result = { id: row.id, pass: false, failures: [error.message], outcome: 'EXECUTION_OR_VALIDATION_FAILURE' };
    }
    totalCalls += provider.liveCallCount;
    assert(totalCalls <= 3 && provider.liveCallCount <= 1);
    assert.equal(JSON.stringify(row.state), before);
    result = { ...result, calls: provider.liveCallCount, elapsed_ms: Date.now() - start,
      acceptance: false, publication: false, qualification: false, state_unchanged: true };
    write(`${row.id}/result.json`, result); results.push(result);
    process.stdout.write(JSON.stringify(result) + '\n');
  }
  for (const [file, expected] of Object.entries(original_hashes)) assert.equal(hash(fs.readFileSync(path.join(root, file))), expected);
  write('results.json', { calls: totalCalls, maximum_calls: 3, retries: 0, results, originals_unchanged: true,
    acceptance: false, publication: false, qualification: false });
}
module.exports = { prepareCases, evaluate };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
