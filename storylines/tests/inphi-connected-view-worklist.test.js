'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {createInphiConnectedViewWorklist:create}=require('../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');

const ref=(record_id,concept_id)=>({occurrence_id:'occurrence:'+record_id.replace(/[^a-f0-9]/g,'a').padEnd(64,'a').slice(0,64),
  concept_id,record_kind:'DRAFT_PROPOSAL',record_id,selected_revision_id:'revision:'+'b'.repeat(64)});
const record=(record_ref,value)=>({record_ref,record:{value},selected_evidence_span_ids:['evidence-span:'+'c'.repeat(64)],
  checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}});
function fixture({adviceClaim=true,aggregate=false,duplicateDocument=false,proposalAnchor=false}={}){
  const signing=ref('candidate:'+'1'.repeat(64),proposalAnchor?'bid.proposal':'process.signing'),activity=ref('candidate:'+'2'.repeat(64),'contact.event');
  const engagement=ref('candidate:'+'3'.repeat(64),'adviser.engagement'),advice=ref('candidate:'+'4'.repeat(64),'adviser.advice');
  const aggregateRef=ref('candidate:'+'5'.repeat(64),'process.aggregate_activity');
  const duplicate=ref('candidate:'+'6'.repeat(64),'process.signing');
  const facts=[record(signing,proposalAnchor?{bidder:'Marvell',target:'Inphi',proposal_label:'Marvell proposal'}:
    {agreement_name:'Mutual NDA',signing_date:'2020-10-01',parties:['Inphi','Marvell'],conditions:[]}),
    record(activity,{actors:proposalAnchor?['Inphi','Marvell']:['Inphi','Qatalyst']}),record(engagement,{adviser:'Qatalyst',client:'Inphi',disclosed_role:'financial adviser'}),
    record(advice,{adviser:'Qatalyst',subject:'Transaction'}),record(aggregateRef,{known_participants:['Inphi'],activity_description:'Diligence'})];
  if(duplicateDocument)facts.push(record(duplicate,{agreement_name:'Mutual NDA',signing_date:'2020-10-01',parties:['Inphi','Marvell']}));
  const event_id='occurrence:'+'d'.repeat(64);for(const row of facts)row.record_ref.occurrence_id=event_id;
  const members=[signing,activity,engagement,advice,...(aggregate?[aggregateRef]:[]),...(duplicateDocument?[duplicate]:[])]
    .map(record_ref=>({record_ref,evidence_span_ids:['evidence-span:'+'c'.repeat(64)]}));
  const membershipBody={fact_account_id:null,event_id,anchor:members[0],members,context:[]};
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:[{occurrence_id:event_id,
    timing:{state:'EXACT_DATE',label:'1 October 2020',sort_key:'2020-10-01'},records:facts.map(row=>({...row.record_ref,value:row.record.value,
      evidence_span_ids:row.selected_evidence_span_ids}))}],uncertain_occurrences:[]};
  const source_unit_id='source-unit:'+'9'.repeat(64),evidence_span_id='evidence-span:'+'c'.repeat(64);
  const factBody={schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{analysis_snapshot_id:'analysis-snapshot:'+'8'.repeat(64),read_scope:{analysis_run_id:'analysis-run:'+'7'.repeat(64)},
      document_id:'document:'+'6'.repeat(64),canonical_sha256:'5'.repeat(64),background_range:{start_byte:0,end_byte:10,
        text_sha256:'4'.repeat(64),source_unit_ids:[source_unit_id]}},records:facts,held_records:[],
    evidence_catalog:[{evidence_span_id,source_unit_id,document_id:'document:'+'6'.repeat(64),start_byte:0,end_byte:10,quotation:'Source'}],
    coverage:{source_examination:'NOT_ESTABLISHED'}};
  const fact_account={...factBody,account_id:contentId('combined-fact-account',factBody)};membershipBody.fact_account_id=fact_account.account_id;
  const membership_id=contentId('combined-event-membership',membershipBody);
  const claim=(text,references)=>{const body={fact_account_id:fact_account.account_id,membership_id,text,references};
    return {...body,claim_id:contentId('combined-event-claim',body),checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},presentation:{state:'DRAFT',reason:null}};};
  const documentClaim=claim('Inphi and Marvell sign NDA',[{record_ref:signing,evidence_span_ids:[evidence_span_id]}]);
  const processClaim=claim('Inphi speaks with Qatalyst',[{record_ref:activity,evidence_span_ids:[evidence_span_id]}]);
  const workClaim=claim('Qatalyst advises Inphi',[{record_ref:advice,evidence_span_ids:[evidence_span_id]}]);
  const claims=[documentClaim,processClaim,...(adviceClaim?[workClaim]:[])],event={event_id,membership_id:'membership',members,context:[],claims,
    anchor:members[0],membership_checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},
    presentation:{membership:{state:'DRAFT'},displayable_claim_ids:claims.map(row=>row.claim_id),held_claim_ids:[]}};
  event.membership_id=membership_id;
  const layoutEvent={event_id,title_record_id:signing.record_id,title_claim_id:documentClaim.claim_id,kind:proposalAnchor?'PROPOSAL':'NDA',identity_record_ids:[signing.record_id],
    claims:claims.map((row,index)=>({claim_id:row.claim_id,detail_section:proposalAnchor&&index===0?'terms':'discussion',
      card_role:proposalAnchor&&index===0?'PROPOSAL_TERM':'NONE',term_label:proposalAnchor&&index===0?'OTHER_TERM':null})),relationships:[],reading_limitations:[]};
  const eventBody={schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,events:[event],unassigned_fact_refs:[],held_fact_refs:[],source_examination:'NOT_ESTABLISHED'};
  const event_account={...eventBody,event_account_id:contentId('combined-event-account',eventBody)};
  const sourceIndexBody={schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:fact_account.account_id,
    source_units:[{index:0,source_unit_id}],evidence:[{evidence_span_id,source_unit_id,index:0}]};
  const source_index={...sourceIndexBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceIndexBody)};
  const layoutBody={schema:'storylines-combined-lawyer-reading-layout/1.0.0',fact_account_id:fact_account.account_id,
    event_account_id:event_account.event_account_id,source_index_id:source_index.source_index_id,events:[layoutEvent],views:{process:[],documents:[],advisers:[]}};
  const layout={...layoutBody,layout_id:contentId('combined-lawyer-reading-layout',layoutBody)};
  const basis={source_account,fact_account,event_account,source_index,layout};
  const inventoryRecord=row=>({record_ref:row.record_ref,value:row.record.value,checks:row.checks,
    evidence_span_ids:row.selected_evidence_span_ids,owner_event_ids:[event_id]});
  const inventory={schema:'local-inphi-connected-view-selection-inventory/1',status:'PREPARATION_ONLY',applied:false,fact_acceptance:false,
    input:{fact_account_id:fact_account.account_id,event_account_id:'pre-generation-events'},records:[inventoryRecord(facts[0]),inventoryRecord(facts[2]),
      ...(duplicateDocument?[inventoryRecord(facts.at(-1))]:[])],adviser_work_candidates:[{record_ref:advice,adviser:'Qatalyst',checks:facts[3].checks,
        evidence_span_ids:facts[3].selected_evidence_span_ids}]};
  const reading=createCombinedLawyerReadingDraft(basis);
  return {basis,reading,inventory,ids:{documentClaim:documentClaim.claim_id,processClaim:processClaim.claim_id,
    workClaim:workClaim.claim_id,activity,aggregateRef}};
}

test('mechanically emits Process, Document and Adviser candidates with actual claim IDs only',()=>{
  const value=fixture(),worklist=create(value);
  assert.equal(worklist.application_performed,false);assert.equal(worklist.provider_calls,0);
  assert(worklist.process.candidates.some(row=>row.party==='Inphi'&&row.generated_claim_ids.includes(value.ids.processClaim)));
  assert(worklist.process.candidates.some(row=>row.party==='Inphi'&&row.generated_claim_ids.includes(value.ids.documentClaim)));
  assert.deepEqual(worklist.documents.candidates[0].identity_claim_ids,[value.ids.documentClaim]);
  assert.equal(worklist.advisers.candidates[0].claim_id,value.ids.workClaim);
  assert(/^combined-event-claim:/.test(worklist.advisers.candidates[0].claim_id));
});

test('missing generated adviser claim stops as explicit review-required work',()=>{
  const worklist=create(fixture({adviceClaim:false}));
  assert.equal(worklist.advisers.candidates.length,0);
  assert(worklist.advisers.unsupported.some(row=>row.code==='NO_ACTUAL_GENERATED_CLAIM'&&row.state==='REVIEW_REQUIRED'));
});

test('known participants never become supported Process links',()=>{
  const value=fixture({aggregate:true}),worklist=create(value);
  assert(worklist.process.unsupported.some(row=>row.code==='KNOWN_PARTICIPANTS_NOT_SUPPORTED_BY_PROCESS_LINK_API'
    &&row.record_ref.record_id===value.ids.aggregateRef.record_id));
  assert(!worklist.process.candidates.some(row=>row.activity.record_ref.record_id===value.ids.aggregateRef.record_id));
});

test('duplicate document identities remain unresolved instead of being collapsed',()=>{
  const value=fixture({duplicateDocument:true}),worklist=create(value);
  assert(worklist.documents.unsupported.some(row=>row.code==='POSSIBLE_SHARED_DOCUMENT_IDENTITY_REQUIRES_REVIEW'));
  assert(worklist.documents.unsupported.some(row=>row.code==='NO_ACTUAL_GENERATED_CLAIM'));
  assert.equal(worklist.documents.candidates.length,1);
  assert(worklist.process.candidates.every(row=>row.identity.record_ref.record_id===value.basis.layout.events[0].title_record_id));
  assert.equal(new Set(worklist.process.candidates.map(row=>[row.party,row.event_id,row.activity.record_ref.record_id].join('|'))).size,
    worklist.process.candidates.length);
});

test('Process candidates follow the derived bid-proposal lane and do not create a target lane',()=>{
  const value=fixture({proposalAnchor:true}),worklist=create(value);
  assert(worklist.process.candidates.length>0);
  assert(worklist.process.candidates.every(row=>row.party==='Marvell'
    &&row.identity.record_ref.record_id===value.basis.layout.events[0].title_record_id));
  assert(!worklist.process.candidates.some(row=>row.party==='Inphi'));
  assert.deepEqual(worklist.process.unsupported.find(row=>row.code==='NORMAL_DERIVATION_EXCLUDES_BID_PROPOSAL_TARGET_LANE'),{
    view:'process',code:'NORMAL_DERIVATION_EXCLUDES_BID_PROPOSAL_TARGET_LANE',record_ref:null,detail:{target_party:'Inphi',
      target_record_refs:[value.basis.fact_account.records[0].record_ref],identity_record_ref:null,candidate_created:false,link_created:false},
    state:'REVIEW_REQUIRED'});
});

test('a derived Process lane that does not bind its exact identity is refused',()=>{
  const Module=require('node:module'),target=require.resolve('../scripts/experiments/prepare-inphi-connected-view-worklist.cjs');
  const views=require('../lib/server/combined-reading-views'),load=Module._load;delete require.cache[target];
  Module._load=function(request,parent,isMain){
    if(parent?.filename===target&&request==='../../storylines/lib/server/combined-reading-views')return {deriveCombinedReadingViews(input){
      const result=views.deriveCombinedReadingViews(input);result.layout.views.process[0].party_record_id='candidate:'+'f'.repeat(64);return result;}};
    return load.call(this,request,parent,isMain);
  };
  let forged;
  try{forged=require(target).createInphiConnectedViewWorklist;}finally{Module._load=load;delete require.cache[target];}
  assert.throws(()=>forged(fixture()),/PROCESS_LANE_IDENTITY_INVALID/);
});

test('accepts an assembled reading pair and does not mutate either input',()=>{
  const value=fixture(),assembled={basis:value.basis,reading:value.reading},before=structuredClone({assembled,inventory:value.inventory});
  const worklist=create({assembled,inventory:value.inventory});
  assert.equal(worklist.reading_revision,value.reading.revision);
  assert.deepEqual({assembled,inventory:value.inventory},before);
});

test('existing connected view selections are refused',()=>{
  const value=fixture();value.basis.layout.views.process.push({party_label:'Inphi'});
  assert.throws(()=>create(value),/READING_BINDING_INVALID|VIEWS_ALREADY_SELECTED/);
});

test('a well-shaped but content-invalid generated claim ID is refused before worklist use',()=>{
  const value=fixture(),claim=value.basis.event_account.events[0].claims[0];
  claim.claim_id='combined-event-claim:'+'f'.repeat(64);
  value.basis.layout.events[0].title_claim_id=claim.claim_id;
  value.basis.layout.events[0].claims[0].claim_id=claim.claim_id;
  value.basis.event_account.events[0].presentation.displayable_claim_ids[0]=claim.claim_id;
  assert.throws(()=>create(value),/READING_BINDING_INVALID|CLAIM_ID_INVALID/);
});

test('requires an exact one-to-one event and layout set',()=>{
  const value=fixture();value.basis.layout.events=[];
  assert.throws(()=>create(value),/READING_BINDING_INVALID|READING_COVERAGE_INVALID/);
});

test('requires placed and displayable claim sets to be exact and current',()=>{
  const missing=fixture();missing.basis.layout.events[0].claims.pop();
  assert.throws(()=>create(missing),/READING_BINDING_INVALID|READING_COVERAGE_INVALID/);
  const phantom=fixture();phantom.basis.layout.events[0].claims.push({claim_id:'combined-event-claim:'+'f'.repeat(64)});
  assert.throws(()=>create(phantom),/READING_BINDING_INVALID|READING_COVERAGE_INVALID/);
  const undisplayed=fixture();undisplayed.basis.event_account.events[0].presentation.displayable_claim_ids.pop();
  assert.throws(()=>create(undisplayed),/READING_BINDING_INVALID|READING_COVERAGE_INVALID/);
});

test('rejects resealed relative bindings unless every canonical identity and the full reading rebuild match',()=>{
  const revision=fixture();revision.reading.revision='f'.repeat(64);
  assert.throws(()=>create(revision),/READING_BINDING_INVALID/);
  for(const [name,key]of [['fact_account','account_id'],['event_account','event_account_id'],['source_index','source_index_id'],['layout','layout_id']]){
    const value=fixture();value.basis[name][key]=`${key}:forged`;if(name==='fact_account')value.reading.fact_account_id=value.basis[name][key];
    if(name==='fact_account')value.inventory.input.fact_account_id=value.basis[name][key];
    if(name==='event_account')value.reading.event_account_id=value.basis[name][key];if(name==='layout')value.reading.layout_id=value.basis[name][key];
    assert.throws(()=>create(value),/READING_BINDING_INVALID/);
  }
});
