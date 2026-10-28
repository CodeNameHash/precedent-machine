'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const packagePath=path.resolve(__dirname,'../.extract-runs/combined-context-product-successor-20260914/prepare.cjs');
test('saved context product resolves through default registration and local Search without injected authority',{
  skip:!fs.existsSync(path.join(path.dirname(packagePath),'registration.json'))
},async()=>{
  const registration=JSON.parse(fs.readFileSync(path.join(path.dirname(packagePath),'registration.json')));
  const expected=JSON.parse(fs.readFileSync(path.join(path.dirname(packagePath),'search-binding.json')));
  const {registeredCombinedReadingRuntime,selectionOf,METSERA_COMBINED_READING_CONTEXT_PRODUCT_20260914:actual}=require('../lib/server/registered-combined-reading-runtime');
  const runtime=registeredCombinedReadingRuntime();
  assert.deepEqual(actual,registration);
  const selection=selectionOf(registration),page=await runtime.readPage(selection);
  assert.equal(page.binding.registration_id,registration.registration_id);
  const {DEFAULT_SEARCH_BINDINGS}=require('../lib/server/registered-combined-reading-search');
  assert.deepEqual(DEFAULT_SEARCH_BINDINGS.find(row=>row.registration_id===registration.registration_id),expected);
  const loaded=await require('../lib/server/combined-reading-search').loadLocalSearchSelection(registration.reading_revision);
  assert.equal(loaded.prepared.index.index_id,expected.index_id);
  await assert.rejects(()=>runtime.readPage({...selection,registration_key:'unknown'}),/SELECTION_MISMATCH/);
});
test('actual source-reviewed Process links, letter dates and rebuilt Search survive immutable registered delivery',{
  skip:!fs.existsSync(packagePath)
},async t=>{
  const result=require(packagePath).prepare(),root='.extract-runs/combined-product-metsera-20260913';
  const prior=JSON.parse(fs.readFileSync(path.join(root,'lawyer-reading-previews',result.receipt.parent_revision+'.basis.json')));
  assert.deepEqual(result.basis.fact_account,prior.fact_account);
  assert.deepEqual(result.basis.source_account,prior.source_account);
  assert.deepEqual(result.basis.account_summary_records,prior.account_summary_records);
  assert.deepEqual(result.basis.account_summary_output_lineage,prior.account_summary_output_lineage);
  assert.equal(result.basis.canonical_bytes,undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(result.basis))<16000000);
  assert.equal(result.receipt.process_origin.method,'AGENT_SOURCE_REVIEW');
  assert.equal(result.receipt.process_origin.provider_calls,0);
  assert.equal(result.receipt.process_application.added_relationship_claims,2);
  assert.equal(result.receipt.process_application.unapplied.length,0);
  assert.deepEqual(result.receipt.remaining_process_links,[]);
  const party3=result.receipt.process_origin.proofs.find(row=>row.party==='Party 3');
  assert.equal(party3.purpose,'PARTICIPANT_IDENTITY_ONLY');
  assert.deepEqual(party3.context_restriction.excluded_inferences,['AGREEMENT_GOVERNS_ACTIVITY','CAUSATION','TIMING','OWNERSHIP','BID']);
  for(const proof of result.receipt.process_origin.proofs){
    const event=result.basis.event_account.events.find(row=>row.event_id===proof.event_id);
    const application=result.receipt.process_application.applied.find(row=>row.event_id===proof.event_id);
    assert.equal(event.claims.find(row=>row.claim_id===application.claim_id).text,proof.claim_text);
    assert.ok(result.reading.viewSelections.process.some(row=>row.party===proof.party&&row.event_ids.includes(proof.event_id)));
  }
  for(const key of ['adviser_work_reviews','document_history_reviews'])for(const review of result.basis[key]){
    assert.equal(review.event_account_id,result.basis.event_account.event_account_id);
    assert.equal(review.fact_acceptance,false);
  }
  assert.equal(result.reading.viewSelections.documents.flatMap(row=>row.document_dates||[]).length,2);
  for(const prefix of ['candidate:47be4560','candidate:89706308'])assert.equal(result.basis.fact_account.records.find(row=>row.record_ref.record_id.startsWith(prefix)).record.value.engagement_date,null);
  assert.notEqual(result.search.index.index_id,result.receipt.prior_search_index_id);
  assert.equal(result.search.index.event_account_id,result.basis.event_account.event_account_id);
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'context-product-delivery-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const bundle=path.join(temporary,root,'local-source-bundle.json');fs.mkdirSync(path.dirname(bundle),{recursive:true});
  fs.copyFileSync(path.join(root,'local-source-bundle.json'),bundle);
  const {save}=require('../scripts/experiments/prepare-final-view-successor.cjs');
  save({prepared:result,directory:temporary,package_directory:path.join(temporary,'registration')});
  const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  const runtime=createRegisteredCombinedReadingRuntime({directory:temporary,registrations:[result.registration]}),selection=selectionOf(result.registration);
  const page=await runtime.readPage(selection);assert.equal(page.binding.event_account_id,result.basis.event_account.event_account_id);
  const common={revision:result.reading.revision,preview_id:result.preview.preview_id};
  for(const view of ['process','advisers','documents'])assert.ok(await runtime.demand(selection,{...common,mode:'view',view}));
  for(const proof of result.receipt.process_origin.proofs)assert.ok(await runtime.demand(selection,{...common,mode:'events',event_id:proof.event_id}));
  const {loadSavedPreparation}=require('../scripts/experiments/prepare-metsera-combined-search.cjs');
  const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({
    readingRuntime:runtime,searchBindings:[result.search_binding],loadSearch:preparation_id=>loadSavedPreparation({directory:path.join(temporary,root,'combined-search-versions'),preparation_id})});
  assert.equal((await search.metadata(selection)).indexId,result.search.index.index_id);
  assert.ok((await search.search(selection,{index:result.search.index.index_id,q:'closing certainty'})).results.length);
  await assert.rejects(()=>search.search(selection,{index:result.receipt.prior_search_index_id,q:'closing certainty'}),/INDEX_CHANGED/);
  await assert.rejects(()=>runtime.readPage({...selection,reading_revision:result.receipt.parent_revision}),/SELECTION_MISMATCH/);
  assert.equal(fs.existsSync(path.join(temporary,root,'lawyer-reading-preview-latest.json')),false);
  assert.equal(fs.existsSync(path.join(temporary,root,'lawyer-reading-notes')),false);
});
test('existing account-bound view proofs require explicit checked rebuilding',{
  skip:!fs.existsSync(packagePath)
},()=>{
  const value=require('../.extract-runs/combined-context-process-links-20260914/prepare.cjs').replay();
  const {applyReviewedProcessViewLinks:apply}=require('../lib/server/combined-process-view-links');
  assert.throws(()=>apply(value),/ADVISER_WORK/);
  const bad={...value,review:structuredClone(value.review)};bad.review.parent_layout_id='wrong';
  assert.throws(()=>apply({...bad,rebind_existing_view_reviews:true}),/REVIEW_INVALID/);
  const stale={...value,input:{...value.input,basis:{...value.input.basis,adviser_work_reviews:structuredClone(value.input.basis.adviser_work_reviews)}}};
  stale.input.basis.adviser_work_reviews[0].links[0].claim_id='wrong';
  assert.throws(()=>apply({...stale,rebind_existing_view_reviews:true}));
});
