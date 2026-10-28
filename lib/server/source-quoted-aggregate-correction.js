'use strict';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {AGGREGATE_PROCESS_PROFILE,validateAggregateProcessValue}=require('../storylines/phase2-aggregate-process-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const CONCEPTS=['contact.event','process.material_event','meeting.occurrence'];
const seal=(value,key,kind)=>{const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'QUOTED_ACTIVITY_IDENTITY');return body;};
function prepareSourceQuotedAggregateCorrection({snapshot,fact_account,review,canonical_bytes}){
 plain({snapshot,fact_account,review});seal(snapshot,'analysis_snapshot_id','analysis-snapshot');seal(fact_account,'account_id','combined-fact-account');
 const body=seal(review,'review_id','source-quoted-aggregate-review');
 keys(body,['version','analysis_snapshot_id','fact_account_id','candidate_id','revision_id','proposed_value','classification_review','rationale','reviewer_kind','reference_treatment','human_acceptance']);
 const originalBase=body.version==='source-quoted-aggregate-original-base-review/1';
 assert(originalBase||body.version==='source-quoted-aggregate-review/1');assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(body.fact_account_id,fact_account.account_id);
 assert.equal(body.reviewer_kind,'PREPARING_AGENT_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert.equal(body.reference_treatment,'ORIGINAL_LINEAGE_ONLY_NO_ALIAS');assert(typeof body.rationale==='string'&&body.rationale.trim());
 const candidates=snapshot.candidates.filter(c=>c.candidate_id===body.candidate_id);assert.equal(candidates.length,1);const candidate=candidates[0];assert(CONCEPTS.includes(candidate.concept_id),'QUOTED_ACTIVITY_SOURCE_CONCEPT');
 const revision=originalBase?require('./proposed-revision-correction').proposedRevisionBase(snapshot,candidate.candidate_id,body.revision_id).revision:currentRevision(snapshot.revisions,candidate.candidate_id);assert(revision);assert.equal(revision.revision_id,body.revision_id,'QUOTED_ACTIVITY_STALE_REVISION');assert.deepEqual(revision.proposed_value,candidate.value);assert.equal(candidate.review_state,'PROPOSED');assert.equal(revision.review_state,'PROPOSED');assert(['resolved','review_queue'].includes(candidate.disposition));assert(['resolved','review_queue'].includes(revision.disposition));
 const rows=fact_account.records.filter(r=>r.record_ref.record_id===candidate.candidate_id);assert.equal(rows.length,1);const original=rows[0];assert.equal(original.record_ref.selected_revision_id,revision.revision_id);assert.equal(original.record_ref.concept_id,candidate.concept_id);assert.deepEqual(original.record.value,candidate.value);assert(['UNRESOLVED','CONFLICTING'].includes(original.checks.model.state));assert.equal(original.checks.human.state,'NOT_REVIEWED');
 const manifest=snapshot.section_manifest;seal(manifest,'section_manifest_id','ordered-section-manifest');assert.equal(manifest.document_id,candidate.document_id);assert(manifest.section_id.startsWith('background-section:'));assert.equal(snapshot.documents.filter(d=>d.document_id===candidate.document_id).length,1);
 const document=snapshot.documents.find(d=>d.document_id===candidate.document_id),binding=fact_account.source_binding;
 assert(Buffer.isBuffer(canonical_bytes),'QUOTED_ACTIVITY_CANONICAL_REQUIRED');const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
 assert.equal(hash(canonical_bytes),document.canonical_sha256,'QUOTED_ACTIVITY_CANONICAL_CHANGED');assert.equal(binding.analysis_snapshot_id,snapshot.analysis_snapshot_id);assert.equal(binding.read_scope.analysis_run_id,snapshot.analysis_run_id);assert.equal(binding.document_id,document.document_id);assert.equal(binding.canonical_sha256,document.canonical_sha256);assert.equal(manifest.admission_set_id,snapshot.admission_set_id);
 assert.deepEqual(binding.background_range,{range_id:manifest.section_id,range_key:'BACKGROUND',scope_role:'BACKGROUND',start_byte:manifest.start_byte,end_byte:manifest.end_byte,text_sha256:hash(canonical_bytes.subarray(manifest.start_byte,manifest.end_byte)),source_unit_ids:manifest.units.map(u=>u.source_unit_id)},'QUOTED_ACTIVITY_FOREIGN_BACKGROUND');
 const evidence=[candidate.evidence,...(candidate.supporting_evidence||[])].map(e=>{
  const units=snapshot.source_units.filter(u=>u.source_unit_id===e.source_unit_id);assert.equal(units.length,1);const unit=units[0];assert.equal(unit.document_id,candidate.document_id);
  const bound=manifest.units.filter(u=>u.source_unit_id===unit.source_unit_id);assert.equal(bound.length,1);for(const key of ['document_id','start_byte','end_byte','text_sha256'])assert.deepEqual(unit[key],bound[0][key]);assert(unit.start_byte>=manifest.start_byte&&unit.end_byte<=manifest.end_byte);
  assert.equal(crypto.createHash('sha256').update(unit.text).digest('hex'),unit.text_sha256);assert.equal(Buffer.byteLength(unit.text),unit.end_byte-unit.start_byte);
  assert.equal(canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8'),unit.text);
  const checked=verifyQuotation(unit,e.quotation);assert.equal(checked.verification_state,'EXACT_UNIQUE_MATCH');assert.deepEqual(checked,e);return checked;
 });
 const value=body.proposed_value;validateAggregateProcessValue('process.aggregate_activity',value);
 assert.equal(value.activity_description,candidate.evidence.quotation,'QUOTED_ACTIVITY_CHANGED_QUOTE');assert.equal(value.reported_count,null,'QUOTED_ACTIVITY_INVENTED_COUNT');assert.equal(value.count_qualifier,'UNKNOWN');
 assert(typeof value.period==='string'&&candidate.evidence.quotation.includes(value.period),'QUOTED_ACTIVITY_PERIOD_NOT_QUOTED');
 assert(value.known_participants.length>0);for(const participant of value.known_participants)assert(candidate.evidence.quotation.includes(participant),'QUOTED_ACTIVITY_PARTICIPANT_NOT_QUOTED');
 assert.deepEqual(value.conditions,candidate.value.conditions||[],'QUOTED_ACTIVITY_LOST_CONDITIONS');
 const classification=body.classification_review;keys(classification,['state','activity_kind','count_unit','period','known_participants','whole_quote_scope','count_state']);assert.equal(classification.state,'PROPOSED_SOURCE_CLASSIFICATION');assert.equal(classification.whole_quote_scope,'COMPLETE_ORIGINAL_PRIMARY_QUOTATION');assert.equal(classification.count_state,'NOT_DISCLOSED');
 for(const field of ['activity_kind','count_unit','period','known_participants'])assert.deepEqual(classification[field],value[field],'QUOTED_ACTIVITY_CLASSIFICATION_CHANGED');
 const result={version:'source-quoted-aggregate-correction/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,base_fact_account_id:fact_account.account_id,candidate_id:candidate.candidate_id,prior_revision_id:revision.revision_id,original_concept_id:candidate.concept_id,original_value:structuredClone(candidate.value),original_held_record:structuredClone(original),target_profile:AGGREGATE_PROCESS_PROFILE,target_concept_id:'process.aggregate_activity',proposed_value:structuredClone(value),evidence,source_review:structuredClone(review),reference_treatment:'ORIGINAL_LINEAGE_ONLY_NO_ALIAS',timeline_event:false,application:false,human_acceptance:false,publication:false};
 if(originalBase){result.version='source-quoted-aggregate-original-base-correction/1';result.original_revision_selection=true;result.retained_later_revision_ids=snapshot.revisions.filter(r=>r.candidate_id===candidate.candidate_id&&r.revision_id!==revision.revision_id).map(r=>r.revision_id);}
 const pending={...result,independent_source_review:'PENDING'};return {...pending,correction_id:contentId('source-quoted-aggregate-correction',pending)};
}
module.exports={prepareSourceQuotedAggregateCorrection};
