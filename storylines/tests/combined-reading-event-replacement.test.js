'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');
const {replaceReadingEvent}=require('../lib/server/combined-reading-event-replacement');
const {contentId}=require('../lib/storylines/phase0-analysis');
function input(){const {request,output}=fixture().input.basis.original_generations[0];return{
  original_request:request,original_output:output,replacement_request:structuredClone(request),replacement_output:structuredClone(output)};}
test('event replacement retains original output and identifies derived provenance',()=>{
  const x=input(),before=structuredClone(x);x.replacement_output.proposed_claims[0].summary[0].text='Revised source-bound draft.';
  const result=replaceReadingEvent(x);
  assert.deepEqual(x.original_output,before.original_output);
  assert.equal(result.output.proposed_claims[0].summary[0].text,'Revised source-bound draft.');
  assert.equal(result.provenance,'DERIVED_FROM_TWO_RECORDED_OUTPUTS');
  assert.equal(result.provider_calls,0);assert.equal(result.human_acceptance,false);
});
test('stale source, foreign event and changed membership refuse',()=>{
  for(const mutate of [x=>x.replacement_request.binding.source_binding.document_id='foreign',
    x=>x.replacement_request.source_units[0].text='Different source',
    x=>x.replacement_request.events[0].membership_id='different',
    x=>x.replacement_output.proposed_claims[0].event_id='foreign']){
    const x=input();mutate(x);const {request_id,...body}=x.replacement_request;
    x.replacement_request.request_id=contentId('combined-reading-generation-request',body);
    x.replacement_output.request_id=x.replacement_request.request_id;
    assert.throws(()=>replaceReadingEvent(x));
  }
});
const root=path.resolve(__dirname,'..'),old=path.join(root,'.extract-runs/kcs-separated-reading-queue-20261019/batch-06'),next=path.join(root,'.extract-runs/kcs-march6-reading-correction-20261019');
test('actual KCS correction preserves nine other events and corrects both deadline statements',{
  skip:!fs.existsSync(path.join(next,'generation.result.json'))||!fs.existsSync(path.join(old,'generation.result.json'))},()=>{
  const read=(dir,name)=>JSON.parse(fs.readFileSync(path.join(dir,name)));
  const x={original_request:read(old,'request.json'),original_output:read(old,'generation.result.json').output,
    replacement_request:read(next,'request.json'),replacement_output:read(next,'generation.result.json').output};
  const result=replaceReadingEvent(x);assert.equal(result.unchanged_event_ids.length,9);
  for(const id of result.unchanged_event_ids)assert.deepEqual(result.output.proposed_claims.find(x=>x.event_id===id),x.original_output.proposed_claims.find(x=>x.event_id===id));
  const changed=result.output.proposed_claims.find(x=>x.event_id===result.event_id);
  assert.match(changed.summary[0].text,/markups due March 15/);
  assert.match(changed.detail.decisions[0].text,/submission deadline, not the date for making the requests/);
  x.original_output.proposed_claims.reverse();
  assert.throws(()=>replaceReadingEvent(x),/COMBINED_READING_GENERATION_OUTPUT_INVALID/);
});
