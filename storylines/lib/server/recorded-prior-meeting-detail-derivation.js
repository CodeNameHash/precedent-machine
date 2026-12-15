'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {modelRequestDigest}=require('../storylines/phase1a-model-provider');
const {verifyQuotation,createCompletedModelRunRecord,validateRecordedExtractionOutput}=require('../storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE:profile,validateMeetingDetailProcessValue}=require('../storylines/phase2-meeting-detail-profile');
const {assertCandidateProposalProvenance,partitionProcessCandidateProposals}=require('../storylines/phase1a-candidate-exclusion');
const {resolveProcessValuesForProfile}=require('../storylines/process-profile-runtime');
const {verifyDraftPriorMeetingOwner}=require('./draft-prior-meeting-owner');
function deriveRecordedPriorMeetingDetail({snapshot,request,response,analysis_run_id,prior_owner_binding}){
 const {analysis_snapshot_id,...snapshotBody}=snapshot;
 assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',snapshotBody));
 assert(typeof analysis_run_id==='string'&&analysis_run_id.startsWith('analysis-run:')&&analysis_run_id!==snapshot.analysis_run_id);
 assert.equal(request.purpose,'source-unit-extraction');assert.deepEqual(request.extraction_profile,profile);
 const unit=snapshot.source_units[request.sequence_index];assert(unit);
 for(const field of ['source_unit_id','document_id','text','text_sha256','start_byte','end_byte'])assert.deepEqual(request.source_unit[field],unit[field]);
 assert.equal(response.output.candidates.length,1,'PRIOR_MEETING_DIAGNOSTIC_ONE_DETAIL_ONLY');
 assert.deepEqual(response.output.unresolved_references||[],[],'PRIOR_MEETING_DIAGNOSTIC_OTHER_UNRESOLVED');
 const raw=response.output.candidates[0];assert.equal(raw.concept_id,'process.material_event');
 assert.equal(raw.value.occurrence_scope,'MEETING_DETAIL');assert.deepEqual(raw.value.related_event_references,[]);
 validateMeetingDetailProcessValue(raw.concept_id,raw.value);
 const owner=verifyDraftPriorMeetingOwner({snapshot,model_snapshot:snapshot,request,reference:raw.value.meeting_reference,
  binding:prior_owner_binding,unit});
 assert.equal(prior_owner_binding.original_candidate_id,prior_owner_binding.target_candidate_id);
 const model=createCompletedModelRunRecord({analysis_run_id,purpose:request.purpose,request,response,
  prompt_template_digest:request.prompt_template.digest,extraction_profile_version:profile.version,source_unit_digest:unit.text_sha256,
  started_at_ms:0,completed_at_ms:0});
 const ordinary_output=validateRecordedExtractionOutput({request,response,model_run_id:model.model_run_id,
  original_candidates:snapshot.candidates,source_units:snapshot.source_units});
 assert.equal(ordinary_output.candidates.length,1);
 assert.equal(ordinary_output.candidates[0].disposition,'review_queue');
 const allowed=assertCandidateProposalProvenance({proposal:raw,context_packet:request.section_context});
 const originalContext={lookupOriginalCandidates:id=>snapshot.candidates.filter(c=>c.candidate_id===id),sourceUnits:snapshot.source_units};
 const partition=partitionProcessCandidateProposals({proposals:[raw],unit,model_run_id:model.model_run_id,
  extraction_profile:profile,verify_quotation:verifyQuotation,context_packet:request.section_context,original_context:originalContext});
 assert.deepEqual(partition.exclusions,[],'PRIOR_MEETING_DIAGNOSTIC_EXCLUDED');assert.deepEqual(partition.survivors,[raw]);
 const ordinary=resolveProcessValuesForProfile({profile,proposals:[raw],unit,contextPacket:request.section_context,
  verifyQuotation,...originalContext});
 assert.deepEqual(ordinary.values,[{...raw.value,meeting_reference:null}],'PRIOR_MEETING_DIAGNOSTIC_OTHER_CHANGE');
 assert.deepEqual(ordinary.unresolved_owner_indexes,[0]);
 assert.deepEqual(ordinary.generated_unresolved_references,[{owner_index:0,
  reference_text:`process.material_event.meeting_reference:UNAVAILABLE_TYPED_MEETING:meeting.occurrence:${owner.owner.candidate_id}`,
  quotation:raw.quotation}],'PRIOR_MEETING_DIAGNOSTIC_OTHER_REFUSAL');
 const evidence=verifyQuotation(unit,raw.quotation);assert.equal(evidence.verification_state,'EXACT_UNIQUE_MATCH');
 const supporting=new Map();
 for(const row of Object.values(raw.field_evidence))for(const id of row.evidence_span_ids||[]){
  if(row.origin!=='PRIOR_CONTEXT')continue;
  const spans=allowed.get(id);assert(spans?.length===1,'PRIOR_MEETING_DIAGNOSTIC_SUPPORT_AMBIGUOUS');
  const span=spans[0],sources=snapshot.source_units.filter(s=>s.source_unit_id===span.source_unit_id);assert.equal(sources.length,1);
  assert.deepEqual(verifyQuotation(sources[0],span.quotation),span);supporting.set(id,span);
 }
 supporting.set(owner.evidence.evidence_span_id,owner.evidence);
 const normalised_value={...structuredClone(raw.value),meeting_reference:{...owner.normalised_reference,candidate_id:owner.owner.candidate_id}};
 validateMeetingDetailProcessValue(raw.concept_id,normalised_value);
 const body={version:'recorded-prior-meeting-detail-derivation/1',base_analysis_snapshot_id:analysis_snapshot_id,
  analysis_run_id,request:structuredClone(request),response:structuredClone(response),
  request_digest:modelRequestDigest(request),response_digest:contentId('model-response',response),
  model_run:{...model,started_at_ms:null,completed_at_ms:null,elapsed_ms:null},
  prior_owner_binding:structuredClone(prior_owner_binding),ordinary_validation:ordinary,ordinary_output,
  timing:{state:'NOT_MEASURED_BY_NORMALISATION',model_elapsed_ms:null},
  ordinary_extraction_state:'REFERENCE_UNRESOLVED',derivation_state:'DRAFT_REFERENCE_DERIVED',
  normalised_value,evidence:[evidence,...[...supporting.values()].filter(s=>s.evidence_span_id!==evidence.evidence_span_id)],
  provider_calls:0,application:false,human_acceptance:false,publication:false};
 return {derivation_id:contentId('recorded-prior-meeting-detail-derivation',body),...body};
}
module.exports={deriveRecordedPriorMeetingDetail};
