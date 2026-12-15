'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture:baseFixture}=require('./helpers/inphi-connected-view-fixture');
const {createInphiConnectedViewWorklist}=require('../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');
const sourceReviewApi=require('../scripts/experiments/prepare-inphi-connected-view-source-reviews.cjs');
const realDeriveCombinedReadingViews=require('../lib/server/combined-reading-views').deriveCombinedReadingViews;
const partitionHarness=require('./helpers/inphi-reviewed-connected-partition-harness');
const sha=value=>createHash('sha256').update(value).digest('hex');
function saveCommitted(root,directory,{basisBytes,readingBytes,worklistBytes,receipt}){const target=path.join(root,directory);
  fs.mkdirSync(target,{recursive:true});fs.writeFileSync(path.join(target,'basis.json'),basisBytes);
  fs.writeFileSync(path.join(target,'reading.json'),readingBytes);fs.writeFileSync(path.join(target,'connected-view-worklist.json'),worklistBytes);
  fs.writeFileSync(path.join(target,'receipt.json'),Buffer.from(JSON.stringify(receipt)));}
function resealReceipt(input,values){
  const oldHash='f'.repeat(64),oldId='inphi-connected-view-worklist:'+'e'.repeat(64),basisBytes=input.basis_bytes,
    readingBytes=input.reading_bytes,worklistBytes=input.worklist_bytes,inventoryBytes=input.inventory_bytes;
  const body={schema:'inphi-raw-worklist-reseal/1',parent:{directory:'.extract-runs/raw-v1',files:{'basis.json':sha(basisBytes),
    'connected-view-worklist.json':oldHash,'reading.json':sha(readingBytes)},worklist_id:oldId},
    manifest:{file:values.basis.draft_correction_context_binding.manifest_file,sha256:values.basis.generation_manifest_sha256},
    inventory:{file:'docs/handoff/inventory.json',sha256:sha(inventoryBytes)},output_directory:'.extract-runs/raw-v2',
    files:{'basis.json':sha(basisBytes),'reading.json':sha(readingBytes),'connected-view-worklist.json':sha(worklistBytes)},
    correction_context_binding:values.basis.draft_correction_context_binding,reading_revision:values.reading.revision,
    fact_account_id:values.basis.fact_account.account_id,event_account_id:values.basis.event_account.event_account_id,
    parent_worklist_id:oldId,worklist_id:values.worklist.worklist_id,actual_generated_claim_count:values.worklist.actual_generated_claim_count,
    worklist_counts:Object.fromEntries(['process','documents','advisers'].map(view=>[view,{candidates:values.worklist[view].candidates.length,
      unsupported:values.worklist[view].unsupported.length}])),provider_calls:0,generation_assembly_performed:false,
    basis_reused_byte_for_byte:true,reading_reused_byte_for_byte:true,fact_acceptance:false,registration_performed:false,
    inputs_preserved:true,immutable:true};
  return {...body,receipt_id:contentId('inphi-raw-worklist-reseal',body)};
}
let selectedApis,fixtureAccount,fixtureSnapshot,fixtureSourceAccount;
const replacements=[
  ['../lib/server/combined-reading-views','deriveCombinedReadingViews'],
  ['../lib/server/combined-process-participants','applyProcessParticipants'],
  ['../lib/server/combined-reading-classifications','applyReviewedDocumentHistory'],
  ['../lib/server/combined-adviser-work','applyReviewedAdviserWork'],
  ['../lib/server/combined-reading-display-preferences','applyCombinedReadingDisplayPreferences'],
  ['../lib/server/combined-search','createCombinedSearchIndex'],
  ['../lib/server/save-shared-reading-preview','saveSharedReadingPreview'],
  ['../lib/server/registered-combined-reading-binding','createRegisteredCombinedReadingRegistration'],
  ['../scripts/experiments/inphi-final-assembly-preflight.cjs','reconstructSixCorrectionColdLoad']];
const originals=replacements.map(([moduleName,name])=>{const api=require(moduleName),original=api[name];
  api[name]=(...args)=>selectedApis[name](...args);return[api,name,original];});
const {assembleInphiReviewedConnectedReading:assemble,
  assembleAndSaveFixedInphiReviewedConnectedReading:assembleFixed}=require('../scripts/experiments/assemble-inphi-reviewed-connected-reading.cjs');
for(const [api,name,original]of originals)api[name]=original;
const run=(input,apis)=>{selectedApis=apis;return assemble(input);};

function unresolvedReview(worklist){
  const decision=(view,candidate)=>({item_id:sourceReviewApi.itemId(worklist.worklist_id,view,candidate),state:'UNRESOLVED',
    rationale:'The source requires a retained explicit review decision.',reviewed_evidence_span_ids:view==='process'
      ?candidate.identity.evidence_span_ids:view==='documents'?candidate.evidence_span_ids:candidate.work_evidence_span_ids});
  return {schema:sourceReviewApi.SCHEMA,worklist_id:worklist.worklist_id,fact_account_id:worklist.fact_account_id,
    event_account_id:worklist.event_account_id,reading_revision:worklist.reading_revision,reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',provider_calls:0,fact_acceptance:false,decisions:Object.fromEntries(['process','documents','advisers']
      .map(view=>[view,worklist[view].candidates.map(candidate=>decision(view,candidate))]))};
}
function supportedReview(worklist,basis){
  const assessment=rationale=>({state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',rationale,human_review:'NOT_REVIEWED',provider_call:null});
  const processSeen=new Set(),process=worklist.process.candidates.map(candidate=>{const key=candidate.event_id+'|'+candidate.party,
    item_id=sourceReviewApi.itemId(worklist.worklist_id,'process',candidate);if(processSeen.has(key))return {item_id,state:'UNRESOLVED',
      rationale:'A second activity for the same event and party requires an explicit choice.',
      reviewed_evidence_span_ids:[...candidate.identity.evidence_span_ids,...candidate.activity.evidence_span_ids]};processSeen.add(key);
    return {item_id,state:'SUPPORTED',link:{event_id:candidate.event_id,membership_id:candidate.membership_id,party:candidate.party,
      capacity:'PRINCIPAL',identity:candidate.identity,activity:candidate.activity,
      source_assessment:assessment('The source identifies this participant and activity.')}};});
  const documents=worklist.documents.candidates.map(candidate=>{
    const event=basis.event_account.events.find(row=>row.event_id===candidate.owner_event_id),identity=basis.fact_account.records
      .find(row=>row.record_ref.record_id===candidate.title_record_ref.record_id);
    const claim_reviews=candidate.owner_claim_ids.map(claim_id=>{const claim=event.claims.find(row=>row.claim_id===claim_id),refs=new Map(claim.references
      .map(ref=>[ref.record_ref.record_id,ref]));if(!refs.has(identity.record_ref.record_id))refs.set(identity.record_ref.record_id,
        {record_ref:identity.record_ref,evidence_span_ids:identity.selected_evidence_span_ids});
      return{claim_id,references:[...refs.values()],state:'SUPPORTED_PROPOSED',rationale:'The source supports this document history.'};});
    return{item_id:sourceReviewApi.itemId(worklist.worklist_id,'documents',candidate),state:'SUPPORTED',history:{title_record_ref:candidate.title_record_ref,
      title_claim_id:candidate.possible_title_claim_ids[0]||null,claim_reviews},unresolved_claims:[]};});
  const advisers=worklist.advisers.candidates.map(candidate=>{
    const identity=basis.fact_account.records.find(row=>row.record_ref.record_id===candidate.adviser_record_ref.record_id),required=new Map(candidate.claim.references
      .map(ref=>[ref.record_ref.record_id,ref]));if(!required.has(identity.record_ref.record_id))required.set(identity.record_ref.record_id,
        {record_ref:identity.record_ref,evidence_span_ids:identity.selected_evidence_span_ids});
    return{item_id:sourceReviewApi.itemId(worklist.worklist_id,'advisers',candidate),state:'SUPPORTED',link:{adviser_record_ref:candidate.adviser_record_ref,
      alias_record_refs:candidate.alias_record_refs,owner_event_id:candidate.owner_event_id,claim_id:candidate.claim_id,claim:candidate.claim,
      references:[...required.values()],source_assessment:assessment('The source identifies this adviser and work.')}};});
  return {schema:sourceReviewApi.SCHEMA,worklist_id:worklist.worklist_id,fact_account_id:worklist.fact_account_id,event_account_id:worklist.event_account_id,
    reading_revision:worklist.reading_revision,reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',provider_calls:0,fact_acceptance:false,
    decisions:{process,documents,advisers}};
}
function fixture({supported=false,validSnapshot=false}={}){
  const value=baseFixture({validSnapshot}),inventoryBytes=Buffer.from(JSON.stringify(value.inventory)),
    correctionManifest={schema:'inphi-final-assembly-preflight-manifest/1',marker:'test',
      connected_view_inventory:{file:'docs/handoff/inventory.json',sha256:sha(inventoryBytes)}},
    correctionManifestBytes=Buffer.from(JSON.stringify(correctionManifest)),selectionIds=Array.from({length:6},(_,index)=>`selection:${index}`),
    snapshot={analysis_snapshot_id:'analysis-snapshot:'+'8'.repeat(64),analysis_run_id:'analysis-run:'+'7'.repeat(64),
      source_units:value.source_units.map(({index,text,...unit})=>unit)};
  const correctionBinding={schema:'inphi-raw-correction-context-binding/1',manifest_file:'.extract-runs/test/manifest.json',
    manifest_sha256:sha(correctionManifestBytes),selection_ids:selectionIds,analysis_snapshot_id:snapshot.analysis_snapshot_id};
  const basis={...value.basis,generation_manifest_sha256:sha(correctionManifestBytes),draft_correction_context_binding:correctionBinding};
  fixtureSourceAccount=basis.fact_account.source_account_id;
  const reading=value.reading,worklist=createInphiConnectedViewWorklist({basis,reading,inventory:value.inventory}),sourceReview=supported?supportedReview(worklist,basis):unresolvedReview(worklist);
  const selections=sourceReviewApi.prepareInphiConnectedViewSourceReviews({basis,reading,worklist,inventory:value.inventory,
    source_review:sourceReview,source_units:value.source_units,canonical_bytes:value.canonical_bytes});
  const preferences=Array.from({length:15},(_,index)=>({index,timeline_visibility:'DETAIL_ONLY'}));
  const preparation={display_preference_plan:{status:'NOT_APPLIED_REQUIRES_EXACT_READING_AND_LAYOUT',preferences}};
  const registrationInput={schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',registration_key:'local',
    transaction_id:'1'.repeat(64),analysis_run_id:snapshot.analysis_run_id,analysis_snapshot_id:snapshot.analysis_snapshot_id,
    source_bundle_id:'local-source-bundle:'+'4'.repeat(64)};
  const jsonBytes=value=>Buffer.from(JSON.stringify(value)),basisBytes=jsonBytes(basis),readingBytes=jsonBytes(reading),worklistBytes=jsonBytes(worklist);
  const receipt={schema:'inphi-raw-full-reading-assembly/1',files:{'basis.json':sha(basisBytes),'reading.json':sha(readingBytes),
    'connected-view-worklist.json':sha(worklistBytes)},reading_revision:reading.revision,fact_account_id:basis.fact_account.account_id,
    event_account_id:basis.event_account.event_account_id,output_directory:'.extract-runs/raw-v1',
    counts:{facts:337,events:106,owned:325,unassigned:12,held:4,batches:12},worklist_id:worklist.worklist_id,
    provider_calls:0,fact_acceptance:false,connected_views_applied:false,display_preferences_applied:false,search_prepared:false,
    registration_performed:false};
  const values={basis,reading,worklist,raw_assembly_receipt:receipt,inventory:value.inventory,source_review:sourceReview,selections,preparation,
    preferences,source_units:value.source_units,background_snapshot:snapshot,canonical_bytes:value.canonical_bytes,
    registration_input:registrationInput,correction_manifest:correctionManifest,correction_context_binding:correctionBinding};
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-final-input-')));
  saveCommitted(root,'.extract-runs/raw-v1',{basisBytes,readingBytes,worklistBytes,receipt});
  const input={preview_directory:path.resolve('/tmp/inphi-preview-test'),repository_root:root},pins={};
  for(const [name,item]of Object.entries(values)){const bytes=name==='canonical_bytes'?item:jsonBytes(item);input[`${name}_bytes`]=bytes;pins[name]=sha(bytes);}
  const body={schema:'local-inphi-reviewed-connected-reading-input-manifest/1',raw_receipt_schema:'inphi-raw-full-reading-assembly/1',
    raw_output_directory:'.extract-runs/raw-v1',pins};
  input.input_manifest={...body,manifest_id:contentId('inphi-reviewed-connected-reading-input-manifest',body)};
  input.input_manifest_bytes=jsonBytes(input.input_manifest);return{input,values};
}
function replacePinned(input,name,value){const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value));input[`${name}_bytes`]=bytes;
  input.input_manifest.pins[name]=sha(bytes);const body={schema:input.input_manifest.schema,
    raw_receipt_schema:input.input_manifest.raw_receipt_schema,raw_output_directory:input.input_manifest.raw_output_directory,
    pins:input.input_manifest.pins};
  input.input_manifest.manifest_id=contentId('inphi-reviewed-connected-reading-input-manifest',body);input.input_manifest_bytes=Buffer.from(JSON.stringify(input.input_manifest));}
const fixedInputDirectory='.extract-runs/inphi-reviewed-connected-reading-input-20261027-v1';
const fixedOutputDirectory='.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1';
function saveFixedInput(input){
  const directory=path.join(input.repository_root,fixedInputDirectory);fs.mkdirSync(directory,{recursive:true});
  const files={};for(const name of Object.keys(input.input_manifest.pins))files[name==='canonical_bytes'?'canonical_bytes.bin':`${name}.json`]=input[`${name}_bytes`];
  files['input-manifest.json']=input.input_manifest_bytes;
  const preparationBody={schema:'local-inphi-reviewed-connected-reading-manifest-preparation/1',input_manifest_id:input.input_manifest.manifest_id,
    input_manifest_sha256:sha(input.input_manifest_bytes),worklist_id:JSON.parse(input.worklist_bytes).worklist_id,
    selection_id:JSON.parse(input.selections_bytes).selection_id,preference_count:15,provider_calls:0,writes:0,
    application_performed:false,registration_performed:false,defaults_changed:false,latest_changed:false};
  const preparation={...preparationBody,preparation_id:contentId('inphi-reviewed-connected-reading-manifest-preparation',preparationBody)};
  files['preparation-receipt.json']=Buffer.from(JSON.stringify(preparation));
  for(const [name,bytes]of Object.entries(files))fs.writeFileSync(path.join(directory,name),bytes);
  const saveBody={schema:'local-inphi-reviewed-connected-reading-manifest-save/1',manifest_id:input.input_manifest.manifest_id,
    files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)])),write_count:Object.keys(files).length+1,
    immutable:true,provider_calls:0},save={...saveBody,save_id:contentId('inphi-reviewed-connected-reading-manifest-save',saveBody)};
  fs.writeFileSync(path.join(directory,'save-receipt.json'),Buffer.from(JSON.stringify(save)));return directory;
}
async function withFixedRoot(root,fn){const original=fs.realpathSync,repository=path.resolve(__dirname,'..');
  fs.realpathSync=value=>path.resolve(value)===repository?root:original(value);try{return await fn();}finally{fs.realpathSync=original;}}
function removeTree(root){if(!fs.existsSync(root))return;for(const entry of fs.readdirSync(root)){const file=path.join(root,entry);
  if(fs.lstatSync(file).isDirectory()&&!fs.lstatSync(file).isSymbolicLink()){fs.chmodSync(file,0o700);removeTree(file);}}
  fs.chmodSync(root,0o700);fs.rmSync(root,{recursive:true,force:true});}
function apis(calls){return{
  deriveCombinedReadingViews:realDeriveCombinedReadingViews,
  reconstructSixCorrectionColdLoad:async()=>({context:null,selection_ids:Array.from({length:6},(_,index)=>`selection:${index}`),
    fact_account_id:fixtureAccount,source_account_id:fixtureSourceAccount,snapshot:fixtureSnapshot,provider_calls:0,writes:0}),
  applyProcessParticipants(){throw Error('unexpected process');},applyReviewedDocumentHistory(){throw Error('unexpected documents');},
  applyReviewedAdviserWork(){throw Error('unexpected advisers');},applyCombinedReadingDisplayPreferences:input=>{calls.push('preferences');
    const revision=sha(Buffer.from(JSON.stringify({draft:input.reading.draft,source_account_id:input.reading.source_account_id,
      fact_account_id:input.reading.fact_account_id,event_account_id:input.reading.event_account_id,
      source_index_id:input.reading.source_index_id,layout_id:input.reading.layout_id,
      ...(input.reading.source_origin_id?{source_origin_id:input.reading.source_origin_id}:{})})));
    return{basis:{...input.basis,preferences:true},reading:{...input.reading,revision,
      viewSelections:{...input.reading.viewSelections,draft_revision:revision}},
      receipt:{preferences:input.preferences},provider_calls:0};},
  createCombinedSearchIndex:input=>{calls.push('search');const body={schema:'storylines-combined-search-index/1.0.0',
    fact_account_id:input.fact_account.account_id,source_account_id:input.fact_account.source_account_id,
    event_account_id:input.event_account.event_account_id};return{...body,index_id:contentId('combined-search-index',body)};},
  saveSharedReadingPreview:input=>{calls.push('save');assert.equal(Object.hasOwn(input.basis,'draft_correction_input'),false);
    return{revision:input.preview.revision,preview_id:input.preview.preview_id};},
  createRegisteredCombinedReadingRegistration:value=>({...value,registration_id:contentId('registered-combined-reading',value)})};}

test('reverifies correction context, selections and applies preferences before search and immutable preview',async()=>{
  const {input,values}=fixture();fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;const calls=[],result=await run(input,apis(calls));
  assert.deepEqual(calls,['preferences','search','save']);assert.equal(result.receipt.preference_count,15);
  assert.equal(result.receipt.application_order[0],'DERIVE_VIEWS');
  assert.equal(Object.hasOwn(result.basis,'draft_correction_input'),false);
  assert.equal(result.receipt.latest_changed,false);assert.equal(result.receipt.defaults_changed,false);});
test('accepts and fully verifies a raw-worklist successor receipt',async t=>{
  const {input,values}=fixture(),root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-final-lineage-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const parent=path.join(root,'.extract-runs/raw-v1');fs.mkdirSync(parent,{recursive:true});
  const parentWorklist={...values.worklist};delete parentWorklist.worklist_id;
  parentWorklist.process={...parentWorklist.process,unsupported:[...parentWorklist.process.unsupported,
    {view:'process',code:'OLD',record_ref:null,detail:{},state:'REVIEW_REQUIRED'}]};parentWorklist.unsupported_count+=1;
  parentWorklist.worklist_id=contentId('inphi-connected-view-worklist',parentWorklist);
  fs.writeFileSync(path.join(parent,'connected-view-worklist.json'),Buffer.from(JSON.stringify(parentWorklist)));
  const receipt=resealReceipt(input,values);receipt.parent.files['connected-view-worklist.json']=sha(Buffer.from(JSON.stringify(parentWorklist)));
  receipt.parent.worklist_id=parentWorklist.worklist_id;receipt.parent_worklist_id=parentWorklist.worklist_id;
  delete receipt.receipt_id;receipt.receipt_id=contentId('inphi-raw-worklist-reseal',receipt);
  saveCommitted(root,'.extract-runs/raw-v2',{basisBytes:input.basis_bytes,readingBytes:input.reading_bytes,
    worklistBytes:input.worklist_bytes,receipt});
  input.repository_root=root;input.input_manifest.raw_receipt_schema='inphi-raw-worklist-reseal/1';
  input.input_manifest.raw_output_directory='.extract-runs/raw-v2';replacePinned(input,'raw_assembly_receipt',receipt);
  fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;
  const result=await run(input,apis([]));assert.equal(result.receipt.input_manifest_id,input.input_manifest.manifest_id);
});
test('applies supported Process, Documents and Advisers reviews in exact order before preferences',async()=>{
  const {input,values}=fixture({supported:true});fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;const calls=[],selected=apis(calls);
  const pass=name=>input=>{assert(input.basis.layout.views.process.length>0);calls.push(name);
    return{basis:input.basis,reading:input.reading,receipt:{},provider_calls:0};};
  selected.applyProcessParticipants=pass('process');selected.applyReviewedDocumentHistory=pass('documents');selected.applyReviewedAdviserWork=pass('advisers');
  const result=await run(input,selected);assert.deepEqual(calls,['process','documents','advisers','preferences','search','save']);
  assert.deepEqual(result.receipt.application_order,['DERIVE_VIEWS','PROCESS','DOCUMENTS','ADVISERS','PREFERENCES']);});
test('preserves the exact opaque correction input through every application and search but never persists it',async()=>{
  const {input,values}=fixture({supported:true});fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;
  const calls=[],selected=apis(calls),opaque=new WeakMap(),preference=selected.applyCombinedReadingDisplayPreferences,
    search=selected.createCombinedSearchIndex,save=selected.saveSharedReadingPreview,derive=selected.deriveCombinedReadingViews;
  selected.reconstructSixCorrectionColdLoad=async()=>({context:opaque,selection_ids:Array.from({length:6},(_,index)=>`selection:${index}`),
    fact_account_id:fixtureAccount,source_account_id:fixtureSourceAccount,snapshot:fixtureSnapshot,provider_calls:0,writes:0});
  selected.deriveCombinedReadingViews=value=>{assert.strictEqual(value.basis.draft_correction_input,opaque);return derive(value);};
  const pass=name=>value=>{assert.strictEqual(value.basis.draft_correction_input,opaque);calls.push(name);
    return{basis:{...value.basis},reading:value.reading,receipt:{},provider_calls:0};};
  selected.applyProcessParticipants=pass('process');selected.applyReviewedDocumentHistory=pass('documents');
  selected.applyReviewedAdviserWork=pass('advisers');
  selected.applyCombinedReadingDisplayPreferences=value=>{assert.strictEqual(value.basis.draft_correction_input,opaque);return preference(value);};
  selected.createCombinedSearchIndex=value=>{assert.strictEqual(value.draft_correction_input,opaque);return search(value);};
  selected.saveSharedReadingPreview=value=>{assert.equal(Object.hasOwn(value.basis,'draft_correction_input'),false);return save(value);};
  const result=await run(input,selected);
  assert.deepEqual(calls,['process','documents','advisers','preferences','search','save']);
  assert.equal(Object.hasOwn(result.basis,'draft_correction_input'),false);
  assert.doesNotThrow(()=>structuredClone(result.basis));});
test('includes and binds the selected source origin in preview and registration',async()=>{
  const {input,values}=fixture({validSnapshot:true});fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;
  const result=await run(input,apis([]));
  assert.match(result.reading.source_origin_id,/^selected-source-origins:[a-f0-9]{64}$/);
  assert.equal(result.preview.source_origin_id,result.reading.source_origin_id);
  const {preview_id,...previewBody}=result.preview;
  assert.equal(preview_id,contentId('combined-lawyer-reading-preview',previewBody));
  assert.equal(result.registration.preview_id,preview_id);
  assert.equal(result.receipt.preview_id,preview_id);
});
test('rejects a changed or invalid selected source origin before preview save',async()=>{
  for(const sourceOriginId of ['selected-source-origins:'+'f'.repeat(64),'invalid-source-origin']){
    const {input,values}=fixture({validSnapshot:true});fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;
    const selected=apis([]),preference=selected.applyCombinedReadingDisplayPreferences;
    selected.applyCombinedReadingDisplayPreferences=value=>preference({...value,reading:{...value.reading,source_origin_id:sourceOriginId}});
    await assert.rejects(run(input,selected),/PREVIEW_BINDING_INVALID/);
  }
});
test('rejects changed baseline view derivation accounts, parent revision and recreated reading',async()=>{
  for(const change of [
    result=>({...result,fact_account_id:'combined-fact-account:'+'f'.repeat(64)}),
    result=>({...result,parent_revision:'f'.repeat(64)}),
    result=>({...result,reading:{...result.reading,layout_id:'combined-lawyer-reading-layout:'+'f'.repeat(64)}})]){
    const {input,values}=fixture();fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;
    const selected=apis([]);selected.deriveCombinedReadingViews=value=>change(realDeriveCombinedReadingViews(value));
    await assert.rejects(run(input,selected),/VIEW_DERIVATION_INVALID/);
  }
});
test('the real immutable writer saves and returns no private correction context without changing latest',async t=>{
  const {input,values}=fixture();fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;
  const directory=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'inphi-reviewed-final-save-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  input.preview_directory=directory;const selected=apis([]);selected.saveSharedReadingPreview=require('../lib/server/save-shared-reading-preview').saveSharedReadingPreview;
  const result=await run(input,selected),folder=path.join(directory,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews');
  const saved=JSON.parse(fs.readFileSync(path.join(folder,result.reading.revision+'.basis.json'),'utf8'));
  assert.equal(Object.hasOwn(saved,'draft_correction_input'),false);assert.deepEqual(saved,result.basis);
  assert.equal(fs.existsSync(path.join(folder,'latest.json')),false);
});
test('rejects a resealed empty selection over a nonempty pinned worklist',async()=>{
  const {input,values}=fixture();fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;
  const body={...values.selections,unresolved:{process:[],documents:[],advisers:[]}};delete body.selection_id;
  replacePinned(input,'selections',{...body,selection_id:contentId('inphi-connected-view-reviewed-selections',body)});
  await assert.rejects(run(input,apis([])),/(SELECTIONS_RECREATION_INVALID|SELECTION_PARTITION_INVALID)/);});
test('rejects changed correction manifest bytes and correction binding',async()=>{
  const first=fixture();fixtureAccount=first.values.basis.fact_account.account_id;fixtureSnapshot=first.values.background_snapshot;
  replacePinned(first.input,'correction_manifest',{schema:'inphi-final-assembly-preflight-manifest/1',marker:'changed'});
  await assert.rejects(run(first.input,apis([])),/CORRECTION_CONTEXT_INVALID/);
  const second=fixture();fixtureAccount=second.values.basis.fact_account.account_id;fixtureSnapshot=second.values.background_snapshot;
  replacePinned(second.input,'correction_context_binding',{...second.values.basis.draft_correction_context_binding,selection_ids:['wrong']});
  await assert.rejects(run(second.input,apis([])),/CORRECTION_CONTEXT_INVALID/);});
test('rejects re-sealed changed source-unit bytes and a non-identical cold snapshot',async()=>{
  for(const mutate of [row=>{row.text='Changed text';},row=>{row.index=1;},row=>{row.document_id='document:'+'5'.repeat(64);},
    row=>{row.start_byte=1;row.text='ourceText';}]){
    const changed=fixture();fixtureAccount=changed.values.basis.fact_account.account_id;fixtureSnapshot=changed.values.background_snapshot;
    const row={...changed.values.source_units[0]};mutate(row);replacePinned(changed.input,'source_units',[row]);
    await assert.rejects(run(changed.input,apis([])),/SOURCE_UNITS_INVALID/);
  }
  const cold=fixture();fixtureAccount=cold.values.basis.fact_account.account_id;fixtureSnapshot={...cold.values.background_snapshot,analysis_run_id:'analysis-run:'+'6'.repeat(64)};
  await assert.rejects(run(cold.input,apis([])),/CORRECTION_CONTEXT_INVALID/);
  const source=fixture();fixtureAccount=source.values.basis.fact_account.account_id;fixtureSnapshot=source.values.background_snapshot;
  assert.equal(Object.hasOwn(source.values.basis.source_account,'source_account_id'),false);
  fixtureSourceAccount='ordinary-chronological-account:'+'0'.repeat(64);
  await assert.rejects(run(source.input,apis([])),/CORRECTION_CONTEXT_INVALID/);});
test('rejects constructor overrides and incomplete manifest pins',async()=>{
  const first=fixture();fixtureAccount=first.values.basis.fact_account.account_id;fixtureSnapshot=first.values.background_snapshot;first.input.bindings={};
  await assert.rejects(run(first.input,apis([])),/INPUT_INVALID/);
  const second=fixture();fixtureAccount=second.values.basis.fact_account.account_id;fixtureSnapshot=second.values.background_snapshot;delete second.input.input_manifest.pins.inventory;
  second.input.input_manifest_bytes=Buffer.from(JSON.stringify(second.input.input_manifest));
  await assert.rejects(run(second.input,apis([])),/INPUT_MANIFEST_INVALID/);});
test('selection partition counts duplicate Adviser candidates as a multiset',()=>{
  const value=baseFixture(),original=createInphiConnectedViewWorklist({basis:value.basis,reading:value.reading,inventory:value.inventory}),
    candidate=original.advisers.candidates[0],worklist={...original,process:{...original.process,candidates:[]},
      documents:{...original.documents,candidates:[]},advisers:{...original.advisers,candidates:[candidate,structuredClone(candidate)]}},
    id=sourceReviewApi.itemId(worklist.worklist_id,'advisers',candidate),link={adviser_record_ref:candidate.adviser_record_ref,
      alias_record_refs:candidate.alias_record_refs,owner_event_id:candidate.owner_event_id,claim_id:candidate.claim_id,claim:candidate.claim},
    unresolved={item_id:id,candidate:structuredClone(candidate),rationale:'The duplicate occurrence remains unresolved.',
      reviewed_evidence_span_ids:candidate.work_evidence_span_ids,state:'UNRESOLVED'},reviewed={process_review:null,document_review:null,
      adviser_review:{links:[link]},unresolved:{process:[],documents:[],advisers:[unresolved]},preserved_unsupported:{
        process:worklist.process.unsupported,documents:worklist.documents.unsupported,advisers:worklist.advisers.unsupported}};
  assert.doesNotThrow(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}));
  reviewed.unresolved.advisers.push(structuredClone(unresolved));
  assert.throws(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}),/SELECTION_PARTITION_INVALID/);
  reviewed.unresolved.advisers=[];
  assert.throws(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}),/SELECTION_PARTITION_INVALID/);
});
test('selection partition assigns one Adviser link across the real same-link two-work-record shape',()=>{
  const value=baseFixture(),original=createInphiConnectedViewWorklist({basis:value.basis,reading:value.reading,inventory:value.inventory}),
    first=original.advisers.candidates[0],second={...structuredClone(first),work_record_ref:{...first.work_record_ref,
      record_id:'candidate:'+'7'.repeat(64)},work_evidence_span_ids:['evidence-span:'+'8'.repeat(64)]},worklist={...original,
      process:{...original.process,candidates:[]},documents:{...original.documents,candidates:[]},
      advisers:{...original.advisers,candidates:[first,second]}},secondId=sourceReviewApi.itemId(worklist.worklist_id,'advisers',second),
    link={adviser_record_ref:first.adviser_record_ref,alias_record_refs:first.alias_record_refs,owner_event_id:first.owner_event_id,
      claim_id:first.claim_id,claim:first.claim},reviewed={process_review:null,document_review:null,adviser_review:{links:[link]},
      unresolved:{process:[],documents:[],advisers:[{item_id:secondId,candidate:second,rationale:'The second work record is redundant.',
        reviewed_evidence_span_ids:second.work_evidence_span_ids,state:'UNRESOLVED'}]},preserved_unsupported:{process:worklist.process.unsupported,
        documents:worklist.documents.unsupported,advisers:worklist.advisers.unsupported}};
  assert.doesNotThrow(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}));
  reviewed.unresolved.advisers=[];
  assert.throws(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}),/SELECTION_PARTITION_INVALID/);
});
test('document partial claim holds do not consume candidates and require a supported history',()=>{
  const value=baseFixture(),original=createInphiConnectedViewWorklist({basis:value.basis,reading:value.reading,inventory:value.inventory}),
    candidate=original.documents.candidates[0],worklist={...original,process:{...original.process,candidates:[]},
      advisers:{...original.advisers,candidates:[]},documents:{...original.documents,candidates:[candidate]}},
    id=sourceReviewApi.itemId(worklist.worklist_id,'documents',candidate),partial={item_id:id,candidate:structuredClone(candidate),
      claim_id:candidate.owner_claim_ids[0],rationale:'This claim remains held.',reviewed_evidence_span_ids:candidate.evidence_span_ids,state:'UNRESOLVED'},
    reviewed={process_review:null,document_review:null,adviser_review:null,unresolved:{process:[],documents:[partial],advisers:[]},
      preserved_unsupported:{process:worklist.process.unsupported,documents:worklist.documents.unsupported,advisers:worklist.advisers.unsupported}};
  assert.throws(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}),/SELECTION_PARTITION_INVALID/);
  reviewed.document_review={review:{histories:[{title_record_ref:candidate.title_record_ref,
    claim_reviews:candidate.owner_claim_ids.slice(1).map(claim_id=>({claim_id}))}]}};
  assert.doesNotThrow(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}));
  reviewed.unresolved.documents.push(structuredClone(partial));
  assert.throws(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}),/SELECTION_PARTITION_INVALID/);
  reviewed.unresolved.documents.pop();reviewed.unresolved.documents[0]={...partial,claim_id:'combined-event-claim:'+'0'.repeat(64)};
  assert.throws(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}),/SELECTION_PARTITION_INVALID/);
  reviewed.unresolved.documents[0]=partial;
  reviewed.unresolved.documents.push({...partial,item_id:'inphi-connected-view-review-item:'+'0'.repeat(64)});
  assert.throws(()=>partitionHarness.verifySelectionPartition({worklist,reviewed}),/SELECTION_PARTITION_INVALID/);
});
test('fixed zero-argument wrapper reuses an exact preview-only state and publishes the committed final package',async t=>{
  const {input,values}=fixture();t.after(()=>removeTree(input.repository_root));
  fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;input.preview_directory=input.repository_root;
  const selected=apis([]);selected.saveSharedReadingPreview=require('../lib/server/save-shared-reading-preview').saveSharedReadingPreview;
  await run(input,selected);saveFixedInput(input);selectedApis=selected;
  const result=await withFixedRoot(input.repository_root,()=>assembleFixed()),output=path.join(input.repository_root,fixedOutputDirectory),
    names=fs.readdirSync(output).sort();
  assert.deepEqual(names,['assembly-receipt.json','basis.json','preview.json','reading.json','registration.json','save-receipt.json',
    'search-binding.json','search.json']);
  assert.equal(result.reused,false);assert.equal(result.save_receipt.latest_changed,false);assert.equal(result.save_receipt.defaults_changed,false);
  assert.equal(result.save_receipt.provider_calls,0);assert.equal(result.save_receipt.registration_performed,false);
  const previewFolder=path.join(input.repository_root,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews');
  assert(fs.existsSync(path.join(previewFolder,result.save_receipt.reading_revision+'.json')));
  assert(fs.existsSync(path.join(previewFolder,result.save_receipt.reading_revision+'.basis.json')));
  assert.equal(fs.existsSync(path.join(previewFolder,'latest.json')),false);
  const again=await withFixedRoot(input.repository_root,()=>assembleFixed());assert.equal(again.reused,true);
  assert.deepEqual(again.save_receipt,result.save_receipt);
});
test('fixed wrapper rejects partial and symlinked committed input packages',async t=>{
  for(const kind of ['partial','symlink']){const {input}=fixture();t.after(()=>removeTree(input.repository_root));
    const directory=saveFixedInput(input);if(kind==='partial')fs.unlinkSync(path.join(directory,'save-receipt.json'));
    else{const target=path.join(directory,'basis.json'),replacement=path.join(input.repository_root,'replacement.json');fs.writeFileSync(replacement,'{}');
      fs.unlinkSync(target);fs.symlinkSync(replacement,target);}
    await assert.rejects(withFixedRoot(input.repository_root,()=>assembleFixed()),/COMMITTED_OUTPUT_INVALID|COMMITTED_INPUT_INVALID/);}
});
test('fixed wrapper rejects an extended input save receipt even when its content identity is resealed',async t=>{
  const {input}=fixture();t.after(()=>removeTree(input.repository_root));const directory=saveFixedInput(input),file=path.join(directory,'save-receipt.json'),
    receipt=JSON.parse(fs.readFileSync(file));delete receipt.save_id;receipt.extension='forged';receipt.save_id=contentId('inphi-reviewed-connected-reading-manifest-save',receipt);
  fs.writeFileSync(file,JSON.stringify(receipt));
  await assert.rejects(withFixedRoot(input.repository_root,()=>assembleFixed()),/COMMITTED_INPUT_INVALID/);
});
test('fixed wrapper rejects partial output and preserves a foreign replacement during failed publication',async t=>{
  if (skipWithoutLocalRun(t, '.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1')) return;
  const first=fixture();t.after(()=>removeTree(first.input.repository_root));saveFixedInput(first.input);
  fixtureAccount=first.values.basis.fact_account.account_id;fixtureSnapshot=first.values.background_snapshot;selectedApis=apis([]);
  const partial=path.join(first.input.repository_root,fixedOutputDirectory);fs.mkdirSync(partial,{recursive:true});fs.writeFileSync(path.join(partial,'basis.json'),'{}');
  await assert.rejects(withFixedRoot(first.input.repository_root,()=>assembleFixed()),/COMMITTED_OUTPUT_INVALID/);
  const second=fixture();t.after(()=>removeTree(second.input.repository_root));saveFixedInput(second.input);
  fixtureAccount=second.values.basis.fact_account.account_id;fixtureSnapshot=second.values.background_snapshot;selectedApis=apis([]);
  const output=path.join(second.input.repository_root,fixedOutputDirectory),original=fs.openSync,foreign=Buffer.from('foreign final basis');
  fs.openSync=function(file,...args){if(path.dirname(String(file))===output&&path.basename(String(file))==='save-receipt.json'){
    const target=path.join(output,'basis.json');fs.unlinkSync(target);const descriptor=original.call(fs,target,
      fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY,0o400);try{fs.writeSync(descriptor,foreign);}finally{fs.closeSync(descriptor);}
    throw Error('TEST_FINAL_FOREIGN');}return original.call(this,file,...args);};
  try{await assert.rejects(withFixedRoot(second.input.repository_root,()=>assembleFixed()),/TEST_FINAL_FOREIGN/);
    assert.deepEqual(fs.readFileSync(path.join(output,'basis.json')),foreign);assert.equal(fs.existsSync(path.join(output,'save-receipt.json')),false);
    assert.equal(fs.readdirSync(path.dirname(output)).some(name=>name.startsWith('.inphi-reviewed-connected-reading-final-20261027-v1.stage-')),false);
  }finally{fs.openSync=original;if(fs.existsSync(output))fs.chmodSync(output,0o700);}
});
test('post-open write and fsync failures remove the owned partial output and sibling stage',async t=>{
  for(const failure of ['write','fsync']){const {input,values}=fixture();t.after(()=>removeTree(input.repository_root));saveFixedInput(input);
    fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;selectedApis=apis([]);
    const output=path.join(input.repository_root,fixedOutputDirectory),parent=path.dirname(output),originalOpen=fs.openSync,
      originalWrite=fs.writeFileSync,originalSync=fs.fsyncSync;let targetDescriptor=null;
    fs.openSync=function(file,...args){const descriptor=originalOpen.call(this,file,...args);
      if(path.dirname(String(file))===output&&path.basename(String(file))==='preview.json')targetDescriptor=descriptor;return descriptor;};
    fs.writeFileSync=function(target,...args){if(failure==='write'&&target===targetDescriptor)throw Error('TEST_FINAL_WRITE');
      return originalWrite.call(this,target,...args);};
    fs.fsyncSync=function(target,...args){if(failure==='fsync'&&target===targetDescriptor)throw Error('TEST_FINAL_FSYNC');
      return originalSync.call(this,target,...args);};
    try{await assert.rejects(withFixedRoot(input.repository_root,()=>assembleFixed()),new RegExp(`TEST_FINAL_${failure.toUpperCase()}`));
      assert.equal(fs.existsSync(output),false);
      assert.equal(fs.readdirSync(parent).some(name=>name.startsWith('.inphi-reviewed-connected-reading-final-20261027-v1.stage-')),false);
    }finally{fs.openSync=originalOpen;fs.writeFileSync=originalWrite;fs.fsyncSync=originalSync;}
  }
});
test('fixed wrapper rejects a symlinked final output directory',async t=>{
  const {input,values}=fixture();t.after(()=>removeTree(input.repository_root));saveFixedInput(input);
  fixtureAccount=values.basis.fact_account.account_id;fixtureSnapshot=values.background_snapshot;selectedApis=apis([]);
  const target=path.join(input.repository_root,'.extract-runs/foreign-final');fs.mkdirSync(target,{recursive:true});
  fs.symlinkSync(target,path.join(input.repository_root,fixedOutputDirectory));
  await assert.rejects(withFixedRoot(input.repository_root,()=>assembleFixed()),/COMMITTED_OUTPUT_INVALID/);
});
test('production export does not expose dependency replacement',async()=>{const production=require('../scripts/experiments/assemble-inphi-reviewed-connected-reading.cjs');
  assert.deepEqual(Object.keys(production).sort(),['SCHEMA','assembleAndSaveFixedInphiReviewedConnectedReading','assembleInphiReviewedConnectedReading',
    'prepareAndSaveFixedInphiAccountConcision','reconstructFixedInphiReviewedConnectedReadingForConcision']);
  await assert.rejects(production.reconstructFixedInphiReviewedConnectedReadingForConcision(null),/ARGUMENTS_INVALID/);
});
