'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {successor,verifyTextSet}=require('../scripts/experiments/recover-reading-text-set.cjs');
const {recoveredGeneration}=require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'..'),source=path.join(root,'.extract-runs/jnj-cougar-reading-sol-20261101-batch-9');
const available=fs.existsSync(path.join(source,'generation.text-set-recovery.json'));
const read=name=>JSON.parse(fs.readFileSync(path.join(source,name)));
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
test('exact eight-text recovery retains all other bytes and passes original validation',{skip:!available},()=>{
  const raw=read('generation.decoded.json').output,request=read('request.json'),output=read('generation.successor.json'),receipt=read('generation.text-set-recovery.json');
  verifyTextSet(raw,output,request,receipt);assert.equal(receipt.changes.length,8);
  const restored=structuredClone(output);
  for(const c of receipt.changes){const e=restored.proposed_claims.find(e=>e.event_id===c.event_id);(c.section==='title'?e.title:e.summary[0]).text=c.before;}
  assert.deepEqual(restored,raw);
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
