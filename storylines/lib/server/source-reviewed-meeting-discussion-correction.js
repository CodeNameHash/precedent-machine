'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {currentRevision}=require('../storylines/revision-lineage');
const {verifyQuotation}=require('../storylines/phase1a-analysis');
const {MEETING_DETAIL_PROCESS_PROFILE,validateMeetingDetailProcessValue}=require('../storylines/phase2-meeting-detail-profile');
const {assertRepairPlainData:plain,assertRepairExactKeys:keys}=require('../storylines/extraction-response-repair');
function seal(value,key,kind){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'DISCUSSION_IDENTITY_CHANGED');return body;}
function prepareSourceReviewedMeetingDiscussion({snapshot,review}){
  plain({snapshot,review});seal(snapshot,'analysis_snapshot_id','analysis-snapshot');
  const body=seal(review,'review_id','meeting-discussion-source-review');
  const withheld=body.version==='meeting-discussion-withheld-proposal-source-review/1';
  const timeLabel=body.version==='meeting-discussion-time-label-source-review/1';
  keys(body,['version','analysis_snapshot_id','candidate_id','revision_id','meeting_candidate_id','description_citations',
    'actors','proposed_value','rationale','reviewer_kind','human_acceptance',...(withheld?['withheld_references','reference_treatment']:[]),...(withheld||timeLabel?['meeting_revision_id','meeting_value']:[])]);
  const originalBase=body.version==='meeting-discussion-original-base-source-review/1';
  assert(withheld||timeLabel||originalBase||body.version==='meeting-discussion-source-review/1');
  assert.equal(body.analysis_snapshot_id,snapshot.analysis_snapshot_id);
  assert.equal(body.reviewer_kind,'AGENT_WHOLE_VALUE_SOURCE_REVIEW');assert.equal(body.human_acceptance,false);
  assert(typeof body.rationale==='string'&&body.rationale.trim());
  const selected=id=>{const rows=snapshot.candidates.filter(c=>c.candidate_id===id);assert.equal(rows.length,1,'DISCUSSION_CANDIDATE_MISSING');return rows[0];};
  const candidate=selected(body.candidate_id),meeting=selected(body.meeting_candidate_id);
  assert(['adviser.advice','governance.decision','process.material_event'].includes(candidate.concept_id),'DISCUSSION_PARENT_CONCEPT');
  for(const c of [candidate,meeting])assert.equal(c.review_state,'PROPOSED','DISCUSSION_NOT_PROPOSED');
  assert(['resolved','review_queue'].includes(candidate.disposition),'DISCUSSION_PARENT_DISPOSITION');
  assert.equal(meeting.disposition,'resolved','DISCUSSION_MEETING_HELD');assert.equal(meeting.concept_id,'meeting.occurrence');
  const revision=originalBase
    ?require('./proposed-revision-correction').proposedRevisionBase(snapshot,candidate.candidate_id,body.revision_id).revision
    :currentRevision(snapshot.revisions,candidate.candidate_id);
  assert(revision&&revision.revision_id===body.revision_id,'DISCUSSION_STALE_REVISION');
  assert.equal(revision.review_state,'PROPOSED');assert(['resolved','review_queue'].includes(revision.disposition));
  assert.deepEqual(revision.proposed_value,candidate.value,'DISCUSSION_ORIGINAL_REQUIRED');
  if(timeLabel){
    const ownerRevision=currentRevision(snapshot.revisions,meeting.candidate_id);
    assert(ownerRevision&&ownerRevision.revision_id===body.meeting_revision_id,'DISCUSSION_STALE_MEETING');
    assert.equal(ownerRevision.review_state,'PROPOSED');assert.equal(ownerRevision.disposition,'resolved');
    assert.deepEqual(ownerRevision.proposed_value,meeting.value,'DISCUSSION_MEETING_VALUE_CHANGED');assert.deepEqual(body.meeting_value,meeting.value,'DISCUSSION_MEETING_VALUE_CHANGED');
  }
  const refs=[candidate.value.meeting_reference,...(candidate.value.related_event_references||[])].filter(Boolean);
  let detailRefs=refs.filter(r=>r.concept_id!=='meeting.occurrence');
  if(withheld){
    assert.equal(candidate.concept_id,'process.material_event','DISCUSSION_WITHHELD_CONCEPT');
    assert.equal(body.reference_treatment,'LINEAGE_ONLY_NO_PROPOSAL_IDENTITY');
    assert.equal(detailRefs.length,1,'DISCUSSION_WITHHELD_REFERENCE_COUNT');
    assert.equal(detailRefs[0].concept_id,'bid.proposal','DISCUSSION_WITHHELD_NOT_PROPOSAL');
    assert.deepEqual(body.withheld_references,detailRefs,'DISCUSSION_WITHHELD_REFERENCE_CHANGED');
    const ownerRevision=currentRevision(snapshot.revisions,meeting.candidate_id);
    assert(ownerRevision&&ownerRevision.revision_id===body.meeting_revision_id,'DISCUSSION_STALE_MEETING');
    assert.equal(ownerRevision.review_state,'PROPOSED');assert.equal(ownerRevision.disposition,'resolved');
    assert.deepEqual(ownerRevision.proposed_value,meeting.value,'DISCUSSION_MEETING_VALUE_CHANGED');
    assert.deepEqual(body.meeting_value,meeting.value,'DISCUSSION_MEETING_VALUE_CHANGED');
    detailRefs=[];
  }
  const ownerRefs=refs.filter(r=>r.concept_id==='meeting.occurrence');
  assert.equal(ownerRefs.length,1,'DISCUSSION_OWNER_AMBIGUOUS');
  const ref=ownerRefs[0],m=meeting.evidence;
  assert.equal(candidate.document_id,meeting.document_id,'DISCUSSION_FOREIGN_DOCUMENT');
  assert.equal(ref.evidence_span_id,m.evidence_span_id,'DISCUSSION_WRONG_MEETING');
  if(ref.kind==='CANDIDATE')assert.equal(ref.candidate_id,meeting.candidate_id,'DISCUSSION_WRONG_MEETING');
  else{assert.equal(ref.kind,'SOURCE_ANCHOR');assert.equal(ref.document_id,m.document_id);assert.equal(ref.source_unit_id,m.source_unit_id);}
  const check=citation=>{
    keys(citation,['source_unit_id','quotation']);
    const units=snapshot.source_units.filter(u=>u.source_unit_id===citation.source_unit_id);assert.equal(units.length,1);
    assert.equal(units[0].document_id,candidate.document_id,'DISCUSSION_FOREIGN_SOURCE');
    const span=verifyQuotation(units[0],citation.quotation);assert.equal(span.verification_state,'EXACT_UNIQUE_MATCH','DISCUSSION_SOURCE_CHANGED');return span;
  };
  const meetingProof=check({source_unit_id:m.source_unit_id,quotation:m.quotation});
  assert.equal(meetingProof.evidence_span_id,m.evidence_span_id,'DISCUSSION_MEETING_PROOF_CHANGED');
  assert(Array.isArray(body.description_citations)&&body.description_citations.length>=1&&body.description_citations.length<=4);
  const spans=body.description_citations.map(check);
  for(let n=1;n<spans.length;n++)assert(spans[n].start_byte>=spans[n-1].end_byte,'DISCUSSION_SOURCE_ORDER');
  const description=spans.map(s=>s.quotation).join(' ');
  assert(description.includes(candidate.evidence.quotation),'DISCUSSION_ORIGINAL_QUOTE_DROPPED');
  assert(spans.some(s=>s.source_unit_id===candidate.evidence.source_unit_id),'DISCUSSION_ORIGIN_MISSING');
  assert(Array.isArray(body.actors)&&body.actors.length>0&&new Set(body.actors).size===body.actors.length);
  for(const actor of body.actors)assert(typeof actor==='string'&&description.includes(actor),'DISCUSSION_ACTOR_UNSUPPORTED');
  const requiredActors=candidate.concept_id==='adviser.advice'?[candidate.value.recipient]
    :candidate.concept_id==='governance.decision'?[candidate.value.decision_body]:candidate.value.actors;
  assert(Array.isArray(requiredActors)&&requiredActors.length>0);
  assert(requiredActors.every(actor=>body.actors.includes(actor)),'DISCUSSION_BOARD_ATTRIBUTION_DROPPED');
  const expected={event_date:candidate.value.advice_date??candidate.value.decision_date??candidate.value.event_date,
    relative_time:candidate.value.relative_time??null,actors:body.actors,subject:candidate.value.subject,
    description,conditions:candidate.value.conditions||[],related_event_references:detailRefs,
    proposal_response_category:null,proposal_response_stated_reason:null,occurrence_scope:'MEETING_DETAIL',meeting_reference:ref};
  if(timeLabel){
    const qualified=/^(.+), (morning|afternoon|evening)$/.exec(meeting.value.meeting_date||'');
    assert(qualified&&qualified[1]===expected.event_date,'DISCUSSION_DATE_CHANGED');
    const parts=(expected.relative_time||'').toLowerCase().match(/\b(morning|afternoon|evening)\b/g)||[];
    assert.deepEqual([...new Set(parts)],[qualified[2]],'DISCUSSION_TIME_LABEL_CONFLICT');
    assert(meetingProof.quotation.includes(expected.event_date)&&new RegExp('\\b'+qualified[2]+'\\b','i').test(meetingProof.quotation),'DISCUSSION_TIME_NOT_IN_OWNER_PROOF');
    const originalProof=check({source_unit_id:candidate.evidence.source_unit_id,quotation:candidate.evidence.quotation});assert.equal(originalProof.evidence_span_id,candidate.evidence.evidence_span_id);
    assert.equal(originalProof.source_unit_id,meetingProof.source_unit_id,'DISCUSSION_TIME_FOREIGN_SOURCE');
    assert(originalProof.start_byte>=meetingProof.end_byte,'DISCUSSION_TIME_SOURCE_ORDER');
    const rivals=snapshot.candidates.filter(c=>c.concept_id==='meeting.occurrence'&&c.candidate_id!==meeting.candidate_id&&c.evidence?.source_unit_id===meetingProof.source_unit_id)
      .map(c=>check({source_unit_id:c.evidence.source_unit_id,quotation:c.evidence.quotation}))
      .filter(proof=>proof.start_byte>=meetingProof.start_byte&&proof.start_byte<originalProof.end_byte);
    assert.equal(rivals.length,0,'DISCUSSION_INTERVENING_MEETING');
  }else assert.equal(expected.event_date,meeting.value.meeting_date,'DISCUSSION_DATE_CHANGED');
  assert.deepEqual(body.proposed_value,expected,'DISCUSSION_UNSUPPORTED_VALUE_CHANGE');
  validateMeetingDetailProcessValue('process.material_event',expected);
  const evidence=[...new Map([...spans,meetingProof].map(s=>[s.evidence_span_id,s])).values()];
  const result={version:timeLabel?'source-reviewed-meeting-discussion-time-label-correction/1':withheld?'source-reviewed-meeting-discussion-withheld-proposal-correction/1':originalBase?'source-reviewed-meeting-discussion-original-base-correction/1':'source-reviewed-meeting-discussion-correction/1',base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
    candidate_id:candidate.candidate_id,prior_revision_id:revision.revision_id,original_concept_id:candidate.concept_id,
    original_value:structuredClone(candidate.value),target_profile:MEETING_DETAIL_PROCESS_PROFILE,target_concept_id:'process.material_event',
    proposed_value:structuredClone(expected),evidence,source_review:structuredClone(review),application:false,human_acceptance:false,publication:false};
  if(originalBase){result.original_revision_selection=true;result.retained_later_revision_ids=snapshot.revisions.filter(r=>r.candidate_id===candidate.candidate_id&&r.revision_id!==revision.revision_id).map(r=>r.revision_id);}
  if(withheld){result.withheld_reference_lineage=structuredClone(body.withheld_references);result.reference_treatment=body.reference_treatment;}
  return {...result,correction_id:contentId('source-reviewed-meeting-discussion-correction',result)};
}
module.exports={prepareSourceReviewedMeetingDiscussion};
