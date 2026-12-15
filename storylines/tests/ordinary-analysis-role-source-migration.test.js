'use strict';
const { createOrdinarySourceIntakeRequest } = require('../lib/storylines/ordinary-source-intake-request');
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const jobs = require('../lib/storylines/ordinary-analysis-job');
const { ordinaryAnalysisProfileIdentity } = require('../lib/storylines/ordinary-analysis-worker');
const profile = require('../lib/storylines/phase2-proposal-origin-profile').PROPOSAL_ORIGIN_PROCESS_PROFILE;
const migration = '20261019224447_ordinary_analysis_role_source_selection.sql';
test('role selection versions are exact and null, missing and wrong types refuse', async (t) => {
    const db = await setup(t);
    for (const version of ['ordinary-role-source-selection/1', 'ordinary-role-source-selection/2']) {
        for (const evidence of [true, false]) {
            const b = binding(evidence);
            b.role_source_selection.version = version;
            const j = make(b, undefined, version + '/' + evidence);
            assert.equal(await valid(db, j), true);
            assert.deepEqual(await ensure(db, j), j);
        }
    }
    const paths = [['schema'], ['public'], ['binding'], ['binding', 'assessment_partition'], ['binding', 'extraction_prompt_version'], ['binding', 'extraction_profile_identity'], ['binding', 'role_source_selection'], ['binding', 'role_source_selection', 'version'], ['binding', 'role_source_selection', 'selection_id']];
    for (const keys of paths)
        for (const bad of [undefined, null, 0, [], {}, 'unknown']) {
            const j = structuredClone(make());
            let target = j.request;
            for (const key of keys.slice(0, -1))
                target = target[key];
            if (bad === undefined)
                delete target[keys.at(-1)];
            else
                target[keys.at(-1)] = bad;
            assert.equal(await valid(db, j), false, keys.join('.') + ' ' + JSON.stringify(bad));
        }
    for (const bad of [undefined, 0, [], {}, 'unknown']) {
        const j = structuredClone(make());
        if (bad === undefined)
            delete j.request.binding.role_source_selection.persistent_source_evidence;
        else
            j.request.binding.role_source_selection.persistent_source_evidence = bad;
        assert.equal(await valid(db, j), false);
    }
    for (const schema of ['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0']) {
        const j = structuredClone(make());
        j.schema = 'storylines-ordinary-analysis-job/' + schema;
        j.request.schema = j.schema.replace('-job/', '-job-request/');
        assert.equal(await valid(db, j), false);
    }
});
test('role selection migration retains stored legacy jobs and accepts legacy retry requests', async (t) => {
    const db = await setup(t);
    await db.exec('reset role');
    await db.exec(sql('20261019224447_ordinary_analysis_role_source_selection_down'));
    await db.exec('set role service_role');
    const b = binding();
    delete b.role_source_selection;
    delete b.extraction_prompt_version;
    b.extraction_profile_identity = ordinaryAnalysisProfileIdentity(require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE);
    const parent = make(b, undefined, 'intake/' + intakeRequest().ordinary_source_intake_id.split(':')[1]);
    const saved = await ensure(db, parent);
    await db.exec('reset role');
    await db.exec(sql(migration));
    await db.exec('set role service_role');
    assert.deepEqual(await ensure(db, parent), saved);
    const child = jobs.createOrdinaryAnalysisRetryJob({ parent: { ...parent, status: 'FAILED', version: 2, updated_at: parent.updated_at, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } }, ordinary_source_intake_id: intakeRequest().ordinary_source_intake_id, request_nonce: '22222222-2222-4222-8222-222222222222', clock: () => parent.updated_at });
    assert.equal(child.schema, 'storylines-ordinary-analysis-job/1.2.0');
    assert.equal(await valid(db, child), true);
});
test('role selection rollback refuses saved new jobs and preserves previous prompt support', async (t) => {
    const db = await setup(t);
    const down = sql('20261019224447_ordinary_analysis_role_source_selection_down');
    await db.exec('reset role');
    await db.exec(down);
    await db.exec('set role service_role');
    await assert.rejects(ensure(db, make()), /INPUT_INVALID/);
    await db.exec('reset role');
    await db.exec(sql(migration));
    await db.exec('set role service_role');
    const saved = await ensure(db, make());
    await db.exec('reset role');
    await assert.rejects(db.exec(down), /ROLE_SOURCE_SELECTION_ROLLBACK_REFUSED_NONEMPTY/);
    await db.exec('set role service_role');
    assert.deepEqual(await ensure(db, make()), saved);
    const checks = await db.query("select prosecdef, proconfig from pg_proc where oid = 'public.storyline_ensure_analysis_job(jsonb)'::regprocedure");
    assert.equal(checks.rows[0].prosecdef, false);
    assert.deepEqual(checks.rows[0].proconfig, ['search_path=""']);
});
const predecessors = ['20260906071647_ordinary_analysis_jobs.sql', '20260906103108_shared_source_registry.sql', '20260906111207_ordinary_source_intakes.sql', '20260906153142_bind_ordinary_analysis_assessment_partition.sql', '20260906231333_ordinary_analysis_failed_job_recovery.sql', '20260907225213_ordinary_analysis_serving_attachments.sql', '20260910125817_combined_ordinary_analysis_storage.sql', '20261018222940_ordinary_analysis_prompt_selection.sql'];
const sql = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations', name), 'utf8');
async function setup(t) { const db = new PGlite(); t.after(() => db.close()); await db.exec('create role anon; create role authenticated; create role service_role bypassrls;'); for (const file of [...predecessors, migration])
    await db.exec(sql(file)); await db.exec('set role service_role'); return db; }
function binding(evidence = true) { return { host_id: 'test-host', source_bundle_id: 'local-source-bundle:' + 'a'.repeat(64), extraction_profile_identity: ordinaryAnalysisProfileIdentity(profile), source_audit_profile_identity: { profile_id: 'audit', version: '1', contract_version: '1', digest: 'b'.repeat(64) }, runner_version: 'runner/1', provider_settings_digest: 'c'.repeat(64), assessment_partition: 'DEVELOPMENT', extraction_prompt_version: '1.3.0', role_source_selection: { version: 'ordinary-role-source-selection/1', selection_id: 'role-source-retrieval:' + 'd'.repeat(64), persistent_source_evidence: evidence ? { version: 'storylines-persistent-source-evidence/1.0.0', sources: [{ transaction_id: 'e'.repeat(64), admission_set_id: 'admission-set:' + 'f'.repeat(64), document_id: '1'.repeat(64), source_unit_id: 'source-unit:' + '2'.repeat(64), start_byte: 10, end_byte: 50, text_sha256: '3'.repeat(64) }] } : null } }; }
function make(b = binding(), nonce = '11111111-1111-4111-8111-111111111111', key = 'role-test') { return jobs.createOrdinaryAnalysisJob({ request: { selection_key: key, request_nonce: nonce }, catalogue: { resolve: () => b }, clock: () => '2026-10-19T12:00:00.000Z' }); }
async function ensure(db, j) { return (await db.query('select public.storyline_ensure_analysis_job($1::jsonb) value', [JSON.stringify(j)])).rows[0].value; }
async function valid(db, j) { return (await db.query('select public.storyline_analysis_job_request_valid($1,$2,$3,$4,$5::jsonb) value', [j.schema, j.request?.public?.selection_key || 'role-test', j.request?.public?.request_nonce || '11111111-1111-4111-8111-111111111111', j.request?.binding?.host_id || 'test-host', JSON.stringify(j.request)])).rows[0].value; }
test('role selection SQL accepts exact evidence or explicit no-match, preserving legacy jobs', async (t) => {
    const db = await setup(t);
    for (const evidence of [true, false]) {
        const j = make(binding(evidence), evidence ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222');
        assert.equal(j.schema, 'storylines-ordinary-analysis-job/1.5.0');
        assert.equal(await valid(db, j), true);
        assert.deepEqual(await ensure(db, j), j);
        assert.deepEqual(await ensure(db, j), j);
    }
    for (const version of ['1.0.0', '1.1.0', '1.3.0', '1.4.0']) {
        const b = binding();
        delete b.role_source_selection;
        b.extraction_profile_identity = ordinaryAnalysisProfileIdentity(require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE);
        if (version !== '1.4.0')
            delete b.extraction_prompt_version;
        if (version === '1.0.0')
            delete b.assessment_partition;
        if (version === '1.3.0')
            b.combined_source_bundle_id = 'combined-local-source-bundle:' + '4'.repeat(64);
        const j = make(b, undefined, 'legacy/' + version);
        assert.equal(j.schema, 'storylines-ordinary-analysis-job/' + version);
        assert.deepEqual(await ensure(db, j), j);
    }
    await db.exec('reset role');
    await db.exec(sql(migration));
    await db.exec('set role service_role');
    assert.deepEqual(await ensure(db, make()), make());
});
test('role selection SQL refuses altered profile, policy, descriptor shape and legacy downgrade', async (t) => {
    const db = await setup(t), base = make();
    const changes = [j => j.request.binding.assessment_partition = 'EVALUATION', j => j.request.binding.extraction_prompt_version = '1.2.0', j => j.request.binding.extraction_profile_identity.digest = '0'.repeat(64), j => j.request.binding.extraction_profile_identity.version = '2.8.0', j => j.request.binding.extraction_profile_identity.profile_id = 'other', j => j.request.binding.extraction_profile_identity.contract_version = 'storylines-process-extraction/2.8.0', j => j.request.binding.combined_source_bundle_id = 'combined-local-source-bundle:' + '4'.repeat(64), j => delete j.request.binding.role_source_selection, j => j.request.binding.role_source_selection = null, j => j.request.binding.role_source_selection.extra = true, j => j.request.binding.role_source_selection.selection_id = 'wrong', j => delete j.request.binding.role_source_selection.persistent_source_evidence, j => j.request.binding.role_source_selection.persistent_source_evidence.sources = [], j => j.request.binding.role_source_selection.persistent_source_evidence.sources = Array(65).fill(j.request.binding.role_source_selection.persistent_source_evidence.sources[0]), j => j.request.binding.role_source_selection.persistent_source_evidence.version = 'wrong', j => j.request.binding.role_source_selection.persistent_source_evidence.sources[0].extra = true, j => j.request.binding.role_source_selection.persistent_source_evidence.sources[0].start_byte = -1, j => j.request.binding.role_source_selection.persistent_source_evidence.sources[0].start_byte = 1.5, j => j.request.binding.role_source_selection.persistent_source_evidence.sources[0].end_byte = 10, j => j.request.binding.role_source_selection.persistent_source_evidence.sources[0].end_byte = '50', j => j.request.binding.role_source_selection.persistent_source_evidence.sources[0].end_byte = 9007199254740992, j => j.request.binding.role_source_selection.persistent_source_evidence.sources[0].document_id = null];
    for (const mutate of changes) {
        const j = structuredClone(base);
        mutate(j);
        assert.equal(await valid(db, j), false);
        await assert.rejects(ensure(db, j), /INPUT_INVALID/);
    }
    const old = structuredClone(base);
    delete old.request.binding.role_source_selection;
    old.schema = 'storylines-ordinary-analysis-job/1.4.0';
    old.request.schema = old.schema.replace('-job/', '-job-request/');
    assert.equal(await valid(db, old), false);
});
test('role selection helpers and storage reject public and browser roles', async (t) => { const db = await setup(t); for (const role of ['anon', 'authenticated']) {
    await db.exec('reset role; set role ' + role);
    await assert.rejects(ensure(db, make()), /permission denied/);
    await assert.rejects(valid(db, make()), /permission denied/);
    await assert.rejects(db.query('select * from public.storyline_analysis_jobs'), /permission denied/);
    await assert.rejects(db.query('select public.storyline_retry_failed_analysis_job($1,$2,$3,now(),$4::jsonb)', ['ordinary-source-intake:' + '1'.repeat(64), 'ordinary-analysis-job:' + '2'.repeat(64), '22222222-2222-4222-8222-222222222222', JSON.stringify(make())]), /permission denied/);
} });
function intakeRequest() {
    const sourceBinding = { transaction_input: { target_identity: '1000000000', transaction_anchor: {
                issuer_cik: '1000000000', accession_number: '1000000000-26-000001',
                document_role: 'MERGER_PROXY_DEFINITIVE'
            }, announced_transaction_ordinal: 0 },
        source_role: 'MERGER_PROXY_DEFINITIVE', expected_source_roles: ['MERGER_PROXY_DEFINITIVE'],
        source_policy: { policy_id: 'source-policy', version: '1.0.0', digest: 'f'.repeat(64) },
        execution_policy: { policy_id: 'execution-policy', version: '1.0.0', digest: '9'.repeat(64) },
        assessment_partition: 'DEVELOPMENT' };
    return createOrdinarySourceIntakeRequest({ request: { source_selection_key: 'source',
            source_url: 'https://www.sec.gov/Archives/edgar/data/1000000000/100000000026000001/source.htm',
            request_nonce: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
        catalogue: { resolve: () => sourceBinding } });
}
async function retry(db, intakeId, child, nonce, retryAt) {
    return (await db.query(`select public.storyline_retry_failed_analysis_job(
    $1,$2,$3,$4::timestamptz,$5::jsonb) value`, [intakeId,
        child.request.public.retry_of_job_id, nonce, retryAt, JSON.stringify(child)])).rows[0].value;
}
for (const roleVersion of ['ordinary-role-source-selection/1', 'ordinary-role-source-selection/2'])
    for (const evidence of [true, false])
        test('role selection retry preserves exact descriptors, ' + roleVersion + ', evidence=' + evidence, async (t) => {
            const db = await setup(t), now = new Date();
            const createdAt = new Date(now.getTime() - 10000).toISOString();
            const failedAt = new Date(now.getTime() - 5000).toISOString();
            const intake = intakeRequest(), intakeId = intake.ordinary_source_intake_id;
            const parent = jobs.createOrdinaryAnalysisJob({ request: { selection_key: 'intake/' + intakeId.split(':')[1], request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: () => ({ ...binding(evidence), role_source_selection: { ...binding(evidence).role_source_selection, version: roleVersion } }) }, clock: () => createdAt });
            await ensure(db, parent);
            await db.query('select public.source_intake_ensure($1::jsonb,$2,$3::timestamptz)', [JSON.stringify(intake), 'test-host', createdAt]);
            await db.query(`update public.storyline_analysis_jobs set status='FAILED',version=2,
    updated_at=$2::timestamptz,outcome='{"code":"ORDINARY_ANALYSIS_RUN_FAILED"}'::jsonb
    where ordinary_analysis_job_id=$1`, [parent.ordinary_analysis_job_id, failedAt]);
            const claim = { claim_token: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', worker_id: 'test-worker',
                host_id: 'test-host', claimed_at: createdAt, lease_expires_at: new Date(now.getTime() + 600000).toISOString() };
            await db.exec('reset role; alter table public.storyline_source_intakes disable trigger source_intake_changes');
            await db.query(`update public.storyline_source_intakes set status='ANALYSIS_ENQUEUED',version=2,
    updated_at=$2::timestamptz,claim=$3::jsonb,analysis_job_id=$4 where ordinary_source_intake_id=$1`, [intakeId, failedAt, JSON.stringify(claim), parent.ordinary_analysis_job_id]);
            await db.exec('alter table public.storyline_source_intakes enable trigger source_intake_changes; set role service_role');
            const nonce = '22222222-2222-4222-8222-222222222222';
            const child = jobs.createOrdinaryAnalysisRetryJob({ parent: { ...parent, status: 'FAILED', version: 2,
                    updated_at: failedAt, outcome: { code: 'ORDINARY_ANALYSIS_RUN_FAILED' } },
                ordinary_source_intake_id: intakeId, request_nonce: nonce, clock: () => now.toISOString() });
            assert.equal(child.schema, parent.schema);
            assert.deepEqual(child.request.binding, parent.request.binding);
            const downgraded = structuredClone(child);
            delete downgraded.request.binding.role_source_selection;
            downgraded.schema = 'storylines-ordinary-analysis-job/1.4.0';
            downgraded.request.schema = downgraded.schema.replace('-job/', '-job-request/');
            await assert.rejects(retry(db, intakeId, downgraded, nonce, now.toISOString()), /RETRY_PARENT_INVALID/);
            const changed = structuredClone(child);
            changed.request.binding.extraction_prompt_version = '1.0.0';
            await assert.rejects(retry(db, intakeId, changed, nonce, now.toISOString()), /RETRY_INPUT_INVALID/);
            for (const mutate of [
                j => j.request.binding.role_source_selection.version = roleVersion.endsWith('/1') ? 'ordinary-role-source-selection/2' : 'ordinary-role-source-selection/1',
                j => j.request.binding.role_source_selection.selection_id = 'role-source-retrieval:' + '0'.repeat(64),
                j => j.request.binding.role_source_selection.persistent_source_evidence = evidence ? null : binding().role_source_selection.persistent_source_evidence,
                j => j.request.binding.source_bundle_id = 'local-source-bundle:' + '0'.repeat(64)
            ]) {
                const altered = structuredClone(child);
                mutate(altered);
                await assert.rejects(retry(db, intakeId, altered, nonce, now.toISOString()), /RETRY_INPUT_INVALID/);
            }
            assert.deepEqual(await retry(db, intakeId, child, nonce, now.toISOString()), child);
            assert.deepEqual(await retry(db, intakeId, child, nonce, now.toISOString()), child);
            for (const value of [null, undefined, 14]) {
                const malformed = structuredClone(child);
                if (value === undefined)
                    delete malformed.schema;
                else
                    malformed.schema = value;
                await assert.rejects(retry(db, intakeId, malformed, nonce, now.toISOString()), /RETRY_INPUT_INVALID/);
            }
        });
