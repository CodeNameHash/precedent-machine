'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {successor,verifyTitleSet}=require('../scripts/experiments/recover-reading-title-set.cjs');
const {recoveredGeneration}=require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const root=path.resolve(__dirname,'..'),source=path.join(root,'.extract-runs/jnj-ambrx-reading-sol-20261101-batch-2');
const available=fs.existsSync(path.join(source,'generation.title-set-recovery.json'));
const read=name=>JSON.parse(fs.readFileSync(path.join(source,name)));
test('three pinned titles alone reduce 49 to 40 and card 134 to 125',{skip:!available},()=>{
  const raw=read('generation.decoded.json').output,request=read('request.json'),output=read('generation.successor.json'),receipt=read('generation.title-set-recovery.json');
  verifyTitleSet(raw,output,request,receipt);assert.equal(receipt.changes.length,3);
  const restored=structuredClone(output);for(const c of receipt.changes)restored.proposed_claims.find(e=>e.event_id===c.event_id).title=c.before;
  assert.deepEqual(restored,raw);
});
test('multi-title recovery refuses other requests, changed parties, source links and unapproved title edits',{skip:!available},()=>{
  const request=read('request.json'),raw=read('generation.decoded.json').output;
  assert.throws(()=>successor(raw,{...request,request_id:'another'}));
  const changed=structuredClone(raw);changed.proposed_claims[0].summary[0].text='Parties are unspecified';
  assert.throws(()=>successor(changed,request));
  for(const mutate of [x=>x.changes[0].after.text='Different title',x=>x.changes[0].after.references=[],x=>x.word_counts.after.title_words=39]){
    const receipt=read('generation.title-set-recovery.json');mutate(receipt);
    assert.throws(()=>verifyTitleSet(raw,read('generation.successor.json'),request,receipt));
  }
});
test('saved multi-title recovery replays transport and refuses changed output',{skip:!available},()=>{
  const directory=fs.mkdtempSync(path.join(root,'.extract-runs/title-set-test-'));
  try{
    fs.cpSync(source,directory,{recursive:true});const binding=read('reviewed-grouping-binding.json');
    const {batch_index,batch_request_id,...basis}=binding,requests=[];requests[batch_index]=read('request.json');
    recoveredGeneration(directory,{binding:basis,requests});
    const output=read('generation.successor.json');output.proposed_claims[0].summary[0].text+=' altered';
    fs.writeFileSync(path.join(directory,'generation.successor.json'),JSON.stringify(output));
    assert.throws(()=>recoveredGeneration(directory,{binding:basis,requests}));
  }finally{fs.rmSync(directory,{recursive:true});}
});
