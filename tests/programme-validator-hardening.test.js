const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  validateExpectedDocumentRuleSemantics,
  validateHighConsequenceJit,
  validateEarlyPmHandoffState,
  validatePushedRepairBranch,
  validateRecoveryRefCoverage,
  readReferencedArtifactAtCommit,
  normalizeProofCorpusReviewRows,
  validateFeatures,
  validatePmHandoffReceipt,
  validatePlainEnglishDescription,
  validateRoadmapDescriptionPolicy,
  validateRoadmap
} = require('../scripts/validate-programme-registers');

const digest = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;

function clonePmReceiptToAlternateSnapshot(rootDir, milestoneId, alternateTip) {
  const receiptPath = path.join(rootDir, `docs/reports/pm-handoff-receipts/${milestoneId}.json`);
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  const originalSnapshotRoot = receipt.protocol.path.match(/^(docs\/reports\/pm-handoff-receipts\/snapshot-[0-9a-f]{40})\//)[1];
  const alternateSnapshotRoot = `docs/reports/pm-handoff-receipts/snapshot-${alternateTip}`;
  const rewriteRef = (reference) => {
    const nextPath = reference.path.replace(originalSnapshotRoot, alternateSnapshotRoot);
    fs.mkdirSync(path.dirname(path.join(rootDir, nextPath)), { recursive: true });
    fs.copyFileSync(path.join(rootDir, reference.path), path.join(rootDir, nextPath));
    reference.path = nextPath;
  };
  for (const reference of [receipt.protocol, receipt.pins, receipt.message, receipt.live_capture.verifier_output, receipt.offline_replay.verifier_output]) {
    rewriteRef(reference);
  }
  for (const row of receipt.live_capture.command_evidence) {
    rewriteRef(row.stdout);
    rewriteRef(row.stderr);
  }
  receipt.live_capture.fetched_tip_commit_sha = alternateTip;
  receipt.live_capture.commit_object_id = alternateTip;
  receipt.offline_replay.observed_remote_tip_commit_sha = alternateTip;
  const revParseRow = receipt.live_capture.command_evidence.find((row) => row.command === 'git rev-parse origin/coord/deal-terms');
  const lsTreeRow = receipt.live_capture.command_evidence.find((row) => row.command.startsWith('git ls-tree -r '));
  const revParseBytes = Buffer.from(`${alternateTip}\n`);
  fs.writeFileSync(path.join(rootDir, revParseRow.stdout.path), revParseBytes);
  revParseRow.stdout.digest = digest(revParseBytes);
  lsTreeRow.command = lsTreeRow.command.replace(/[0-9a-f]{40}/, alternateTip);
  const liveOutputPath = path.join(rootDir, receipt.live_capture.verifier_output.path);
  const liveOutput = JSON.parse(fs.readFileSync(liveOutputPath, 'utf8'));
  liveOutput.fetched_tip_commit_sha = alternateTip;
  fs.writeFileSync(liveOutputPath, `${JSON.stringify(liveOutput, null, 2)}\n`);
  receipt.live_capture.verifier_output.digest = digest(fs.readFileSync(liveOutputPath));
  const replayOutputPath = path.join(rootDir, receipt.offline_replay.verifier_output.path);
  const replayOutput = JSON.parse(fs.readFileSync(replayOutputPath, 'utf8'));
  replayOutput.observed_remote_tip_commit_sha = alternateTip;
  fs.writeFileSync(replayOutputPath, `${JSON.stringify(replayOutput, null, 2)}\n`);
  receipt.offline_replay.verifier_output.digest = digest(fs.readFileSync(replayOutputPath));
  fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
}

function appendHostilePmCommandRow(rootDir, receipt, milestoneId, command, stdoutText = 'hostile stdout\n', stderrText = '') {
  const snapshotRoot = receipt.protocol.path.match(/^(docs\/reports\/pm-handoff-receipts\/snapshot-[0-9a-f]{40})\//)[1];
  const stem = `hostile-${receipt.live_capture.command_evidence.length + 1}`;
  const stdoutPath = `${snapshotRoot}/command-logs/${milestoneId}/${stem}.stdout.log`;
  const stderrPath = `${snapshotRoot}/command-logs/${milestoneId}/${stem}.stderr.log`;
  const stdoutBytes = Buffer.from(stdoutText);
  const stderrBytes = Buffer.from(stderrText);
  fs.writeFileSync(path.join(rootDir, stdoutPath), stdoutBytes);
  fs.writeFileSync(path.join(rootDir, stderrPath), stderrBytes);
  receipt.live_capture.command_evidence.push({
    command,
    exit_code: 0,
    stdout: { path: stdoutPath, digest: digest(stdoutBytes) },
    stderr: { path: stderrPath, digest: digest(stderrBytes) }
  });
}

test('high-consequence verification requires the exact configured command and explicit metadata', () => {
  const row = { id: 'W2-8', status: 'not_started' };
  const taskById = new Map([['W2R', { id: 'W2R', status: 'not_started' }]]);
  const brief = {
    owner: 'implementation owner',
    review_state: 'checked',
    acceptance_commands: ['node scripts/validate-shared-contracts.js contracts/shared/v1/examples'],
    high_consequence_verifier: {
      verifier_owner: 'independent verifier',
      task_id: 'W2R',
      exact_check: 'node scripts/validate-shared-contracts.js contracts/shared/v1/examples',
      hostile_fixture: 'tests/fixtures/contracts/shared-v1/hostile-missing-provenance.json'
    }
  };
  assert.doesNotThrow(() => validateHighConsequenceJit(row, brief, taskById));
  assert.throws(
    () => validateHighConsequenceJit(row, { ...brief, acceptance_commands: ['echo W2-8 hostile fixture'] }, taskById),
    /does not run its exact verifier check/
  );
  assert.throws(() => validateHighConsequenceJit(row, { ...brief, high_consequence_verifier: undefined }, taskById), /lacks verifier metadata/);
});

test('W0A recovery coverage rejects omitted and extra audit-time refs', () => {
  assert.doesNotThrow(() => validateRecoveryRefCoverage(new Map([['refs/a', 'a'.repeat(40)]]), new Map([['refs/a', 'a'.repeat(40)]])));
  assert.throws(() => validateRecoveryRefCoverage(new Map([['refs/a', 'a'.repeat(40)]]), new Map([['refs/a', 'a'.repeat(40)], ['refs/b', 'b'.repeat(40)]])), /must equal the exact audit-time command refs/);
  assert.throws(() => validateRecoveryRefCoverage(new Map([['refs/a', 'b'.repeat(40)]]), new Map([['refs/a', 'a'.repeat(40)]])), /exact audit-time ref value/);
});

test('W6I rule semantics require evidence, typed gaps and supersession', () => {
  const valid = {
    requirement_state: 'required',
    requirement_key: 'agreement',
    jurisdiction: 'US',
    approval_type: 'filing',
    requirement_basis: 'governed rule',
    requirement_state_values: ['required', 'not_required', 'requires_legal_decision'],
    evidence_requirements: { primary_source_roles: ['primary'], minimum_evidence: 'digest-bound bytes' },
    gap_semantics: { allowed_states: ['reviewed_still_absent'], requires_review: true },
    supersession_semantics: { mode: 'version_chain', requires_successor: true }
  };
  assert.doesNotThrow(() => validateExpectedDocumentRuleSemantics(valid, valid.requirement_state_values, 'rule'));
  assert.throws(() => validateExpectedDocumentRuleSemantics({ ...valid, evidence_requirements: undefined }, valid.requirement_state_values, 'rule'), /lacks evidence_requirements/);
  assert.throws(() => validateExpectedDocumentRuleSemantics({ ...valid, gap_semantics: undefined }, valid.requirement_state_values, 'rule'), /lacks gap_semantics/);
  assert.throws(() => validateExpectedDocumentRuleSemantics({ ...valid, supersession_semantics: undefined }, valid.requirement_state_values, 'rule'), /lacks supersession_semantics/);
});

test('exact-50 review requires an admitted or replacement source for every member', () => {
  const gapOnlyManifest = new Map([['deal-1', { sources: [{ sourceId: 'src-1', closureState: 'reviewed_terminal_gap', admitted: false }] }]]);
  const row = {
    transaction_id: 'deal-1',
    opened_and_checked: true,
    first_reviewer_id: 'reviewer-a',
    second_review: { reviewer_id: 'reviewer-b' },
    expected_roles: [{ expected_role: 'primary', coverage_state: 'reviewed_gap', gap_state: 'reviewed_still_absent' }]
  };
  assert.throws(() => normalizeProofCorpusReviewRows({ rows: [row] }, 'review', gapOnlyManifest), /no admitted or replacement source outcome/);
});

test('locked-commit artefact reads use committed bytes, not live working-tree bytes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'programme-lock-'));
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'proof.txt'), 'candidate bytes\n');
  const git = (args) => childProcess.execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test']);
  git(['add', 'docs/proof.txt']);
  git(['commit', '--quiet', '-m', 'candidate']);
  const commit = git(['rev-parse', 'HEAD']);
  const reference = { path: 'docs/proof.txt', digest: digest(Buffer.from('candidate bytes\n')) };
  fs.writeFileSync(path.join(root, 'docs', 'proof.txt'), 'attestation mutation\n');
  assert.equal(readReferencedArtifactAtCommit(root, commit, reference, 'proof').bytes.toString(), 'candidate bytes\n');
  assert.throws(() => readReferencedArtifactAtCommit(root, commit, { ...reference, digest: digest(Buffer.from('attestation mutation\n')) }, 'proof'), /digest is stale at locked_commit/);
});

test('W2R rejects a local-only repair branch', () => {
  assert.throws(() => validatePushedRepairBranch(process.cwd(), 'codex/local-repair', 'a'.repeat(40), 'finding F-1'), /pushed remote branch reference/);
});

test('future-unassigned features cannot name an assigned local producer', () => {
  const features = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs/core/FEATURES.json'), 'utf8'));
  const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs/core/FEATURES.schema.json'), 'utf8'));
  const roadmap = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs/core/ROADMAP.json'), 'utf8'));
  const workstreamIds = new Set(roadmap.workstreams.flatMap((row) => [row.id, ...(row.children || []).map((child) => child.id)]));
  const hostile = JSON.parse(JSON.stringify(features));
  const feature = hostile.features.find((row) => row.id === 'FUT-001');
  feature.producer = 'W0A assigned local producer';
  assert.throws(() => validateFeatures(hostile, workstreamIds, schema, new Set(['W0A'])), /future-unassigned feature names assigned local producer W0A/);
});

test('roadmap descriptions are plain, bounded, and single-sentence', () => {
  assert.doesNotThrow(() => validatePlainEnglishDescription('Shows the work result and why it matters.', 'W1'));
  assert.throws(() => validatePlainEnglishDescription('', 'W1'), /must be non-empty/);
  assert.throws(() => validatePlainEnglishDescription('Reads docs/core/ROADMAP.schema.json.', 'W1'), /implementation jargon/);
  assert.throws(() => validatePlainEnglishDescription('W15 owns the drafting work.', 'W1'), /raw task ID/);
  assert.throws(() => validatePlainEnglishDescription('Explains one result. Lists another result.', 'W1'), /one sentence/);
  assert.throws(() => validatePlainEnglishDescription(`${'x'.repeat(240)}.`, 'W1'), /too long/);
});

test('external Deal Terms rows are exempt from the internal description requirement', () => {
  const root = path.join(__dirname, '..');
  const roadmap = JSON.parse(fs.readFileSync(path.join(root, 'docs/core/ROADMAP.json'), 'utf8'));
  for (const row of roadmap.workstreams) {
    if (row.work_type === 'internal') row.plain_english_description = 'Explains the work and its result.';
    else delete row.plain_english_description;
    for (const child of row.children || []) child.plain_english_description = 'Explains the work and its result.';
  }
  assert.doesNotThrow(() => validateRoadmapDescriptionPolicy(roadmap));
  const internal = roadmap.workstreams.find((row) => row.work_type === 'internal');
  delete internal.plain_english_description;
  assert.throws(() => validateRoadmapDescriptionPolicy(roadmap), /plain_english_description must be non-empty/);
});

test('W0P complete requires the full four-record PM snapshot chain', () => {
  const root = path.join(__dirname, '..');
  const roadmap = JSON.parse(fs.readFileSync(path.join(root, 'docs/core/ROADMAP.json'), 'utf8'));
  for (const id of ['DA-C1', 'DA-C2', 'DA-C3', 'DA-A0008', 'W0P']) {
    roadmap.workstreams.find((item) => item.id === id).status = 'complete';
  }
  assert.doesNotThrow(() => validateEarlyPmHandoffState(root, roadmap));
  roadmap.workstreams.find((item) => item.id === 'DA-C2').status = 'external';
  assert.throws(() => validateEarlyPmHandoffState(root, roadmap), /W0P cannot complete before DA-C2 is complete/);
});

test('W0P complete rejects a mixed-tip PM snapshot even if one receipt stays internally consistent', () => {
  const root = path.join(__dirname, '..');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handoff-validator-'));
  fs.mkdirSync(path.join(tempRoot, 'docs/reports'), { recursive: true });
  fs.cpSync(path.join(root, 'docs/reports/pm-handoff-receipt.schema.json'), path.join(tempRoot, 'docs/reports/pm-handoff-receipt.schema.json'));
  fs.cpSync(path.join(root, 'docs/reports/pm-handoff-receipts'), path.join(tempRoot, 'docs/reports/pm-handoff-receipts'), { recursive: true });
  const alternateTip = 'cccccccccccccccccccccccccccccccccccccccc';
  clonePmReceiptToAlternateSnapshot(tempRoot, 'DA-C2', alternateTip);
  assert.doesNotThrow(() => validatePmHandoffReceipt(tempRoot, 'DA-C2', { external_ref: 'Precedent Machine A-0006', message_id: 'A-0006', classification: 'contract_delivery' }));
  const roadmap = JSON.parse(fs.readFileSync(path.join(root, 'docs/core/ROADMAP.json'), 'utf8'));
  for (const id of ['DA-C1', 'DA-C2', 'DA-C3', 'DA-A0008', 'W0P']) {
    roadmap.workstreams.find((item) => item.id === id).status = 'complete';
  }
  assert.throws(() => validateEarlyPmHandoffState(tempRoot, roadmap), /one exact fetched tip snapshot/);
});

test('central PM validator rejects non-exact rev-parse stdout', () => {
  const root = path.join(__dirname, '..');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handoff-central-revparse-'));
  fs.mkdirSync(path.join(tempRoot, 'docs/reports'), { recursive: true });
  fs.cpSync(path.join(root, 'docs/reports/pm-handoff-receipt.schema.json'), path.join(tempRoot, 'docs/reports/pm-handoff-receipt.schema.json'));
  fs.cpSync(path.join(root, 'docs/reports/pm-handoff-receipts'), path.join(tempRoot, 'docs/reports/pm-handoff-receipts'), { recursive: true });
  const receiptPath = path.join(tempRoot, 'docs/reports/pm-handoff-receipts/DA-C3.json');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  const revParse = receipt.live_capture.command_evidence.find((row) => row.command === 'git rev-parse origin/coord/deal-terms');
  const stdoutBytes = Buffer.from(`${receipt.live_capture.fetched_tip_commit_sha}\nextra\n`);
  fs.writeFileSync(path.join(tempRoot, revParse.stdout.path), stdoutBytes);
  revParse.stdout.digest = digest(stdoutBytes);
  fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  assert.throws(
    () => validatePmHandoffReceipt(tempRoot, 'DA-C3', { external_ref: 'Precedent Machine A-0007', message_id: 'A-0007', classification: 'contract_delivery' }),
    /rev-parse stdout does not match fetched_tip_commit_sha/
  );
});

test('central PM validator rejects extra live commands', () => {
  const root = path.join(__dirname, '..');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handoff-central-extra-'));
  fs.mkdirSync(path.join(tempRoot, 'docs/reports'), { recursive: true });
  fs.cpSync(path.join(root, 'docs/reports/pm-handoff-receipt.schema.json'), path.join(tempRoot, 'docs/reports/pm-handoff-receipt.schema.json'));
  fs.cpSync(path.join(root, 'docs/reports/pm-handoff-receipts'), path.join(tempRoot, 'docs/reports/pm-handoff-receipts'), { recursive: true });
  const receiptPath = path.join(tempRoot, 'docs/reports/pm-handoff-receipts/DA-C2.json');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  appendHostilePmCommandRow(tempRoot, receipt, 'DA-C2', 'git status --short');
  fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  assert.throws(
    () => validatePmHandoffReceipt(tempRoot, 'DA-C2', { external_ref: 'Precedent Machine A-0006', message_id: 'A-0006', classification: 'contract_delivery' }),
    /exactly six command-evidence rows|command set is wrong/
  );
});
