'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrdinarySourceIntakeRuntime } = require('../lib/server/ordinary-source-intake-runtime');
const { contentId } = require('../lib/storylines/phase0-analysis');

const binding = {
  transaction_input: { target_identity: '0000000001', transaction_anchor: {
    issuer_cik: '0000000001', accession_number: '0000000001-26-000001',
    document_role: 'MERGER_PROXY_DEFINITIVE' }, announced_transaction_ordinal: 0 },
  source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
  source_policy: { policy_id: 'source', version: '1.0.0', digest: 'a'.repeat(64) },
  execution_policy: { policy_id: 'execution', version: '1.0.0', digest: 'b'.repeat(64) },
  assessment_partition: 'DEVELOPMENT'
};
const env = {
  STORYLINES_ANALYSIS_JOB_STORE_ENV: 'preview',
  STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ioszocoyphyxbgsugumg.supabase.co',
  STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY: 'test-only-key',
  STORYLINES_ANALYSIS_WORKER_HOST_ID: 'local-test',
  STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: JSON.stringify([
    { source_selection_key: 'test-proxy', label: 'Test proxy', binding }])
};
const selectionRevision = contentId('ordinary-source-selection-revision', {
  source_selection_key: 'test-proxy', label: 'Test proxy', binding });
const request = { source_selection_key: 'test-proxy',
  source_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm',
  request_nonce: '11111111-1111-4111-8111-111111111111', selection_revision: selectionRevision };

test('runtime connects one private store and retains the original intake on later enqueue', async () => {
  let clients = 0;
  let saved;
  let at = '2026-09-06T12:00:00.000Z';
  const runtime = createOrdinarySourceIntakeRuntime({ env, clock: () => at,
    clientFactory: (url, key, options) => {
      clients += 1;
      assert.equal(url, env.STORYLINES_ANALYSIS_JOB_SUPABASE_URL);
      assert.equal(key, env.STORYLINES_ANALYSIS_JOB_SUPABASE_SERVICE_ROLE_KEY);
      assert.deepEqual(options.auth,
        { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false });
      return {
        rpc: async (name, args) => {
          assert.equal(name, 'source_intake_ensure');
          assert.deepEqual(args.p_intake_request.binding, binding);
          saved ??= { ordinary_source_intake_id: args.p_intake_request.ordinary_source_intake_id,
            intake_request: args.p_intake_request, host_id: args.p_host_id, status: 'QUEUED',
            version: 0, created_at: args.p_created_at, updated_at: args.p_created_at,
            claim: null, outcome: null, analysis_job_id: null };
          return { data: saved, error: null };
        },
        from: table => {
          assert.equal(table, 'storyline_source_intakes');
          return { select: () => ({ eq: (field, id) => {
            assert.equal(field, 'ordinary_source_intake_id');
            if (saved) assert.equal(id, saved.ordinary_source_intake_id);
            return { maybeSingle: async () => ({ data: saved || null, error: null }) };
          } }) };
        }
      };
    } });
  const first = await runtime.enqueue(request);
  at = '2026-09-06T12:01:00.000Z';
  assert.deepEqual(await runtime.enqueue(request), first);
  assert.deepEqual(await runtime.read(first.ordinary_source_intake_id), first);
  assert.equal(clients, 1);
  assert.equal(Object.isFrozen(runtime), true);
  assert.deepEqual(runtime.listSelections(), [{ source_selection_key: 'test-proxy',
    label: 'Test proxy', source_role: binding.source_role,
    expected_source_roles: binding.expected_source_roles, selection_revision: selectionRevision }]);
});

test('invalid host, catalogue or production configuration fails before creating a client', () => {
  let clients = 0;
  for (const patch of [{ VERCEL_ENV: 'production' }, { STORYLINES_ANALYSIS_JOB_STORE_ENV: 'production' },
    { STORYLINES_ANALYSIS_JOB_SUPABASE_URL: 'https://ngbhshfsnghfwsoemshf.supabase.co' },
    { STORYLINES_ANALYSIS_WORKER_HOST_ID: '' }, { STORYLINES_ANALYSIS_WORKER_HOST_ID: 1 },
    { STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: 'not JSON' },
    { STORYLINES_SOURCE_INTAKE_SELECTIONS_JSON: '[]' }]) {
    assert.throws(() => createOrdinarySourceIntakeRuntime({ env: { ...env, ...patch },
      clientFactory: () => { clients += 1; } }),
    { message: 'ORDINARY_SOURCE_INTAKE_RUNTIME_CONFIG_INVALID' });
  }
  assert.equal(clients, 0);
});
