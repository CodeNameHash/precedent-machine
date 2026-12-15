'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {recoveredGeneration}=require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const {assertRecoverableLimit}=require('../scripts/experiments/recover-reading-summary-limit.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'..'),source=path.join(root,'.extract-runs/jnj-momenta-reading-sol-batch-02-20261101');
const available=fs.existsSync(path.join(source,'generation.summary-limit-recovery.json'));
test('one-word account summary recovery replays unchanged references and refuses tampering',{skip:!available},()=>{
  const directory=fs.mkdtempSync(path.join(root,'.extract-runs/summary-recovery-test-'));
  try{
    fs.cpSync(source,directory,{recursive:true});
    const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
    const {batch_index,batch_request_id,...binding}=read('reviewed-grouping-binding.json');
    const request=read('request.json'),requests=[];requests[batch_index]=request;
    const prepared={binding,requests};
    const result=recoveredGeneration(directory,prepared),receipt=read('generation.summary-limit-recovery.json');
    assert.equal(result.recorded_run.summary_limit_recovery.recovery_id,receipt.recovery_id);
    assert.equal(receipt.word_counts.before.summary_words,177);assert.equal(receipt.word_counts.after.summary_words,176);
    const before={...receipt.before},after={...receipt.after};delete before.text;delete after.text;assert.deepEqual(before,after);
    assert.equal(receipt.before.text,'The '+receipt.after.text);
    assert.throws(()=>assertRecoverableLimit(result.output,request,receipt.validation_error));
    for(const mutate of [
      x=>{x.after.references=[];},
      x=>{x.word_counts.after.summary_words=175;},
      x=>{x.schema='unreviewed-summary/1';},
      x=>{x.human_review='ACCEPTED';},
      x=>{delete x.human_review;},
      x=>{x.provider_calls=1;},
      x=>{delete x.provider_calls;},
      x=>{x.parent_output_sha256='0'.repeat(64);}
    ]){const changed=structuredClone(receipt);mutate(changed);delete changed.recovery_id;
      changed.recovery_id=contentId('combined-reading-summary-limit-recovery',changed);
      fs.writeFileSync(path.join(directory,'generation.summary-limit-recovery.json'),JSON.stringify(changed));
      assert.throws(()=>recoveredGeneration(directory,prepared));
    }
    fs.writeFileSync(path.join(directory,'generation.summary-limit-recovery.json'),JSON.stringify(receipt));
    const reservation=read('generation.reservation.json');reservation.generation_id='changed';
    fs.writeFileSync(path.join(directory,'generation.reservation.json'),JSON.stringify(reservation));
    assert.throws(()=>recoveredGeneration(directory,prepared));
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
