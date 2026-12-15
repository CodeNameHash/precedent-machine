'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const summary=require('../../lib/server/combined-reading-account-summary');
const runner=require('./run-combined-account-summary.cjs');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {SETTINGS}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),PARENT='.extract-runs/combined-account-short-card-generation-20260914',DIRECTORY='.extract-runs/combined-short-card-targeted-generation-20260914';
const sha=b=>createHash('sha256').update(b).digest('hex'),serial=JSON.stringify;
function overlayExactOutcomes({request,parent_output,scope,output}){
  summary.validateCombinedReadingAccountSummary(parent_output,request);
  summary.validateCombinedReadingAccountSummaryScopeOutput(output,request,scope);
  const selected=new Map(output.events.map(event=>[event.event_id,event]));
  const combined={...structuredClone(parent_output),events:parent_output.events.map(event=>structuredClone(selected.get(event.event_id)||event))};
  const unchanged=parent_output.events.filter(event=>!selected.has(event.event_id));
  for(const row of unchanged)assert.equal(serial(combined.events.find(event=>event.event_id===row.event_id)),serial(row));
  return {output:combined,validation:summary.validateCombinedReadingAccountSummary(combined,request),unchanged_event_ids:unchanged.map(row=>row.event_id)};
}
function replay({readFile=fs.readFileSync}={}){
  const contents=new Map(),code=runner.dependencyHashes();
  const bytes=file=>{file=path.resolve(ROOT,file);assert(file.startsWith(ROOT+path.sep));assert.equal(fs.realpathSync(file),file);const b=readFile(file);if(contents.has(file))assert.equal(sha(b),sha(contents.get(file)));contents.set(file,b);return b;};
  const read=file=>JSON.parse(bytes(file)),file=name=>path.join(DIRECTORY,name);
  const parentReplay=require(path.join(ROOT,'.extract-runs/revalidate-short-card-native-20260914.cjs')).replay();
  const parentReceipt=read(PARENT+'/current-rule-revalidation-v2.json');assert.deepEqual(parentReceipt,parentReplay);
  const parentFailure=read(PARENT+'/generation.failure.json');assert.equal(parentFailure.error,'COMBINED_ACCOUNT_SUMMARY_EVENT_INVALID');
  const parentOutput=read(PARENT+'/generation.decoded.json').output;
  assert.equal(sha(serial(parentOutput)),parentReplay.output_sha256);
  const frozen=read(file('frozen.json'));assert.equal(sha(bytes(file('frozen.json'))),'d9156857badbda99898f0dc1d14b1371271e4dd1dc16f1362966478266a94a74');
  assert.equal(frozen.schema,'combined-account-summary-experiment/2');assert.equal(frozen.maximum_calls,1);assert.equal(frozen.fact_acceptance,false);assert.equal(frozen.human_review_state,'NOT_REVIEWED');assert.deepEqual(frozen.settings,SETTINGS);assert.deepEqual(frozen.dependency_hashes,code);
  for(const [name,digest]of Object.entries(frozen.input_files))assert.equal(sha(bytes(name)),digest,name);
  const request=read(file('request.json'));assert.deepEqual(request,read(PARENT+'/request.json'));assert.equal(sha(bytes(file('request.json'))),frozen.request_sha256);assert.equal(request.request_id,frozen.request_id);
  const scope=summary.createCombinedReadingAccountSummaryScope(request,frozen.input_options.event_ids);
  assert.equal(scope.scope_id,'combined-reading-account-summary-scope:e37cb61688081b2fe8de9c98ccc6cbf7f80ff9c16eb56ea66008c869ced9407b');
  const model=read(file('model-input.json')),encoded=encodeCombinedModelReferences(model),prompt=runner.promptFor(encoded.model_request);
  const {make}=require(path.join(ROOT,'.extract-runs/prepare-short-card-targeted-follow-up-20260914.cjs'));
  assert.deepEqual(model,make({request,parent_output:parentOutput,critique:model.critique}).input);assert.deepEqual(model.scope,scope);
  assert.equal(sha(serial(model)),frozen.model_input_sha256);assert.equal(sha(serial(encoded.model_request)),frozen.model_request_sha256);assert.equal(sha(serial(encoded.reference_binding)),frozen.reference_binding_sha256);assert.equal(sha(prompt),frozen.prompt_sha256);
  assert.deepEqual(read(file('model-request.json')),encoded.model_request);assert.deepEqual(read(file('model-reference-binding.json')),encoded.reference_binding);assert.equal(bytes(file('generation.prompt.txt')).toString('utf8'),prompt);
  const reservation=read(file('generation.reservation.json'));assert.equal(reservation.generation_id,frozen.generation_id);assert.equal(reservation.request_id,request.request_id);assert.equal(reservation.scope_id,scope.scope_id);assert.equal(reservation.authorised_calls,1);
  assert.equal(reservation.request_sha256,frozen.request_sha256);assert.equal(reservation.prompt_sha256,frozen.prompt_sha256);assert.equal(reservation.frozen_sha256,sha(bytes(file('frozen.json'))));assert.deepEqual(reservation.invocation.settings,SETTINGS);
  const transport=read(file('generation.transport.json'));assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
  const final=bytes(file('generation.final.txt')).toString('utf8'),parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:final});assert.deepEqual(parsed,read(file('generation.parsed.json')));
  const output=decodeCombinedModelReferences(parsed.output,{request:model,...encoded});
  assert.deepEqual(read(file('generation.decoded.json')),{output,request_sha256:frozen.request_sha256,reference_binding_sha256:frozen.reference_binding_sha256,model_input_sha256:frozen.model_input_sha256,raw_output_sha256:sha(serial(parsed.output))});
  const result=read(file('generation.result.json'));assert.deepEqual(result.output,output);assert.deepEqual(result.usage,parsed.usage);assert.deepEqual(result.scope,scope);assert.deepEqual(result.validation,summary.validateCombinedReadingAccountSummaryScopeOutput(output,request,scope));
  assert.equal(result.generation_id,frozen.generation_id);assert.equal(result.request_sha256,frozen.request_sha256);assert.equal(result.reference_binding_sha256,frozen.reference_binding_sha256);assert.equal(result.model_input_sha256,frozen.model_input_sha256);
  assert.equal(result.source_semantics,'NOT_CHECKED');assert.equal(result.human_review_state,'NOT_REVIEWED');assert.equal(result.fact_acceptance,false);assert.equal(result.preview_selected,false);assert.equal(result.application_state,'AWAITING_ALL_SCOPES_AND_SOURCE_REVIEW');
  assert(!fs.existsSync(path.join(ROOT,file('generation.failure.json'))));
  const checked=overlayExactOutcomes({request,parent_output:parentOutput,scope,output}),receipt=read(file('overlay-receipt.json'));
  const {overlay_id,...body}=receipt;assert.equal(overlay_id,'combined-short-card-targeted-overlay:'+sha(serial(body)));assert.equal(overlay_id,'combined-short-card-targeted-overlay:952bcfe78c2fcddcef98656fd763e4421d93b1cf2cf9477f80e6be0061428348');
  assert.equal(body.request_id,request.request_id);assert.equal(body.scope_id,scope.scope_id);assert.equal(body.parent_output_sha256,sha(serial(parentOutput)));assert.equal(body.scoped_output_sha256,sha(serial(output)));assert.equal(body.combined_output_sha256,sha(serial(checked.output)));assert.equal(body.parent_revalidation_id,parentReplay.revalidation_id);
  assert.deepEqual(body.validation,checked.validation);assert.deepEqual(body.unchanged_event_ids,checked.unchanged_event_ids);assert.deepEqual(read(file('combined-output.json')),checked.output);assert.equal(body.applied,false);assert.equal(body.fact_acceptance,false);assert.equal(body.preview_selected,false);
  assert.deepEqual(code,runner.dependencyHashes());for(const [name,b]of contents)assert.equal(sha(readFile(name)),sha(b));
  const lineageBody={schema:'combined-account-summary-output-lineage/1',kind:'EXACT_NATIVE_PARENT_AND_SCOPED_OVERLAY',request_id:request.request_id,
    combined_output_sha256:sha(serial(checked.output)),parent:{directory:PARENT,generation_id:parentReplay.generation_id,output_sha256:parentReplay.output_sha256,
      original_outcome:parentReplay.original_outcome,current_rule_revalidation_id:parentReplay.revalidation_id,
      original_dependency_hashes:parentReplay.original_dependency_hashes,current_rule_dependency_hashes:parentReplay.current_dependency_hashes,
      file_sha256:parentReplay.file_sha256},scoped:{directory:DIRECTORY,generation_id:frozen.generation_id,scope_id:scope.scope_id,event_ids:scope.event_ids,output_sha256:sha(serial(output)),dependency_hashes:frozen.dependency_hashes},
    overlay_id,unchanged_event_ids:checked.unchanged_event_ids,file_sha256:Object.fromEntries([...contents].map(([name,b])=>[path.relative(ROOT,name),sha(b)])),
    replay_module_sha256:sha(fs.readFileSync(__filename)),provider_calls_this_replay:0,output_is_a_single_native_response:false,
    source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {request,output:checked.output,validation:checked.validation,lineage:{lineage_id:'combined-account-summary-output-lineage:'+sha(serial(lineageBody)),...lineageBody}};
}
module.exports={replay,overlayExactOutcomes};
