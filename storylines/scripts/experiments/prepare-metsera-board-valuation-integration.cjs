'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'../..'),destination='.extract-runs/metsera-board-valuations-20261018';
const parentDirectory='.extract-runs/metsera-board-premiums-20261018';
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file)));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
function write(file,value){
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)+'\n'),name=path.join(root,file);
  fs.mkdirSync(path.dirname(name),{recursive:true});
  try{fs.writeFileSync(name,bytes,{flag:'wx',mode:0o600});}
  catch(error){if(error.code!=='EEXIST'||!fs.readFileSync(name).equals(bytes))throw error;}
}
async function prepare(){
  const pkg=read(destination+'/runtime-package.json'),registration=pkg.registration;
  const parentPkg=read(parentDirectory+'/runtime-package.json');
  const basis=read(destination+'/previews/'+registration.reading_revision+'.basis.json');
  const parentBasis=read(parentDirectory+'/previews/'+parentPkg.registration.reading_revision+'.basis.json');
  for(const key of ['source_account','fact_account','event_account','source_index','semantic_review'])assert.deepEqual(basis[key],parentBasis[key]);
  const reading=read(destination+'/reading.json'),parentReading=read(parentDirectory+'/reading.json');
  assert.deepEqual(reading.draft,parentReading.draft);
  const oldBinding=read('server-data/metsera-board-premiums-search-binding.json');
  const searchDirectory=path.join(root,'.extract-runs/combined-product-metsera-20260913/combined-search-versions');
  const S=require('./prepare-metsera-combined-search.cjs');
  const parent=S.loadSavedPreparation({directory:searchDirectory,preparation_id:oldBinding.preparation_id});
  const R=require('../../lib/server/registered-combined-reading-runtime');
  const canonical_bytes=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,R.SOURCE_DIRECTORY)}).readCanonicalBytes();
  const snapshot=read('.extract-runs/combined-summer-diligence-repair-20260914/grouping/combined-event-grouping-request:d0133de2fb6a5d270e62363dc03f7b32d473ce8835bfa58fc7fc31f645b49a05/selection-snapshot.json');
  assert.deepEqual(require('../../lib/server/combined-search').createCombinedSearchIndex({...basis,background_source:{snapshot,canonical_bytes}}),parent.index);
  const body={...omit(parent.preparation,['preparation_id']),reading_revision:reading.revision};
  const prepared={...parent,preparation:{...body,preparation_id:contentId('metsera-combined-search-preparation',body)}};
  const binding={...oldBinding,registration_id:registration.registration_id,reading_revision:reading.revision,
    preparation_id:prepared.preparation.preparation_id};
  const answer_input=require('./prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory:root});
  const view=value=>({sourceMode:'shared',revision:value.revision,draft:value.draft,
    factAccountId:parent.index.fact_account_id,sourceAccountId:parent.index.source_account_id,eventAccountId:parent.index.event_account_id});
  const catalogue=read('server-data/metsera-board-clarity-checked-search-questions.json');
  const supplement=read('server-data/metsera-board-clarity-checked-search-supplements.json');
  const reuse=require('../../lib/server/checked-search-review-rebind').prepareCheckedSearchReviewReuse({
    parent_index:parent.index,current_index:prepared.index,parent_preview:view(parentReading),preview:view(reading),answer_input,catalogue,supplement});
  assert.deepEqual(reuse.catalogue,catalogue);assert.deepEqual(reuse.supplement,supplement);
  const C=require('../../lib/server/compiled-registered-reading');
  const {value,bytes}=await C.buildCompiledRegisteredReadingPackage({directory:root,registration,
    sourceDirectory:R.SOURCE_DIRECTORY,previewDirectory:destination+'/previews'});
  const parentValue=read(parentDirectory+'/integration.json');
  const oldResolver=C.loadCompiledRegisteredReadingResolver({directory:root,registration:parentPkg.registration,compiled:parentValue.compiled});
  const review=read('server-data/metsera-proposal-history-review.json');
  assert.equal(review.reading_revision,parentReading.revision);
  for(const row of [...review.entries,...review.audited_excluded_events]){
    const prior=(await oldResolver.resolveEventDetail({...R.selectionOf(parentPkg.registration),event_id:row.event_id})).event_detail;
    const next=value.event_details.find(detail=>detail.event.event_id===row.event_id);
    assert.equal(row.detail_id,prior.detail_id);
    assert.deepEqual(omit(next,['binding','detail_id']),omit(prior,['binding','detail_id']));
  }
  const {review_id,...reviewBody}=review;
  assert.equal(review_id,contentId('proposal-history-presentation-review',reviewBody));
  const successorReview={...reviewBody,reading_revision:reading.revision};
  for(const key of ['entries','audited_excluded_events'])successorReview[key]=review[key].map(row=>({...row,
    detail_id:value.event_details.find(detail=>detail.event.event_id===row.event_id).detail_id}));
  successorReview.review_id=contentId('proposal-history-presentation-review',successorReview);
  const history=require('../../lib/server/combined-proposal-history-presentation').prepareProposalHistoryPresentation({
    preview:value.preview,details:value.event_details,review:successorReview,sources:value.sources});
  assert.equal(history.entries.length,21);assert.equal(history.entries.find(row=>row.eligibility==='AGENT_SOURCE_REVIEW').counterparty,'Pfizer');
  const compiled={path:'.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json',sha256:sha(bytes)};
  S.savePreparation(prepared,searchDirectory);write(compiled.path,bytes);
  const resolved=await C.loadCompiledRegisteredReadingResolver({directory:root,registration,compiled}).resolvePreview(R.selectionOf(registration));
  require('../../lib/server/registered-combined-reading-search').validatePrepared(prepared,resolved.binding,binding);
  const bindingPath='server-data/metsera-board-valuations-search-binding.json';
  const historyPath='server-data/metsera-board-valuations-proposal-history-review.json';
  write(bindingPath,binding);write(historyPath,successorReview);
  const searchPrefix='.extract-runs/combined-product-metsera-20260913/combined-search-versions/'+prepared.preparation.preparation_id.split(':')[1];
  const files=[compiled.path,...value.inputs.map(row=>row.path),...Object.keys(answer_input.input_files_sha256),
    ...['preparation.json','search-index.json','semantic-review.json'].map(name=>searchPrefix+'/'+name),bindingPath,historyPath,
    'server-data/metsera-board-clarity-checked-search-questions.json','server-data/metsera-board-clarity-checked-search-supplements.json'];
  const trace=[...new Set(files)].sort().map(file=>({path:file,bytes:fs.statSync(path.join(root,file)).size,
    sha256:sha(fs.readFileSync(path.join(root,file)))}));
  const receipt={schema:'metsera-board-valuation-integration/1',registration,compiled,search_binding:binding,
    checked_review_reuse:reuse.receipt,proposal_history_reuse:{parent_review_id:review_id,review_id:successorReview.review_id,
      unchanged_selected_content:true,unchanged_source_decisions:true},event_count:value.event_details.length,source_count:value.sources.length,
    search_content_unchanged:true,provider_calls:0,default_selection_changed:false,deployed:false};
  write(destination+'/integration.json',receipt);write(destination+'/input-trace-allowlist.json',trace);
  return receipt;
}
module.exports={prepare};
if(require.main===module)prepare().then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error);process.exitCode=1;});
