'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE,validateMeetingDetailProcessValue}=require('../storylines/phase2-meeting-detail-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function seal(value,key,kind){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'COLLECTIVE_IDENTITY_CHANGED');}
function prepareCollectiveMeetingDetail({snapshot,source_bundle,prior_audit,review}){
 plain({snapshot,source_bundle,prior_audit,review});seal(snapshot,'analysis_snapshot_id','analysis-snapshot');
 seal(prior_audit,'candidate_source_audit_id','candidate-source-audit');seal(review,'review_id','collective-meeting-continuation-review');
 const {review_id,...body}=review;
 keys(body,['version','analysis_snapshot_id','prior_audit_id','candidate_id','revision_id','meeting_candidate_id','canonical_sha256','scope','no_intervening_meeting','collective_attribution','written_confirmation_timing','proposed_value','rationale','reviewer_kind','human_acceptance']);
 assert.equal(body.version,'collective-meeting-continuation-review/1');assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(body.prior_audit_id,prior_audit.candidate_source_audit_id);assert.equal(prior_audit.base_analysis_snapshot_id,snapshot.analysis_snapshot_id);
 assert.equal(body.reviewer_kind,'AGENT_WHOLE_VALUE_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);
 assert.equal(body.no_intervening_meeting,true,'COLLECTIVE_OWNER_NOT_REVIEWED');assert(typeof body.rationale==='string'&&body.rationale.trim());
 const get=id=>{const rows=snapshot.candidates.filter(c=>c.candidate_id===id);assert.equal(rows.length,1,'COLLECTIVE_CANDIDATE_MISSING');return rows[0];};
 const candidate=get(body.candidate_id),meeting=get(body.meeting_candidate_id);
 assert(['adviser.advice','adviser.opinion'].includes(candidate.concept_id),'COLLECTIVE_PARENT_CONCEPT');
 assert.equal(candidate.review_state,'PROPOSED');assert(['resolved','review_queue'].includes(candidate.disposition));
 assert.equal(meeting.concept_id,'meeting.occurrence');assert.equal(meeting.review_state,'PROPOSED');assert.equal(meeting.disposition,'resolved');
 const {revision}=require('./proposed-revision-correction').proposedRevisionBase(snapshot,candidate.candidate_id,body.revision_id);
 const ownerRevision=currentRevision(snapshot.revisions,meeting.candidate_id);assert(ownerRevision,'COLLECTIVE_OWNER_REVISION_CHANGED');
 assert.equal(ownerRevision.review_state,'PROPOSED','COLLECTIVE_OWNER_REVISION_CHANGED');assert.equal(ownerRevision.disposition,'resolved','COLLECTIVE_OWNER_REVISION_CHANGED');
 assert.deepEqual(ownerRevision.proposed_value,meeting.value,'COLLECTIVE_OWNER_REVISION_CHANGED');
 const original=prior_audit.candidates.filter(c=>c.candidate_id===candidate.candidate_id);assert.equal(original.length,1);assert.deepEqual(original[0],candidate,'COLLECTIVE_AUDIT_ORIGINAL_CHANGED');
 const findings=prior_audit.field_support_assessments.filter(f=>f.candidate_id===candidate.candidate_id);assert.equal(findings.length,1);
 const finding=findings[0];assert.equal(finding.evidence_state,'SUPPORTED');assert(['UNCERTAIN','UNSUPPORTED'].includes(finding.concept_fit?.state));
 assert.deepEqual(finding.source_findings,[]);assert.deepEqual(finding.validation_errors||[],[]);
 assert.deepEqual(finding.concept_fit_validation_errors||[],[]);
 assert.equal(candidate.value.meeting_reference??null,null,'COLLECTIVE_EXISTING_OWNER');
 assert.equal(candidate.value.advice_date??candidate.value.opinion_date??null,null,'COLLECTIVE_EXISTING_DATE');
 assert.equal(body.collective_attribution,candidate.value.adviser);assert(/^each\b/.test(body.collective_attribution),'COLLECTIVE_ATTRIBUTION_REQUIRED');
 const document=source_bundle.package_document;assert.equal(document.document_id,candidate.document_id);assert.equal(meeting.document_id,candidate.document_id);
 const documents=snapshot.documents.filter(d=>d.document_id===candidate.document_id);assert.equal(documents.length,1,'COLLECTIVE_DOCUMENT_CHANGED');
 assert.equal(document.canonical_sha256,documents[0].canonical_sha256,'COLLECTIVE_DOCUMENT_CHANGED');
 const canonical=Buffer.from(document.canonical_utf8_base64,'base64');assert.equal(canonical.toString('base64'),document.canonical_utf8_base64);
 assert.equal(canonical.length,document.canonical_byte_length);assert.equal(hash(canonical),document.canonical_sha256);assert.equal(body.canonical_sha256,document.canonical_sha256);
 const ownerUnit=snapshot.source_units.find(u=>u.source_unit_id===meeting.source_unit_id),detailUnit=snapshot.source_units.find(u=>u.source_unit_id===candidate.source_unit_id);assert(ownerUnit&&detailUnit);
 assert(ownerUnit.end_byte<=detailUnit.start_byte,'COLLECTIVE_NOT_FORWARD_CONTINUATION');
 const units=snapshot.source_units.filter(u=>u.document_id===candidate.document_id&&u.start_byte>=ownerUnit.start_byte&&u.end_byte<=detailUnit.end_byte).sort((a,b)=>a.start_byte-b.start_byte);
 keys(body.scope,['source_unit_ids','start_byte','end_byte','text']);assert.equal(body.scope.start_byte,ownerUnit.start_byte);assert.equal(body.scope.end_byte,detailUnit.end_byte);
 assert.deepEqual(body.scope.source_unit_ids,units.map(u=>u.source_unit_id));assert.equal(body.scope.text,canonical.subarray(ownerUnit.start_byte,detailUnit.end_byte).toString(),'COLLECTIVE_SCOPE_CHANGED');
 for(const unit of units){assert.equal(canonical.subarray(unit.start_byte,unit.end_byte).toString(),unit.text);assert.equal(hash(Buffer.from(unit.text)),unit.text_sha256);}
 const owners=snapshot.candidates.filter(c=>c.concept_id==='meeting.occurrence'&&c.document_id===candidate.document_id&&c.evidence.start_byte>=ownerUnit.start_byte&&c.evidence.start_byte<candidate.evidence.end_byte);
 assert.deepEqual(owners.map(c=>c.candidate_id),[meeting.candidate_id],'COLLECTIVE_OWNER_AMBIGUOUS');
 const proof=verifyQuotation(detailUnit,candidate.evidence.quotation),ownerProof=verifyQuotation(ownerUnit,meeting.evidence.quotation);
 for(const [actual,expected]of [[proof,candidate.evidence],[ownerProof,meeting.evidence]]){assert.equal(actual.verification_state,'EXACT_UNIQUE_MATCH');assert.deepEqual(actual,expected,'COLLECTIVE_PROOF_CHANGED');}
 const opinion=candidate.concept_id==='adviser.opinion';
 assert.equal(body.written_confirmation_timing,opinion?'SAME_DATE_TIME_UNSPECIFIED':'NOT_APPLICABLE');
 if(opinion){assert.equal(candidate.value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');assert.equal(candidate.value.delivery_state,'EXPRESSLY_DELIVERED');assert.equal(candidate.value.written_opinion_date,null);}
 const actor=opinion?candidate.value.adviser:'representatives of '+candidate.value.adviser;
 assert(proof.quotation.includes(actor)&&proof.quotation.includes(candidate.value.recipient),'COLLECTIVE_ACTOR_NOT_LITERAL');
 const expected={event_date:meeting.value.meeting_date,relative_time:candidate.value.relative_time??null,actors:[actor,candidate.value.recipient],subject:candidate.value.subject,
  description:proof.quotation,conditions:[],related_event_references:[],proposal_response_category:null,proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',
  meeting_reference:{kind:'CANDIDATE',concept_id:'meeting.occurrence',candidate_id:meeting.candidate_id,evidence_span_id:ownerProof.evidence_span_id}};
 assert.deepEqual(body.proposed_value,expected,'COLLECTIVE_VALUE_CHANGED');validateMeetingDetailProcessValue('process.material_event',expected);
 const result={version:'source-reviewed-collective-meeting-detail/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,candidate_id:candidate.candidate_id,prior_revision_id:revision.revision_id,
  original_concept_id:candidate.concept_id,original_value:structuredClone(candidate.value),prior_audit:structuredClone(prior_audit),source_bundle:structuredClone(source_bundle),source_review:structuredClone(review),
  target_concept_id:'process.material_event',target_profile:MEETING_DETAIL_PROCESS_PROFILE,proposed_value:expected,evidence:[proof,ownerProof],
  original_revision_selection:true,retained_later_revision_ids:snapshot.revisions.filter(r=>r.candidate_id===candidate.candidate_id&&r.revision_id!==revision.revision_id).map(r=>r.revision_id),
  meeting_revision_id:ownerRevision.revision_id,written_confirmation_timing:body.written_confirmation_timing,scope_qualification:opinion?'The meeting time applies to the oral presentation. Written confirmation is stated only as the same date, not the same time.':'The collective presentation reports no analytical substance or individual adviser identity.',
  timeline_event:false,application:false,human_acceptance:false,publication:false};
 return {...result,correction_id:contentId('source-reviewed-collective-meeting-detail',result)};
}
module.exports={prepareCollectiveMeetingDetail};
