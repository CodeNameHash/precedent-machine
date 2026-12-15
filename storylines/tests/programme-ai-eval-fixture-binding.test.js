const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  validateAiEvaluationRecord
} = require('../scripts/validate-programme-registers');

const rootDir = path.resolve(__dirname, '..');

function readAiEvalSchema() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'docs/core/AI-EVAL-RECORD.schema.json'), 'utf8'));
}

function sha256Fixture(bytes) {
  return `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
}

function validAiEvaluationFixture() {
  const digest = `sha256:${'a'.repeat(64)}`;
  return {
    schema_version: 1,
    kind: 'ai_evaluation',
    can_satisfy_approval: false,
    eval_id: 'eval-test-1',
    candidate_id: digest,
    workstream_id: 'W8',
    feature_id: null,
    created_at: '2026-09-03T12:00:00Z',
    provider: 'test-provider',
    model: 'test-model',
    prompt_digest: digest,
    rubric_digest: digest,
    input_digest: digest,
    output_digest: digest,
    raw_receipt_digest: digest,
    evaluator_commit: 'a'.repeat(40),
    response_fixture_path: 'fixtures/ai-response.json',
    replay_hashes: [digest, digest],
    result: 'pass'
  };
}

function writeFixtureTree() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-eval-root-'));
  const fixtureDir = path.join(tempRoot, 'fixtures');
  fs.mkdirSync(fixtureDir, { recursive: true });
  const fixtureBytes = Buffer.from('{"provider_response_id":"resp_123","output":"ok"}\n');
  fs.writeFileSync(path.join(fixtureDir, 'ai-response.json'), fixtureBytes);
  return { tempRoot, fixtureBytes };
}

test('AI evaluation accepts a valid raw receipt fixture binding', () => {
  const { tempRoot, fixtureBytes } = writeFixtureTree();
  const record = validAiEvaluationFixture();
  record.raw_receipt_digest = sha256Fixture(fixtureBytes);

  assert.doesNotThrow(() => validateAiEvaluationRecord(record, readAiEvalSchema(), 'AI evaluation', tempRoot));
});

test('AI evaluation rejects a missing response fixture file', () => {
  const { tempRoot, fixtureBytes } = writeFixtureTree();
  const record = validAiEvaluationFixture();
  record.raw_receipt_digest = sha256Fixture(fixtureBytes);
  record.response_fixture_path = 'fixtures/missing.json';

  assert.throws(
    () => validateAiEvaluationRecord(record, readAiEvalSchema(), 'AI evaluation', tempRoot),
    /ENOENT|response_fixture_path/
  );
});

test('AI evaluation rejects an absolute response fixture path', () => {
  const { tempRoot } = writeFixtureTree();
  const record = validAiEvaluationFixture();
  record.response_fixture_path = '/tmp/ai-response.json';

  assert.throws(
    () => validateAiEvaluationRecord(record, readAiEvalSchema(), 'AI evaluation', tempRoot),
    /response_fixture_path must be relative to the repository/
  );
});

test('AI evaluation rejects a traversal response fixture path', () => {
  const { tempRoot } = writeFixtureTree();
  const record = validAiEvaluationFixture();
  record.response_fixture_path = '../outside.json';

  assert.throws(
    () => validateAiEvaluationRecord(record, readAiEvalSchema(), 'AI evaluation', tempRoot),
    /response_fixture_path escapes or is not a normal repository path/
  );
});

test('AI evaluation rejects a response fixture path that uses an escaping symlink', () => {
  const { tempRoot, fixtureBytes } = writeFixtureTree();
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-eval-outside-'));
  const outsidePath = path.join(outsideDir, 'outside.json');
  fs.writeFileSync(outsidePath, fixtureBytes);
  fs.symlinkSync(outsidePath, path.join(tempRoot, 'fixtures', 'link.json'));
  const record = validAiEvaluationFixture();
  record.raw_receipt_digest = sha256Fixture(fixtureBytes);
  record.response_fixture_path = 'fixtures/link.json';

  assert.throws(
    () => validateAiEvaluationRecord(record, readAiEvalSchema(), 'AI evaluation', tempRoot),
    /response_fixture_path must not use a symbolic link/
  );
});

test('AI evaluation rejects a stale raw receipt digest', () => {
  const { tempRoot, fixtureBytes } = writeFixtureTree();
  const record = validAiEvaluationFixture();
  record.raw_receipt_digest = sha256Fixture(Buffer.concat([fixtureBytes, Buffer.from('stale')]));

  assert.throws(
    () => validateAiEvaluationRecord(record, readAiEvalSchema(), 'AI evaluation', tempRoot),
    /raw_receipt_digest must match response_fixture_path bytes/
  );
});
