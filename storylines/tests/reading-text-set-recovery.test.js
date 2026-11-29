'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {successor,verifyTextSet}=require('../scripts/experiments/recover-reading-text-set.cjs');
const {recoveredGeneration}=require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'..'),source=path.join(root,'.extract-runs/jnj-cougar-reading-sol-20261101-batch-9');
const available=fs.existsSync(path.join(source,'generation.text-set-recovery.json'));
const read=name=>JSON.parse(fs.readFileSync(path.join(source,name)));
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
for(const [deal,folder,batch] of [
  ...['02','04','05'].map(batch=>['RayzeBio','bms-rayzebio-reading-sol-20261110',batch]),
  ...['00','04','05','08','09','10','12','14'].map(batch=>['Mirati','bms-mirati-reading-final-sol-20261110',batch])
]){
  const directory=path.join(root,'.extract-runs',folder,'batch-'+batch);
  const exists=fs.existsSync(path.join(directory,'generation.text-set-recovery.json'));
  test(deal+' exact text recovery '+batch+' preserves all bytes outside pinned text',{skip:!exists},()=>{
    const load=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
    const raw=load('generation.decoded.json').output,request=load('request.json'),output=load('generation.successor.json'),receipt=load('generation.text-set-recovery.json');
    verifyTextSet(raw,output,request,receipt);
    const restored=structuredClone(output);
    for(const change of receipt.changes){
      const event=restored.proposed_claims.find(row=>row.event_id===change.event_id);
      (change.section==='title'?event.title:change.section==='detail'
        ?event.detail[change.detail_section][change.detail_index]:event.summary[change.summary_index??0]).text=change.before;
    }
    assert.deepEqual(restored,raw);
    const altered=structuredClone(output);altered.proposed_claims[0].title.text+=' changed';
    assert.throws(()=>verifyTextSet(raw,altered,request,receipt));
    const changedParent=structuredClone(raw);changedParent.proposed_claims[0].title.text+=' changed';
    assert.throws(()=>successor(changedParent,request));
  });
}
test('exact eight-text recovery retains all other bytes and passes original validation',{skip:!available},()=>{
  const raw=read('generation.decoded.json').output,request=read('request.json'),output=read('generation.successor.json'),receipt=read('generation.text-set-recovery.json');
  verifyTextSet(raw,output,request,receipt);assert.equal(receipt.changes.length,8);
  const restored=structuredClone(output);
  for(const c of receipt.changes){const e=restored.proposed_claims.find(e=>e.event_id===c.event_id);(c.section==='title'?e.title:e.summary[0]).text=c.before;}
  assert.deepEqual(restored,raw);
});
const qualificationDirectory=path.join(root,'.extract-runs/bms-mirati-reading-final-sol-20261110/batch-09');
const qualificationAvailable=fs.existsSync(path.join(qualificationDirectory,'generation.text-set-recovery.json'));
test('exact source-qualification correction refuses changed detail section, index, event, wording or evidence',{skip:!qualificationAvailable},()=>{
  const load=name=>JSON.parse(fs.readFileSync(path.join(qualificationDirectory,name)));
  const raw=load('generation.decoded.json').output,request=load('request.json'),output=load('generation.successor.json'),receipt=load('generation.text-set-recovery.json');
  verifyTextSet(raw,output,request,receipt);
  const original=receipt.changes.find(change=>change.section==='detail');assert(original);
  assert.equal(receipt.changes.filter(change=>change.section==='detail').length,1);
  const reseal=value=>{const {recovery_id,...body}=value;return {...body,recovery_id:contentId('combined-reading-exact-text-set-recovery',body)};};
  for(const patch of [{detail_section:'discussion'},{detail_index:1},{section:'summary'},
    {event_id:output.proposed_claims[1].event_id},{after:original.before}]){
    const altered=structuredClone(receipt),index=altered.changes.findIndex(change=>change.section==='detail');
    Object.assign(altered.changes[index],patch);
    assert.throws(()=>verifyTextSet(raw,output,request,reseal(altered)));
  }
  const changed=structuredClone(output),event=changed.proposed_claims.find(row=>row.event_id===original.event_id);
  event.detail.decisions[0].references[0].evidence_span_ids=['evidence-span:'+'0'.repeat(64)];
  const alteredReceipt=structuredClone(receipt);alteredReceipt.successor_output_sha256=sha(changed);
  assert.throws(()=>verifyTextSet(raw,changed,request,reseal(alteredReceipt)));
  const changedParent=structuredClone(raw);
  changedParent.proposed_claims.find(row=>row.event_id===original.event_id).detail.decisions[0].references[0].evidence_span_ids=['evidence-span:'+'0'.repeat(64)];
  assert.throws(()=>successor(changedParent,request));
});
test('exact text recovery refuses rehashed semantic changes and altered parent, request or evidence',{skip:!available},()=>{
  const raw=read('generation.decoded.json').output,request=read('request.json');
  assert.throws(()=>successor(raw,{...request,request_id:'other'}));
  const changed=structuredClone(raw);changed.proposed_claims[0].detail.terms[0].text+=' altered';assert.throws(()=>successor(changed,request));
  const output=read('generation.successor.json'),receipt=read('generation.text-set-recovery.json');
  output.proposed_claims[0].title.text='Bidder B withdraws at $38.00';receipt.changes[0].after=output.proposed_claims[0].title.text;
  receipt.successor_output_sha256=sha(output);const {recovery_id,...body}=receipt;receipt.recovery_id=contentId('combined-reading-exact-text-set-recovery',body);
  assert.throws(()=>verifyTextSet(raw,output,request,receipt));
});
test('saved text-set replays provider transport and refuses altered saved output',{skip:!available},()=>{
  const directory=fs.mkdtempSync(path.join(root,'.extract-runs/text-set-test-'));
  try{
    fs.cpSync(source,directory,{recursive:true});const {batch_index,batch_request_id,...binding}=read('reviewed-grouping-binding.json');
    const requests=[];requests[batch_index]=read('request.json');recoveredGeneration(directory,{binding,requests});
    const output=read('generation.successor.json');output.proposed_claims[0].summary[0].text+=' altered';
    fs.writeFileSync(path.join(directory,'generation.successor.json'),JSON.stringify(output));
    assert.throws(()=>recoveredGeneration(directory,{binding,requests}));
  }finally{fs.rmSync(directory,{recursive:true});}
});
