'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {verifyQuotation,createRevisionId}=require('../lib/storylines/phase1a-analysis');
const profile=require('../lib/storylines/phase2-aggregate-process-profile').AGGREGATE_PROCESS_PROFILE;
const audit=require('../lib/storylines/phase1c-candidate-source-audit');
const {prepareRetainedFormatCompositionReview:prepare,recordRetainedFormatCompositionReview:record}=require('../lib/storylines/retained-format-composition-review');
function fixture({composition='SELF_CONTAINED'}={}){
  const text='On October 6, Buyer proposed $152 per share for Target, 25% cash and 75% stock.';
  const unit={document_id:'synthetic',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:crypto.createHash('sha256').update(text).digest('hex')};
  unit.source_unit_id='source-unit:'+crypto.createHash('sha256').update(`synthetic:0:${unit.end_byte}`).digest('hex');
  const value={bidder:'Buyer',target:'Target',proposal_date:'October 6',consideration:'$152 per share, 25% cash and 75% stock',source_binding_characterisation:null};
  const body={concept_id:'bid.proposal',value,document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence:verifyQuotation(unit,text),producer_model_run_id:'model-run:old',extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version};
  const candidate={...body,candidate_id:contentId('candidate',body),disposition:'resolved',review_state:'PROPOSED',route_provenance:{model_run_id:body.producer_model_run_id}};
  const revision={candidate_id:candidate.candidate_id,occurrence_id:'occurrence:test',proposed_value:value,disposition:'resolved',review_state:'PROPOSED'};revision.revision_id=createRevisionId(candidate,revision.occurrence_id);
  const sb={analysis_run_id:'analysis-run:test',extraction_profile:profile,source_units:[unit],candidates:[candidate],revisions:[revision],section_manifest:{section_manifest_id:'manifest:test',units:[{sequence_index:0,source_unit_id:unit.source_unit_id,document_id:unit.document_id,start_byte:0,end_byte:unit.end_byte,text_sha256:unit.text_sha256}]}};
  const snapshot={analysis_snapshot_id:contentId('analysis-snapshot',sb),...sb};
  const auditProfile=audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE;
  const [batch]=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:[candidate.candidate_id],profile:auditProfile,
    rendered_prompt_byte_count:batch=>require('../lib/storylines/phase1c-candidate-source-audit-runner').candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile:auditProfile,batch})});
  const citations=[{source_unit_id:unit.source_unit_id,quotation:text}];
  const support=audit.candidateSourceAuditValuePointers(value).map(json_pointer=>({json_pointer,origin:'CANDIDATE_QUOTATION',citations}));
  const findings=[{candidate_id:candidate.candidate_id,field_support:[...support,{json_pointer:'/source_binding_characterisation',origin:'UNSUPPORTED',citations:[]}],
    source_findings:[{kind:'PROPOSAL_BASIS',value:'BIDDER_COMMUNICATION',citations},{kind:'DOCUMENT_ORIGIN',value:'BIDDER_SIDE',citations},{kind:'COMMUNICATION_FORM',value:'CONCRETE_PROPOSAL',citations},{kind:'COMPOSITION',value:composition,citations}],concept_fit:{state:'SUPPORTED',reason:'Explicit bid.',citations}}];
  const output={audit_batch_id:batch.audit_batch_id,target_process_profile_binding:batch.target_process_profile_binding,findings,audit_proposals:[]};
  const validation=audit.validateCandidateSourceAuditOutput({batch,output});
  const ab={schema:batch.contract_version,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:'snapshot-digest:test',candidates:[candidate],field_support_assessments:validation.findings,audit_proposals:[],batch_ids:[batch.audit_batch_id]};ab.issue_projection=audit.projectCandidateSourceAuditIssues(ab);
  const prior_audit={candidate_source_audit_id:contentId('candidate-source-audit',ab),...ab};
  const oldRequest={purpose:'candidate-source-audit',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,base_analysis_snapshot_digest:ab.base_analysis_snapshot_digest,...batch};oldRequest.request_digest=modelRequestDigest(oldRequest);
  const raw_response={provider:'offline-test',model:'fixture',output},mb={status:'COMPLETED',audit_batch_id:batch.audit_batch_id,request:oldRequest,request_digest:oldRequest.request_digest,raw_response,response_digest:contentId('model-response',raw_response)};
  const input={snapshot,prior_audit,original_model_run:{model_run_id:contentId('candidate-source-audit-model-run',mb),...mb},candidate_id:candidate.candidate_id,revision_id:revision.revision_id};
  const request=prepare(input),fresh=structuredClone(output);fresh.audit_batch_id=request.batch.audit_batch_id;fresh.findings[0].field_support=support;
  fresh.audit_proposals=[{candidate_id:candidate.candidate_id,proposal_kind:'NORMALISED_CANDIDATE_VALUE',proposed_value:value,field_support:support,
    consideration_components:[{component_key:'mixed-price',economic_chain_id:'purchase-price',counting_role:'COUNT_ONCE',citations}]}];
  return{...input,request,response:{provider:'offline',model:'test',parameters:{test:true},usage:{input_tokens:0,output_tokens:0,cost_usd:0},output:fresh},started_at_ms:1,completed_at_ms:2};
}
test('retained null formatting permits a separate composition review, never automatic bid support',()=>{
  const input=fixture(),before=structuredClone(input),result=record(input);assert.deepEqual(input,before);
  assert.deepEqual(result.proposed_value,result.original_value);assert.equal(result.application,false);
  assert.notEqual(result.model_run.model_run_id,input.original_model_run.model_run_id);assert.equal(result.checked_composition.consideration_components.length,1);
});
test('both no remaining source issue and composition-only issue require a fresh composition check',()=>{
  for(const composition of ['SELF_CONTAINED','BASE_PLUS_ADJUSTMENTS']){
    const input=fixture({composition}),result=record(input);
    assert.equal(result.checked_finding.source_findings.find(row=>row.kind==='COMPOSITION').value,composition);
    assert.equal(result.application,false);assert.equal(result.checked_composition.consideration_components.length,1);
  }
});
test('changed evidence, original audit, economic value or missing fresh composition refuse',()=>{
  for(const change of [x=>x.original_model_run.raw_response.output.findings[0].field_support[0].citations[0].quotation='forged',
    x=>x.prior_audit.candidate_source_audit_id='foreign',x=>x.response.output.audit_proposals[0].proposed_value.consideration='USD 152',
    x=>x.response.output.audit_proposals[0].consideration_components=[]]){
    const input=fixture();change(input);assert.throws(()=>record(input));
  }
});
test('explicit draft selection rechecks original format proof and fresh composition without accepting facts',()=>{
  const input=fixture(),correction=record(input),source_review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',
    correction_id:correction.correction_id,request_digest:correction.request_digest,response_digest:correction.response_digest,
    reviewed_operations:[{candidate_id:input.candidate_id,field:'audit_composition',status:'SOURCE_SUPPORTED',
      evidence_span_ids:[...new Set(correction.evidence.map(row=>row.evidence_span_id))],explanation:'Synthetic unchanged mixed consideration support.'}],
    reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
  const expected_review_id=contentId('draft-correction-source-review',source_review),args={snapshot:input.snapshot,correction,source_review,expected_review_id};
  const {prepareDraftCorrectionSelection:select}=require('../lib/server/draft-correction-selection');
  const selection=select(args);assert.deepEqual(selection.records[0].value,input.snapshot.candidates[0].value);
  const projected=select({...args,evidence_projection:'VERIFIED_AUDIT_TO_SOURCE_SPANS_V1'});
  assert(projected.records[0].evidence.every(row=>/^evidence-span:/.test(row.evidence_span_id)));
  assert.deepEqual(projected.records[0].evidence.map(({evidence_span_id,...body})=>body),selection.records[0].evidence.map(({evidence_span_id,...body})=>body));
  assert(projected.records[0].evidence_identity_mapping.every(row=>/^candidate-source-audit-evidence:/.test(row.original_evidence_span_id)&&/^evidence-span:/.test(row.selected_evidence_span_id)));
  require('../lib/server/draft-correction-selection').verifyDraftCorrectionSelection({snapshot:input.snapshot,selection:projected,expected_review_id});
  const forged=structuredClone(projected);forged.records[0].evidence[0].quotation='forged';
  assert.throws(()=>require('../lib/server/draft-correction-selection').verifyDraftCorrectionSelection({snapshot:input.snapshot,selection:forged,expected_review_id}));
  assert.deepEqual(select(args),selection);
  assert.deepEqual(selection.records[0].checks,{structural:'PASS',model:'NOT_CHECKED',human:'NOT_REVIEWED'});
  const changed=structuredClone(args);changed.correction.original_model_run.model_run_id='foreign';assert.throws(()=>select(changed));
});
test('resealed substantive source failures and cited null rows cannot use the format-only route',()=>{
  for(const mutate of [output=>{const row=output.findings[0].field_support.find(row=>row.json_pointer==='/consideration');row.origin='UNSUPPORTED';row.citations=[];},
    output=>{output.findings[0].field_support.find(row=>row.json_pointer==='/source_binding_characterisation').citations=output.findings[0].concept_fit.citations;}]){
    const input=fixture(),model=input.original_model_run;mutate(model.raw_response.output);
    model.response_digest=contentId('model-response',model.raw_response);
    const {model_run_id,...body}=model;model.model_run_id=contentId('candidate-source-audit-model-run',body);
    assert.throws(()=>prepare(input));
  }
});
