'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createInphiConnectedViewWorklist}=require('../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');
const {SCHEMA,itemId}=require('../scripts/experiments/prepare-inphi-connected-view-source-reviews.cjs');
const {prepareInphiConnectedViewSourceReviews:productionPrepare}=require('../scripts/experiments/prepare-inphi-connected-view-source-reviews.cjs');
const {prepareForTest}=require('./helpers/inphi-connected-view-source-review-harness');
const {fixture:canonicalFixture}=require('./helpers/inphi-connected-view-fixture');
const prepare=(input,constructors)=>prepareForTest(input,constructors);

test('production source-review preparation rejects constructor overrides',()=>{
  assert.throws(()=>productionPrepare({constructors:{process(){}}}),/CONSTRUCTOR_OVERRIDE_FORBIDDEN/);
});

const evidence='evidence-span:'+'c'.repeat(64);
const ref=(record_id,concept_id)=>({occurrence_id:'occurrence:'+record_id.replace(/[^a-f0-9]/g,'a').padEnd(64,'a').slice(0,64),
  concept_id,record_kind:'DRAFT_PROPOSAL',record_id,selected_revision_id:'revision:'+'b'.repeat(64)});
const record=(record_ref,value)=>({record_ref,record:{value},selected_evidence_span_ids:[evidence],
  checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}});
function legacyFixture({unsupported=false}={}){
  const signing=ref('candidate:'+'1'.repeat(64),'process.signing'),activity=ref('candidate:'+'2'.repeat(64),'contact.event');
  const engagement=ref('candidate:'+'3'.repeat(64),'adviser.engagement'),advice=ref('candidate:'+'4'.repeat(64),'adviser.advice');
  const aggregate=ref('candidate:'+'5'.repeat(64),'process.aggregate_activity');
  const facts=[record(signing,{agreement_name:'Mutual NDA',signing_date:'2020-10-01',parties:['Inphi','Marvell']}),
    record(activity,{actors:['Inphi','Qatalyst']}),record(engagement,{adviser:'Qatalyst',client:'Inphi',disclosed_role:'financial adviser'}),
    record(advice,{adviser:'Qatalyst',subject:'Transaction'}),record(aggregate,{known_participants:['Inphi'],activity_description:'Diligence'})];
  const claim=(text,references)=>{const body={text,references};return {...body,claim_id:contentId('combined-event-claim',body)};};
  const claims=[claim('Inphi and Marvell sign NDA',[{record_ref:signing,evidence_span_ids:[evidence]}]),
    claim('Inphi speaks with Qatalyst',[{record_ref:activity,evidence_span_ids:[evidence]}]),
    claim('Qatalyst advises Inphi',[{record_ref:advice,evidence_span_ids:[evidence]}])];
  const event_id='occurrence:'+'d'.repeat(64),members=[signing,activity,engagement,advice,...(unsupported?[aggregate]:[])]
    .map(record_ref=>({record_ref,evidence_span_ids:[evidence]}));
  const event={event_id,membership_id:'membership',members,context:[],claims,
    presentation:{membership:{state:'DRAFT'},displayable_claim_ids:claims.map(row=>row.claim_id)}};
  const layoutEvent={event_id,title_record_id:signing.record_id,title_claim_id:claims[0].claim_id,kind:'NDA',identity_record_ids:[],
    claims:claims.map(row=>({claim_id:row.claim_id,detail_section:'discussion',card_role:'NONE',term_label:null})),relationships:[],reading_limitations:[]};
  const basis={fact_account:{account_id:'facts',records:facts},event_account:{event_account_id:'events',events:[event]},
    layout:{layout_id:'layout',events:[layoutEvent],views:{process:[],documents:[],advisers:[]}}};
  const inventoryRecord=row=>({record_ref:row.record_ref,value:row.record.value,checks:row.checks,evidence_span_ids:[evidence],owner_event_ids:[event_id]});
  delete basis.fact_account.account_id;basis.fact_account.account_id=contentId('combined-fact-account',basis.fact_account);
  delete basis.event_account.event_account_id;basis.event_account.event_account_id=contentId('combined-event-account',basis.event_account);
  delete basis.layout.layout_id;basis.layout.layout_id=contentId('combined-lawyer-reading-layout',basis.layout);
  const inventory={schema:'local-inphi-connected-view-selection-inventory/1',status:'PREPARATION_ONLY',applied:false,fact_acceptance:false,
    input:{fact_account_id:basis.fact_account.account_id,event_account_id:'before-generation'},records:[inventoryRecord(facts[0]),inventoryRecord(facts[2])],
    adviser_work_candidates:[{record_ref:advice,adviser:'Qatalyst',checks:facts[3].checks,evidence_span_ids:[evidence]}]};
  const reading={fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    layout_id:basis.layout.layout_id,revision:'e'.repeat(64)};
  const worklist=createInphiConnectedViewWorklist({basis,reading,inventory});
  return {basis,reading,inventory,worklist};
}
function fixture({unsupported=false}={}){
  const value=canonicalFixture({aggregate:unsupported});
  return {basis:value.basis,reading:value.reading,inventory:value.inventory,
    worklist:createInphiConnectedViewWorklist(value)};
}
function review(value,states={}){
  const {worklist}=value,decision=(view,candidate)=>{
    const id=itemId(worklist.worklist_id,view,candidate);
    if(states[view]==='UNRESOLVED')return {item_id:id,state:'UNRESOLVED',rationale:'The cited source does not resolve this selection.',reviewed_evidence_span_ids:
      view==='process'?candidate.identity.evidence_span_ids:view==='documents'?candidate.evidence_span_ids:candidate.work_evidence_span_ids};
    if(view==='process')return {item_id:id,state:'SUPPORTED',link:{event_id:candidate.event_id,membership_id:candidate.membership_id,
      party:candidate.party,capacity:'PRINCIPAL',identity:candidate.identity,activity:candidate.activity,
      source_assessment:{state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',rationale:'The source identifies the party and its activity.',human_review:'NOT_REVIEWED',provider_call:null}}};
    if(view==='documents')return {item_id:id,state:'SUPPORTED',history:{title_record_ref:candidate.title_record_ref,
      title_claim_id:candidate.possible_title_claim_ids[0],claim_reviews:[{claim_id:candidate.owner_claim_ids[0],references:[],
        state:'SUPPORTED_PROPOSED',rationale:'The source supports this document history.'}]},
      unresolved_claims:candidate.owner_claim_ids.slice(1).map(claim_id=>({claim_id,rationale:'The source does not establish this claim as document history.',
        reviewed_evidence_span_ids:candidate.evidence_span_ids}))};
    return {item_id:id,state:'SUPPORTED',link:{adviser_record_ref:candidate.adviser_record_ref,alias_record_refs:candidate.alias_record_refs,
      owner_event_id:candidate.owner_event_id,claim_id:candidate.claim_id,claim:candidate.claim,references:[],
      source_assessment:{state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',rationale:'The source identifies the adviser and its work.',human_review:'NOT_REVIEWED',provider_call:null}}};
  };
  return {schema:SCHEMA,worklist_id:worklist.worklist_id,fact_account_id:worklist.fact_account_id,event_account_id:worklist.event_account_id,
    reading_revision:worklist.reading_revision,reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',provider_calls:0,fact_acceptance:false,
    decisions:{process:worklist.process.candidates.map(row=>decision('process',row)),documents:worklist.documents.candidates.map(row=>decision('documents',row)),
      advisers:worklist.advisers.candidates.map(row=>decision('advisers',row))}};
}
function constructors(calls){return {
  process:input=>{calls.push(['process',input]);return {review_id:'process-review'};},
  documents:input=>{calls.push(['documents',input]);return {review:{review_id:'document-review'},provider_calls:0};},
  advisers:input=>{calls.push(['advisers',input]);return {review_id:'adviser-review'};}
};}

test('packages only explicit supported rows through the three normal review constructors',()=>{
  const value=fixture(),source_review=review(value),calls=[],before=structuredClone({value,source_review});
  const output=prepare({...value,source_review,source_units:[],canonical_bytes:Buffer.alloc(0)},constructors(calls));
  assert.deepEqual(calls.map(row=>row[0]),['process','documents','advisers']);
  assert.equal(calls[0][1].links[0].capacity,'PRINCIPAL');
  assert.equal(calls[1][1].histories[0].title_record_ref.record_id,value.worklist.documents.candidates[0].title_record_ref.record_id);
  assert.equal(calls[2][1].links[0].claim_id,value.worklist.advisers.candidates[0].claim_id);
  assert.equal(output.application_performed,false);assert.equal(output.provider_calls,0);
  assert.equal(output.unresolved.documents.length,value.worklist.documents.candidates[0].owner_claim_ids.length-1);
  assert.equal(output.selection_id,contentId('inphi-connected-view-reviewed-selections',(({selection_id,...body})=>body)(output)));
  assert.deepEqual({value,source_review},before);
});

test('requires one explicit decision for every worklist candidate',()=>{
  const value=fixture(),source_review=review(value);source_review.decisions.process=[];
  assert.throws(()=>prepare({...value,source_review},constructors([])),/DECISIONS_INCOMPLETE/);
});

test('preserves unresolved candidates and unsupported rows without invoking their constructor',()=>{
  const value=fixture({unsupported:true}),source_review=review(value,{process:'UNRESOLVED'}),calls=[];
  const output=prepare({...value,source_review},constructors(calls));
  assert(!calls.some(row=>row[0]==='process'));assert.equal(output.unresolved.process.length,value.worklist.process.candidates.length);
  assert.deepEqual(output.preserved_unsupported.process,value.worklist.process.unsupported);
  assert(output.preserved_unsupported.process.some(row=>row.code==='KNOWN_PARTICIPANTS_NOT_SUPPORTED_BY_PROCESS_LINK_API'));
});

test('partitions duplicate event-party activities and preserves the absent target-lane limitation',()=>{
  const base=canonicalFixture({proposalAnchor:true}),value={basis:base.basis,reading:base.reading,inventory:base.inventory,
    worklist:createInphiConnectedViewWorklist(base)},source_review=review(value,{documents:'UNRESOLVED',advisers:'UNRESOLVED'}),seen=new Set();
  assert.equal(value.worklist.process.candidates.length,2);
  for(const [index,candidate]of value.worklist.process.candidates.entries()){
    const key=candidate.event_id+'|'+candidate.party;if(!seen.has(key)){seen.add(key);continue;}
    source_review.decisions.process[index]={item_id:itemId(value.worklist.worklist_id,'process',candidate),state:'UNRESOLVED',
      rationale:'The first exact activity is retained for this event and party; this second activity remains unresolved.',
      reviewed_evidence_span_ids:[...candidate.identity.evidence_span_ids,...candidate.activity.evidence_span_ids]};
  }
  const output=productionPrepare({...value,source_review,source_units:base.source_units,canonical_bytes:base.canonical_bytes});
  assert.equal(output.process_review.links.length,1);assert.equal(output.unresolved.process.length,1);
  assert(output.preserved_unsupported.process.some(row=>row.code==='NORMAL_DERIVATION_EXCLUDES_BID_PROPOSAL_TARGET_LANE'
    &&row.detail.target_party==='Inphi'&&row.detail.candidate_created===false&&row.detail.link_created===false));
});

test('rejects changed identities, evidence and generated claim bindings before review construction',()=>{
  for(const mutate of [
    value=>{value.worklist.process.candidates[0].party='Unrelated party';},
    value=>{value.worklist.process.candidates[0].identity.expected_value=['Different party'];},
    value=>{value.worklist.documents.candidates[0].evidence_span_ids=['evidence-span:'+'f'.repeat(64)];},
    value=>{value.worklist.advisers.candidates[0].claim.claim_id='combined-event-claim:'+'f'.repeat(64);}
  ]){
    const value=fixture();mutate(value);
    const {worklist_id,...body}=value.worklist;value.worklist.worklist_id=contentId('inphi-connected-view-worklist',body);
    const source_review=review(value),calls=[];
    assert.throws(()=>prepare({...value,source_review},constructors(calls)),/(WORKLIST_INVALID|CANDIDATE_BINDING_INVALID)/);
    assert.equal(calls.length,0);
  }
});

test('rejects an omitted and resealed candidate by rebuilding the worklist from inventory',()=>{
  const value=fixture();value.worklist.process.candidates=[];
  const {worklist_id,...body}=value.worklist;value.worklist.worklist_id=contentId('inphi-connected-view-worklist',body);
  const source_review=review(value),calls=[];
  assert.throws(()=>prepare({...value,source_review},constructors(calls)),/WORKLIST_INVALID/);
  assert.equal(calls.length,0);
});

test('rejects a changed fact-account body left under its old account ID on an all-unresolved path',()=>{
  const value=fixture(),source_review=review(value,{process:'UNRESOLVED',documents:'UNRESOLVED',advisers:'UNRESOLVED'}),calls=[];
  value.basis.fact_account.records[0].record.value.parties.push('Changed');
  assert.throws(()=>prepare({...value,source_review},constructors(calls)),/WORKLIST_INVALID/);
  assert.equal(calls.length,0);
});

test('rejects a claim reference with evidence not selected on the exact referenced record',()=>{
  const value=fixture(),claim=value.basis.event_account.events[0].claims[1];
  claim.references[0].evidence_span_ids=['evidence-span:'+'f'.repeat(64)];
  const oldId=claim.claim_id;claim.claim_id=contentId('combined-event-claim',{text:claim.text,references:claim.references});
  const event=value.basis.event_account.events[0];event.presentation.displayable_claim_ids=event.presentation.displayable_claim_ids.map(id=>id===oldId?claim.claim_id:id);
  const layout=value.basis.layout.events[0];layout.claims=layout.claims.map(row=>row.claim_id===oldId?{...row,claim_id:claim.claim_id}:row);
  delete value.basis.event_account.event_account_id;value.basis.event_account.event_account_id=contentId('combined-event-account',value.basis.event_account);
  delete value.basis.layout.layout_id;value.basis.layout.layout_id=contentId('combined-lawyer-reading-layout',value.basis.layout);
  value.reading.event_account_id=value.basis.event_account.event_account_id;value.reading.layout_id=value.basis.layout.layout_id;
  assert.throws(()=>createInphiConnectedViewWorklist({basis:value.basis,reading:value.reading,inventory:value.inventory}),/READING_BINDING_INVALID/);
});

test('rejects a resealed worklist whose reading or account binding changed',()=>{
  const value=fixture();value.worklist.reading_revision='f'.repeat(64);
  const {worklist_id,...body}=value.worklist;value.worklist.worklist_id=contentId('inphi-connected-view-worklist',body);
  const source_review=review(value);
  assert.throws(()=>prepare({...value,source_review},constructors([])),/WORKLIST_INVALID/);
});
