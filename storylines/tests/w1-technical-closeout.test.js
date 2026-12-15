const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  validateApprovalRecord,
  validateW1TechnicalCloseout
} = require('../scripts/validate-programme-registers');

const repositoryRoot = path.resolve(__dirname, '..');
const digest = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const readJson = (root, relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));

function copyFile(root, relativePath) {
  const destination = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(repositoryRoot, relativePath), destination);
}

function copyW1CloseoutFixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w1-closeout-'));
  const candidate = readJson(repositoryRoot, 'docs/reports/w1-worked-examples.json');
  for (const relativePath of [
    'docs/core/APPROVAL-RECORD.schema.json',
    'docs/core/FEATURES.json',
    'docs/core/PROOF-QUALITY-POLICY.json',
    'docs/core/ROADMAP.json',
    'docs/reports/w1-approval-gate.json',
    'docs/reports/w1-technical-closeout.schema.json',
    'docs/reports/w1-worked-examples.json',
    ...candidate.prototype_artifacts.map((reference) => reference.path)
  ]) {
    copyFile(root, relativePath);
  }
  return root;
}

function requiredCaseCounts(candidate, approval) {
  const caseById = new Map(candidate.cases.map((row) => [row.approval_case_id, row]));
  const counts = { approved: 0, rejected: 0, needs_revision: 0, pending: 0 };
  for (const row of approval.dispositions) {
    if (caseById.get(row.approval_case_id)?.approval_required === false) continue;
    if (row.disposition === 'ben_approved') counts.approved += 1;
    else if (row.disposition === 'ben_rejected') counts.rejected += 1;
    else if (row.disposition === 'ben_needs_revision') counts.needs_revision += 1;
    else if (row.disposition === 'ben_pending') counts.pending += 1;
  }
  return counts;
}

function writeW1Closeout(root) {
  const roadmap = readJson(root, 'docs/core/ROADMAP.json');
  const candidateBytes = fs.readFileSync(path.join(root, 'docs/reports/w1-worked-examples.json'));
  const approvalBytes = fs.readFileSync(path.join(root, 'docs/reports/w1-approval-gate.json'));
  const policyBytes = fs.readFileSync(path.join(root, 'docs/core/PROOF-QUALITY-POLICY.json'));
  const candidate = JSON.parse(candidateBytes.toString('utf8'));
  const approval = JSON.parse(approvalBytes.toString('utf8'));
  const approvalSchema = readJson(root, 'docs/core/APPROVAL-RECORD.schema.json');
  const validation = validateApprovalRecord(
    approval,
    candidate,
    candidateBytes,
    'W1_SCOPE',
    approvalSchema,
    'W1 approval',
    root,
    roadmap
  );
  const approvalState = validation.stale
    ? 'pending_stale'
    : approval.review_status === 'pending'
      ? 'pending_current'
      : approval.overall_disposition === 'ben_approved'
        ? 'approved_current'
        : approval.overall_disposition === 'ben_rejected'
          ? 'rejected_current'
          : 'needs_revision_current';
  const proofQualityDecision = roadmap.decision_gates.find((row) => row.id === 'D-PROOF-QUALITY');
  const w1Decision = roadmap.decision_gates.find((row) => row.id === 'D-W1-SCOPE-INTERFACE');
  const w0a = roadmap.workstreams.find((row) => row.id === 'W0A');
  const validationErrors = validation.stale
    ? validation.stale_reasons.map((reason) => `Direct Ben approval input is stale: ${reason}.`)
    : [];
  const closeout = {
    schema_version: 1,
    kind: 'w1_technical_closeout',
    candidate: {
      path: 'docs/reports/w1-worked-examples.json',
      digest: digest(candidateBytes)
    },
    candidate_id: candidate.candidate_id,
    candidate_manifest_digest: digest(candidateBytes),
    approval_input: {
      path: 'docs/reports/w1-approval-gate.json',
      digest: digest(approvalBytes),
      state: approvalState,
      overall_disposition: approval.overall_disposition,
      stale_reasons: validation.stale ? validation.stale_reasons : [],
      required_case_counts: requiredCaseCounts(candidate, approval)
    },
    proof_quality_policy: {
      path: 'docs/core/PROOF-QUALITY-POLICY.json',
      digest: digest(policyBytes),
      decision_status: proofQualityDecision.status,
      policy_status: JSON.parse(policyBytes.toString('utf8')).status
    },
    closure_requirements: {
      w0a_status: w0a.status,
      scope_decision_status: w1Decision.status,
      proof_quality_decision_status: proofQualityDecision.status
    },
    state: approvalState === 'pending_stale' ? 'stale' : approvalState === 'pending_current' ? 'ready_for_ben_approval' : 'blocked',
    verified_at: '2026-09-04T16:30:00Z',
    validator_run: 'node scripts/validate-programme-registers.js',
    closure_blockers: [
      ...(w1Decision.status !== 'approved' ? [`D-W1-SCOPE-INTERFACE remains ${w1Decision.status}.`] : []),
      ...(proofQualityDecision.status !== 'approved' ? [`D-PROOF-QUALITY remains ${proofQualityDecision.status}.`] : [])
    ],
    validation_errors: validationErrors
  };
  fs.writeFileSync(path.join(root, 'docs/reports/w1-technical-closeout.json'), `${JSON.stringify(closeout, null, 2)}\n`);
  return { roadmap, closeout };
}

test('W1 technical closeout reports the live stale pending approval input', () => {
  const root = copyW1CloseoutFixtureRoot();
  const { roadmap } = writeW1Closeout(root);
  const result = validateW1TechnicalCloseout(root, roadmap);
  assert.equal(result.value.state, 'stale');
  assert.equal(result.value.approval_input.state, 'pending_stale');
  assert.deepEqual(result.value.approval_input.required_case_counts, {
    approved: 0,
    rejected: 0,
    needs_revision: 0,
    pending: 16
  });
  assert.match(result.value.validation_errors.join(' '), /candidate manifest digest is stale/);
});

test('W1 technical closeout recalculates to ready_for_ben_approval once the approval input matches the candidate', () => {
  const root = copyW1CloseoutFixtureRoot();
  const candidateBytes = fs.readFileSync(path.join(root, 'docs/reports/w1-worked-examples.json'));
  const candidate = JSON.parse(candidateBytes.toString('utf8'));
  const benReviewCaseIds = new Set(candidate.ben_review_case_ids);
  const approvalPath = path.join(root, 'docs/reports/w1-approval-gate.json');
  const approval = JSON.parse(fs.readFileSync(approvalPath, 'utf8'));
  approval.candidate_id = candidate.candidate_id;
  approval.candidate_manifest_digest = digest(candidateBytes);
  approval.dispositions = approval.dispositions.filter((row) => benReviewCaseIds.has(row.approval_case_id));
  fs.writeFileSync(approvalPath, `${JSON.stringify(approval, null, 2)}\n`);
  const { roadmap } = writeW1Closeout(root);
  const result = validateW1TechnicalCloseout(root, roadmap);
  assert.equal(result.value.state, 'ready_for_ben_approval');
  assert.equal(result.value.approval_input.state, 'pending_current');
  assert.deepEqual(result.value.validation_errors, []);
});

test('W1 technical closeout rejects a claimed ready state when the approval input is still stale', () => {
  const root = copyW1CloseoutFixtureRoot();
  const { roadmap, closeout } = writeW1Closeout(root);
  closeout.state = 'ready_for_ben_approval';
  fs.writeFileSync(path.join(root, 'docs/reports/w1-technical-closeout.json'), `${JSON.stringify(closeout, null, 2)}\n`);
  assert.throws(() => validateW1TechnicalCloseout(root, roadmap), /fails its JSON Schema/);
});
