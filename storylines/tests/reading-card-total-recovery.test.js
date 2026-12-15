'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {assertExactCardRecovery}=require('../scripts/experiments/recover-reading-summary-limit.cjs');
const {recoveredGeneration}=require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const root=path.resolve(__dirname,'..'),source=path.join(root,'.extract-runs/jnj-cougar-reading-sol-20261101-batch-2');
const available=fs.existsSync(path.join(source,'generation.summary-limit-recovery.json'));
const read=name=>JSON.parse(fs.readFileSync(path.join(source,name)));
test('exact two-word card recovery preserves all other content',{skip:!available},()=>{
  assertExactCardRecovery(read('generation.decoded.json').output,read('generation.successor.json'),read('request.json'));
});
test('card recovery refuses other request, budget, attendees, evidence and text',{skip:!available},()=>{
  const raw=read('generation.decoded.json').output,output=read('generation.successor.json'),request=read('request.json');
  assert.throws(()=>assertExactCardRecovery(raw,output,{...request,request_id:'another'}));
  const budget=structuredClone(request);budget.reading_budget.batch.card_words=135;
  assert.throws(()=>assertExactCardRecovery(raw,output,budget));
  for(const mutate of [x=>x.proposed_claims[0].summary[0].text='Management attended.',
    x=>x.proposed_claims[0].summary[0].references=[],x=>x.proposed_claims[0].title.text='Changed meeting']){
    const changed=structuredClone(output);mutate(changed);assert.throws(()=>assertExactCardRecovery(raw,changed,request));
  }
});
test('saved card recovery replays provider record and rejects edited receipt',{skip:!available},()=>{
  const directory=fs.mkdtempSync(path.join(root,'.extract-runs/card-replay-test-'));
  try{
    fs.cpSync(source,directory,{recursive:true});const {batch_index,batch_request_id,...basis}=read('reviewed-grouping-binding.json'),requests=[];
    requests[batch_index]=read('request.json');const prepared={binding:basis,requests};recoveredGeneration(directory,prepared);
    const receipt=read('generation.summary-limit-recovery.json');receipt.word_counts.after.card_words=135;
    fs.writeFileSync(path.join(directory,'generation.summary-limit-recovery.json'),JSON.stringify(receipt));
    assert.throws(()=>recoveredGeneration(directory,prepared));
  }finally{fs.rmSync(directory,{recursive:true});}
});
