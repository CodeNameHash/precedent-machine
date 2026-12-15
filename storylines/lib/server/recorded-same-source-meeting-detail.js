'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const analysis=require('../storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE:profile}=require('../storylines/phase2-meeting-detail-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function deriveSameSourceMeetingDetail({snapshot,request,response,analysis_run_id,model_run,owner_binding,canonical_document}){
 plain({snapshot,request,response,analysis_run_id,model_run,owner_binding,canonical_document});
 const {analysis_snapshot_id,...snapshotBody}=snapshot;assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',snapshotBody));
 assert.notEqual(analysis_run_id,snapshot.analysis_run_id);assert(analysis_run_id.startsWith('analysis-run:'));
 assert.deepEqual(request.extraction_profile,profile);assert.equal(request.purpose,'source-unit-extraction');
 keys(owner_binding,['candidate_id','revision_id','value','evidence']);
 const owners=snapshot.candidates.filter(c=>c.candidate_id===owner_binding.candidate_id);assert.equal(owners.length,1,'SAME_SOURCE_OWNER_MISSING');const owner=owners[0];
 assert.equal(owner.concept_id,'meeting.occurrence');assert.equal(owner.review_state,'PROPOSED');assert.equal(owner.disposition,'resolved');
 const revision=currentRevision(snapshot.revisions,owner.candidate_id);assert(revision);assert.equal(revision.revision_id,owner_binding.revision_id,'SAME_SOURCE_OWNER_STALE');
 assert.equal(revision.review_state,'PROPOSED');assert.equal(revision.disposition,'resolved');assert.deepEqual(revision.proposed_value,owner.value);assert.deepEqual(owner.value,owner_binding.value);assert.deepEqual(owner.evidence,owner_binding.evidence);
 const units=snapshot.source_units.filter(u=>u.source_unit_id===request.source_unit.source_unit_id);assert.equal(units.length,1);const unit=units[0];
 for(const k of ['source_unit_id','document_id','start_byte','end_byte','text','text_sha256'])assert.deepEqual(request.source_unit[k],unit[k]);
 assert.equal(owner.source_unit_id,unit.source_unit_id,'SAME_SOURCE_OWNER_FOREIGN');assert.equal(owner.document_id,unit.document_id);
 const documents=snapshot.documents.filter(d=>d.document_id===unit.document_id);assert.equal(documents.length,1);assert.equal(canonical_document.document_id,unit.document_id);
 const canonical=Buffer.from(canonical_document.canonical_utf8_base64,'base64');assert.equal(canonical.toString('base64'),canonical_document.canonical_utf8_base64);
 assert.equal(hash(canonical),documents[0].canonical_sha256);assert.equal(canonical_document.canonical_sha256,documents[0].canonical_sha256);assert.equal(canonical.length,canonical_document.canonical_byte_length);
 assert.equal(canonical.subarray(unit.start_byte,unit.end_byte).toString(),unit.text,'SAME_SOURCE_CANONICAL_CHANGED');assert.equal(hash(Buffer.from(unit.text)),unit.text_sha256);
 assert.equal(response.output.candidates.length,1,'SAME_SOURCE_ONE_DETAIL_ONLY');assert.deepEqual(response.output.unresolved_references,[]);
 const raw=response.output.candidates[0];assert.equal(raw.concept_id,'process.material_event');assert.equal(raw.value.occurrence_scope,'MEETING_DETAIL');assert.deepEqual(raw.value.related_event_references,[]);
 keys(raw.value.meeting_reference,['kind','concept_id','quotation']);assert.equal(raw.value.meeting_reference.kind,'SOURCE_ANCHOR');assert.equal(raw.value.meeting_reference.concept_id,'meeting.occurrence');
 const proof=analysis.verifyQuotation(unit,raw.value.meeting_reference.quotation);assert.equal(proof.verification_state,'EXACT_UNIQUE_MATCH');assert.deepEqual(proof,owner.evidence,'SAME_SOURCE_OWNER_PROOF_CHANGED');
 const matching=snapshot.candidates.filter(c=>c.concept_id==='meeting.occurrence'&&c.source_unit_id===unit.source_unit_id&&c.evidence.evidence_span_id===proof.evidence_span_id);assert.equal(matching.length,1,'SAME_SOURCE_OWNER_AMBIGUOUS');
 assert.equal(raw.value.event_date,owner.value.meeting_date);
 const expectedModel=analysis.createCompletedModelRunRecord({analysis_run_id,purpose:request.purpose,request,response,prompt_template_digest:request.prompt_template.digest,extraction_profile_version:profile.version,source_unit_digest:unit.text_sha256,started_at_ms:model_run.started_at_ms,completed_at_ms:model_run.completed_at_ms});
 assert.deepEqual(model_run,expectedModel,'SAME_SOURCE_RECORDED_PRODUCER_CHANGED');const model=structuredClone(model_run);
 const ordinary=analysis.validateRecordedExtractionOutput({request,response,model_run_id:model.model_run_id,original_candidates:snapshot.candidates,source_units:snapshot.source_units});
 assert.equal(ordinary.candidates.length,1);assert.equal(ordinary.candidates[0].disposition,'review_queue');assert.equal(ordinary.candidates[0].disposition_reason,'PROCESS_REFERENCE_UNRESOLVED');
 assert.deepEqual(ordinary.candidates[0].value,{...raw.value,meeting_reference:null},'SAME_SOURCE_OTHER_VALUE_REFUSAL');
 assert.equal(ordinary.unresolved_references.length,1);assert.equal(ordinary.unresolved_references[0].reference_text,`process.material_event.meeting_reference:UNAVAILABLE_REFERENCE:meeting.occurrence:${raw.value.meeting_reference.quotation}`,'SAME_SOURCE_OTHER_REFUSAL');
 const normalised_value={...structuredClone(raw.value),meeting_reference:{kind:'SOURCE_ANCHOR',concept_id:'meeting.occurrence',document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence_span_id:proof.evidence_span_id}};
 const body={version:'recorded-same-source-meeting-detail/1',base_analysis_snapshot_id:analysis_snapshot_id,analysis_run_id,request:structuredClone(request),response:structuredClone(response),owner_binding:structuredClone(owner_binding),canonical_document:structuredClone(canonical_document),ordinary_output:ordinary,normalised_value,
  model_run:model,ordinary_extraction_state:'REFERENCE_UNRESOLVED',derivation_state:'DRAFT_REFERENCE_DERIVED',timing:{state:'ORIGINAL_RECORDED_TIMING_PRESERVED',model_elapsed_ms:model.elapsed_ms},provider_calls:0,application:false,human_acceptance:false,publication:false};
 return {derivation_id:contentId('recorded-same-source-meeting-detail',body),...body};
}
function prepareSameSourceMeetingDetailAddition({snapshot,derivation}){
 const rebuilt=deriveSameSourceMeetingDetail({snapshot,request:derivation.request,response:derivation.response,analysis_run_id:derivation.analysis_run_id,model_run:derivation.model_run,owner_binding:derivation.owner_binding,canonical_document:derivation.canonical_document});assert.deepEqual(derivation,rebuilt);
 const old=derivation.ordinary_output.candidates[0],identity={concept_id:old.concept_id,value:derivation.normalised_value,document_id:old.document_id,source_unit_id:old.source_unit_id,evidence:old.evidence,producer_model_run_id:old.producer_model_run_id,extraction_profile_id:old.extraction_profile_id,extraction_profile_version:old.extraction_profile_version,field_evidence:old.field_evidence};
 const candidate={...identity,candidate_id:contentId('candidate',identity),review_state:'PROPOSED',disposition:'resolved',disposition_reason:'EXPLICIT_DRAFT_REFERENCE_DERIVATION',route_provenance:{router:'RECORDED_SAME_SOURCE_DERIVATION/V1',derivation_id:derivation.derivation_id,model_run_id:old.producer_model_run_id},supporting_evidence:[]};
 const occurrence_id=contentId('recorded-diagnostic-occurrence',{derivation_id:derivation.derivation_id,candidate_id:candidate.candidate_id}),revision={candidate_id:candidate.candidate_id,revision_id:analysis.createRevisionId(candidate,occurrence_id),occurrence_id,proposed_value:candidate.value,review_state:'PROPOSED',disposition:'resolved'};
 const body={analysis_run_id:derivation.analysis_run_id,extraction_profile:profile,source_units:snapshot.source_units,model_runs:[derivation.model_run],candidates:[candidate],revisions:[revision],unresolved_references:[],diagnostic_derivation:{derivation_id:derivation.derivation_id,ordinary_extraction_state:'REFERENCE_UNRESOLVED'}};
 const model_snapshot={analysis_snapshot_id:contentId('analysis-snapshot',body),...body};
 const addition=require('./draft-meeting-detail-addition').prepareDraftMeetingDetailAddition({snapshot,model_snapshot,request:derivation.request,response:derivation.response,candidate_id:candidate.candidate_id});
 const {correction_id,...prepared}=addition;
 const complete={...prepared,proposed_value:{...prepared.proposed_value,meeting_reference:{kind:'CANDIDATE',concept_id:'meeting.occurrence',candidate_id:derivation.owner_binding.candidate_id,evidence_span_id:derivation.owner_binding.evidence.evidence_span_id}},recorded_same_source_derivation:structuredClone(derivation)};
 return {correction_id:contentId('draft-meeting-detail-addition',complete),...complete};
}
module.exports={deriveSameSourceMeetingDetail,prepareSameSourceMeetingDetailAddition};
