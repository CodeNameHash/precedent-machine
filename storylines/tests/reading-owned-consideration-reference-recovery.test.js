'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyReferenceRepair,recoveredGeneration}=require('../scripts/experiments/recover-reading-owned-consideration-reference.cjs');
const source=path.resolve(__dirname,'../.extract-runs/bms-karuna-reading-sol-20261110/batch-07');
const receiptName='generation.owned-consideration-reference-recovery.json';
function fixture(t,directory=source){
  if(!fs.existsSync(path.join(directory,receiptName))){t.skip('Private recovery unavailable');return null;}
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const request=read('request.json'),raw=read('generation.decoded.json').output,output=read('generation.successor.json'),receipt=read(receiptName);
  const {batch_index,batch_request_id,...binding}=read('reviewed-grouping-binding.json'),requests=[];requests[batch_index]=request;
  return {request,raw,output,receipt,prepared:{binding,requests}};
}
test('exact owned consideration reference addition replays original model evidence',t=>{
  const f=fixture(t);if(!f)return;
  verifyReferenceRepair(f.raw,f.output,f.request,f.receipt);
  assert.deepEqual(recoveredGeneration(source,f.prepared).output,f.output);
  const before=f.raw.proposed_claims[6].summary[0],after=f.output.proposed_claims[6].summary[0];
  assert.equal(after.text,before.text);assert.deepEqual(after.references[0],before.references[0]);
  assert.equal(after.references.length,before.references.length+1);assert.equal(after.references[1].record_ref.concept_id,'bid.proposal');
});
test('2seventy counteroffer appends only its already-owned exact price evidence',t=>{
  const directory=path.resolve(__dirname,'../.extract-runs/bms-2seventy-reading-final-sol-20261110/batch-08');
  const f=fixture(t,directory);if(!f)return;
  verifyReferenceRepair(f.raw,f.output,f.request,f.receipt);
  assert.deepEqual(recoveredGeneration(directory,f.prepared).output,f.output);
  const before=f.raw.proposed_claims[5].summary[0],after=f.output.proposed_claims[5].summary[0];
  assert.equal(after.text,before.text);assert.deepEqual(after.references[0],before.references[0]);
  assert.equal(after.references.length,2);assert.equal(after.references[1].record_ref.concept_id,'process.consideration_calculation');
  for(const mutate of [
    output=>{output.proposed_claims[5].summary[0].text=output.proposed_claims[5].summary[0].text.replace('5.50','5.25');},
    output=>{output.proposed_claims[5].summary[0].references[1].evidence_span_ids=[];},
    output=>{output.proposed_claims[5].summary[0].references.shift();},
    output=>{output.proposed_claims[5].summary[0].term_label='OTHER_TERM';},
    output=>{output.proposed_claims[0].title.text+=' changed';}
  ]){const output=structuredClone(f.output);mutate(output);assert.throws(()=>verifyReferenceRepair(f.raw,output,f.request,f.receipt));}
  const request=structuredClone(f.request),source70=request.source_units.find(row=>row.index===70);source70.text=source70.text.replace('5.50','5.25');
  assert.throws(()=>verifyReferenceRepair(f.raw,f.output,request,f.receipt));
});
test('Mirati September 29 counterproposal adds only its already-owned $58 component reference',t=>{
  const directory=path.resolve(__dirname,'../.extract-runs/bms-mirati-reading-final-sol-20261110/batch-11');
  const f=fixture(t,directory);if(!f)return;
  verifyReferenceRepair(f.raw,f.output,f.request,f.receipt);
  assert.deepEqual(recoveredGeneration(directory,f.prepared).output,f.output);
  const before=f.raw.proposed_claims[7].summary[0],after=f.output.proposed_claims[7].summary[0];
  assert.equal(after.text,before.text);assert.deepEqual(after.references[0],before.references[0]);
  assert.equal(after.references.length,2);
  assert.equal(after.references[1].record_ref.record_id,'candidate:eb2c3a2637489a1bb1f0d1d77c3a9035adeeb86e9ae12e56f05dbc6b084b27fa');
  const inverse=structuredClone(f.output);inverse.proposed_claims[7].summary[0].references.pop();assert.deepEqual(inverse,f.raw);
  for(const mutate of [
    output=>{output.proposed_claims[7].summary[0].text=after.text.replace('58.00','56.00');},
    output=>{output.proposed_claims[7].summary[0].references[1].evidence_span_ids=[];},
    output=>{output.proposed_claims[7].summary[0].references.shift();},
    output=>{output.proposed_claims[7].summary[0].card_role='EVENT_POINT';},
    output=>{output.proposed_claims[0].title.text+=' changed';}
  ]){const output=structuredClone(f.output);mutate(output);assert.throws(()=>verifyReferenceRepair(f.raw,output,f.request,f.receipt));}
  for(const mutate of [
    request=>{request.source_units.find(row=>row.index===88).text+=' changed';},
    request=>{request.records.find(row=>row.record_ref.record_id===after.references[1].record_ref.record_id).value.result_amount='78.00';},
    request=>{request.events.find(row=>row.event_id===f.raw.proposed_claims[7].event_id).members=request.events.find(row=>row.event_id===f.raw.proposed_claims[7].event_id).members.filter(row=>row.record_ref.record_id!==after.references[1].record_ref.record_id);},
    request=>{request.evidence_bank.find(row=>row.evidence_span_id===after.references[1].evidence_span_ids[1]).quotation='$58.00 in cash per share';}
  ]){const request=structuredClone(f.request);mutate(request);assert.throws(()=>verifyReferenceRepair(f.raw,f.output,request,f.receipt));}
});
test('owned reference recovery rejects altered text, amount, roles, evidence and request',t=>{
  const f=fixture(t);if(!f)return;
  for(const mutate of [
    output=>{output.proposed_claims[6].summary[0].text=output.proposed_claims[6].summary[0].text.replace('320.00','330.00');},
    output=>{output.proposed_claims[6].summary[0].references.shift();},
    output=>{output.proposed_claims[6].summary[0].references[1].evidence_span_ids=[];},
    output=>{output.proposed_claims[6].summary[0].term_label='OTHER_TERM';},
    output=>{output.proposed_claims[0].title.text+=' changed';}
  ]){const output=structuredClone(f.output);mutate(output);assert.throws(()=>verifyReferenceRepair(f.raw,output,f.request,f.receipt));}
  const receipt=structuredClone(f.receipt);receipt.human_review='REVIEWED';delete receipt.recovery_id;
  receipt.recovery_id=contentId('combined-reading-owned-consideration-reference-recovery',receipt);
  assert.throws(()=>verifyReferenceRepair(f.raw,f.output,f.request,receipt));
  assert.throws(()=>verifyReferenceRepair(f.raw,f.output,{...f.request,request_id:'unapproved'},f.receipt),/UNAPPROVED/);
});
test('owned reference replay rejects changed native model output or failure receipt',t=>{
  const f=fixture(t);if(!f)return;
  const directory=fs.mkdtempSync(path.resolve(__dirname,'../.extract-runs/owned-reference-replay-test-'));
  try{
    fs.cpSync(source,directory,{recursive:true});
    const finalFile=path.join(directory,'generation.final.txt'),original=fs.readFileSync(finalFile);
    fs.writeFileSync(finalFile,'{}');assert.throws(()=>recoveredGeneration(directory,f.prepared));fs.writeFileSync(finalFile,original);
    const failureFile=path.join(directory,'generation.failure.json'),failure=JSON.parse(fs.readFileSync(failureFile));
    failure.error='DIFFERENT_FAILURE';fs.writeFileSync(failureFile,JSON.stringify(failure));assert.throws(()=>recoveredGeneration(directory,f.prepared));
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
