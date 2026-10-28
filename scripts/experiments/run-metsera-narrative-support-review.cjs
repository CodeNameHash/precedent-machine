'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { prepare } = require('./prepare-narrative-support-review.cjs');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { createFileCodexCliResponseJournal } = require('../../lib/storylines/codex-cli-response-journal');
const { recordNarrativeSupportReview, assertNarrativeSupportReview } = require('../../lib/storylines/narrative-support-review');

async function main() {
  assert.equal(process.argv[2], '--approved-one-call-20261018');
  const root = path.resolve(__dirname, '../..');
  const preparation = path.join(root, '.extract-runs/metsera-narrative-support-review-preparation-20261018');
  const execution = JSON.parse(fs.readFileSync(path.join(preparation, 'execution.json')));
  const saved = JSON.parse(fs.readFileSync(path.join(preparation, 'request.json')));
  for (const [file, hash] of Object.entries(execution.code_hashes)) {
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex'), hash, file);
  }
  const { state, request, source_file_hashes } = prepare();
  assert.deepEqual(request, saved.request);
  assert.deepEqual(source_file_hashes, saved.source_file_hashes);
  const before = JSON.stringify(state);
  const options = { ...execution.settings, binaryPath: execution.provider_identity.provider_invocation.binary_path };
  assert.deepEqual(createCodexCliModelProvider(options).describeRequestIdentity(request), execution.provider_identity);
  const directory = path.join(root, '.extract-runs/metsera-narrative-support-review-execution-20261018');
  fs.mkdirSync(directory, { mode: 0o700 });
  const write = (name, value) => fs.writeFileSync(path.join(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  write('authority.json', { approved: true, maximum_calls: 1, retries: 0, request_digest: request.request_digest,
    acceptance: false, publication: false, recorded_at: new Date().toISOString() });
  const provider = createCodexCliModelProvider({ ...options,
    journal: createFileCodexCliResponseJournal({ directory: path.join(directory, 'journal') }) });
  const started = Date.now();
  try {
    const response = await provider.complete(request);
    write('response.json', response);
    assert.equal(provider.liveCallCount, 1);
    const assessment = recordNarrativeSupportReview({ state, request, response, reviewed_at: new Date().toISOString() });
    assertNarrativeSupportReview({ state, assessment });
    assert.equal(JSON.stringify(state), before);
    write('assessment.json', assessment);
    const result = { outcome: assessment.outcome, calls: provider.liveCallCount, retries: 0,
      elapsed_ms: Date.now() - started, usage: response.usage, state_unchanged: true,
      acceptance: false, publication: false };
    write('result.json', result);
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    write('failure.json', { message: error.message, calls: provider.liveCallCount,
      elapsed_ms: Date.now() - started, retries: 0, acceptance: false, publication: false });
    throw error;
  }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
