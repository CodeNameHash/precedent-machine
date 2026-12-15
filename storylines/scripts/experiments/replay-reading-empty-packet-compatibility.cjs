'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {recordedGeneration}=require('./run-reviewed-grouping-reading.cjs');
const ROOT=path.resolve(__dirname,'../..');
const FILE='scripts/experiments/prepare-existing-deal-reading.cjs';
const BEFORE='15b3393d203e2c3c489a81dee3f46d2e5be451543d0465c8b83e7ade6c9bdea5';
const AFTER='2305dae4acd6bc4fb3362eab8680cd8d6937427470976b23b6a2879fb49897ed';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function historicalSource(bytes){
  assert.equal(sha(bytes),AFTER,'Unexpected empty-packet implementation');
  let text=bytes.toString('utf8');
  text=text.replace(/function requiredPacketIndices\(packets\) \{[\s\S]*?\n\}\n/,'')
    .replace('Array.isArray(packetCount)?requiredPacketIndices(packetCount):','')
    .replace('  const requiredIndices=requiredPacketIndices(loaded.plan.packets);\n','')
    .replace(/  if\(requiredIndices.length!==loaded.plan.packets.length\) \{[\s\S]*?\n  \}\n  function visit/,'  function visit')
    .replace('requiredIndices[steps.length]','steps.length')
    .replaceAll('steps.length,requiredIndices.length','steps.length,loaded.plan.packets.length')
    .replace('requireComplete(coverage,loaded.plan.packets);','requireComplete(coverage,loaded.plan.packets.length);')
    .replace('requireComplete,requiredPacketIndices,','requireComplete,');
  const prior=Buffer.from(text);assert.equal(sha(prior),BEFORE,'Historical preparation reconstruction failed');
  return prior;
}
function rebindPrepared({prepared,binding,plan,source_bytes}){
  const prior=historicalSource(source_bytes);
  assert(!prepared.binding.existing_deal_inputs.config.retained_context_review_file,'Opt-in hook is not historical');
  assert(Array.isArray(plan.packets)&&plan.packets.length>0);
  assert(plan.packets.every(packet=>Array.isArray(packet.input?.owned_record_ids)&&packet.input.owned_record_ids.length>0),
    'Historical replay refuses empty packets');
  assert.deepEqual(prepared.coverage.packet_steps.map(row=>row.packet_index),plan.packets.map((_,index)=>index));
  assert.equal(prepared.binding.existing_deal_inputs.execution_hashes[FILE],AFTER);
  assert.equal(binding.existing_deal_inputs.execution_hashes[FILE],BEFORE);
  const selected=structuredClone(prepared.binding);
  selected.existing_deal_inputs.execution_hashes[FILE]=BEFORE;
  delete selected.binding_id;selected.binding_id=contentId('reviewed-grouping-reading-basis',selected);
  const {batch_index,batch_request_id,...recorded}=binding;
  assert.deepEqual(selected,recorded,'Historical binding differs beyond exact empty-packet implementation');
  assert.equal(prepared.requests[batch_index]?.request_id,batch_request_id);
  return {prepared:{...prepared,binding:selected},prior};
}
function replay({directory,prepared}){
  const resolved=path.resolve(ROOT,directory);assert(resolved.startsWith(path.join(ROOT,'.extract-runs')+path.sep));
  const bindingBytes=fs.readFileSync(path.join(resolved,'reviewed-grouping-binding.json')),binding=JSON.parse(bindingBytes);
  const planFile=path.join(prepared.binding.existing_deal_inputs.config.output_directory,'plan.json');
  const planBytes=fs.readFileSync(planFile),plan=JSON.parse(planBytes),currentBytes=fs.readFileSync(path.join(ROOT,FILE));
  const sourceBytes=require('../../lib/server/retained-context-execution-bytes').executionBytes(FILE,{},currentBytes);
  const checked=rebindPrepared({prepared,binding,plan,source_bytes:sourceBytes});
  const generation=recordedGeneration(resolved,checked.prepared);
  const body={schema:'reading-empty-packet-execution-compatibility/1',
    directory:path.relative(ROOT,resolved),source_file:FILE,current_source_sha256:sha(currentBytes),
    after_empty_packet_source_sha256:sha(sourceBytes),historical_source_sha256:sha(checked.prior),
    plan_file:path.relative(ROOT,planFile),plan_sha256:sha(planBytes),nonempty_packet_count:plan.packets.length,
    binding_sha256:sha(bindingBytes),request_sha256:sha(fs.readFileSync(path.join(resolved,'request.json'))),
    result_sha256:sha(fs.readFileSync(path.join(resolved,'generation.result.json'))),
    proof:'Exact inverse source reconstruction; every grouping packet nonempty; only execution hash and derived binding ID differ; full request and saved provider replay unchanged.',
    changed_source_facts:0,changed_provider_outputs:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {generation,receipt:{...body,receipt_id:contentId('reading-empty-packet-execution-compatibility',body)}};
}
module.exports={historicalSource,rebindPrepared,replay,BEFORE,AFTER,FILE};
