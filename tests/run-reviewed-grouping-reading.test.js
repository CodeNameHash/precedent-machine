'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto');
const {prepare,preparationPath,assertPreparedBasis,verifyBatch,recordedGeneration,assemblePrepared}=require('../scripts/experiments/run-reviewed-grouping-reading.cjs');
const {freezeRequest}=require('../scripts/experiments/run-combined-reading-generation.cjs');
const {saveExclusive}=require('../scripts/experiments/run-metsera-output-pilot.cjs');
const requestId='combined-event-grouping-request:'+'a'.repeat(64);
function fixture(){
  const preparation={preparation_id:'prepared',event_account:{event_account_id:'events-current',events:[{event_id:'event-a'},{event_id:'event-b'}]},meeting_anchors:{anchors:[]}};
  const binding={fact_account_id:'facts-current',source_account_id:'sources-current',event_account_id:'events-current',source_binding:{canonical_sha256:'source-hash'}};
  const requests=['event-a','event-b'].map((id,index)=>({request_id:'reading-'+index,event_ids:[id],binding,events:[{event_id:id}],records:[],evidence_bank:[],source_units:[]}));
  const coverage={disposition_coverage:'COMPLETE',counts:{PENDING:0,UNRESOLVED_HELD:1},supersession_history:Array(9).fill({}),
    packet_steps:[{packet_index:27},{packet_index:0}],recorded_output_and_source_review_replay:'PASS',preparation_id:'prepared',...binding};
  const prepared={grouping_preparation_id:'prepared',batches:{batch_plan_id:'batch-plan',blocked:[],requests,...binding}};
  const basis={preparation,sha256:'file-hash',packet_input:{fact_account:{account_id:'facts-current'},source_account:{id:'sources-current'},
    reference_limitations:{id:'current-limitations'},semantic_review:{id:'current-semantic'}}};
  return {preparation,coverage,prepared,basis};
}
function dependencies(f){return {readBasis:()=>structuredClone(f.basis),audit:async()=>structuredClone(f.coverage),prepareReviewed:()=>structuredClone(f.prepared)};}

test('direct runner requires one explicit recorded preparation and has no default account fallback',async()=>{
  for(const input of [{},{request_id:'old'},{preparation_file:'../old.json'},
    {preparation_file:'old',request_id:requestId}])assert.throws(()=>preparationPath(input),/EXPLICIT|INVALID/);
  let calls=0;await assert.rejects(prepare({}, {audit(){calls++;},prepareReviewed(){calls++;}}));assert.equal(calls,0);
  assert.equal(path.basename(preparationPath({request_id:requestId}).file),'reviewed-preparation.json');
});
test('preparation retains only the audited repaired account, current semantic checks and exact batches',async()=>{
  const f=fixture(),before=structuredClone(f),result=await prepare({request_id:requestId},dependencies(f));
  assert.equal(result.binding.event_account_id,'events-current');assert.equal(result.requests.length,2);
  assert.deepEqual(result.packet_input,f.basis.packet_input);assert.equal(result.coverage.counts.UNRESOLVED_HELD,1);
  assert.equal(result.provider_calls,0);assert.deepEqual(f,before);
});
test('incomplete grouping, missing repair, old account substitution and omitted batch events are refused',()=>{
  const cases=[f=>{f.coverage.counts.PENDING=1;},f=>{f.coverage.supersession_history=[];},
    f=>{f.coverage.packet_steps=[{packet_index:15}];},f=>{f.prepared.batches.event_account_id='authored-117';},
    f=>{f.prepared.batches.requests[0].binding.event_account_id='authored-117';},
    f=>{f.prepared.batches.requests.pop();},f=>{f.prepared.batches.requests[1].event_ids=['event-a'];},
    f=>{f.prepared.batches.blocked=[{event_id:'event-a'}];}];
  for(const change of cases){const f=fixture();change(f);assert.throws(()=>assertPreparedBasis(f),/GROUPING_NOT_COMPLETE|ACCOUNT_CHANGED|COVERAGE_CHANGED|BATCH_BLOCKED/);}
});
test('changed preparation between audit and request preparation is refused',async()=>{
  const f=fixture(),deps=dependencies(f);let reads=0;
  deps.readBasis=()=>{const value=structuredClone(f.basis);if(reads++)value.sha256='changed';return value;};
  await assert.rejects(prepare({request_id:requestId},deps),/PREPARATION_CHANGED/);
});
test('frozen batches are exact direct request copies; edited preparation binding or request cannot enter execution',async t=>{
  const f=fixture(),prepared=await prepare({request_id:requestId},dependencies(f));
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'direct-reading-test-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const directory=path.join(temp,'batch'),request=prepared.requests[0],binding={...prepared.binding,batch_index:0,batch_request_id:request.request_id};
  freezeRequest({directory,request,selection:binding,pack_references:false});
  saveExclusive(path.join(directory,'reviewed-grouping-binding.json'),binding);
  assert.equal(verifyBatch(directory,prepared).request.request_id,request.request_id);
  const wrong=structuredClone(prepared);wrong.binding.event_account_id='authored-117';assert.throws(()=>verifyBatch(directory,wrong),/BATCH_BINDING_CHANGED/);
  wrong.binding=prepared.binding;wrong.requests[0].events[0].event_id='outside';assert.throws(()=>verifyBatch(directory,wrong),/BATCH_BINDING_CHANGED/);
});
test('final assembly receives the reviewed account and retains held coverage; no partial or duplicate batch set is allowed',async()=>{
  const f=fixture(),prepared=await prepare({request_id:requestId},dependencies(f));
  const generations=prepared.requests.map((request,batch_index)=>({request,batch_index,output:{batch_index}}));
  let called=0;
  const assemble=input=>{called++;assert.deepEqual(input.event_account,f.preparation.event_account);
    assert.deepEqual(input.fact_account,f.basis.packet_input.fact_account);assert.deepEqual(input.reference_limitations,f.basis.packet_input.reference_limitations);
    assert.deepEqual(input.semantic_review,f.basis.packet_input.semantic_review);
    return {event_account:{event_account_id:'generated'},source_index:{},layout:{}};};
  const result=assemblePrepared({prepared,generations},assemble);assert.equal(called,1);
  assert.equal(result.source_semantic_review,'NOT_PERFORMED_BY_ASSEMBLY');assert.equal(result.fact_acceptance,false);
  assert.equal(result.basis.event_account.event_account_id,'generated');assert.equal(result.basis.reviewed_grouping_binding.event_account_id,'events-current');
  assert.equal(result.coverage.counts.UNRESOLVED_HELD,1);
  const reversed=generations.toReversed();
  assert.equal(assemblePrepared({prepared,generations:reversed},assemble).basis.event_account.event_account_id,'generated');
  for(const rows of [generations.slice(0,1),[generations[0],generations[0]]])assert.throws(()=>assemblePrepared({prepared,generations:rows},assemble),/COVERAGE_INCOMPLETE/);
  const changed=structuredClone(generations);changed[0].request.binding.event_account_id='authored-117';
  assert.throws(()=>assemblePrepared({prepared,generations:changed},assemble),/OUTPUT_REQUEST_CHANGED/);assert.equal(called,2);
});

const priorGeneration=path.join(__dirname,'../.extract-runs/combined-reading-closing-actions-20260914-verified-context');
test('recorded batch output is replayed from the native response, not trusted from a result JSON',{
  skip:fs.existsSync(path.join(priorGeneration,'generation.result.json'))?false:'Private recorded generation is not present.'
},t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'direct-reading-replay-test-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const names=['request.json','frozen.json','generation.reservation.json','model-request.json','model-reference-binding.json',
    'model-validation-findings.json','generation.prompt.txt','generation.transport.json','generation.final.txt',
    'generation.parsed.json','generation.decoded.json','generation.result.json'];
  for(const name of names)fs.copyFileSync(path.join(priorGeneration,name),path.join(directory,name));
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
  const write=(name,value)=>fs.writeFileSync(path.join(directory,name),JSON.stringify(value));
  const request=read('request.json'),prepared={binding:{test_fixture:'native-output-replay-only'},requests:[request]};
  const binding={...prepared.binding,batch_index:0,batch_request_id:request.request_id},frozen=read('frozen.json');
  frozen.selection=binding;write('frozen.json',frozen);write('reviewed-grouping-binding.json',binding);
  const reservation=read('generation.reservation.json');
  reservation.frozen_sha256=createHash('sha256').update(fs.readFileSync(path.join(directory,'frozen.json'))).digest('hex');
  write('generation.reservation.json',reservation);
  const original=read('generation.result.json');
  assert.deepEqual(recordedGeneration(directory,prepared).output,original.output);
  const changed=structuredClone(original);changed.output.proposed_claims[0].title.text='Invented replacement';write('generation.result.json',changed);
  assert.throws(()=>recordedGeneration(directory,prepared),/RECORDED_OUTPUT_CHANGED/);write('generation.result.json',original);
  const decoded=read('generation.decoded.json');decoded.output.proposed_claims[0].title.text='Invented replacement';write('generation.decoded.json',decoded);
  assert.throws(()=>recordedGeneration(directory,prepared),/RECORDED_OUTPUT_CHANGED/);
});

const base=path.join(__dirname,'../.extract-runs/metsera-grouping-packets-20260913');
const completed=fs.existsSync(base)?fs.readdirSync(base).map(name=>path.join(base,name)).find(directory=>
  fs.existsSync(path.join(directory,'superseded-decisions.json'))&&fs.existsSync(path.join(directory,'reviewed-preparation.json'))):null;
test('actual final repair prepares complete source-bound reading batches without touching the selected preview',{
  skip:completed?false:'The completed packet27 and repair are not yet saved.'
},async()=>{
  const source=path.join(completed,'reviewed-preparation.json'),before=fs.readFileSync(source);
  const result=await prepare({preparation_file:source});
  assert.equal(result.coverage.counts.PENDING,0);assert.equal(result.coverage.supersession_history.length,9);
  assert.equal(result.requests.flatMap(row=>row.event_ids).length,result.preparation.event_account.events.length);
  assert(result.requests.every(row=>row.binding.event_account_id===result.binding.event_account_id));
  assert.deepEqual(fs.readFileSync(source),before);assert.equal(result.provider_calls,0);
});
