#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const Ajv2020 = require('ajv/dist/2020').default;
const addFormats = require('ajv-formats');

const ROOT = path.resolve(__dirname, '..');
const SCHEMA_PATH = 'docs/reports/pm-handoff-receipt.schema.json';
const RECEIPT_DIR = 'docs/reports/pm-handoff-receipts';
const PM_REPO = process.env.PM_COORD_REPO || '/Users/bengoodchild/precedent-machine-deal-terms-coord';
const BRANCH = 'coord/deal-terms';
const REMOTE_REF = 'origin/coord/deal-terms';
const SOURCE_ROOT = 'docs/codex-program/handoffs/deal-terms';
const OUTBOX_ROOT = `${SOURCE_ROOT}/outbox`;
const PROTOCOL_PATH = `${SOURCE_ROOT}/PROTOCOL.md`;
const PINS_PATH = `${SOURCE_ROOT}/PINS.md`;
const RULES = Object.freeze({
  'DA-C1': { classification: 'contract_delivery', message_id: 'A-0004' },
  'DA-C2': { classification: 'contract_delivery', message_id: 'A-0006' },
  'DA-C3': { classification: 'contract_delivery', message_id: 'A-0007' },
  'DA-A0008': { classification: 'informational_only', message_id: 'A-0008' }
});

function sha256Hex(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function sha256Digest(bytes) {
  return `sha256:${sha256Hex(bytes)}`;
}

function gitBlobOid(bytes) {
  return crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes])).digest('hex');
}

function encodeCentralReplayBytes(bytes) {
  return Buffer.from(bytes.toString('latin1'), 'utf8');
}

function decodeCentralReplayBytes(bytes) {
  return Buffer.from(bytes.toString('utf8'), 'binary');
}

function snapshotRootFor(relativePath, label) {
  const match = String(relativePath).match(/^(docs\/reports\/pm-handoff-receipts\/snapshot-[0-9a-f]{40})\//);
  assert(match, `${label} must live under one sealed snapshot directory`);
  return match[1];
}

function normalizeRelative(filePath) {
  return filePath.replaceAll(path.sep, '/');
}

function ensureRelative(filePath, label) {
  assert(typeof filePath === 'string' && filePath.length > 0, `${label} path must be a non-empty string`);
  assert(!path.isAbsolute(filePath), `${label} path must be relative`);
  const parts = filePath.split('/');
  assert(!parts.includes('..') && !parts.includes('.'), `${label} path must stay inside the repository`);
}

function assertInsideRoot(realRoot, candidate, label) {
  const relative = path.relative(realRoot, candidate);
  assert(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative), `${label} must stay inside the repository`);
  return relative;
}

function assertNoSymlinkSegments(rootDir, relativePath, label, finalType = 'any') {
  ensureRelative(relativePath, label);
  const realRoot = fs.realpathSync(rootDir);
  const candidate = path.resolve(realRoot, ...relativePath.split('/'));
  const relative = assertInsideRoot(realRoot, candidate, label);
  let cursor = realRoot;
  const parts = relative.split(path.sep);
  for (let index = 0; index < parts.length; index += 1) {
    cursor = path.join(cursor, parts[index]);
    if (!fs.existsSync(cursor)) break;
    const stat = fs.lstatSync(cursor);
    assert(!stat.isSymbolicLink(), `${label} must not use a symbolic link`);
    if (index < parts.length - 1) assert(stat.isDirectory(), `${label} parent path must stay a directory`);
    if (index === parts.length - 1 && finalType === 'file') assert(stat.isFile(), `${label} existing target must be a regular file`);
    if (index === parts.length - 1 && finalType === 'dir') assert(stat.isDirectory(), `${label} parent path must stay a directory`);
  }
  return candidate;
}

function exactMessageBasenameRegex(messageId) {
  return new RegExp(`^${messageId}(?:-[^/]+)?\\.md$`);
}

function assertExactMessageSourcePath(sourcePath, messageId, label) {
  assert(typeof sourcePath === 'string' && path.posix.dirname(sourcePath) === OUTBOX_ROOT, `${label} must stay under ${OUTBOX_ROOT}`);
  assert(exactMessageBasenameRegex(messageId).test(path.posix.basename(sourcePath)), `${label} must use the exact ${messageId} basename rule`);
}

function expectedLiveCommands(receipt) {
  return [
    `git fetch origin ${BRANCH}`,
    `git rev-parse ${REMOTE_REF}`,
    `git ls-tree -r ${receipt.live_capture.fetched_tip_commit_sha} -- ${PROTOCOL_PATH} ${PINS_PATH} ${receipt.message.source_path}`,
    `git cat-file blob ${receipt.protocol.blob_oid}`,
    `git cat-file blob ${receipt.pins.blob_oid}`,
    `git cat-file blob ${receipt.message.blob_oid}`
  ];
}

function assertExactKeys(actual, expected, label) {
  assert(actual && typeof actual === 'object' && !Array.isArray(actual), `${label} must be an object`);
  const keys = Object.keys(actual).sort();
  const wanted = [...expected].sort();
  assert.deepEqual(keys, wanted, `${label} keys differ`);
}

function assertCommit(value, label) {
  assert(/^[0-9a-f]{40}$/.test(value || ''), `${label} must be a 40-hex commit`);
}

function assertDateTime(value, label) {
  assert(typeof value === 'string' && !Number.isNaN(Date.parse(value)), `${label} must be an ISO date-time`);
}

function readFileRelative(rootDir, relativePath, label) {
  ensureRelative(relativePath, label);
  const absolutePath = path.resolve(rootDir, relativePath);
  const realRoot = fs.realpathSync(rootDir);
  const parent = path.dirname(absolutePath);
  assert(fs.existsSync(parent), `${label} parent directory is missing`);
  const realParent = fs.realpathSync(parent);
  assert(realParent === realRoot || realParent.startsWith(`${realRoot}${path.sep}`), `${label} must stay inside the repository`);
  assert(fs.existsSync(absolutePath), `${label} file ${relativePath} is missing`);
  const stat = fs.lstatSync(absolutePath);
  assert(stat.isFile() && !stat.isSymbolicLink(), `${label} file ${relativePath} must be a regular file`);
  return fs.readFileSync(absolutePath);
}

function readArtifactRef(rootDir, reference, label) {
  assertExactKeys(reference || {}, ['digest', 'path'], label);
  ensureRelative(reference.path, `${label} path`);
  assert(/^sha256:[0-9a-f]{64}$/.test(reference.digest || ''), `${label} digest must be sha256`);
  const bytes = readFileRelative(rootDir, reference.path, `${label} file`);
  assert(sha256Digest(bytes) === reference.digest, `${label} digest is stale`);
  return { bytes, path: reference.path };
}

function readJsonArtifact(rootDir, reference, label) {
  const artifact = readArtifactRef(rootDir, reference, label);
  return { ...artifact, value: JSON.parse(artifact.bytes.toString('utf8')) };
}

function loadSchema(rootDir = ROOT) {
  const schemaBytes = readFileRelative(rootDir, SCHEMA_PATH, 'PM handoff schema');
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv.compile(JSON.parse(schemaBytes.toString('utf8')));
}

function validateSchema(rootDir, receipt, label) {
  const validate = loadSchema(rootDir);
  const pass = validate(receipt);
  assert.equal(pass, true, `${label} schema errors: ${JSON.stringify(validate.errors, null, 2)}`);
}

function receiptPathFor(milestoneId) {
  return `${RECEIPT_DIR}/${milestoneId}.json`;
}

function parseLsTree(stdout, label) {
  const rows = stdout.toString('utf8').trim().split('\n').filter(Boolean).map((line) => {
    const match = line.match(/^\d+ blob ([0-9a-f]{40})\t(.+)$/);
    assert(match, `${label} contains an invalid ls-tree row`);
    return { blob_oid: match[1], tree_path: match[2] };
  });
  assert(rows.length === 3, `${label} must contain exactly three ls-tree rows`);
  return rows;
}

function verifyReceipt(rootDir, milestoneId, rule = RULES[milestoneId]) {
  assert(rule, `missing verification rule for ${milestoneId}`);
  const receiptBytes = readFileRelative(rootDir, receiptPathFor(milestoneId), `${milestoneId} receipt`);
  const receipt = JSON.parse(receiptBytes.toString('utf8'));
  validateSchema(rootDir, receipt, `${milestoneId} receipt`);
  assertExactKeys(receipt, ['classification', 'live_capture', 'message', 'milestone_id', 'offline_replay', 'pins', 'protocol', 'receipt_type', 'schema_version'], `${milestoneId} receipt`);
  assert.equal(receipt.schema_version, 2, `${milestoneId} schema_version must be 2`);
  assert.equal(receipt.receipt_type, 'PM_HANDOFF_RECEIPT/V2', `${milestoneId} receipt_type is wrong`);
  assert.equal(receipt.milestone_id, milestoneId, `${milestoneId} receipt names the wrong milestone`);
  assert.equal(receipt.classification, rule.classification, `${milestoneId} classification is wrong`);
  assertExactKeys(receipt.live_capture, ['branch', 'command_evidence', 'commit_object_id', 'fetched_tip_commit_sha', 'remote_ref', 'verifier_output'], `${milestoneId} live_capture`);
  assert.equal(receipt.live_capture.branch, BRANCH, `${milestoneId} branch must be ${BRANCH}`);
  assert.equal(receipt.live_capture.remote_ref, REMOTE_REF, `${milestoneId} remote_ref must be ${REMOTE_REF}`);
  assertCommit(receipt.live_capture.fetched_tip_commit_sha, `${milestoneId} fetched_tip_commit_sha`);
  assert.equal(receipt.live_capture.commit_object_id, receipt.live_capture.fetched_tip_commit_sha, `${milestoneId} commit_object_id must match fetched_tip_commit_sha`);

  for (const [field, expectedSourcePath] of [['protocol', PROTOCOL_PATH], ['pins', PINS_PATH]]) {
    const reference = receipt[field];
    assertExactKeys(reference, ['blob_oid', 'byte_count', 'path', 'sha256', 'source_path', 'tree_path'], `${milestoneId} ${field}`);
    assert.equal(reference.source_path, expectedSourcePath, `${milestoneId} ${field} source_path is wrong`);
    assert.equal(reference.tree_path, expectedSourcePath, `${milestoneId} ${field} tree_path is wrong`);
    const artifact = readFileRelative(rootDir, reference.path, `${milestoneId} ${field}`);
    assert.equal(reference.byte_count, artifact.length, `${milestoneId} ${field} byte_count is stale`);
    assert.equal(reference.sha256, sha256Hex(artifact), `${milestoneId} ${field} sha256 is stale`);
    assert.equal(reference.blob_oid, gitBlobOid(artifact), `${milestoneId} ${field} blob_oid is stale`);
  }

  assertExactKeys(receipt.message, ['blob_oid', 'byte_count', 'id', 'path', 'sha256', 'source_path', 'tree_path'], `${milestoneId} message`);
  assert.equal(receipt.message.id, rule.message_id, `${milestoneId} message ID is wrong`);
  assertExactMessageSourcePath(receipt.message.source_path, rule.message_id, `${milestoneId} message source_path`);
  assert.equal(receipt.message.tree_path, receipt.message.source_path, `${milestoneId} message tree_path must match source_path`);
  const messageBytes = readFileRelative(rootDir, receipt.message.path, `${milestoneId} message`);
  assert.equal(receipt.message.byte_count, messageBytes.length, `${milestoneId} message byte_count is stale`);
  assert.equal(receipt.message.sha256, sha256Hex(messageBytes), `${milestoneId} message sha256 is stale`);
  assert.equal(receipt.message.blob_oid, gitBlobOid(messageBytes), `${milestoneId} message blob_oid is stale`);

  assert(Array.isArray(receipt.live_capture.command_evidence) && receipt.live_capture.command_evidence.length === 6, `${milestoneId} live_capture must include exactly six command-evidence rows`);
  const liveCommands = new Map();
  const liveCommandList = [];
  for (const [index, row] of receipt.live_capture.command_evidence.entries()) {
    assertExactKeys(row, ['command', 'exit_code', 'stderr', 'stdout'], `${milestoneId} live command ${index + 1}`);
    assert(typeof row.command === 'string' && row.command.length > 0, `${milestoneId} live command ${index + 1} command is empty`);
    assert(!liveCommands.has(row.command), `${milestoneId} live capture command set must not repeat ${row.command}`);
    assert.equal(row.exit_code, 0, `${milestoneId} live command ${index + 1} must exit 0`);
    const stdout = readArtifactRef(rootDir, row.stdout, `${milestoneId} live command ${index + 1} stdout`);
    const stderr = readArtifactRef(rootDir, row.stderr, `${milestoneId} live command ${index + 1} stderr`);
    liveCommandList.push(row.command);
    liveCommands.set(row.command, {
      stdout: stdout.bytes,
      stderr: stderr.bytes,
      stdout_text: stdout.bytes.toString('utf8'),
      stderr_text: stderr.bytes.toString('utf8')
    });
  }

  const liveOutput = readJsonArtifact(rootDir, receipt.live_capture.verifier_output, `${milestoneId} live verifier output`);
  assertExactKeys(liveOutput.value, ['fetched_tip_commit_sha', 'message', 'pins', 'protocol', 'remote_ref'], `${milestoneId} live verifier output`);
  assert.equal(liveOutput.value.remote_ref, REMOTE_REF, `${milestoneId} live verifier remote_ref is stale`);
  assert.equal(liveOutput.value.fetched_tip_commit_sha, receipt.live_capture.fetched_tip_commit_sha, `${milestoneId} live verifier fetched_tip_commit_sha is stale`);
  const snapshotRoot = snapshotRootFor(receipt.protocol.path, `${milestoneId} protocol path`);
  assert.equal(snapshotRoot, `${RECEIPT_DIR}/snapshot-${receipt.live_capture.fetched_tip_commit_sha}`, `${milestoneId} snapshot root must encode fetched_tip_commit_sha`);
  for (const [label, relativePath] of [
    ['pins path', receipt.pins.path],
    ['message path', receipt.message.path],
    ['live verifier output path', receipt.live_capture.verifier_output.path],
    ['offline verifier output path', receipt.offline_replay.verifier_output.path]
  ]) {
    assert.equal(snapshotRootFor(relativePath, `${milestoneId} ${label}`), snapshotRoot, `${milestoneId} ${label} must share the sealed snapshot root`);
  }

  const expectedCommands = expectedLiveCommands(receipt);
  assert.deepEqual([...liveCommandList].sort(), [...expectedCommands].sort(), `${milestoneId} live capture command set is wrong`);
  const fetchCommand = `git fetch origin ${BRANCH}`;
  const revParseCommand = `git rev-parse ${REMOTE_REF}`;
  const lsTreeCommand = `git ls-tree -r ${receipt.live_capture.fetched_tip_commit_sha} -- ${PROTOCOL_PATH} ${PINS_PATH} ${receipt.message.source_path}`;
  assert.equal(liveCommands.get(revParseCommand).stdout_text.trim(), receipt.live_capture.fetched_tip_commit_sha, `${milestoneId} rev-parse stdout does not match fetched_tip_commit_sha`);

  const treeRows = parseLsTree(liveCommands.get(lsTreeCommand).stdout, `${milestoneId} ls-tree stdout`);
  for (const [field, reference] of [['protocol', receipt.protocol], ['pins', receipt.pins], ['message', receipt.message]]) {
    const treeRow = treeRows.find((row) => row.tree_path === reference.tree_path);
    assert(treeRow, `${milestoneId} ls-tree stdout lacks ${reference.tree_path}`);
    assert.equal(treeRow.blob_oid, reference.blob_oid, `${milestoneId} ls-tree blob mismatch for ${field}`);
    const expectedKeys = field === 'message' ? ['blob_oid', 'byte_count', 'id', 'sha256', 'tree_path'] : ['blob_oid', 'byte_count', 'sha256', 'tree_path'];
    assertExactKeys(liveOutput.value[field], expectedKeys, `${milestoneId} live verifier ${field}`);
    if (field === 'message') assert.equal(liveOutput.value.message.id, receipt.message.id, `${milestoneId} live verifier message ID is stale`);
    assert.equal(liveOutput.value[field].tree_path, reference.tree_path, `${milestoneId} live verifier tree_path is stale for ${field}`);
    assert.equal(liveOutput.value[field].blob_oid, reference.blob_oid, `${milestoneId} live verifier blob_oid is stale for ${field}`);
    assert.equal(liveOutput.value[field].byte_count, reference.byte_count, `${milestoneId} live verifier byte_count is stale for ${field}`);
    assert.equal(liveOutput.value[field].sha256, reference.sha256, `${milestoneId} live verifier sha256 is stale for ${field}`);
    const catFileCommand = `git cat-file blob ${reference.blob_oid}`;
    assert(liveCommands.has(catFileCommand), `${milestoneId} live capture lacks git cat-file evidence for ${reference.tree_path}`);
    const catFileBytes = decodeCentralReplayBytes(liveCommands.get(catFileCommand).stdout);
    const copiedBytes = readFileRelative(rootDir, reference.path, `${milestoneId} copied ${field}`);
    assert(Buffer.compare(catFileBytes, copiedBytes) === 0, `${milestoneId} copied bytes drifted for ${field}`);
  }
  for (const row of receipt.live_capture.command_evidence) {
    assert.equal(snapshotRootFor(row.stdout.path, `${milestoneId} command stdout path`), snapshotRoot, `${milestoneId} command stdout path must share the sealed snapshot root`);
    assert.equal(snapshotRootFor(row.stderr.path, `${milestoneId} command stderr path`), snapshotRoot, `${milestoneId} command stderr path must share the sealed snapshot root`);
  }

  assertExactKeys(receipt.offline_replay, ['observed_remote_tip_commit_sha', 'verified_at', 'verifier_output'], `${milestoneId} offline_replay`);
  assertDateTime(receipt.offline_replay.verified_at, `${milestoneId} offline verified_at`);
  assertCommit(receipt.offline_replay.observed_remote_tip_commit_sha, `${milestoneId} offline observed_remote_tip_commit_sha`);
  const replayOutput = readJsonArtifact(rootDir, receipt.offline_replay.verifier_output, `${milestoneId} offline verifier output`);
  assertExactKeys(replayOutput.value, ['message', 'observed_remote_tip_commit_sha', 'pins', 'protocol'], `${milestoneId} offline verifier output`);
  assert.equal(replayOutput.value.observed_remote_tip_commit_sha, receipt.offline_replay.observed_remote_tip_commit_sha, `${milestoneId} offline observed_remote_tip_commit_sha is stale`);
  for (const [field, reference] of [['protocol', receipt.protocol], ['pins', receipt.pins], ['message', receipt.message]]) {
    const expectedKeys = field === 'message' ? ['byte_count', 'id', 'sha256'] : ['byte_count', 'sha256'];
    assertExactKeys(replayOutput.value[field], expectedKeys, `${milestoneId} offline verifier ${field}`);
    if (field === 'message') assert.equal(replayOutput.value.message.id, receipt.message.id, `${milestoneId} offline verifier message ID is stale`);
    assert.equal(replayOutput.value[field].byte_count, reference.byte_count, `${milestoneId} offline verifier byte_count is stale for ${field}`);
    assert.equal(replayOutput.value[field].sha256, reference.sha256, `${milestoneId} offline verifier sha256 is stale for ${field}`);
  }

  return {
    milestone_id: milestoneId,
    fetched_tip_commit_sha: receipt.live_capture.fetched_tip_commit_sha,
    message_id: receipt.message.id,
    classification: receipt.classification,
    receipt_path: receiptPathFor(milestoneId),
    snapshot_root: snapshotRoot,
    protocol_sha256: receipt.protocol.sha256,
    pins_sha256: receipt.pins.sha256
  };
}

function verifyAll(rootDir = ROOT) {
  const results = Object.keys(RULES).map((milestoneId) => verifyReceipt(rootDir, milestoneId));
  const [first, ...rest] = results;
  for (const result of rest) {
    assert.equal(result.fetched_tip_commit_sha, first.fetched_tip_commit_sha, 'PM handoff receipts must share one exact fetched tip snapshot');
    assert.equal(result.snapshot_root, first.snapshot_root, 'PM handoff receipts must share one sealed snapshot root');
    assert.equal(result.protocol_sha256, first.protocol_sha256, 'PM handoff receipts must bind one exact PROTOCOL.md byte sequence');
    assert.equal(result.pins_sha256, first.pins_sha256, 'PM handoff receipts must bind one exact PINS.md byte sequence');
  }
  return results;
}

function writeBytes(rootDir, relativePath, bytes) {
  const absolutePath = assertNoSymlinkSegments(rootDir, relativePath, 'write path');
  const parentRelative = normalizeRelative(path.relative(fs.realpathSync(rootDir), path.dirname(absolutePath)));
  assert(parentRelative.length > 0, 'write path parent must stay inside the repository');
  assertNoSymlinkSegments(rootDir, parentRelative, 'write path parent');
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  assertNoSymlinkSegments(rootDir, parentRelative, 'write path parent', 'dir');
  if (fs.existsSync(absolutePath)) assertNoSymlinkSegments(rootDir, relativePath, 'write path', 'file');
  fs.writeFileSync(absolutePath, bytes);
  return { path: relativePath, digest: sha256Digest(bytes) };
}

function writeJson(rootDir, relativePath, value) {
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  return writeBytes(rootDir, relativePath, bytes);
}

function runGitCapture(repoDir, args) {
  const result = childProcess.spawnSync('git', args, { cwd: repoDir, encoding: null, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = `${(result.stdout || Buffer.alloc(0)).toString('utf8')}${(result.stderr || Buffer.alloc(0)).toString('utf8')}`;
    throw new Error(`git ${args.join(' ')} failed with exit ${result.status}: ${detail}`);
  }
  return {
    command: ['git', ...args].join(' '),
    exit_code: result.status,
    stdout: result.stdout || Buffer.alloc(0),
    stderr: result.stderr || Buffer.alloc(0)
  };
}

function discoverMessagePath(repoDir, tip, messageId) {
  const output = childProcess.execFileSync('git', ['ls-tree', '-r', '--name-only', tip, '--', `${SOURCE_ROOT}/outbox`], {
    cwd: repoDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const matches = output.trim().split('\n').filter(Boolean).filter((candidate) => {
    if (path.posix.dirname(candidate) !== OUTBOX_ROOT) return false;
    return exactMessageBasenameRegex(messageId).test(path.posix.basename(candidate));
  });
  assert.equal(matches.length, 1, `${messageId} must resolve to exactly one outbox file`);
  return matches[0];
}

function parseSingleLsTree(command, label) {
  const rows = parseLsTree(command.stdout, label);
  const byPath = new Map(rows.map((row) => [row.tree_path, row.blob_oid]));
  return byPath;
}

function buildSourceArtifact(relativePath, sourcePath, bytes, blobOid) {
  return {
    blob_oid: blobOid,
    byte_count: bytes.length,
    path: relativePath,
    sha256: sha256Hex(bytes),
    source_path: sourcePath,
    tree_path: sourcePath
  };
}

function createCommandRow(rootDir, snapshotDir, scope, stem, capture) {
  const stdoutBytes = capture.stdout_mode === 'central_text_replay'
    ? encodeCentralReplayBytes(capture.stdout)
    : capture.stdout;
  return {
    command: capture.command,
    exit_code: capture.exit_code,
    stdout: writeBytes(rootDir, `${snapshotDir}/command-logs/${scope}/${stem}.stdout.log`, stdoutBytes),
    stderr: writeBytes(rootDir, `${snapshotDir}/command-logs/${scope}/${stem}.stderr.log`, capture.stderr)
  };
}

function captureAll(rootDir = ROOT, repoDir = PM_REPO) {
  assert(fs.existsSync(repoDir), `PM coordination repository is missing at ${repoDir}`);
  const fetchRow = runGitCapture(repoDir, ['fetch', 'origin', BRANCH]);
  const revParseRow = runGitCapture(repoDir, ['rev-parse', REMOTE_REF]);
  const fetchedTip = revParseRow.stdout.toString('utf8').trim();
  assertCommit(fetchedTip, 'fetched PM tip');

  const messagePaths = Object.fromEntries(Object.entries(RULES).map(([milestoneId, rule]) => [milestoneId, discoverMessagePath(repoDir, fetchedTip, rule.message_id)]));
  const snapshotDir = `${RECEIPT_DIR}/snapshot-${fetchedTip}`;
  const sharedRows = {
    fetch: createCommandRow(rootDir, snapshotDir, 'common', 'fetch-origin-coord-deal-terms', fetchRow),
    rev_parse: createCommandRow(rootDir, snapshotDir, 'common', 'rev-parse-origin-coord-deal-terms', revParseRow)
  };

  const lsTreeByMilestone = {};
  const sourceBindings = {};
  for (const [milestoneId, rule] of Object.entries(RULES)) {
    const lsTreeCapture = runGitCapture(repoDir, ['ls-tree', '-r', fetchedTip, '--', PROTOCOL_PATH, PINS_PATH, messagePaths[milestoneId]]);
    lsTreeByMilestone[milestoneId] = createCommandRow(rootDir, snapshotDir, milestoneId, 'ls-tree', lsTreeCapture);
    const blobByPath = parseSingleLsTree(lsTreeCapture, `${milestoneId} capture ls-tree`);
    sourceBindings[milestoneId] = {
      protocol: { source_path: PROTOCOL_PATH, blob_oid: blobByPath.get(PROTOCOL_PATH) },
      pins: { source_path: PINS_PATH, blob_oid: blobByPath.get(PINS_PATH) },
      message: { source_path: messagePaths[milestoneId], blob_oid: blobByPath.get(messagePaths[milestoneId]), id: rule.message_id }
    };
  }

  const uniqueArtifacts = new Map();
  for (const bindingSet of Object.values(sourceBindings)) {
    for (const [field, binding] of Object.entries(bindingSet)) {
      const key = `${field}:${binding.blob_oid}`;
      if (uniqueArtifacts.has(key)) continue;
      const capture = runGitCapture(repoDir, ['cat-file', 'blob', binding.blob_oid]);
      capture.stdout_mode = 'central_text_replay';
      const basename = path.posix.basename(binding.source_path);
      const scope = field === 'message' ? binding.id : 'common';
      const stem = field === 'message' ? `cat-file-${binding.id}` : `cat-file-${basename.replace(/\.md$/, '')}`;
      const commandRow = createCommandRow(rootDir, snapshotDir, scope, stem, capture);
      const copiedPath = `${snapshotDir}/source/${basename}`;
      writeBytes(rootDir, copiedPath, capture.stdout);
      uniqueArtifacts.set(key, {
        row: commandRow,
        file: buildSourceArtifact(copiedPath, binding.source_path, capture.stdout, binding.blob_oid)
      });
    }
  }

  const receipts = [];
  for (const [milestoneId, rule] of Object.entries(RULES)) {
    const protocol = uniqueArtifacts.get(`protocol:${sourceBindings[milestoneId].protocol.blob_oid}`).file;
    const pins = uniqueArtifacts.get(`pins:${sourceBindings[milestoneId].pins.blob_oid}`).file;
    const message = {
      ...uniqueArtifacts.get(`message:${sourceBindings[milestoneId].message.blob_oid}`).file,
      id: rule.message_id
    };
    const liveOutput = {
      remote_ref: REMOTE_REF,
      fetched_tip_commit_sha: fetchedTip,
      protocol: { tree_path: protocol.tree_path, blob_oid: protocol.blob_oid, byte_count: protocol.byte_count, sha256: protocol.sha256 },
      pins: { tree_path: pins.tree_path, blob_oid: pins.blob_oid, byte_count: pins.byte_count, sha256: pins.sha256 },
      message: { id: message.id, tree_path: message.tree_path, blob_oid: message.blob_oid, byte_count: message.byte_count, sha256: message.sha256 }
    };
    const offlineOutput = {
      observed_remote_tip_commit_sha: fetchedTip,
      protocol: { byte_count: protocol.byte_count, sha256: protocol.sha256 },
      pins: { byte_count: pins.byte_count, sha256: pins.sha256 },
      message: { id: message.id, byte_count: message.byte_count, sha256: message.sha256 }
    };
    const receipt = {
      schema_version: 2,
      receipt_type: 'PM_HANDOFF_RECEIPT/V2',
      milestone_id: milestoneId,
      classification: rule.classification,
      protocol,
      pins,
      message,
      live_capture: {
        branch: BRANCH,
        remote_ref: REMOTE_REF,
        fetched_tip_commit_sha: fetchedTip,
        commit_object_id: fetchedTip,
        command_evidence: [
          sharedRows.fetch,
          sharedRows.rev_parse,
          lsTreeByMilestone[milestoneId],
          uniqueArtifacts.get(`protocol:${sourceBindings[milestoneId].protocol.blob_oid}`).row,
          uniqueArtifacts.get(`pins:${sourceBindings[milestoneId].pins.blob_oid}`).row,
          uniqueArtifacts.get(`message:${sourceBindings[milestoneId].message.blob_oid}`).row
        ],
        verifier_output: writeJson(rootDir, `${snapshotDir}/${milestoneId}/live-capture-verifier-output.json`, liveOutput)
      },
      offline_replay: {
        verified_at: new Date().toISOString(),
        observed_remote_tip_commit_sha: fetchedTip,
        verifier_output: writeJson(rootDir, `${snapshotDir}/${milestoneId}/offline-replay-verifier-output.json`, offlineOutput)
      }
    };
    writeJson(rootDir, receiptPathFor(milestoneId), receipt);
    receipts.push(receipt);
  }

  verifyAll(rootDir);
  return receipts.map((receipt) => ({
    milestone_id: receipt.milestone_id,
    fetched_tip_commit_sha: receipt.live_capture.fetched_tip_commit_sha,
    message_id: receipt.message.id,
    receipt_path: receiptPathFor(receipt.milestone_id)
  }));
}

if (require.main === module) {
  const captureMode = process.argv.includes('--capture');
  const result = captureMode ? captureAll(ROOT, PM_REPO) : verifyAll(ROOT);
  console.log(JSON.stringify(result, null, 2));
}

module.exports = {
  BRANCH,
  PM_REPO,
  RECEIPT_DIR,
  REMOTE_REF,
  ROOT,
  RULES,
  SOURCE_ROOT,
  captureAll,
  decodeCentralReplayBytes,
  encodeCentralReplayBytes,
  gitBlobOid,
  loadSchema,
  receiptPathFor,
  sha256Digest,
  sha256Hex,
  discoverMessagePath,
  verifyAll,
  verifyReceipt,
  writeBytes,
  writeJson
};
