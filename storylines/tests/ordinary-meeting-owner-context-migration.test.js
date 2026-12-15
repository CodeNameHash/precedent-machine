'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const {initialState}=require('../lib/storylines/phase1b-store');
const migration='20261020060206_ordinary_meeting_owner_context.sql';
const predecessors=['20260906071647_ordinary_analysis_jobs.sql','20260906103108_shared_source_registry.sql','20260906111207_ordinary_source_intakes.sql','20260906153142_bind_ordinary_analysis_assessment_partition.sql','20260906231333_ordinary_analysis_failed_job_recovery.sql','20260907225213_ordinary_analysis_serving_attachments.sql','20260910125817_combined_ordinary_analysis_storage.sql','20261018222940_ordinary_analysis_prompt_selection.sql','20261019224447_ordinary_analysis_role_source_selection.sql'];
const sql=n=>fs.readFileSync(path.join(__dirname,'../supabase/migrations',n),'utf8');
const id=(prefix,c)=>prefix+':'+c.repeat(64);
async function setup(t){const db=new PGlite();t.after(()=>db.close());await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for(const n of predecessors)await db.exec(sql(n));
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20260905135935_phase1b_review_store.sql'),'utf8'));
  await db.exec(sql('20260906132953_ordinary_selected_review_batches.sql'));await db.exec(sql('20261019232357_ordinary_reported_occurrence_development.sql'));await db.exec(sql('20260912213427_versioned_ordinary_analysis_serving_attachments.sql'));await db.exec(sql('20261019235154_ordinary_registered_result_package.sql'));await db.exec(sql('20261020001119_ordinary_candidate_proof_processing.sql'));await db.exec(sql(migration));await db.exec('set role service_role');return db;}
function fixture(version='1.9.0',evidence=false){
  const processing=['1.7.0','1.9.0'].includes(version),modern=processing||version==='1.6.0',profile=require(modern?'../lib/storylines/phase2-reported-occurrence-profile':'../lib/storylines/phase2-proposal-origin-profile');
  const extraction=version==='1.9.0'?require('../lib/storylines/phase2-dedicated-meeting-owner-profile').DEDICATED_MEETING_OWNER_PROCESS_PROFILE:modern?profile.REPORTED_OCCURRENCE_PROCESS_PROFILE:profile.PROPOSAL_ORIGIN_PROCESS_PROFILE;
  const identity=require('../lib/storylines/ordinary-analysis-worker').ordinaryAnalysisProfileIdentity;
  const persistent=evidence?{version:'storylines-persistent-source-evidence/1.0.0',sources:[{transaction_id:'transaction',admission_set_id:'admission',document_id:'document',source_unit_id:'unit',start_byte:0,end_byte:10,text_sha256:'a'.repeat(64)}]}:null;
  const binding={host_id:'test-host',source_bundle_id:id('local-source-bundle','a'),extraction_profile_identity:identity(extraction),source_audit_profile_identity:identity(require('../lib/server/ordinary-analysis-profile-resolver').DEVELOPMENT_SIXTEEN_SOURCE_AUDIT_PROFILE),runner_version:'runner/1',provider_settings_digest:'b'.repeat(64),assessment_partition:'DEVELOPMENT',extraction_prompt_version:version==='1.9.0'?'1.5.0':modern?'1.4.0':'1.3.0',role_source_selection:{version:'ordinary-role-source-selection/2',selection_id:id('role-source-retrieval','c'),persistent_source_evidence:persistent}};
  const job={schema:'storylines-ordinary-analysis-job/'+version,ordinary_analysis_job_id:id('ordinary-analysis-job','d'),request:{schema:'storylines-ordinary-analysis-job-request/'+version,public:{selection_key:'test',request_nonce:'11111111-1111-4111-8111-111111111111'},binding},status:'QUEUED',version:0,created_at:'2026-10-19T12:00:00.000Z',updated_at:'2026-10-19T12:00:00.000Z',claim:null,outcome:null};
  const candidate=id('candidate','1'),revision=id('revision','2'),span=id('evidence-span','3');
  const snapshot={analysis_snapshot_id:id('analysis-snapshot','4'),analysis_run_id:id('analysis-run','5'),transaction_id:'transaction',extraction_profile:extraction,candidates:[{candidate_id:candidate,value:{subject:'original'},review_state:'PROPOSED',evidence:{evidence_span_id:span},supporting_evidence:[]}],revisions:[{candidate_id:candidate,revision_id:revision,proposed_value:{subject:'original'},review_state:'PROPOSED',evidence_span_ids:[span]}],...(evidence?{audit_extraction_context:{selection:persistent}}:{})};
  const batch={schema:'storylines-ordinary-selected-review-batch/'+(modern?'1.2.0':'1.1.0'),selected_review_batch_id:id('ordinary-selected-review-batch','6'),mode:'CALIBRATION',assessment_partition:'DEVELOPMENT',qualification_effect:'NONE',request_id:'22222222-2222-4222-8222-222222222222',request_fingerprint:id('ordinary-selected-review-request','7'),ordinary_analysis_job_id:job.ordinary_analysis_job_id,result_package_receipt_id:id('ordinary-analysis-result-package-receipt','8'),source_bundle_id:binding.source_bundle_id,analysis_run_id:snapshot.analysis_run_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_source_audit_id:id('candidate-source-audit','9'),reviewer_id:'reviewer',created_at:job.created_at,items:[{candidate_id:candidate,selected_revision_id:revision,selected_value_id:id('ordinary-draft-value','a'),evidence_span_ids:[span]}],role_source_selection:binding.role_source_selection};
  if(processing){job.request.binding.candidate_proof_processing={version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'};
    snapshot.candidate_proof_processing=structuredClone(job.request.binding.candidate_proof_processing);
    batch.candidate_proof_processing=structuredClone(job.request.binding.candidate_proof_processing);
    batch.schema='storylines-ordinary-selected-review-batch/'+(version==='1.9.0'?'1.5.0':'1.3.0');}
  return {job,snapshot,batch};
}
async function ensure(db,job){return(await db.query('select public.storyline_ensure_analysis_job($1::jsonb) value',[JSON.stringify(job)])).rows[0].value;}
async function valid(db,job){return(await db.query('select public.storyline_analysis_job_request_valid($1,$2,$3,$4,$5::jsonb) value',[job.schema,job.request.public.selection_key,job.request.public.request_nonce,job.request.binding.host_id,JSON.stringify(job.request)])).rows[0].value;}
async function ready(db,{job,snapshot}){await ensure(db,job);await db.query("update public.storyline_analysis_jobs set status='READY',version=1,outcome=$2::jsonb where ordinary_analysis_job_id=$1",[job.ordinary_analysis_job_id,JSON.stringify({analysis_run_id:snapshot.analysis_run_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_source_audit_id:id('candidate-source-audit','9'),completed_source_units:1,total_source_units:1})]);}
async function append(db,{snapshot,batch}){return(await db.query('select public.storyline_append_selected_review_batch($1::jsonb,$2::jsonb) value',[JSON.stringify(initialState(snapshot)),JSON.stringify(batch)])).rows[0].value;}
test('job1.9 requires exact profile, prompt, audit and role selection without downgrades',async t=>{
  const db=await setup(t),{job}=fixture();assert.equal(await valid(db,job),true);assert.deepEqual(await ensure(db,job),job);assert.deepEqual(await ensure(db,job),job);
  await db.exec('reset role');await assert.rejects(db.exec(sql(migration.replace('.sql','_down'))),/ROLLBACK_REFUSED_NONEMPTY/);await db.exec('set role service_role');assert.deepEqual(await ensure(db,job),job);
  for(const mutate of [j=>j.request.binding.extraction_prompt_version='1.3.0',j=>j.request.binding.extraction_prompt_version='1.4.0',j=>j.request.binding.extraction_profile_identity=fixture('1.7.0').job.request.binding.extraction_profile_identity,j=>j.request.binding.assessment_partition='EVALUATION',j=>j.request.binding.role_source_selection.version='ordinary-role-source-selection/1',j=>j.request.binding.source_audit_profile_identity.digest='0'.repeat(64),j=>j.request.binding.extraction_profile_identity.digest='0'.repeat(64),j=>delete j.request.binding.role_source_selection,j=>j.request.binding.combined_source_bundle_id=id('combined-local-source-bundle','a')]){const bad=structuredClone(job);mutate(bad);assert.equal(await valid(db,bad),false);await assert.rejects(ensure(db,bad),/INPUT_INVALID/);}
  for(const version of ['1.0.0','1.1.0','1.2.0','1.3.0','1.4.0','1.5.0','1.6.0','1.7.0','1.8.0']){const bad=structuredClone(job);bad.schema='storylines-ordinary-analysis-job/'+version;bad.request.schema=bad.schema.replace('-job/','-job-request/');assert.equal(await valid(db,bad),false);}
});

const { contentId } = require('../lib/storylines/phase0-analysis');
function attachment(job, packageVersion = '1.5.0', derivation = '1.1.0') {
  const names = packageVersion === '1.1.0'
    ? ['local-source-bundle.json', 'combined-source-bundle.json', 'prior/one/local-source-bundle.json',
      'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json']
    : ['local-source-bundle.json', 'analysis/phase1a-analysis.json', 'analysis/candidate-source-audit.json',
      ...(['1.2.0','1.3.0','1.5.0'].includes(packageVersion) ? ['analysis/registered-full-run.json', 'analysis/registered-snapshot.json'] : [])];
  const files = names.map((relative_path, index) => ({ relative_path, byte_length: index + 100, sha256: 'e'.repeat(64) }));
  const authority = { schema: 'storylines-ordinary-analysis-serving-authority/1.0.0',
    ordinary_analysis_job_id: job.ordinary_analysis_job_id, job_version: job.version,
    request_binding: job.request.binding, ready_outcome: job.outcome,
    derivation_version: 'storylines-ordinary-analysis-serving-derivation/' + derivation,
    derivation_digest: derivation === '1.1.0' ? '3838bebde07aec8b66ab032bbab25d600e1f006964061f6151c8f74ebf969498'
      : 'c20272ae3a0832b7383ff38578819b4f6c8a9bf7b193f5c73ee2c3fa1077a69e', package_files: files };
  return seal({ schema: 'storylines-ordinary-analysis-serving-attachment/1.0.0', authority,
    manifest_descriptor: { serving_manifest_id: id('ordinary-analysis-serving-manifest', 'f'), byte_length: 4096, sha256: 'f'.repeat(64) } }, packageVersion);
}
function seal(value, packageVersion = '1.5.0') {
  const body = structuredClone(value); delete body.attachment_id;
  const a = body.authority;
  body.result_package_receipt_id = contentId('ordinary-analysis-result-package-receipt', {
    schema: 'storylines-ordinary-analysis-result-package/' + packageVersion,
    ordinary_analysis_job_id: a.ordinary_analysis_job_id, job_version: a.job_version,
    request_binding: a.request_binding, ready_outcome: a.ready_outcome, files: a.package_files });
  return { attachment_id: contentId('ordinary-analysis-serving-attachment', body), ...body };
}
const install = async (db, a) => (await db.query('select public.storyline_install_analysis_serving_attachment($1::jsonb) value', [JSON.stringify(a)])).rows[0].value;
const validAttachment = async (db, a) => (await db.query('select public.storyline_analysis_serving_attachment_valid($1::jsonb) value', [JSON.stringify(a)])).rows[0].value;

test('package1.5 requires exact job1.9, five pinned files and immutable service-only install', async t => {
  const db=await setup(t), x=fixture(); await ready(db,x);
  const job={...x.job,status:'READY',version:1,outcome:{analysis_run_id:x.snapshot.analysis_run_id,
    analysis_snapshot_id:x.snapshot.analysis_snapshot_id,candidate_source_audit_id:x.batch.candidate_source_audit_id,
    completed_source_units:1,total_source_units:1}};
  const a=attachment(job);
  assert.equal(await validAttachment(db,a),true);
  assert.deepEqual(await install(db,a),a); assert.deepEqual(await install(db,a),a);
  for(const version of ['1.0.0','1.1.0','1.2.0','1.3.0','1.4.0'])
    assert.equal(await validAttachment(db,seal(a,version)),false,version);
  for(const mutate of [
    v=>v.authority.request_binding.extraction_profile_identity=fixture('1.7.0').job.request.binding.extraction_profile_identity,
    v=>v.authority.request_binding.extraction_prompt_version='1.4.0',
    v=>delete v.authority.request_binding.candidate_proof_processing,
    v=>v.authority.request_binding.candidate_proof_processing.extra=true,
    v=>v.authority.package_files.pop(),v=>v.authority.package_files.reverse(),
    v=>v.authority.package_files[4]=v.authority.package_files[3]
  ]){const bad=structuredClone(a);mutate(bad);assert.equal(await validAttachment(db,seal(bad)),false);}
  const foreign=structuredClone(a); foreign.authority.ordinary_analysis_job_id=id('ordinary-analysis-job','0');
  await assert.rejects(install(db,seal(foreign)),/JOB|INPUT|READY/);
  const changed=structuredClone(a);changed.authority.package_files[0].sha256='0'.repeat(64);
  await assert.rejects(install(db,seal(changed)),/CONFLICT/);
  await db.exec('reset role'); await assert.rejects(db.exec(sql(migration.replace('.sql','_down'))),/ROLLBACK_REFUSED_NONEMPTY/);
  for(const role of ['anon','authenticated']){
    await db.exec('reset role; set role '+role); await assert.rejects(install(db,a),/permission denied/);
  }
});

test('legacy1.7 package1.3 persists unchanged across new migration and empty-new rollback',async t=>{
  const db=await setup(t),x=fixture('1.7.0'); await ready(db,x);
  const job={...x.job,status:'READY',version:1,outcome:{analysis_run_id:x.snapshot.analysis_run_id,
    analysis_snapshot_id:x.snapshot.analysis_snapshot_id,candidate_source_audit_id:x.batch.candidate_source_audit_id,
    completed_source_units:1,total_source_units:1}};
  const a=attachment(job,'1.3.0');assert.equal(await validAttachment(db,a),true);
  assert.equal(await validAttachment(db,seal(a,'1.5.0')),false);
  await install(db,a);const before=(await db.query('select attachment::text from public.storyline_analysis_serving_attachments')).rows;
  await db.exec('reset role');await db.exec(sql(migration));assert.deepEqual((await db.query('select attachment::text from public.storyline_analysis_serving_attachments')).rows,before);
  await db.exec(sql(migration.replace('.sql','_down')));await db.exec('set role service_role');assert.deepEqual(await install(db,a),a);
});

test('new and unsupported profile cannot use legacy review without saved READY job proof',async t=>{
  const db=await setup(t);
  for(const version of ['2.13.0','2.14.0']){
    const x=fixture();x.snapshot.extraction_profile={...x.snapshot.extraction_profile,version};
    x.batch.schema='storylines-ordinary-selected-review-batch/1.0.0';
    delete x.batch.role_source_selection;delete x.batch.candidate_proof_processing;
    delete x.snapshot.candidate_proof_processing;
    await assert.rejects(append(db,x),/INPUT_INVALID/);
  }
  const x=fixture();
  await assert.rejects(append(db,x),/INPUT_INVALID/);
  await ensure(db,x.job);await assert.rejects(append(db,x),/INPUT_INVALID/);
  await ready(db,x);
  for(const version of ['1.1.0','1.2.0','1.3.0','1.4.0']){
    const changed=structuredClone(x);changed.batch.schema='storylines-ordinary-selected-review-batch/'+version;
    await assert.rejects(append(db,changed),/INPUT_INVALID/);
  }
});
for(const version of ['1.5.0','1.6.0','1.7.0','1.9.0'])for(const evidence of [false,true])test('role review exact retry '+version+' evidence='+evidence,async t=>{
  const db=await setup(t),x=fixture(version,evidence);await ready(db,x);const saved=await append(db,x);assert.deepEqual(saved.batch,x.batch);assert.deepEqual(await append(db,x),saved);
  for(const mutate of [v=>v.batch.role_source_selection.selection_id=id('role-source-retrieval','0'),v=>v.batch.assessment_partition='EVALUATION',v=>v.batch.source_bundle_id=id('local-source-bundle','0'),v=>v.batch.schema='storylines-ordinary-selected-review-batch/1.0.0',v=>v.snapshot.extraction_profile={...v.snapshot.extraction_profile,version:'2.8.0'},v=>v.batch.role_source_selection.persistent_source_evidence=evidence?null:fixture(version,true).batch.role_source_selection.persistent_source_evidence]){const bad=structuredClone(x);mutate(bad);await assert.rejects(append(db,bad),/INPUT_INVALID|WORKSPACE_CONFLICT/);}
  await db.exec('reset role');if(version==='1.9.0')await assert.rejects(db.exec(sql(migration.replace('.sql','_down'))),/ROLLBACK_REFUSED_NONEMPTY/);await db.exec('set role service_role');assert.deepEqual(await append(db,x),saved);
});
test('role review refuses missing job and changed saved binding, and browser roles have no access',async t=>{
  const db=await setup(t),x=fixture();await assert.rejects(append(db,x),/INPUT_INVALID/);await ready(db,x);await append(db,x);
  await db.exec('reset role');await db.query("update public.storyline_review_workspaces set state=jsonb_set(state,'{selected_review_batches,0,role_source_selection,selection_id}',to_jsonb($1::text))",[id('role-source-retrieval','0')]);await db.exec('set role service_role');await assert.rejects(append(db,x),/STATE_INVALID/);
  for(const role of ['anon','authenticated']){await db.exec('reset role; set role '+role);await assert.rejects(ensure(db,x.job),/permission denied/);await assert.rejects(append(db,x),/permission denied/);await assert.rejects(db.query('select public.storyline_selected_review_role_binding_valid($1::jsonb,$2::jsonb)',[JSON.stringify(x.snapshot),JSON.stringify(x.batch)]),/permission denied/);}
});
test('empty rollback restores prior functions without accepting job1.9',async t=>{const db=await setup(t);await db.exec('reset role');await db.exec(sql(migration.replace('.sql','_down')));await db.exec('set role service_role');assert.equal(await valid(db,fixture().job),false);assert.equal(await valid(db,fixture('1.5.0').job),true);});
const jobs=require('../lib/storylines/ordinary-analysis-job');
test('genuine job1.8 remains unsupported and new job cannot mix legacy request schema', async t => {
  const db=await setup(t),x=fixture();
  const old=structuredClone(x.job);
  old.schema='storylines-ordinary-analysis-job/1.8.0';
  old.request.schema='storylines-ordinary-analysis-job-request/1.8.0';
  old.request.binding.extraction_profile_identity=require('../lib/storylines/ordinary-analysis-worker')
    .ordinaryAnalysisProfileIdentity(require('../lib/storylines/phase2-recent-meeting-occurrence-profile')
      .RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE);
  assert.equal(await valid(db,old),false);
  await assert.rejects(ensure(db,old),/INPUT_INVALID/);
  for(const version of ['1.7.0','1.8.0']){
    const mixed=structuredClone(x.job);mixed.request.schema='storylines-ordinary-analysis-job-request/'+version;
    assert.equal(await valid(db,mixed),false);
  }
});
test('rollback independently refuses each retained new job, review or package inventory', async t => {
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`create table public.storyline_analysis_jobs(schema_version text);
    create table public.storyline_review_workspaces(state jsonb);
    create table public.storyline_analysis_serving_attachments(attachment jsonb);`);
  const guard=sql(migration.replace('.sql','_down')).split('create or replace function')[0];
  await db.exec(guard);
  const rows=[
    ["insert into public.storyline_analysis_jobs values ('storylines-ordinary-analysis-job/1.9.0')",'storyline_analysis_jobs'],
    [`insert into public.storyline_review_workspaces values ('{"selected_review_batches":[{"schema":"storylines-ordinary-selected-review-batch/1.5.0"}]}')`,'storyline_review_workspaces'],
    [`insert into public.storyline_analysis_serving_attachments values ('{"authority":{"request_binding":{"extraction_profile_identity":{"contract_version":"storylines-process-extraction/2.14.0"}}}}')`,'storyline_analysis_serving_attachments']
  ];
  for(const [insert,table] of rows){
    await db.exec(insert);
    await assert.rejects(db.exec(guard),/MEETING_OWNER_CONTEXT_ROLLBACK_REFUSED_NONEMPTY/);
    assert.equal((await db.query('select count(*)::integer n from public.'+table)).rows[0].n,1);
    await db.exec('delete from public.'+table);
  }
  await db.exec(guard);
});
test('migration preserves exact stored legacy batches and reapplication is safe',async t=>{
  const db=await setup(t),x=fixture('1.5.0');
  x.batch.schema='storylines-ordinary-selected-review-batch/1.0.0';delete x.batch.role_source_selection;
  x.snapshot.extraction_profile=require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE;
  await db.exec('reset role');await db.exec(sql(migration.replace('.sql','_down')));await db.exec('set role service_role');
  const saved=await append(db,x);await db.exec('reset role');await db.exec(sql(migration));await db.exec('set role service_role');
  assert.deepEqual(await append(db,x),saved);
  await db.exec('reset role');await db.exec(sql(migration));await db.exec('set role service_role');assert.deepEqual(await append(db,x),saved);
});
const {createOrdinarySourceIntakeRequest}=require('../lib/storylines/ordinary-source-intake-request');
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
for (const roleVersion of ['ordinary-role-source-selection/2'])
    for (const evidence of [true, false])
        test('job1.9 retry preserves exact descriptors, ' + roleVersion + ', evidence=' + evidence, async (t) => {
            const db = await setup(t), now = new Date();
            const createdAt = new Date(now.getTime() - 10000).toISOString();
            const failedAt = new Date(now.getTime() - 5000).toISOString();
            const intake = intakeRequest(), intakeId = intake.ordinary_source_intake_id;
            const parent = jobs.createOrdinaryAnalysisJob({ request: { selection_key: 'intake/' + intakeId.split(':')[1], request_nonce: '11111111-1111-4111-8111-111111111111' }, catalogue: { resolve: () => ({ ...fixture('1.9.0',evidence).job.request.binding, role_source_selection: { ...fixture('1.9.0',evidence).job.request.binding.role_source_selection, version: roleVersion } }) }, clock: () => createdAt });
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
                j => j.request.binding.role_source_selection.persistent_source_evidence = evidence ? null : fixture('1.9.0',true).job.request.binding.role_source_selection.persistent_source_evidence,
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

test('processing option is exact and cannot be downgraded on job or review',async t=>{
 const db=await setup(t),x=fixture(); await ready(db,x);
 for(const mutate of [v=>delete v.request.binding.candidate_proof_processing,v=>v.request.binding.candidate_proof_processing=null,
 v=>v.request.binding.candidate_proof_processing.mode='EVALUATION',
 v=>v.request.binding.candidate_proof_processing.version='reported-occurrence-candidate-disposition/2',
 v=>v.request.binding.candidate_proof_processing.extra=true]){
  const j=structuredClone(x.job);mutate(j);assert.equal(await valid(db,j),false);
 }
 for(const mutate of [v=>delete v.batch.candidate_proof_processing,v=>delete v.snapshot.candidate_proof_processing,
 v=>v.batch.candidate_proof_processing.mode='EVALUATION',v=>v.snapshot.candidate_proof_processing.version='other',
 v=>v.batch.schema='storylines-ordinary-selected-review-batch/1.2.0']){
  const bad=structuredClone(x);mutate(bad);await assert.rejects(append(db,bad),/INPUT_INVALID/);
 }
 const old=fixture('1.6.0');old.job.request.binding.candidate_proof_processing=x.job.request.binding.candidate_proof_processing;
 assert.equal(await valid(db,old.job),false);
});
