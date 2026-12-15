'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('./phase0-analysis');
const {recordSourceTopicCoverageReview}=require('./source-topic-coverage-review');
const {assertRepairPlainData}=require('./extraction-response-repair');
function freeze(value){if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;}
function proposeSourceTopicDetails({input,request,review,source_snapshot,source_snapshot_digest,observation_ids}){
  assertRepairPlainData(source_snapshot);
  assert.equal(source_snapshot_digest,contentId('source-topic-detail-parent-snapshot',source_snapshot),'DETAIL_SNAPSHOT_CHANGED');
  assert(Array.isArray(source_snapshot.candidates)&&Array.isArray(source_snapshot.source_units),'DETAIL_SNAPSHOT_INVALID');
  for(const candidate of input.candidates){
    const matches=source_snapshot.candidates.filter(c=>c.candidate_id===candidate.candidate_id);
    assert.equal(matches.length,1,'DETAIL_SNAPSHOT_CANDIDATE_AMBIGUOUS');
    assert.deepEqual(candidate,matches[0],'DETAIL_PARENT_METADATA_CHANGED');
  }
  for(const unit of input.source_units){
    const matches=source_snapshot.source_units.filter(u=>u.source_unit_id===unit.source_unit_id);
    assert.equal(matches.length,1,'DETAIL_SNAPSHOT_SOURCE_AMBIGUOUS');
    assert.deepEqual(unit,matches[0],'DETAIL_SNAPSHOT_SOURCE_CHANGED');
  }
  const checked=recordSourceTopicCoverageReview({input,request,response:review.response,reviewed_at:review.reviewed_at});
  assert.deepEqual(review,checked,'DETAIL_REVIEW_CHANGED');
  const available=review.response.output.units.flatMap(row=>row.topics.filter(t=>t.disposition==='MISSING_DETAIL')
    .map(observation=>contentId('source-topic-observation',{source_unit_id:row.source_unit_id,observation})));
  if(observation_ids!==undefined){
    assertRepairPlainData(observation_ids);
    assert(Array.isArray(observation_ids)&&observation_ids.length>0&&observation_ids.length<=128,'DETAIL_SELECTION_INVALID');
    assert.equal(new Set(observation_ids).size,observation_ids.length,'DETAIL_SELECTION_DUPLICATE');
    assert(observation_ids.every(id=>available.includes(id)),'DETAIL_SELECTION_FOREIGN');
  }
  const proposals=[];
  for(const row of review.response.output.units){
    const source=input.source_units.find(u=>u.source_unit_id===row.source_unit_id);
    for(const observation of row.topics){
      if(observation.disposition!=='MISSING_DETAIL')continue;
      const observation_id=contentId('source-topic-observation',{source_unit_id:source.source_unit_id,observation});
      if(observation_ids!==undefined&&!observation_ids.includes(observation_id))continue;
      const parent=input.candidates.find(c=>c.candidate_id===observation.attach_to_candidate_id);
      assert(parent&&parent.disposition==='resolved'&&parent.review_state==='PROPOSED','DETAIL_PARENT_NOT_RESOLVED');
      assert.equal(parent.source_unit_id,source.source_unit_id,'DETAIL_PARENT_SOURCE_MISMATCH');
      const body={version:'source-topic-detail-proposal/1.0.0',review_id:review.review_id,request_digest:request.request_digest,source_snapshot_digest,
        observation_id,
        parent_candidate_id:parent.candidate_id,parent_concept_id:parent.concept_id,
        statement_quotation:observation.quotation,source_context:structuredClone(source),
        participant_ownership:'SOURCE_TEXT_PRESERVED_NOT_INFERRED_FROM_PARENT',causal_role:'NOT_ASSERTED',
        placement:'PROPOSED_CANDIDATE_DETAIL_PENDING_EVENT_BINDING',grouped_event_id:null,timeline_event_creation:false,semantic_status:'PROPOSED_REQUIRES_SOURCE_REVIEW',
        diagnostic_rationale:{topic:observation.topic,explanation:observation.explanation,not_fact_text:true},
        application:false,human_acceptance:false,qualification:false,publication:false};
      proposals.push({proposed_detail_id:contentId('source-topic-detail-proposal',body),...body});
    }
  }
  return freeze(proposals);
}
module.exports={proposeSourceTopicDetails};
