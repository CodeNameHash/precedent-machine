'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {prepare,freeze,freezeScopes,run,combine,revalidate,replayRevalidatedScope,projectModelInput,assertModelInput}=require('../scripts/experiments/run-combined-account-summary.cjs');
const ROOT=path.resolve(__dirname,'..'),hash=value=>createHash('sha256').update(value).digest('hex');
test('outer-container completion adds only the two final delimiters and refuses other defects',()=>{
  const {completeOuterContainers}=require('../scripts/experiments/run-combined-account-summary.cjs');
  const partial='{"schema":"test","events":[{"text":"A literal ]} in a string","references":[]}';
  assert.equal(completeOuterContainers(partial),partial+']}');
  for(const value of [partial+']}',partial.slice(0,-1),'{"events":[{"text":"unfinished',
    '{"events":[{"text":"x"},','{"events":[{"text":unknown}', '{"events":[}'])
    assert.throws(()=>completeOuterContainers(value));
});
function fixture(t) {
  const temp=fs.mkdtempSync(path.join(ROOT,'.extract-runs/test-account-summary-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const source=path.join(temp,'source.json');fs.writeFileSync(source,'{"text":"Unless the offer improves."}');
  const request={schema:'test-request/1',request_id:'request:'+ 'a'.repeat(64),events:[{event_id:'event:'+ 'b'.repeat(64)}],source_text:'Unless the offer improves.'};
  const input={reading:{revision:'original'},basis:{canonical_bytes:Buffer.from('source')},source_units:[],
    input_files:{[path.relative(ROOT,source)]:hash(fs.readFileSync(source))}};
  let calls=0,loads=0;
  const validation={structural:'PASS',ready_for_source_review:true,ready_for_publication:false,fact_acceptance:false};
  const dependencies={loadInput:()=>{loads++;return input;},build:()=>request,project:request=>request,validate:output=>{
    assert.equal(output.request_id,request.request_id);assert.equal(output.events[0].event_id,request.events[0].event_id);return validation;
  },apply:()=>({reading:{revision:'candidate'},basis:{fact_account:{unchanged:true}},validation,receipt:{fact_acceptance:false}}),
  transport:async invocation=>{
    calls++;const model=JSON.parse(invocation.stdin.split('\nREQUEST\n')[1]);
    const final=JSON.stringify(dependencies.response?dependencies.response(model):{request_id:model.request_id,events:model.events});
    fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],final);
    const stdout=[{type:'thread.started',thread_id:'test'},{type:'turn.started'},
      {type:'item.completed',item:{type:'agent_message',text:final}},
      {type:'turn.completed',usage:{input_tokens:10,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:5,reasoning_output_tokens:0}}].map(JSON.stringify).join('\n');
    return {exitCode:0,stdout,stderr:''};
  }};
  return {directory:path.join(temp,'run'),source,request,input,dependencies,calls:()=>calls,loads:()=>loads,
    read:name=>JSON.parse(fs.readFileSync(path.join(temp,'run',name)))};
}
test('prepare and freeze verify exact packing without a provider call or published reading',async t=>{
  const f=fixture(t),p=await prepare({},f.dependencies);
  assert.equal(p.within_byte_limit,true);assert.equal(p.sizes.token_count,null);
  const frozen=await freeze({directory:f.directory},f.dependencies);
  assert.equal(frozen.provider_calls,0);assert.equal(f.loads(),2);assert.equal(f.calls(),0);
  assert.equal(f.read('frozen.json').state,'PREPARED_NOT_AUTHORISED');
  assert.equal(fs.existsSync(path.join(f.directory,'candidate-reading.json')),false);
});
test('preparation awaits the existing-deal source replay before building the summary request',async t=>{
  const f=fixture(t),load=f.dependencies.loadInput;
  let replayed=false;
  f.dependencies.loadInput=async()=>{await new Promise(resolve=>setImmediate(resolve));replayed=true;return load();};
  f.dependencies.build=input=>{assert.equal(replayed,true);assert.equal(input.reading.revision,'original');return f.request;};
  const result=await prepare({},f.dependencies);
  assert.equal(result.request.request_id,f.request.request_id);assert.equal(f.calls(),0);
});
test('review feedback is source-bound, frozen, and cannot change before a call',async t=>{
  const f=fixture(t);f.request.source_units=[{index:0,text:'Unless the offer improves.'}];
  const file=path.join(path.dirname(f.source),'feedback.json');
  const feedback={schema:'combined-reading-editor-feedback/1',source_units_sha256:hash(JSON.stringify(f.request.source_units)),
    fact_acceptance:false,human_review:'NOT_REVIEWED',findings:[{event_id:f.request.events[0].event_id,
      source_indices:[0],text:'Retain the unless condition.'}]};
  fs.writeFileSync(file,JSON.stringify(feedback));
  const prepared=await prepare({editor_feedback_file:file},f.dependencies);
  assert.deepEqual(prepared.model_input.editor_feedback,feedback);
  assert.equal(prepared.input.input_files[path.relative(ROOT,file)],hash(fs.readFileSync(file)));
  await freeze({directory:f.directory,editor_feedback_file:file},f.dependencies);
  fs.writeFileSync(file,JSON.stringify({...feedback,human_review:'ACCEPTED'}));
  await assert.rejects(()=>run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies),/INPUT_FILE_CHANGED/);
  await assert.rejects(()=>prepare({editor_feedback_file:file},f.dependencies),/EDITOR_FEEDBACK_INVALID/);
  assert.equal(f.calls(),0);
});
test('edit-only is explicit, frozen and passed unchanged to reconstruction',async t=>{
  const f=fixture(t),modes=[];
  f.dependencies.build=input=>{modes.push(input.output_mode);return f.request;};
  await prepare({},f.dependencies);assert.equal(modes[0],undefined);
  await freeze({directory:f.directory,output_mode:'EDIT_ONLY'},f.dependencies);
  assert.equal(f.read('frozen.json').input_options.output_mode,'EDIT_ONLY');
  await run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies);
  assert.deepEqual(modes,[undefined,'EDIT_ONLY','EDIT_ONLY']);assert.equal(f.calls(),1);
});
test('edit-only projection requests short new references and preserves the canonical outcome contract',()=>{
  const {fixture:sourceFixture}=require('./helpers/combined-reading-account-summary-fixture');
  const api=require('../lib/server/combined-reading-account-summary');
  const q=api.buildCombinedReadingAccountSummaryRequest({...sourceFixture().input,output_mode:'EDIT_ONLY'}),model=projectModelInput(q);
  assert.deepEqual(model.output_contract,q.output_contract);
  assert(model.model_input.instructions.includes('new references use record_id'));
  assert(!model.model_input.instructions.includes('full record_ref objects copied'));
  assert.deepEqual(model.source_units,q.source_units);
  assertModelInput(q,model);
});
test('scoped freeze prepares original inputs once and refuses incomplete or repeated partitions',async t=>{
  const f=fixture(t),api=require('../lib/server/combined-reading-account-summary');
  const source=require('./helpers/combined-reading-account-summary-fixture').fixture();Object.assign(f.input,source.input);
  f.dependencies.build=api.buildCombinedReadingAccountSummaryRequest;f.dependencies.project=projectModelInput;
  const options={directory:f.directory,partitions:[[source.q.events[0].event_id]]};
  const result=await freezeScopes(options,f.dependencies);
  assert.equal(result.scopes.length,1);assert.equal(f.loads(),1);assert.equal(f.calls(),0);
  assert.equal(result.events,1);assert.equal(result.state,'PREPARED_NOT_AUTHORISED');
  assert.equal(fs.existsSync(path.join(f.directory,'scope-00','generation.reservation.json')),false);
  await assert.rejects(freezeScopes({...options,directory:f.directory+'-invalid',partitions:[[],options.partitions[0],options.partitions[0]]},f.dependencies),/SCOPE_PARTITIONS_INCOMPLETE/);
  assert.equal(fs.existsSync(f.directory+'-invalid'),false);
});
test('scoped native result remains an unapplied partial output until complete combination',async t=>{
  const f=fixture(t),api=require('../lib/server/combined-reading-account-summary');
  const source=require('./helpers/combined-reading-account-summary-fixture').fixture();
  Object.assign(f.input,source.input);
  f.dependencies.build=api.buildCombinedReadingAccountSummaryRequest;f.dependencies.project=projectModelInput;
  f.dependencies.response=model=>({schema:api.SCOPED_OUTPUT_SCHEMA,request_id:model.request_id,scope_id:model.scope.scope_id,
    events:model.events.map(event=>({event_id:event.event_id,outcome:'KEEP'}))});
  const frozen=await freeze({directory:f.directory,output_mode:'EDIT_ONLY',event_ids:[source.q.events[0].event_id]},f.dependencies);
  await assert.rejects(run({directory:f.directory,authorised_request_id:frozen.request_id,command:process.execPath},f.dependencies),/EXACT_SCOPE_AUTHORITY_REQUIRED/);
  assert.equal(f.calls(),0);
  const result=await run({directory:f.directory,authorised_request_id:frozen.request_id,authorised_scope_id:frozen.scope_id,command:process.execPath},f.dependencies);
  assert.equal(result.validation.budget_check,'DEFERRED_UNTIL_ALL_SCOPES_COMBINED');assert.equal(f.calls(),1);
  assert.equal(f.read('generation.result.json').application_state,'AWAITING_ALL_SCOPES_AND_SOURCE_REVIEW');
  assert.equal(fs.existsSync(path.join(f.directory,'candidate-reading.json')),false);
  assert.equal(fs.existsSync(path.join(f.directory,'application-receipt.json')),false);
  const input=f.read('model-input.json');assert.equal(input.source_units.length,source.q.source_units.length);
  assert.equal(input.global_cards.length,source.q.events.length);
  input.scope.event_ids[0]='foreign';assert.throws(()=>assertModelInput(f.read('request.json'),input,input.scope),/SCOPE_INVALID/);
  const combined=await combine({directories:[f.directory]},f.dependencies);
  assert.equal(combined.provider_calls,0);assert.equal(combined.revision,source.input.reading.revision);
  assert.equal(combined.scope_receipts.length,1);assert.equal(f.calls(),1);
  await assert.rejects(combine({directories:[f.directory,f.directory]},f.dependencies),/SCOPE_DIRECTORIES_INVALID/);
  for(const [name,change]of [
    ['generation.final.txt',()=>JSON.stringify({invented:true})],
    ['request.json',value=>({...value,instructions:'Changed instruction'})],
    ['model-reference-binding.json',value=>({...value,changed:true})],
    ['generation.decoded.json',value=>({...value,output:{...value.output,events:[]}})],
    ['generation.result.json',value=>({...value,output:{...value.output,events:[]}})]]){
    const file=path.join(f.directory,name),original=fs.readFileSync(file);
    fs.writeFileSync(file,JSON.stringify(change(JSON.parse(original))));
    await assert.rejects(combine({directories:[f.directory]},f.dependencies));
    fs.writeFileSync(file,original);
  }
  assert.equal(f.calls(),1);
});
test('versioned revalidation preserves native files and records current checks separately',async t=>{
  const f=fixture(t),api=require('../lib/server/combined-reading-account-summary'),source=require('./helpers/combined-reading-account-summary-fixture').fixture();
  Object.assign(f.input,source.input);f.dependencies.build=api.buildCombinedReadingAccountSummaryRequest;f.dependencies.project=projectModelInput;
  f.dependencies.response=model=>({schema:api.SCOPED_OUTPUT_SCHEMA,request_id:model.request_id,scope_id:model.scope.scope_id,
    events:model.events.map(event=>({event_id:event.event_id,outcome:'KEEP'}))});
  const frozen=await freeze({directory:f.directory,output_mode:'EDIT_ONLY',event_ids:[source.q.events[0].event_id]},f.dependencies);
  await run({directory:f.directory,authorised_request_id:frozen.request_id,authorised_scope_id:frozen.scope_id,command:process.execPath},f.dependencies);
  const originals=Object.fromEntries(fs.readdirSync(f.directory).filter(name=>fs.statSync(path.join(f.directory,name)).isFile()).map(name=>[name,fs.readFileSync(path.join(f.directory,name))]));
  const options={directory:f.directory,output_directory:path.join(f.directory,'revalidation'),expected_frozen_sha256:hash(originals['frozen.json'])};
  const checked=await revalidate(options,f.dependencies),receiptFile=path.join(checked.directory,'scope-revalidation.json');
  assert.equal(checked.provider_calls,0);assert.equal(checked.receipt.revalidation.original_outcome.state,'STRUCTURALLY_PASSED');
  const prepared=await prepare(f.read('frozen.json').input_options,f.dependencies);
  assert.equal(replayRevalidatedScope(receiptFile,prepared).scope.scope_id,frozen.scope_id);
  assert.equal((await combine({directories:[f.directory],revalidation_files:[receiptFile]},f.dependencies)).provider_calls,0);
  for(const [name,bytes]of Object.entries(originals))assert(fs.readFileSync(path.join(f.directory,name)).equals(bytes));
  for(const name of ['generation.final.txt','model-reference-binding.json','generation.decoded.json']){
    const file=path.join(f.directory,name),bytes=fs.readFileSync(file);fs.writeFileSync(file,'{}');
    assert.throws(()=>replayRevalidatedScope(receiptFile,prepared));fs.writeFileSync(file,bytes);
  }
  const receiptBytes=fs.readFileSync(receiptFile),tampered=JSON.parse(receiptBytes);tampered.revalidation.original_outcome.state='FAILED';
  fs.writeFileSync(receiptFile,JSON.stringify(tampered));assert.throws(()=>replayRevalidatedScope(receiptFile,prepared),/REVALIDATION_RECEIPT_CHANGED/);
  fs.writeFileSync(receiptFile,receiptBytes);
  await assert.rejects(revalidate({...options,expected_frozen_sha256:'foreign'},f.dependencies),/REVALIDATION_PARENT_CHANGED/);
  const resultFile=path.join(f.directory,'generation.result.json'),resultBytes=fs.readFileSync(resultFile),failureFile=path.join(f.directory,'generation.failure.json');
  fs.renameSync(resultFile,resultFile+'.test-preserved');
  const failure={request_id:frozen.request_id,error:'COMBINED_ACCOUNT_SUMMARY_OWNED_CLAIM_REQUIRED',elapsed_ms:1,
    fact_acceptance:false,human_review_state:'NOT_REVIEWED',preview_selected:false};
  fs.writeFileSync(failureFile,JSON.stringify(failure));
  const failedBytes=fs.readFileSync(failureFile);
  const formerlyFailed=await revalidate({...options,output_directory:path.join(f.directory,'failed-revalidation')},f.dependencies);
  assert.equal(formerlyFailed.receipt.revalidation.original_outcome.state,'FAILED');
  assert.equal(fs.existsSync(resultFile),false);assert(fs.readFileSync(failureFile).equals(failedBytes));
  assert.equal(formerlyFailed.receipt.file_sha256['generation.failure.json'],hash(failedBytes));
  fs.writeFileSync(failureFile,JSON.stringify({...failure,error:'NATIVE_NONZERO_EXIT'}));
  await assert.rejects(revalidate({...options,output_directory:path.join(f.directory,'unsupported')},f.dependencies),/REVALIDATION_FAILURE_NOT_SUPPORTED/);
  fs.unlinkSync(failureFile);fs.renameSync(resultFile+'.test-preserved',resultFile);assert(fs.readFileSync(resultFile).equals(resultBytes));
  assert.equal(f.calls(),1);
});
test('a missing outer suffix has a separate checked derivative, never a replacement native result',async t=>{
  const f=fixture(t),api=require('../lib/server/combined-reading-account-summary'),source=require('./helpers/combined-reading-account-summary-fixture').fixture();
  Object.assign(f.input,source.input);f.dependencies.build=api.buildCombinedReadingAccountSummaryRequest;f.dependencies.project=projectModelInput;
  f.dependencies.response=model=>({schema:api.SCOPED_OUTPUT_SCHEMA,request_id:model.request_id,scope_id:model.scope.scope_id,
    events:model.events.map(event=>({event_id:event.event_id,outcome:'KEEP'}))});
  const transport=f.dependencies.transport;
  f.dependencies.transport=async invocation=>{
    const result=await transport(invocation),file=invocation.args[invocation.args.indexOf('--output-last-message')+1];
    const final=fs.readFileSync(file,'utf8');assert(final.endsWith(']}'));fs.writeFileSync(file,final.slice(0,-2));
    const lines=result.stdout.split('\n').map(JSON.parse);lines.find(row=>row.item?.type==='agent_message').item.text=final.slice(0,-2);
    return {...result,stdout:lines.map(JSON.stringify).join('\n')};
  };
  const frozen=await freeze({directory:f.directory,output_mode:'EDIT_ONLY',event_ids:[source.q.events[0].event_id]},f.dependencies);
  await assert.rejects(run({directory:f.directory,authorised_request_id:frozen.request_id,authorised_scope_id:frozen.scope_id,command:process.execPath},f.dependencies),/CODEX_CLI_FINAL_JSON_INVALID/);
  const finalBytes=fs.readFileSync(path.join(f.directory,'generation.final.txt')),failureBytes=fs.readFileSync(path.join(f.directory,'generation.failure.json'));
  const options={directory:f.directory,output_directory:path.join(f.directory,'derived'),suffix_repair:true,
    expected_frozen_sha256:hash(fs.readFileSync(path.join(f.directory,'frozen.json')))};
  const result=await revalidate(options,f.dependencies),receiptFile=path.join(result.directory,'scope-revalidation.json');
  assert.equal(result.receipt.revalidation.original_outcome.error,'CODEX_CLI_FINAL_JSON_INVALID');
  assert.equal(result.receipt.revalidation.syntax_repair.appended_hex,'5d7d');assert.equal(result.provider_calls,0);
  assert.equal(fs.readFileSync(path.join(result.directory,'derived-final.txt'),'utf8'),finalBytes.toString()+']}');
  assert(fs.readFileSync(path.join(f.directory,'generation.final.txt')).equals(finalBytes));
  assert(fs.readFileSync(path.join(f.directory,'generation.failure.json')).equals(failureBytes));
  assert.equal(fs.existsSync(path.join(f.directory,'generation.result.json')),false);
  const prepared=await prepare(f.read('frozen.json').input_options,f.dependencies);
  assert.equal(replayRevalidatedScope(receiptFile,prepared).output.events.length,1);
  const combined=await combine({directories:[f.directory],revalidation_files:[receiptFile]},f.dependencies);
  assert.equal(combined.provider_calls,0);assert.equal(f.calls(),1);
  fs.writeFileSync(path.join(result.directory,'derived-decoded.json'),'{}');
  assert.throws(()=>replayRevalidatedScope(receiptFile,prepared),/DERIVED_PARSE_CHANGED/);
});
test('one authorised native call retains raw, decoded and apply history and refuses any repeat',async t=>{
  const f=fixture(t);await freeze({directory:f.directory},f.dependencies);
  const result=await run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies);
  assert.equal(result.provider_calls,1);assert.equal(f.calls(),1);assert.equal(result.preview_selected,false);
  assert.equal(f.read('generation.decoded.json').output.request_id,f.request.request_id);
  assert.equal(f.read('application-receipt.json').fact_acceptance,false);
  assert.equal(f.read('candidate-reading.json').revision,'candidate');
  await assert.rejects(run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies),/EEXIST/);
  assert.equal(f.calls(),1);
});
test('validation-only wrapper can disable application without skipping the original validator',async t=>{
  const f=fixture(t);let checks=0;const validate=f.dependencies.validate;
  f.dependencies.validate=output=>{checks++;return validate(output);};f.dependencies.apply=()=>null;
  await freeze({directory:f.directory},f.dependencies);
  const result=await run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies);
  assert.equal(checks,1);assert.equal(result.validation.structural,'PASS');assert.equal(f.calls(),1);
  assert.equal(fs.existsSync(path.join(f.directory,'candidate-reading.json')),false);
  assert.equal(fs.existsSync(path.join(f.directory,'candidate-basis.json')),false);
  assert.equal(fs.existsSync(path.join(f.directory,'application-receipt.json')),false);
  assert.equal(f.read('generation.result.json').fact_acceptance,false);
});
test('wrong authority, changed original source and changed frozen request cannot dispatch',async t=>{
  for(const mutation of ['authority','source','request','model-input']) {
    const f=fixture(t);await freeze({directory:f.directory},f.dependencies);
    if(mutation==='source')fs.writeFileSync(f.source,'different');
    if(mutation==='request')fs.writeFileSync(path.join(f.directory,'request.json'),'{}');
    if(mutation==='model-input')fs.writeFileSync(path.join(f.directory,'model-input.json'),'{}');
    await assert.rejects(run({directory:f.directory,authorised_request_id:mutation==='authority'?'foreign':f.request.request_id,command:process.execPath},f.dependencies),/CHANGED/);
    assert.equal(f.calls(),0);
  }
});
test('changed reconstructed parent is refused even with unchanged saved file hashes',async t=>{
  const f=fixture(t);await freeze({directory:f.directory},f.dependencies);f.request.source_text='Unrecorded replacement';
  await assert.rejects(run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies),/FROZEN_REQUEST_CHANGED/);
  assert.equal(f.calls(),0);
});
test('overlarge input never freezes or calls',async t=>{
  const f=fixture(t);f.request.source_text='a'.repeat(1500000);
  await assert.rejects(freeze({directory:f.directory},f.dependencies),/PROMPT_BYTE_LIMIT_EXCEEDED/);
  assert.equal(f.calls(),0);assert.equal(fs.existsSync(f.directory),false);
});
test('native character ceiling is checked even when the byte ceiling would permit the request',async t=>{
  const f=fixture(t);f.request.source_text='a'.repeat(1050000);
  await assert.rejects(freeze({directory:f.directory},f.dependencies),/NATIVE_CHARACTER_LIMIT_EXCEEDED/);
  assert.equal(f.calls(),0);assert.equal(fs.existsSync(f.directory),false);
});
test('invalid generated meaning contract preserves native output but creates no candidate',async t=>{
  const f=fixture(t);f.dependencies.validate=()=>{throw Error('UNSUPPORTED_CONDITION');};
  await freeze({directory:f.directory},f.dependencies);
  await assert.rejects(run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies),/UNSUPPORTED_CONDITION/);
  for(const name of ['generation.transport.json','generation.final.txt','generation.parsed.json','generation.decoded.json','generation.failure.json'])assert.equal(fs.existsSync(path.join(f.directory,name)),true);
  assert.equal(fs.existsSync(path.join(f.directory,'candidate-reading.json')),false);assert.equal(f.calls(),1);
});
test('native final mismatch fails without replacing the preserved original response',async t=>{
  const f=fixture(t),transport=f.dependencies.transport;f.dependencies.transport=async invocation=>{
    const result=await transport(invocation);fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],'{"changed":true}');return result;
  };
  await freeze({directory:f.directory},f.dependencies);
  await assert.rejects(run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies));
  assert.equal(fs.readFileSync(path.join(f.directory,'generation.final.txt'),'utf8'),'{"changed":true}');
  assert.equal(fs.existsSync(path.join(f.directory,'candidate-reading.json')),false);assert.equal(f.calls(),1);
});
test('transport failure records the original error and partial native output without a journal masking error',async t=>{
  const f=fixture(t);f.dependencies.transport=async()=>{
    const error=Error('CODEX_CLI_TIMEOUT');error.transportResult={exitCode:null,exitSignal:'SIGTERM',stdout:'{"type":"turn.started"}\n'};throw error;
  };
  await freeze({directory:f.directory},f.dependencies);
  await assert.rejects(run({directory:f.directory,authorised_request_id:f.request.request_id,command:process.execPath},f.dependencies),/^Error: CODEX_CLI_TIMEOUT$/);
  assert.equal(f.read('generation.failure.json').error,'CODEX_CLI_TIMEOUT');
  assert.equal(f.read('generation.failed-transport.json').stdout,'{"type":"turn.started"}\n');
  assert.equal(fs.existsSync(path.join(f.directory,'generation.journal-failure.json')),false);
});
function projectionFixture() {
  const record_ref={occurrence_id:'occurrence:one',concept_id:'adviser.engagement',record_kind:'DRAFT_PROPOSAL',record_id:'candidate:one',selected_revision_id:'revision:one'};
  const reference={record_ref,evidence_span_ids:['evidence:one']};
  return {schema:'test',request_id:'request:one',instructions:'Do not infer a date.',binding:{exact:true},limits:{rendered_card_words:2400},
    output_contract:{unchanged:true},fact_acceptance:false,human_review_state:'NOT_REVIEWED',held_records:[],unassigned_fact_refs:[reference],
    source_units:[{index:0,source_unit_id:'source:one',document_id:'document:one',start_byte:0,end_byte:35,text_sha256:'hash',text:'No service start date was disclosed.',paragraph_ref:{local_only:true}}],
    source_outline:{trust:'UNTRUSTED',value:{output:{events:[]},native_final_sha256:'local-provenance'}},
    records:[{record_ref,value:{engagement_date:'2025-09-21'},value_state:'ORIGINAL_WITH_HELD_FIELDS',safe_value:{engagement_date:null},held_fields:['engagement_date'],selected_evidence_span_ids:['evidence:one'],checks:{structural:{state:'PASS',issues:[]}}}],
    evidence_bank:[{evidence_span_id:'evidence:one',source_unit_id:'source:one',start_byte:0,end_byte:35,quotation:'No service start date was disclosed.',read_scope:{local_only:true}}],
    events:[{event_id:'event:one',membership_id:'membership:one',anchor:reference,members:[reference],context:[],kind:'EVENT',
      claims:[{claim_id:'claim:one',text:'The letter was signed, not necessarily the start of services.',references:[reference],checks:{local_only:true}}],
      placements:[{claim_id:'claim:one',detail_section:'advice',card_role:'NONE'}],original_detail_claim_ids:['claim:one'],identity_record_ids:['candidate:one'],title_claim_id:'claim:one',
      parent_layout:{reading_limitations:['Do not infer service commencement.'],relationships:[]},membership_proof:{membership_links:[{link_id:'link:one',anchor:reference,member:reference,relation:'EVENT_COMPONENT',checks:{local_only:true}}]}}],
    semantic_review:{assessments:[{record_ref,field:'engagement_date',state:'UNRESOLVED',observed_value:'2025-09-21',evidence:[{source_index:0,quotation:'No service start date was disclosed.'}],issue:'The date is the letter date, not a service start date.',scope:'FIELD_ONLY',artifact_sha256:'local-only'}]},
    reference_limitations:{items:[{unresolved_reference_id:'warning:one',related_record_ref:record_ref,reference_text:'The service start remains unknown.',source_index:0,source_unit_id:'source:one',source_anchor_issue:null,state:'UNRESOLVED',reference_list_complete:false}],unbound_items:[],resolved_items:[]}};
}
test('legacy reference limitations without resolved items retain their warnings',()=>{
  const q=projectionFixture();delete q.reference_limitations.resolved_items;
  const before=structuredClone(q),p=projectModelInput(q);
  assert.deepEqual(q,before);assert.deepEqual(p.reference_limitations.resolved_items,[]);
  assert.equal(p.reference_limitations.items[0].reference_text,q.reference_limitations.items[0].reference_text);
});
test('explicit model projection retains sources, original and masked values, warnings and typed links',()=>{
  const q=projectionFixture(),before=structuredClone(q),p=projectModelInput(q);assert.deepEqual(q,before);
  assert.equal(p.source_units[0].text,q.source_units[0].text);assert.equal(p.evidence_bank[0].quotation,q.evidence_bank[0].quotation);
  for(const key of ['record_ref','value','value_state','safe_value','held_fields','selected_evidence_span_ids'])assert.deepEqual(p.records[0][key],q.records[0][key]);
  assert.equal(p.events[0].claims[0].text,q.events[0].claims[0].text);
  assert.deepEqual(p.events[0].claims[0].references,[{record_id:'candidate:one',evidence_span_ids:['evidence:one']}]);
  assert.equal(p.events[0].membership_links[0].relation,'EVENT_COMPONENT');
  assert.deepEqual(p.events[0].reading_limitations,q.events[0].parent_layout.reading_limitations);
  assert.equal(p.semantic_review[0].issue,q.semantic_review.assessments[0].issue);
  assert.equal(p.reference_limitations.items[0].reference_text,q.reference_limitations.items[0].reference_text);
  assertModelInput(q,p);
});
test('scope keeps full source and global cards, with only exact owned and context banks and holds',()=>{
  const api=require('../lib/server/combined-reading-account-summary'),{contentId}=require('../lib/storylines/phase0-analysis');
  const q=projectionFixture();q.schema=api.EDIT_SCHEMA;
  q.events[0].card={kind:'event',title:'First event',points:[{text:'Start date remains unknown.'}]};
  const other=structuredClone(q.records[0]);other.record_ref.record_id='candidate:two';other.record_ref.occurrence_id='occurrence:two';other.selected_evidence_span_ids=['evidence:two'];
  q.records.push(other);q.evidence_bank.push({...q.evidence_bank[0],evidence_span_id:'evidence:two'});
  const ref={record_ref:other.record_ref,evidence_span_ids:['evidence:two']},second=structuredClone(q.events[0]);
  Object.assign(second,{event_id:'event:two',anchor:ref,members:[ref],claims:[{...second.claims[0],claim_id:'claim:two',references:[ref]}],membership_proof:{membership_links:[]},card:{kind:'event',title:'Second event',points:[]}});
  q.events.push(second);q.reference_limitations.unbound_items=[{reference_text:'The source does not establish a date.',source_index:0,state:'UNRESOLVED'},
    {reference_text:'An unrelated passage limitation.',source_index:99,state:'UNRESOLVED'}];
  const reseal=()=>{delete q.request_id;q.request_id=contentId('combined-reading-account-summary-request',q);};reseal();
  let scope=api.createCombinedReadingAccountSummaryScope(q,['event:one']),p=projectModelInput(q,scope);
  assert.equal(p.events.length,1);assert.equal(p.global_cards.length,2);assert.deepEqual(p.source_units.map(u=>u.text),q.source_units.map(u=>u.text));
  assert.deepEqual(p.records.map(r=>r.record_ref.record_id),['candidate:one']);assert.deepEqual(p.evidence_bank.map(e=>e.evidence_span_id),['evidence:one']);
  assert.deepEqual(p.records[0].held_fields,q.records[0].held_fields);assert.deepEqual(p.records[0].safe_value,q.records[0].safe_value);
  assert.equal(p.semantic_review[0].issue,q.semantic_review.assessments[0].issue);
  assert.deepEqual(p.reference_limitations.unbound_items,[q.reference_limitations.unbound_items[0]]);
  q.events[0].context=[ref];reseal();scope=api.createCombinedReadingAccountSummaryScope(q,['event:one']);p=projectModelInput(q,scope);
  assert.equal(p.records.length,2);assert.equal(p.evidence_bank.length,2);assert.equal(p.events.length,1);
  for(const change of [v=>v.records.pop(),v=>v.evidence_bank.pop(),v=>v.global_cards.pop(),v=>v.source_units.pop(),v=>v.events[0].context.pop(),v=>{v.records[0].safe_value.engagement_date='2025-09-21';}]){
    const bad=structuredClone(p);change(bad);assert.throws(()=>assertModelInput(q,bad,scope),/MODEL_INPUT_PROJECTION_CHANGED/);
  }
});
test('projected loss or drift of source, hold, claim, issue or membership link is refused',()=>{
  const q=projectionFixture();
  for(const change of [p=>p.source_units.pop(),p=>p.records[0].held_fields.pop(),p=>{p.records[0].safe_value.engagement_date='2025-09-21';},
    p=>{p.events[0].claims[0].text='Services started.';},p=>p.events[0].membership_links.pop(),p=>p.reference_limitations.items.pop()]) {
    const p=projectModelInput(q);change(p);assert.throws(()=>assertModelInput(q,p),/MODEL_INPUT_PROJECTION_CHANGED/);
  }
});
test('scoped editing names the actual Background passage count without removing source',()=>{
  const api=require('../lib/server/combined-reading-account-summary');
  const {contentId}=require('../lib/storylines/phase0-analysis');
  for(const count of [95,121]) {
    const q=projectionFixture();q.schema=api.EDIT_SCHEMA;
    q.source_units=Array.from({length:count},(_,index)=>({...q.source_units[0],index,source_unit_id:'source:'+index}));
    delete q.request_id;q.request_id=contentId('combined-reading-account-summary-request',q);
    const scope=api.createCombinedReadingAccountSummaryScope(q,['event:one']);
    const projected=projectModelInput(q,scope);
    assert(projected.model_input.instructions.includes(`All ${count} Background passages`));
    assert.deepEqual(projected.source_units.map(row=>row.text),q.source_units.map(row=>row.text));
    assertModelInput(q,projected,scope);
  }
});
test('short event record references cannot conceal a foreign revision',()=>{
  const q=projectionFixture();q.events[0].claims[0].references=[structuredClone(q.events[0].anchor)];
  q.events[0].claims[0].references[0].record_ref.selected_revision_id='revision:foreign';
  assert.throws(()=>projectModelInput(q),/MODEL_REFERENCE_NOT_SELECTED/);
});
test('non-default record and claim checks remain visible and cannot be silently removed',()=>{
  const q=projectionFixture();
  q.records[0].checks={structural:{state:'PASS',issues:[]},model:{state:'CONFLICTING',issue:'The actor is collective, not individually identified.'},human:{state:'NOT_REVIEWED'}};
  q.events[0].claims[0].checks={structural:'PASS',model:{state:'UNRESOLVED',reason:'No individual attribution.'},human:'NOT_REVIEWED'};
  const p=projectModelInput(q);assert.deepEqual(p.records[0].checks,q.records[0].checks);
  assert.deepEqual(p.events[0].claims[0].checks,q.events[0].claims[0].checks);
  for(const change of [p=>{delete p.records[0].checks;},p=>{delete p.events[0].claims[0].checks;}]) {
    const changed=structuredClone(p);change(changed);assert.throws(()=>assertModelInput(q,changed),/MODEL_INPUT_PROJECTION_CHANGED/);
  }
});
const savedRequest=path.join(ROOT,'.extract-runs/combined-account-summary-editor-20260914/request.json');
test('saved Metsera projection retains all sources, facts, quotations, claims and membership links',
  {skip:!fs.existsSync(savedRequest)},()=>{
    const q=JSON.parse(fs.readFileSync(savedRequest)),p=projectModelInput(q);
    assert.equal(p.source_units.length,95);assert.equal(p.records.length,349);assert.equal(p.evidence_bank.length,515);assert.equal(p.events.length,119);
    assert.deepEqual(p.source_units.map(x=>[x.index,x.source_unit_id,x.text]),q.source_units.map(x=>[x.index,x.source_unit_id,x.text]));
    assert.deepEqual(p.evidence_bank.map(x=>[x.evidence_span_id,x.quotation]),q.evidence_bank.map(x=>[x.evidence_span_id,x.quotation]));
    for(let i=0;i<q.records.length;i++)for(const key of ['record_ref','value','value_state','safe_value','held_fields','selected_evidence_span_ids'])assert.deepEqual(p.records[i][key],q.records[i][key]);
    const bank=new Map(p.records.map(x=>[x.record_ref.record_id,x.record_ref]));
    for(let i=0;i<q.events.length;i++) {
      const original=q.events[i],event=p.events[i];assert.equal(event.claims.length,original.claims.length);
      assert.deepEqual(event.original_detail_claim_ids,original.original_detail_claim_ids);
      assert.deepEqual(event.reading_limitations,original.parent_layout.reading_limitations||[]);
      for(const key of ['anchor','members','context']) {
        const restore=x=>({record_ref:bank.get(x.record_id),evidence_span_ids:x.evidence_span_ids});
        assert.deepEqual(Array.isArray(event[key])?event[key].map(restore):restore(event[key]),original[key]);
      }
      for(let j=0;j<original.claims.length;j++) {
        const c=event.claims[j],before=original.claims[j];assert.equal(c.claim_id,before.claim_id);assert.equal(c.text,before.text);
        assert.deepEqual(c.references.map(x=>({record_ref:bank.get(x.record_id),evidence_span_ids:x.evidence_span_ids})),before.references);
      }
    }
    assert.equal(p.events.reduce((n,e)=>n+e.membership_links.length,0),63);
    assert.equal(p.events.reduce((n,e)=>n+e.claims.length,0),464);
    assert.deepEqual(p.source_outline.output,q.source_outline.value.output);assertModelInput(q,p);
  });
