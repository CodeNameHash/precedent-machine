'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {retainedBytes,retainedRuntime}=require('./helpers/retained-reading-runtime');
const historical=retainedRuntime();
const compat=historical('scripts/experiments/replay-reading-empty-packet-compatibility.cjs');
const {prepare}=historical('scripts/experiments/prepare-existing-deal-reading.cjs');
const {bindingOptions}=require('../scripts/experiments/run-existing-deal-reading.cjs');
const root=path.resolve(__dirname,'..');
const directory=path.join(root,'.extract-runs/jnj-momenta-reading-sol-batch-00-20261101');
const available=fs.existsSync(path.join(directory,'generation.result.json'));
test('exact empty-packet inverse rejects changed source bytes',()=>{
  const file=path.join(root,compat.FILE);
  const bytes=require('../lib/server/retained-context-execution-bytes').executionBytes(file,{},retainedBytes(compat.FILE));
  assert(compat.historicalSource(bytes).length>0);
  assert.throws(()=>compat.historicalSource(Buffer.concat([bytes,Buffer.from('\n')])));
});
test('saved Momenta batch replays unchanged and refuses any semantic or binding difference',{skip:!available},async()=>{
  const binding=JSON.parse(fs.readFileSync(path.join(directory,'reviewed-grouping-binding.json')));
  const prepared=await prepare(bindingOptions(binding));
  const plan=JSON.parse(fs.readFileSync(path.join(prepared.binding.existing_deal_inputs.config.output_directory,'plan.json')));
  const source_bytes=require('../lib/server/retained-context-execution-bytes').executionBytes(compat.FILE,{},retainedBytes(compat.FILE));
  const before=JSON.stringify(prepared),result=compat.replay({directory,prepared});
  assert.equal(result.receipt.provider_calls,0);assert.equal(result.receipt.fact_acceptance,false);
  assert.equal(result.receipt.historical_source_sha256,compat.BEFORE);
  assert.equal(JSON.stringify(prepared),before);
  for(const mutate of [
    x=>{x.plan.packets[0].input.owned_record_ids=[];},
    x=>{x.prepared.binding.existing_deal_inputs.config.retained_context_review_file='changed';},
    x=>{x.prepared.binding.fact_account_id='changed';},
    x=>{x.binding.existing_deal_inputs.execution_hashes[compat.FILE]='0'.repeat(64);},
    x=>{x.prepared.coverage.packet_steps[0].packet_index=1;},
    x=>{x.prepared.requests[0].request_id='changed';}
  ]){const input=structuredClone({prepared,binding,plan});input.source_bytes=source_bytes;mutate(input);assert.throws(()=>compat.rebindPrepared(input));}
  const changed=structuredClone(prepared);changed.requests[0].instructions+=' changed';
  assert.throws(()=>compat.replay({directory,prepared:changed}),/BATCH_BINDING_CHANGED/);
});
