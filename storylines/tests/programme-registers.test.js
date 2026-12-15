const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  W1_BEN_REVIEW_CASE_IDS,
  W1_MECHANICAL_CASE_IDS,
  candidateIdFromW1ScopeManifest,
  validateApprovalRecord,
  validateProgrammeApprovalGates,
  validateW1WorkedExamplesCandidate
} = require('../scripts/validate-programme-registers');

const repositoryRoot = path.resolve(__dirname, '..');
const digest = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(repositoryRoot, relativePath), 'utf8'));

function makeW1CandidateRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w1-candidate-'));
  const candidate = readJson('docs/reports/w1-worked-examples.json');
  for (const relativePath of [
    'docs/core/FEATURES.json',
    ...candidate.prototype_artifacts.map((reference) => reference.path)
  ]) {
    const destination = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(repositoryRoot, relativePath), destination);
  }
  candidate.proof_features_artifact.digest = digest(fs.readFileSync(path.join(root, candidate.proof_features_artifact.path)));
  candidate.prototype_artifacts = candidate.prototype_artifacts.map((reference) => ({
    path: reference.path,
    digest: digest(fs.readFileSync(path.join(root, reference.path)))
  }));
  candidate.proof_feature_statuses = readJson('docs/core/FEATURES.json').features
    .filter((feature) => feature.horizon === 'proof')
    .map(({ id, status }) => ({ id, status }))
    .sort((left, right) => left.id.localeCompare(right.id));
  candidate.candidate_id = candidateIdFromW1ScopeManifest(root, candidate, 'test W1 candidate');
  return { root, candidate };
}

function pendingApproval(candidate, candidateBytes) {
  return {
    schema_version: 1,
    kind: 'ben_approval',
    can_be_satisfied_by_machine: false,
    stage: 'W1_SCOPE',
    candidate_id: candidate.candidate_id,
    candidate_manifest_digest: digest(candidateBytes),
    recorded_at: '2026-09-04T12:00:00Z',
    authority_ref: 'docs/core/DECISIONS.md#w1-scope-and-interface-approval',
    reviewer_id: 'ben-goodchild',
    review_status: 'pending',
    dispositions: W1_BEN_REVIEW_CASE_IDS.map((approval_case_id) => ({
      approval_case_id,
      required: true,
      disposition: 'ben_pending',
      decided_at: null,
      note: null
    })),
    overall_disposition: 'ben_pending'
  };
}

test('W1 reports a stale pending record without accepting or rejecting the new candidate', () => {
  const { root, candidate } = makeW1CandidateRoot();
  const candidateBytes = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
  const approval = pendingApproval(candidate, candidateBytes);
  approval.candidate_id = 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  approval.candidate_manifest_digest = 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const result = validateApprovalRecord(
    approval,
    candidate,
    candidateBytes,
    'W1_SCOPE',
    readJson('docs/core/APPROVAL-RECORD.schema.json'),
    'stale pending W1 approval',
    root
  );
  assert.equal(result.stale, true);
  assert.equal(result.approvalById.size, W1_BEN_REVIEW_CASE_IDS.length);
  assert.match(result.stale_reasons.join(' '), /candidate manifest digest is stale/);
});

test('central approval validation surfaces the live W1 record as pending_stale', () => {
  const result = validateProgrammeApprovalGates(
    repositoryRoot,
    readJson('docs/core/ROADMAP.json'),
    readJson('docs/core/APPROVAL-RECORD.schema.json'),
    readJson('docs/core/AI-EVAL-RECORD.schema.json')
  );
  assert.deepEqual(result, [{
    stage: 'W1_SCOPE',
    approval_path: 'docs/reports/w1-approval-gate.json',
    state: 'pending_stale',
    obsolete_approval_case_ids: ['metsera-real-internal-sign-in-session']
  }]);
});

test('W1 rejects a stale completed approval record', () => {
  const { root, candidate } = makeW1CandidateRoot();
  const candidateBytes = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
  const approval = pendingApproval(candidate, candidateBytes);
  approval.review_status = 'complete';
  approval.overall_disposition = 'ben_approved';
  approval.dispositions = approval.dispositions.map((row) => ({
    ...row,
    disposition: 'ben_approved',
    decided_at: '2026-09-04T12:00:00Z'
  }));
  approval.candidate_manifest_digest = 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  assert.throws(
    () => validateApprovalRecord(approval, candidate, candidateBytes, 'W1_SCOPE', readJson('docs/core/APPROVAL-RECORD.schema.json'), 'stale complete W1 approval', root),
    /candidate manifest digest is stale/
  );
});

test('W1 binds live proof statuses and keeps auth out of Ben review cases', () => {
  const { root, candidate } = makeW1CandidateRoot();
  assert.doesNotThrow(() => validateW1WorkedExamplesCandidate(candidate, 'W1 candidate'));
  assert.deepEqual(W1_MECHANICAL_CASE_IDS, ['metsera-real-internal-sign-in-session']);
  assert.equal(W1_BEN_REVIEW_CASE_IDS.includes('metsera-real-internal-sign-in-session'), false);
  const hostile = structuredClone(candidate);
  hostile.proof_feature_statuses[0].status = 'retired';
  assert.throws(() => candidateIdFromW1ScopeManifest(root, hostile, 'hostile W1 candidate'), /proof_feature_statuses are stale/);
});

test('W1 rejects an extra technical case and binds case content into candidate identity', () => {
  const { root, candidate } = makeW1CandidateRoot();
  const contentChanged = structuredClone(candidate);
  contentChanged.cases[0].approval_question = 'Changed review question.';
  assert.notEqual(
    candidateIdFromW1ScopeManifest(root, contentChanged, 'content-changed W1 candidate'),
    candidate.candidate_id
  );
  const extraCase = structuredClone(candidate.cases[0]);
  extraCase.case_id = 'hostile-extra-case';
  extraCase.approval_case_id = 'hostile-extra-case';
  const hostile = structuredClone(candidate);
  hostile.cases.push(extraCase);
  assert.throws(() => validateW1WorkedExamplesCandidate(hostile, 'extra-case W1 candidate'), /no extra rows/);
});

test('W1 stale-pending migration names only the obsolete mechanical auth row', () => {
  const { root, candidate } = makeW1CandidateRoot();
  const candidateBytes = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
  const approval = pendingApproval(candidate, candidateBytes);
  approval.dispositions.push({
    approval_case_id: 'metsera-real-internal-sign-in-session',
    required: true,
    disposition: 'ben_pending',
    decided_at: null,
    note: null
  });
  approval.candidate_id = 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const result = validateApprovalRecord(
    approval,
    candidate,
    candidateBytes,
    'W1_SCOPE',
    readJson('docs/core/APPROVAL-RECORD.schema.json'),
    'obsolete auth W1 approval',
    root
  );
  assert.deepEqual(result.obsolete_approval_case_ids, ['metsera-real-internal-sign-in-session']);
  const invented = structuredClone(approval);
  invented.dispositions.push({
    approval_case_id: 'invented-case',
    required: true,
    disposition: 'ben_pending',
    decided_at: null,
    note: null
  });
  assert.throws(
    () => validateApprovalRecord(invented, candidate, candidateBytes, 'W1_SCOPE', readJson('docs/core/APPROVAL-RECORD.schema.json'), 'invented stale W1 approval', root),
    /unknown approval_case_id invented-case/
  );
  const changedRequired = structuredClone(approval);
  changedRequired.dispositions[0].required = false;
  assert.throws(
    () => validateApprovalRecord(changedRequired, candidate, candidateBytes, 'W1_SCOPE', readJson('docs/core/APPROVAL-RECORD.schema.json'), 'wrong required stale W1 approval', root),
    /changes required state/
  );
});

test('W1 cannot turn a machine-satisfiable record into a Ben approval', () => {
  const { root, candidate } = makeW1CandidateRoot();
  const candidateBytes = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
  const approval = pendingApproval(candidate, candidateBytes);
  approval.can_be_satisfied_by_machine = true;
  assert.throws(
    () => validateApprovalRecord(approval, candidate, candidateBytes, 'W1_SCOPE', readJson('docs/core/APPROVAL-RECORD.schema.json'), 'machine W1 approval', root),
    /can_be_satisfied_by_machine/
  );
});
