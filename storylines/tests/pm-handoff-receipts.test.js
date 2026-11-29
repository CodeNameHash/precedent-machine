const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  ROOT,
  RULES,
  decodeCentralReplayBytes,
  encodeCentralReplayBytes,
  gitBlobOid,
  receiptPathFor,
  sha256Digest,
  sha256Hex,
  discoverMessagePath,
  verifyAll,
  verifyReceipt,
  writeBytes
} = require('../scripts/verify-pm-handoff-receipts.js');

function makeFixtureRoot() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handoff-receipts-'));
  fs.mkdirSync(path.join(tempRoot, 'docs/reports'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'docs/reports/pm-handoff-receipt.schema.json'), path.join(tempRoot, 'docs/reports/pm-handoff-receipt.schema.json'));
  fs.cpSync(path.join(ROOT, 'docs/reports/pm-handoff-receipts'), path.join(tempRoot, 'docs/reports/pm-handoff-receipts'), { recursive: true });
  return tempRoot;
}

function readJson(rootDir, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(rootDir, relativePath), 'utf8'));
}

function writeJson(rootDir, relativePath, value) {
  fs.writeFileSync(path.join(rootDir, relativePath), `${JSON.stringify(value, null, 2)}\n`);
}

function appendHostileCommandRow(rootDir, receipt, milestoneId, command, stdoutText = 'hostile stdout\n', stderrText = '') {
  const snapshotRoot = receipt.protocol.path.match(/^(docs\/reports\/pm-handoff-receipts\/snapshot-[0-9a-f]{40})\//)[1];
  const stem = `hostile-${receipt.live_capture.command_evidence.length + 1}`;
  const stdoutBytes = Buffer.from(stdoutText);
  const stderrBytes = Buffer.from(stderrText);
  receipt.live_capture.command_evidence.push({
    command,
    exit_code: 0,
    stdout: writeBytes(rootDir, `${snapshotRoot}/command-logs/${milestoneId}/${stem}.stdout.log`, stdoutBytes),
    stderr: writeBytes(rootDir, `${snapshotRoot}/command-logs/${milestoneId}/${stem}.stderr.log`, stderrBytes)
  });
}

function receiptFor(rootDir, milestoneId) {
  return readJson(rootDir, receiptPathFor(milestoneId));
}

function cloneReceiptToAlternateSnapshot(rootDir, milestoneId, alternateTip) {
  const receipt = receiptFor(rootDir, milestoneId);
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
  revParseRow.stdout.digest = sha256Digest(revParseBytes);
  lsTreeRow.command = lsTreeRow.command.replace(/[0-9a-f]{40}/, alternateTip);
  const liveOutput = readJson(rootDir, receipt.live_capture.verifier_output.path);
  liveOutput.fetched_tip_commit_sha = alternateTip;
  writeJson(rootDir, receipt.live_capture.verifier_output.path, liveOutput);
  receipt.live_capture.verifier_output.digest = sha256Digest(fs.readFileSync(path.join(rootDir, receipt.live_capture.verifier_output.path)));
  const offlineOutput = readJson(rootDir, receipt.offline_replay.verifier_output.path);
  offlineOutput.observed_remote_tip_commit_sha = alternateTip;
  writeJson(rootDir, receipt.offline_replay.verifier_output.path, offlineOutput);
  receipt.offline_replay.verifier_output.digest = sha256Digest(fs.readFileSync(path.join(rootDir, receipt.offline_replay.verifier_output.path)));
  writeJson(rootDir, receiptPathFor(milestoneId), receipt);
  return receipt;
}

test('captured PM handoff receipts verify', () => {
  assert.doesNotThrow(() => verifyAll(ROOT));
});

test('captured PM handoff receipts cover the full four-record milestone set', () => {
  assert.deepEqual(Object.keys(RULES).sort(), ['DA-A0008', 'DA-C1', 'DA-C2', 'DA-C3']);
});

test('A-0008 replay-safe cat-file stdout decodes back to the exact copied bytes', () => {
  const receipt = receiptFor(ROOT, 'DA-A0008');
  const catFileRow = receipt.live_capture.command_evidence.find((row) => row.command === `git cat-file blob ${receipt.message.blob_oid}`);
  const loggedBytes = fs.readFileSync(path.join(ROOT, catFileRow.stdout.path));
  const copiedBytes = fs.readFileSync(path.join(ROOT, receipt.message.path));
  assert.notDeepEqual(loggedBytes, copiedBytes);
  assert.deepEqual(decodeCentralReplayBytes(loggedBytes), copiedBytes);
  assert.deepEqual(encodeCentralReplayBytes(copiedBytes), loggedBytes);
});

test('schema rejects wrong DA-A0008 classification', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-A0008');
  receipt.classification = 'contract_delivery';
  writeJson(rootDir, receiptPathFor('DA-A0008'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-A0008', RULES['DA-A0008']), /schema errors|classification/);
});

test('schema rejects wrong DA-C2 message binding', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C2');
  receipt.message.id = 'A-0007';
  writeJson(rootDir, receiptPathFor('DA-C2'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C2', RULES['DA-C2']), /schema errors|message ID is wrong/);
});

test('schema rejects an A-00060 source path for DA-C2', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C2');
  receipt.message.source_path = 'docs/codex-program/handoffs/deal-terms/outbox/A-00060-hostile.md';
  receipt.message.tree_path = receipt.message.source_path;
  writeJson(rootDir, receiptPathFor('DA-C2'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C2', RULES['DA-C2']), /schema errors|exact A-0006 basename rule|source_path/);
});

test('capture discovery does not match A-00060 when A-0006 is requested', () => {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handoff-discovery-'));
  fs.mkdirSync(path.join(repoDir, 'docs/codex-program/handoffs/deal-terms/outbox'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'docs/codex-program/handoffs/deal-terms/outbox/A-00060-hostile.md'), 'hostile\n');
  childProcess.execFileSync('git', ['init', '-q'], { cwd: repoDir });
  childProcess.execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir });
  childProcess.execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
  childProcess.execFileSync('git', ['add', '.'], { cwd: repoDir });
  childProcess.execFileSync('git', ['commit', '--quiet', '-m', 'fixture'], { cwd: repoDir });
  const tip = childProcess.execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim();
  assert.throws(() => discoverMessagePath(repoDir, tip, 'A-0006'), /A-0006 must resolve to exactly one outbox file/);
});

test('verifier rejects changed fetched tip evidence even with fresh digests', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C3');
  const revParse = receipt.live_capture.command_evidence.find((row) => row.command === 'git rev-parse origin/coord/deal-terms');
  const newStdout = Buffer.from('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n');
  const stdoutPath = path.join(rootDir, revParse.stdout.path);
  fs.writeFileSync(stdoutPath, newStdout);
  revParse.stdout.digest = sha256Digest(newStdout);
  writeJson(rootDir, receiptPathFor('DA-C3'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C3', RULES['DA-C3']), /rev-parse stdout does not match fetched_tip_commit_sha/);
});

test('verifier rejects non-exact rev-parse stdout even when it contains the fetched tip', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C3');
  const revParse = receipt.live_capture.command_evidence.find((row) => row.command === 'git rev-parse origin/coord/deal-terms');
  const newStdout = Buffer.from(`${receipt.live_capture.fetched_tip_commit_sha}\nextra\n`);
  fs.writeFileSync(path.join(rootDir, revParse.stdout.path), newStdout);
  revParse.stdout.digest = sha256Digest(newStdout);
  writeJson(rootDir, receiptPathFor('DA-C3'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C3', RULES['DA-C3']), /rev-parse stdout does not match fetched_tip_commit_sha/);
});

test('verifier rejects an evil fetch command string', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C3');
  const fetchRow = receipt.live_capture.command_evidence.find((row) => row.command === 'git fetch origin coord/deal-terms');
  fetchRow.command = 'git fetch origin coord/deal-terms --tags';
  writeJson(rootDir, receiptPathFor('DA-C3'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C3', RULES['DA-C3']), /live capture command set is wrong/);
});

test('verifier rejects a wrong ls-tree command string', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C2');
  const lsTreeRow = receipt.live_capture.command_evidence.find((row) => row.command.startsWith('git ls-tree -r '));
  lsTreeRow.command = `git ls-tree -r ${receipt.live_capture.fetched_tip_commit_sha} -- docs/codex-program/handoffs/deal-terms/PROTOCOL.md docs/codex-program/handoffs/deal-terms/PINS.md docs/codex-program/handoffs/deal-terms/outbox/A-00060-hostile.md`;
  writeJson(rootDir, receiptPathFor('DA-C2'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C2', RULES['DA-C2']), /live capture command set is wrong/);
});

test('verifier rejects extra live commands', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C2');
  appendHostileCommandRow(rootDir, receipt, 'DA-C2', 'git status --short');
  writeJson(rootDir, receiptPathFor('DA-C2'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C2', RULES['DA-C2']), /must NOT have more than 6 items|exactly six command-evidence rows|command set is wrong/);
});

test('verifier rejects missing stderr log', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C3');
  const fetchRow = receipt.live_capture.command_evidence.find((row) => row.command === 'git fetch origin coord/deal-terms');
  fs.unlinkSync(path.join(rootDir, fetchRow.stderr.path));
  assert.throws(() => verifyReceipt(rootDir, 'DA-C3', RULES['DA-C3']), /is missing/);
});

test('verifier rejects copied message-byte drift even if receipt digests are rewritten', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C3');
  const liveOutput = readJson(rootDir, receipt.live_capture.verifier_output.path);
  const offlineOutput = readJson(rootDir, receipt.offline_replay.verifier_output.path);
  const messagePath = path.join(rootDir, receipt.message.path);
  const driftedBytes = Buffer.concat([fs.readFileSync(messagePath), Buffer.from('\nSynthetic drift.\n')]);
  fs.writeFileSync(messagePath, driftedBytes);
  receipt.message.byte_count = driftedBytes.length;
  receipt.message.sha256 = sha256Hex(driftedBytes);
  receipt.message.blob_oid = gitBlobOid(driftedBytes);
  liveOutput.message.byte_count = receipt.message.byte_count;
  liveOutput.message.sha256 = receipt.message.sha256;
  liveOutput.message.blob_oid = receipt.message.blob_oid;
  offlineOutput.message.byte_count = receipt.message.byte_count;
  offlineOutput.message.sha256 = receipt.message.sha256;
  writeJson(rootDir, receipt.live_capture.verifier_output.path, liveOutput);
  writeJson(rootDir, receipt.offline_replay.verifier_output.path, offlineOutput);
  receipt.live_capture.verifier_output.digest = sha256Digest(fs.readFileSync(path.join(rootDir, receipt.live_capture.verifier_output.path)));
  receipt.offline_replay.verifier_output.digest = sha256Digest(fs.readFileSync(path.join(rootDir, receipt.offline_replay.verifier_output.path)));
  writeJson(rootDir, receiptPathFor('DA-C3'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C3', RULES['DA-C3']), /live capture command set is wrong|ls-tree blob mismatch|copied bytes drifted/);
});

test('verifier rejects wrong message ID', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-C3');
  receipt.message.id = 'A-0008';
  writeJson(rootDir, receiptPathFor('DA-C3'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-C3', RULES['DA-C3']), /schema errors|message ID is wrong/);
});

test('verifier rejects the old raw-byte cat-file stdout form for DA-A0008', () => {
  const rootDir = makeFixtureRoot();
  const receipt = receiptFor(rootDir, 'DA-A0008');
  const catFileRow = receipt.live_capture.command_evidence.find((row) => row.command === `git cat-file blob ${receipt.message.blob_oid}`);
  const rawBytes = fs.readFileSync(path.join(rootDir, receipt.message.path));
  fs.writeFileSync(path.join(rootDir, catFileRow.stdout.path), rawBytes);
  catFileRow.stdout.digest = sha256Digest(rawBytes);
  writeJson(rootDir, receiptPathFor('DA-A0008'), receipt);
  assert.throws(() => verifyReceipt(rootDir, 'DA-A0008', RULES['DA-A0008']), /copied bytes drifted for message/);
});

test('verifier rejects a receipt set that mixes fetched tips across the four-record snapshot', () => {
  const rootDir = makeFixtureRoot();
  const alternateTip = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  cloneReceiptToAlternateSnapshot(rootDir, 'DA-C2', alternateTip);
  assert.throws(() => verifyAll(rootDir), /one exact fetched tip snapshot/);
});

test('capture writes reject a symlinked parent path', () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handoff-write-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-handoff-outside-'));
  fs.mkdirSync(path.join(rootDir, 'docs/reports'), { recursive: true });
  fs.symlinkSync(outsideDir, path.join(rootDir, 'docs/reports/pm-handoff-receipts'), 'dir');
  assert.throws(
    () => writeBytes(rootDir, 'docs/reports/pm-handoff-receipts/snapshot-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/test.log', Buffer.from('x')),
    /must not use a symbolic link/
  );
});
