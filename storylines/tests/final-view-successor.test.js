'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {prepare,save}=require('../scripts/experiments/prepare-final-view-successor.cjs');
test('history composition allows only the reviewed appended claims and preserves every existing field',()=>{
  const {verifyAddedProcessClaims}=require('../scripts/experiments/prepare-final-view-successor.cjs');
  const before={event_account_id:'old',fact_account_id:'facts',events:[{event_id:'event',membership_id:'member',anchor:{record_id:'a'},
    members:[{record_id:'a'}],context:[{record_id:'b'}],claims:[{claim_id:'old',text:'Original'}],
    presentation:{membership:{state:'DRAFT'},displayable_claim_ids:['old'],held_claim_ids:[]}}]};
  const after=structuredClone(before);after.event_account_id='new';after.events[0].claims.push({claim_id:'link',text:'Relationship'});
  after.events[0].presentation.displayable_claim_ids.push('link');
  const receipt={added_relationship_claims:1,applied:[{event_id:'event',claim_id:'link'}]};
  assert.deepEqual(verifyAddedProcessClaims(before,after,receipt),['link']);
  for(const mutate of [x=>x.events[0].context.push({record_id:'invented'}),x=>x.events[0].claims[0].text='Edited',
    x=>x.events[0].membership_id='other',x=>x.events[0].presentation.held_claim_ids.push('old'),x=>x.fact_account_id='other']){
    const bad=structuredClone(after);mutate(bad);assert.throws(()=>verifyAddedProcessClaims(before,bad,receipt),/HISTORY_/);
  }
  assert.throws(()=>verifyAddedProcessClaims(before,after,{...receipt,applied:[]}),/UNREVIEWED_CLAIM/);
  assert.throws(()=>verifyAddedProcessClaims(before,after,{...receipt,added_relationship_claims:0}),/COUNT_CHANGED/);
});
const {createRegisteredCombinedReadingRuntime,selectionOf,SOURCE_DIRECTORY}=require('../lib/server/registered-combined-reading-runtime');
const {createRegisteredCombinedReadingSearchRuntime}=require('../lib/server/registered-combined-reading-search');
const {loadSavedPreparation}=require('../scripts/experiments/prepare-metsera-combined-search.cjs');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const present=fs.existsSync('.extract-runs/combined-process-classification-20260914/source-review.json');
let cached;function fixture(){return cached||=(prepare());}
const historyReplayPath='../.extract-runs/combined-process-history-classification-20260914/replay.cjs';
const historyPresent=fs.existsSync(path.resolve(__dirname,historyReplayPath))
  &&fs.existsSync('.extract-runs/combined-process-history-classification-20260914/source-review.json');
test('actual reviewed histories rebind adviser proof and reopen the complete successor through default registered loaders',{skip:!historyPresent},async t=>{
  const history_replay=require(historyReplayPath).replay();
  const value=prepare({history_replay,registration_key:'metsera-reviewed-process-history-test'});
  assert.equal(value.reading.draft.events.length,119);assert.equal(value.basis.fact_account.records.length,349);
  assert.equal(value.receipt.changed_event_claims,0);assert.equal(value.receipt.changed_event_memberships,0);
  assert.equal(value.receipt.added_relationship_claim_ids.length,5);
  assert.equal(value.basis.view_classification_applications.at(-1).unapplied.length,1);
  assert.notEqual(value.search.index.index_id,fixture().search.index.index_id);
  assert.equal(value.search.preparation.basis.event_account_id,value.reading.event_account_id);
  assert.equal(value.search.preparation.reading_revision,value.reading.revision);
  assert.deepEqual(value.basis.account_summary_records,fixture().basis.account_summary_records);
  assert.deepEqual(value.basis.account_summary_output_lineage,fixture().basis.account_summary_output_lineage);
  const reuse=value.basis.adviser_work_review_reuse[0];
  assert.notEqual(reuse.parent_review.review_id,reuse.current_review_id);
  assert.deepEqual(reuse.parent_review.links,value.basis.adviser_work_reviews.at(-1).links);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'final-process-history-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const sourceFile=path.join(directory,SOURCE_DIRECTORY,'local-source-bundle.json');fs.mkdirSync(path.dirname(sourceFile),{recursive:true});
  fs.copyFileSync(path.join(SOURCE_DIRECTORY,'local-source-bundle.json'),sourceFile);
  save({prepared:value,directory,package_directory:path.join(directory,'checked-package')});
  const runtime=createRegisteredCombinedReadingRuntime({directory,registrations:[value.registration]}),selection=selectionOf(value.registration);
  assert.equal((await runtime.readPage(selection)).binding.event_account_id,value.reading.event_account_id);
  const common={revision:value.reading.revision,preview_id:value.preview.preview_id};
  for(const view of ['process','advisers','documents'])assert.ok(await runtime.demand(selection,{...common,mode:'view',view}));
  const app=value.basis.view_classification_applications.at(-1);
  for(const row of app.applied)assert.ok(await runtime.demand(selection,{...common,mode:'events',event_id:row.event_id}));
  const search=createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime,searchBindings:[value.search_binding],
    loadSearch:preparation_id=>loadSavedPreparation({directory:path.join(directory,SOURCE_DIRECTORY,'combined-search-versions'),preparation_id})});
  assert.equal((await search.metadata(selection)).readingRevision,value.reading.revision);
  assert.ok((await search.search(selection,{index:value.search.index.index_id,q:'fairness'})).results.length);
  assert.equal(fs.existsSync(path.join(directory,SOURCE_DIRECTORY,'lawyer-reading-preview-latest.json')),false);
  assert.equal(fs.existsSync(path.join(directory,SOURCE_DIRECTORY,'lawyer-reading-notes')),false);
});
const correctionPath='../.extract-runs/combined-process-history-classification-20260914/source-correction.cjs';
let correctedCache;
function correctedFixture(){return correctedCache||=(prepare({history_replay:require(correctionPath).replay()}));}
test('source-corrected six-link candidate keeps the native output and separately checked Party 2 change',{skip:!fs.existsSync(path.resolve(__dirname,correctionPath))},()=>{
  const history_replay=require(correctionPath).replay(),value=correctedFixture();
  assert.equal(value.receipt.added_relationship_claim_ids.length,6);
  assert.equal(value.basis.view_classification_applications.at(-1).unapplied.length,0);
  const record=value.basis.view_classification_records.at(-1);
  assert.deepEqual(record.native_output,history_replay.native_output);
  assert.deepEqual(record.native_review,history_replay.native_review);
  assert.deepEqual(record.native_lineage,history_replay.native_lineage);
  assert.deepEqual(record.source_correction_receipt,history_replay.source_correction_receipt);
  assert.equal(record.source_correction_receipt.method,'AGENT_SOURCE_CORRECTION');
  assert.equal(record.output.decisions[3].relationship_claim.text,record.native_output.decisions[3].relationship_claim.text);
  assert.equal(record.output.decisions[3].party_label,'Party 2');
  assert.equal(record.native_output.decisions[3].party_label,'Party 2, through its Chief Executive Officer');
  assert.equal(record.native_review.decisions[3].state,'UNRESOLVED');
  assert.equal(record.review.decisions[3].state,'SUPPORTED');
  assert.deepEqual(value.reading.draft.events,fixture().reading.draft.events);
});
test('reviewed order adds only the existing FOLLOWS relationship and preserves source, history and search',{skip:!fs.existsSync('.extract-runs/combined-process-order-review-20260914/review.json')},()=>{
  const {applyOrdering}=require('../scripts/experiments/prepare-final-view-successor.cjs');
  const prepared=correctedFixture(),review=require('../.extract-runs/combined-process-order-review-20260914/review.json');
  const result=applyOrdering({prepared,review});
  for(const field of ['fact_account','event_account','source_account','source_index','account_summary_records','account_summary_output_lineage',
    'view_classification_records','adviser_work_reviews','document_history_reviews','proposal_chart_reuse_receipts'])assert.deepEqual(result.basis[field],prepared.basis[field]);
  assert.deepEqual(result.search.index,prepared.search.index);
  const ids=result.reading.draft.events.map(event=>event.id),link=review.links[0];
  assert.ok(ids.indexOf(link.to_event_id)<ids.indexOf(link.from_event_id));
  assert.notEqual(result.reading.revision,prepared.reading.revision);
  assert.equal(result.basis.reading_relationship_reviews.at(-1).review_id,review.review_id);
  assert.throws(()=>applyOrdering({prepared,review:{...review,parent_layout_id:'wrong'}}),/REVIEW_/);
});
test('checked Process then Adviser composition preserves all prior content and rebuilds exactly the same search account',{skip:!present},()=>{
  const value=fixture(),basis=value.basis;
  assert.equal(value.reading.draft.events.length,119);assert.equal(basis.fact_account.records.length,349);
  assert.equal(value.receipt.changed_event_claims,0);assert.equal(value.receipt.changed_event_memberships,0);
  assert.equal(basis.layout.views.proposal_chart.length,19);assert.equal(basis.adviser_work_reviews[0].links.length,4);
  const party=basis.layout.views.process.find(row=>row.party_label==='Party 7');
  assert.ok(party);assert.equal(party.event_ids.length,1);
  assert.equal(value.search.index.index_id,'combined-search-index:1eb4079a1a5ee8e26f73b35b24509c9072990aac66d1d82d79128ee789531020');
  assert.equal(value.receipt.search_content_unchanged,true);
  assert.equal(basis.view_classification_records.length,1);assert.ok(basis.view_classification_records[0].lineage.original_failure_sha256);
  assert.equal(basis.account_summary_output_lineage.length,1);assert.equal(basis.account_summary_records.length,1);
  assert.deepEqual(createCombinedLawyerReadingDraft(basis).viewSelections,value.reading.viewSelections);
});
test('candidate saves and reopens only under its explicit registration without changing a latest pointer',{skip:!present},async t=>{
  const value=fixture(),directory=fs.mkdtempSync(path.join(os.tmpdir(),'final-view-successor-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const sourceFile=path.join(directory,SOURCE_DIRECTORY,'local-source-bundle.json');fs.mkdirSync(path.dirname(sourceFile),{recursive:true});
  fs.copyFileSync(path.join(SOURCE_DIRECTORY,'local-source-bundle.json'),sourceFile);
  const saved=save({prepared:value,directory,package_directory:path.join(directory,'checked-package')});
  assert.equal(saved.latest_changed,false);assert.equal(fs.existsSync(path.join(directory,SOURCE_DIRECTORY,'lawyer-reading-preview-latest.json')),false);
  const runtime=createRegisteredCombinedReadingRuntime({directory,registrations:[value.registration]}),selection=selectionOf(value.registration);
  const page=await runtime.readPage(selection);assert.equal(page.binding.reading_revision,value.reading.revision);
  const common={revision:value.reading.revision,preview_id:value.preview.preview_id};
  for(const view of ['process','advisers','documents'])assert.ok(await runtime.demand(selection,{...common,mode:'view',view}));
  await assert.rejects(()=>runtime.readPage({...selection,reading_revision:value.receipt.parent_revision}),/SELECTION_MISMATCH/);
  const search=createRegisteredCombinedReadingSearchRuntime({readingRuntime:runtime,searchBindings:[value.search_binding],
    loadSearch:preparation_id=>loadSavedPreparation({directory:path.join(directory,SOURCE_DIRECTORY,'combined-search-versions'),preparation_id})});
  assert.equal((await search.metadata(selection)).readingRevision,value.reading.revision);
  assert.ok((await search.search(selection,{index:value.search.index.index_id,q:'fairness'})).results.length);
  assert.equal(fs.existsSync(path.join(directory,SOURCE_DIRECTORY,'lawyer-reading-notes')),false);
});
