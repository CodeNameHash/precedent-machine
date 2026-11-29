'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,seal,hash}=require('./helpers/combined-semantic-review-fixture');
const {importCombinedSemanticReview,importCombinedRecordedCorrectionHolds,resolveCombinedSemanticFields,projectCombinedSemanticFacts}=require('../lib/server/combined-semantic-review');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord,verifyQuotation}=require('../lib/storylines/phase1a-analysis');

function recordedHoldFixture() {
  const text='Further diligence began alongside discussions. The diligence actors are not identified.';
  const canonical_bytes=Buffer.from(text),unit={source_unit_id:'source-unit:test',document_id:'document:test',
    start_byte:0,end_byte:canonical_bytes.length,text,text_sha256:hash(canonical_bytes)};
  const evidence=verifyQuotation(unit,text),value={actors:['Party 1'],subject:'Party 1 diligence'};
  const raw={candidate_ref:'diligence',source_unit_id:unit.source_unit_id,concept_id:'process.material_event',
    value,quotation:text,field_evidence:Object.fromEntries(Object.keys(value).map(field=>[field,{support:[{origin:'CURRENT_UNIT',citations:[{source_unit_id:unit.source_unit_id,quotation:text}]}]}]))};
  const candidate={candidate_id:'candidate:test',source_unit_id:unit.source_unit_id,concept_id:raw.concept_id,value,evidence};
  const prior={revision_id:'revision:prior',candidate_id:candidate.candidate_id,occurrence_id:'occurrence:test',proposed_value:value,evidence_span_id:evidence.evidence_span_id};
  const base=seal('analysis-snapshot',{analysis_run_id:'analysis-run:test',candidates:[candidate],revisions:[prior],source_units:[unit],model_runs:[]},'analysis_snapshot_id');
  const group='structural-group:test',targets=['actors','subject'].map(field=>({structural_group_id:group,candidate_ref:raw.candidate_ref,field}));
  const operations=targets.map(target=>({...target,status:target.field==='actors'?'UNRESOLVED':'CHECKED_CHANGE',
    expected_value:value[target.field],replacement_value:target.field==='actors'?null:'Collective diligence',source_unit_ids:[unit.source_unit_id],reason:'Exact synthetic source check.'}));
  const original_output={group_outputs:[{structural_group_id:group,output:{candidates:[raw],unresolved_references:[],member_coverage:[]}}]};
  const request={purpose:'targeted-source-meaning-repair',instructions:'Synthetic source check.',original_sha256:hash(JSON.stringify(original_output)),original_output,
    source_request:{groups:[{structural_group:{structural_group_id:group},source_units:[unit],available_earlier_source_evidence:[]}]},allowed_targets:targets,review_issues:['Check actor and subject.'],fact_acceptance:false,human:{state:'NOT_REVIEWED'}};
  const run=createCompletedModelRunRecord({analysis_run_id:base.analysis_run_id,purpose:request.purpose,request,
    response:{provider:'recorded-test',model:'test',parameters:{original_final_sha256:'a'.repeat(64)},output:{operations},usage:{input_tokens:1,output_tokens:1,cost_usd:0}},
    prompt_template_digest:contentId('test-prompt',{}),extraction_profile_version:'2.1.0',source_unit_digest:contentId('test-source',{}),started_at_ms:1,completed_at_ms:2});
  const corrections=operations.map(operation=>seal('automated-source-correction',{schema:'storylines-automated-source-correction/1.0.0',
    base_analysis_snapshot_id:base.analysis_snapshot_id,parent_analysis_snapshot_id:base.analysis_snapshot_id,candidate_id:candidate.candidate_id,prior_revision_id:prior.revision_id,
    ...operation,evidence:[evidence],producer_model_run_id:run.model_run_id,model_request_digest:run.request_digest,model_response_digest:run.response_digest,
    original_normalisation_id:'normalisation:original',repaired_normalisation_id:'normalisation:repaired',repaired_candidate_id:'candidate:repaired',fact_acceptance:false,human_review_state:'NOT_REVIEWED'},'automated_source_correction_id'));
  const change=corrections[1],revision=seal('revision',{occurrence_id:prior.occurrence_id,candidate_id:candidate.candidate_id,prior_revision_id:prior.revision_id,
    proposed_value:{...value,subject:operations[1].replacement_value},evidence_span_id:evidence.evidence_span_id,evidence_span_ids:[evidence.evidence_span_id],
    field_evidence:raw.field_evidence,producer_model_run_id:run.model_run_id,disposition:'review_queue',disposition_reason:'AUTOMATED_SOURCE_CORRECTION_PROPOSED',review_state:'PROPOSED',
    automated_source_correction_id:change.automated_source_correction_id,automated_source_correction_provenance:{schema:'storylines-automated-source-correction-provenance/1.0.0',
      automated_source_correction_id:change.automated_source_correction_id,base_analysis_snapshot_id:base.analysis_snapshot_id,parent_analysis_snapshot_id:base.analysis_snapshot_id,
      field:'subject',evidence:[evidence],human_review_state:'NOT_REVIEWED'}},'revision_id');
  const projection={model_run_id:run.model_run_id,purpose:run.purpose,request_digest:run.request_digest,response_digest:run.response_digest,
    provider:run.response.provider,model:run.response.model,parameters:run.response.parameters,usage:run.response.usage,prompt_template_digest:run.prompt_template_digest,
    extraction_profile_version:run.extraction_profile_version,source_unit_digest:run.source_unit_digest,cost_usd:run.cost_usd};
  const snapshot=seal('analysis-snapshot',{...base,revisions:[prior,revision],model_runs:[projection],automated_source_corrections:corrections},'analysis_snapshot_id');
  const record_ref={occurrence_id:prior.occurrence_id,concept_id:raw.concept_id,record_kind:'DRAFT_PROPOSAL',record_id:candidate.candidate_id,selected_revision_id:revision.revision_id};
  const record={...record_ref,value:revision.proposed_value,evidence_span_ids:[evidence.evidence_span_id]};
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',analysis_snapshot_id:snapshot.analysis_snapshot_id,
    dated_occurrences:[],uncertain_occurrences:[{occurrence_id:prior.occurrence_id,records:[record]}]};
  const fact_account=seal('combined-fact-account',{schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{analysis_snapshot_id:snapshot.analysis_snapshot_id,document_id:unit.document_id,canonical_sha256:hash(canonical_bytes),background_range:{start_byte:0,end_byte:canonical_bytes.length,text_sha256:hash(canonical_bytes),source_unit_ids:[unit.source_unit_id]}},
    records:[{record_ref,record,selected_evidence_span_ids:[evidence.evidence_span_id],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}}],
    evidence_catalog:[evidence],held_records:[]},'account_id');
  return {fact_account,source_account,snapshot,canonical_bytes,recorded_model_runs:[run],
    selected_correction_holds:[{record_ref,automated_source_correction_id:corrections[0].automated_source_correction_id}]};
}

test('recorded holds do not modify facts or invent human or provider review',()=>{
  const f=fixture(),before=JSON.stringify(f),review=importCombinedSemanticReview(f);
  assert.equal(JSON.stringify(f),before);assert.equal(review.provider_calls,0);assert.equal(review.fact_acceptance,false);
  assert.equal(review.human_review_state,'NOT_REVIEWED');assert.equal(review.authorship.model_run_id,null);
  assert.equal(f.fact_account.records[0].checks.model.state,'NOT_CHECKED');
  assert.equal(review.assessments.length,3);
});
test('false concept is excluded while unaffected BofA fields and fee remain consumable',()=>{
  const f=fixture(),review=importCombinedSemanticReview(f);
  const output=projectCombinedSemanticFacts({...f,review,expected_review_id:review.review_id});
  assert.equal(output.excluded_records.length,1);assert.equal(output.records.length,2);
  assert(!output.records.some(row=>row.record_ref.concept_id==='process.deal_jump'));
  const bofa=output.records.find(row=>row.record_ref.concept_id==='adviser.engagement');
  assert.equal(bofa.safe_value.disclosed_role,null);assert.equal(bofa.safe_value.engagement_date,null);
  assert.equal(bofa.safe_value.adviser,'BofA');assert.deepEqual(bofa.safe_value.conditions,['Expense reimbursement.']);
  assert.equal(output.records.find(row=>row.record_ref.concept_id==='adviser.fee').safe_value.amount,'10000000');
  assert.equal(f.fact_account.records[1].record.value.engagement_date,'2025-09-21');
});
test('changed artifact, saved result or source bytes cannot import',()=>{
  for(const field of ['artifact_bytes','canonical_bytes']){const f=fixture();f[field]=Buffer.from(f[field]);f[field][0]^=1;assert.throws(()=>importCombinedSemanticReview(f),/CHANGED|MISMATCH/);}
  const f=fixture();f.recorded_results[0].bytes=Buffer.from('{}');assert.throws(()=>importCombinedSemanticReview(f),/RECORDED_RESULT_CHANGED/);
});
test('a re-pinned assessment still requires its exact source quotation and original candidate',()=>{
  for(const mutate of [a=>{a.holds[0].evidence[0].quotation='Not in source';},a=>{a.record_bindings[0].original_candidate_sha256='0'.repeat(64);},a=>{a.holds[0].field='nonexistent';}]){
    const f=fixture(),a=JSON.parse(f.artifact_bytes);mutate(a);f.artifact_bytes=Buffer.from(JSON.stringify(a));f.expected_artifact_sha256=hash(f.artifact_bytes);assert.throws(()=>importCombinedSemanticReview(f),/EVIDENCE_INVALID|RECORDED_BINDING_INVALID|FIELD_INVALID/);
  }
});
test('a selected correction invalidates the recorded old field meaning',()=>{
  const f=fixture();f.fact_account.records[1].record.value.disclosed_role='Was not engaged to render an opinion.';
  f.fact_account=seal('combined-fact-account',f.fact_account,'account_id');
  assert.throws(()=>importCombinedSemanticReview(f),/SELECTED_VALUE_CHANGED/);
  const changed=fixture();changed.fact_account.records[1].record.value.client='Different client';
  changed.fact_account=seal('combined-fact-account',changed.fact_account,'account_id');
  assert.throws(()=>importCombinedSemanticReview(changed),/SELECTED_RECORD_CHANGED/);
});
test('later revision and source account changes invalidate consumption',()=>{
  const f=fixture(),review=importCombinedSemanticReview(f),changed=structuredClone(f);
  changed.fact_account.records[1].record_ref.selected_revision_id='revision:new';
  changed.fact_account=seal('combined-fact-account',changed.fact_account,'account_id');
  assert.throws(()=>projectCombinedSemanticFacts({...changed,review,expected_review_id:review.review_id}),/REVIEW_VERSION_MISMATCH/);
  const other=structuredClone(f);other.source_account.transaction_id='other';
  assert.throws(()=>projectCombinedSemanticFacts({...other,review,expected_review_id:review.review_id}),/SOURCE_ACCOUNT_MISMATCH/);
});
test('duplicate holds and mismatched original identities fail closed',()=>{
  const f=fixture(),a=JSON.parse(f.artifact_bytes);a.holds.push({...a.holds[0],id:'duplicate-field'});
  f.artifact_bytes=Buffer.from(JSON.stringify(a));f.expected_artifact_sha256=hash(f.artifact_bytes);
  assert.throws(()=>importCombinedSemanticReview(f),/FIELD_DUPLICATE/);
  const wrong=fixture();wrong.snapshot.candidates[0].route_provenance.structural_group_id='another-group';
  wrong.snapshot=seal('analysis-snapshot',wrong.snapshot,'analysis_snapshot_id');
  wrong.fact_account.source_binding.analysis_snapshot_id=wrong.snapshot.analysis_snapshot_id;
  wrong.fact_account=seal('combined-fact-account',wrong.fact_account,'account_id');
  assert.throws(()=>importCombinedSemanticReview(wrong),/CANDIDATE_BINDING_AMBIGUOUS/);
});
test('human acceptance does not override holds; returned values cannot mutate the source',()=>{
  const f=fixture();f.fact_account.records[1].checks.human.state='ACCEPTED';f.fact_account=seal('combined-fact-account',f.fact_account,'account_id');
  const review=importCombinedSemanticReview(f),record_ref=f.fact_account.records[1].record_ref;
  const safe=resolveCombinedSemanticFields({...f,review,record_ref});assert.equal(safe.safe_value.disclosed_role,null);
  safe.safe_value.conditions.push('Invented');assert.deepEqual(f.fact_account.records[1].record.value.conditions,['Expense reimbursement.']);
  assert.throws(()=>projectCombinedSemanticFacts({...f,review,expected_review_id:'stale'}),/SEARCH_VERSION_MISMATCH/);
});

test('recorded unresolved field on explicitly selected corrected record is masked, with correction lineage',()=>{
  const f=recordedHoldFixture(),before=JSON.stringify(f),review=importCombinedRecordedCorrectionHolds(f);
  assert.equal(JSON.stringify(f),before);assert.equal(review.fact_acceptance,false);assert.equal(review.human_review_state,'NOT_REVIEWED');
  const projected=projectCombinedSemanticFacts({...f,review,expected_review_id:review.review_id});
  assert.equal(projected.records[0].safe_value.actors,null);assert.equal(projected.records[0].safe_value.subject,'Collective diligence');
  assert.equal(review.assessments[0].recorded_correction_provenance.automated_source_correction_id,f.selected_correction_holds[0].automated_source_correction_id);
  assert.equal(review.assessments[0].recorded_correction_provenance.model_response_digest,f.recorded_model_runs[0].response_digest);
});
test('recorded hold rejects tampered native record, stale revision, wrong record, unrelated operation and changed source',()=>{
  for(const mutate of [
    f=>{f.recorded_model_runs[0].response.output.operations[0].reason='Tampered';},
    f=>{f.selected_correction_holds[0].record_ref.selected_revision_id='revision:prior';},
    f=>{f.selected_correction_holds[0].record_ref.record_id='candidate:other';},
    f=>{f.selected_correction_holds[0].automated_source_correction_id=f.snapshot.automated_source_corrections[1].automated_source_correction_id;},
    f=>{f.canonical_bytes=Buffer.from('Changed');},
    f=>{f.recorded_model_runs=[];}
  ]){const f=recordedHoldFixture();mutate(f);assert.throws(()=>importCombinedRecordedCorrectionHolds(f));}
});
test('combining recorded holds preserves every prior assessment, and refuses stale prior review and duplicate fields',()=>{
  const f=recordedHoldFixture(),facts=f.fact_account,record=facts.records[0];
  const assessment=seal('combined-recorded-semantic-assessment',{record_ref:record.record_ref,fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    field:'subject',state:'UNRESOLVED',observed_value:record.record.value.subject,selected_value_id:contentId('combined-semantic-selected-value',record.record.value)},'assessment_id');
  const prior_review=seal('combined-semantic-review',{schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    assessments:[assessment],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0},'review_id');
  const review=importCombinedRecordedCorrectionHolds({...f,prior_review});assert.deepEqual(review.assessments[0],assessment);assert.equal(review.assessments.length,2);
  assert.throws(()=>importCombinedRecordedCorrectionHolds({...f,prior_review:{...prior_review,review_id:'stale'}}),/REVIEW_VERSION_MISMATCH/);
  assert.throws(()=>importCombinedRecordedCorrectionHolds({...f,prior_review:review}),/DUPLICATE/);
});
