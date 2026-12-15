'use strict';
if (require('./helpers/local-artefacts').skipFileWithoutLocalRun(__filename,
  '.extract-runs/secureworks-prior-bid-reading-20261018',
  '.extract-runs/combined-product-secureworks-20261017',
  '.extract-runs/secureworks-combined-reuse-20261017',
  '.extract-runs/secureworks-prior-bid-corrections-20261018-v2')) return;
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {verifyReferenceCorrectionHistory:verify}=require('../lib/server/combined-reference-correction-history');
const basis=JSON.parse(fs.readFileSync('.extract-runs/secureworks-prior-bid-reading-20261018/d40ef1111a5079ae5645931a9227f594a5a9f265bcb1cb44165c82c1baffcd22.basis.json'));
const receipt=basis.reference_correction_application;
const trustedParent={file:receipt.parent_basis_file,sha256:receipt.parent_basis_sha256,revision:receipt.parent_revision,receipt_id:receipt.receipt_id};
const parentBytes=fs.readFileSync(trustedParent.file);
test('corrected saved reader verifies unchanged historical parent and both revisions',()=>{
  verify({basis,parentBytes,trustedParent,revision:receipt.successor_revision});
});
test('original detail witness replays all unchanged detail claims under corrected identifiers',()=>{
  const witness=require('../lib/server/combined-reference-correction-history').referenceCorrectionDetailWitness({
    basis,parentBytes,trustedParent,revision:receipt.successor_revision});
  assert.equal(witness.size,124);assert.equal([...witness.values()].flat().length,183);
});
test('summary request can use corrected facts without relabelling the original model output',()=>{
  const parent=JSON.parse(parentBytes),original=JSON.stringify(basis.original_generations);
  const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({
    directory:'.extract-runs/combined-product-secureworks-20261017'}).readCanonicalBytes();
  const reading=require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(basis);
  const input={reading,basis:{...basis,canonical_bytes},source_units:parent.account_summary_records.at(-1).request.source_units,
    source_outline:parent.account_summary_records.at(-1).request.source_outline.value,output_mode:'EDIT_ONLY'};
  const build=require('../lib/server/combined-reading-account-summary').buildCombinedReadingAccountSummaryRequest;
  assert.throws(()=>build(input),/REFERENCE_CORRECTION_HISTORY_REQUIRED/);
  const request=build({...input,reference_history:{parentBytes,trustedParent}});
  assert.equal(request.events.length,124);
  assert.equal(request.binding.fact_account_id,basis.fact_account.account_id);
  assert.equal(request.events.flatMap(x=>x.original_detail_claim_ids).length,183);
  assert.equal(JSON.stringify(basis.original_generations),original);
  const summary=require('../lib/server/combined-reading-account-summary');
  const output={schema:summary.EDIT_OUTPUT_SCHEMA,request_id:request.request_id,
    events:request.events.map(event=>({event_id:event.event_id,outcome:'KEEP'}))};
  const applied=summary.applyCombinedReadingAccountSummary({...input,request,output,
    reference_history:{parentBytes,trustedParent}});
  assert.deepEqual(applied.reading.draft,reading.draft);
  assert.deepEqual(applied.basis.original_generations,basis.original_generations);
  assert.equal(summary.validateAppliedCombinedReadingAccountSummary({basis:applied.basis,
    application:applied.receipt,request,output}).structural,'PASS');
});
test('normal summary launcher prepares the corrected baseline without a model call',async()=>{
  const prepared=await require('../scripts/experiments/run-combined-account-summary.cjs').prepare({
    baseline_directory:'.extract-runs/secureworks-prior-bid-reading-20261018',
    source_directory:'.extract-runs/combined-product-secureworks-20261017',
    outline_directory:'.extract-runs/secureworks-combined-reuse-20261017',output_mode:'EDIT_ONLY'});
  assert.equal(prepared.request.events.length,124);
  assert.equal(prepared.request.source_units.length,121);
  assert.equal(prepared.input.reference_history.trustedParent.receipt_id,receipt.receipt_id);
  assert.equal(prepared.input.input_files[trustedParent.file],trustedParent.sha256);
  assert.equal(prepared.request.binding.fact_account_id,basis.fact_account.account_id);
  for(const file of ['lib/server/combined-reference-correction-history.js',
    'lib/server/registered-combined-reading-runtime.js']){
    assert.equal(prepared.dependency_hashes[file],require('node:crypto').createHash('sha256')
      .update(fs.readFileSync(file)).digest('hex'));
  }
});
test('corrected facts support an unrelated detail edit with reviewed views intact and exact restoration',async()=>{
  const history={parentBytes,trustedParent};
  const witness=require('../lib/server/combined-reference-correction-history').referenceCorrectionDetailWitness({
    basis,revision:receipt.successor_revision,...history});
  const reading=require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(basis);
  const excluded=JSON.stringify(basis.layout.views)+JSON.stringify(basis.layout.events.map(row=>row.relationships));
  const event=basis.event_account.events.find(event=>event.claims.some(claim=>
    witness.get(event.event_id).includes(claim.claim_id)&&!excluded.includes(claim.claim_id)&&
    basis.layout.events.find(row=>row.event_id===event.event_id).claims.some(row=>row.claim_id===claim.claim_id&&row.card_role==='NONE')));
  const claim=event.claims.find(claim=>witness.get(event.event_id).includes(claim.claim_id)&&!excluded.includes(claim.claim_id)&&
    basis.layout.events.find(row=>row.event_id===event.event_id).claims.some(row=>row.claim_id===claim.claim_id&&row.card_role==='NONE'));
  const hash=value=>require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const body={schema:'reading-detail-text-correction/1',parent_revision:reading.revision,
    original_generations_sha256:hash(basis.original_generations),event_id:event.event_id,claim_id:claim.claim_id,
    original_claim_sha256:hash(claim),text:claim.text+' [Test-only edit, never published.]',
    rationale:'Exercise exact restoration without changing saved files.',reviewer_kind:'AGENT_SOURCE_CORRECTION',human_review:'NOT_REVIEWED',fact_acceptance:false};
  const correction={...body,correction_id:require('../lib/storylines/phase0-analysis').contentId('reading-detail-text-correction',body)};
  const api=require('../lib/server/combined-reading-detail-correction');
  const linked=basis.adviser_work_reviews[0].links[0];
  const linkedBody={...body,event_id:linked.owner_event_id,claim_id:linked.claim_id,
    original_claim_sha256:hash(linked.claim),text:linked.claim.text+' [Test-only changed review target.]'};
  assert.throws(()=>api.applyReadingDetailCorrection({basis,reading,reference_history:history,
    correction:{...linkedBody,correction_id:require('../lib/storylines/phase0-analysis').contentId('reading-detail-text-correction',linkedBody)}}),/DETAIL_ONLY_REQUIRED/);
  assert.throws(()=>api.applyReadingDetailCorrection({basis,reading,correction}),/REFERENCE_HISTORY_REQUIRED/);
  const next=api.applyReadingDetailCorrection({basis,reading,correction,reference_history:history});
  assert.doesNotThrow(()=>verify({basis:next.basis,revision:next.reading.revision,...history}));
  const altered=structuredClone(next.basis);
  altered.detail_text_correction.correction.text='Changed after recording';
  assert.throws(()=>verify({basis:altered,revision:next.reading.revision,...history}));
  assert.deepEqual(next.basis.fact_account,basis.fact_account);
  assert.deepEqual(next.basis.original_generations,basis.original_generations);
  assert.deepEqual(next.basis.document_history_reviews,basis.document_history_reviews);
  assert.deepEqual(next.reading.draft.events.map(row=>row.card),reading.draft.events.map(row=>row.card));
  assert.deepEqual(next.reading.viewSelections.proposal_chart,reading.viewSelections.proposal_chart);
  const chart=require('../lib/storylines/lawyer-proposal-chart').proposalChart;
  const plotted=chart(next.reading.draft.events,'Company',next.reading.viewSelections.proposal_chart);
  assert.deepEqual(plotted,chart(reading.draft.events,'Company',reading.viewSelections.proposal_chart));
  assert.equal(plotted.points.length,14);
  assert.deepEqual(plotted.points.find(point=>point.date==='2024-10-11').scoped.map(row=>row.value),[7.5,9]);
  for(const field of ['adviser_work_reviews','reading_limitation_reviews']){
    assert.equal(next.basis[field].length,basis[field].length);
    next.basis[field].forEach((review,index)=>{
      const {review_id,event_account_id,...rest}=review;
      const {review_id:oldId,event_account_id:oldAccount,...oldRest}=basis[field][index];
      assert.deepEqual(rest,oldRest);assert.notEqual(review_id,oldId);
      assert.equal(event_account_id,next.basis.event_account.event_account_id);
    });
  }
  const parent=api.restoreReadingDetailCorrectionParent({...next,reference_history:history});
  assert.deepEqual(parent.basis,basis);
  assert.deepEqual(parent.reading,{...reading,event_account:basis.event_account,layout:basis.layout});
  const path=require('node:path');
  const temp=fs.mkdtempSync(path.resolve('.extract-runs/detail-history-test-'));
  try{
    const file=path.join(temp,'correction.json');fs.writeFileSync(file,JSON.stringify(correction));
    const prepared=await require('../scripts/experiments/run-combined-account-summary.cjs').prepare({
      baseline_directory:'.extract-runs/secureworks-prior-bid-reading-20261018',
      source_directory:'.extract-runs/combined-product-secureworks-20261017',
      outline_directory:'.extract-runs/secureworks-combined-reuse-20261017',
      detail_correction_file:file,output_mode:'EDIT_ONLY'});
    assert(prepared.request.events.find(row=>row.event_id===event.event_id).original_detail_claim_ids.includes(next.receipt.successor_claim.claim_id));
    assert.equal(prepared.input.input_files[path.relative(process.cwd(),file)],hash(correction));
    assert.equal(prepared.request.source_units.length,121);
    const runtimeApi=require('../lib/server/registered-combined-reading-runtime');
    const {contentId}=require('../lib/storylines/phase0-analysis');
    const {preview_id:oldPreview,...saved}=JSON.parse(fs.readFileSync(
      '.extract-runs/secureworks-prior-bid-reading-20261018/'+reading.revision+'.json'));
    const previewBody={...saved,...require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(next.basis)};
    const preview={...previewBody,preview_id:contentId('combined-lawyer-reading-preview',previewBody)};
    fs.writeFileSync(path.join(temp,next.reading.revision+'.json'),JSON.stringify(preview));
    fs.writeFileSync(path.join(temp,next.reading.revision+'.basis.json'),JSON.stringify(next.basis));
    const {registration_id:oldRegistration,...registrationBody}=runtimeApi.SECUREWORKS_PRIOR_BIDS_20261018;
    const registration=require('../lib/server/registered-combined-reading-binding').createRegisteredCombinedReadingRegistration({
      ...registrationBody,registration_key:'test-only-detail-successor',reading_revision:next.reading.revision,
      event_account_id:next.basis.event_account.event_account_id,layout_id:next.basis.layout.layout_id,preview_id:preview.preview_id});
    const runtime=runtimeApi.createRegisteredCombinedReadingRuntime({registrations:[runtimeApi.SECUREWORKS_PRIOR_BIDS_20261018,registration],artifacts:{
      [runtimeApi.SECUREWORKS_PRIOR_BIDS_20261018.registration_id]:{sourceDirectory:'.extract-runs/combined-product-secureworks-20261017',
        previewDirectory:'.extract-runs/secureworks-prior-bid-reading-20261018',referenceCorrectionParent:trustedParent},
      [registration.registration_id]:{sourceDirectory:'.extract-runs/combined-product-secureworks-20261017',
        previewDirectory:path.relative(process.cwd(),temp),referenceCorrectionParent:trustedParent}}});
    const selection=runtimeApi.selectionOf(registration);
    await require('./helpers/verify-reading-successor-notes.cjs')(runtime,
      [runtimeApi.selectionOf(runtimeApi.SECUREWORKS_PRIOR_BIDS_20261018),selection],event.event_id);
    const page=await runtime.readPage(selection);
    assert.equal(page.preview.revision,next.reading.revision);
    const loaded=await runtime.demand(selection,{mode:'events',revision:next.reading.revision,
      preview_id:preview.preview_id,event_id:event.event_id});
    assert(Object.values(loaded.events[0].detail).flat().some(row=>row.text===body.text));
    const demand={revision:next.reading.revision,preview_id:preview.preview_id};
    const viewEvents=new Set(next.reading.draft.events.map(row=>row.id));
    for(const view of ['documents','advisers','process']){
      const result=await runtime.demand(selection,{...demand,mode:'view',view});
      assert.equal(result.binding_id,page.binding.binding_id);
      assert(result.event_ids.every(id=>next.reading.draft.events.some(row=>row.id===id)));
      result.event_ids.forEach(id=>viewEvents.add(id));
    }
    const allIds=[...viewEvents];
    for(let start=0;start<allIds.length;start+=4){
      const ids=allIds.slice(start,start+4);
      const details=await runtime.demand(selection,{...demand,mode:'events',event_id:ids});
      assert.equal(details.revision,next.reading.revision);
      assert.equal(details.binding_id,page.binding.binding_id);
      assert.deepEqual(details.events.map(row=>row.id),ids);
      for(const row of details.events){
        assert(row.source_units.every(index=>saved.sourceUnits[index]));
        const expected=next.reading.draft.events.find(item=>item.id===row.id);
        assert.deepEqual(row.detail,expected.detail);
      }
    }
    const sourceIndex=next.reading.draft.events.find(row=>row.id===event.event_id).source_units[0];
    const source=await runtime.demand(selection,{...demand,mode:'sources',index:String(sourceIndex)});
    assert.deepEqual(source.source_units,[saved.sourceUnits[sourceIndex]]);
    const background=await runtime.demand(selection,{...demand,mode:'background',index:String(sourceIndex)});
    assert.equal(background.paragraph.reading_revision,next.reading.revision);
    const comment=await runtime.resolveCommentTarget(selection,event.event_id);
    assert.deepEqual(comment.event_binding,{reading_revision:next.reading.revision,event_id:event.event_id});
    await assert.rejects(runtime.demand(selection,{...demand,mode:'events',event_id:event.event_id,
      revision:reading.revision}),/REVISION_CHANGED/);
    await assert.rejects(runtime.resolveCommentTarget({...selection,reading_revision:reading.revision},event.event_id));
    let oldIndexLoads=0;
    const search=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({
      readingRuntime:runtime,loadSearch:async()=>{oldIndexLoads++;throw Error('Old index must not load');}});
    await assert.rejects(search.metadata(selection),/BINDING_MISMATCH/);
    assert.equal(oldIndexLoads,0);
    const prepare=require('../scripts/experiments/prepare-existing-deal-search.cjs').prepareExistingDealSearch;
    const snapshot=JSON.parse(fs.readFileSync('.extract-runs/secureworks-prior-bid-corrections-20261018-v2/proposed-snapshot.json'));
    const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({
      directory:'.extract-runs/combined-product-secureworks-20261017'}).readCanonicalBytes();
    const oldMapping=require('../server-data/secureworks-prior-bid-search-binding.json');
    const originalIndex=prepare({basis,snapshot,canonical_bytes});
    assert.equal(originalIndex.index.index_id,oldMapping.index_id);
    assert.equal(originalIndex.preparation.preparation_id,oldMapping.preparation_id);
    const preparedSearch=prepare({basis:next.basis,snapshot,canonical_bytes});
    assert.equal(preparedSearch.index.source_semantics,'NOT_CHECKED');
    assert.equal(preparedSearch.index.semantic_review_id,null);
    assert.notEqual(preparedSearch.index.index_id,oldMapping.index_id);
    assert.deepEqual(preparedSearch.index.records,originalIndex.index.records);
    assert.deepEqual(preparedSearch.index.background_passages,originalIndex.index.background_passages);
    const indexed=preparedSearch.index.events.find(row=>row.event_id===event.event_id);
    assert(!indexed.claims.some(row=>row.claim_id===claim.claim_id));
    assert(indexed.claims.some(row=>row.claim_id===next.receipt.successor_claim.claim_id&&row.text===body.text)
      ||indexed.withheld_claims.some(row=>row.claim_id===next.receipt.successor_claim.claim_id));
    const rebuiltSearch=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({
      readingRuntime:runtime,searchBindings:[{...oldMapping,registration_id:registration.registration_id,
        reading_revision:next.reading.revision,preparation_id:preparedSearch.preparation.preparation_id,
        index_id:preparedSearch.index.index_id}],loadSearch:async()=>preparedSearch});
    const metadata=await rebuiltSearch.metadata(selection);
    assert.equal(metadata.readingRevision,next.reading.revision);
    assert.equal(metadata.recordCount,296);assert.equal(metadata.passageCount,121);
    const result=await rebuiltSearch.search(selection,{index:metadata.indexId,q:'Sophos'});
    assert(result.results.length>0);
    assert(result.results.some(row=>row.kind==='OWNER_EVENT'));
    for(const item of result.results.filter(row=>row.kind==='OWNER_EVENT')){
      assert.equal(new URL(item.preview_link,'http://localhost').searchParams.get('reading_revision'),next.reading.revision);
    }
    await assert.rejects(rebuiltSearch.search(selection,{index:oldMapping.index_id,q:'Sophos'}),/INDEX_CHANGED/);
    const jobDirectory=path.join(temp,'test-only-saved-jobs');
    const jobs=require('../lib/server/combined-question-jobs').createQuestionJobs({directory:jobDirectory,
      generator:()=>{throw Error('No model calls permitted');}});
    const jobBinding={schema:'combined-question-job/1',index_id:oldMapping.index_id,
      reading_revision:reading.revision,question:'Test-only saved answer isolation. Not a legal answer.'};
    const jobId=contentId('combined-question-job',jobBinding),folder=path.join(jobDirectory,jobId.split(':')[1]);
    fs.mkdirSync(folder,{mode:0o700});fs.writeFileSync(path.join(folder,'request.json'),JSON.stringify(jobBinding));
    const answerBody={schema:'combined-question-answer/1',index_id:oldMapping.index_id,
      question:jobBinding.question,status:'INSUFFICIENT_EVIDENCE',claims:[],sources:[]};
    fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify({...answerBody,
      answer_id:contentId('combined-question-answer',answerBody)}));
    assert.equal(jobs.read({job_id:jobId,index_id:oldMapping.index_id,reading_revision:reading.revision}).state,'COMPLETE');
    assert.throws(()=>jobs.read({job_id:jobId,index_id:oldMapping.index_id,reading_revision:next.reading.revision}),/Reading revision changed/);
    assert.throws(()=>jobs.read({job_id:jobId,index_id:metadata.indexId,reading_revision:next.reading.revision}),/Search revision changed/);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
test('corrected reader refuses missing trust, changed receipt, changed parent or changed successor',()=>{
  for(const mutate of [
    x=>{x.trustedParent=null;},
    x=>{x.basis.reference_correction_application.parent_basis_sha256='0'.repeat(64);},
    x=>{x.basis.reference_correction_application.receipt_id='changed';},
    x=>{const r=x.basis.reference_correction_application;r.correction_ids=[];
      const {receipt_id,...body}=r;r.receipt_id=require('../lib/storylines/phase0-analysis').contentId('combined-prior-bid-reading-rebind',body);},
    x=>{x.parentBytes=Buffer.from('{}');},
    x=>{x.basis.original_generations=[];},
    x=>{delete x.basis.reference_correction_application;},
    x=>{x.revision='0'.repeat(64);}
  ]){
    const input={basis:structuredClone(basis),parentBytes,trustedParent,revision:receipt.successor_revision};
    mutate(input);assert.throws(()=>verify(input),/REFERENCE_CORRECTION_HISTORY_INVALID/);
  }
});
