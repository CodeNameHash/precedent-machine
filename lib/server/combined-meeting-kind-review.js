'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {resolveCombinedFact}=require('./combined-fact-account');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function exact(value,keys){assert(value&&typeof value==='object'&&!Array.isArray(value));assert.deepEqual(Object.keys(value).sort(),keys.sort());}
function sealed(value,key,kind){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'MEETING_KIND_CHANGED');return body;}
function validateMeetingKindReview({fact_account:facts,event_account:events,review,semantic_review=null}){
  sealed(facts,'account_id','combined-fact-account');sealed(events,'event_account_id','combined-event-account');
  const body=sealed(review,'review_id','combined-meeting-kind-review');
  exact(body,['schema','fact_account_id','event_account_id','classifications','reviewer_kind','human_review','fact_acceptance']);
  assert.equal(body.schema,'combined-meeting-kind-review/1');assert.equal(body.fact_account_id,facts.account_id);
  assert.equal(body.event_account_id,events.event_account_id);assert.equal(events.fact_account_id,facts.account_id);
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
  assert(Array.isArray(body.classifications)&&body.classifications.length);const result=new Map();
  for(const row of body.classifications){
    exact(row,['event_id','record_ref','classification','evidence','rationale']);
    assert.equal(row.classification,'NON_BOARD_MEETING');assert(!result.has(row.event_id),'MEETING_KIND_DUPLICATE');
    const event=events.events.find(e=>e.event_id===row.event_id);assert(event,'MEETING_KIND_EVENT_MISSING');
    assert.deepEqual(event.anchor.record_ref,row.record_ref);assert.equal(row.record_ref.concept_id,'meeting.occurrence');
    const fact=resolveCombinedFact(facts,{account_id:facts.account_id,record_ref:row.record_ref});
    assert.equal(fact.checks.structural.state,'PASS');assert(!['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state),'MEETING_KIND_HELD');
    assert(!(semantic_review?.assessments||[]).some(a=>a.record_ref?.record_id===row.record_ref.record_id),'MEETING_KIND_SEMANTIC_HOLD');
    assert(Array.isArray(row.evidence)&&row.evidence.length&&new Set(row.evidence.map(e=>e.evidence_span_id)).size===row.evidence.length);
    for(const e of row.evidence){
      exact(e,['evidence_span_id','source_unit_id','quotation']);
      assert(event.anchor.evidence_span_ids.includes(e.evidence_span_id)&&fact.selected_evidence_span_ids.includes(e.evidence_span_id),'MEETING_KIND_FOREIGN_EVIDENCE');
      const stored=facts.evidence_catalog.find(s=>s.evidence_span_id===e.evidence_span_id);
      assert(stored&&stored.source_unit_id===e.source_unit_id&&stored.quotation===e.quotation,'MEETING_KIND_SOURCE_CHANGED');
    }
    assert(typeof row.rationale==='string'&&row.rationale.trim()&&row.rationale.length<=3000);
    result.set(row.event_id,'EVENT');
  }
  return result;
}
function prepareMeetingKindReview({fact_account,event_account,classifications,source_units,canonical_bytes,semantic_review=null}){
  const binding=fact_account.source_binding,range=binding.background_range;
  assert(Buffer.isBuffer(canonical_bytes)&&sha(canonical_bytes)===binding.canonical_sha256,'MEETING_KIND_CANONICAL_CHANGED');
  assert(Number.isSafeInteger(range.start_byte)&&Number.isSafeInteger(range.end_byte)
    &&range.start_byte>=0&&range.end_byte>range.start_byte&&range.end_byte<=canonical_bytes.length);
  assert(sha(canonical_bytes.subarray(range.start_byte,range.end_byte))===range.text_sha256,'MEETING_KIND_RANGE_CHANGED');
  const body={schema:'combined-meeting-kind-review/1',fact_account_id:fact_account.account_id,
    event_account_id:event_account.event_account_id,classifications:structuredClone(classifications),
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const review={...body,review_id:contentId('combined-meeting-kind-review',body)};
  validateMeetingKindReview({fact_account,event_account,review,semantic_review});
  for(const row of classifications)for(const e of row.evidence){
    const span=fact_account.evidence_catalog.find(s=>s.evidence_span_id===e.evidence_span_id);
    const unit=source_units.find(s=>s.source_unit_id===e.source_unit_id);
    assert(unit&&range.source_unit_ids.includes(unit.source_unit_id)&&unit.document_id===binding.document_id);
    assert([unit.start_byte,unit.end_byte,span.start_byte,span.end_byte].every(Number.isSafeInteger));
    assert.equal(span.document_id,binding.document_id);
    assert(unit.start_byte>=range.start_byte&&unit.end_byte<=range.end_byte&&unit.end_byte>unit.start_byte);
    assert(span.start_byte>=unit.start_byte&&span.end_byte<=unit.end_byte&&span.end_byte>span.start_byte);
    assert(Buffer.from(unit.text).equals(canonical_bytes.subarray(unit.start_byte,unit.end_byte)));
    assert(Buffer.from(span.quotation).equals(canonical_bytes.subarray(span.start_byte,span.end_byte)));
  }
  return review;
}
module.exports={prepareMeetingKindReview,validateMeetingKindReview};
