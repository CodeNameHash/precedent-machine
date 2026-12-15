'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {deriveCombinedReadingViews}=require('../lib/server/combined-reading-views');
const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
const savedConfig=path.resolve(__dirname,'../.extract-runs/taleo-reading-61-views-config-20261019.json');
test('saved corrected views retain facts and expose checked adviser attendance without saving verification objects',
 {skip:!fs.existsSync(savedConfig)},async()=>{
  const config=JSON.parse(fs.readFileSync(savedConfig));
  const directory=fs.mkdtempSync(path.resolve(__dirname,'../.extract-runs/views-test-'));
  const destination=path.join(directory,'result');
  const prepare=require('../scripts/experiments/prepare-existing-deal-views.cjs').prepare;
  const result=await prepare({...config,destination});
  const basis=JSON.parse(fs.readFileSync(path.join(destination,'basis.json')));
  const original=JSON.parse(fs.readFileSync(config.basis_file));
  assert.deepEqual(basis.fact_account,original.fact_account);assert.deepEqual(basis.event_account,original.event_account);
  assert.equal(Object.hasOwn(basis,'draft_correction_input'),false);
  assert.equal(result.layout.views.advisers.length,1);
  assert.equal(result.layout.views.advisers[0].attendance_record_ids.length,6);
  assert.equal(result.reading.draft.events.length,61);
  assert.equal(result.unsupported_candidates.length,121);
  const namedActivities=result.unsupported_candidates.filter(row=>row.view==='process'&&row.record_ref.concept_id==='process.aggregate_activity');
  assert.equal(namedActivities.length,4);assert(namedActivities.every(row=>row.reason==='EXPLICIT_VIEW_IDENTITY_LINK_REQUIRED'));
  await assert.rejects(prepare({...config,destination}));
 });
function emptyViews(basis){basis=structuredClone(basis);basis.layout.views={process:[],documents:[],advisers:[]};
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');return basis;}
function saved(){return emptyViews(JSON.parse(fs.readFileSync(path.join(__dirname,
  '../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json'),'utf8')));}
function reviewFor(basis,record,field){
  const assessed={fact_account_id:basis.fact_account.account_id,source_account_id:basis.fact_account.source_account_id,
    record_ref:record.record_ref,field,state:'UNRESOLVED',observed_value:field==='concept_id'?record.record_ref.concept_id:record.record.value[field],
    selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
  const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:basis.fact_account.account_id,
    source_account_id:basis.fact_account.source_account_id,assessments:[{...assessed,assessment_id:contentId('combined-recorded-semantic-assessment',assessed)}],
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {...body,review_id:contentId('combined-semantic-review',body)};
}

test('explicit empty-view derivation preserves an already reviewed documents view',()=>{
 const base=fixture({nda:true}),first=deriveCombinedReadingViews({basis:base});
 const basis=structuredClone(base);basis.layout.views.documents=first.layout.views.documents;
 basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');const before=structuredClone(basis);
 const result=deriveCombinedReadingViews({basis,requested_views:['process','advisers']});
 assert.deepEqual(result.layout.views.documents,before.layout.views.documents);
 assert.deepEqual(result.layout.views.process,first.layout.views.process);assert.deepEqual(basis,before);
 assert(result.unsupported_candidates.every(row=>row.view!=='documents'));
 assert.deepEqual(result.requested_views,['process','advisers']);
 assert.throws(()=>deriveCombinedReadingViews({basis}),/EXISTING_SELECTIONS_REQUIRE_REVIEW/);
 for(const requested_views of [[],['process','process'],['unknown'],['documents']])
  assert.throws(()=>deriveCombinedReadingViews({basis,requested_views}));
});

const kcsDerived=path.resolve(__dirname,'../.extract-runs/kcs-empty-views-derived-20261019/basis.json');
test('saved KCS empty-view derivation preserves all facts, event claims and reviewed document histories',
 {skip:!fs.existsSync(kcsDerived)},()=>{
 const old=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.extract-runs/kcs-next-seven-concise-documents-reading-20261019/basis.json')));
 const next=JSON.parse(fs.readFileSync(kcsDerived));
 assert.deepEqual(next.fact_account,old.fact_account);assert.deepEqual(next.event_account,old.event_account);
 assert.deepEqual(next.layout.events,old.layout.events);assert.deepEqual(next.layout.views.documents,old.layout.views.documents);
 assert.deepEqual(next.layout.views.process.map(row=>row.party_label),['Party A','CPRL','CN']);
 assert(next.layout.views.advisers.length>0);
 assert.equal(next.view_derivation.changed_fact_records,0);assert.equal(next.view_derivation.fact_acceptance,false);
});

test('typed NDA identity supports a no-bid party lane and exact document claims without changing facts',()=>{
  const basis=fixture({nda:true}),before=structuredClone(basis),result=deriveCombinedReadingViews({basis});
  assert.deepEqual(result.layout.views.process,[{party_record_id:id('candidate',1),party_label:'Party 1',
    event_ids:[id('occurrence',1),id('occurrence',2)]}]);
  assert.deepEqual(result.layout.views.documents,[{title_record_id:id('candidate',1),
    title_claim_id:basis.event_account.events[0].claims[0].claim_id,
    claim_ids:[basis.event_account.events[0].claims[0].claim_id,basis.event_account.events[1].claims[2].claim_id]}]);
  assert.deepEqual(basis,before);assert.equal(result.changed_fact_records,0);assert.equal(result.changed_event_claims,0);
  assert.equal(result.fact_acceptance,false);assert.equal(result.human_review,'NOT_REVIEWED');
  assert(result.unsupported_candidates.some(row=>row.record_ref.record_id===id('candidate',7)&&row.view==='documents'));
});

test('same-date or contextual records do not gain automatic document or process membership',()=>{
  const basis=fixture(),result=deriveCombinedReadingViews({basis});
  assert.deepEqual(result.layout.views.documents,[]);
  assert.equal(result.layout.views.process[0].event_ids.includes(id('occurrence',7)),false);
  assert(result.unsupported_candidates.some(row=>row.view==='process'&&row.record_ref.record_id===id('candidate',7)));
  assert(result.unsupported_candidates.some(row=>row.view==='documents'&&row.record_ref.record_id===id('candidate',3)));
});

test('existing selections and stale account or source bindings are rejected',()=>{
  const basis=fixture();basis.layout.views.process=[{party_record_id:id('candidate',1),event_ids:[id('occurrence',1)]}];
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  assert.throws(()=>deriveCombinedReadingViews({basis}),/EXISTING_SELECTIONS_REQUIRE_REVIEW/);
  const stale=fixture();stale.fact_account.records[0].record.value.bidder='Changed';
  assert.throws(()=>deriveCombinedReadingViews({basis:stale}),/ACCOUNT_ID_INVALID/);
});

test('saved adviser roles with unknown start dates stay visible and are not merged by firm name',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
  const basis=saved(),before=JSON.stringify(basis),result=deriveCombinedReadingViews({basis});
  const goldman=result.reading.viewSelections.advisers.filter(row=>row.adviser==='Goldman Sachs');
  assert.equal(goldman.length,2);assert(goldman.every(row=>row.timing==='Exact timing not stated'));
  assert(result.layout.views.advisers.filter(row=>!row.kind).every(row=>row.relationship_claim_ids.length));
  assert(result.unsupported_candidates.some(row=>row.record_ref.concept_id==='adviser.advice'));
  assert.equal(JSON.stringify(basis),before);
  const selectedClaims=new Map(basis.event_account.events.flatMap(event=>event.claims.map(claim=>[claim.claim_id,claim])));
  for(const row of result.layout.views.documents)for(const claimId of row.claim_ids)
    assert(selectedClaims.get(claimId).references.some(ref=>ref.record_ref.record_id===row.title_record_id));
  for(const row of result.layout.views.advisers)for(const claimId of row.claim_ids||[])
    assert(selectedClaims.get(claimId).references.some(ref=>ref.record_ref.record_id===row.adviser_record_id));
});

test('held adviser client identity cannot leak through the original value, while other advisers survive',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
  const basis=saved(),record=basis.fact_account.records.find(row=>row.record_ref.concept_id==='adviser.engagement'
    &&row.record.value.adviser==='Goldman Sachs'&&row.record.value.client);
  const semantic_review=reviewFor(basis,record,'client'),result=deriveCombinedReadingViews({basis,semantic_review});
  assert(!result.layout.views.advisers.some(row=>row.adviser_record_id===record.record_ref.record_id));
  assert(result.layout.views.advisers.length>0);
  assert(result.unsupported_candidates.some(row=>row.view==='advisers'&&row.record_ref.record_id===record.record_ref.record_id
    &&row.reason==='IDENTITY_OR_PRESENTATION_FIELD_REQUIRES_REVIEW'));
  const bad=structuredClone(semantic_review);bad.assessments[0].observed_value='Changed';
  assert.throws(()=>deriveCombinedReadingViews({basis,semantic_review:bad}),/REVIEW_VERSION_MISMATCH/);
});

test('held concept is not classified from original typed identity',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
  const basis=saved(),record=basis.fact_account.records.find(row=>row.record_ref.concept_id==='adviser.engagement'
    &&row.record.value.adviser==='Goldman Sachs');
  const result=deriveCombinedReadingViews({basis,semantic_review:reviewFor(basis,record,'concept_id')});
  assert(!result.layout.views.advisers.some(row=>row.adviser_record_id===record.record_ref.record_id));
  assert(result.unsupported_candidates.some(row=>row.view==='advisers'&&row.record_ref.record_id===record.record_ref.record_id
    &&row.reason==='SELECTED_RECORD_OR_CONCEPT_HELD'));
});

test('a held document identity cannot return through its title claim or original fallback value',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
  const basis=saved(),record=basis.fact_account.records.find(row=>row.record_ref.concept_id==='process.signing'
    &&row.record.value.agreement_name);
  const result=deriveCombinedReadingViews({basis,semantic_review:reviewFor(basis,record,'agreement_name')});
  assert(!result.layout.views.documents.some(row=>row.title_record_id===record.record_ref.record_id));
  assert(result.unsupported_candidates.some(row=>row.view==='documents'&&row.record_ref.record_id===record.record_ref.record_id
    &&row.reason==='IDENTITY_OR_PRESENTATION_FIELD_REQUIRES_REVIEW'));
});

const baselinePath=path.join(__dirname,'../.extract-runs/combined-account-summary-baseline-20260914/basis.json');
test('complete generated baseline exposes typed counsel identities without generated prose or inferred attendees',
  {skip:!fs.existsSync(baselinePath)},()=>{
  const basis=JSON.parse(fs.readFileSync(baselinePath,'utf8')),before=JSON.stringify(basis),result=deriveCombinedReadingViews({basis});
  for(const [adviser,client,index] of [['Paul, Weiss, Rifkind, Wharton & Garrison LLP','Metsera',19],
    ['Wachtell, Lipton, Rosen & Katz','Pfizer',69]]){
    const row=result.reading.viewSelections.advisers.find(row=>row.adviser===adviser);
    assert.equal(row.kind,'TYPED_IDENTITY');assert.equal(row.client,client);assert.deepEqual(row.record_ids,[]);
    assert.equal(row.timing,'Exact timing not stated');assert.deepEqual(row.identity_item.source_units,[index]);
    assert.deepEqual(row.attendance_items,[]);
  }
  const rows=result.reading.viewSelections.advisers.filter(row=>row.kind==='ATTENDANCE_ONLY');
  assert.equal(rows.length,5);assert(rows.every(row=>row.client===null&&row.role.startsWith('Legal counsel')));
  assert(!rows.some(row=>/Goldman|Guggenheim|management|Board/.test(row.adviser)));
  assert.deepEqual(require('../lib/storylines/lawyer-reading-selections').inspectViewSelections(result.reading.viewSelections,
    result.reading.draft,result.reading.revision),[]);
  assert.equal(JSON.stringify(basis),before);
});

test('held engagement timing masks only timing on a typed identity while preserving safe client and role',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/combined-product-metsera-20260913')) return;
  const basis=saved(),record=basis.fact_account.records.find(row=>row.record_ref.concept_id==='adviser.engagement'
    &&row.record.value.adviser==='Goldman Sachs');
  const semantic_review=reviewFor(basis,record,'engagement_date'),result=deriveCombinedReadingViews({basis,semantic_review});
  const selection=result.layout.views.advisers.find(row=>row.adviser_record_id===record.record_ref.record_id);
  assert.equal(selection.kind,'TYPED_IDENTITY');
  const shown=result.reading.viewSelections.advisers.find(row=>row.identity_item?.record_id===record.record_ref.record_id);
  assert.equal(shown.client,record.record.value.client);assert.equal(shown.role,record.record.value.disclosed_role);
  assert.equal(shown.timing,'Exact timing not stated');
});

const identityPath=path.join(__dirname,'../.extract-runs/combined-account-summary-baseline-20260914/adviser-identity-links-v1.json');
test('recorded identity links connect exact financial and legal adviser attendance without changing event ownership',
  {skip:!fs.existsSync(baselinePath)||!fs.existsSync(identityPath)},()=>{
  const basis=JSON.parse(fs.readFileSync(baselinePath,'utf8')),before=structuredClone(basis),
    adviser_identity_links=JSON.parse(fs.readFileSync(identityPath,'utf8'));
  const result=deriveCombinedReadingViews({basis,adviser_identity_links}),rows=result.reading.viewSelections.advisers;
  const paul=rows.find(row=>row.adviser==='Paul, Weiss, Rifkind, Wharton & Garrison LLP');
  assert.equal(paul.client,'Metsera');assert.equal(paul.attendance_items.length,15);
  assert.equal(rows.find(row=>row.adviser==='Goldman Sachs'&&row.role.startsWith('Financial adviser')).attendance_items.length,3);
  assert.equal(rows.find(row=>row.adviser==='Guggenheim Securities'&&row.role.startsWith('Financial adviser')).attendance_items.length,1);
  assert(rows.filter(row=>row.role.startsWith('Underwriter')).every(row=>row.attendance_items.length===0));
  assert(!rows.some(row=>row.kind==='ATTENDANCE_ONLY'));assert(rows.every(row=>row.timing==='Exact timing not stated'));
  assert.deepEqual(basis,before);
  assert.deepEqual(require('../lib/storylines/lawyer-reading-selections').inspectViewSelections(result.reading.viewSelections,
    result.reading.draft,result.reading.revision),[]);
  const linked={...basis,layout:result.layout,adviser_identity_links};
  assert.doesNotThrow(()=>require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(linked));
  assert.throws(()=>require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft({...linked,adviser_identity_links:null}),/ADVISER_VIEW_INVALID/);
  const changed=structuredClone(result.layout),selection=changed.views.advisers.find(row=>row.attendance_identity_links?.length);
  selection.attendance_identity_links[0].identity_link_id=adviser_identity_links.links[0].link_id;
  const layout=seal('combined-lawyer-reading-layout',changed,'layout_id');
  assert.throws(()=>require('../lib/server/combined-lawyer-reading-draft').createCombinedLawyerReadingDraft({...linked,layout}),/ADVISER_VIEW_INVALID/);
});
