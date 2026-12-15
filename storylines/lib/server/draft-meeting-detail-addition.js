'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {modelRequestDigest}=require('../storylines/phase1a-model-provider');
const {verifyQuotation,createCompletedModelRunRecord}=require('../storylines/phase1a-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {prepareSourceTopicCoverageReview}=require('../storylines/source-topic-coverage-review');
const {MEETING_DETAIL_PROCESS_PROFILE,validateMeetingDetailProcessValue}=require('../storylines/phase2-meeting-detail-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const {recordOrderedCandidateSourceRepair}=require('../storylines/ordered-candidate-source-repair');
function snapshotIdentity(snapshot){const {analysis_snapshot_id,...body}=snapshot;assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',body));}
function selected(snapshot,id){
 const rows=snapshot.candidates.filter(c=>c.candidate_id===id);assert.equal(rows.length,1);
 const candidate=rows[0],revision=currentRevision(snapshot.revisions,id);
 assert.equal(candidate.review_state,'PROPOSED');assert.equal(candidate.disposition,'resolved');
 assert(revision);assert.equal(revision.review_state,'PROPOSED');assert.equal(revision.disposition,'resolved');
 assert.deepEqual(candidate.value,revision.proposed_value);return candidate;
}
function prepareDraftMeetingDetailAddition({snapshot,model_snapshot,request,response,candidate_id,reference_rebindings=[],qualification=null,wording_correction=null,prior_owner_binding=null}){
 plain({snapshot,model_snapshot,request,response,candidate_id,reference_rebindings,qualification,wording_correction});
 snapshotIdentity(snapshot);snapshotIdentity(model_snapshot);
 assert.deepEqual(model_snapshot.extraction_profile,MEETING_DETAIL_PROCESS_PROFILE);
 const candidate=selected(model_snapshot,candidate_id);assert.equal(candidate.concept_id,'process.material_event');
 assert.equal(candidate.value.occurrence_scope,'MEETING_DETAIL');validateMeetingDetailProcessValue(candidate.concept_id,candidate.value);
 assert(!snapshot.candidates.some(c=>c.candidate_id===candidate_id),'DRAFT_DETAIL_ALREADY_PRESENT');
 const models=model_snapshot.model_runs.filter(m=>m.model_run_id===candidate.producer_model_run_id);assert.equal(models.length,1);
 assert.equal(models[0].purpose,'source-unit-extraction');assert.equal(models[0].request_digest,modelRequestDigest(request));
 assert.equal(models[0].response_digest,contentId('model-response',response));
 const model=createCompletedModelRunRecord({analysis_run_id:model_snapshot.analysis_run_id,purpose:models[0].purpose,request,response,
  prompt_template_digest:models[0].prompt_template_digest,extraction_profile_version:models[0].extraction_profile_version,
  source_unit_digest:models[0].source_unit_digest,started_at_ms:0,completed_at_ms:0});
 assert.equal(model.model_run_id,candidate.producer_model_run_id,'DRAFT_DETAIL_PRODUCER_CHANGED');
 assert.deepEqual(request.extraction_profile,model_snapshot.extraction_profile);
 assert.equal(request.source_unit.source_unit_id,candidate.source_unit_id);
 const raw=response.output.candidates.filter(c=>c.concept_id===candidate.concept_id&&c.quotation===candidate.evidence.quotation);assert.equal(raw.length,1);
 const normalised=structuredClone(raw[0].value),unit=model_snapshot.source_units.find(u=>u.source_unit_id===candidate.source_unit_id);assert(unit);
 let priorOwner=null,ownerEvidence;
 if(prior_owner_binding!==null){
  plain(prior_owner_binding);
  priorOwner=require('./draft-prior-meeting-owner').verifyDraftPriorMeetingOwner({snapshot,model_snapshot,request,
   reference:normalised.meeting_reference,binding:prior_owner_binding,unit});
  if(priorOwner.prior.extraction_profile_version!==MEETING_DETAIL_PROCESS_PROFILE.version){
   const derivation=require('./recorded-prior-meeting-detail-derivation').deriveRecordedPriorMeetingDetail({snapshot,request,response,
    analysis_run_id:model_snapshot.analysis_run_id,prior_owner_binding});
   assert.deepEqual(model_snapshot.diagnostic_derivation,{derivation_id:derivation.derivation_id,state:'DRAFT_REFERENCE_DERIVED',
    ordinary_extraction_state:'REFERENCE_UNRESOLVED'},'DRAFT_DETAIL_RECORDED_DERIVATION_REQUIRED');
  }
  ownerEvidence=priorOwner.evidence;normalised.meeting_reference=priorOwner.normalised_reference;
 }else{
  assert.equal(normalised.meeting_reference.kind,'SOURCE_ANCHOR');
  ownerEvidence=verifyQuotation(unit,normalised.meeting_reference.quotation);assert.equal(ownerEvidence.verification_state,'EXACT_UNIQUE_MATCH');
  normalised.meeting_reference={kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence_span_id:ownerEvidence.evidence_span_id};
 }
 normalised.related_event_references=normalised.related_event_references.map(ref=>ref.kind==='PRIOR_CONTEXT'?{...ref,kind:'CANDIDATE'}:ref);
 assert.deepEqual(normalised,candidate.value,'DRAFT_DETAIL_MODEL_VALUE_CHANGED');
 const evidence=[candidate.evidence,...(candidate.supporting_evidence||[])];
 const sources=[...new Set(evidence.map(e=>e.source_unit_id))].map(id=>{
  const from=model_snapshot.source_units.filter(u=>u.source_unit_id===id),to=snapshot.source_units.filter(u=>u.source_unit_id===id);assert.equal(from.length,1);assert.equal(to.length,1);
  for(const field of ['document_id','source_unit_id','start_byte','end_byte','text','text_sha256'])assert.deepEqual(from[0][field],to[0][field]);return from[0];
 });
 const context=candidate.value.related_event_references.map(ref=>selected(model_snapshot,ref.candidate_id));
 prepareSourceTopicCoverageReview({scope_id:'draft-detail-source-integrity',source_units:sources,candidates:[candidate,...context]});
 const owners=priorOwner?[priorOwner.owner]:snapshot.candidates.filter(c=>c.concept_id==='meeting.occurrence'&&c.document_id===unit.document_id&&c.source_unit_id===unit.source_unit_id&&c.evidence.evidence_span_id===ownerEvidence.evidence_span_id);
 assert.equal(owners.length,1,'DRAFT_DETAIL_OWNER_AMBIGUOUS');const owner=selected(snapshot,owners[0].candidate_id);
 assert.deepEqual(owner.evidence,ownerEvidence);assert.equal(candidate.value.event_date,owner.value.meeting_date,'DRAFT_DETAIL_OWNER_DATE');
 assert.equal(reference_rebindings.length,candidate.value.related_event_references.length);
 const value=structuredClone(candidate.value),seen=new Set();
 if(priorOwner)value.meeting_reference={...value.meeting_reference,candidate_id:owner.candidate_id};
 for(const binding of reference_rebindings){
  keys(binding,['reference_index','original_candidate_id','target_candidate_id','original_value','target_value','explanation']);
  assert(Number.isInteger(binding.reference_index)&&binding.reference_index>=0&&!seen.has(binding.reference_index));seen.add(binding.reference_index);
  const ref=value.related_event_references[binding.reference_index];assert(ref&&ref.kind==='CANDIDATE'&&ref.concept_id==='bid.proposal');
  assert.equal(ref.candidate_id,binding.original_candidate_id);
  const prior=selected(model_snapshot,binding.original_candidate_id),target=selected(snapshot,binding.target_candidate_id);
  assert.equal(prior.concept_id,'bid.proposal');assert.equal(target.concept_id,prior.concept_id);
  assert.deepEqual(prior.value,binding.original_value);assert.deepEqual(target.value,binding.target_value);
  assert.deepEqual(prior.evidence,target.evidence);assert.equal(ref.evidence_span_id,target.evidence.evidence_span_id);
  assert(typeof binding.explanation==='string'&&binding.explanation.trim());
  value.related_event_references[binding.reference_index]={...ref,candidate_id:target.candidate_id};
 }
 assert(qualification===null||typeof qualification==='string'&&qualification.trim());
 let qualificationResolution=null;
 if(wording_correction!==null){
  assert(qualification,'DRAFT_DETAIL_ORIGINAL_QUALIFICATION_REQUIRED');
  const model=wording_correction.model_run;assert(model);
  const rebuilt=recordOrderedCandidateSourceRepair({snapshot:model_snapshot,request:model.request,response:model.response,
   started_at_ms:model.started_at_ms,completed_at_ms:model.completed_at_ms});
  assert.deepEqual(wording_correction,rebuilt,'DRAFT_DETAIL_WORDING_CORRECTION_CHANGED');
  assert.equal(rebuilt.operations.length,1);const row=rebuilt.operations[0];
  assert.equal(row.operation.candidate_id,candidate_id);assert.equal(row.operation.field,'description');
  assert.equal(row.operation.status,'CHECKED_CHANGE');
  assert.deepEqual(row.proposed_value,{...candidate.value,description:row.operation.replacement_value});
  value.description=row.operation.replacement_value;
  for(const proof of row.evidence){assert(sources.some(source=>source.source_unit_id===proof.source_unit_id),'DRAFT_DETAIL_FOREIGN_REPAIR_SOURCE');
   if(!evidence.some(e=>e.evidence_span_id===proof.evidence_span_id))evidence.push(proof);}
  qualificationResolution={original_qualification:qualification,correction_id:rebuilt.correction_id,
   producer_model_run_id:rebuilt.producer_model_run_id,state:'PROPOSED_REQUIRES_INDEPENDENT_SOURCE_REVIEW'};
 }
 const body={version:'draft-meeting-detail-addition/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
  model_snapshot:structuredClone(model_snapshot),request:structuredClone(request),response:structuredClone(response),
  candidate_id,producer_model_run_id:candidate.producer_model_run_id,original_value:structuredClone(candidate.value),
  request_digest:models[0].request_digest,response_digest:models[0].response_digest,
  proposed_value:value,target_profile:structuredClone(model_snapshot.extraction_profile),evidence:structuredClone(evidence),
  meeting_owner_candidate_id:owner.candidate_id,meeting_owner_value:structuredClone(owner.value),
  reference_rebindings:structuredClone(reference_rebindings),qualification,
  ...(prior_owner_binding?{prior_owner_binding:structuredClone(prior_owner_binding)}:{}),
  ...(wording_correction?{wording_correction:structuredClone(wording_correction),qualification_resolution:qualificationResolution}:{}),
  state:qualification&&!wording_correction?'HELD_QUALIFICATION':'PROPOSED',provider_calls:0,application:false,human_acceptance:false,publication:false};
 return {correction_id:contentId('draft-meeting-detail-addition',body),...body};
}
module.exports={prepareDraftMeetingDetailAddition};
