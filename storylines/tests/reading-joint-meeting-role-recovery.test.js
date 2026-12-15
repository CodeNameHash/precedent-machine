'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {verifyRoleRepair,recoveredGeneration}=require('../scripts/experiments/recover-reading-joint-meeting-role.cjs');
const directory=path.resolve(__dirname,'../.extract-runs/bms-2seventy-reading-final-sol-20261110/batch-11');
function fixture(t){
  if(!fs.existsSync(path.join(directory,'generation.joint-meeting-role-recovery.json'))){t.skip('Private reading unavailable');return null;}
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),request=read('request.json');
  const {batch_index,batch_request_id,...binding}=read('reviewed-grouping-binding.json'),requests=[];requests[batch_index]=request;
  return {request,raw:read('generation.decoded.json').output,output:read('generation.successor.json'),receipt:read('generation.joint-meeting-role-recovery.json'),prepared:{binding,requests}};
}
test('joint meeting recovery replays exact two display-role changes',t=>{
  const f=fixture(t);if(!f)return;verifyRoleRepair(f.raw,f.output,f.request,f.receipt);
  assert.deepEqual(recoveredGeneration(directory,f.prepared).output,f.output);
  const expected=structuredClone(f.raw);expected.proposed_claims[7].summary.forEach(claim=>{claim.card_role='EVENT_POINT';});assert.deepEqual(expected,f.output);
});
test('joint meeting recovery rejects changed text, sections, references and request roles',t=>{
  const f=fixture(t);if(!f)return;
  for(const mutate of [
    output=>{output.proposed_claims[7].summary[0].text+=' changed';},
    output=>{output.proposed_claims[7].summary[1].detail_section='terms';},
    output=>{output.proposed_claims[7].summary[0].references=[];},
    output=>{output.proposed_claims[7].summary[1].card_role='BOARD_DETERMINATION';},
    output=>{output.proposed_claims[0].title.text+=' changed';}
  ]){const output=structuredClone(f.output);mutate(output);assert.throws(()=>verifyRoleRepair(f.raw,output,f.request,f.receipt));}
  const request=structuredClone(f.request);request.events.find(row=>row.event_id===f.receipt.event_id).allowed_card_roles=['BOARD_POINT','BOARD_DETERMINATION'];
  assert.throws(()=>verifyRoleRepair(f.raw,f.output,request,f.receipt));
});
