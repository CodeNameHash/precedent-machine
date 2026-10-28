'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {assembleRawInphiReading,EXPECTED}
  =require('../scripts/experiments/assemble-inphi-raw-full-reading.cjs');
const {assembleForTest,loadContextForTest}=require('./helpers/inphi-raw-full-reading-assembly-harness');

const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const assemble=({dependencies,...args})=>assembleForTest(args,dependencies);
function put(root,file,value){const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});
  const bytes=Buffer.from(JSON.stringify(value));fs.writeFileSync(target,bytes);return {file,sha256:sha(bytes)};}
function temporary(t){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-raw-assembly-')));
  fs.mkdirSync(path.join(root,'.extract-runs'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
function fixture(t,{badCounts=false,unsupported=false,mutateInput=false}={}){
  const root=temporary(t),owned=Array.from({length:EXPECTED.owned},(_,index)=>`record:${index}`),
    unassigned=Array.from({length:EXPECTED.unassigned},(_,index)=>`unassigned:${index}`),all=[...owned,...unassigned];
  const records=all.map(record_id=>({record_ref:{record_id}}));
  const events=Array.from({length:EXPECTED.events},(_,index)=>({event_id:`event:${index}`,members:[],context:[],claims:[],
    presentation:{membership:{state:'DRAFT'},displayable_claim_ids:[]}}));
  owned.forEach((record_id,index)=>events[index%events.length].members.push({record_ref:{record_id}}));
  const requests=Array.from({length:EXPECTED.batches},(_,index)=>({request_id:`request:${index}`,
    event_ids:events.slice(index*9,index===11?events.length:(index+1)*9).map(row=>row.event_id)}));
  const held=Array.from({length:EXPECTED.held},(_,index)=>({record_ref:{record_id:`held:${index}`}}));
  const heldRefs=held.map(row=>row.record_ref);
  const selectionIds=Array.from({length:6},(_,index)=>`selection:${index}`);
  const preparation={fact_account:{account_id:'facts',source_account_id:'source',records:badCounts?records.slice(1):records,held_records:held},source_account:{},
    event_account:{event_account_id:'events',events,held_fact_refs:heldRefs},grouping_preparation:{unassigned_record_ids:unassigned,meeting_anchors:{anchors:[]}},
    future_assembly:{meeting_anchors:{anchors:[]},selected_correction_ids:selectionIds,source_origin_snapshot_id:'snapshot'},
    reference_limitations:{},batches:{requests},coverage:{available_records:EXPECTED.facts,
      owned_records:EXPECTED.owned,reviewed_unassigned_records:EXPECTED.unassigned,structural_held_records:EXPECTED.held,
      grouping_containers:EXPECTED.events}};
  const inventory={schema:'local-inphi-connected-view-selection-inventory/1',input:{fact_account_id:'facts',event_account_id:'events'}},
    inventoryPin=put(root,'docs/handoff/inventory.json',inventory);
  const batches=requests.map((request,index)=>{const directory=`.extract-runs/batch-${index}`;
    const result=put(root,`${directory}/generation.result.json`,{output:{request_id:request.request_id,proposed_claims:[]}});
    return {index:String(index).padStart(3,'0'),directory,files:{'generation.result.json':result.sha256}};});
  const preparationPin=put(root,'.extract-runs/preparation/preparation.json',{}),receiptPin=put(root,'.extract-runs/preparation/receipt.json',{});
  const meetingKindReview={review_id:'meeting-kind-review',classifications:[{event_id:'event:0'}]};
  const meetingKindReviewPin=put(root,'.extract-runs/meeting-kind/review.json',meetingKindReview);
  put(root,'.extract-runs/correction-source/source.json',{});
  const correctionReceipt=put(root,'.extract-runs/correction-derived/receipt.json',{});
  const correctionPreparations=Array.from({length:3},(_,index)=>put(root,`.extract-runs/correction-prep-${index}/preparation.json`,{index}));
  const correctionSelections=Array.from({length:6},(_,index)=>put(root,`.extract-runs/correction-selection-${index}/selection.json`,{index}));
  const manifest={schema:'inphi-final-assembly-preflight-manifest/1',preparation:preparationPin,receipt:receiptPin,
    meeting_kind_review:meetingKindReviewPin,batches,
    correction:{receipt:correctionReceipt,source_directory:'.extract-runs/correction-source',preparations:correctionPreparations,selections:correctionSelections},
    connected_view_inventory:inventoryPin};
  const manifestPin=put(root,'.extract-runs/manifest/manifest.json',manifest),context=Object.freeze({}),snapshot={analysis_snapshot_id:'snapshot'};
  const preflight=async()=>({ready:true,provider_calls:0,writes:0,generations:{completed:Array.from({length:12},()=>({})),missing_batches:[],preparation},
    meeting_kind_review:{review:meetingKindReview,review_id:meetingKindReview.review_id},
    correction:{selection_ids:selectionIds,context,snapshot,application:{fact_account:preparation.fact_account,source_account:preparation.source_account}}});
  let received=null;
  const createReading=input=>{received=input;if(mutateInput)fs.writeFileSync(path.join(root,'.extract-runs/preparation/unexpected.json'),'{}');
    return {revision:'revision',event_account:{event_account_id:'assembled-events',events,held_fact_refs:heldRefs},
    source_index:{source_index_id:'source-index'},layout:{layout_id:'layout',events:events.map(row=>({event_id:row.event_id,title_claim_id:null,claims:[]})),
      views:{process:[],documents:[],advisers:[]}}};};
  const empty={candidates:[{state:'REVIEW_REQUIRED'}],unsupported:[]};
  const createWorklist=({assembled})=>{const body={schema:'local-inphi-connected-view-worklist/1',fact_account_id:'facts',
    event_account_id:'assembled-events',reading_revision:assembled.reading.revision,inventory_fact_account_id:'facts',
    inventory_event_account_id:'events',actual_generated_claim_count:0,
    process:unsupported?{candidates:[],unsupported:[{state:'REVIEW_REQUIRED'}]}:structuredClone(empty),documents:structuredClone(empty),
    advisers:structuredClone(empty),review_required:true,unsupported_count:unsupported?1:0,application_performed:false,
    assembly_performed:false,registration_performed:false,provider_calls:0,fact_acceptance:false};
    return {...body,worklist_id:contentId('inphi-connected-view-worklist',body)};};
  return {root,manifestPin,meetingKindReviewPin,dependencies:{preflight,createReading,createWorklist},getReceived:()=>received,context,snapshot,selectionIds};
}

test('assembles all reviewed batches through the normal input shape and writes only immutable raw outputs',async t=>{
  const f=fixture(t),result=await assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies});
  assert.deepEqual(fs.readdirSync(path.join(f.root,'.extract-runs/raw-output')).sort(),
    ['basis.json','connected-view-worklist.json','reading.json']);
  assert.deepEqual(result.counts,EXPECTED);assert.equal(result.provider_calls,0);assert.equal(result.connected_views_applied,false);
  const input=f.getReceived();assert.equal(input.generations.length,12);assert.equal(input.generations.flatMap(row=>row.request.event_ids).length,106);
  assert.equal(input.draft_correction_input!==undefined,true);assert.equal(input.source_origin_snapshot.analysis_snapshot_id,'snapshot');
  assert.equal(input.meeting_kind_review.review_id,'meeting-kind-review');
  const savedBasis=JSON.parse(fs.readFileSync(path.join(f.root,'.extract-runs/raw-output/basis.json')));
  assert.equal(Object.hasOwn(savedBasis,'draft_correction_input'),false);
  assert.equal(savedBasis.reviewed_unassigned_record_ids.length,12);assert.equal(savedBasis.fact_account.held_records.length,4);
  assert.deepEqual(savedBasis.draft_correction_context_binding.selection_ids,Array.from({length:6},(_,index)=>`selection:${index}`));
  assert.equal(savedBasis.draft_correction_context_binding.manifest_file,'.extract-runs/manifest/manifest.json');
  for(const [name,hash]of Object.entries(result.files))assert.equal(sha(fs.readFileSync(path.join(f.root,'.extract-runs/raw-output',name))),hash);
});

test('refuses changed 337/325/12/4 preservation counts before assembly or writes',async t=>{
  const f=fixture(t,{badCounts:true});
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/PRESERVATION_COUNTS_CHANGED/);
  assert.equal(f.getReceived(),null);assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('preserves sealed unsupported connected-view review rows for later source review',async t=>{
  const f=fixture(t,{unsupported:true});
  await assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies});
  const saved=JSON.parse(fs.readFileSync(path.join(f.root,'.extract-runs/raw-output/connected-view-worklist.json')));
  assert.equal(saved.unsupported_count,1);assert.equal(saved.process.candidates.length,0);
  assert.deepEqual(saved.process.unsupported,[{state:'REVIEW_REQUIRED'}]);
});

test('refuses a resealed incorrect unsupported count',async t=>{
  const f=fixture(t,{unsupported:true}),original=f.dependencies.createWorklist;
  f.dependencies.createWorklist=input=>{const worklist=original(input),{worklist_id,...body}=worklist;
    body.unsupported_count=0;return{...body,worklist_id:contentId('inphi-connected-view-worklist',body)};};
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/CONNECTED_VIEW_WORKLIST_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('refuses a resealed unsupported row with a non-review state',async t=>{
  const f=fixture(t,{unsupported:true}),original=f.dependencies.createWorklist;
  f.dependencies.createWorklist=input=>{const worklist=original(input),{worklist_id,...body}=worklist;
    body.process.unsupported[0].state='SUPPORTED';return{...body,worklist_id:contentId('inphi-connected-view-worklist',body)};};
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/CONNECTED_VIEW_WORKLIST_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('refuses a resealed worklist that claims fact acceptance',async t=>{
  const f=fixture(t),original=f.dependencies.createWorklist;
  f.dependencies.createWorklist=input=>{const worklist=original(input),{worklist_id,...body}=worklist;
    body.fact_acceptance=true;return{...body,worklist_id:contentId('inphi-connected-view-worklist',body)};};
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/CONNECTED_VIEW_WORKLIST_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('refuses a resealed changed actual generated claim count',async t=>{
  const f=fixture(t),original=f.dependencies.createWorklist;
  f.dependencies.createWorklist=input=>{const worklist=original(input),{worklist_id,...body}=worklist;
    body.actual_generated_claim_count=1;return{...body,worklist_id:contentId('inphi-connected-view-worklist',body)};};
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/CONNECTED_VIEW_WORKLIST_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('refuses a resealed worklist that omits a candidate or unsupported array',async t=>{
  for(const field of ['candidates','unsupported']){
    const f=fixture(t,{unsupported:true}),original=f.dependencies.createWorklist;
    f.dependencies.createWorklist=input=>{const worklist=original(input),{worklist_id,...body}=worklist;
      delete body.documents[field];return{...body,worklist_id:contentId('inphi-connected-view-worklist',body)};};
    await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
      output_directory:`.extract-runs/raw-output-${field}`,dependencies:f.dependencies}),/CONNECTED_VIEW_WORKLIST_UNSUPPORTED/);
    assert.equal(fs.existsSync(path.join(f.root,`.extract-runs/raw-output-${field}`)),false);
  }
});

test('requires the explicit immutable manifest and inventory pins to remain exact',async t=>{
  const f=fixture(t);fs.appendFileSync(path.join(f.root,'docs/handoff/inventory.json'),' ');
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/PIN_CHANGED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('refuses changed meeting-kind review bytes before preflight or assembly',async t=>{
  const f=fixture(t);fs.writeFileSync(path.join(f.root,f.meetingKindReviewPin.file),JSON.stringify({review_id:'changed'}));
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/PIN_CHANGED/);
  assert.equal(f.getReceived(),null);assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('allows an exact regular manifest-pinned file outside extraction outputs but inside the repository',async t=>{
  const f=fixture(t),result=await assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies});
  assert.equal(result.files['connected-view-worklist.json'].length,64);
  assert(fs.existsSync(path.join(f.root,'docs/handoff/inventory.json')));
});

test('refuses a manifest-pinned file outside the repository root',async t=>{
  const f=fixture(t),outside=path.join(path.dirname(f.root),`outside-${path.basename(f.root)}.json`),bytes=Buffer.from('{}');
  fs.writeFileSync(outside,bytes);t.after(()=>fs.rmSync(outside,{force:true}));
  const manifestFile=path.join(f.root,f.manifestPin.file),manifest=JSON.parse(fs.readFileSync(manifestFile));
  manifest.connected_view_inventory={file:outside,sha256:sha(bytes)};fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/PATH_OUTSIDE_ROOT/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('refuses a symlink used as a manifest-pinned repository file',async t=>{
  const f=fixture(t),actual=path.join(f.root,'docs/handoff/actual.json'),link=path.join(f.root,'docs/handoff/inventory-link.json');
  fs.writeFileSync(actual,'{}');fs.symlinkSync('actual.json',link);
  const manifestFile=path.join(f.root,f.manifestPin.file),manifest=JSON.parse(fs.readFileSync(manifestFile));
  manifest.connected_view_inventory={file:path.relative(f.root,link),sha256:sha(Buffer.from('{}'))};
  fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/PATH_NOT_REGULAR/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('cold loader reconstructs and reattaches the private correction context from the saved manifest path',async t=>{
  const f=fixture(t);await assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies});
  const basis=JSON.parse(fs.readFileSync(path.join(f.root,'.extract-runs/raw-output/basis.json'))),context=Object.freeze({});
  const loaded=await loadContextForTest({root:f.root,basis},{reconstruct:async()=>({context,snapshot:f.snapshot,selection_ids:f.selectionIds,
      fact_account_id:'facts',source_account_id:'source',provider_calls:0,writes:0})});
  assert.equal(loaded.context,context);assert.equal(loaded.basis.draft_correction_input,context);
  assert.equal(loaded.provider_calls,0);assert.equal(loaded.writes,0);
});

test('cold loader uses the saved basis fact account when source account has no embedded identifier',async t=>{
  const f=fixture(t);await assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies});
  const basis=JSON.parse(fs.readFileSync(path.join(f.root,'.extract-runs/raw-output/basis.json')));
  assert.equal(Object.hasOwn(basis.source_account,'source_account_id'),false);
  const loaded=await loadContextForTest({root:f.root,basis},{reconstruct:async()=>({context:f.context,snapshot:f.snapshot,
    selection_ids:f.selectionIds,fact_account_id:'facts',source_account_id:'source',provider_calls:0,writes:0})});
  assert.equal(loaded.context,f.context);
});

test('refuses output inside a manifest input tree before preflight',async t=>{
  const f=fixture(t);fs.mkdirSync(path.join(f.root,'.extract-runs/batch-0/nested-parent'));
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/batch-0/nested-parent/output',dependencies:f.dependencies}),/OUTPUT_OVERLAPS_MANIFEST_INPUT/);
  assert.equal(f.getReceived(),null);
});

test('refuses any assembly mutation of a protected input tree before writing output',async t=>{
  const f=fixture(t,{mutateInput:true});
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/MANIFEST_INPUTS_CHANGED_DURING_ASSEMBLY/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('refuses missing layout events before worklist creation or output',async t=>{
  const f=fixture(t),original=f.dependencies.createReading;f.dependencies.createReading=input=>{
    const reading=original(input);reading.layout.events.pop();return reading;
  };
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/LAYOUT_COVERAGE_CHANGED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('recomputes the complete worklist binding and refuses a resealed wrong account',async t=>{
  const f=fixture(t),original=f.dependencies.createWorklist;
  f.dependencies.createWorklist=input=>{const worklist=original(input),{worklist_id,...body}=worklist;
    body.event_account_id='wrong-events';return {...body,worklist_id:contentId('inphi-connected-view-worklist',body)};};
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/CONNECTED_VIEW_WORKLIST_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('recomputes the worklist content ID instead of trusting its shape',async t=>{
  const f=fixture(t),original=f.dependencies.createWorklist;
  f.dependencies.createWorklist=input=>({...original(input),worklist_id:'inphi-connected-view-worklist:'+'f'.repeat(64)});
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/CONNECTED_VIEW_WORKLIST_UNSUPPORTED/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('production export rejects dependency overrides',async t=>{
  const f=fixture(t);
  await assert.rejects(()=>assembleRawInphiReading({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/TEST_DEPENDENCIES_FORBIDDEN/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
});

test('an ordinary process cannot unlock dependency overrides by forging the test environment',()=>{
  const script=`const api=require(${JSON.stringify(path.join(__dirname,'../scripts/experiments/assemble-inphi-raw-full-reading.cjs'))});
process.env.NODE_TEST_CONTEXT='forged';
api.assembleRawInphiReading({root:process.cwd(),manifest_file:'.extract-runs/missing.json',output_directory:'.extract-runs/missing-output',dependencies:{preflight(){throw Error('OVERRIDE_CALLED')}}})
.then(()=>process.exit(4)).catch(error=>{if(!/TEST_DEPENDENCIES_FORBIDDEN/.test(error.message))process.exit(5);});`;
  const result=spawnSync(process.execPath,['-e',script],{cwd:path.resolve(__dirname,'..'),encoding:'utf8'});
  assert.equal(result.status,0,result.stderr||result.stdout);
});

test('final preservation failure removes the staged sibling and publishes nothing',async t=>{
  const f=fixture(t);f.dependencies.beforeFinalPreservation=()=>{
    fs.writeFileSync(path.join(f.root,'.extract-runs/preparation/late-change.json'),'{}');
  };
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/MANIFEST_INPUTS_CHANGED_DURING_OUTPUT/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
  assert.equal(fs.readdirSync(path.join(f.root,'.extract-runs')).some(name=>name.startsWith('.raw-output.tmp-')),false);
});

test('partial staged write failure is cleaned and never published',async t=>{
  const f=fixture(t);let writes=0;f.dependencies.writeFile=(file,bytes,options)=>{
    if(++writes===2)throw Error('TEST_STAGED_WRITE_FAILURE');fs.writeFileSync(file,bytes,options);
  };
  await assert.rejects(()=>assemble({root:f.root,manifest_file:f.manifestPin.file,
    output_directory:'.extract-runs/raw-output',dependencies:f.dependencies}),/TEST_STAGED_WRITE_FAILURE/);
  assert.equal(fs.existsSync(path.join(f.root,'.extract-runs/raw-output')),false);
  assert.equal(fs.readdirSync(path.join(f.root,'.extract-runs')).some(name=>name.startsWith('.raw-output.tmp-')),false);
});
