const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const {
  authenticateReviewer,
  createReviewerSecretHash,
  createPhase1BReviewHandler,
  parseReviewerCredentials,
  requestedReadScope,
  redactPrivateFields
} = require('../lib/server/phase1b-review-route');
const {
  createPhase1BReviewRuntime,
  createSupabasePhase1BStore,
  loadReviewStoreConfig
} = require('../lib/server/phase1b-review-store');
const { analysisSnapshot } = require('./helpers/phase1b-fixture');

const AUTH_ENV = {
  STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{
    login: 'ben', reviewer_id: 'lawyer-ben', secret: 'a-strong-review-secret-123456'
  }])
};

function request(overrides = {}) {
  return {
    method: 'GET',
    headers: { authorization: `Basic ${Buffer.from('ben:a-strong-review-secret-123456').toString('base64')}` },
    socket: { encrypted: false },
    ...overrides
  };
}

function response() {
  return {
    headers: {}, statusCode: null, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(status) { this.statusCode = status; return this; },
    json(body) { this.body = body; return this; }
  };
}

function createFakeSupabase() {
  const rows = new Map();
  return {
    rows,
    async rpc(name, args) {
      if (name === 'storyline_review_workspace_by_release') {
        return { data: [...rows.values()]
          .filter(row => Object.hasOwn(row.state?.releases || {}, args.p_storyline_release_id))
          .slice(0, 2).map(row => ({ analysis_snapshot_id: row.analysis_snapshot_id,
            version: row.version, state: structuredClone(row.state) })), error: null };
      }
      assert.equal(name, 'storyline_replay_compare_and_swap');
      const source = rows.get(args.p_source_id);
      const target = rows.get(args.p_target_id);
      if (!source || !target) return { data: null, error: { code: 'P0002', message: 'PHASE1B_WORKSPACE_NOT_FOUND' } };
      if (source.version !== args.p_expected_source_version || target.version !== args.p_expected_target_version) {
        return { data: null, error: { code: '40001', message: 'PHASE1B_STORE_STALE_VERSION' } };
      }
      target.version += 1;
      target.state = structuredClone(args.p_next_target_state);
      return { data: target.version, error: null };
    },
    from() {
      const filters = [];
      let operation = 'select';
      let patch = null;
      const query = {
        select() { return query; },
        eq(field, value) { filters.push([field, value]); return query; },
        update(value) { operation = 'update'; patch = structuredClone(value); return query; },
        async maybeSingle() {
          const row = [...rows.values()].find((candidate) => filters.every(([field, value]) => candidate[field] === value));
          if (operation === 'update' && row) Object.assign(row, patch);
          return { data: row ? structuredClone(row) : null, error: null };
        },
        async upsert(row, options) {
          const existing = [...rows.values()].find((candidate) => candidate.analysis_snapshot_id === row.analysis_snapshot_id || candidate.workspace_key === row.workspace_key);
          if (!existing || !options.ignoreDuplicates) rows.set(row.analysis_snapshot_id, structuredClone(row));
          return { data: null, error: null };
        }
      };
      return query;
    }
  };
}

function createPGliteSupabase(database) {
  const allowedColumns = new Set(['analysis_snapshot_id', 'workspace_key', 'version']);
  return {
    from(table) {
      assert.equal(table, 'storyline_review_workspaces');
      const filters = [];
      let operation = 'select';
      let patch = null;
      let selected = '*';
      const query = {
        select(columns = '*') { selected = columns; return query; },
        eq(field, value) {
          assert.equal(allowedColumns.has(field), true);
          filters.push([field, value]);
          return query;
        },
        update(value) { operation = 'update'; patch = structuredClone(value); return query; },
        async maybeSingle() {
          const where = filters.map(([field], index) => `${field} = $${index + 1}`).join(' and ');
          const filterValues = filters.map(([, value]) => value);
          try {
            if (operation === 'update') {
              const result = await database.query(
                `update public.storyline_review_workspaces set version = $${filterValues.length + 1}, state = $${filterValues.length + 2}::jsonb, updated_at = $${filterValues.length + 3} where ${where} returning ${selected}`,
                [...filterValues, patch.version, JSON.stringify(patch.state), patch.updated_at]
              );
              return { data: result.rows[0] || null, error: null };
            }
            const result = await database.query(`select ${selected} from public.storyline_review_workspaces where ${where} limit 1`, filterValues);
            return { data: result.rows[0] || null, error: null };
          } catch (error) {
            return { data: null, error: { code: error.code, message: error.message } };
          }
        },
        async upsert(row, options) {
          assert.equal(options.onConflict, 'workspace_key');
          assert.equal(options.ignoreDuplicates, true);
          try {
            await database.query(
              'insert into public.storyline_review_workspaces (workspace_key, analysis_snapshot_id, transaction_id, version, state) values ($1, $2, $3, $4, $5::jsonb) on conflict (workspace_key) do nothing',
              [row.workspace_key, row.analysis_snapshot_id, row.transaction_id, row.version, JSON.stringify(row.state)]
            );
            return { data: null, error: null };
          } catch (error) {
            return { data: null, error: { code: error.code, message: error.message } };
          }
        }
      };
      return query;
    }
  };
}

test('reviewer identity comes only from a valid server credential', () => {
  assert.deepEqual(authenticateReviewer(request(), AUTH_ENV), { reviewer_id: 'lawyer-ben' });
  assert.throws(() => authenticateReviewer(request({ headers: { authorization: `Basic ${Buffer.from('ben:wrong-secret').toString('base64')}` } }), AUTH_ENV), /AUTH_REQUIRED/);
  assert.equal(JSON.stringify(redactPrivateFields({ reviewer_id: 'secret-id', nested: { sealed_by: 'secret-id', value: 1 } })).includes('secret-id'), false);
});

test('reviewer authentication accepts a versioned scrypt hash without storing the password', () => {
  const password = 'hashed-review-fixture';
  const firstHash = createReviewerSecretHash(password);
  const secondHash = createReviewerSecretHash(password);
  assert.match(firstHash, /^scrypt\$v1\$32768\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
  assert.notEqual(firstHash, secondHash);
  assert.equal(firstHash.includes(password), false);
  const env = {
    ...AUTH_ENV,
    VERCEL_ENV: 'preview',
    STORYLINES_REVIEWER_SECRET_HASH_OVERRIDES_JSON: JSON.stringify({ ben: firstHash })
  };
  const authenticated = request({
    headers: { authorization: `Basic ${Buffer.from(`ben:${password}`).toString('base64')}` }
  });
  const denied = request({
    headers: { authorization: `Basic ${Buffer.from('ben:wrong-fixture-password').toString('base64')}` }
  });
  assert.deepEqual(authenticateReviewer(authenticated, env), { reviewer_id: 'lawyer-ben' });
  assert.throws(() => authenticateReviewer(denied, env), /AUTH_REQUIRED/);
  assert.throws(() => authenticateReviewer(request(), env), /AUTH_REQUIRED/);
});

test('reviewer hash overrides preserve other users and cannot add an identity', () => {
  const password = 'another-review-fixture';
  const env = {
    VERCEL_ENV: 'preview',
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
      { login: 'ben', reviewer_id: 'lawyer-ben', secret: 'a-strong-review-secret-123456' },
      { login: 'alex', reviewer_id: 'lawyer-alex', secret: 'another-strong-review-secret-123456' }
    ]),
    STORYLINES_REVIEWER_SECRET_HASH_OVERRIDES_JSON: JSON.stringify({
      ben: createReviewerSecretHash(password)
    })
  };
  const ben = request({
    headers: { authorization: `Basic ${Buffer.from(`ben:${password}`).toString('base64')}` }
  });
  const alex = request({
    headers: { authorization: `Basic ${Buffer.from('alex:another-strong-review-secret-123456').toString('base64')}` }
  });
  assert.deepEqual(authenticateReviewer(ben, env), { reviewer_id: 'lawyer-ben' });
  assert.deepEqual(authenticateReviewer(alex, env), { reviewer_id: 'lawyer-alex' });
  assert.throws(() => authenticateReviewer(ben, {
    ...env,
    STORYLINES_REVIEWER_SECRET_HASH_OVERRIDES_JSON: JSON.stringify({
      unknown: createReviewerSecretHash(password)
    })
  }), /CREDENTIALS_INVALID/);
});

test('reviewer credentials reject mixed and malformed hash overrides', () => {
  const validHash = createReviewerSecretHash('another-review-fixture');
  const invalidOverrides = [
    JSON.stringify({ ben: validHash.replace('$v1$', '$v2$') }),
    JSON.stringify({ ben: validHash.replace('$32768$', '$16384$') }),
    JSON.stringify({ ben: `${validHash}00` }),
    JSON.stringify([]),
    JSON.stringify({})
  ];
  for (const override of invalidOverrides) {
    assert.throws(() => parseReviewerCredentials({
      ...AUTH_ENV,
      VERCEL_ENV: 'preview',
      STORYLINES_REVIEWER_SECRET_HASH_OVERRIDES_JSON: override
    }), /CREDENTIALS_INVALID/);
  }
  assert.throws(() => parseReviewerCredentials({
    ...AUTH_ENV,
    VERCEL_ENV: 'production',
    STORYLINES_REVIEWER_SECRET_HASH_OVERRIDES_JSON: JSON.stringify({ ben: validHash })
  }), /CREDENTIALS_INVALID/);
  assert.throws(() => parseReviewerCredentials({
    STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([{
      login: 'ben', reviewer_id: 'lawyer-ben', secret: 'a-strong-review-secret-123456',
      secret_hash: validHash
    }])
  }), /CREDENTIALS_INVALID/);
  assert.throws(() => createReviewerSecretHash('short'), /REVIEWER_SECRET_INVALID/);
});

test('review store configuration refuses production, the known production project and missing opt-in', () => {
  const base = {
    STORYLINES_REVIEW_STORE_ENV: 'preview',
    STORYLINES_REVIEW_SUPABASE_URL: 'https://nonproductionproject.supabase.co',
    STORYLINES_REVIEW_SUPABASE_SERVICE_ROLE_KEY: 'server-secret'
  };
  assert.deepEqual(loadReviewStoreConfig(base), { url: base.STORYLINES_REVIEW_SUPABASE_URL, serviceKey: 'server-secret' });
  assert.throws(() => loadReviewStoreConfig({ ...base, VERCEL_ENV: 'production' }), /PRODUCTION_WRITES_FORBIDDEN/);
  assert.throws(() => loadReviewStoreConfig({ ...base, STORYLINES_REVIEW_STORE_ENV: undefined }), /NONPRODUCTION_STORE_REQUIRED/);
  assert.throws(() => loadReviewStoreConfig({ ...base, STORYLINES_REVIEW_SUPABASE_URL: 'https://ngbhshfsnghfwsoemshf.supabase.co/' }), /MUST_BE_SEPARATE/);
});

test('database compare-and-swap allows one concurrent writer and preserves the winner', async () => {
  const client = createFakeSupabase();
  const store = createSupabasePhase1BStore({ client });
  const snapshot = analysisSnapshot();
  await store.ensureWorkspace(snapshot);
  const initial = await store.readVersioned(snapshot.analysis_snapshot_id);
  const first = structuredClone(initial.state);
  first.overlay_head_id = 'winner-one';
  const second = structuredClone(initial.state);
  second.overlay_head_id = 'winner-two';
  const results = await Promise.allSettled([
    store.compareAndSwap(snapshot.analysis_snapshot_id, 0, first),
    store.compareAndSwap(snapshot.analysis_snapshot_id, 0, second)
  ]);
  assert.equal(results.filter((row) => row.status === 'fulfilled').length, 1);
  assert.equal(results.filter((row) => row.status === 'rejected')[0].reason.message, 'PHASE1B_STORE_STALE_VERSION');
  assert.equal(['winner-one', 'winner-two'].includes((await store.read(snapshot.analysis_snapshot_id)).overlay_head_id), true);
});

test('database release locator reads one historical workspace directly and rejects duplicates', async () => {
  const client = createFakeSupabase();
  const store = createSupabasePhase1BStore({ client });
  const first = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:release-one' });
  const second = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:release-two' });
  await store.ensureWorkspace(first, 'release-one');
  await store.ensureWorkspace(second, 'release-two');
  const firstEntry = await store.readVersioned(first.analysis_snapshot_id);
  const firstState = structuredClone(firstEntry.state);
  firstState.releases['storyline-release:historical'] = { storyline_release_id: 'storyline-release:historical' };
  await store.compareAndSwap(first.analysis_snapshot_id, firstEntry.version, firstState);
  assert.equal((await store.readByStorylineReleaseId('storyline-release:historical')).analysis_snapshot_id,
    first.analysis_snapshot_id);
  assert.equal(await store.readByStorylineReleaseId('storyline-release:missing'), null);
  const secondEntry = await store.readVersioned(second.analysis_snapshot_id);
  const secondState = structuredClone(secondEntry.state);
  secondState.releases['storyline-release:historical'] = { storyline_release_id: 'storyline-release:historical' };
  await store.compareAndSwap(second.analysis_snapshot_id, secondEntry.version, secondState);
  await assert.rejects(store.readByStorylineReleaseId('storyline-release:historical'),
    /PHASE1B_RELEASE_LOCATION_AMBIGUOUS/);
});

test('release locator migration is invoker-only, bounded and granted only to service role', () => {
  const migration = fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260906045108_storyline_release_read_locator.sql'), 'utf8');
  const rollback = fs.readFileSync(path.join(__dirname, '..', 'migrations',
    '20260906045108_storyline_release_read_locator_down'), 'utf8');
  assert.match(migration, /using gin \(\(state -> 'releases'\)\)/);
  assert.match(migration, /security invoker/);
  assert.match(migration, /set search_path = ''/);
  assert.match(migration, /limit 2/);
  assert.match(migration, /from public, anon, authenticated/);
  assert.match(migration, /to service_role/);
  assert.doesNotMatch(migration, /security definer/);
  assert.match(rollback, /drop function if exists public\.storyline_review_workspace_by_release\(text\)/);
  assert.match(rollback, /drop index if exists public\.storyline_review_workspaces_releases_gin/);
  assert.doesNotMatch(rollback, /drop table|delete from|truncate/i);
});

test('concurrent first initialisers converge on the workspace-key winner', async () => {
  const client = createFakeSupabase();
  const store = createSupabasePhase1BStore({ client });
  const first = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:first' });
  const second = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:second' });
  const selected = await Promise.all([
    store.ensureWorkspace(first, 'metsera-phase1b'),
    store.ensureWorkspace(second, 'metsera-phase1b')
  ]);
  assert.equal(selected[0].analysis_snapshot_id, selected[1].analysis_snapshot_id);
  assert.equal(client.rows.size, 1);
  assert.equal(['analysis-snapshot:first', 'analysis-snapshot:second'].includes(selected[0].analysis_snapshot_id), true);
});

test('database replay compare-and-swap checks source and target versions together', async () => {
  const client = createFakeSupabase();
  const store = createSupabasePhase1BStore({ client });
  const source = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:source' });
  const target = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:target' });
  await store.ensureWorkspace(source, 'source');
  await store.ensureWorkspace(target, 'target');
  const next = (await store.readVersioned(target.analysis_snapshot_id)).state;
  next.overlay_head_id = 'replayed';
  await store.compareAndSwap(source.analysis_snapshot_id, 0, (await store.read(source.analysis_snapshot_id)));
  await assert.rejects(store.compareAndSwapPair({ sourceKey: source.analysis_snapshot_id, expectedSourceVersion: 0, targetKey: target.analysis_snapshot_id, expectedTargetVersion: 0, nextTargetState: next }), /STALE_VERSION/);
  assert.equal((await store.read(target.analysis_snapshot_id)).overlay_head_id, null);
});

test('fresh server runtime reopens the stable workspace without fetching or reminting the source snapshot', async () => {
  const client = createFakeSupabase();
  const snapshot = analysisSnapshot();
  const first = await createPhase1BReviewRuntime({ client, snapshot });
  const accepted = await first.review.appendReviewDecision({
    analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: 'candidate-bid', decision: 'ACCEPT',
    expected_overlay_head_id: null, reviewer_id: 'lawyer-ben', reason: 'Confirmed.'
  });
  const deferred = await first.review.appendReviewDecision({
    analysis_snapshot_id: snapshot.analysis_snapshot_id, candidate_id: 'candidate-context', decision: 'DEFER',
    expected_overlay_head_id: accepted.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Outside this slice.'
  });
  const coverage = await first.review.confirmCoverage({
    analysis_snapshot_id: snapshot.analysis_snapshot_id, concept_id: 'bid.proposal', coverage_state: 'PARTIAL',
    source_roles: snapshot.admission_scope.source_roles,
    governed_source_unit_ids: snapshot.admission_scope.governed_source_unit_ids,
    sec_cutoff: snapshot.admission_scope.sec_cutoff,
    expected_overlay_head_id: deferred.review_overlay_id, reviewer_id: 'lawyer-ben', reason: 'Two passages reviewed.'
  });
  const sealed = await first.review.sealReviewedStoryline({
    analysis_snapshot_id: snapshot.analysis_snapshot_id, expected_overlay_head_id: deferred.review_overlay_id,
    coverage_confirmation_ids: [coverage.coverage_confirmation_id], reviewer_id: 'lawyer-ben'
  });
  const release = await first.review.publishReviewedStoryline({
    analysis_snapshot_id: snapshot.analysis_snapshot_id, reviewed_snapshot_id: sealed.reviewed_snapshot_id,
    parent_release_id: null, expected_active_release_id: null, reviewer_id: 'lawyer-ben'
  });
  await first.review.activateStorylineRelease({
    analysis_snapshot_id: snapshot.analysis_snapshot_id, storyline_release_id: release.storyline_release_id,
    expected_active_release_id: null, reviewer_id: 'lawyer-ben'
  });
  let sourceFetches = 0;
  const restarted = await createPhase1BReviewRuntime({
    client,
    snapshotFactory: async () => { sourceFetches += 1; throw new Error('must not fetch'); }
  });
  const workspace = await restarted.review.getReviewWorkspace({ analysis_snapshot_id: restarted.analysis_snapshot_id });
  assert.equal(sourceFetches, 0);
  assert.equal(workspace.overlay_head_id, deferred.review_overlay_id);
  assert.equal(workspace.release_pointer.active_release_id, release.storyline_release_id);
  assert.equal(workspace.releases.length, 1);
  assert.equal(restarted.analysis_snapshot_id, snapshot.analysis_snapshot_id);
});

test('a rejected POST origin fails before runtime initialisation and a reviewer id in the body is ignored', async () => {
  let runtimeCalls = 0;
  const runtimeProvider = async () => {
    runtimeCalls += 1;
    return {
      analysis_snapshot_id: 'analysis-snapshot:metsera-1',
      review: { appendReviewDecision: async (input) => input }
    };
  };
  const handler = createPhase1BReviewHandler({ runtimeProvider, env: AUTH_ENV });
  const denied = response();
  await handler(request({ method: 'POST', headers: { ...request().headers, host: 'review.example.com', origin: 'https://evil.example.com', 'x-forwarded-proto': 'https' }, body: { action: 'decision' } }), denied);
  assert.equal(denied.statusCode, 403);
  assert.equal(runtimeCalls, 0);
  assert.equal(denied.headers['Cache-Control'], 'private, no-store, max-age=0');

  const allowed = response();
  await handler(request({ method: 'POST', headers: { ...request().headers, host: 'review.example.com', origin: 'https://review.example.com', 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' }, body: { action: 'decision', analysis_snapshot_id: 'analysis-snapshot:metsera-1', reviewer_id: 'attacker' } }), allowed);
  assert.equal(allowed.statusCode, 200);
  assert.equal(JSON.stringify(allowed.body).includes('lawyer-ben'), false);
  assert.equal(JSON.stringify(allowed.body).includes('attacker'), false);
  assert.equal(allowed.headers.Vary, 'Authorization');
});

test('publish_reviewed route action uses the authenticated reviewer and returns the atomic result', async () => {
  let received;
  const handler = createPhase1BReviewHandler({
    env: AUTH_ENV,
    runtimeProvider: async () => ({
      analysis_snapshot_id: 'analysis-snapshot:metsera-1',
      review: { publishReviewedVersion: async (input) => { received = input; return { storyline_release_id: 'release:one' }; } }
    })
  });
  const result = response();
  await handler(request({
    method: 'POST',
    headers: { ...request().headers, host: 'review.example.com', origin: 'https://review.example.com', 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' },
    body: { action: 'publish_reviewed', analysis_snapshot_id: 'analysis-snapshot:metsera-1', reviewer_id: 'attacker', expected_store_version: 4, expected_overlay_head_id: 'overlay:four', publication_confirmation_id: 'publication-confirmation:digest' }
  }), result);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.storyline_release_id, 'release:one');
  assert.equal(received.reviewer_id, 'lawyer-ben');
  assert.equal(received.expected_store_version, 4);
  assert.equal(received.publication_confirmation_id, 'publication-confirmation:digest');
  assert.equal(JSON.stringify(result.body).includes('attacker'), false);
});

test('disposable Postgres route reopens, edits and publishes one preserved successor with safe retries', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-publication-route-pg-'));
  const database = new PGlite(directory);
  t.after(async () => {
    await database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const migration = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20260905135935_phase1b_review_store.sql'), 'utf8');
  await database.exec('create role anon; create role authenticated; create role service_role;');
  await database.exec(migration);
  const client = createPGliteSupabase(database);
  const snapshot = analysisSnapshot();
  const runtime = await createPhase1BReviewRuntime({ client, snapshot });
  const accepted = await runtime.review.appendReviewDecision({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: 'candidate-bid',
    decision: 'ACCEPT',
    expected_overlay_head_id: null,
    reviewer_id: 'lawyer-ben',
    reason: 'Confirmed.'
  });
  await runtime.review.appendReviewDecision({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: 'candidate-context',
    decision: 'DEFER',
    expected_overlay_head_id: accepted.review_overlay_id,
    reviewer_id: 'lawyer-ben',
    reason: 'Outside this slice.'
  });
  let workspace = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const first = await runtime.review.publishReviewedVersion({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    publication_confirmation_id: workspace.publication_summary.publication_confirmation_id,
    expected_store_version: workspace.publication_summary.expected_store_version,
    expected_overlay_head_id: workspace.publication_summary.expected_overlay_head_id,
    expected_active_release_id: null,
    reviewer_id: 'lawyer-ben'
  });
  const preservedFirst = await runtime.review.getStorylineRelease({
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    storyline_release_id: first.storyline_release_id
  });
  const handler = createPhase1BReviewHandler({ env: AUTH_ENV, runtimeProvider: async () => runtime });
  const headers = { ...request().headers, host: 'review.example.com', origin: 'https://review.example.com', 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' };

  workspace = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const reopenedResponse = response();
  await handler(request({ method: 'POST', headers, body: {
    action: 'reopen',
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    storyline_release_id: first.storyline_release_id,
    candidate_id: 'candidate-bid',
    expected_overlay_head_id: workspace.overlay_head_id,
    reason: 'Prepare successor.'
  } }), reopenedResponse);
  assert.equal(reopenedResponse.statusCode, 200);
  const blockedWorkspace = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });

  const editedResponse = response();
  await handler(request({ method: 'POST', headers, body: {
    action: 'decision',
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    candidate_id: 'candidate-bid',
    decision: 'EDIT',
    edited_value: { ...snapshot.candidates[0].value, consideration: 'Corrected successor consideration' },
    expected_overlay_head_id: blockedWorkspace.overlay_head_id,
    reason: 'Corrected.'
  } }), editedResponse);
  assert.equal(editedResponse.statusCode, 200);

  const staleResponse = response();
  await handler(request({ method: 'POST', headers, body: {
    action: 'publish_reviewed',
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    publication_confirmation_id: blockedWorkspace.publication_summary.publication_confirmation_id,
    expected_store_version: blockedWorkspace.publication_summary.expected_store_version,
    expected_overlay_head_id: blockedWorkspace.publication_summary.expected_overlay_head_id,
    expected_active_release_id: first.storyline_release_id
  } }), staleResponse);
  assert.equal(staleResponse.statusCode, 409);
  assert.equal((await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id })).release_pointer.active_release_id, first.storyline_release_id);

  const ready = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  const body = {
    action: 'publish_reviewed',
    analysis_snapshot_id: snapshot.analysis_snapshot_id,
    publication_confirmation_id: ready.publication_summary.publication_confirmation_id,
    expected_store_version: ready.publication_summary.expected_store_version,
    expected_overlay_head_id: ready.publication_summary.expected_overlay_head_id,
    expected_active_release_id: first.storyline_release_id
  };
  const published = response();
  await handler(request({ method: 'POST', headers, body }), published);
  assert.equal(published.statusCode, 200);
  const retry = response();
  await handler(request({ method: 'POST', headers, body }), retry);
  assert.deepEqual(retry.body, published.body);
  workspace = await runtime.review.getReviewWorkspace({ analysis_snapshot_id: snapshot.analysis_snapshot_id });
  assert.equal(workspace.release_pointer.active_release_id, published.body.storyline_release_id);
  assert.equal(workspace.release_pointer.former_release_id, first.storyline_release_id);
  assert.equal(workspace.releases.length, 2);
  assert.deepEqual(await runtime.review.getStorylineRelease({ analysis_snapshot_id: snapshot.analysis_snapshot_id, storyline_release_id: first.storyline_release_id }), preservedFirst);
});

test('comment identity is server-bound and redacted from the response', async () => {
  let received;
  const handler = createPhase1BReviewHandler({
    env: AUTH_ENV,
    runtimeProvider: async () => ({
      analysis_snapshot_id: 'analysis-snapshot:metsera-1',
      review: { appendReviewComment: async (input) => { received = input; return { review_comment_id: 'comment-1', text: input.text, reviewer_id: input.reviewer_id, created_at: '2026-09-05T14:00:00.000Z' }; } }
    })
  });
  const saved = response();
  await handler(request({
    method: 'POST',
    headers: { ...request().headers, host: 'review.example.com', origin: 'https://review.example.com', 'x-forwarded-proto': 'https', 'sec-fetch-site': 'same-origin' },
    body: { action: 'comment', analysis_snapshot_id: 'analysis-snapshot:metsera-1', expected_store_version: 0, text: 'Private note.', reviewer_id: 'attacker' }
  }), saved);
  assert.equal(saved.statusCode, 200);
  assert.equal(received.reviewer_id, 'lawyer-ben');
  assert.equal(saved.body.text, 'Private note.');
  assert.equal('reviewer_id' in saved.body, false);
  assert.equal(JSON.stringify(saved.body).includes('attacker'), false);
});

test('an unauthenticated read is challenged before the runtime can fetch or write', async () => {
  let runtimeCalls = 0;
  const handler = createPhase1BReviewHandler({
    env: AUTH_ENV,
    runtimeProvider: async () => { runtimeCalls += 1; throw new Error('must not initialise'); }
  });
  const denied = response();
  await handler(request({ headers: {} }), denied);
  assert.equal(denied.statusCode, 401);
  assert.match(denied.headers['WWW-Authenticate'], /^Basic realm=/);
  assert.equal(runtimeCalls, 0);
  await handler(request({ headers: {}, query: { context: '1' } }), response());
  assert.equal(runtimeCalls, 0);
});

test('source context is an authenticated read and changed bytes are refused without a workspace mutation', async () => {
  let sourceCalls = 0;
  let fail = false;
  const context = { analysis_snapshot_id: 'analysis-snapshot:metsera-1', verification_state: 'MATCHES_SAVED_SOURCE', passages: [] };
  const handler = createPhase1BReviewHandler({
    env: AUTH_ENV,
    runtimeProvider: async () => ({
      readSourceContext: async () => {
        sourceCalls += 1;
        if (fail) throw new Error('SOURCE_CONTEXT_BYTES_MISMATCH');
        return context;
      },
      review: new Proxy({}, { get() { throw new Error('must not invoke review mutation'); } })
    })
  });
  const result = response();
  await handler(request({ query: { context: '1' } }), result);
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, context);
  assert.equal(result.headers['Cache-Control'], 'private, no-store, max-age=0');
  fail = true;
  const refused = response();
  await handler(request({ query: { context: '1' } }), refused);
  assert.equal(refused.statusCode, 422);
  assert.equal(refused.body.error, 'SOURCE_CONTEXT_BYTES_MISMATCH');
  assert.equal(sourceCalls, 2);
});

test('scoped reads use one exact authenticated scope and never invoke review state', async () => {
  const runId = `analysis-run:${'a'.repeat(64)}`;
  const releaseId = `storyline-release:${'b'.repeat(64)}`;
  const evidenceId = `evidence-span:${'c'.repeat(64)}`;
  assert.deepEqual(requestedReadScope({ query: { analysis_run_id: runId } }),
    { analysis_run_id: runId });
  assert.deepEqual(requestedReadScope({ query: { storyline_release_id: releaseId } }),
    { storyline_release_id: releaseId });
  assert.equal(requestedReadScope({ query: {} }), null);
  assert.equal(requestedReadScope({ query: { workspace: 'metsera-phase1c-process', context: '1' } }), null);
  for (const query of [
    { bogus: '1' },
    { context: '2' },
    { analysis_run_id: runId, storyline_release_id: releaseId },
    { analysis_run_id: [runId] },
    { analysis_run_id: runId, context: '1' },
    { analysis_run_id: runId, extra: 'not-allowed' },
    { evidence_span_id: evidenceId }
  ]) assert.throws(() => requestedReadScope({ query }), /READ_SCOPE_REQUEST_INVALID/);

  const calls = [];
  let runtimeCalls = 0;
  const runtimeProvider = async () => {
    runtimeCalls += 1;
    return {
      readStorylineScope: async scope => { calls.push(['scope', scope]); return {
        schema: 'storylines-read-scope/1.0.0', read_scope: scope, facts: [], proposals: [],
        published_by: 'private-reviewer'
      }; },
      readStorylineEvidence: async (scope, id) => { calls.push(['evidence', scope, id]); return {
        schema: 'storylines-scoped-evidence/1.0.0', read_scope: scope,
        evidence_span_id: id, quotation: 'Exact evidence.'
      }; },
      review: new Proxy({}, { get() { throw new Error('review state must not be read'); } })
    };
  };
  const handler = createPhase1BReviewHandler({ env: AUTH_ENV, runtimeProvider });
  const draft = response();
  await handler(request({ query: { workspace: 'metsera-phase1c-process', analysis_run_id: runId } }), draft);
  assert.equal(draft.statusCode, 200);
  assert.deepEqual(draft.body.read_scope, { analysis_run_id: runId });
  assert.equal(Object.hasOwn(draft.body, 'published_by'), false);
  const evidence = response();
  await handler(request({ query: { workspace: 'metsera-phase1c-process', storyline_release_id:
    releaseId, evidence_span_id: evidenceId } }), evidence);
  assert.equal(evidence.statusCode, 200);
  assert.deepEqual(evidence.body.read_scope, { storyline_release_id: releaseId });
  assert.deepEqual(calls, [['scope', { analysis_run_id: runId }],
    ['evidence', { storyline_release_id: releaseId }, evidenceId]]);

  const invalid = response();
  await handler(request({ query: { analysis_run_id: runId, storyline_release_id: releaseId } }), invalid);
  assert.equal(invalid.statusCode, 422);
  assert.equal(runtimeCalls, 2);
  const denied = response();
  await handler(request({ headers: {}, query: { analysis_run_id: runId } }), denied);
  assert.equal(denied.statusCode, 401);
  assert.equal(runtimeCalls, 2);

  const scopedPost = response();
  await handler(request({ method: 'POST', query: { analysis_run_id: runId },
    body: { action: 'comment' } }), scopedPost);
  assert.equal(scopedPost.statusCode, 405);
  assert.deepEqual(scopedPost.body, { error: 'read_scope_read_only' });
  assert.equal(runtimeCalls, 2);

  const unknownPost = response();
  await handler(request({ method: 'POST', query: { bogus: '1' },
    body: { action: 'comment' } }), unknownPost);
  assert.equal(unknownPost.statusCode, 422);
  assert.deepEqual(unknownPost.body, { error: 'READ_SCOPE_REQUEST_INVALID' });
  assert.equal(runtimeCalls, 2);
});

test('migration executes, preserves state after restart, denies browser roles and rolls back in disposable Postgres', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'storylines-phase1b-pg-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const up = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20260905135935_phase1b_review_store.sql'), 'utf8');
  const down = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20260905135935_phase1b_review_store_down'), 'utf8').trim();
  let database = new PGlite(directory);
  await database.exec('create role anon; create role authenticated; create role service_role;');
  await database.exec(up);
  const snapshot = analysisSnapshot();
  const state = JSON.stringify(require('../lib/storylines/phase1b-store').initialState(snapshot));
  await database.query('insert into public.storyline_review_workspaces (workspace_key, analysis_snapshot_id, transaction_id, state) values ($1, $2, $3, $4::jsonb)', ['metsera-phase1b', snapshot.analysis_snapshot_id, snapshot.transaction_id, state]);
  const privileges = await database.query("select has_table_privilege('anon', 'public.storyline_review_workspaces', 'select') as anon_select, has_table_privilege('authenticated', 'public.storyline_review_workspaces', 'update') as authenticated_update, has_table_privilege('service_role', 'public.storyline_review_workspaces', 'select,insert,update') as service_access, has_function_privilege('anon', 'public.storyline_replay_compare_and_swap(text,bigint,text,bigint,jsonb)', 'execute') as anon_replay, has_function_privilege('service_role', 'public.storyline_replay_compare_and_swap(text,bigint,text,bigint,jsonb)', 'execute') as service_replay");
  assert.deepEqual(privileges.rows[0], { anon_select: false, authenticated_update: false, service_access: true, anon_replay: false, service_replay: true });
  const targetSnapshot = analysisSnapshot({ analysis_snapshot_id: 'analysis-snapshot:migration-target' });
  const targetState = JSON.stringify(require('../lib/storylines/phase1b-store').initialState(targetSnapshot));
  await database.query('insert into public.storyline_review_workspaces (workspace_key, analysis_snapshot_id, transaction_id, state) values ($1, $2, $3, $4::jsonb)', ['migration-target', targetSnapshot.analysis_snapshot_id, targetSnapshot.transaction_id, targetState]);
  await database.query('update public.storyline_review_workspaces set version = 1 where analysis_snapshot_id = $1', [snapshot.analysis_snapshot_id]);
  await assert.rejects(database.query('select public.storyline_replay_compare_and_swap($1, $2, $3, $4, $5::jsonb)', [snapshot.analysis_snapshot_id, 0, targetSnapshot.analysis_snapshot_id, 0, targetState]), /PHASE1B_STORE_STALE_VERSION/);
  const unchangedTarget = await database.query('select version from public.storyline_review_workspaces where analysis_snapshot_id = $1', [targetSnapshot.analysis_snapshot_id]);
  assert.equal(unchangedTarget.rows[0].version, 0);
  await database.close();

  database = new PGlite(directory);
  const preserved = await database.query("select workspace_key, analysis_snapshot_id, version, state from public.storyline_review_workspaces where workspace_key = 'metsera-phase1b'");
  assert.equal(preserved.rows.length, 1);
  assert.equal(preserved.rows[0].state.analysis_snapshot.analysis_snapshot_id, snapshot.analysis_snapshot_id);
  await database.exec(down);
  const removed = await database.query("select to_regclass('public.storyline_review_workspaces') as relation");
  assert.equal(removed.rows[0].relation, null);
  await database.close();
});
