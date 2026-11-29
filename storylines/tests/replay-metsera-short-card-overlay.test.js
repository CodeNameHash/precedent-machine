'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {replay,overlayExactOutcomes}=require('../scripts/experiments/replay-metsera-short-card-overlay.cjs');
const api=require('../lib/server/combined-reading-account-summary');
const ROOT=path.resolve(__dirname,'..'),DIR='.extract-runs/combined-short-card-targeted-generation-20260914';
test('exact scoped overlay preserves the canonical original and refuses malformed selected outcomes',()=>{
  const f=require('./helpers/combined-reading-account-summary-fixture').fixture();
  const request=api.buildCombinedReadingAccountSummaryRequest({...f.input,output_mode:'EDIT_ONLY'});
  const parent_output={schema:api.EDIT_OUTPUT_SCHEMA,request_id:request.request_id,events:request.events.map(event=>({event_id:event.event_id,outcome:'KEEP'}))};
  const scope=api.createCombinedReadingAccountSummaryScope(request,request.events.map(event=>event.event_id));
  const output={schema:api.SCOPED_OUTPUT_SCHEMA,request_id:request.request_id,scope_id:scope.scope_id,events:structuredClone(parent_output.events)};
  assert.deepEqual(overlayExactOutcomes({request,parent_output,scope,output}).output,parent_output);
  for(const mutate of [o=>o.events.pop(),o=>o.events.push(o.events[0]),o=>o.scope_id+='foreign',o=>o.events[0].event_id='foreign']){
    const bad=structuredClone(output);mutate(bad);assert.throws(()=>overlayExactOutcomes({request,parent_output,scope,output:bad}));
  }
});
const available=fs.existsSync(path.join(ROOT,DIR,'overlay-receipt.json'));
test('saved two-native replay retains failure and corrected validation separately, with108 exact unchanged outcomes',{skip:!available},()=>{
  const result=replay();assert.equal(result.output.events.length,119);assert.equal(result.validation.rendered_card_words,2175);
  assert.equal(result.lineage.unchanged_event_ids.length,108);assert.equal(result.lineage.scoped.event_ids.length,11);
  assert.equal(result.lineage.parent.original_outcome.state,'FAILED');assert.equal(result.lineage.parent.original_outcome.error,'COMBINED_ACCOUNT_SUMMARY_EVENT_INVALID');
  assert.equal(result.lineage.output_is_a_single_native_response,false);assert.equal(result.lineage.provider_calls_this_replay,0);assert.equal(result.lineage.fact_acceptance,false);
});
for(const file of ['request.json','model-reference-binding.json','generation.final.txt','generation.decoded.json','combined-output.json','overlay-receipt.json']){
  test('saved replay rejects tampered '+file,{skip:!available},()=>{
    const target=path.join(ROOT,DIR,file);
    assert.throws(()=>replay({readFile:filename=>{
      const bytes=fs.readFileSync(filename);if(filename!==target)return bytes;
      if(file==='generation.final.txt')return Buffer.from(bytes.toString().replace('Non-binding','Binding'));
      const json=JSON.parse(bytes);json.tampered=true;return Buffer.from(JSON.stringify(json));
    }}));
  });
}
