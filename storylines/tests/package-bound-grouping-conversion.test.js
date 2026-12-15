'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const sha = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
const parent = { directory: path.join(root, '.extract-runs/qts-ordinary214-observed-grouping-20261020/grouping-0'),
  frozenSha256: '8d3cafead748f9b9e91367cd9814053a12538eac20aef63bf921fe2a2f52b32b' };

test('historical executable checks retain bytes and recorded environment without requiring the current machine', t => {
  const api = require('../scripts/experiments/reopen-immutable-grouping-conversion.cjs');
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'historical-executable-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const executable = path.join(directory, 'offline'), bytes = Buffer.from('offline executable, never run');
  fs.writeFileSync(executable, bytes, { mode: 0o600 });
  const frozen = { executable: { path: executable, sha256: sha(bytes) },
    node: { path: executable, sha256: sha(bytes) }, environment: { HOME: '/historical/home', LANG: 'past' } };
  const before = structuredClone(frozen);
  assert.equal(api.verifyRetainedExecutableInputs(frozen), undefined);
  assert.deepEqual(frozen, before);
  fs.writeFileSync(executable, Buffer.from('changed executable, never run'));
  assert.throws(() => api.verifyRetainedExecutableInputs(frozen), /HISTORICAL_EXECUTABLE_CHANGED/);
  fs.writeFileSync(executable, bytes);
  const link = path.join(directory, 'link'); fs.symlinkSync(executable, link);
  assert.throws(() => api.verifyRetainedExecutableInputs({ ...frozen, executable: { ...frozen.executable, path: link } }));
  assert.throws(() => api.verifyRetainedExecutableInputs({ ...frozen, environment: { NODE_OPTIONS: '--inspect' } }));
});

function sample() {
  const quote = { record_id: 'context', quotation: 'Exact selected quotation', evidence_span_id: 'span', source_unit_id: 'unit' };
  const decoded = { decisions: [
    { record_id: 'anchor', owner_record_id: null, disposition: 'SEPARATE', evidence: [{ record_id: 'anchor' }, quote] },
    { record_id: 'held', owner_record_id: null, disposition: 'UNRESOLVED', required_unresolved: true, evidence: [] }
  ], context_edges: [{ event_anchor_record_id: 'anchor', context_record_id: 'context', evidence: [quote] }],
  reference_resolutions: [], fact_acceptance: false };
  const output = structuredClone(decoded);
  output.decisions[0].evidence.pop();
  return { decoded, converted: { output, validation: { structural_state: 'PASS' },
    receipt: { changes: [{ path: 'decisions[0].evidence[1]', operation: 'REMOVE_DUPLICATE_EDGE_CITATION',
      original: quote, retained_at: 'context_edges[0].evidence' }],
    source_semantics: 'NOT_CHECKED', selected_fact_mutations: 0, human_review: 'NOT_REVIEWED', fact_acceptance: false } } };
}

test('portable invariant permits only one redundant citation and preserves holds, owners and references', () => {
  const { assertSingleDuplicateRemoval } = require('../scripts/experiments/package-bound-grouping-conversion.cjs');
  const { decoded, converted } = sample();
  assert.doesNotThrow(() => assertSingleDuplicateRemoval(decoded, converted));
  for (const mutate of [
    value => { value.output.decisions[1].required_unresolved = false; },
    value => { value.output.decisions[1].disposition = 'SEPARATE'; },
    value => { value.output.decisions[0].owner_record_id = 'historical'; },
    value => { value.output.reference_resolutions.push({ resolved: true }); },
    value => { value.output.context_edges[0].evidence[0].quotation += ' invented'; },
    value => { value.receipt.changes[0].original.quotation += ' changed'; },
    value => { value.receipt.changes.push(structuredClone(value.receipt.changes[0])); },
    value => { value.receipt.changes = []; },
    value => { value.receipt.changes[0].operation = 'MOVE_UNRESOLVED_COMPARATOR_TO_AUDIT'; },
    value => { value.receipt.fact_acceptance = true; }
  ]) {
    const changed = structuredClone(converted); mutate(changed);
    assert.throws(() => assertSingleDuplicateRemoval(decoded, changed));
  }
});

test('portable ancestor check refuses a v2 converted cycle before any child process', t => {
  const { assertParentChain } = require('../scripts/experiments/package-bound-grouping-conversion.cjs');
  const directory = fs.mkdtempSync(path.join(root, '.extract-runs/conversion-cycle-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const conversionDirectory = path.join(directory, 'conversion'); fs.mkdirSync(conversionDirectory);
  const receipt = { schema: 'package-bound-grouping-format-conversion/1',
    parent: { directory, frozenSha256: '0'.repeat(64) } };
  const bytes = JSON.stringify(receipt);
  fs.writeFileSync(path.join(conversionDirectory, 'receipt.json'), bytes);
  const frozen = JSON.stringify({ schema: 'package-bound-lawyer-reading-call/2', reviewedPackets: [
    {kind: 'CONVERTED_V2', directory: conversionDirectory, receiptSha256: sha(bytes)}
  ] });
  fs.writeFileSync(path.join(directory, 'frozen.json'), frozen);
  assert.throws(() => assertParentChain({directory, frozenSha256:sha(frozen)}), /CONVERSION_PARENT_CYCLE/);
});

test('conversion interface refuses malformed and unpinned parents without transport', async () => {
  const api = require('../scripts/experiments/package-bound-grouping-conversion.cjs');
  for (const input of [{}, { parent: { ...parent, frozenSha256: 'changed' } },
    { parent, outputDirectory: parent.directory }, { parent, provider: () => {} }]) {
    await assert.rejects(api.derive(input));
  }
});

test('actual refused grouping remains refused while a separate conversion retains every decision', {
  skip: !fs.existsSync(path.join(parent.directory, 'failure.json'))
}, async t => {
  const api = require('../scripts/experiments/package-bound-grouping-conversion.cjs');
  const outputDirectory = fs.mkdtempSync(path.join(root, '.extract-runs/conversion-adapter-test-'));
  fs.rmdirSync(outputDirectory);
  t.after(() => fs.rmSync(outputDirectory, { recursive: true, force: true }));
  const before = fs.readFileSync(path.join(parent.directory, 'failure.json'));
  await assert.rejects(api.derive({ parent, outputDirectory }));
  assert.equal(fs.existsSync(outputDirectory), false);
  const reopened = await require('../scripts/experiments/reopen-immutable-grouping-conversion.cjs').reopen({
    directory: path.join(root, '.extract-runs/qts-ordinary214-grouping0-format-conversion-20261020'),
    receiptSha256: '47e196cb18d59c5e0ae07ea3ecf7b320072101a2cbafe27454857e23770ae6be',
    validatorSnapshot: {
      directory: path.join(root, '.extract-runs/qts-ordinary214-historical-validator-20261020-v2'),
      receiptSha256: '1bdc4fb5516640e93eef4e6a07066441b13af68beae876d7fae74fa0c538dc5e'
    }
  });
  assert.equal(reopened.verification.provider_calls, 0);
  assert.equal(reopened.verification.schema, 'immutable-grouping-conversion-verification/1');
  assert.deepEqual(reopened.conversion.receipt.changes.map(row => row.operation),
    ['REMOVE_DUPLICATE_EDGE_CITATION']);
  assert.equal(reopened.output.decisions.length, 26);
  assert.equal(reopened.output.decisions.filter(row => row.disposition === 'UNRESOLVED').length, 7);
  assert.equal(reopened.output.context_edges.length, 1);
  assert.deepEqual(fs.readFileSync(path.join(parent.directory, 'failure.json')), before);
  assert.equal(fs.existsSync(path.join(parent.directory, 'result.json')), false);
});
