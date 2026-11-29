'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {fixture,id}=require('./helpers/combined-event-detail-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {prepare,freeze,reproduce,verifyFreeze,run,convertRecorded,argumentsFrom,SELECTION_FILE,REVIEWED_REUSE_FILE,SEMANTIC_REVIEW_FILE}
  =require('../scripts/experiments/run-metsera-grouping-packet.cjs');

const hash=value=>createHash('sha256').update(value).digest('hex');
function temporary(t) {const root=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-packet-runner-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}

function inputs() {
  const {fact_account,source_account}=fixture();
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const occurrence of source_account.dated_occurrences.slice(1,6))occurrence.timing={state:'EXACT_DATE',label:'2025-09-10',sort_key:'2025-09-10'};
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records) {
    record.evidence_span_ids=fact_account.records.find(row=>row.record_ref.record_id===record.record_id).selected_evidence_span_ids;
  }
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const source_units=fact_account.evidence_catalog.map((row,index)=>({index,source_unit_id:row.source_unit_id,text:row.quotation}));
  return {fact_account,source_account,source_units,record_origins:fact_account.records.map((row,index)=>({record_ref:row.record_ref,
    source_unit_id:source_units[index].source_unit_id})),snapshot:{section_manifest:{structural_groups:[]},unresolved_references:[]},
    source_outline:{events:[]},provenance:{selection_file:'/private/product/'+SELECTION_FILE,selection_sha256:'a'.repeat(64)}};
}

function priorFor(input) {
  const row=input.fact_account.records[0],select={record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids};
  const event_draft={fact_account_id:input.fact_account.account_id,events:[{anchor:select,members:[],context:[],claims:[]}]};
  const prior={event_draft,membership_links:[],assessments:[],meeting_anchors:null};
  prior.event_account=createCombinedEventAccount({fact_account:input.fact_account,source_account:input.source_account,...prior});return prior;
}

function limitations(input) {
  const body={fact_account_id:input.fact_account.account_id,source_account_id:input.fact_account.source_account_id,
    source_binding:input.fact_account.source_binding,items:[],unbound_items:[]};
  return {...body,reference_limitations_id:contentId('combined-reference-limitations',body)};
}

function plan(input) {
  return {plan_id:id('combined-event-grouping-plan',1),packets:[{packet_id:id('combined-grouping-planned-packet',1),
    state:'PREPARED_NOT_AUTHORISED',owned_source_indices:[1,2,3,4,5,6],input:{owned_record_ids:[2,3,4,5,6,7].map(n=>id('candidate',n)),
      context_only_record_ids:[id('candidate',1)]}},{packet_id:id('combined-grouping-planned-packet',2),
    state:'PREPARED_NOT_AUTHORISED',owned_source_indices:[0,1,2,3,4,5,6],input:{owned_record_ids:[1,2,3,4,5,6,7].map(n=>id('candidate',n)),
      context_only_record_ids:[]}},{packet_id:id('combined-grouping-planned-packet',3),state:'PREPARED_NOT_AUTHORISED',
    owned_source_indices:[1,2,3,4,5,6],input:{owned_record_ids:[2,3,4,5,6,7].map(n=>id('candidate',n)),context_only_record_ids:[]}}]};
}

function dependencies(input,observed={}) {
  return {loadInputs:async options=>{observed.selection_file=options.selection_file;return structuredClone(input);},
    planBuilder:value=>{observed.plan_input=value;return plan(value);},limitationsBuilder:limitations};
}

function reusePreparation() {
  return {schema:'metsera-reviewed-grouping-v4-reuse/1',preparation_id:id('metsera-reviewed-grouping-v4-reuse',1),
    event_account:{event_account_id:id('combined-event-account',9)},reused_record_count:5,corrected_context_record_count:1,
    planner_intersection:{original_packet_count:3,packets:[{packet_index:0,reviewed_owned_record_ids:[]},
      {packet_index:1,reviewed_owned_record_ids:[2,3,4,5,6,7].map(n=>id('candidate',n))},
      {packet_index:2,reviewed_owned_record_ids:[2,3,4,5,6,7].map(n=>id('candidate',n))}]}};
}

function reuseFile(root,value=reusePreparation()) {
  const file=path.join(root,REVIEWED_REUSE_FILE);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));return file;
}

function semanticReview(input) {
  const record=input.fact_account.records.find(row=>row.record_ref.record_id===id('candidate',2));
  const evidence=input.fact_account.evidence_catalog.find(row=>row.evidence_span_id===record.selected_evidence_span_ids[0]);
  const unit=input.source_units.find(row=>row.source_unit_id===evidence.source_unit_id);
  const assessment=(field,state)=>{const body={source_account_id:input.fact_account.source_account_id,
    fact_account_id:input.fact_account.account_id,record_ref:structuredClone(record.record_ref),field,state,
    observed_value:structuredClone(record.record.value[field]),
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value),
    evidence:[{source_index:unit.index,source_unit_id:unit.source_unit_id,quotation:evidence.quotation}],
    issue:'The selected field meaning is not established by the source.',scope:'FIELD_ONLY'};
    return {...body,assessment_id:contentId('combined-recorded-semantic-assessment',body)};};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:input.fact_account.account_id,
    source_account_id:input.fact_account.source_account_id,artifact_sha256:'b'.repeat(64),assessments:[
      assessment('source_binding_characterisation','CONFLICTING'),assessment('proposal_date','UNRESOLVED')],
    authorship:{method:'AGENT_AUTHORED',model:null,model_run_id:null},human_review_state:'NOT_REVIEWED',
    fact_acceptance:false,provider_calls:0};
  return {...body,review_id:contentId('combined-semantic-review',body)};
}

function semanticReviewFile(root,input,review=semanticReview(input)) {
  const file=path.join(root,SEMANTIC_REVIEW_FILE),content=Buffer.from(JSON.stringify(review,null,2)+'\n');
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);return {file,content,review};
}

function quote(request,n) {
  const record=request.records.find(row=>row.record_ref.record_id===id('candidate',n));
  const evidence=request.evidence.find(row=>row.evidence_span_id===record.evidence_span_ids[0]);
  return {record_id:record.record_ref.record_id,evidence_span_id:evidence.evidence_span_id,
    source_unit_id:evidence.source_unit_id,quotation:evidence.quotation};
}

function output(request) {
  return {schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:[2,3,4,5,6,7].map(n=>({record_id:id('candidate',n),disposition:n===6?'OWNED':'SEPARATE',
      owner_record_id:n===6?id('candidate',2):null,evidence:(n===6?[6,2]:[n]).map(value=>quote(request,value)),
      rationale:'The exact source supports this proposed grouping.',uncertainty:[]})),context_edges:[],reference_resolutions:[],
    source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
}

function jsonl(value) {return [{type:'thread.started',thread_id:'thread-fixture'},{type:'turn.started'},
  {type:'item.completed',item:{type:'agent_message',text:JSON.stringify(value)}},
  {type:'turn.completed',usage:{input_tokens:40,cached_input_tokens:5,cache_write_input_tokens:0,output_tokens:20,reasoning_output_tokens:4}}]
  .map(JSON.stringify).join('\n');}

function command(root) {const file=path.join(root,'codex-fixture');fs.writeFileSync(file,'fixture',{mode:0o700});return file;}

test('prepare selects one zero-based planner packet with explicit v4 inputs and exact optional prior grouping',async t=>{
  const root=temporary(t),input=inputs(),prior=priorFor(input),priorFile=path.join(root,'.extract-runs/prior/reviewed.json');
  fs.mkdirSync(path.dirname(priorFile),{recursive:true});fs.writeFileSync(priorFile,JSON.stringify(prior));
  const observed={},prepared=await prepare({packet_index:0,prior_grouping_file:path.relative(root,priorFile),root,...dependencies(input,observed)});
  assert.equal(observed.selection_file,SELECTION_FILE);assert.equal(prepared.preparation.packet_index,0);
  assert.equal(prepared.preparation.prior_grouping_provenance.sha256,hash(fs.readFileSync(priorFile)));
  assert.deepEqual(prepared.packet_input.prior_grouping_preparation,prior);
  assert.deepEqual(prepared.request.owned_record_ids,plan(input).packets[0].input.owned_record_ids);
  assert.equal(prepared.packet_input.cases[0].case_id,plan(input).packets[0].packet_id);
  assert.equal(prepared.request.prior_event_account_id,prior.event_account.event_account_id);
  await assert.rejects(prepare({packet_index:3,root,...dependencies(input)}),/PACKET_NOT_PREPARED/);
  const outside=path.join(root,'outside.json');fs.writeFileSync(outside,'{}');
  await assert.rejects(prepare({packet_index:0,prior_grouping_file:outside,root,...dependencies(input)}),/PRIOR_FILE_OUTSIDE/);
});

test('null semantic review preserves the exact default preparation and request',async t=>{
  const root=temporary(t),input=inputs(),defaults=dependencies(input);
  const omitted=await prepare({packet_index:0,root,...defaults});
  const explicit=await prepare({packet_index:0,root,semantic_review_file:null,...dependencies(input)});
  assert.deepEqual(explicit,omitted);assert.equal(Object.hasOwn(omitted.packet_input,'semantic_review'),false);
  assert.equal(Object.hasOwn(omitted.preparation,'semantic_review_provenance'),false);
  assert.equal(Object.hasOwn(omitted,'semantic_review_bytes'),false);
  assert.equal(Object.hasOwn(omitted.request,'semantic_review_binding'),false);
});

test('activity scope defaults preserve exact preparation and explicit scope survives frozen replay',async t=>{
  const root=temporary(t),input=inputs();
  const omitted=await prepare({packet_index:0,root,...dependencies(input)});
  const explicitNull=await prepare({packet_index:0,root,activity_scope:null,...dependencies(input)});
  assert.equal(JSON.stringify(explicitNull),JSON.stringify(omitted));
  assert.equal(Object.hasOwn(omitted.packet_input,'activity_scope'),false);
  const scoped=await freeze({packet_index:0,root,activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY',
    base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(input)});
  const packetFile=path.join(scoped.directory,'packet-input.json'),packet=JSON.parse(fs.readFileSync(packetFile));
  assert.equal(packet.activity_scope,'OCCURRENCES_AND_ONGOING_ACTIVITY');
  const replay=reproduce(scoped.directory);
  assert.equal(replay.packet_input.activity_scope,packet.activity_scope);assert.equal(replay.request.activity_scope,packet.activity_scope);
  assert.deepEqual(replay.request.records,omitted.request.records);
  assert.deepEqual(verifyFreeze(scoped.directory).request,replay.request);
  packet.activity_scope=null;fs.writeFileSync(packetFile,JSON.stringify(packet));
  assert.throws(()=>verifyFreeze(scoped.directory),/FROZEN_INPUT_CHANGED/);
  assert.throws(()=>reproduce(scoped.directory),/REQUEST_NOT_REPRODUCIBLE/);
});

test('invalid activity scope is refused even when every record has already been reviewed',async t=>{
  const root=temporary(t),input=inputs(),reuse=reusePreparation();reuseFile(root,reuse);
  for(const activity_scope of ['',false,{},'ONGOING']) {
    await assert.rejects(prepare({packet_index:2,root,activity_scope,reviewed_reuse_file:REVIEWED_REUSE_FILE,
      ...dependencies(input),reuseBuilder:()=>structuredClone(reuse)}),/ACTIVITY_SCOPE_INVALID|INPUT_INVALID/);
  }
});

test('meeting ownership policy is frozen and replayed only when requested',async t=>{
  const root=temporary(t),input=inputs();
  const policy=require('../lib/storylines/meeting-reference-policy').MEETING_REFERENCE_POLICY;
  const original=await prepare({packet_index:0,root,...dependencies(input)});
  const absent=await prepare({packet_index:0,root,meeting_reference_policy:null,...dependencies(input)});
  assert.deepEqual(absent,original);
  const frozen=await freeze({packet_index:0,root,meeting_reference_policy:policy,
    base_directory:path.join(root,'.extract-runs/policy'),...dependencies(input)});
  const replay=reproduce(frozen.directory);
  assert.equal(replay.packet_input.meeting_reference_policy,policy);
  assert.equal(replay.request.meeting_reference_policy,policy);
  const packetFile=path.join(frozen.directory,'packet-input.json');
  const packet=JSON.parse(fs.readFileSync(packetFile));delete packet.meeting_reference_policy;
  fs.writeFileSync(packetFile,JSON.stringify(packet));
  assert.throws(()=>reproduce(frozen.directory),/REQUEST_NOT_REPRODUCIBLE/);
});

test('verified selected meeting policy is an explicit frozen opt-in, not a new default',async t=>{
  const root=temporary(t),input=JSON.parse(JSON.stringify(inputs()).replaceAll('document:',''));
  input.fact_account.source_account_id=contentId('ordinary-chronological-account',input.source_account);
  delete input.fact_account.account_id;input.fact_account.account_id=contentId('combined-fact-account',input.fact_account);
  const policy=require('../lib/storylines/meeting-reference-policy').VERIFIED_MEETING_REFERENCE_POLICY;
  const frozen=await freeze({packet_index:0,root,meeting_reference_policy:policy,
    base_directory:path.join(root,'.extract-runs/verified-policy'),...dependencies(input)});
  const replay=reproduce(frozen.directory);
  assert.equal(replay.request.meeting_reference_policy,policy);
  assert.deepEqual(verifyFreeze(frozen.directory).request,replay.request);
  await assert.rejects(prepare({packet_index:0,root,meeting_reference_policy:'UNKNOWN',...dependencies(input)}),/MEETING_POLICY_INVALID/);
});

test('freeze binds and reproduces the exact in-scope semantic review bytes',async t=>{
  const root=temporary(t),input=inputs(),saved=semanticReviewFile(root,input),base=path.join(root,'.extract-runs/frozen');
  const prepared=await prepare({packet_index:0,root,semantic_review_file:SEMANTIC_REVIEW_FILE,...dependencies(input)});
  const record=prepared.request.records.find(row=>row.record_ref.record_id===id('candidate',2));
  assert.deepEqual(record.value,input.fact_account.records[1].record.value);
  assert.equal(record.safe_value.source_binding_characterisation,null);assert.equal(record.safe_value.proposal_date,null);
  assert.equal(record.required_unresolved,false);assert.equal(record.safe_value.consideration,input.fact_account.records[1].record.value.consideration);
  assert.deepEqual(prepared.preparation.semantic_review_provenance,{file:SEMANTIC_REVIEW_FILE,sha256:hash(saved.content),
    review_id:saved.review.review_id,fact_account_id:saved.review.fact_account_id,source_account_id:saved.review.source_account_id});
  const frozen=await freeze({packet_index:0,root,semantic_review_file:SEMANTIC_REVIEW_FILE,base_directory:base,
    ...dependencies(input)});
  assert.deepEqual(fs.readFileSync(path.join(frozen.directory,'semantic-review.json')),saved.content);
  const manifest=JSON.parse(fs.readFileSync(path.join(frozen.directory,'frozen.json')));
  assert.equal(manifest.file_hashes['semantic-review.json'],hash(saved.content));
  assert.match(Object.keys(manifest.dependency_hashes).join('\n'),/lib\/server\/combined-semantic-review\.js/);
  const replay=reproduce(frozen.directory);
  assert.deepEqual(replay.packet_input.semantic_review,saved.review);
  assert.deepEqual(replay.request,JSON.parse(fs.readFileSync(path.join(frozen.directory,'request.json'))));
  fs.appendFileSync(path.join(frozen.directory,'semantic-review.json'),' ');
  assert.throws(()=>verifyFreeze(frozen.directory),/FROZEN_INPUT_CHANGED/);
});

test('semantic review path and account identities fail closed before freeze',async t=>{
  const root=temporary(t),input=inputs(),outside=path.join(root,'.extract-runs/other-review.json');
  fs.mkdirSync(path.dirname(outside),{recursive:true});fs.writeFileSync(outside,'{}');
  await assert.rejects(prepare({packet_index:0,root,semantic_review_file:'.extract-runs/other-review.json',
    ...dependencies(input)}),/SEMANTIC_REVIEW_FILE_INVALID/);
  const saved=semanticReviewFile(root,input),mixed=structuredClone(saved.review);
  mixed.source_account_id=id('ordinary-chronological-account',9);const body=structuredClone(mixed);delete body.review_id;
  mixed.review_id=contentId('combined-semantic-review',body);fs.writeFileSync(saved.file,JSON.stringify(mixed));
  await assert.rejects(prepare({packet_index:0,root,semantic_review_file:SEMANTIC_REVIEW_FILE,
    ...dependencies(input)}),/REVIEW_VERSION_MISMATCH/);
});

test('explicit semantic review file requires exact bytes and review identity, and survives unchanged replay',async t=>{
  const root=temporary(t),input=inputs(),review=semanticReview(input),file=path.join(root,'.extract-runs/successor/held.json');
  fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(review));
  const semantic_review_expected={sha256:hash(fs.readFileSync(file)),review_id:review.review_id};
  const options={packet_index:0,root,semantic_review_file:path.relative(root,file),semantic_review_expected,...dependencies(input)};
  const saved=await freeze({...options,base_directory:path.join(root,'.extract-runs/frozen')});
  assert.deepEqual(verifyFreeze(saved.directory).packet_input.semantic_review,review);
  await assert.rejects(prepare({...options,semantic_review_expected:{...semantic_review_expected,sha256:'0'.repeat(64)}}),/SEMANTIC_REVIEW_BINDING_INVALID/);
  await assert.rejects(prepare({...options,semantic_review_expected:{...semantic_review_expected,review_id:id('combined-semantic-review',98)}}),/SEMANTIC_REVIEW_BINDING_INVALID/);
  await assert.rejects(prepare({...options,semantic_review_file:null}),/SEMANTIC_REVIEW_BINDING_INVALID/);
  fs.appendFileSync(file,' ');
  await assert.rejects(prepare(options),/SEMANTIC_REVIEW_BINDING_INVALID/);
});

const savedSuccessorDirectory=path.resolve(__dirname,'../.extract-runs/combined-summer-diligence-repair-20260914');
test('recorded successor freeze preserves selected correction proof, actor hold and exact historical request',{
  skip:!fs.existsSync(path.join(savedSuccessorDirectory,'context-request.json'))
},async t=>{
  const root=temporary(t),read=name=>JSON.parse(fs.readFileSync(path.join(savedSuccessorDirectory,name)));
  const snapshot=read('proposed-snapshot.json'),fact_account=read('proposed-fact-account.json'),source_account=read('proposed-source-account.json');
  const request=read('context-request.json'),prior=read('proposed-grouping-parent.json'),semantic=read('proposed-semantic-review.json');
  const product=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913');
  const parentFile=path.join(product,SELECTION_FILE),parentSelection=JSON.parse(fs.readFileSync(parentFile));
  const store=require('../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true});
  const source_units=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.extract-runs/combined-account-summary-baseline-20260914/source-units.json')));
  const values={parent_selection:parentSelection,parent_snapshot:store.getSnapshot(parentSelection.snapshot_id),snapshot,selections:read('proposed-selections.json')};
  const successor_selection={};
  for(const [key,value]of Object.entries(values)) {
    const file=path.join(root,'.extract-runs/proposed/'+key+'.json');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,JSON.stringify(value));
    successor_selection[key]={file:path.relative(root,file),sha256:hash(fs.readFileSync(file))};
  }
  const priorFile=path.join(root,'.extract-runs/prior.json'),semanticFile=path.join(root,'.extract-runs/semantic.json');
  fs.writeFileSync(priorFile,JSON.stringify(prior));fs.writeFileSync(semanticFile,JSON.stringify(semantic));
  const input={fact_account,source_account,source_units,snapshot,provenance:{parent_selection_file:parentFile}};
  const options={root,packet_index:0,prior_grouping_file:path.relative(root,priorFile),successor_selection,
    semantic_review_file:path.relative(root,semanticFile),semantic_review_expected:{sha256:hash(fs.readFileSync(semanticFile)),review_id:semantic.review_id},
    activity_scope:request.activity_scope,loadInputs:async()=>structuredClone(input),limitationsBuilder:()=>read('proposed-reference-limitations.json'),
    planBuilder:()=>({plan_id:'explicit-source11',packets:[{packet_id:request.cases[0].case_id,state:'PREPARED_NOT_AUTHORISED',
      owned_source_indices:[11],input:{owned_record_ids:request.owned_record_ids,context_only_record_ids:request.context_record_ids}}]})};
  const frozen=await freeze({...options,base_directory:path.join(root,'.extract-runs/frozen')});
  const verified=verifyFreeze(frozen.directory);
  assert.deepEqual(verified.request,request);
  assert.equal(verified.request.records.find(row=>row.record_ref.record_id===request.owned_record_ids[0]).safe_value.actors,null);
  assert.equal(verified.frozen.selection_file,successor_selection.selections.file);
  assert.equal(verified.frozen.successor_selection_provenance.successor_snapshot_id,snapshot.analysis_snapshot_id);
  assert.equal(verified.frozen.successor_selection_provenance.parent_snapshot_id,parentSelection.snapshot_id);
  const wrong={...options,successor_selection:structuredClone(options.successor_selection)};
  wrong.successor_selection.snapshot.sha256='0'.repeat(64);
  await assert.rejects(prepare(wrong),/SELECTION_PROOF_CHANGED/);
  const changedInput=structuredClone(input);changedInput.fact_account.records[0].record.value={wrong:true};
  await assert.rejects(prepare({...options,loadInputs:async()=>changedInput}),/SELECTED_FACT_CHANGED/);
  fs.appendFileSync(path.join(frozen.directory,'selection-selections.json'),' ');
  assert.throws(()=>verifyFreeze(frozen.directory),/FROZEN_INPUT_CHANGED/);
});

test('verified reuse filters six reviewed packet-one records and keeps them as read-only context',async t=>{
  const root=temporary(t),input=inputs(),reuse=reusePreparation();reuseFile(root,reuse);
  const prepared=await prepare({packet_index:1,reviewed_reuse_file:REVIEWED_REUSE_FILE,root,...dependencies(input),
    reuseBuilder:()=>structuredClone(reuse)});
  assert.equal(prepared.state,'PREPARED_NO_CALL');
  assert.deepEqual(prepared.request.owned_record_ids,[id('candidate',1)]);
  assert.deepEqual(prepared.preparation.filtered_reviewed_record_ids,[2,3,4,5,6,7].map(n=>id('candidate',n)));
  assert.deepEqual(prepared.request.context_record_ids.sort(),[2,3,4,5,6,7].map(n=>id('candidate',n)).sort());
  assert.equal(prepared.preparation.reviewed_reuse_provenance.sha256,hash(fs.readFileSync(path.join(root,REVIEWED_REUSE_FILE))));
  const frozen=await freeze({packet_index:1,reviewed_reuse_file:REVIEWED_REUSE_FILE,root,
    base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(input),reuseBuilder:()=>structuredClone(reuse)});
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(frozen.directory,'reviewed-reuse.json'))),reuse);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(frozen.directory,'preparation.json'))).selected_case.record_ids,[id('candidate',1)]);
});

test('verified reuse returns no-call state for fully reviewed packet two',async t=>{
  const root=temporary(t),input=inputs(),reuse=reusePreparation();reuseFile(root,reuse);
  const prepared=await freeze({packet_index:2,reviewed_reuse_file:REVIEWED_REUSE_FILE,root,
    base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(input),reuseBuilder:()=>structuredClone(reuse)});
  assert.equal(prepared.state,'ALREADY_REVIEWED_NO_CALL');assert.equal(prepared.provider_calls,0);
  assert.equal(Object.hasOwn(prepared,'request'),false);assert.equal(fs.existsSync(path.join(root,'.extract-runs/frozen')),false);
});

test('reviewed exclusions are accepted only from exact helper output',async t=>{
  const root=temporary(t),input=inputs(),reuse=reusePreparation(),changed=structuredClone(reuse);
  changed.planner_intersection.packets[1].reviewed_owned_record_ids.pop();reuseFile(root,changed);
  await assert.rejects(prepare({packet_index:1,reviewed_reuse_file:REVIEWED_REUSE_FILE,root,...dependencies(input),
    reuseBuilder:()=>structuredClone(reuse)}),/REVIEWED_REUSE_CHANGED/);
  await assert.rejects(prepare({packet_index:1,reviewed_reuse_file:'.extract-runs/other.json',root,...dependencies(input),
    reuseBuilder:()=>structuredClone(reuse)}),/REVIEWED_REUSE_FILE_INVALID/);
});

test('freeze uses a request-addressed immutable directory and keeps evaluation text out of the model request',async t=>{
  const root=temporary(t),base=path.join(root,'.extract-runs/frozen'),expectation='Seven NDA signings remain separate.';
  const frozen=await freeze({packet_index:0,expectations:[expectation],root,base_directory:base,now:()=> '2026-09-13T00:00:00.000Z',...dependencies(inputs())});
  assert.equal(path.basename(frozen.directory),frozen.request_id);assert.equal(frozen.provider_calls,0);
  const evaluation=JSON.parse(fs.readFileSync(path.join(frozen.directory,'evaluation.json')));
  assert.equal(evaluation.sent_to_model,false);assert.deepEqual(evaluation.expectations,[expectation]);
  assert.equal(fs.readFileSync(path.join(frozen.directory,'model-request.json'),'utf8').includes(expectation),false);
  for(const name of ['fact-account.json','source-account.json','source-units.json','packet-input.json','reference-limitations.json',
    'prior-grouping.json','reviewed-reuse.json','preparation.json','request.json','model-request.json','reference-binding.json','evaluation.json','frozen.json']) {
    assert.equal(fs.lstatSync(path.join(frozen.directory,name)).isFile(),true);
  }
  assert.equal(fs.existsSync(path.join(frozen.directory,'semantic-review.json')),false);
  await assert.rejects(freeze({packet_index:0,root,base_directory:base,...dependencies(inputs())}),/ALREADY_FROZEN/);
});

test('run reproduces the frozen request before transport and refuses a rehashed contradictory input',async t=>{
  const root=temporary(t),frozen=await freeze({packet_index:0,root,base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(inputs())});
  const packetFile=path.join(frozen.directory,'packet-input.json'),packet=JSON.parse(fs.readFileSync(packetFile));packet.context_record_ids=[];
  fs.writeFileSync(packetFile,JSON.stringify(packet));
  const frozenFile=path.join(frozen.directory,'frozen.json'),manifest=JSON.parse(fs.readFileSync(frozenFile));
  manifest.file_hashes['packet-input.json']=hash(fs.readFileSync(packetFile));fs.writeFileSync(frozenFile,JSON.stringify(manifest));
  let calls=0;
  await assert.rejects(run({directory:frozen.directory,command:command(root),transport:async()=>{calls++;}}),/REQUEST_NOT_REPRODUCIBLE/);
  assert.equal(calls,0);assert.equal(fs.existsSync(path.join(frozen.directory,'reservation.json')),false);
});

test('explicit Sol high profile is frozen and used while historical defaults remain unchanged',async t=>{
  const root=temporary(t),input=inputs();
  const legacy=await freeze({packet_index:0,root,base_directory:path.join(root,'.extract-runs/legacy'),...dependencies(input)});
  const original=verifyFreeze(legacy.directory).frozen;
  assert.equal(original.settings.model,'gpt-6-astra');assert.equal(original.settings.reasoning,'medium');
  assert.equal(Object.hasOwn(original,'provider_profile'),false);
  const frozen=await freeze({packet_index:0,root,provider_profile:'SOL_HIGH',
    base_directory:path.join(root,'.extract-runs/sol'),...dependencies(input)});
  const checked=verifyFreeze(frozen.directory);
  assert.equal(checked.frozen.provider_profile,'SOL_HIGH');
  assert.deepEqual(checked.frozen.settings,{...original.settings,model:'gpt-5.6-sol',reasoning:'high'});
  assert.deepEqual(checked.request,verifyFreeze(legacy.directory).request);
  const response=output(checked.request);let calls=0;
  await run({directory:frozen.directory,command:command(root),transport:async invocation=>{
    calls++;assert.equal(invocation.args[invocation.args.indexOf('--model')+1],'gpt-5.6-sol');
    assert(invocation.args.includes('model_reasoning_effort="high"'));
    fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],JSON.stringify(response));
    return {exitCode:0,exitSignal:null,stdout:jsonl(response),stderr:''};
  }});
  const invocation=JSON.parse(fs.readFileSync(path.join(frozen.directory,'invocation.json')));
  assert.deepEqual(invocation.settings,checked.frozen.settings);assert.equal(calls,1);
  assert.equal(verifyFreeze(legacy.directory,{require_current_code:false}).frozen.settings.model,'gpt-6-astra');
  const file=path.join(frozen.directory,'frozen.json'),changed=structuredClone(checked.frozen);
  changed.settings.model='gpt-6-astra';fs.writeFileSync(file,JSON.stringify(changed));
  assert.throws(()=>verifyFreeze(frozen.directory,{require_current_code:false}),/FROZEN_CODE_CHANGED/);
});

test('unsupported grouping provider profiles fail before creating files or reserving calls',async t=>{
  const root=temporary(t),base=path.join(root,'.extract-runs/invalid');
  for(const provider_profile of ['','SOL_MEDIUM','gpt-5.6-sol',{},false]) {
    await assert.rejects(freeze({packet_index:0,root,provider_profile,base_directory:base,...dependencies(inputs())}),/PROVIDER_PROFILE_INVALID/);
  }
  assert.equal(fs.existsSync(base),false);
});

test('one reserved call preserves raw transport, final response, usage and validated draft without assembly',async t=>{
  const root=temporary(t),frozen=await freeze({packet_index:0,root,base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(inputs())});
  const request=JSON.parse(fs.readFileSync(path.join(frozen.directory,'request.json'))),response=output(request);let calls=0;
  const result=await run({directory:frozen.directory,command:command(root),now:()=> '2026-09-13T00:00:00.000Z',transport:async invocation=>{
    calls++;const finalFile=invocation.args[invocation.args.indexOf('--output-last-message')+1];fs.writeFileSync(finalFile,JSON.stringify(response));
    return {exitCode:0,exitSignal:null,stdout:jsonl(response),stderr:'raw warning'};}});
  assert.equal(calls,1);assert.equal(result.state,'FORMAT_VALID_SOURCE_REVIEW_REQUIRED');assert.equal(result.output_assembly,'NOT_RUN');
  assert.deepEqual(result.usage,{input_tokens:40,cached_input_tokens:5,cache_write_input_tokens:0,output_tokens:20,
    reasoning_output_tokens:4,cost_usd:null,cost_basis:'NOT_REPORTED_BY_CLI'});
  assert.equal(JSON.parse(fs.readFileSync(path.join(frozen.directory,'transport.json'))).stderr,'raw warning');
  assert.equal(fs.readFileSync(path.join(frozen.directory,'final.txt'),'utf8'),JSON.stringify(response));
  assert.equal(JSON.parse(fs.readFileSync(path.join(frozen.directory,'reservation.json'))).request_retries,0);
  await assert.rejects(run({directory:frozen.directory,command:command(root),transport:async()=>{calls++;}}),/CALL_ALREADY_RESERVED/);
  assert.equal(calls,1);
});

test('a strict recorded format conversion preserves the original validation failure and separate proof',async t=>{
  const root=temporary(t),frozen=await freeze({packet_index:0,root,base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(inputs())});
  const request=JSON.parse(fs.readFileSync(path.join(frozen.directory,'request.json'))),response=output(request);
  const context=response.decisions.find(row=>row.record_id===id('candidate',7)),anchor=response.decisions.find(row=>row.record_id===id('candidate',2));
  context.disposition='CONTEXT';context.owner_record_id=null;context.evidence=[quote(request,7),quote(request,2)];
  response.context_edges=[{event_anchor_record_id:anchor.record_id,context_record_id:context.record_id,
    evidence:[quote(request,7),quote(request,2)],rationale:'The exact source supports the contextual relation.'}];
  const result=await run({directory:frozen.directory,command:command(root),transport:async invocation=>{
    fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],JSON.stringify(response));
    return {exitCode:0,exitSignal:null,stdout:jsonl(response),stderr:''};
  }});
  assert.equal(result.state,'FORMAT_VALID_AFTER_CONVERSION_SOURCE_REVIEW_REQUIRED');
  assert.match(JSON.parse(fs.readFileSync(path.join(frozen.directory,'original-validation-failure.json'))).error_message,/EVIDENCE_INVALID/);
  assert.equal(fs.existsSync(path.join(frozen.directory,'validation.json')),false);
  const converted=JSON.parse(fs.readFileSync(path.join(frozen.directory,'converted-output.json')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(frozen.directory,'decoded-output.json'))),response);
  assert.deepEqual(converted.decisions.find(row=>row.record_id===context.record_id).evidence,[quote(request,7)]);
  const receipt=JSON.parse(fs.readFileSync(path.join(frozen.directory,'conversion-receipt.json')));
  assert.equal(receipt.changes[0].operation,'REMOVE_DUPLICATE_EDGE_CITATION');
  assert.equal(receipt.selected_fact_mutations,0);assert.equal(receipt.source_semantics,'NOT_CHECKED');
  assert.equal(JSON.parse(fs.readFileSync(path.join(frozen.directory,'converted-validation.json'))).validation_id,result.validation_id);
  assert.equal(result.conversion_id,receipt.conversion_id);assert.equal(result.output_assembly,'NOT_RUN');
});

test('a saved validation failure converts without another provider call',async t=>{
  const root=temporary(t),frozen=await freeze({packet_index:0,root,base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(inputs())});
  const request=JSON.parse(fs.readFileSync(path.join(frozen.directory,'request.json'))),response=output(request);
  const context=response.decisions.find(row=>row.record_id===id('candidate',7)),anchor=response.decisions.find(row=>row.record_id===id('candidate',2));
  context.disposition='CONTEXT';context.owner_record_id=null;context.evidence=[quote(request,7),quote(request,2)];
  response.context_edges=[{event_anchor_record_id:anchor.record_id,context_record_id:context.record_id,
    evidence:[quote(request,7),quote(request,2)],rationale:'The exact source supports the contextual relation.'}];
  let calls=0;
  await assert.rejects(run({directory:frozen.directory,command:command(root),converter:()=>{throw Error('STOP_AFTER_ORIGINAL_FAILURE');},
    transport:async invocation=>{calls++;fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],JSON.stringify(response));
      return {exitCode:0,exitSignal:null,stdout:jsonl(response),stderr:''};}}),/STOP_AFTER_ORIGINAL_FAILURE/);
  const recordedTransport=fs.readFileSync(path.join(frozen.directory,'transport.json'));
  const result=convertRecorded({directory:frozen.directory});
  assert.equal(calls,1);assert.equal(result.additional_provider_calls,0);assert.equal(result.provider_calls,1);
  assert.equal(result.state,'FORMAT_VALID_AFTER_CONVERSION_SOURCE_REVIEW_REQUIRED');
  assert.deepEqual(fs.readFileSync(path.join(frozen.directory,'transport.json')),recordedTransport);
  assert.equal(JSON.parse(fs.readFileSync(path.join(frozen.directory,'failure.json'))).phase,'VALIDATE');
  assert.equal(JSON.parse(fs.readFileSync(path.join(frozen.directory,'original-validation-failure.json'))).error_message,
    'COMBINED_GROUPING_PACKET_EVIDENCE_INVALID');
  assert.throws(()=>convertRecorded({directory:frozen.directory}),/RECORDED_CONVERSION_ALREADY_COMPLETED/);
});

test('a failed reserved call preserves its raw partial result and cannot retry',async t=>{
  const root=temporary(t),frozen=await freeze({packet_index:0,root,base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(inputs())});let calls=0;
  const error=Error('transport stopped');error.transportResult={exitCode:null,exitSignal:'SIGTERM',stdout:'partial-jsonl',stderr:'raw failure'};
  await assert.rejects(run({directory:frozen.directory,command:command(root),transport:async()=>{calls++;throw error;}}),/transport stopped/);
  assert.equal(calls,1);assert.equal(JSON.parse(fs.readFileSync(path.join(frozen.directory,'failed-transport.json'))).stdout,'partial-jsonl');
  assert.equal(JSON.parse(fs.readFileSync(path.join(frozen.directory,'failure.json'))).phase,'TRANSPORT');
  await assert.rejects(run({directory:frozen.directory,command:command(root),transport:async()=>{calls++;}}),/CALL_ALREADY_RESERVED/);
  assert.equal(calls,1);
});

test('transport sends the exact verified model input without a later disk read',async t=>{
  const root=temporary(t),frozen=await freeze({packet_index:0,root,base_directory:path.join(root,'.extract-runs/frozen'),...dependencies(inputs())});
  const modelFile=path.join(frozen.directory,'model-request.json'),original=fs.readFileSync(modelFile),
    request=JSON.parse(fs.readFileSync(path.join(frozen.directory,'request.json'))),response=output(request);
  const readFile=fs.readFileSync;let modelReads=0;
  fs.readFileSync=function(file,...args) {
    if(file===modelFile&&++modelReads>2)return Buffer.from('{"changed_after_verification":true}');
    return readFile.call(this,file,...args);
  };
  try {
    await run({directory:frozen.directory,command:command(root),transport:async invocation=>{
      assert.equal(hash(invocation.stdin),hash(original));
      const finalFile=invocation.args[invocation.args.indexOf('--output-last-message')+1];
      fs.writeFileSync(finalFile,JSON.stringify(response));
      return {exitCode:0,exitSignal:null,stdout:jsonl(response),stderr:''};
    }});
    assert.equal(modelReads,2);
  } finally {fs.readFileSync=readFile;}
});

test('CLI arguments accept only canonical packet indices and exact request identifiers',()=>{
  assert.deepEqual(argumentsFrom(['freeze','0']),{command:'freeze',packet_index:0,prior_grouping_file:null,reviewed_reuse_file:null});
  assert.deepEqual(argumentsFrom(['freeze','12','.extract-runs/prior.json']),{command:'freeze',packet_index:12,
    prior_grouping_file:'.extract-runs/prior.json',reviewed_reuse_file:null});
  assert.deepEqual(argumentsFrom(['freeze','1','--reviewed-reuse',REVIEWED_REUSE_FILE]),{command:'freeze',packet_index:1,
    prior_grouping_file:null,reviewed_reuse_file:REVIEWED_REUSE_FILE});
  assert.deepEqual(argumentsFrom(['freeze','1','.extract-runs/prior.json','--reviewed-reuse',REVIEWED_REUSE_FILE]),{
    command:'freeze',packet_index:1,prior_grouping_file:'.extract-runs/prior.json',reviewed_reuse_file:REVIEWED_REUSE_FILE});
  const request=id('combined-event-grouping-request',1);
  assert.deepEqual(argumentsFrom(['run',request]),{command:'run',request_id:request});
  assert.deepEqual(argumentsFrom(['convert-recorded',request]),{command:'convert-recorded',request_id:request});
  for(const values of [[],['freeze','01'],['freeze','-1'],['freeze','1.2'],['freeze'],['freeze','1','--reviewed-reuse'],
    ['freeze','1','--reviewed-reuse','.extract-runs/other.json'],['freeze','1','--bad',REVIEWED_REUSE_FILE],['run','bad'],
    ['convert-recorded','bad'],['convert-recorded',request,'extra'],['run',request,'extra']]) {
    assert.throws(()=>argumentsFrom(values),/ARGUMENT_INVALID/);
  }
});
