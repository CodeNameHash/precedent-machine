'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('./phase0-analysis');
const topic=require('./source-topic-coverage-review');
function deriveSourceTopicReferenceRepair({input,request,response,selection,reviewed_at}){
  assert.deepEqual(Object.keys(selection).sort(),['candidate_id','reference_index','topic_index','unit_index']);
  for(const k of ['unit_index','topic_index','reference_index'])assert(Number.isSafeInteger(selection[k])&&selection[k]>=0);
  assert.deepEqual(request,topic.prepareSourceTopicCoverageReview(input));
  const row=response.output.units[selection.unit_index],observation=row?.topics[selection.topic_index];
  assert(observation?.disposition==='REPRESENTED','REFERENCE_REPAIR_REPRESENTED_REQUIRED');
  const ref=observation.represented_by[selection.reference_index];assert(ref,'REFERENCE_REPAIR_REFERENCE_REQUIRED');
  assert(!input.candidates.some(c=>c.candidate_id===ref.candidate_id),'REFERENCE_REPAIR_ORIGINAL_MUST_BE_UNKNOWN');
  const peers=observation.represented_by.filter((_,i)=>i!==selection.reference_index);
  assert(peers.length&&peers.every(r=>r.candidate_id===selection.candidate_id),'REFERENCE_REPAIR_EXACT_PEER_REQUIRED');
  const candidate=input.candidates.find(c=>c.candidate_id===selection.candidate_id);
  assert(candidate&&candidate.source_unit_id===row.source_unit_id,'REFERENCE_REPAIR_SAME_SOURCE_REQUIRED');
  const unit=input.source_units.find(u=>u.source_unit_id===row.source_unit_id);
  assert(unit&&unit.text.includes(observation.quotation),'REFERENCE_REPAIR_QUOTE_REQUIRED');
  assert(/^\/[A-Za-z_][A-Za-z_0-9]*$/.test(ref.json_pointer),'REFERENCE_REPAIR_SCALAR_POINTER_REQUIRED');
  const value=candidate.value[ref.json_pointer.slice(1)];
  assert(typeof value==='string'&&value.trim()&&observation.quotation.includes(value),'REFERENCE_REPAIR_EXACT_VALUE_REQUIRED');
  assert.equal(input.candidates.filter(c=>c.source_unit_id===row.source_unit_id&&c.value[ref.json_pointer.slice(1)]===value).length,1,'REFERENCE_REPAIR_AMBIGUOUS_VALUE');
  const derived=structuredClone(response);
  derived.output.units[selection.unit_index].topics[selection.topic_index].represented_by[selection.reference_index].candidate_id=selection.candidate_id;
  const checked=topic.recordSourceTopicCoverageReview({input,request,response:derived,reviewed_at});
  const body={version:'source-topic-reference-repair/1',request_digest:request.request_digest,
    original_response_id:contentId('source-topic-native-response',response),derived_response_id:contentId('source-topic-derived-response',derived),
    path:`/output/units/${selection.unit_index}/topics/${selection.topic_index}/represented_by/${selection.reference_index}/candidate_id`,
    old_value:ref.candidate_id,new_value:selection.candidate_id,selection:structuredClone(selection),
    checked_review_id:checked.review_id,reviewed_at,provider_calls:0,application:false,acceptance:false,publication:false};
  return {response:derived,checked,receipt:{repair_id:contentId('source-topic-reference-repair',body),...body}};
}
module.exports={deriveSourceTopicReferenceRepair};
