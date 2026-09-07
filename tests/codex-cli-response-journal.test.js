const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');

function temporaryDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-cli-journal-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

const identity = Object.freeze({ provider: 'codex-cli', model: 'gpt-test', reasoning_effort: 'medium',
  output_contract_digest: 'a'.repeat(64), permission_profile_version: 'storylines-extraction/1.0.0' });

function requestDigest(label) {
  return require('node:crypto').createHash('sha256').update(label).digest('hex');
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function reseal(record) {
  const { record_sha256, ...body } = record;
  return { ...body, record_sha256: require('node:crypto').createHash('sha256')
    .update(JSON.stringify(stable(body))).digest('hex') };
}

test('explicit failed-attempt retry preserves the failed record and reopens without another attempt', t => {
  const directory = temporaryDirectory(t);
  const journal = createFileCodexCliResponseJournal({ directory });
  const input = { request_digest: requestDigest('retry'), provider_invocation: identity };
  const first = journal.prepareAttempt(input);
  journal.recordTransportFailure({ attempt_id: first.attempt_id, failure_code: 'CODEX_CLI_TIMEOUT' });
  const failedFile = path.join(directory, first.attempt_id.split(':')[1] + '.json');
  const failedBytes = fs.readFileSync(failedFile);
  const retry = createFileCodexCliResponseJournal({ directory, retryFailedAttemptId: first.attempt_id });
  const second = retry.prepareAttempt(input);
  assert.equal(second.action, 'EXECUTE');
  assert.notEqual(second.attempt_id, first.attempt_id);
  const record = JSON.parse(fs.readFileSync(path.join(directory, second.attempt_id.split(':')[1] + '.json')));
  assert.equal(record.schema, 'storylines-codex-cli-response-journal/1.1.0');
  assert.equal(record.retry_of_attempt_id, first.attempt_id);
  assert.deepEqual(record.provider_invocation, identity);
  assert.throws(() => retry.prepareAttempt({ ...input,
    provider_invocation: { ...identity, model: 'changed' } }), /INVOCATION_MISMATCH/);
  assert.throws(() => retry.prepareAttempt(input), /ATTEMPT_PENDING/);
  retry.recordReceived({ attempt_id: second.attempt_id, stdout: 'saved retry', exit_code: 0,
    exit_signal: null, exit_classification: null });
  const reopened = createFileCodexCliResponseJournal({ directory, retryFailedAttemptId: first.attempt_id });
  assert.equal(reopened.prepareAttempt(input).action, 'REUSE_RECEIVED');
  assert.equal(reopened.readReceivedAttempt({ ...input, attempt_id: second.attempt_id }).response.stdout, 'saved retry');
  assert.deepEqual(fs.readFileSync(failedFile), failedBytes);
  assert.throws(() => journal.prepareAttempt(input), /TRANSPORT_FAILURE_RETRY_REFUSED/);
  const other = retry.prepareAttempt({ ...input, request_digest: requestDigest('different') });
  const otherRecord = JSON.parse(fs.readFileSync(path.join(directory, other.attempt_id.split(':')[1] + '.json')));
  assert.equal(otherRecord.schema, 'storylines-codex-cli-response-journal/1.0.0');
  assert.equal(Object.hasOwn(otherRecord, 'retry_of_attempt_id'), false);
  const retryFile = path.join(directory, second.attempt_id.split(':')[1] + '.json');
  const retryBytes = fs.readFileSync(retryFile);
  const changedParent = JSON.parse(fs.readFileSync(failedFile));
  changedParent.transport_failure.failure_code = 'tampered';
  fs.writeFileSync(failedFile, JSON.stringify(reseal(changedParent)));
  assert.throws(() => reopened.prepareAttempt(input), /RECORD_INVALID/);
  assert.deepEqual(fs.readFileSync(retryFile), retryBytes);
});

test('explicit retry refuses pending, received, missing and invalid parent selections', t => {
  const directory = temporaryDirectory(t);
  const journal = createFileCodexCliResponseJournal({ directory });
  const input = { request_digest: requestDigest('retry-refusal'), provider_invocation: identity };
  const pending = journal.prepareAttempt(input);
  assert.throws(() => createFileCodexCliResponseJournal({ directory,
    retryFailedAttemptId: pending.attempt_id }), /RETRY_FAILED_ATTEMPT_REQUIRED/);
  journal.recordReceived({ attempt_id: pending.attempt_id, stdout: 'valid', exit_code: 0,
    exit_signal: null, exit_classification: null });
  assert.throws(() => createFileCodexCliResponseJournal({ directory,
    retryFailedAttemptId: pending.attempt_id }), /RETRY_FAILED_ATTEMPT_REQUIRED/);
  assert.throws(() => createFileCodexCliResponseJournal({ directory,
    retryFailedAttemptId: 'codex-cli-attempt:' + '0'.repeat(64) }), /ATTEMPT_UNKNOWN/);
  assert.throws(() => createFileCodexCliResponseJournal({ directory,
    retryFailedAttemptId: '' }), /ATTEMPT_UNKNOWN/);
});

test('journal durably receives a bounded response and reuses only its exact invocation', (t) => {
  const journal = createFileCodexCliResponseJournal({ directory: temporaryDirectory(t), maxResponseBytes: 1024 });
  const prepared = journal.prepareAttempt({ request_digest: requestDigest('one'), provider_invocation: identity });
  assert.equal(prepared.action, 'EXECUTE');
  journal.recordReceived({ attempt_id: prepared.attempt_id, stdout: '{"type":"thread.started"}\n',
    exit_code: 0, exit_signal: null, exit_classification: null });
  journal.recordValidation({ attempt_id: prepared.attempt_id, parser_version: 'parser/1',
    state: 'REFUSED', result_code: 'FINAL_MESSAGE_INVALID' });

  const reopened = createFileCodexCliResponseJournal({ directory: journal.directory, maxResponseBytes: 1024 });
  const reusable = reopened.prepareAttempt({ request_digest: requestDigest('one'), provider_invocation: identity });
  assert.equal(reusable.action, 'REUSE_RECEIVED');
  assert.equal(reusable.response.stdout, '{"type":"thread.started"}\n');
  assert.equal(reusable.response.exit_code, 0);
  assert.deepEqual(reusable.attempt.provider_invocation, identity);
  assert.deepEqual(reusable.attempt.validations, [{ parser_version: 'parser/1', state: 'REFUSED',
    result_code: 'FINAL_MESSAGE_INVALID' }]);
  const received = reopened.readReceivedAttempt({ attempt_id: prepared.attempt_id,
    request_digest: requestDigest('one'), provider_invocation: identity });
  assert.equal(received.provider_invocation_digest,
    crypto.createHash('sha256').update(JSON.stringify(stable(identity))).digest('hex'));
  assert.deepEqual(received.validations, [{ parser_version: 'parser/1', state: 'REFUSED',
    result_code: 'FINAL_MESSAGE_INVALID' }]);
  received.validations[0].state = 'ACCEPTED';
  received.provider_invocation_digest = 'changed';
  const reread = reopened.readReceivedAttempt({ attempt_id: prepared.attempt_id,
    request_digest: requestDigest('one'), provider_invocation: identity });
  assert.deepEqual(reread.validations, [{ parser_version: 'parser/1', state: 'REFUSED',
    result_code: 'FINAL_MESSAGE_INVALID' }]);
  assert.notEqual(reread.provider_invocation_digest, 'changed');
  assert.equal(fs.statSync(journal.directory).mode & 0o777, 0o700);
  for (const name of fs.readdirSync(journal.directory)) {
    assert.equal(fs.statSync(path.join(journal.directory, name)).mode & 0o777, 0o600);
  }
});

test('journal refuses hidden retry after an unresolved or transport-failed attempt', (t) => {
  const journal = createFileCodexCliResponseJournal({ directory: temporaryDirectory(t) });
  const pending = journal.prepareAttempt({ request_digest: requestDigest('pending'), provider_invocation: identity });
  assert.throws(() => journal.prepareAttempt({ request_digest: requestDigest('pending'), provider_invocation: identity }),
    /CODEX_CLI_JOURNAL_ATTEMPT_PENDING/);
  journal.recordTransportFailure({ attempt_id: pending.attempt_id, failure_code: 'CODEX_CLI_TIMEOUT' });
  assert.throws(() => journal.prepareAttempt({ request_digest: requestDigest('pending'), provider_invocation: identity }),
    /CODEX_CLI_JOURNAL_TRANSPORT_FAILURE_RETRY_REFUSED/);
  const changedInvocation = journal.prepareAttempt({ request_digest: requestDigest('pending'),
    provider_invocation: { ...identity, model: 'gpt-deliberately-changed' } });
  assert.equal(changedInvocation.action, 'EXECUTE');
});

test('read-only received lookup verifies exact attempt, request and invocation without a write', (t) => {
  const journal = createFileCodexCliResponseJournal({ directory: temporaryDirectory(t) });
  const digest = requestDigest('read-only');
  const prepared = journal.prepareAttempt({ request_digest: digest, provider_invocation: identity });
  journal.recordReceived({ attempt_id: prepared.attempt_id, stdout: 'saved stdout',
    final_response: 'saved final', final_response_state: 'PRESENT',
    exit_code: 0, exit_signal: null, exit_classification: null });
  const file = path.join(journal.directory, `${prepared.attempt_id.split(':').at(-1)}.json`);
  const before = fs.readFileSync(file);
  const received = journal.readReceivedAttempt({ attempt_id: prepared.attempt_id,
    request_digest: digest, provider_invocation: identity });
  assert.equal(received.response.stdout, 'saved stdout');
  assert.equal(received.response.final_response, 'saved final');
  assert.deepEqual(fs.readFileSync(file), before);
  assert.throws(() => journal.readReceivedAttempt({ attempt_id: prepared.attempt_id,
    request_digest: requestDigest('other'), provider_invocation: identity }),
  /CODEX_CLI_JOURNAL_INVOCATION_MISMATCH/);
  assert.throws(() => journal.readReceivedAttempt({ attempt_id: prepared.attempt_id,
    request_digest: digest, provider_invocation: { ...identity, model: 'changed' } }),
  /CODEX_CLI_JOURNAL_INVOCATION_MISMATCH/);

  const pending = journal.prepareAttempt({ request_digest: requestDigest('still-pending'),
    provider_invocation: identity });
  assert.throws(() => journal.readReceivedAttempt({ attempt_id: pending.attempt_id,
    request_digest: requestDigest('still-pending'), provider_invocation: identity }),
  /CODEX_CLI_JOURNAL_RECEIVED_REQUIRED/);
});

test('journal refuses oversized, changed and tampered received responses', (t) => {
  const journal = createFileCodexCliResponseJournal({ directory: temporaryDirectory(t), maxResponseBytes: 32 });
  const oversized = journal.prepareAttempt({ request_digest: requestDigest('large'), provider_invocation: identity });
  assert.throws(() => journal.recordReceived({ attempt_id: oversized.attempt_id, stdout: 'x'.repeat(33),
    exit_code: 0, exit_signal: null, exit_classification: null }), /CODEX_CLI_JOURNAL_RESPONSE_LIMIT_EXCEEDED/);

  const received = journal.prepareAttempt({ request_digest: requestDigest('tamper'), provider_invocation: identity });
  journal.recordReceived({ attempt_id: received.attempt_id, stdout: 'valid', exit_code: 0,
    exit_signal: null, exit_classification: null });
  const file = `${received.attempt_id.split(':').at(-1)}.json`;
  const stored = JSON.parse(fs.readFileSync(path.join(journal.directory, file), 'utf8'));
  stored.response.stdout = 'changed';
  fs.writeFileSync(path.join(journal.directory, file), `${JSON.stringify(stored)}\n`, { mode: 0o600 });
  assert.throws(() => journal.prepareAttempt({ request_digest: requestDigest('tamper'), provider_invocation: identity }),
    /CODEX_CLI_JOURNAL_(RECORD|RESPONSE)_TAMPERED/);
  assert.throws(() => journal.recordReceived({ attempt_id: 'missing', stdout: 'valid', exit_code: 0,
    exit_signal: null, exit_classification: null }), /CODEX_CLI_JOURNAL_ATTEMPT_UNKNOWN/);
});

test('journal refuses unsafe saved classifications even when the record checksum is recomputed', (t) => {
  const journal = createFileCodexCliResponseJournal({ directory: temporaryDirectory(t) });
  const prepared = journal.prepareAttempt({ request_digest: requestDigest('unsafe-classification'),
    provider_invocation: identity });
  journal.recordReceived({ attempt_id: prepared.attempt_id, stdout: 'valid', exit_code: null,
    exit_signal: 'SIGTERM', exit_classification: 'CODEX_CLI_NONZERO_EXIT:UNCLASSIFIED' });
  const file = path.join(journal.directory, `${prepared.attempt_id.split(':').at(-1)}.json`);
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  stored.response.exit_signal = 'unsafe signal text';
  stored.response.exit_classification = 'unsafe classification text';
  fs.writeFileSync(file, `${JSON.stringify(reseal(stored))}\n`, { mode: 0o600 });
  assert.throws(() => journal.prepareAttempt({ request_digest: requestDigest('unsafe-classification'),
    provider_invocation: identity }), /CODEX_CLI_JOURNAL_RESPONSE_TAMPERED/);
});

test('journal refuses a linked attempt record', (t) => {
  const journal = createFileCodexCliResponseJournal({ directory: temporaryDirectory(t) });
  const prepared = journal.prepareAttempt({ request_digest: requestDigest('linked-record'),
    provider_invocation: identity });
  journal.recordReceived({ attempt_id: prepared.attempt_id, stdout: 'valid', exit_code: 0,
    exit_signal: null, exit_classification: null });
  const record = path.join(journal.directory, `${prepared.attempt_id.split(':').at(-1)}.json`);
  const target = path.join(journal.directory, 'other.json');
  fs.writeFileSync(target, '{}', { mode: 0o600 });
  fs.unlinkSync(record);
  fs.symlinkSync(target, record);
  assert.throws(() => journal.prepareAttempt({ request_digest: requestDigest('linked-record'),
    provider_invocation: identity }), /CODEX_CLI_JOURNAL_RECORD_UNSAFE/);
});

test('journal refuses broad, linked or non-private directories without changing permissions', (t) => {
  assert.throws(() => createFileCodexCliResponseJournal({ directory: os.homedir() }),
    /CODEX_CLI_JOURNAL_DIRECTORY_SCOPE_REFUSED/);
  const parent = temporaryDirectory(t);
  const publicDirectory = path.join(parent, 'public-journal');
  fs.mkdirSync(publicDirectory, { mode: 0o755 });
  assert.throws(() => createFileCodexCliResponseJournal({ directory: publicDirectory }),
    /CODEX_CLI_JOURNAL_DIRECTORY_UNSAFE/);
  assert.equal(fs.statSync(publicDirectory).mode & 0o777, 0o755);
  const privateDirectory = path.join(parent, 'private-journal');
  fs.mkdirSync(privateDirectory, { mode: 0o700 });
  const linkedDirectory = path.join(parent, 'linked-journal');
  fs.symlinkSync(privateDirectory, linkedDirectory);
  assert.throws(() => createFileCodexCliResponseJournal({ directory: linkedDirectory }),
    /CODEX_CLI_JOURNAL_DIRECTORY_UNSAFE/);
});
