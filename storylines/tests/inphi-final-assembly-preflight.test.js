'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const preflight=require('../scripts/experiments/inphi-final-assembly-preflight.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

function put(root,file,value){
  const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});
  const bytes=Buffer.from(typeof value==='string'?value:JSON.stringify(value));fs.writeFileSync(target,bytes);
  return {file,sha256:sha(bytes)};
}
function baseManifest(root){
  const requests=Array.from({length:12},(_,index)=>({request_id:`request:${index}`,event_ids:[`event:${index}`]}));
  const preparation={batches:{requests},fact_account:{account_id:'facts',source_account_id:'source'},source_account:{}};
  const preparationPin=put(root,'.extract-runs/batch/preparation.json',preparation);
  const requestPins=Object.fromEntries(requests.map((request,index)=>{const name=`requests/${String(index).padStart(3,'0')}.json`;
    return [name,put(root,`.extract-runs/batch/${name}`,request).sha256];}));
  const receipt={files:{'preparation.json':preparationPin.sha256,...requestPins}};
  const receiptPin=put(root,'.extract-runs/batch/receipt.json',receipt);
  const meetingKindReview=put(root,'.extract-runs/meeting-kind/review.json',{review_id:'fixture'});
  return {schema:preflight.MANIFEST_SCHEMA,preparation:preparationPin,receipt:receiptPin,meeting_kind_review:meetingKindReview,
    batches:requests.map((_,index)=>({index:String(index).padStart(3,'0'),
      directory:`.extract-runs/run-${String(index).padStart(3,'0')}`,files:{}}))};
}
function meetingFixture(suffix='one'){
  const text=`Management meeting source ${suffix}.`,bytes=Buffer.from(text),document_id=`document:${suffix}`;
  const source_unit_id=`source-unit:${suffix}`,evidence_span_id=`evidence-span:${suffix}`;
  const ref={record_id:`candidate:${suffix}`,selected_revision_id:`revision:${suffix}`,occurrence_id:`occurrence:${suffix}`,
    record_kind:'DRAFT_PROPOSAL',concept_id:'meeting.occurrence'};
  const evidence={evidence_span_id,source_unit_id,document_id,start_byte:0,end_byte:bytes.length,quotation:text};
  const factBody={source_account_id:'source',source_binding:{document_id,canonical_sha256:sha(bytes),background_range:{start_byte:0,
    end_byte:bytes.length,text_sha256:sha(bytes),source_unit_ids:[source_unit_id]}},records:[{record_ref:ref,
    selected_evidence_span_ids:[evidence_span_id],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'}}}],evidence_catalog:[evidence]};
  const fact_account={...factBody,account_id:contentId('combined-fact-account',factBody)};
  const eventBody={fact_account_id:fact_account.account_id,events:[{event_id:ref.occurrence_id,anchor:{record_ref:ref,evidence_span_ids:[evidence_span_id]}}]};
  const event_account={...eventBody,event_account_id:contentId('combined-event-account',eventBody)};
  const source_units=[{source_unit_id,document_id,start_byte:0,end_byte:bytes.length,text}];
  const classifications=[{event_id:ref.occurrence_id,record_ref:ref,classification:'NON_BOARD_MEETING',
    evidence:[{evidence_span_id,source_unit_id,quotation:text}],rationale:'The source describes a management meeting.'}];
  const review=require('../lib/server/combined-meeting-kind-review').prepareMeetingKindReview({fact_account,event_account,
    source_units,canonical_bytes:bytes,classifications});
  return {preparation:{fact_account,event_account,source_units},canonical_bytes:bytes,review};
}
function temporary(t){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-final-preflight-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;
}
const usage={input_tokens:10,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:5,reasoning_output_tokens:0};
function transportFor(output){
  const final=JSON.stringify(output);
  return {final,transport:{exitCode:0,exitSignal:null,stderr:'',stdout:[{type:'thread.started',thread_id:'fixture'},
    {type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:final}},
    {type:'turn.completed',usage}].map(JSON.stringify).join('\n')}};
}
function parsedFor(output){return {output,usage:{...usage,cost_usd:null,cost_basis:'NOT_REPORTED_BY_CLI'}};}
function correctionPreparation(root,index){
  const directory=`.extract-runs/correction-${index}`,payload=put(root,`${directory}/selection.json`,{index});
  return put(root,`${directory}/preparation.json`,{files:{'selection.json':payload.sha256}});
}

test('missing batches are reported without writes',t=>{
  const root=temporary(t),manifest=baseManifest(root),before=preflight.inventory(path.join(root,'.extract-runs'));
  const result=preflight.inspectSavedGenerationReviewPairs({root,manifest,validateGeneration:()=>({})});
  assert.equal(result.ready,false);assert.equal(result.completed.length,0);assert.equal(result.missing_batches.length,12);
  assert(result.missing_batches.every(row=>row.missing.length===preflight.REQUIRED_BATCH_FILES.length));
  assert.deepEqual(preflight.inventory(path.join(root,'.extract-runs')),before);assert.equal(result.writes,0);
  assert.equal(result.preservation.scope,'.extract-runs');
});

test('global preservation records unrelated symlinks without following them and detects target changes',t=>{
  const root=temporary(t),manifest=baseManifest(root),link=path.join(root,'.extract-runs/legacy-node-modules');
  fs.symlinkSync('../legacy-a',link);
  const before=preflight.capturePreservation(root,manifest);
  assert.deepEqual(before.files['legacy-node-modules'],{type:'SYMLINK',target_sha256:sha(Buffer.from('../legacy-a'))});
  const result=preflight.inspectSavedGenerationReviewPairs({root,manifest,validateGeneration:()=>({})});
  assert.equal(result.preservation.state,'BYTE_INVENTORIES_UNCHANGED');
  fs.unlinkSync(link);fs.symlinkSync('../legacy-b',link);
  assert.notDeepEqual(preflight.capturePreservation(root,manifest),before);
});

test('a changed pinned batch byte is rejected',t=>{
  const root=temporary(t),manifest=baseManifest(root),row=manifest.batches[0];
  const pin=put(root,path.join(row.directory,'request.json'),{request_id:'changed'});row.files['request.json']='0'.repeat(64);
  assert.notEqual(pin.sha256,row.files['request.json']);
  assert.throws(()=>preflight.inspectSavedGenerationReviewPairs({root,manifest,validateGeneration:()=>({})}),/HASH_MISMATCH/);
});

test('meeting-kind replay rejects a review sealed for a foreign event account',()=>{
  const expected=meetingFixture('expected'),foreign=meetingFixture('foreign');
  assert.throws(()=>preflight.recreateMeetingKindReview({preparation:expected.preparation,review:foreign.review,
    canonical_bytes:expected.canonical_bytes}),/MEETING_KIND_EVENT_MISSING|MEETING_KIND_CHANGED/);
});

test('one complete generation and review pair is verified while later batches remain missing',t=>{
  const root=temporary(t),manifest=baseManifest(root),row=manifest.batches[0],request={request_id:'request:0',event_ids:['event:0']};
  const preparedBytes=Buffer.from(JSON.stringify(request,null,2)+'\n'),preparedFile=path.join(root,'.extract-runs/batch/requests/000.json');
  fs.writeFileSync(preparedFile,preparedBytes);
  const receiptFile=path.join(root,manifest.receipt.file),receipt=JSON.parse(fs.readFileSync(receiptFile));
  receipt.files['requests/000.json']=sha(preparedBytes);const receiptBytes=Buffer.from(JSON.stringify(receipt));
  fs.writeFileSync(receiptFile,receiptBytes);manifest.receipt.sha256=sha(receiptBytes);
  const add=(name,value)=>{const pin=put(root,path.join(row.directory,name),value);row.files[name]=pin.sha256;return pin;};
  const requestPin=add('request.json',request),promptPin=add('generation.prompt.txt','prompt');
  const frozen={request_id:request.request_id,request_sha256:requestPin.sha256,prompt_sha256:promptPin.sha256,
    generation_id:'generation',authorised_calls:1,prior_attempt:null,validation_findings:[],fact_acceptance:false};
  const frozenPin=add('frozen.json',frozen);
  add('generation.reservation.json',{request_id:request.request_id,request_sha256:requestPin.sha256,
    prompt_sha256:promptPin.sha256,frozen_sha256:frozenPin.sha256,generation_id:'generation'});
  const output={request_id:request.request_id,proposed_claims:[{event_id:'event:0'}]};
  const replay=transportFor(output),parsed=parsedFor(output);
  add('generation.transport.json',replay.transport);add('generation.final.txt',replay.final);
  add('generation.parsed.json',parsed);
  const resultPin=add('generation.result.json',{...parsed,request_sha256:requestPin.sha256,generation_id:'generation',validated:output});
  add('source-review.json',{schema:'independent-generated-reading-source-review/1',reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',
    state:'SOURCE_SUPPORT_REVIEWED_NOT_ACCEPTED',request_id:request.request_id,request_file_sha256:requestPin.sha256,
    prepared_request_file_sha256:manifest.receipt&&JSON.parse(fs.readFileSync(path.join(root,manifest.receipt.file))).files['requests/000.json'],
    result_file_sha256:resultPin.sha256,frozen_file_sha256:frozenPin.sha256,event_reviews:[{event_id:'event:0',verdict:'NO_MATERIAL_UNSUPPORTED_MEANING_FOUND'}],
    findings:[],fact_acceptance:false,human_review_state:'NOT_REVIEWED',original_result_modified:false,publication:false});
  const result=preflight.inspectSavedGenerationReviewPairs({root,manifest,validateGeneration:value=>structuredClone(value)});
  assert.equal(result.ready,false);assert.deepEqual(result.completed.map(item=>item.index),['000']);
  assert.equal(result.missing_batches.length,11);
  assert.notEqual(result.completed[0].prepared_request_sha256,result.completed[0].execution_request_sha256);
  assert.equal(result.completed[0].prepared_request_sha256,sha(preparedBytes));
  assert.equal(result.preservation.state,'BYTE_INVENTORIES_UNCHANGED');
});

test('transport and native final bytes must replay to the saved parsed and result values',t=>{
  const root=temporary(t),manifest=baseManifest(root),row=manifest.batches[0],request={request_id:'request:0',event_ids:['event:0']};
  const add=(name,value)=>{const pin=put(root,path.join(row.directory,name),value);row.files[name]=pin.sha256;return pin;};
  const requestPin=add('request.json',request),promptPin=add('generation.prompt.txt','prompt');
  const frozenPin=add('frozen.json',{request_id:request.request_id,request_sha256:requestPin.sha256,prompt_sha256:promptPin.sha256,
    generation_id:'generation',authorised_calls:1,prior_attempt:null,validation_findings:[],fact_acceptance:false});
  add('generation.reservation.json',{request_id:request.request_id,request_sha256:requestPin.sha256,
    prompt_sha256:promptPin.sha256,frozen_sha256:frozenPin.sha256,generation_id:'generation'});
  const savedOutput={request_id:request.request_id,proposed_claims:[{event_id:'event:0'}]},changedOutput={...savedOutput,extra:true};
  const replay=transportFor(changedOutput),parsed=parsedFor(savedOutput);
  add('generation.transport.json',replay.transport);add('generation.final.txt',replay.final);add('generation.parsed.json',parsed);
  const resultPin=add('generation.result.json',{...parsed,request_sha256:requestPin.sha256,generation_id:'generation',validated:savedOutput});
  add('source-review.json',{schema:'independent-generated-reading-source-review/1',reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',
    state:'SOURCE_SUPPORT_REVIEWED_NOT_ACCEPTED',request_id:request.request_id,request_file_sha256:requestPin.sha256,
    prepared_request_file_sha256:JSON.parse(fs.readFileSync(path.join(root,manifest.receipt.file))).files['requests/000.json'],
    result_file_sha256:resultPin.sha256,frozen_file_sha256:frozenPin.sha256,event_reviews:[{event_id:'event:0',verdict:'NO_MATERIAL_UNSUPPORTED_MEANING_FOUND'}],
    findings:[],fact_acceptance:false,human_review_state:'NOT_REVIEWED',original_result_modified:false,publication:false});
  assert.throws(()=>preflight.inspectSavedGenerationReviewPairs({root,manifest,validateGeneration:value=>value}),/GENERATION_BINDING_INVALID/);
});

test('six-correction cold load verifies pins, rebuilds context and does not write',async t=>{
  const root=temporary(t),manifest=baseManifest(root),source='.extract-runs/source';
  put(root,path.join(source,'one.json'),{source:true});
  const sourceInventory=preflight.inventory(path.join(root,source));
  const preparations=[];
  for(let index=0;index<3;index++)preparations.push(correctionPreparation(root,index));
  const selections=[];
  for(let index=0;index<6;index++)selections.push(put(root,`.extract-runs/selection-${index}.json`,
    {selection_id:`selection:${index}`,source_review_id:`review:${index}`}));
  const application={fact_account:{account_id:'facts',source_account_id:'source'},source_account:{source_account_id:'source'}};
  const derivedPin=put(root,'.extract-runs/derived/derived-draft.json',application);
  const receipt={original_source_directory:path.join(root,source),original_files:sourceInventory,
    preparation_pins:preparations.map(row=>({directory:path.dirname(path.join(root,row.file)),sha256:row.sha256})),
    selection_ids:selections.map((_,index)=>`selection:${index}`),analysis_snapshot_id:'snapshot',
    derived_fact_account_id:'facts',derived_source_account_id:'source',files:{'derived-draft.json':derivedPin.sha256}};
  manifest.correction={receipt:put(root,'.extract-runs/derived/receipt.json',receipt),source_directory:source,
    preparations,selections};
  const before=preflight.inventory(path.join(root,'.extract-runs'));
  const result=await preflight.reconstructSixCorrectionColdLoad({root,manifest,reconstruct:async input=>{
    assert.equal(input.selections.length,6);return {context:Object.freeze({}),snapshot:{analysis_snapshot_id:'snapshot'},
      verifyApplication:expected=>structuredClone(expected)};
  }});
  assert.equal(result.fact_account_id,'facts');assert.equal(result.source_file_count,1);assert.equal(result.writes,0);
  assert.equal(result.preservation.state,'BYTE_INVENTORIES_UNCHANGED');
  assert.deepEqual(preflight.inventory(path.join(root,'.extract-runs')),before);
});

test('six-correction cold load rejects empty or duplicate preparation directories',async t=>{
  const root=temporary(t),manifest=baseManifest(root),source='.extract-runs/source';put(root,path.join(source,'one.json'),{source:true});
  const empty=put(root,'.extract-runs/empty/preparation.json',{files:{}});
  const selections=Array.from({length:6},(_,index)=>put(root,`.extract-runs/s${index}.json`,{selection_id:`s:${index}`}));
  const receipt={original_source_directory:path.join(root,source),original_files:preflight.inventory(path.join(root,source)),preparation_pins:[],
    selection_ids:selections.map((_,index)=>`s:${index}`),analysis_snapshot_id:'snapshot',derived_fact_account_id:'facts',
    derived_source_account_id:'source',files:{}};
  manifest.correction={receipt:put(root,'.extract-runs/derived/receipt.json',receipt),source_directory:source,
    preparations:[empty,empty,empty],selections};
  await assert.rejects(()=>preflight.reconstructSixCorrectionColdLoad({root,manifest,reconstruct:async()=>assert.fail()}),/CORRECTION_PREPARATION_INVALID/);
});

test('six-correction cold load rejects repeated non-empty preparation directories',async t=>{
  const root=temporary(t),manifest=baseManifest(root),source='.extract-runs/source';put(root,path.join(source,'one.json'),{source:true});
  const repeated=correctionPreparation(root,0),preparations=[repeated,repeated,repeated];
  const selections=Array.from({length:6},(_,index)=>put(root,`.extract-runs/s${index}.json`,{selection_id:`s:${index}`}));
  const receipt={original_source_directory:path.join(root,source),original_files:preflight.inventory(path.join(root,source)),
    preparation_pins:preparations.map(row=>({directory:path.dirname(path.join(root,row.file)),sha256:row.sha256})),
    selection_ids:selections.map((_,index)=>`s:${index}`),analysis_snapshot_id:'snapshot',derived_fact_account_id:'facts',
    derived_source_account_id:'source',files:{}};
  manifest.correction={receipt:put(root,'.extract-runs/derived/receipt.json',receipt),source_directory:source,preparations,selections};
  await assert.rejects(()=>preflight.reconstructSixCorrectionColdLoad({root,manifest,reconstruct:async()=>assert.fail()}),/CORRECTION_PREPARATION_DIRECTORIES_DUPLICATE/);
});

test('six-correction cold load rejects duplicate preparation content in distinct directories',async t=>{
  const root=temporary(t),manifest=baseManifest(root),source='.extract-runs/source';put(root,path.join(source,'one.json'),{source:true});
  const preparations=[0,1].map(index=>{
    const directory=`.extract-runs/correction-${index}`,payload=put(root,`${directory}/selection.json`,{same:true});
    return put(root,`${directory}/preparation.json`,{files:{'selection.json':payload.sha256}});
  });
  preparations.push(correctionPreparation(root,2));
  const selections=Array.from({length:6},(_,index)=>put(root,`.extract-runs/s${index}.json`,{selection_id:`s:${index}`}));
  const receipt={original_source_directory:path.join(root,source),original_files:preflight.inventory(path.join(root,source)),
    preparation_pins:preparations.map(row=>({directory:path.dirname(path.join(root,row.file)),sha256:row.sha256})),
    selection_ids:selections.map((_,index)=>`s:${index}`),analysis_snapshot_id:'snapshot',derived_fact_account_id:'facts',
    derived_source_account_id:'source',files:{}};
  manifest.correction={receipt:put(root,'.extract-runs/derived/receipt.json',receipt),source_directory:source,preparations,selections};
  await assert.rejects(()=>preflight.reconstructSixCorrectionColdLoad({root,manifest,reconstruct:async()=>assert.fail()}),
    /CORRECTION_PREPARATION_CONTENT_DUPLICATE/);
});

test('six-correction cold load detects writes anywhere in its pinned output scope',async t=>{
  const root=temporary(t),manifest=baseManifest(root),source='.extract-runs/source';put(root,path.join(source,'one.json'),{source:true});
  const preparations=Array.from({length:3},(_,index)=>correctionPreparation(root,index));
  const selections=Array.from({length:6},(_,index)=>put(root,`.extract-runs/selection-${index}.json`,{selection_id:`selection:${index}`,source_review_id:`review:${index}`}));
  const application={fact_account:{account_id:'facts',source_account_id:'source'},source_account:{source_account_id:'source'}};
  const derived=put(root,'.extract-runs/derived/derived-draft.json',application);
  const receipt={original_source_directory:path.join(root,source),original_files:preflight.inventory(path.join(root,source)),
    preparation_pins:preparations.map(row=>({directory:path.dirname(path.join(root,row.file)),sha256:row.sha256})),
    selection_ids:selections.map((_,index)=>`selection:${index}`),analysis_snapshot_id:'snapshot',derived_fact_account_id:'facts',
    derived_source_account_id:'source',files:{'derived-draft.json':derived.sha256}};
  manifest.correction={receipt:put(root,'.extract-runs/derived/receipt.json',receipt),source_directory:source,preparations,selections};
  await assert.rejects(()=>preflight.reconstructSixCorrectionColdLoad({root,manifest,reconstruct:async()=>{
    fs.mkdirSync(path.join(root,'.extract-runs/unrelated-output'),{recursive:true});
    fs.writeFileSync(path.join(root,'.extract-runs/unrelated-output/unexpected.json'),'{}');
    return {context:{},snapshot:{},verifyApplication:value=>value};
  }}),/OUTPUTS_CHANGED_DURING_PREFLIGHT/);
});

test('six-correction cold load rejects a changed selection',async t=>{
  const root=temporary(t),manifest=baseManifest(root),source='.extract-runs/source';
  put(root,path.join(source,'one.json'),{source:true});
  const preparations=Array.from({length:3},(_,index)=>correctionPreparation(root,index));
  const selections=Array.from({length:6},(_,index)=>put(root,`.extract-runs/selection-${index}.json`,
    {selection_id:`selection:${index}`,source_review_id:`review:${index}`}));
  const application={fact_account:{account_id:'facts',source_account_id:'source'},source_account:{source_account_id:'source'}};
  const derived=put(root,'.extract-runs/derived/derived-draft.json',application);
  const receipt={original_source_directory:path.join(root,source),original_files:preflight.inventory(path.join(root,source)),
    preparation_pins:preparations.map(row=>({directory:path.dirname(path.join(root,row.file)),sha256:row.sha256})),
    selection_ids:selections.map((_,index)=>`selection:${index}`),analysis_snapshot_id:'snapshot',derived_fact_account_id:'facts',
    derived_source_account_id:'source',files:{'derived-draft.json':derived.sha256}};
  manifest.correction={receipt:put(root,'.extract-runs/derived/receipt.json',receipt),source_directory:source,preparations,selections};
  fs.writeFileSync(path.join(root,selections[2].file),JSON.stringify({selection_id:'changed'}));
  await assert.rejects(()=>preflight.reconstructSixCorrectionColdLoad({root,manifest,reconstruct:async()=>assert.fail()}),/HASH_MISMATCH/);
});
