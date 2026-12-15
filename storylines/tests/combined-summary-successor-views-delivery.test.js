'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const summary=require('../lib/server/combined-reading-account-summary');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {saveSharedReadingPreview}=require('../lib/server/save-shared-reading-preview');
const {loadLawyerReadingPreview,SHARED_PREVIEW_LATEST_RELATIVE_PATH:LATEST}=require('../lib/server/lawyer-reading-preview');
const {loadPreparedSharedEventDetails}=require('../lib/server/lawyer-reading-prepared-detail');
const {createRegisteredCombinedReadingRegistration}=require('../lib/server/registered-combined-reading-binding');
const {createRegisteredCombinedReadingRuntime,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
const root=path.resolve(__dirname,'..'),baseline=path.join(root,'.extract-runs/combined-account-summary-successor-baseline-20260914');
const artifacts=path.join(root,'.extract-runs/combined-reading-view-reviews-20260914');
const product=path.join(root,'.extract-runs/combined-product-metsera-20260913');
const outline=path.join(root,'.extract-runs/extraction-full-background-20260913');
const present=fs.existsSync(path.join(artifacts,'document-history-review-successor-v1.json'));
const nativeDirectory=path.join(root,'.extract-runs/combined-account-short-card-generation-20260914');
const nativePresent=fs.existsSync(path.join(nativeDirectory,'current-rule-revalidation-v2.json'));
const targetedDirectory=path.join(root,'.extract-runs/combined-short-card-targeted-generation-20260914');
const targetedPresent=fs.existsSync(path.join(targetedDirectory,'combined-output.json'));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
let cached;
function fixture(){
  if(cached)return cached;
  const basis=read(path.join(baseline,'basis.json')),reading=read(path.join(baseline,'reading.json'));
  const bundle=loadLocalSourceBundle({directory:product}),source_units=read(path.join(outline,'inputs.json')).source_units;
  basis.canonical_bytes=bundle.readCanonicalBytes();
  const source_outline={output:read(path.join(outline,'source-outline.result.json')).output,
    ...Object.fromEntries([['request_sha256','request.json'],['native_final_sha256','final.txt'],['parsed_sha256','parsed.json'],['result_sha256','result.json']]
      .map(([key,suffix])=>[key,sha(path.join(outline,'source-outline.'+suffix))]))};
  const request=summary.buildCombinedReadingAccountSummaryRequest({reading,basis,source_units,source_outline,output_mode:'EDIT_ONLY'});
  const output={schema:summary.EDIT_OUTPUT_SCHEMA,request_id:request.request_id,
    events:request.events.map(event=>({event_id:event.event_id,outcome:'KEEP'}))};
  const kept=summary.applyCombinedReadingAccountSummary({reading,basis,source_units,request,output});
  const identity=read(path.join(artifacts,'adviser-identity-links-successor-v1.json')),
    review=read(path.join(artifacts,'document-history-review-successor-v1.json'));
  const derived=require('../lib/server/combined-reading-views').deriveCombinedReadingViews({basis:kept.basis,adviser_identity_links:identity});
  const result=require('../lib/server/combined-reading-classifications').applyReviewedDocumentHistory({
    basis:{...kept.basis,layout:derived.layout,adviser_identity_links:identity},
    reading:{...kept.reading,...derived.reading,layout:derived.layout},review});
  cached={fixture_kind:'SYNTHETIC_KEEP_ONLY_NO_PROVIDER_OR_SOURCE_APPROVAL',basis,reading,source_units,request,output,kept,result,bundle};
  return cached;
}
function nativeFixture({targeted=false}={}){
  const f=fixture(),request=read(path.join(nativeDirectory,'request.json')),
    parentOutput=read(path.join(nativeDirectory,'generation.decoded.json')).output,
    replay=read(path.join(nativeDirectory,'current-rule-revalidation-v2.json'));
  assert.equal(replay.original_outcome.error,'COMBINED_ACCOUNT_SUMMARY_EVENT_INVALID');
  assert.equal(replay.source_semantics,'NOT_CHECKED');assert.equal(replay.fact_acceptance,false);
  assert.equal(replay.output_sha256,createHash('sha256').update(JSON.stringify(parentOutput)).digest('hex'));
  assert.deepEqual(summary.validateCombinedReadingAccountSummary(parentOutput,request),replay.validation);
  assert.equal(replay.validation.rendered_card_words,2037);
  let output=parentOutput,lineage=null;
  if(targeted){
    const result=read(path.join(targetedDirectory,'generation.result.json')),
      receipt=read(path.join(targetedDirectory,'overlay-receipt.json'));
    const checked=require('../.extract-runs/prepare-short-card-targeted-follow-up-20260914.cjs').validateFollowUp({
      request,parent_output:parentOutput,scope:result.scope,output:result.output});
    output=read(path.join(targetedDirectory,'combined-output.json'));
    assert.deepEqual(output,checked.output);assert.deepEqual(checked.validation,receipt.validation);
    assert.equal(receipt.parent_output_sha256,replay.output_sha256);
    assert.equal(receipt.combined_output_sha256,createHash('sha256').update(JSON.stringify(output)).digest('hex'));
    assert.equal(receipt.validation.rendered_card_words,2175);assert.equal(receipt.unchanged_event_ids.length,108);
    assert.equal(receipt.fact_acceptance,false);assert.equal(receipt.applied,false);
    for(const id of receipt.unchanged_event_ids)assert.deepEqual(output.events.find(row=>row.event_id===id),parentOutput.events.find(row=>row.event_id===id));
    const replayed=require('../scripts/experiments/replay-metsera-short-card-overlay.cjs').replay();
    assert.deepEqual(replayed.request,request);assert.deepEqual(replayed.output,output);
    assert.deepEqual(replayed.validation,checked.validation);lineage=replayed.lineage;
  }
  const kept=summary.applyCombinedReadingAccountSummary({reading:f.reading,basis:f.basis,source_units:f.source_units,request,output});
  if(lineage)kept.basis.account_summary_output_lineage=[lineage];
  const identity=read(path.join(artifacts,'adviser-identity-links-successor-v1.json')),
    review=read(path.join(artifacts,'document-history-review-successor-v1.json'));
  const derived=require('../lib/server/combined-reading-views').deriveCombinedReadingViews({basis:kept.basis,adviser_identity_links:identity});
  const views=require('../lib/server/combined-reading-classifications').applyReviewedDocumentHistory({
    basis:{...kept.basis,layout:derived.layout,adviser_identity_links:identity},
    reading:{...kept.reading,...derived.reading,layout:derived.layout},review});
  const chart=require('../lib/server/combined-proposal-chart-reuse').reuseReviewedProposalChart({...views,
    prior_basis_bytes:fs.readFileSync(path.join(product,'lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json')),
    prior_artifact_bytes:fs.readFileSync(path.join(outline,'proposed-proposal-chart-v3.json')),
    expected_prior_basis_sha256:'c3e749c262fcac7ccd10f908acf2bdcd6ab408ec0af66c1a993091a02723f39c',
    expected_prior_artifact_sha256:'aa4d4ae98214fb76bb50191f43bd8faba5291aa6a09df61204b7b8ea767e0eeb'});
  const ids=['occurrence:b2dd6872779912364e0375d98eff308929c4ce5a5d10aa7c303de60b2188aff0',
    'occurrence:07efc6d38f85e005b54bc490203e6e0efffe502fe75429920ec4acd5f80e3145',
    'occurrence:3926c0a55255b6be4904c635b3520cf4ec7733edb31593fc57abc0510a105c61'];
  const archived=read(path.join(product,'lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json'));
  const preferences=ids.map(id=>{
    const event=chart.basis.event_account.events.find(row=>row.event_id===id);assert(event);
    const original=archived.event_account.events.find(row=>row.event_id===id);assert(original);
    assert.deepEqual(event.anchor.record_ref,original.anchor.record_ref);
    assert.deepEqual(event.members.map(row=>row.record_ref),original.members.map(row=>row.record_ref));
    return {anchor:event.anchor.record_ref,member_record_refs:event.members.map(row=>row.record_ref),timeline_visibility:'DETAIL_ONLY',
      reason:'Ben expressly excludes broad ongoing background activity from the event timeline, retaining it in Background, Process and Search.'};
  });
  const result=require('../lib/server/combined-reading-display-preferences').applyCombinedReadingDisplayPreferences({...chart,preferences});
  summary.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:kept.receipt,request,output});
  assert.deepEqual(result.basis.fact_account,f.basis.fact_account);
  assert.deepEqual(result.basis.event_account,kept.basis.event_account);
  assert.deepEqual(result.reading.generation_lineage,f.reading.generation_lineage);
  assert.equal(result.basis.layout.views.proposal_chart.length,19);
  assert.deepEqual(result.reading.draft.events.filter(row=>row.timeline_visibility==='DETAIL_ONLY').map(row=>row.id).sort(),ids.sort());
  for(const event of request.events){
    const current=result.basis.event_account.events.find(row=>row.event_id===event.event_id);
    for(const id of event.original_detail_claim_ids){
      assert.deepEqual(current.claims.find(row=>row.claim_id===id),event.claims.find(row=>row.claim_id===id));
      assert(result.basis.layout.events.find(row=>row.event_id===event.event_id).claims.some(row=>row.claim_id===id));
    }
  }
  return {...f,fixture_kind:targeted?'TARGETED_NATIVE_OVERLAY_DELIVERY_ONLY_NOT_SOURCE_APPROVAL':'ACTUAL_NATIVE_OUTPUT_DELIVERY_ONLY_KNOWN_SOURCE_OMISSIONS_NOT_APPROVED',request,output,kept,result};
}
function temporary(t){const directory=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-keep-views-')));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return directory;}
function response(){return {headers:{},statusCode:200,setHeader(key,value){this.headers[key]=value;},
  status(code){this.statusCode=code;return this;},json(value){this.value=value;return this;}};}
test('synthetic KEEP119 retains every original claim/detail and separate proposed summary lineage',{skip:!present},()=>{
  const f=fixture();assert.equal(f.fixture_kind,'SYNTHETIC_KEEP_ONLY_NO_PROVIDER_OR_SOURCE_APPROVAL');
  assert.equal(f.output.events.length,119);assert(f.output.events.every(event=>event.outcome==='KEEP'));
  assert.deepEqual(f.kept.basis.event_account,f.basis.event_account);assert.deepEqual(f.kept.basis.layout,f.basis.layout);
  assert.deepEqual(f.result.reading.draft,f.reading.draft);assert.deepEqual(f.result.basis.event_account,f.basis.event_account);
  assert.deepEqual(f.result.reading.generation_lineage,f.reading.generation_lineage);
  assert.deepEqual(f.result.basis.original_generation_runs,f.basis.original_generation_runs);
  assert.deepEqual(f.result.basis.original_generations,f.basis.original_generations);
  assert.deepEqual(f.result.basis.account_summary_records,[{request:f.request,output:f.output}]);
  assert.deepEqual(f.result.reading.account_summary_applications,f.kept.reading.account_summary_applications);
  assert.equal(f.kept.receipt.source_semantics,'NOT_CHECKED');assert.equal(f.kept.receipt.fact_acceptance,false);
  assert.equal(f.kept.receipt.human_review_state,'NOT_REVIEWED');assert.equal(f.result.basis.canonical_bytes,undefined);
  summary.validateAppliedCombinedReadingAccountSummary({basis:f.result.basis,application:f.kept.receipt,request:f.request,output:f.output});
});
test('checked chart and display preference preserve summary application proof',{skip:!present},()=>{
  const f=fixture(),prior_basis_bytes=fs.readFileSync(path.join(product,'lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json'));
  const prior_artifact_bytes=fs.readFileSync(path.join(outline,'proposed-proposal-chart-v3.json'));
  const chart=require('../lib/server/combined-proposal-chart-reuse').reuseReviewedProposalChart({...f.result,
    prior_basis_bytes,prior_artifact_bytes,
    expected_prior_basis_sha256:'c3e749c262fcac7ccd10f908acf2bdcd6ab408ec0af66c1a993091a02723f39c',
    expected_prior_artifact_sha256:'aa4d4ae98214fb76bb50191f43bd8faba5291aa6a09df61204b7b8ea767e0eeb'});
  const event=chart.basis.event_account.events.find(row=>row.anchor.record_ref.concept_id==='process.material_event');
  const changed=require('../lib/server/combined-reading-display-preferences').applyCombinedReadingDisplayPreferences({...chart,
    preferences:[{anchor:event.anchor.record_ref,member_record_refs:event.members.map(row=>row.record_ref),
      timeline_visibility:'DETAIL_ONLY',reason:'Synthetic composition test only. No selected preview or materiality decision.'}]});
  assert.deepEqual(changed.basis.event_account,f.basis.event_account);
  assert.deepEqual(changed.reading.generation_lineage,f.reading.generation_lineage);
  assert.deepEqual(changed.basis.account_summary_records,f.result.basis.account_summary_records);
  assert.deepEqual(changed.reading.draft.events.map(row=>row.detail),f.reading.draft.events.map(row=>row.detail));
  summary.validateAppliedCombinedReadingAccountSummary({basis:changed.basis,application:f.kept.receipt,request:f.request,output:f.output});
  for(const attack of ['missing receipt','wrong parent revision','changed claim role']){
    const tampered=structuredClone(changed.basis);
    if(attack==='missing receipt')delete tampered.display_preferences;
    if(attack==='wrong parent revision'){
      tampered.display_preferences.parent_revision='0'.repeat(64);
      const {preference_id,...body}=tampered.display_preferences;
      tampered.display_preferences.preference_id=contentId('combined-reading-display-preferences',body);
    }
    if(attack==='changed claim role'){
      const placement=tampered.layout.events.flatMap(row=>row.claims).find(row=>row.card_role==='EVENT_POINT');
      assert(placement);placement.card_role='NONE';
      const {layout_id,...body}=tampered.layout;tampered.layout.layout_id=contentId('combined-lawyer-reading-layout',body);
    }
    assert.throws(()=>summary.validateAppliedCombinedReadingAccountSummary({basis:tampered,application:f.kept.receipt,
      request:f.request,output:f.output}),undefined,attack);
  }
});
test('editing a card title preserves the exact previously reviewed document identity claim',{skip:!present},async t=>{
  const f=fixture(),output=structuredClone(f.output),review=read(path.join(artifacts,'document-history-review-successor-v1.json'));
  const titles=review.histories.filter(row=>row.title_claim_id!==null);
  assert.equal(titles.length,2);
  for(const history of titles){
    const event=f.basis.event_account.events.find(row=>row.claims.some(claim=>claim.claim_id===history.title_claim_id));
    const title=event.claims.find(row=>row.claim_id===history.title_claim_id);
    const row=output.events.find(item=>item.event_id===event.event_id);
    assert.equal(f.request.events.find(item=>item.event_id===event.event_id).kind,'EVENT');
    Object.assign(row,{outcome:'EDIT',title:{text:title.text+' (synthetic test)',references:title.references.map(ref=>({
      record_id:ref.record_ref.record_id,evidence_span_ids:ref.evidence_span_ids}))},summary:[]});
  }
  const edited=summary.applyCombinedReadingAccountSummary({reading:f.reading,basis:f.basis,source_units:f.source_units,request:f.request,output});
  for(const history of titles){
    assert(edited.basis.event_account.events.some(event=>event.claims.some(claim=>claim.claim_id===history.title_claim_id)));
    assert(!edited.basis.layout.events.some(event=>event.claims.some(claim=>claim.claim_id===history.title_claim_id)));
  }
  const identity=read(path.join(artifacts,'adviser-identity-links-successor-v1.json'));
  const derived=require('../lib/server/combined-reading-views').deriveCombinedReadingViews({basis:edited.basis,adviser_identity_links:identity});
  const result=require('../lib/server/combined-reading-classifications').applyReviewedDocumentHistory({
    basis:{...edited.basis,layout:derived.layout,adviser_identity_links:identity},
    reading:{...edited.reading,...derived.reading,layout:derived.layout},review});
  assert.equal(result.reading.viewSelections.documents.length,15);
  for(const history of titles){
    assert(result.basis.layout.views.documents.some(row=>row.title_claim_id===history.title_claim_id));
    assert(!result.basis.layout.events.some(event=>event.claims.some(claim=>claim.claim_id===history.title_claim_id)));
  }
  summary.validateAppliedCombinedReadingAccountSummary({basis:result.basis,application:edited.receipt,request:f.request,output});
  const directory=temporary(t),body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',
    ...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision'].map(key=>[key,result.reading[key]])),
    draft:result.reading.draft,viewSelections:result.reading.viewSelections,sourceUnits:f.source_units.map(({index,text})=>({index,text}))};
  saveSharedReadingPreview({directory,preview:{...body,preview_id:contentId('combined-lawyer-reading-preview',body)},
    basis:result.basis,basis_serialisation:'COMPACT_JSON'});
  const reopened=await loadLawyerReadingPreview({directory,source:'shared',revision:result.reading.revision});
  const prepared=await loadPreparedSharedEventDetails({directory,preview:reopened});
  assert.deepEqual(reopened.viewSelections.documents,result.reading.viewSelections.documents);
  for(const row of output.events.filter(item=>item.outcome==='EDIT')){
    const shown=reopened.draft.events.find(event=>event.id===row.event_id);
    assert.deepEqual(shown.card.points,[]);assert.equal(shown.card.record_ids.length,1);
    assert.equal(shown.card.title,row.title.text);
    assert(prepared.getEventDetail(row.event_id));
  }
  assert.equal(fs.existsSync(path.join(directory,LATEST)),false);
  for(const attack of ['wrong claim','wrong record revision']){
    const changed=structuredClone(review),target=changed.histories.find(row=>row.title_claim_id!==null);
    if(attack==='wrong claim')target.title_claim_id=changed.histories.find(row=>row.title_claim_id!==null
      &&row.title_claim_id!==target.title_claim_id).title_claim_id;
    else target.title_record_ref.record_revision='invented-revision';
    const {review_id,...body}=changed;changed.review_id=contentId('combined-document-history-review',body);
    assert.throws(()=>require('../lib/server/combined-reading-classifications').validateReviewedDocumentHistory({
      basis:result.basis,review:changed}),/DOCUMENT_HISTORY_(TITLE|IDENTITY)_INVALID/,attack);
  }
});
for(const mode of ['synthetic KEEP119','actual native119 with checked views chart and preferences','targeted overlay119 with checked views chart and preferences'])test(mode+' saves immutably and reopens registered detail without selection or comment writes',
  {skip:!present||mode.startsWith('actual')&&!nativePresent||mode.startsWith('targeted')&&!targetedPresent},async t=>{
  const f=mode.startsWith('synthetic')?fixture():nativeFixture({targeted:mode.startsWith('targeted')}),directory=temporary(t),{reading,basis}=f.result;
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',
    ...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id','revision'].map(key=>[key,reading[key]])),
    draft:reading.draft,viewSelections:reading.viewSelections,sourceUnits:f.source_units.map(({index,text})=>({index,text}))};
  const savedPreview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const saved=saveSharedReadingPreview({directory,preview:savedPreview,basis,basis_serialisation:'COMPACT_JSON'});
  assert.deepEqual(saveSharedReadingPreview({directory,preview:savedPreview,basis,basis_serialisation:'COMPACT_JSON'}),saved);
  assert.equal(fs.existsSync(path.join(directory,LATEST)),false);
  const preview=await loadLawyerReadingPreview({directory,source:'shared',revision:saved.revision});
  assert.deepEqual(preview.draft,reading.draft);assert.equal(preview.viewSelections.documents.length,15);
  const basisFile=path.join(directory,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',saved.revision+'.basis.json');
  const savedBasis=read(basisFile);
  assert.equal(fs.statSync(basisFile).size,Buffer.byteLength(JSON.stringify(savedBasis)+'\n'));
  assert(fs.statSync(basisFile).size<16000000);
  t.diagnostic('Pretty saved basis bytes: '+Buffer.byteLength(JSON.stringify(savedBasis,null,2)+'\n'));
  t.diagnostic('Compact basis bytes: '+Buffer.byteLength(JSON.stringify(savedBasis))+'; largest fields: '+JSON.stringify(Object.entries(savedBasis)
    .map(([key,value])=>[key,Buffer.byteLength(JSON.stringify(value))]).sort((a,b)=>b[1]-a[1]).slice(0,5)));
  assert.deepEqual(savedBasis.account_summary_records,basis.account_summary_records);
  assert.deepEqual(savedBasis.account_summary_output_lineage,basis.account_summary_output_lineage);
  assert.deepEqual(savedBasis.document_history_reviews,basis.document_history_reviews);
  assert.deepEqual(savedBasis.adviser_identity_links,basis.adviser_identity_links);
  assert.deepEqual(savedBasis.generation_reuse_receipt,basis.generation_reuse_receipt);
  const prepared=await loadPreparedSharedEventDetails({directory,preview});
  const registration=createRegisteredCombinedReadingRegistration({schema:'storylines-registered-combined-reading/1.0.0',selection_kind:'COMBINED_READING',
    registration_key:'synthetic-keep119-view-delivery-test',transaction_id:basis.source_account.transaction_id,
    analysis_run_id:basis.source_account.read_scope.analysis_run_id,analysis_snapshot_id:basis.source_account.analysis_snapshot_id,
    source_bundle_id:f.bundle.bundle.bundle_id,reading_revision:preview.revision,preview_id:preview.previewId,
    source_account_id:preview.sourceAccountId,fact_account_id:preview.factAccountId,event_account_id:preview.eventAccountId,
    source_index_id:preview.sourceIndexId,layout_id:preview.layoutId});
  const runtime=createRegisteredCombinedReadingRuntime({directory,registrations:[registration],loadSourceBundle:async()=>f.bundle});
  const started=performance.now(),selection=selectionOf(registration),page=await runtime.readPage(selection);
  t.diagnostic('Default registered cold page load ms: '+(performance.now()-started).toFixed(1));
  assert.equal(page.preview.draft.events.length,119);assert.deepEqual(page.preview.sourceUnits,[]);
  assert(page.preview.draft.events.every(event=>Object.values(event.detail).every(rows=>!rows.length)));
  const initialBytes=Buffer.byteLength(JSON.stringify(page.preview));assert(initialBytes<500000);
  t.diagnostic('Initial browser payload bytes: '+initialBytes);
  assert.equal(page.preview.basis,undefined);assert.equal(page.preview.account_summary_records,undefined);
  const letters=preview.viewSelections.documents.find(row=>row.identity_labels?.length===2);
  assert.deepEqual(letters.identity_labels.map(row=>row.label),['Goldman Sachs','Guggenheim Securities']);
  const query={revision:preview.revision,preview_id:preview.previewId},ids=new Set();
  for(const view of ['documents','advisers','process']){
    const response=await runtime.demand(selection,{...query,mode:'view',view});assert(response.event_ids.length);
    for(const id of response.event_ids)ids.add(id);
  }
  const lettersFound=[];
  for(const id of ids){
    const response=await runtime.demand(selection,{...query,mode:'events',event_id:id}),event=response.events[0];
    assert.deepEqual(event.preparedDetail,prepared.getEventDetail(id));
    assert.equal(event.preparedDetail.reading_notes_origin,'EARLIER_GENERATION');
    assert.deepEqual(event.detail,reading.draft.events.find(row=>row.id===id).detail);
    for(const row of Object.values(event.detail).flat())if(letters.record_ids.includes(row.id))lettersFound.push(row);
  }
  assert.equal(lettersFound.length,2);assert.notEqual(lettersFound[0].id,lettersFound[1].id);
  assert(lettersFound.every(row=>row.text.includes('separate engagement letter on September 21, 2025')));
  const source=await runtime.demand(selection,{...query,mode:'sources',index:'7'});assert.equal(source.source_units[0].text,f.source_units[7].text);
  const target=await runtime.resolveCommentTarget(selection,[...ids][0]);assert.equal(target.binding.reading_revision,preview.revision);
  const {resolveRegisteredCombinedReadingPage}=require('../lib/server/registered-combined-reading-page');
  const {createRegisteredCombinedReadingDemandHandler,createRegisteredCombinedReadingNotesHandler}=require('../lib/server/registered-combined-reading-api');
  const secret='synthetic-local-only-credential-not-real';
  const env={NODE_ENV:'development',STORYLINES_REVIEWER_CREDENTIALS_JSON:JSON.stringify([
    {login:'synthetic',reviewer_id:'synthetic-test-reviewer',secret}])};
  const headers={authorization:'Basic '+Buffer.from('synthetic:'+secret).toString('base64')};
  const eventId=[...ids][0],routeQuery={dealId:selection.transaction_id,selection_kind:selection.selection_kind,
    registration_key:selection.registration_key,reading_revision:selection.reading_revision,view:'documents',event:eventId};
  const context={req:{headers},res:response(),params:{dealId:selection.transaction_id},query:routeQuery,env};
  const route=await resolveRegisteredCombinedReadingPage(context,{runtimeProvider:()=>runtime});
  assert.equal(route.props.registeredCombinedReading.initialEventId,eventId);
  assert.equal(route.props.registeredCombinedReading.revision,preview.revision);
  assert.deepEqual(route.props.registeredCombinedReading.notes.request_context,selection);
  assert.equal(route.props.registeredCombinedReading.route.pathname,'/storylines/deals/'+selection.transaction_id);
  assert.equal(context.res.headers['Cache-Control'],'private, no-store, max-age=0');
  for(const changed of [{req:{headers:{}}},{req:{headers:{authorization:'Basic '+Buffer.from('synthetic:wrong').toString('base64')}}}]){
    const res=response();await resolveRegisteredCombinedReadingPage({...context,...changed,res},{runtimeProvider:()=>runtime});assert.equal(res.statusCode,401);
  }
  assert.deepEqual(await resolveRegisteredCombinedReadingPage({...context,res:response(),env:{...env,VERCEL_ENV:'production'}},{runtimeProvider:()=>runtime}),{notFound:true});
  for(const extra of [{job_id:'unrelated-job'},{reading_revision:'a'.repeat(64)}]){
    assert.deepEqual(await resolveRegisteredCombinedReadingPage({...context,res:response(),query:{...routeQuery,...extra}},{runtimeProvider:()=>runtime}),{notFound:true});
  }
  const demand=createRegisteredCombinedReadingDemandHandler({environment:()=>env,runtimeProvider:()=>runtime});
  const demandRes=response();await demand({method:'GET',headers,query:{...selection,...query,mode:'events',event_id:eventId}},demandRes);
  assert.equal(demandRes.statusCode,200);assert.equal(demandRes.value.events[0].id,eventId);
  const processRes=response();await demand({method:'GET',headers,query:{...selection,...query,mode:'view',view:'process'}},processRes);
  assert.equal(processRes.statusCode,200);assert(processRes.value.event_ids.length);
  assert(processRes.value.event_ids.every(id=>preview.draft.events.some(event=>event.id===id)));
  const exclusiveIds=preview.draft.events.filter(event=>prepared.getEventDetail(event.id).process?.exclusivity?.length).map(event=>event.id);
  assert(exclusiveIds.length);assert(exclusiveIds.every(id=>processRes.value.event_ids.includes(id)));
  const exclusiveRes=response();await demand({method:'GET',headers,query:{...selection,...query,mode:'events',event_id:exclusiveIds[0]}},exclusiveRes);
  assert.equal(exclusiveRes.statusCode,200);
  assert.equal(exclusiveRes.value.events[0].preparedDetail.binding.reading_revision,preview.revision);
  assert.deepEqual(exclusiveRes.value.events[0].preparedDetail,prepared.getEventDetail(exclusiveIds[0]));
  const noteReads=[];
  const notes=createRegisteredCombinedReadingNotesHandler({environment:()=>env,runtimeProvider:()=>runtime,
    storeProvider:()=>({load:async input=>{noteReads.push(input);return {text:'',version:0};},save:()=>{throw Error('No note writes permitted');}})});
  const notesRes=response();await notes({method:'GET',headers,query:{...selection,eventId}},notesRes);
  assert.equal(notesRes.statusCode,200);assert.deepEqual(noteReads,[{revision:preview.revision,eventId}]);
  assert.notEqual(noteReads[0].revision,'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12');
  const successorDirectory=require('../.extract-runs/combined-summer-diligence-repair-20260914/run-context.cjs').directory;
  const snapshot=read(path.join(successorDirectory,'selection-snapshot.json'));
  assert.equal(snapshot.analysis_snapshot_id,basis.fact_account.source_binding.analysis_snapshot_id);
  const searchIndex=require('../lib/server/combined-search').createCombinedSearchIndex({...basis,
    background_source:{snapshot,canonical_bytes:f.bundle.readCanonicalBytes()}});
  assert.equal(searchIndex.events.length,119);assert.equal(searchIndex.background_passages.length,95);
  assert.equal(searchIndex.fact_account_id,preview.factAccountId);assert.equal(searchIndex.event_account_id,preview.eventAccountId);
  const searchRuntime=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime({
    readingRuntime:runtime,loadSearch:()=>({index:searchIndex,preparation:{preparation_id:'synthetic-successor-search-not-an-old-receipt',
      index_id:searchIndex.index_id,basis:{source_account_id:preview.sourceAccountId,fact_account_id:preview.factAccountId,
        event_account_id:preview.eventAccountId,analysis_snapshot_id:registration.analysis_snapshot_id,
        canonical_sha256:basis.fact_account.source_binding.canonical_sha256}}})});
  await assert.rejects(()=>searchRuntime.metadata(selection),/REGISTERED_COMBINED_READING_SEARCH_BINDING_MISMATCH/);
  const compactHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const preparationBody={schema:'metsera-combined-search-preparation/1',fixture_kind:f.fixture_kind,
    index_id:searchIndex.index_id,semantic_review_id:basis.semantic_review.review_id,
    basis:{source_account_id:preview.sourceAccountId,fact_account_id:preview.factAccountId,
      event_account_id:preview.eventAccountId,analysis_snapshot_id:registration.analysis_snapshot_id,
      canonical_sha256:basis.fact_account.source_binding.canonical_sha256},
    files:{'semantic-review.json':compactHash(basis.semantic_review),'search-index.json':compactHash(searchIndex)},
    provider_calls:0,human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  const preparation={...preparationBody,preparation_id:contentId('metsera-combined-search-preparation',preparationBody)};
  const searchDirectory=path.join(directory,'search'),searchStore=require('../scripts/experiments/prepare-metsera-combined-search.cjs');
  searchStore.savePreparation({preparation,index:searchIndex,semantic_review:basis.semantic_review},searchDirectory);
  const searchBindings=[{registration_id:registration.registration_id,reading_revision:preview.revision,
    preparation_id:preparation.preparation_id,index_id:searchIndex.index_id,canonical_sha256:basis.fact_account.source_binding.canonical_sha256}];
  const mappedOptions={readingRuntime:runtime,searchBindings,loadSearch:preparation_id=>searchStore.loadSavedPreparation({directory:searchDirectory,preparation_id})};
  const mappedSearch=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(mappedOptions);
  const metadata=await mappedSearch.metadata(selection);assert.equal(metadata.indexId,searchIndex.index_id);assert.equal(metadata.recordCount,348);
  assert(!metadata.concepts.includes('process.deal_jump'));assert.equal(metadata.passageCount,95);
  const searchHandler=require('../lib/server/registered-combined-reading-search-api').createRegisteredCombinedReadingSearchHandler({
    environment:()=>env,runtimeProvider:()=>mappedSearch});
  const searchRes=response();await searchHandler({method:'GET',headers,query:{...selection,mode:'search',q:'fairness',index:searchIndex.index_id}},searchRes);
  assert.equal(searchRes.statusCode,200);assert(searchRes.value.results.length);
  for(const result of searchRes.value.results.filter(row=>row.kind==='OWNER_EVENT')){
    assert(result.preview_link.includes('reading_revision='+preview.revision));assert(result.preview_link.startsWith('/storylines/deals/'));
  }
  const deniedSearch=response();await searchHandler({method:'GET',headers:{},query:{...selection,mode:'search',q:'fairness',index:searchIndex.index_id}},deniedSearch);
  assert.equal(deniedSearch.statusCode,401);
  const wrongIndex=response();await searchHandler({method:'GET',headers,query:{...selection,mode:'search',q:'fairness',
    index:require('../lib/server/registered-combined-reading-search').INDEX_ID}},wrongIndex);assert.equal(wrongIndex.statusCode,409);
  const searchFile=path.join(searchDirectory,preparation.preparation_id.split(':')[1],'search-index.json');
  const changedIndex=read(searchFile);changedIndex.background_passages[0].text='Invented source';fs.writeFileSync(searchFile,JSON.stringify(changedIndex));
  const changedSearch=require('../lib/server/registered-combined-reading-search').createRegisteredCombinedReadingSearchRuntime(mappedOptions);
  await assert.rejects(()=>changedSearch.metadata(selection),/PREPARATION_INVALID|SAVED_VERSION_CONFLICT/);
  const folder=path.join(directory,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews');
  assert.deepEqual(fs.readdirSync(folder).sort(),[preview.revision+'.basis.json',preview.revision+'.json'].sort());
  assert.equal(fs.existsSync(path.join(directory,LATEST)),false);
  fs.truncateSync(basisFile,16000001);
  const uncached=createRegisteredCombinedReadingRuntime({directory,registrations:[registration],loadSourceBundle:async()=>f.bundle});
  await assert.rejects(()=>uncached.readPage(selection),/REGISTERED_COMBINED_READING_BASIS_INVALID/);
});
test('current delivery wrapper cannot yet consume truthful successor provenance or retained reviewed views',{skip:!present},()=>{
  const f=fixture();
  assert.equal(f.kept.basis.reviewed_grouping_binding,undefined);assert.equal(f.kept.basis.generation_runs,undefined);
  assert.ok(f.kept.basis.generation_reuse_receipt);assert.ok(f.kept.basis.original_generation_runs);
  assert.throws(()=>require('../lib/server/combined-reading-local-preview').prepareCombinedReadingLocalPreview({
    assembled:{reading:f.kept.reading,basis:f.kept.basis,source_units:f.source_units},
    background_source:{canonical_bytes:f.bundle.readCanonicalBytes()}}),/ASSEMBLY_REQUIRED/);
  assert.throws(()=>require('../lib/server/combined-reading-delivery').connectCombinedReadingDelivery({
    reading:f.result.reading,basis:f.result.basis,background_source:{canonical_bytes:f.bundle.readCanonicalBytes()}}),/EXISTING_SELECTIONS_REQUIRE_REVIEW/);
});
