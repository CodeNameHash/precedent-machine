'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepare}=require('./prepare-secureworks-prior-bid-corrections.cjs');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {classifyOrdinaryBackgroundRecordScope}=require('../../lib/storylines/ordinary-background-record-scope');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {createCombinedFactAccount}=require('../../lib/server/combined-fact-account');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const ROOT=path.resolve(__dirname,'../..');
const OUTPUT=path.join(ROOT,'.extract-runs/secureworks-prior-bid-reading-20261018');
const hash=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
async function successorFacts(){
  const prepared=prepare(),snapshot=prepared.snapshot;
  const product=path.join(ROOT,'.extract-runs/combined-product-secureworks-20261017');
  const original=JSON.parse(fs.readFileSync(path.join(ROOT,'.extract-runs/secureworks-grouping-20261017/basis.json')));
  const reader=createSavedStorylineReadScopeReader({directory:product,reviewStore:{readByStorylineReleaseId:async()=>null}});
  const scope=structuredClone(await reader.read({analysis_run_id:snapshot.analysis_run_id}));
  assert.equal(scope.analysis_snapshot_id,prepared.starting_snapshot_id);
  scope.analysis_snapshot_id=snapshot.analysis_snapshot_id;
  for(const revision of prepared.revisions){
    const proposal=scope.proposals.find(row=>row.candidate_id===revision.candidate_id);
    assert(proposal);assert(!proposal.revisions.some(row=>row.revision_id===revision.revision_id));
    proposal.revisions.push(structuredClone(revision));
  }
  const canonical_bytes=loadLocalSourceBundle({directory:product}).readCanonicalBytes();
  const source_account=projectOrdinaryChronologicalAccount(scope,{automated_source_correction_selections:prepared.proposed_selections});
  const evidence_catalog=await reader.readAllEvidence({analysis_run_id:snapshot.analysis_run_id},{before_bytes:0,after_bytes:0});
  for(const correction of prepared.corrections)for(const evidence of correction.evidence){
    if(!evidence_catalog.some(row=>row.evidence_span_id===evidence.evidence_span_id))evidence_catalog.push({
      ...evidence,schema:evidence_catalog[0].schema,read_scope:structuredClone(scope.read_scope)});
  }
  const fact_account=createCombinedFactAccount({snapshot,read_scope:scope,
    background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot}),canonical_bytes,
    evidence_catalog,
    automated_source_correction_selections:prepared.proposed_selections});
  assert.equal(fact_account.records.length,original.fact_account.records.length,JSON.stringify({
    missing:original.fact_account.records.filter(before=>!fact_account.records.some(after=>after.record_ref.record_id===before.record_ref.record_id)).map(row=>row.record_ref),
    held:fact_account.held_records.filter(row=>prepared.corrections.some(correction=>correction.candidate_id===row.record_ref.record_id))}));
  for(const before of original.fact_account.records){
    const after=fact_account.records.find(row=>row.record_ref.record_id===before.record_ref.record_id);
    assert(after);
    const correction=prepared.corrections.find(row=>row.candidate_id===before.record_ref.record_id);
    assert.deepEqual(after.record.value,correction?{...before.record.value,prior_bid_reference:correction.replacement_value}:before.record.value);
    assert.deepEqual(after.checks,before.checks);
  }
  const reference_limitations=buildCombinedReferenceLimitations({snapshot,fact_account,source_units:original.source_units,canonical_bytes});
  assert.equal(reference_limitations.resolved_items.length,3);
  return {prepared,snapshot,scope,source_account,fact_account,reference_limitations,source_units:original.source_units,canonical_bytes};
}
async function successorEvents(){
  const result=await successorFacts();
  const parent=JSON.parse(fs.readFileSync(path.join(ROOT,'.extract-runs/secureworks-reading-notes-20261018/basis.json')));
  const binding=parent.reviewed_grouping_binding;
  const {preparation}=await require('./prepare-existing-deal-reading.cjs').audit({
    config:binding.existing_deal_inputs.config,preparation_file:binding.preparation_file});
  const draft=account=>({fact_account_id:account.fact_account.account_id,events:account.event_account.events.map(event=>({
    anchor:event.anchor,members:event.members.slice(1),context:event.context,
    claims:event.claims.map(claim=>({text:claim.text,references:claim.references}))}))});
  assert.deepEqual(createCombinedEventAccount({...parent,event_draft:draft(parent),meeting_anchors:preparation.meeting_anchors,
    membership_links:preparation.membership_links,assessments:preparation.assessments}),parent.event_account);
  const facts=new Map(result.fact_account.records.map(row=>[row.record_ref.record_id,row]));
  const select=row=>{
    const fact=facts.get(row.record_ref.record_id);assert(fact);
    assert(row.evidence_span_ids.every(id=>fact.selected_evidence_span_ids.includes(id)));
    return {record_ref:structuredClone(fact.record_ref),evidence_span_ids:[...row.evidence_span_ids]};
  };
  const event_draft=draft(parent);event_draft.fact_account_id=result.fact_account.account_id;
  for(const event of event_draft.events){event.anchor=select(event.anchor);event.members=event.members.map(select);event.context=event.context.map(select);
    event.claims=event.claims.map(claim=>({...claim,references:claim.references.map(select)}));}
  const idMap=new Map();
  const membership_links=preparation.membership_links.map(link=>{
    const next={...structuredClone(link),fact_account_id:result.fact_account.account_id,anchor:select(link.anchor),member:select(link.member)};
    idMap.set(contentId('combined-event-membership-link',link),contentId('combined-event-membership-link',next));return next;
  });
  const assessments=preparation.assessments.map(row=>{assert(idMap.has(row.target_id));return {...row,target_id:idMap.get(row.target_id)};});
  const meeting_anchors={...structuredClone(preparation.meeting_anchors),ordinary_chronological_account_id:result.fact_account.source_account_id,
    analysis_snapshot_id:result.snapshot.analysis_snapshot_id};
  const event_account=createCombinedEventAccount({...result,event_draft,meeting_anchors,membership_links,assessments});
  for(const event of event_account.events){
    const before=parent.event_account.events.find(row=>row.event_id===event.event_id);assert(before);
    assert.deepEqual(event.claims.map(row=>row.text),before.claims.map(row=>row.text));
    assert.deepEqual(event.members.map(row=>row.record_ref.record_id),before.members.map(row=>row.record_ref.record_id));
    assert.deepEqual(event.context.map(row=>row.record_ref.record_id),before.context.map(row=>row.record_ref.record_id));
    idMap.set(before.membership_id,event.membership_id);
    before.claims.forEach((claim,index)=>idMap.set(claim.claim_id,event.claims[index].claim_id));
  }
  return {...result,parent,event_account,idMap};
}
async function successorReading(){
  const result=await successorEvents(),{parent,idMap}=result;
  idMap.set(parent.fact_account.source_binding.analysis_snapshot_id,result.snapshot.analysis_snapshot_id);
  idMap.set(parent.fact_account.account_id,result.fact_account.account_id);
  idMap.set(parent.fact_account.source_account_id,result.fact_account.source_account_id);
  idMap.set(parent.event_account.event_account_id,result.event_account.event_account_id);
  for(const revision of result.prepared.revisions)idMap.set(revision.prior_revision_id,revision.revision_id);
  const map=value=>typeof value==='string'?(idMap.get(value)||value):Array.isArray(value)?value.map(map)
    :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,map(item)])):value;
  const unitIndices=new Map(result.source_units.map(row=>[row.source_unit_id,row.index]));
  const indexBody={...structuredClone(parent.source_index),fact_account_id:result.fact_account.account_id,
    evidence:result.fact_account.evidence_catalog.map(row=>({evidence_span_id:row.evidence_span_id,
      source_unit_id:row.source_unit_id,index:unitIndices.get(row.source_unit_id)}))};
  delete indexBody.source_index_id;
  const source_index={...indexBody,source_index_id:contentId('combined-lawyer-reading-source-index',indexBody)};
  idMap.set(parent.source_index.source_index_id,source_index.source_index_id);
  const currentReviews={};
  for(const [key,kind]of [['document_history_reviews','combined-document-history-review'],['adviser_work_reviews','combined-adviser-work-review'],
    ['reading_limitation_reviews','reading-limitation-review']]){
    currentReviews[key]=(parent[key]||[]).map(review=>{
      const next=map(review);delete next.review_id;
      next.event_account_id=result.event_account.event_account_id;
      const rebound={...next,review_id:contentId(kind,next)};idMap.set(review.review_id,rebound.review_id);return rebound;
    });
  }
  const layout=map(parent.layout);delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const basis={source_account:result.source_account,fact_account:result.fact_account,event_account:result.event_account,
    source_index,layout,semantic_review:null,reference_limitations:result.reference_limitations,
    original_generations:structuredClone(parent.original_generations),...currentReviews};
  const reading=createCombinedLawyerReadingDraft(basis);
  const previous=createCombinedLawyerReadingDraft(parent);
  assert.equal(reading.draft.events.length,previous.draft.events.length);
  for(const event of reading.draft.events){
    const original=previous.draft.events.find(row=>row.id===event.id);
    assert.deepEqual(event,map(original));
  }
  const details=require('../../lib/server/combined-event-detail').createCombinedEventDetailPreparation(basis);
  const proposalIds=['234f52b0','64dc4d6f','93904c66'].map(prefix=>result.event_account.events.find(event=>
    event.anchor.record_ref.record_id.startsWith('candidate:'+prefix)).event_id);
  const proposals=proposalIds.map(id=>details.getEventDetail(id));
  for(const [index,amount]of [[1,'0.1'],[2,'0.15']]){
    const comparison=require('../../lib/storylines/lawyer-proposal-comparison').compareProposalConsideration({
      current_event_id:proposalIds[index],proposals,summary_events:reading.draft.events});
    assert.equal(comparison.prior_event?.event_id,proposalIds[index-1]);
    assert.equal(comparison.offered_price?.amount,amount);
    assert.equal(comparison.upfront,null);assert.equal(comparison.nominal_maximum,null);
  }
  const historyBody={schema:'combined-prior-bid-reading-rebind/1',
    parent_revision:previous.revision,parent_basis_file:'.extract-runs/secureworks-reading-notes-20261018/basis.json',
    parent_basis_sha256:hash(fs.readFileSync(path.join(ROOT,'.extract-runs/secureworks-reading-notes-20261018/basis.json'))),
    parent_history_state:'RETAINED_UNCHANGED_NOT_RELABELED_AS_NEW_GENERATION',
    successor_revision:reading.revision,successor_basis_sha256:hash(basis),
    correction_ids:result.prepared.corrections.map(row=>row.automated_source_correction_id),
    identifier_rebindings:[...idMap].map(([previous,current])=>({previous,current})),
    changed_claim_text:0,changed_event_ownership:0,removed_selected_evidence:0,
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const receipt={...historyBody,receipt_id:contentId('combined-prior-bid-reading-rebind',historyBody)};
  basis.reference_correction_application=receipt;
  const search=require('./prepare-existing-deal-search.cjs').prepareExistingDealSearch({basis,snapshot:result.snapshot,canonical_bytes:result.canonical_bytes});
  assert.equal(search.index.events.length,124);assert.equal(search.index.records.length,296);assert.equal(search.index.background_passages.length,121);
  return {...result,basis,reading,search,receipt,review_history_parent:parent};
}
function save(result){
  const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
  const {createRegisteredCombinedReadingRegistration}=require('../../lib/server/registered-combined-reading-binding');
  fs.mkdirSync(OUTPUT,{mode:0o700});
  const previewBody={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...result.reading,
    sourceUnits:result.source_units.map(({index,text})=>({index,text}))};
  const preview={...previewBody,preview_id:contentId('combined-lawyer-reading-preview',previewBody)};
  const {registration_id,...prior}=JSON.parse(fs.readFileSync(path.join(ROOT,'.extract-runs/secureworks-reading-notes-20261018/registration.json')));
  const registration=createRegisteredCombinedReadingRegistration({...prior,registration_key:'secureworks-prior-bid-reading-20261018',
    analysis_snapshot_id:result.snapshot.analysis_snapshot_id,reading_revision:result.reading.revision,preview_id:preview.preview_id,
    ...Object.fromEntries(['source_account_id','fact_account_id','event_account_id','source_index_id','layout_id'].map(key=>[key,result.reading[key]]))});
  const metadata={sourceDirectory:'.extract-runs/combined-product-secureworks-20261017',previewDirectory:path.relative(ROOT,OUTPUT),
    dealName:'SecureWorks / Sophos',searchAvailable:true};
  require('../../lib/server/save-shared-reading-preview').saveSharedReadingPreview({directory:ROOT,preview,basis:result.basis,
    versionDirectory:metadata.previewDirectory,basis_serialisation:'COMPACT_JSON'});
  for(const[name,value]of Object.entries({'basis.json':result.basis,'reading.json':result.reading,'receipt.json':result.receipt,
    'source-units.json':result.source_units,'registration.json':registration,'artifact-location.json':metadata}))saveExclusive(path.join(OUTPUT,name),value);
  require('./prepare-metsera-combined-search.cjs').savePreparation(result.search,path.join(OUTPUT,'search'));
  return {directory:OUTPUT,reading_revision:result.reading.revision,preparation_id:result.search.preparation.preparation_id,
    state:'PREPARED_NOT_SELECTED',provider_calls:0};
}
module.exports={successorFacts,successorEvents,successorReading,save,OUTPUT};
if(require.main===module)successorReading().then(result=>console.log(JSON.stringify(process.argv[2]==='--save'?save(result):{facts:result.fact_account.records.length,
  fact_account_id:result.fact_account.account_id,source_account_id:result.fact_account.source_account_id,
  event_count:result.event_account.events.length,event_account_id:result.event_account.event_account_id,
  reading_revision:result.reading.revision,
  remaining_reference_warnings:result.reference_limitations.items.length,resolved:result.reference_limitations.resolved_items.length,
  selected:false,provider_calls:0}))).catch(error=>{console.error(error.stack);process.exitCode=1;});
