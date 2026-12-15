const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { createOrdinaryGovernedSourceDescriptor }
  = require('../lib/storylines/ordinary-governed-source-descriptor');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');
const { CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE } = require('../lib/storylines/phase1c-candidate-source-audit');
const { ORDERED_SECTION_EXTRACTION_PROFILE } = require('../lib/storylines/phase1a-analysis');
const { argumentsFrom } = require('../scripts/run-local-storyline-analysis');

const cli = path.resolve(__dirname, '../scripts/run-local-storyline-analysis.js');

async function setup(t, { governed = false } = {}) {
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const packageDocument = [...fixture.core.store.documents.values()][0];
  const role = packageDocument.sec_identity.source_role;
  const descriptor = governed ? createOrdinaryGovernedSourceDescriptor({ scope: {
    ordinary_source_intake_id: `ordinary-source-intake:${'1'.repeat(64)}`,
    request_digest: '2'.repeat(64), transaction_id: fixture.transactionId,
    admission_set_id: fixture.admissionSetId,
    source_policy: { policy_id: 'bounded-source', version: '1.0.0', digest: '3'.repeat(64) },
    expected_source_roles: [role], present_source_roles: [role], source_gaps: [],
    status: 'SOURCE_SCOPE_SATISFIED'
  }, packageDocument, sourceUnits: section.source_units,
  orderedSection: section.ordered_section }) : undefined;
  const bundle = createLocalSourceBundle({
    transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId,
    packageDocument,
    sourceUnits: section.source_units,
    orderedSection: section.ordered_section,
    ...(governed ? { governedSourceDescriptor: descriptor } : {})
  });
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-audit-profile-')));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  saveLocalSourceBundle({ directory, bundle });
  return { directory, bundle };
}

test('CLI refuses to rescope a governed bundle and creates no destination', async t => {
  const { directory } = await setup(t, { governed: true });
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-governed-rescope-'));
  const destination = path.join(parent, 'prepared');
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const result = runCli(['--directory', destination,
    '--prepare-structural-ranges-from', directory]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /LOCAL_SOURCE_BUNDLE_GOVERNED_RESCOPE_UNSUPPORTED/);
  assert.equal(fs.existsSync(destination), false);
});

function runCli(args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '--require=./tests/helpers/ci-no-network-guard.cjs' }
  });
}

function writeProfile(t, profile) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-audit-profile-file-'));
  const file = path.join(directory, 'profile.json');
  const descriptor = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(descriptor, JSON.stringify(profile));
  } finally {
    fs.closeSync(descriptor);
  }
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return file;
}

test('CLI parses audit profile and status arguments', () => {
  assert.deepEqual(argumentsFrom(['--timeout-ms', '600000']), { 'timeout-ms': '600000' });
  assert.deepEqual(argumentsFrom(['--directory', '/tmp/source', '--status', '--audit-profile', 'audit.json']), {
    directory: '/tmp/source', status: true, 'audit-profile': 'audit.json'
  });
  assert.deepEqual(argumentsFrom(['--retry-failed-attempt', 'codex-cli-attempt:' + 'a'.repeat(64)]), {
    'retry-failed-attempt': 'codex-cli-attempt:' + 'a'.repeat(64)
  });
  assert.deepEqual(argumentsFrom(['--directory', '/tmp/new-source',
    '--prepare-structural-ranges-from', '/tmp/verified-source',
    '--structural-profile-version', '1.2.0']), {
    directory: '/tmp/new-source', 'prepare-structural-ranges-from': '/tmp/verified-source',
    'structural-profile-version': '1.2.0'
  });
});

test('CLI accepts a fifteen-minute allowance for a bounded local transport attempt', async t => {
  const { directory } = await setup(t);
  const profile = writeProfile(t, ORDERED_SECTION_EXTRACTION_PROFILE);
  const result = runCli(['--directory', directory, '--profile', profile,
    '--max-model-calls', '1', '--timeout-ms', '900000', '--binary', process.execPath]);
  assert.equal(result.status, 1, result.stderr);
  const saved = JSON.parse(result.stdout.trim().split('\n').at(-1));
  assert.equal(saved.provider_requests_started, 1);
  assert.equal(saved.live_calls, 1);
  assert.equal(saved.completed_source_units, 0);
  assert.equal(saved.status, 'partial');
});

test('CLI refuses invalid timeout or timeout on non-run commands before writes', async t => {
  const { directory } = await setup(t);
  const before = fs.readdirSync(directory).sort();
  for (const timeout of ['0', '-1', '1.5', 'NaN', '900001', '01', '1e3', '0x10', '+1']) {
    const result = runCli(['--directory', directory, '--timeout-ms', timeout]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /timeout-ms must be an integer between 1 and 900000/);
    assert.deepEqual(fs.readdirSync(directory).sort(), before);
  }
  for (const action of [['--status'], ['--prepare-metsera'],
    ['--prepare-structural-ranges-from', directory]]) {
    const result = runCli(['--directory', directory, ...action, '--timeout-ms', '600000']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cannot be combined/);
    assert.deepEqual(fs.readdirSync(directory).sort(), before);
  }
});

test('CLI refuses retry selection on status or source preparation before writes', async t => {
  const { directory } = await setup(t);
  const before = fs.readdirSync(directory).sort();
  for (const action of ['--status', '--prepare-metsera']) {
    const result = runCli(['--directory', directory, action,
      '--retry-failed-attempt', 'codex-cli-attempt:' + 'a'.repeat(64)]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cannot be combined/);
    assert.deepEqual(fs.readdirSync(directory).sort(), before);
  }
});

test('CLI accepts audit profile for read-only status without model calls or writes', async t => {
  const { directory } = await setup(t);
  const auditProfile = writeProfile(t, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE);
  const before = fs.readdirSync(directory).sort();
  const result = runCli(['--directory', directory, '--status', '--audit-profile', auditProfile]);
  assert.equal(result.status, 0, result.stderr);
  const status = JSON.parse(result.stdout);
  assert.deepEqual(status.runs, []);
  assert.deepEqual(fs.readdirSync(directory).sort(), before);
  assert.equal(fs.existsSync(path.join(directory, 'analysis')), false);
  assert.equal(fs.existsSync(path.join(directory, 'cli-responses')), false);
});

test('CLI refuses invalid audit profile before creating run files', async t => {
  const { directory } = await setup(t);
  const auditProfile = writeProfile(t, { profile_id: 'invalid' });
  const before = fs.readdirSync(directory).sort();
  const result = runCli(['--directory', directory, '--profile', auditProfile, '--audit-profile', auditProfile]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /candidate source audit profile|profile/i);
  assert.deepEqual(fs.readdirSync(directory).sort(), before);
});

test('CLI refuses a valid audit profile with incompatible extraction profile before writes', async t => {
  const { directory } = await setup(t);
  const extractionProfile = writeProfile(t, ORDERED_SECTION_EXTRACTION_PROFILE);
  const auditProfile = writeProfile(t, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE);
  const before = fs.readdirSync(directory).sort();
  const result = runCli(['--directory', directory, '--profile', extractionProfile, '--audit-profile', auditProfile]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /LOCAL_RUN_AUDIT_PROFILE_REQUIRES_PROCESS/);
  assert.deepEqual(fs.readdirSync(directory).sort(), before);
  assert.equal(fs.existsSync(path.join(directory, 'analysis')), false);
  assert.equal(fs.existsSync(path.join(directory, 'cli-responses')), false);
});

test('CLI refuses audit profile with source preparation', async t => {
  const { directory } = await setup(t);
  const auditProfile = writeProfile(t, CANDIDATE_SOURCE_AUDIT_REFERENCE_PROFILE);
  const result = runCli(['--directory', directory, '--prepare-metsera', '--audit-profile', auditProfile]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /cannot be combined with source preparation/);
  assert.deepEqual(fs.readdirSync(directory).sort(), ['local-source-bundle.json']);
});

test('CLI prepares pinned structural ranges from saved source with zero network or model calls',
  { skip: !fs.existsSync(path.resolve(__dirname,
    '../.extract-runs/metsera-phase1c-process/local-source-bundle.json')) }, (t) => {
    const source = path.resolve(__dirname, '../.extract-runs/metsera-phase1c-process');
    const sourceFile = path.join(source, 'local-source-bundle.json');
    const sourceBytes = fs.readFileSync(sourceFile);
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-range-preparation-'));
    const destination = path.join(parent, 'prepared');
    t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
    const result = runCli(['--directory', destination, '--prepare-structural-ranges-from', source]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.model_calls, 0);
    assert.equal(report.source_units, 120);
    assert.equal(report.selected_ranges, 5);
    assert.equal(report.substantive_exclusions, 3);
    const loaded = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: destination });
    assert.equal(loaded.bundle.ordered_section.collection_version,
      'storylines-ordered-structural-range-collection/1.0.0');
    assert.equal(fs.readFileSync(sourceFile).equals(sourceBytes), true);
    assert.equal(fs.existsSync(path.join(destination, 'analysis')), false);
    assert.equal(fs.existsSync(path.join(destination, 'cli-responses')), false);
  });

test('CLI prepares explicit 1.2 Board-reasons ranges and refuses unknown profile versions',
  { skip: !fs.existsSync(path.resolve(__dirname,
    '../.extract-runs/metsera-phase1c-process/local-source-bundle.json')) }, (t) => {
    const source = path.resolve(__dirname, '../.extract-runs/metsera-phase1c-process');
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-range-v1-2-preparation-'));
    t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
    const destination = path.join(parent, 'prepared');
    const result = runCli(['--directory', destination, '--prepare-structural-ranges-from', source,
      '--structural-profile-version', '1.2.0']);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.source_units, 229);
    assert.equal(report.selected_ranges, 6);
    const loaded = require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({ directory: destination });
    assert.equal(loaded.bundle.ordered_section.selection_profile_version, '1.2.0');
    assert.equal(loaded.bundle.ordered_section.ranges[1].range_key, 'BOARD_RECOMMENDATION_REASONS');
    const refused = path.join(parent, 'refused');
    const unknown = runCli(['--directory', refused, '--prepare-structural-ranges-from', source,
      '--structural-profile-version', '9.9.9']);
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE/);
    assert.equal(fs.existsSync(refused), false);
  });
