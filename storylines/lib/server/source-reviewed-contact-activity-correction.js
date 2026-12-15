'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {AGGREGATE_PROCESS_PROFILE,validateAggregateProcessValue}=require('../storylines/phase2-aggregate-process-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const sealed=(value,key,kind)=>{const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'ACTIVITY_IDENTITY_CHANGED');return body;};
function prepareSourceReviewedContactActivity({snapshot,review}){
 plain({snapshot,review});sealed(snapshot,'analysis_snapshot_id','analysis-snapshot');
 const body=sealed(review,'review_id','contact-activity-source-review');
 keys(body,['version','analysis_snapshot_id','candidate_id','revision_id','proposed_value','rationale','reviewer_kind','human_acceptance']);
 assert.equal(body.version,'contact-activity-source-review/1');assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(body.reviewer_kind,'AGENT_WHOLE_VALUE_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);assert(typeof body.rationale==='string'&&body.rationale.trim());
 const matches=snapshot.candidates.filter(c=>c.candidate_id===body.candidate_id);assert.equal(matches.length,1);
 const candidate=matches[0],revision=currentRevision(snapshot.revisions,candidate.candidate_id);
 assert.equal(candidate.concept_id,'contact.event');assert.equal(candidate.review_state,'PROPOSED');assert(['resolved','review_queue'].includes(candidate.disposition));
 assert(revision&&revision.revision_id===body.revision_id,'ACTIVITY_STALE_REVISION');assert.equal(revision.review_state,'PROPOSED');assert(['resolved','review_queue'].includes(revision.disposition));assert.deepEqual(revision.proposed_value,candidate.value);
 const value=candidate.value;assert.equal(value.contact_date,null,'ACTIVITY_KNOWN_DATE');assert.equal(value.contact_form,null,'ACTIVITY_KNOWN_FORM');
 assert(typeof value.relative_time==='string'&&value.relative_time.trim());assert(Array.isArray(value.actors)&&value.actors.length>0&&new Set(value.actors).size===value.actors.length);
 const check=e=>{const units=snapshot.source_units.filter(u=>u.source_unit_id===e.source_unit_id);assert.equal(units.length,1);assert.equal(units[0].document_id,candidate.document_id);const proof=verifyQuotation(units[0],e.quotation);assert.equal(proof.verification_state,'EXACT_UNIQUE_MATCH');assert.equal(proof.evidence_span_id,e.evidence_span_id);return proof;};
 const evidence=[check(candidate.evidence)];assert(evidence[0].quotation.includes(value.relative_time));
 for(const actor of value.actors)assert(evidence[0].quotation.includes(actor),'ACTIVITY_PARTICIPANT_UNSUPPORTED');
 for(const ref of value.related_event_references||[]){
  const targets=snapshot.candidates.filter(c=>c.concept_id===ref.concept_id&&c.evidence?.evidence_span_id===ref.evidence_span_id&&(ref.kind!=='CANDIDATE'||c.candidate_id===ref.candidate_id));
  assert.equal(targets.length,1,'ACTIVITY_REFERENCE_AMBIGUOUS');assert(['CANDIDATE','SOURCE_ANCHOR'].includes(ref.kind));
  if(ref.kind==='SOURCE_ANCHOR'){assert.equal(ref.document_id,targets[0].evidence.document_id);assert.equal(ref.source_unit_id,targets[0].evidence.source_unit_id);}
  evidence.push(check(targets[0].evidence));
 }
 const expected={activity_kind:'CONTACTED',activity_description:evidence[0].quotation,reported_count:null,count_unit:'CONTACTS',count_qualifier:'UNKNOWN',period:value.relative_time,known_participants:value.actors,conditions:value.conditions||[]};
 assert.deepEqual(body.proposed_value,expected,'ACTIVITY_UNSUPPORTED_VALUE_CHANGE');validateAggregateProcessValue('process.aggregate_activity',expected);
 const result={version:'source-reviewed-contact-activity-correction/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,prior_revision_id:revision.revision_id,original_concept_id:candidate.concept_id,original_value:structuredClone(value),target_profile:AGGREGATE_PROCESS_PROFILE,target_concept_id:'process.aggregate_activity',proposed_value:structuredClone(expected),evidence:[...new Map(evidence.map(e=>[e.evidence_span_id,e])).values()],source_review:structuredClone(review),reference_treatment:'ORIGINAL_LINEAGE_ONLY_NO_ALIAS',timeline_event:false,application:false,human_acceptance:false,publication:false};
 return {...result,correction_id:contentId('source-reviewed-contact-activity-correction',result)};
}
module.exports={prepareSourceReviewedContactActivity};
