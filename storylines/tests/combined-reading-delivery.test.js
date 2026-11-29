'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {connectCombinedReadingDelivery}=require('../lib/server/combined-reading-delivery');
const {searchCombinedAccount}=require('../lib/server/combined-search');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const product=path.resolve(__dirname,'../.extract-runs/combined-product-metsera-20260913');
const file=path.join(product,'lawyer-reading-previews/e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12.basis.json');
const present=fs.existsSync(file);
function fixture(){
  const basis=JSON.parse(fs.readFileSync(file,'utf8'));
  basis.layout.views={process:[],documents:[],advisers:[]};delete basis.layout.layout_id;
  basis.layout.layout_id=contentId('combined-lawyer-reading-layout',basis.layout);
  const review={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:basis.fact_account.account_id,
    source_account_id:basis.fact_account.source_account_id,assessments:[],human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  basis.semantic_review={...review,review_id:contentId('combined-semantic-review',review)};
  const reading={...createCombinedLawyerReadingDraft(basis),source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  reading.presentation_hints={draft_revision:reading.revision,events:[]};
  const snapshot=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true})
    .getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
  return {reading,basis,background_source:{snapshot,canonical_bytes:loadLocalSourceBundle({directory:product}).readCanonicalBytes()}};
}

test('delivery joins views and search on one explicit reading basis without changing facts or claims',{skip:!present},()=>{
  const input=fixture(),before=JSON.stringify(input),result=connectCombinedReadingDelivery(input);
  assert.equal(result.search_index.event_account_id,result.reading.event_account_id);
  assert.equal(result.search_index.fact_account_id,result.reading.fact_account_id);
  assert.equal(result.search_index.background_passages.length,95);
  assert.deepEqual(result.basis.event_account,input.basis.event_account);
  assert.deepEqual(result.basis.fact_account,input.basis.fact_account);
  assert(result.reading.viewSelections.documents.length>0);
  assert(result.view_derivation.unsupported_candidates.length>0);
  assert.equal(result.reading.presentation_hints.draft_revision,result.reading.revision);
  assert.equal(result.reading.source_semantics,'NOT_CHECKED');assert.equal(result.reading.fact_acceptance,false);
  assert.equal(result.provider_calls,0);assert.equal(JSON.stringify(input),before);
  const answer=searchCombinedAccount({index:result.search_index,expected_index_id:result.search_index.index_id,
    query:{text:'standstill',concept_id:null,party:null,date_from:null,date_to:null,limit:50,cursor:null}});
  assert(answer.results.length>0);
  const eventIds=new Set(result.basis.event_account.events.map(row=>row.event_id));
  assert(answer.results.every(row=>!row.owner_event||eventIds.has(row.owner_event.event_id)));
});

test('delivery refuses a stale reading, stale hints, absent review and changed source bytes',{skip:!present},()=>{
  const input=fixture();
  for(const change of [value=>{value.reading.revision='old';},value=>{value.reading.presentation_hints.draft_revision='old';},
    value=>{value.basis.semantic_review=null;},value=>{value.background_source=null;}]){
    const changed={...input,reading:structuredClone(input.reading),basis:{...input.basis}};change(changed);
    assert.throws(()=>connectCombinedReadingDelivery(changed),/READING_BASIS_CHANGED|HINT_REVISION_CHANGED|EXPLICIT_BASIS_REQUIRED/);
  }
  assert.throws(()=>connectCombinedReadingDelivery({...input,background_source:{...input.background_source,
    canonical_bytes:Buffer.from('different source')}}),/BACKGROUND_SOURCE_INVALID/);
});

test('embedded accounts must match and delivery returns only authoritative basis objects',{skip:!present},()=>{
  const input=fixture();
  for(const key of ['event_account','source_index','layout']){
    const reading={...input.reading,[key]:{wrong:'revision'}};
    assert.throws(()=>connectCombinedReadingDelivery({...input,reading}),/EMBEDDED_BASIS_CHANGED/);
  }
  Object.assign(input.reading,{event_account:structuredClone(input.basis.event_account),
    source_index:structuredClone(input.basis.source_index),layout:structuredClone(input.basis.layout)});
  const result=connectCombinedReadingDelivery(input);
  assert.strictEqual(result.reading.event_account,result.basis.event_account);
  assert.strictEqual(result.reading.source_index,result.basis.source_index);
  assert.strictEqual(result.reading.layout,result.basis.layout);
});

function proposalHints(input){
  const selected=input.basis.layout.events.find(row=>row.kind==='PROPOSAL');
  const event=input.basis.event_account.events.find(row=>row.event_id===selected.event_id);
  const record=input.basis.fact_account.records.find(row=>row.record_ref.record_id===event.anchor.record_ref.record_id);
  return {draft_revision:input.reading.revision,events:[{event_id:event.event_id,party_record_id:record.record_ref.record_id,
    title_text:input.reading.draft.events.find(row=>row.id===event.event_id).card.title,
    suppress_repeated_party_row:false,suppress_repeated_status_claim_ids:[]}]};
}

test('stale event, title, party, foreign claims and unsupported suppression hints are rejected',{skip:!present},()=>{
  const input=fixture(),hints=proposalHints(input);
  for(const change of [hint=>hint.event_id='missing',hint=>hint.party_record_id='wrong',hint=>hint.title_text='Changed title',
    hint=>hint.suppress_repeated_status_claim_ids=['foreign-claim'],hint=>hint.suppress_repeated_party_row=true]){
    const altered=structuredClone(hints);change(altered.events[0]);
    assert.throws(()=>connectCombinedReadingDelivery({...input,reading:{...input.reading,presentation_hints:altered}}),/HINT_CONTENT_CHANGED|HINT_SUPPRESSION_UNSUPPORTED/);
  }
  const duplicate={...hints,events:[hints.events[0],hints.events[0]]};
  assert.throws(()=>connectCombinedReadingDelivery({...input,reading:{...input.reading,presentation_hints:duplicate}}),/HINT_CONTENT_CHANGED/);
});

test('exact proposal title and status containment retains supported suppression hints across view-only revision',{skip:!present},()=>{
  const input=fixture(),basis=input.basis,selected=basis.layout.events.find(row=>row.kind==='PROPOSAL');
  const event=basis.event_account.events.find(row=>row.event_id===selected.event_id);
  const record=basis.fact_account.records.find(row=>row.record_ref.record_id===event.anchor.record_ref.record_id);
  function claim(text){const body={fact_account_id:basis.fact_account.account_id,membership_id:event.membership_id,
    text,references:[structuredClone(event.anchor)]};
    return {...body,claim_id:contentId('combined-event-claim',body),
      checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},presentation:{state:'DRAFT'}};}
  const title=claim(`${record.record.value.bidder}: non-binding proposal`),status=claim('non-binding proposal');
  event.claims.push(title,status);event.presentation.displayable_claim_ids.push(title.claim_id,status.claim_id);
  selected.title_claim_id=title.claim_id;
  selected.claims.push({claim_id:title.claim_id,detail_section:'discussion',card_role:'NONE',term_label:null},
    {claim_id:status.claim_id,detail_section:'terms',card_role:'PROPOSAL_TERM',term_label:'STATUS'});
  delete basis.event_account.event_account_id;basis.event_account.event_account_id=contentId('combined-event-account',basis.event_account);
  basis.layout.event_account_id=basis.event_account.event_account_id;delete basis.layout.layout_id;
  basis.layout.layout_id=contentId('combined-lawyer-reading-layout',basis.layout);
  input.reading={...createCombinedLawyerReadingDraft(basis),fact_acceptance:false};
  input.reading.presentation_hints=proposalHints(input);
  const hint=input.reading.presentation_hints.events[0];hint.suppress_repeated_party_row=true;
  hint.suppress_repeated_status_claim_ids=[status.claim_id];
  const before=structuredClone(input.reading.presentation_hints),result=connectCombinedReadingDelivery(input);
  assert.deepEqual(result.reading.presentation_hints.events,before.events);
  assert.equal(result.reading.presentation_hints.draft_revision,result.reading.revision);
  assert.notEqual(result.reading.revision,input.reading.revision);
  assert.deepEqual(result.basis.event_account,input.basis.event_account);
});
