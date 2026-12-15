'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {validateCombinedReadingGeneration}=require('./combined-reading-generation');
function replaceReadingEvent({original_request,original_output,replacement_request,replacement_output}){
  validateCombinedReadingGeneration(original_output,original_request);
  validateCombinedReadingGeneration(replacement_output,replacement_request);
  assert.equal(replacement_request.event_ids.length,1,'EVENT_REPLACEMENT_SCOPE');
  const eventId=replacement_request.event_ids[0];
  assert(original_request.event_ids.includes(eventId),'EVENT_REPLACEMENT_FOREIGN');
  for(const key of ['schema','binding','semantic_review_binding','reference_limitations_binding','fact_acceptance','human_review_state'])
    assert.deepEqual(replacement_request[key],original_request[key],'EVENT_REPLACEMENT_BINDING');
  assert.deepEqual(replacement_request.events[0],original_request.events.find(row=>row.event_id===eventId),'EVENT_REPLACEMENT_MEMBERSHIP');
  for(const [key,id]of [['records',row=>row.record_ref.record_id],['evidence_bank',row=>row.evidence_span_id],['source_units',row=>row.source_unit_id]])
    for(const row of replacement_request[key])assert.deepEqual(row,original_request[key].find(old=>id(old)===id(row)),'EVENT_REPLACEMENT_SOURCE');
  assert.deepEqual(replacement_request.reading_budget?.account,original_request.reading_budget?.account,'EVENT_REPLACEMENT_BUDGET');
  const output=structuredClone(original_output);
  const claimIndex=output.proposed_claims.findIndex(row=>row.event_id===eventId);
  assert(claimIndex>=0,'EVENT_REPLACEMENT_CLAIM_MISSING');
  output.proposed_claims[claimIndex]=structuredClone(replacement_output.proposed_claims[0]);
  const validation=validateCombinedReadingGeneration(output,original_request);
  const body={schema:'combined-reading-event-replacement/1',event_id:eventId,
    original_request_id:original_request.request_id,replacement_request_id:replacement_request.request_id,
    original_output_id:contentId('reading-original-output',original_output),
    replacement_output_id:contentId('reading-replacement-output',replacement_output),
    output,validation,provenance:'DERIVED_FROM_TWO_RECORDED_OUTPUTS',provider_calls:0,
    changed_event_ids:[eventId],unchanged_event_ids:original_request.event_ids.filter(id=>id!==eventId),
    source_review:'REQUIRED',fact_acceptance:false,human_acceptance:false,publication:false};
  return{replacement_id:contentId('combined-reading-event-replacement',body),...body};
}
module.exports={replaceReadingEvent};
