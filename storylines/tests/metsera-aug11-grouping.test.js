'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {expandGroupingResolutionRecordHandles,assembleReviewedCombinedGrouping}=require('../lib/server/combined-event-grouping-generation');
const directory=path.resolve(__dirname,'../.extract-runs/event-grouping-aug11-metsera-20260913');
const present=fs.existsSync(path.join(directory,'source-review.json'));
const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
function saved() {
  const request=read('request.json'),parsed=read('parsed.json');
  return {request,parsed,...expandGroupingResolutionRecordHandles(parsed.output,{request,model_request:read('model-request.json'),reference_binding:read('reference-binding.json')})};
}
test('recorded Aug11 failure expands exactly five scalar refs without changing values, decisions or source evidence',{skip:!present},()=>{
  const {parsed,output,receipt}=saved();let raw=read('final.txt');if(typeof raw==='string')raw=JSON.parse(raw);
  assert.deepEqual(raw,parsed.output);assert.equal(receipt.changes.length,5);
  const original=read('decoded-output.json');assert.deepEqual(output.decisions,original.decisions);
  output.reference_resolutions.forEach((row,index)=>{
    for(const field of ['selected_value','target_field','evidence','rationale','state','reference_list_complete'])assert.deepEqual(row[field],original.reference_resolutions[index][field]);
  });
  assert.equal(read('failure.json').error,'COMBINED_GROUPING_REFERENCE_RESOLUTION_INVALID');
});
test('audited Aug11 output assembles six actions with offer terms owned and collective label only reused as context',{skip:!present},()=>{
  const {validation}=saved(),basis=read('basis.json'),before=JSON.stringify(basis);
  const prepared=assembleReviewedCombinedGrouping({...basis,validation:validation.grouping_validation,request:validation.grouping_request,source_review:read('source-review.json')});
  const events=prepared.event_account.events;
  assert.equal(events.length,6);assert.equal(events.reduce((n,e)=>n+e.members.length,0),11);
  const proposals=events.filter(e=>e.anchor.record_ref.concept_id==='bid.proposal');assert.equal(proposals.length,2);
  assert.deepEqual(proposals.map(e=>e.members.length).sort(),[3,4]);
  assert(proposals.every(e=>e.context.some(r=>r.record_ref.concept_id==='bid.collective_offer_label')));
  assert(!events.some(e=>e.anchor.record_ref.concept_id==='bid.collective_offer_label'));
  assert.equal(events.filter(e=>e.anchor.record_ref.concept_id==='negotiation.event').length,4);
  assert.equal(JSON.stringify(basis),before);
});
test('both collective targets are proposed while selected one-member list and no-acceptance states remain intact',{skip:!present},()=>{
  const {output}=saved(),resolution=output.reference_resolutions.find(r=>r.target_field==='member_bid_references');
  assert.equal(resolution.proposed_target_record_refs.length,2);assert.equal(resolution.selected_value.member_bid_references.length,1);
  assert.equal(resolution.reference_list_complete,false);assert.equal(output.fact_acceptance,false);
  assert.equal(read('independent-source-audit.json').outcomes.later_board_membership,'NOT_TESTED');
});
