'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), hash = x => crypto.createHash('sha256').update(x).digest('hex');
const root = path.resolve(__dirname, '../..');
const source = path.join(root, '.extract-runs/kcs-candidate-source-review-20261019');
const destination = path.join(root, '.extract-runs/kcs-candidate-source-review-attempt2-20261019');
const parentFile = path.join(source, 'journal/fe62ac7d87024234c2517f2a43f49657905188158c735764063fba534e2cb955.json');
const save = (file, value) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
async function main() {
  const parent = JSON.parse(fs.readFileSync(parentFile));
  assert.equal(parent.state, 'RECEIVED'); assert.equal(parent.response.final_response_state, 'MISSING');
  assert.equal(parent.response.final_response, null); assert.equal(parent.response.exit_code, 1);
  assert(parent.response.stdout.includes('stream disconnected before completion: Transport error: network error: error decoding response body'));
  const originalHash = hash(fs.readFileSync(path.join(source, 'prepared.json')));
  require(path.join(source, 'runtime/scripts/experiments/run-pilot-candidate-review.cjs')).verify(source, originalHash);
  fs.mkdirSync(destination, { mode: 0o700 });
  for (const name of ['runtime', 'snapshot.json', 'prepared.json']) fs.cpSync(path.join(source, name), path.join(destination, name), { recursive: true });
  fs.mkdirSync(path.join(destination, 'analysis'), { mode: 0o700 });
  const receipt = { schema: 'explicit-audit-replacement-execution/1', execution_id: crypto.randomUUID(), attempt_number: 2,
    predecessor_namespace: source, predecessor_journal: parentFile, predecessor_journal_sha256: hash(fs.readFileSync(parentFile)),
    predecessor_attempt_id: parent.attempt_id, first_attempt_usage: null, first_attempt_cost: null,
    new_namespace: destination, deterministic_journal_ids_are_namespace_scoped: true,
    identical_prepared_sha256: originalHash, expected_request_sha256: parent.request_digest,
    maximum_calls: 1, automatic_retries: 0, acceptance: false, publication: false,
    driver_sha256: hash(fs.readFileSync(__filename)) };
  save(path.join(destination, 'replacement-receipt.json'), receipt);
  const providerModule = require(path.join(destination, 'runtime/lib/storylines/codex-cli-model-provider'));
  const originalFactory = providerModule.createCodexCliTransport;
  let calls = 0;
  providerModule.createCodexCliTransport = (...args) => {
    const transport = originalFactory(...args);
    return async input => {
      assert.equal(calls++, 0); assert.equal(hash(input.stdin), receipt.expected_request_sha256);
      assert.equal(hash(fs.readFileSync(parentFile)), receipt.predecessor_journal_sha256);
      assert(input.args.some(x => x.includes('request_max_retries=0,stream_max_retries=0')));
      save(path.join(destination, 'replacement-request.txt'), input.stdin);
      save(path.join(destination, 'transport-started.json'), { execution_id: receipt.execution_id, request_sha256: hash(input.stdin) });
      return transport(input);
    };
  };
  try {
    const result = await require(path.join(destination, 'runtime/scripts/experiments/run-pilot-candidate-review.cjs')).execute(destination, originalHash);
    save(path.join(destination, 'replacement-result.json'), { ...result, execution_id: receipt.execution_id, calls });
    console.log(JSON.stringify(result));
  } finally { providerModule.createCodexCliTransport = originalFactory; }
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });
