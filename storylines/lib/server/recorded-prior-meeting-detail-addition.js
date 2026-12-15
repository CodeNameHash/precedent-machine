'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {createRevisionId}=require('../storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE:profile}=require('../storylines/phase2-meeting-detail-profile');
const {deriveRecordedPriorMeetingDetail}=require('./recorded-prior-meeting-detail-derivation');
function prepareRecordedPriorMeetingDetailAddition({snapshot,derivation}){
 const rebuilt=deriveRecordedPriorMeetingDetail({snapshot,request:derivation.request,response:derivation.response,
  analysis_run_id:derivation.analysis_run_id,prior_owner_binding:derivation.prior_owner_binding});
 assert.deepEqual(derivation,rebuilt,'RECORDED_DETAIL_DERIVATION_CHANGED');
 const raw=derivation.response.output.candidates[0],unit=derivation.request.source_unit;
 const identity={concept_id:raw.concept_id,value:derivation.normalised_value,document_id:unit.document_id,
  source_unit_id:unit.source_unit_id,evidence:derivation.evidence[0],producer_model_run_id:derivation.model_run.model_run_id,
  extraction_profile_id:profile.profile_id,extraction_profile_version:profile.version,field_evidence:raw.field_evidence};
 const candidate={candidate_id:contentId('candidate',identity),...structuredClone(identity),review_state:'PROPOSED',disposition:'resolved',
  disposition_reason:'EXPLICIT_DRAFT_REFERENCE_DERIVATION',route_provenance:{router:'RECORDED_DIAGNOSTIC_DERIVATION/V1',
   source_unit_id:unit.source_unit_id,model_run_id:derivation.model_run.model_run_id,derivation_id:derivation.derivation_id},
  supporting_evidence:structuredClone(derivation.evidence.slice(1))};
 const owner=snapshot.candidates.find(c=>c.candidate_id===derivation.prior_owner_binding.original_candidate_id);assert(owner);
 const occurrence_id=contentId('recorded-diagnostic-occurrence',{derivation_id:derivation.derivation_id,candidate_id:candidate.candidate_id});
 const revision={candidate_id:candidate.candidate_id,revision_id:createRevisionId(candidate,occurrence_id),occurrence_id,
  proposed_value:structuredClone(candidate.value),review_state:'PROPOSED',disposition:'resolved'};
 const snapshotBody={analysis_run_id:derivation.analysis_run_id,extraction_profile:profile,source_units:structuredClone(snapshot.source_units),
  model_runs:[structuredClone(derivation.model_run)],candidates:[structuredClone(owner),candidate],
  revisions:[structuredClone(currentRevision(snapshot.revisions,owner.candidate_id)),revision],unresolved_references:[],
  diagnostic_derivation:{derivation_id:derivation.derivation_id,state:'DRAFT_REFERENCE_DERIVED',ordinary_extraction_state:'REFERENCE_UNRESOLVED'}};
 const model_snapshot={analysis_snapshot_id:contentId('analysis-snapshot',snapshotBody),...snapshotBody};
 const prepared=require('./draft-meeting-detail-addition').prepareDraftMeetingDetailAddition({snapshot,model_snapshot,
  request:derivation.request,response:derivation.response,candidate_id:candidate.candidate_id,prior_owner_binding:derivation.prior_owner_binding});
 const {correction_id,...body}=prepared;
 const complete={...body,recorded_diagnostic_derivation:structuredClone(derivation)};
 return {correction_id:contentId('draft-meeting-detail-addition',complete),...complete};
}
module.exports={prepareRecordedPriorMeetingDetailAddition};
