'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {verifyTitleRepair,assertTitleOverrun}=require('../scripts/experiments/recover-reading-title-word.cjs');
const {recoveredGeneration}=require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const {readingOutputWords}=require('../lib/server/combined-reading-generation');
const {contentId}=require('../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'..'),source=path.join(root,'.extract-runs/jnj-cougar-reading-sol-20261101-batch-1');
const available=fs.existsSync(path.join(source,'generation.decoded.json'));
const sha=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixture(){
  const request=JSON.parse(fs.readFileSync(path.join(source,'request.json'))),raw=JSON.parse(fs.readFileSync(path.join(source,'generation.decoded.json'))).output;
  const output=structuredClone(raw),event=output.proposed_claims.find(row=>row.title.text==='Second potential buyer indicates interest'),before=structuredClone(event.title);
  event.title.text='Second buyer indicates interest';
  const body={schema:'combined-reading-title-word-recovery/1',request_id:request.request_id,generation_id:'fixture',event_id:event.event_id,
    parent_output_sha256:sha(raw),successor_output_sha256:sha(output),before,after:structuredClone(event.title),
    validation_error:'COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED',
    word_counts:{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch},
    rationale:'Remove one redundant qualifier without changing the preliminary non-binding indication.',source_semantics:'AGENT_SOURCE_REVIEWED',
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {raw,output,request,receipt:{...body,recovery_id:contentId('combined-reading-title-word-recovery',body)}};
}
test('exact one-word title overrun repairs 39 to 38 without changing any other claim',{skip:!available},()=>{
  const x=fixture();verifyTitleRepair(x.raw,x.output,x.request,x.receipt);
  assert.equal(x.receipt.word_counts.before.title_words,39);assert.equal(x.receipt.word_counts.after.title_words,38);
});
test('title repair refuses changed evidence, summaries, detail, counts, event and receipts',{skip:!available},()=>{
  for(const mutate of [x=>x.output.proposed_claims[0].summary[0].text+=' changed',x=>x.receipt.after.references=[],
    x=>x.receipt.event_id='changed',x=>x.receipt.word_counts.after.title_words=37,x=>x.receipt.fact_acceptance=true,
    x=>x.request.reading_budget.batch.title_words=37,x=>x.request.reading_budget.batch.summary_words=0]){
    const x=fixture();mutate(x);assert.throws(()=>verifyTitleRepair(x.raw,x.output,x.request,x.receipt));
  }
  const x=fixture();assert.throws(()=>assertTitleOverrun(x.output,x.request,x.receipt.validation_error));
});
test('title repair refuses a rehashed semantic replacement of the approved title',{skip:!available},()=>{
  const x=fixture(),event=x.output.proposed_claims.find(row=>row.event_id===x.receipt.event_id);
  event.title.text='Second buyer withdraws interest';x.receipt.after=structuredClone(event.title);
  x.receipt.successor_output_sha256=sha(x.output);
  x.receipt.word_counts.after=readingOutputWords(x.output,x.request);
  const {recovery_id,...body}=x.receipt;x.receipt.recovery_id=contentId('combined-reading-title-word-recovery',body);
  assert.throws(()=>verifyTitleRepair(x.raw,x.output,x.request,x.receipt));
});
test('saved title recovery replays original provider evidence and refuses successor tampering',
  {skip:!fs.existsSync(path.join(source,'generation.title-word-recovery.json'))},()=>{
    const directory=fs.mkdtempSync(path.join(root,'.extract-runs/title-replay-test-'));
    try{
      fs.cpSync(source,directory,{recursive:true});const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
      const binding=read('reviewed-grouping-binding.json'),{batch_index,batch_request_id,...basis}=binding;
      const requests=[];requests[batch_index]=read('request.json');const prepared={binding:basis,requests};
      recoveredGeneration(directory,prepared);
      const output=read('generation.successor.json');output.proposed_claims[0].summary[0].text+=' changed';
      fs.writeFileSync(path.join(directory,'generation.successor.json'),JSON.stringify(output));
      assert.throws(()=>recoveredGeneration(directory,prepared));
    }finally{fs.rmSync(directory,{recursive:true});}
  });
