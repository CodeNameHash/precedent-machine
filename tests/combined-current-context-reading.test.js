'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const replayPath=path.resolve(__dirname,'../.extract-runs/combined-current-context-final-20260914/replay.cjs');
const correctionPath=path.resolve(__dirname,'../.extract-runs/combined-party3-participant-source-correction-20260914/prepare.cjs');
test('source-corrected identity context retains native and agent origins separately without adding Process claims',{
  skip:!fs.existsSync(correctionPath)
},()=>{
  const value=require(correctionPath).replay();
  const {rebindReviewedCurrentContextReading:rebind}=require('../lib/server/combined-current-context-reading');
  const result=rebind(value),history=result.basis.context_reading_rebindings.at(-1).history;
  assert.equal(result.receipt.context_application.id_changes.length,2);
  assert.equal(result.receipt.output_origin,'RECORDED_MODEL_PLUS_EXPLICIT_AGENT_SOURCE_CORRECTION');
  assert.equal(result.receipt.original_native_files,'UNCHANGED');
  assert.notEqual(result.receipt.original_native_output_sha256,result.receipt.applied_output_sha256);
  assert.deepEqual(history.native_output,value.native_output);
  assert.deepEqual(history.native_output.context_edges[0],history.output.context_edges[0]);
  assert.equal(history.source_correction.reviewer_kind,'AGENT_SOURCE_CORRECTION');
  assert.deepEqual(result.receipt.native_lineage,value.native_lineage);
  assert.equal(result.receipt.context_purposes.length,1);
  assert.equal(result.receipt.context_purposes[0].purpose,'PARTICIPANT_IDENTITY_ONLY');
  assert.deepEqual(result.receipt.context_purposes[0].excluded_inferences,
    ['AGREEMENT_GOVERNS_ACTIVITY','CAUSATION','TIMING','OWNERSHIP','BID']);
  assert.equal(result.receipt.remaining_process_links.length,2);
  assert.equal(result.receipt.remaining_process_links.filter(row=>row.context_purposes.length).length,1);
  assert.deepEqual(result.basis.layout.views.process,value.input.basis.layout.views.process);
  assert.deepEqual(result.basis.account_summary_records,value.input.basis.account_summary_records);
  const {source_correction,...missing}=value;
  assert.throws(()=>rebind(missing),/SOURCE_CORRECTION_REQUIRED/);
  assert.throws(()=>rebind({...value,native_lineage:{}}),/SOURCE_CORRECTION_REQUIRED/);
  for(const key of ['generation_id','native_final_sha256','parsed_sha256','transport_sha256','result_sha256','usage']){
    const incomplete=structuredClone(value.native_lineage);delete incomplete[key];
    assert.throws(()=>rebind({...value,native_lineage:incomplete}),/SOURCE_CORRECTION_REQUIRED/);
  }
  const fake={...value,output:structuredClone(value.output)};
  fake.output.context_edges[1].rationale='The agreement governed the presentation.';
  assert.throws(()=>rebind(fake),/SOURCE_CORRECTION_CHANGED/);
  assert.throws(()=>rebind({...value,lineage:{...value.lineage,output_origin:'RECORDED_MODEL'}}),/SOURCE_CORRECTION_CHANGED/);
});
test('actual supported context rebuild preserves all wording and origin while rebinding current proof IDs',{
  skip:!fs.existsSync(replayPath)
},()=>{
  const {rebindReviewedCurrentContextReading,validateReboundCurrentContextReading}=require('../lib/server/combined-current-context-reading');
  const input=require(replayPath).replay(),before=structuredClone(input.input.basis);
  const result=rebindReviewedCurrentContextReading(input);
  assert.deepEqual(input.input.basis,before);
  assert.equal(result.state,'READING_REBOUND_SEARCH_REQUIRED');
  assert.equal(result.receipt.native_lineage.provider_calls,1);
  assert.equal(result.receipt.native_lineage.elapsed_ms,68260);
  assert.equal(result.receipt.native_lineage.usage.output_tokens,2175);
  assert.equal(result.receipt.context_application.id_changes.length,1);
  assert.equal(result.receipt.search_state,'REBUILD_REQUIRED');
  assert.deepEqual(result.basis.fact_account,before.fact_account);
  for(const key of ['source_account','source_index','semantic_review','reference_limitations','original_generations',
    'original_generation_runs','account_summary_records','account_summary_applications','account_summary_output_lineage',
    'view_classification_records','reading_relationship_reviews','proposal_chart_reuse_receipts'])assert.deepEqual(result.basis[key],before[key]);
  assert.notEqual(result.basis.adviser_work_reviews[0].review_id,before.adviser_work_reviews[0].review_id);
  assert.notEqual(result.basis.document_history_reviews[0].review_id,before.document_history_reviews[0].review_id);
  assert.equal(result.basis.adviser_work_reviews[0].event_account_id,result.basis.event_account.event_account_id);
  assert.equal(result.basis.document_history_reviews[0].event_account_id,result.basis.event_account.event_account_id);
  assert.equal(result.reading.draft.events.length,119);
  assert.equal(result.receipt.remaining_process_links.length,1);
  assert.equal(result.receipt.remaining_process_links[0].state,'CHECKED_VIEW_LINK_REQUIRED');
  assert.equal(result.basis.canonical_bytes,undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(result.basis))<16000000);
  assert.equal(validateReboundCurrentContextReading({...input,candidate:result}),true);
  for(const change of [value=>value.basis.layout.events[0].title_claim_id='wrong',
    value=>value.basis.event_account.events[0].members.pop(),
    value=>value.basis.account_summary_records[0].output.events[0].outcome='UNRESOLVED',
    value=>value.receipt.native_lineage.elapsed_ms=0]){
    const candidate=structuredClone(result);change(candidate);
    assert.throws(()=>validateReboundCurrentContextReading({...input,candidate}),/REBOUND_CHANGED/);
  }
});
test('context successor rebuilds Search and reopens normal registered detail from temporary saved files',{
  skip:!fs.existsSync(replayPath)
},async t=>{
  const context_replay=fs.existsSync(correctionPath)?require(correctionPath).replay():require(replayPath).replay(),basis=context_replay.input.basis;
  const read=file=>JSON.parse(fs.readFileSync(path.resolve(file)));
  const rootFolder='.extract-runs/combined-product-metsera-20260913';
  const packageFolder='.extract-runs/combined-final-private-view-successor-20260914';
  const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
  const {loadSavedPreparation}=require('../scripts/experiments/prepare-metsera-combined-search.cjs');
  const {applyContext,save}=require('../scripts/experiments/prepare-final-view-successor.cjs');
  const registration=read(packageFolder+'/registration.json'),search_binding=read(packageFolder+'/search-binding.json');
  const prepared={basis,reading:createCombinedLawyerReadingDraft(basis),registration,search_binding,
    preview:read(rootFolder+'/lawyer-reading-previews/'+registration.reading_revision+'.json'),
    search:loadSavedPreparation({directory:path.resolve(rootFolder,'combined-search-versions'),preparation_id:search_binding.preparation_id}),
    receipt:read(packageFolder+'/composition-receipt.json')};
  const snapshot=read('.extract-runs/combined-summer-diligence-repair-20260914/grouping/combined-event-grouping-request:d0133de2fb6a5d270e62363dc03f7b32d473ce8835bfa58fc7fc31f645b49a05/selection-snapshot.json');
  const result=applyContext({prepared,context_replay,snapshot});
  assert.notEqual(result.search.index.index_id,prepared.search.index.index_id);
  assert.equal(result.search.index.event_account_id,result.basis.event_account.event_account_id);
  assert.equal(result.search_binding.reading_revision,result.reading.revision);
  assert.equal(result.receipt.meaning_answer_reuse,'REQUIRES_EXACT_DEPENDENCY_CHECK');
  assert.throws(()=>applyContext({prepared:{...prepared,reading:{...prepared.reading,revision:'bad'}},context_replay,snapshot}),/CONTEXT_PARENT_CHANGED/);
  const temporary=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'current-context-delivery-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const sourceFile=path.join(temporary,rootFolder,'local-source-bundle.json');fs.mkdirSync(path.dirname(sourceFile),{recursive:true});
  fs.copyFileSync(path.join(rootFolder,'local-source-bundle.json'),sourceFile);
  save({prepared:result,directory:temporary,package_directory:path.join(temporary,'checked-package')});
  const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  const {createRegisteredCombinedReadingSearchRuntime}=require('../lib/server/registered-combined-reading-search');
  const runtime=createRegisteredCombinedReadingRuntime({directory:temporary,registrations:[result.registration]});
  const selection=selectionOf(result.registration),page=await runtime.readPage(selection);
  assert.equal(page.binding.event_account_id,result.basis.event_account.event_account_id);
  const common={revision:result.reading.revision,preview_id:result.preview.preview_id};
  for(const changed of result.receipt.context_rebind_receipt.context_application.id_changes){
    const detail=await runtime.demand(selection,{...common,mode:'events',event_id:changed.event_id});
    assert.ok(detail);
  }
  for(const view of ['process','advisers','documents'])assert.ok(await runtime.demand(selection,{...common,mode:'view',view}));
  const search=createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime,searchBindings:[result.search_binding],
    loadSearch:preparation_id=>loadSavedPreparation({directory:path.join(temporary,rootFolder,'combined-search-versions'),preparation_id})});
  assert.equal((await search.metadata(selection)).indexId,result.search.index.index_id);
  assert.ok((await search.search(selection,{index:result.search.index.index_id,q:'closing certainty'})).results.length);
  await assert.rejects(()=>search.search(selection,{index:prepared.search.index.index_id,q:'closing certainty'}),/INDEX_CHANGED/);
  await assert.rejects(()=>runtime.readPage({...selection,reading_revision:prepared.reading.revision}),/SELECTION_MISMATCH/);
  assert.equal(fs.existsSync(path.join(temporary,rootFolder,'lawyer-reading-preview-latest.json')),false);
  assert.equal(fs.existsSync(path.join(temporary,rootFolder,'lawyer-reading-notes')),false);
});
