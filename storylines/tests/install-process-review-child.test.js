const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createLocalSourceBundle, saveLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { createBackgroundSourceFixture } = require('./helpers/background-section-structure-fixture');

const {
  applyInstallation,
  argumentsFrom,
  loadExactPreviewConfig,
  main,
  safeError
} = require('../scripts/install-process-review-child');

const SNAPSHOT_ID = `analysis-snapshot:${'a'.repeat(64)}`;
const SECRET = 'SERVICE_ROLE_SECRET_MUST_NOT_APPEAR';

function directories(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-child-install-')));
  const source = path.join(root, 'source');
  const sourcePackage = path.join(root, 'package');
  fs.mkdirSync(path.join(source, 'analysis'), { recursive: true });
  fs.mkdirSync(path.join(sourcePackage, 'analysis'), { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { source, sourcePackage };
}

function cliArgs(paths, extra = []) {
  return [
    '--source-directory', paths.source,
    '--source-package-directory', paths.sourcePackage,
    '--analysis-snapshot-id', SNAPSHOT_ID,
    ...extra
  ];
}

function snapshot() {
  return { analysis_snapshot_id: SNAPSHOT_ID };
}

function audit() {
  return {
    status: 'ready',
    candidate_source_audit_id: `candidate-source-audit:${'b'.repeat(64)}`,
    audit: { base_analysis_snapshot_id: SNAPSHOT_ID }
  };
}

function localDependencies(overrides = {}) {
  return {
    createAnalysisStore: () => ({ getSnapshot: id => id === SNAPSHOT_ID ? snapshot() : null }),
    readAudit: audit,
    createSourceContextReader: () => async () => ({ verification_state: 'MATCHES_SAVED_SOURCE' }),
    getEnv: () => { throw new Error('ENV_READ_DURING_DRY_RUN'); },
    createClient: () => { throw new Error('NETWORK_STARTED'); },
    createReviewStore: () => { throw new Error('STORE_STARTED'); },
    ...overrides
  };
}

async function captureMain(argv, dependencies) {
  let stdout = '';
  const write = process.stdout.write;
  process.stdout.write = value => { stdout += value; return true; };
  try {
    await main(argv, dependencies);
  } finally {
    process.stdout.write = write;
  }
  return stdout;
}

test('dry-run validates the original analysis source and packaged ready audit without remote access', async t => {
  const paths = directories(t);
  let analysisDirectory;
  let auditDirectory;
  const output = await captureMain(cliArgs(paths), localDependencies({
    createAnalysisStore: options => {
      analysisDirectory = options.directory;
      assert.equal(options.readOnly, true);
      return { getSnapshot: () => snapshot() };
    },
    readAudit: input => {
      auditDirectory = input.directory;
      return audit();
    }
  }));
  assert.equal(analysisDirectory, path.join(paths.source, 'analysis'));
  assert.equal(auditDirectory, paths.sourcePackage);
  assert.deepEqual(JSON.parse(output), {
    mode: 'dry-run',
    analysis_snapshot_id: SNAPSHOT_ID,
    candidate_source_audit_id: audit().candidate_source_audit_id,
    remote_write_attempted: false
  });
});

test('arguments require exact paths, exact snapshot ID and a distinct apply switch', async t => {
  const paths = directories(t);
  assert.equal(argumentsFrom(cliArgs(paths)).apply, false);
  assert.equal(argumentsFrom(cliArgs(paths, ['--apply'])).apply, true);
  assert.throws(() => argumentsFrom([...cliArgs(paths), '--apply', '--apply']),
    /PROCESS_REVIEW_CHILD_ARGUMENT_INVALID/);
  await assert.rejects(main(cliArgs({ ...paths, source: 'relative' }), localDependencies()),
    /PROCESS_REVIEW_CHILD_SOURCE_PATH_INVALID/);
  await assert.rejects(main(cliArgs({ ...paths, sourcePackage: 'relative' }), localDependencies()),
    /PROCESS_REVIEW_CHILD_PACKAGE_PATH_INVALID/);
  await assert.rejects(main(cliArgs({ source: paths.source, sourcePackage: paths.source }),
    localDependencies()), /PROCESS_REVIEW_CHILD_PATHS_MUST_DIFFER/);
  await assert.rejects(main(cliArgs(paths).map(value => value === SNAPSHOT_ID ? 'analysis-snapshot:no' : value),
    localDependencies()), /PROCESS_REVIEW_CHILD_SNAPSHOT_ID_INVALID/);
});

test('apply accepts only the exact dedicated preview project URL', () => {
  const env = {
    STORYLINES_REVIEW_STORE_ENV: 'preview',
    STORYLINES_REVIEW_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
    STORYLINES_REVIEW_SUPABASE_SERVICE_ROLE_KEY: SECRET
  };
  assert.deepEqual(loadExactPreviewConfig(env), { url: env.STORYLINES_REVIEW_SUPABASE_URL,
    serviceKey: SECRET });
  for (const url of [
    'https://anotherpreview.supabase.co',
    'https://ioszocoyphyxbgsugumg.supabase.co/rest/v1',
    'https://ioszocoyphyxbgsugumg.supabase.co?wrong=1'
  ]) {
    assert.throws(() => loadExactPreviewConfig({ ...env, STORYLINES_REVIEW_SUPABASE_URL: url }),
      /PROCESS_REVIEW_CHILD_PREVIEW_PROJECT_MISMATCH/);
  }
});

test('apply uses the normal atomic installer, proves identical retry, empty child trust and parent integrity', async t => {
  const paths = directories(t);
  const parent = {
    analysis_snapshot_id: `analysis-snapshot:${'c'.repeat(64)}`,
    version: 7,
    state: { overlay_head_id: `review-overlay:${'d'.repeat(64)}`,
      release_pointer: { active_release_id: `storyline-release:${'e'.repeat(64)}` } }
  };
  const child = {
    analysis_snapshot_id: SNAPSHOT_ID,
    version: 0,
    state: {
      analysis_snapshot: snapshot(),
      overlay_head_id: null, review_overlays: [], review_comments: [], coverage_confirmations: [],
      replay_issues: [], parent_workspace_ref: null,
      trust_envelopes: {}, reviewed_snapshots: {}, releases: {},
      release_pointer: { active_release_id: null, former_release_id: null }
    }
  };
  const calls = [];
  let childReads = 0;
  const store = {
    async readByWorkspaceKey(key) {
      if (key === 'metsera-phase1b-bid-refinement') return structuredClone(parent);
      childReads += 1;
      return structuredClone(child);
    },
    async installChildWorkspace(input) {
      calls.push(structuredClone(input));
      return structuredClone(child);
    }
  };
  let receivedKey;
  const output = await captureMain(cliArgs(paths, ['--apply']), localDependencies({
    getEnv: () => ({
      STORYLINES_REVIEW_STORE_ENV: 'preview',
      STORYLINES_REVIEW_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
      STORYLINES_REVIEW_SUPABASE_SERVICE_ROLE_KEY: SECRET
    }),
    createClient: (url, key, options) => {
      assert.equal(url, 'https://ioszocoyphyxbgsugumg.supabase.co');
      receivedKey = key;
      assert.deepEqual(options.auth,
        { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
      return { from() {}, rpc() {} };
    },
    createReviewStore: () => store
  }));
  assert.equal(receivedKey, SECRET);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0].child_analysis_snapshot.analysis_snapshot_id, SNAPSHOT_ID);
  assert.deepEqual(calls[0].expected_parent, {
    analysis_snapshot_id: parent.analysis_snapshot_id,
    version: 7,
    overlay_head_id: parent.state.overlay_head_id,
    active_release_id: parent.state.release_pointer.active_release_id
  });
  assert.equal(childReads, 1);
  const receipt = JSON.parse(output);
  assert.deepEqual(receipt, {
    mode: 'apply', workspace_key: 'metsera-phase1c-process', analysis_snapshot_id: SNAPSHOT_ID,
    version: 0, identical_retry: true, parent_unchanged: true, child_trust_empty: true,
    child_review_history_empty: true
  });
  assert.equal(output.includes(SECRET), false);
  assert.equal(output.includes('child_analysis_snapshot'), false);
});

test('apply refuses a non-ready package before reading configuration or opening transport', async t => {
  const paths = directories(t);
  let envRead = false;
  await assert.rejects(main(cliArgs(paths, ['--apply']), localDependencies({
    readAudit: () => ({ status: 'partial', audit: null }),
    getEnv: () => { envRead = true; throw new Error('ENV_READ'); }
  })), /PROCESS_REVIEW_CHILD_AUDIT_NOT_READY/);
  assert.equal(envRead, false);
});

test('apply refuses retry drift, child trust and parent mutation', async () => {
  const parent = {
    analysis_snapshot_id: `analysis-snapshot:${'c'.repeat(64)}`,
    version: 7,
    state: { overlay_head_id: `review-overlay:${'d'.repeat(64)}`,
      release_pointer: { active_release_id: `storyline-release:${'e'.repeat(64)}` } }
  };
  const child = {
    analysis_snapshot_id: SNAPSHOT_ID,
    version: 0,
    state: { analysis_snapshot: snapshot(), overlay_head_id: null, review_overlays: [], review_comments: [],
      coverage_confirmations: [], replay_issues: [], parent_workspace_ref: null,
      trust_envelopes: {}, reviewed_snapshots: {}, releases: {},
      release_pointer: { active_release_id: null, former_release_id: null } }
  };
  const dependencies = store => localDependencies({
    getEnv: () => ({
      STORYLINES_REVIEW_STORE_ENV: 'preview',
      STORYLINES_REVIEW_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
      STORYLINES_REVIEW_SUPABASE_SERVICE_ROLE_KEY: SECRET
    }),
    createClient: () => ({ from() {}, rpc() {} }),
    createReviewStore: () => store
  });
  let installs = 0;
  await assert.rejects(applyInstallation(snapshot(), dependencies({
    readByWorkspaceKey: async () => structuredClone(parent),
    installChildWorkspace: async () => ({ ...structuredClone(child), version: installs++ })
  })), /PROCESS_REVIEW_CHILD_RETRY_MISMATCH/);

  const trusted = structuredClone(child);
  trusted.state.trust_envelopes = { forbidden: {} };
  await assert.rejects(applyInstallation(snapshot(), dependencies({
    readByWorkspaceKey: async key => key === 'metsera-phase1c-process'
      ? structuredClone(trusted) : structuredClone(parent),
    installChildWorkspace: async () => structuredClone(trusted)
  })), /PROCESS_REVIEW_CHILD_TRUST_NOT_EMPTY/);

  const reviewed = structuredClone(child);
  reviewed.state.review_overlays.push({ replayed_from_review_overlay_id: 'forbidden' });
  await assert.rejects(applyInstallation(snapshot(), dependencies({
    readByWorkspaceKey: async key => key === 'metsera-phase1c-process'
      ? structuredClone(reviewed) : structuredClone(parent),
    installChildWorkspace: async () => structuredClone(reviewed)
  })), /PROCESS_REVIEW_CHILD_HISTORY_NOT_EMPTY/);

  let parentReads = 0;
  await assert.rejects(applyInstallation(snapshot(), dependencies({
    readByWorkspaceKey: async key => {
      if (key === 'metsera-phase1c-process') return structuredClone(child);
      const result = structuredClone(parent);
      if (parentReads++ > 0) result.version += 1;
      return result;
    },
    installChildWorkspace: async () => structuredClone(child)
  })), /PROCESS_REVIEW_CHILD_PARENT_CHANGED/);
});

test('real saved-source reader refuses a missing or corrupt packaged bundle after a valid audit', async t => {
  const paths = directories(t);
  const fixture = await createBackgroundSourceFixture();
  const section = buildBackgroundSection(fixture);
  const document = [...fixture.core.store.documents.values()][0];
  const bundle = createLocalSourceBundle({ transactionId: fixture.transactionId,
    admissionSetId: fixture.admissionSetId, packageDocument: document,
    sourceUnits: section.source_units, orderedSection: section.ordered_section });
  saveLocalSourceBundle({ directory: paths.sourcePackage, bundle });
  const manifest = buildOrderedSectionManifest({ admission: { documents: [fixture.document],
    sourceUnits: bundle.source_units,
    documentBytes: new Map([[fixture.document.document_id, fixture.canonicalBytes]]) },
  admissionSetId: bundle.admission_set_id, orderedSection: bundle.ordered_section });
  const body = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    documents: [fixture.document],
    source_units: bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit),
    section_manifest: manifest, candidates: [], execution_coverage: { source_gaps: [] } };
  const savedSnapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
  const args = ['--source-directory', paths.source,
    '--source-package-directory', paths.sourcePackage,
    '--analysis-snapshot-id', savedSnapshot.analysis_snapshot_id];
  const dependencies = localDependencies({
    createAnalysisStore: () => ({ getSnapshot: () => savedSnapshot }),
    readAudit: () => ({ status: 'ready', candidate_source_audit_id: audit().candidate_source_audit_id,
      audit: { base_analysis_snapshot_id: savedSnapshot.analysis_snapshot_id } }),
    createSourceContextReader: require('../lib/server/phase1c-saved-source-context')
      .createSavedProcessSourceContextReader
  });
  assert.equal(JSON.parse(await captureMain(args, dependencies)).mode, 'dry-run');
  const bundleFile = path.join(paths.sourcePackage, 'local-source-bundle.json');
  const original = fs.readFileSync(bundleFile);
  fs.rmSync(bundleFile);
  await assert.rejects(main(args, dependencies), /PROCESS_REVIEW_CHILD_SOURCE_BUNDLE_INVALID/);
  fs.writeFileSync(bundleFile, '{"changed":true}\n');
  await assert.rejects(main(args, dependencies), /PROCESS_REVIEW_CHILD_SOURCE_BUNDLE_INVALID/);
  fs.writeFileSync(bundleFile, original);
});

test('reported failures are fixed allowlisted codes and never include provider details', () => {
  assert.equal(safeError(new Error('PARENT_WORKSPACE_STALE')), 'PARENT_WORKSPACE_STALE');
  assert.equal(safeError(new Error(`request failed ${SECRET}: ${JSON.stringify(snapshot())}`)),
    'PROCESS_REVIEW_CHILD_INSTALL_FAILED');
});
