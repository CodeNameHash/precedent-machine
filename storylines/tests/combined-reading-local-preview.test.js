'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {prepareCombinedReadingLocalPreview:prepare,saveCombinedReadingLocalPreview:save,
  loadCombinedReadingLocalPreview:load}=require('../lib/server/combined-reading-local-preview');
const {SHARED_PREVIEW_VERSIONS_RELATIVE_PATH:FOLDER,SHARED_PREVIEW_LATEST_RELATIVE_PATH:LATEST}=require('../lib/server/lawyer-reading-preview');
const {loadLawyerReadingPreview}=require('../lib/server/lawyer-reading-preview');
const {loadLocalSearchSelection}=require('../lib/server/combined-reading-search');
const {buildCombinedReadingViewLinkRequest}=require('../lib/server/combined-reading-view-linking');
const product=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913');
const original='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const file=path.join(product,'lawyer-reading-previews',original+'.basis.json');
const present=fs.existsSync(file);let cached;
function fixture(){
  if(!cached){
    const basis=JSON.parse(fs.readFileSync(file,'utf8'));
    basis.layout.views={process:[],documents:[],advisers:[]};delete basis.layout.layout_id;
    basis.layout.layout_id=contentId('combined-lawyer-reading-layout',basis.layout);
    const review={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:basis.fact_account.account_id,
      source_account_id:basis.fact_account.source_account_id,assessments:[],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
    basis.semantic_review={...review,review_id:contentId('combined-semantic-review',review)};
    const reading={...createCombinedLawyerReadingDraft(basis),source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
    // Test metadata exercises delivery only, not the provider provenance check in the assembly runner.
    reading.generation_lineage=[{current_fact_account_id:basis.fact_account.account_id,
      selected_event_ids:reading.draft.events.map(row=>row.id)}];
    basis.generation_runs=[{generation_id:'synthetic-test-run',request_sha256:'a'.repeat(64),result_sha256:'b'.repeat(64),native_final_sha256:'c'.repeat(64)}];
    const binding={schema:'reviewed-grouping-reading-basis/1',fact_account_id:basis.fact_account.account_id,
      source_account_id:basis.fact_account.source_account_id,event_account_id:basis.event_account.event_account_id,
      grouping_preparation_id:'test-reviewed-preparation'};
    const owned=new Set(basis.event_account.events.flatMap(event=>event.members.map(row=>row.record_ref.record_id)));
    const contexts=new Set(basis.event_account.events.flatMap(event=>event.context.map(row=>row.record_ref.record_id)));
    const records=basis.fact_account.records.map(row=>({record_ref:row.record_ref,state:owned.has(row.record_ref.record_id)?'OWNED'
      :contexts.has(row.record_ref.record_id)?'CONTEXT_ONLY':'UNRESOLVED_HELD'}));
    const counts=Object.fromEntries(['OWNED','CONTEXT_ONLY','UNRESOLVED_HELD','PENDING'].map(state=>[state,records.filter(row=>row.state===state).length]));
    const coverage={schema:'existing-deal-grouping-coverage/1',fact_account_id:binding.fact_account_id,source_account_id:binding.source_account_id,
      event_account_id:binding.event_account_id,preparation_id:binding.grouping_preparation_id,
      disposition_coverage:'COMPLETE',counts,records,human_review:'NOT_REVIEWED',fact_acceptance:false};
    binding.coverage_audit_id=contentId('existing-deal-grouping-coverage',coverage);
    basis.reviewed_grouping_binding={...binding,binding_id:contentId('reviewed-grouping-reading-basis',binding)};
    basis.grouping_coverage=coverage;
    const preview=JSON.parse(fs.readFileSync(path.join(product,'lawyer-reading-previews',original+'.json'),'utf8'));
    const source_units=preview.sourceUnits.map((row,index)=>({...row,source_unit_id:basis.source_index.source_units[index].source_unit_id}));
    const snapshot=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true})
      .getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
    cached={assembled:{reading,basis,source_units,coverage},background_source:{snapshot,
      canonical_bytes:loadLocalSourceBundle({directory:product}).readCanonicalBytes()}};
  }
  return {assembled:structuredClone(cached.assembled),background_source:cached.background_source};
}
function temporary(t){const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'combined-local-preview-')));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return directory;}

test('preparation preserves selected facts and claims and pairs all source paragraphs with exact search IDs',{skip:!present},()=>{
  const input=fixture(),before=JSON.stringify(input.assembled),result=prepare(input);
  assert.equal(JSON.stringify(input.assembled),before);
  assert.deepEqual(result.basis.fact_account,input.assembled.basis.fact_account);
  assert.deepEqual(result.basis.event_account,input.assembled.basis.event_account);
  assert.equal(result.preview.sourceUnits.length,95);
  assert.equal(result.search_index.event_account_id,result.preview.event_account_id);
  assert.equal(result.search_index.fact_account_id,result.preview.fact_account_id);
  assert.equal(result.preview.draft.events.length,input.assembled.reading.draft.events.length);
  assert.equal(Object.hasOwn(result.preview,'preview_status'),false);
  assert(result.basis.view_derivation.unsupported_candidates.length>0);
  assert.equal(result.receipt.unsupported_view_candidate_count,result.basis.view_derivation.unsupported_candidates.length);
  assert.equal(result.receipt.human_review,'NOT_REVIEWED');assert.equal(result.receipt.fact_acceptance,false);
});

test('immutable alternate round trip preserves latest and supplies paired detail and search',{skip:!present},async t=>{
  const input=fixture(),directory=temporary(t),folder=path.join(directory,FOLDER);
  fs.mkdirSync(folder,{recursive:true});
  const pointer=Buffer.from('existing selection must remain byte exact\n');
  fs.writeFileSync(path.join(directory,LATEST),pointer);
  const result=save({directory,...input}),second=save({directory,...input});
  assert.deepEqual(second,result);assert.equal(result.selected_as_latest,false);
  assert.deepEqual(fs.readFileSync(path.join(directory,LATEST)),pointer);
  const loaded=await load({directory,revision:result.revision});
  assert.strictEqual(await load({directory,revision:result.revision}),loaded);
  assert(Object.isFrozen(loaded));assert(Object.isFrozen(loaded.search_index.records));
  assert.throws(()=>{loaded.search_index.records.push({});},TypeError);
  assert.equal(loaded.preview.revision,result.revision);assert.equal(loaded.reading.revision,result.revision);
  assert.equal(loaded.prepared_detail.reading_revision,result.revision);
  assert.equal(loaded.prepared_detail.getEventDetail(loaded.reading.draft.events[0].id).event.event_id,loaded.reading.draft.events[0].id);
  assert.equal(loaded.prepared_detail.getSourceParagraph(94).index,94);
  assert.equal(loaded.preparationId,result.delivery_id);
  assert.equal(loaded.search_index.index_id,result.search_index_id);
  assert.equal(loaded.search_index.background_passages.length,95);
  assert.equal(loaded.unsupported_candidates.length,loaded.receipt.unsupported_view_candidate_count);
  assert.deepEqual(loaded.basis.event_account,input.assembled.basis.event_account);
  const selection=await loadLocalSearchSelection(result.revision,{
    load:()=>{throw Error('Legacy search must not load for registered delivery');},
    loadPreview:options=>loadLawyerReadingPreview({...options,directory}),
    loadPinned:options=>load({...options,directory})});
  assert.equal(selection.preview.revision,result.revision);
  assert.equal(selection.prepared.index.index_id,result.search_index_id);
  assert.equal(selection.prepared.preparation.preparation_id,result.delivery_id);
});

test('only an absent delivery receipt permits the distinct unregistered outcome',{skip:!present},async t=>{
  const directory=temporary(t),input=fixture(),result=save({directory,...input}),folder=path.join(directory,FOLDER);
  await load({directory,revision:result.revision});
  const receipt=path.join(folder,result.revision+'.delivery.json'),saved=fs.readFileSync(receipt);
  fs.unlinkSync(receipt);
  await assert.rejects(load({directory,revision:result.revision}),{code:'COMBINED_LOCAL_PREVIEW_DELIVERY_NOT_REGISTERED'});
  fs.writeFileSync(receipt,saved);
  const search=path.join(folder,result.revision+'.search.json'),searchBytes=fs.readFileSync(search);
  fs.unlinkSync(search);
  await assert.rejects(load({directory,revision:result.revision}),error=>error.code==='ENOENT');
  fs.writeFileSync(search,Buffer.concat([searchBytes,Buffer.from(' ')]));
  await assert.rejects(load({directory,revision:result.revision}),{code:'COMBINED_LOCAL_PREVIEW_FILE_BINDING_CHANGED'});
  await assert.rejects(load({directory,revision:'latest'}),{code:'COMBINED_LOCAL_PREVIEW_EXPLICIT_REVISION_REQUIRED'});
});

test('stale grouping, missing lineage, changed first or last source and incomplete coverage fail before saving',{skip:!present},t=>{
  const directory=temporary(t);
  for(const change of [input=>input.assembled.basis.reviewed_grouping_binding.fact_account_id='old',
    input=>input.assembled.reading.generation_lineage=[],input=>input.assembled.coverage.counts.PENDING=1,
    input=>input.assembled.source_units[0].text+=' changed',input=>input.assembled.source_units[94].text+=' changed']){
    const input=fixture();change(input);
    assert.throws(()=>save({directory,...input}),/GROUPING_BINDING_INVALID|GENERATION_LINEAGE_INVALID|SOURCE_UNITS_CHANGED/);
  }
  assert.deepEqual(fs.readdirSync(directory),[]);
});

test('an existing immutable file mismatch is refused without overwriting any saved bytes',{skip:!present},t=>{
  const directory=temporary(t),input=fixture(),result=save({directory,...input});
  const search=path.join(directory,FOLDER,result.revision+'.search.json'),changed=Buffer.from('existing changed bytes');
  fs.writeFileSync(search,changed);
  assert.throws(()=>save({directory,...input}),{code:'COMBINED_LOCAL_PREVIEW_SAVED_CONTENT_CHANGED'});
  assert.deepEqual(fs.readFileSync(search),changed);assert(!fs.existsSync(path.join(directory,LATEST)));
});

function classificationFixture(){
  const input=fixture(),initial=prepare(input),record=initial.basis.fact_account.records.find(row=>
    row.record_ref.record_id==='candidate:d706464a263a777ce835b10ab2c4affbf7c521855ab6f635d1a62af383672da5');
  const source_units=initial.search_index.background_passages;
  const request=buildCombinedReadingViewLinkRequest({basis:initial.basis,source_units,
    canonical_bytes:input.background_source.canonical_bytes,items:[{view:'process',record_ref:record.record_ref}],
    identity_scope:'CLASSIFY_SELECTED_RECORD_ONLY'}),item=request.items[0],identity=item.identity_options[0];
  const output={schema:request.output_schema,request_id:request.request_id,decisions:[{item_id:item.item_id,state:'SUPPORTED',
    identity_record_ref:item.record_ref,party_label:'Party 7',reason:'Test-only review application fixture.',
    relationship_claim:{owner_event_id:identity.eligible_claim_owner_event_ids[0],text:'Party 7 was a participant in this disclosed contact.',
      references:[{record_ref:item.record_ref,evidence_span_ids:record.selected_evidence_span_ids}]}}]};
  const body={schema:'combined-reading-classification-review/1',request_id:request.request_id,
    output_id:contentId('combined-reading-view-link-output',output),parent_layout_id:initial.basis.layout.layout_id,
    reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false,
    decisions:[{item_id:item.item_id,state:'SUPPORTED',evidence_span_ids:record.selected_evidence_span_ids,
      rationale:'Synthetic recorded review used to test binding, not an actual saved source-review artefact.'}]};
  return {...input,classifications:[{request,output,review:{...body,review_id:contentId('combined-reading-classification-review',body)},source_units}],initial};
}

test('registration replays explicit same-record classification after direct views and saves paired lineage',{skip:!present},async t=>{
  const {initial,...input}=classificationFixture(),directory=temporary(t),before=JSON.stringify(input.assembled);
  const prepared=prepare(input),saved=save({directory,...input}),loaded=await load({directory,revision:saved.revision});
  assert.notEqual(prepared.preview.revision,initial.preview.revision);
  assert.deepEqual(prepared.basis.fact_account,initial.basis.fact_account);
  assert.deepEqual(prepared.basis.event_account,initial.basis.event_account);
  assert.deepEqual(prepared.basis.layout.events,initial.basis.layout.events);
  assert.equal(prepared.basis.layout.views.process.length,initial.basis.layout.views.process.length+1);
  assert(prepared.preview.viewSelections.process.some(row=>row.party==='Party 7'));
  assert.equal(prepared.receipt.original_delivery.revision,initial.preview.revision);
  assert.equal(prepared.receipt.classification_application_ids.length,1);
  assert.deepEqual(prepared.basis.view_classification_records,input.classifications);
  assert.equal(loaded.unsupported_candidates.length,initial.receipt.unsupported_view_candidate_count-1);
  assert.equal(loaded.search_index.event_account_id,loaded.reading.event_account_id);
  assert.equal(loaded.prepared_detail.reading_revision,saved.revision);
  assert.equal(JSON.stringify(input.assembled),before);assert(!fs.existsSync(path.join(directory,LATEST)));
});

test('changed classification review or an old request layout fails before any preview file is written',{skip:!present},t=>{
  const {initial,...input}=classificationFixture(),directory=temporary(t);
  const changed={...input,classifications:structuredClone(input.classifications)};
  changed.classifications[0].review.decisions[0].rationale+=' altered';
  assert.throws(()=>save({directory,...changed}),/REVIEW_CHANGED/);
  const stale={...input,classifications:structuredClone(input.classifications)};
  stale.classifications[0].request.binding.layout_id=initial.basis.layout.parent_layout_id||'old layout';
  assert.throws(()=>save({directory,...stale}),/REQUEST_CHANGED/);
  assert.deepEqual(fs.readdirSync(directory),[]);
});
