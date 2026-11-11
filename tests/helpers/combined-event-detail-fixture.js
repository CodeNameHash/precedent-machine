'use strict';
const {contentId}=require('../../lib/storylines/phase0-analysis');
const clone=x=>structuredClone(x),id=(kind,n)=>kind+':'+String(n).padStart(64,'0');
const seal=(kind,v,key)=>{const b=clone(v);delete b[key];return {...b,[key]:contentId(kind,b)};};
function fixture(options={}){
  const defs=[
    ['bid.proposal',{bidder:'Party 1',target:'Metsera',proposal_date:'2025-09-08',proposal_label:'Prior proposal',consideration:'$40 per share plus up to $10 CVR.',source_binding_characterisation:'Non-binding'}],
    ['bid.proposal',{bidder:'Party 1',target:'Metsera',proposal_date:'2025-09-10',proposal_label:'Revised proposal',consideration:'$45 per share plus up to $15 CVR.',source_binding_characterisation:'Non-binding'}],
    ['negotiation.event',{position_owner:'Party 1',actors:['Party 1'],subject:'Conditions',disclosed_position:'Support agreement required.',conditions:['Subject to support agreements.'],negotiation_date:'2025-09-10',related_event_references:[]}],
    ['process.consideration_calculation',{calculation_kind:'CONSIDERATION',subject:'Up to $60 per share with contingent CVR.',result_amount:'60',result_unit:'MONEY',result_basis:'PER_SHARE',result_currency:'$',result_origin:'SOURCE_REPORTED',formula:null,conversion_formula:null,conversion_inputs:[],inputs:[{label:'Upfront cash',amount:'45',currency:'$',amount_basis:'PER_SHARE',input_role:'CONSIDERATION_COMPONENT',payment_timing:'UPFRONT'},{label:'Up to $15 CVR',amount:'15',currency:'$',amount_basis:'PER_SHARE',input_role:'CONSIDERATION_COMPONENT',payment_timing:'CONTINGENT'}]}],
    ['process.consideration_calculation',{calculation_kind:'PREMIUM',subject:'Adviser risk-adjusted value compared with closing share price.',result_amount:'64',result_unit:'PERCENT',result_basis:null,result_currency:null,result_origin:'SOURCE_REPORTED',formula:null,conversion_formula:null,conversion_inputs:[],inputs:[{label:'Adviser risk-adjusted value',amount:'54.76',input_role:'COMPARISON_PRICE'},{label:'Closing market share price',amount:null,input_role:'COMPARISON_PRICE'}]}],
    ['bid.change',{change_date:'2025-09-10',change_type:'INCREASE',description:'Upfront cash increased from $40 to $45.',prior_bid_reference:null,revised_bid_reference:null}],
    ['negotiation.event',{position_owner:'Metsera',actors:['Metsera'],subject:'Counterproposal',disclosed_position:'Metsera proposed $70.',conditions:[],negotiation_date:'2025-09-09',related_event_references:[]}]
  ];
  if(options.reportedPremium)defs[4][1]=clone(options.reportedPremium);
  if(options.processQualification)defs[2]=['process.material_event',{
    actors:['Party 1'],event_date:'2025-09-10',relative_time:null,subject:'Potential financing outcome',
    description:'Party 1 discussed a potential financing outcome.',meeting_reference:null,
    conditions:[options.processQualification],related_event_references:[]}];
  if(options.priorBidder)defs[0][1].bidder=options.priorBidder;
  if(Object.hasOwn(options,'priorTarget'))defs[0][1].target=options.priorTarget;
  if(Object.hasOwn(options,'currentTarget'))defs[1][1].target=options.currentTarget;
  if(options.currentCounterproposal)defs[1]=['negotiation.event',{position_owner:'Metsera',actors:['Metsera'],
    subject:'Counterproposal',disclosed_position:'Metsera requested improved terms.',negotiation_date:'2025-09-10'}];
  if(options.documents)for(const i of [0,1])defs[i]=['process.material_event',{actors:['Metsera','Party 1'],
    event_date:i?'2025-09-10':'2025-09-08',subject:i?'Revised merger agreement draft':'Initial merger agreement draft',
    description:i?'Exchanged a revised draft with changed conditions.':'Exchanged an initial draft.'}];
  if(options.exclusivity)defs[2]=['exclusivity.request',{requester:'Party 1',counterparty:'Metsera',request_date:'2025-09-10',scheduled_end_at:'2025-09-30'}];
  if(options.boardMeeting){
    defs[1]=['meeting.occurrence',{meeting_label:'July 10 Meeting'}];
    defs[2]=['governance.decision',{decision_body:'Board',decision:'Authorised outreach.'}];
  }
  if(options.boardSourceQuote){
    defs[1]=['meeting.occurrence',{meeting_label:null,meeting_date:'2025-09-10'}];
    defs[2]=['process.material_event',{subject:'Strategic alternatives',description:'Management discussed the alternatives.'}];
  }
  if(options.nda)defs[0]=['process.signing',{agreement_name:'Confidentiality agreement',parties:['Metsera','Party 1'],signing_date:'2025-09-08',conditions:[]}];
  if(options.aggregate)defs[0]=['process.aggregate_activity',{activity_kind:'CONTACTED',activity_description:'Thereafter, named participants communicated conclusions.',reported_count:null,count_unit:'CONTACTS',count_qualifier:'UNKNOWN',period:'Thereafter',known_participants:options.aggregate,conditions:[]}];
  if(options.contactOwnedProposal)defs.push(['contact.event',{actors:['Party 1','Metsera'],contact_date:'2025-09-10',
    contact_form:'telephone call',subject:'Transmission of the current proposal',conditions:[],related_event_references:[]}]);
  const rows=defs.map(([concept,value],i)=>{const n=i+1,record_ref={record_id:id('candidate',n),concept_id:concept,record_kind:'DRAFT_PROPOSAL',occurrence_id:id('occurrence',n),selected_revision_id:id('revision',n)};
    return {record_ref,record:{...record_ref,value:clone(value)},selected_evidence_span_ids:[id('evidence-span',n)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};});
  const ref=n=>({record_ref:clone(rows[n-1].record_ref),evidence_span_ids:options.contactOwnedProposal&&n===8
    ?clone(rows[n-1].selected_evidence_span_ids):[id('evidence-span',n)]});
  const typed=n=>({kind:'CANDIDATE',candidate_id:id('candidate',n),concept_id:rows[n-1].record_ref.concept_id,evidence_span_id:id('evidence-span',n)});
  rows[3].record.value.related_event_references=[typed(2)];rows[4].record.value.related_event_references=[typed(2)];rows[5].record.value.revised_bid_reference=typed(2);
  if(options.contactOwnedProposal){
    rows[7].record.value.related_event_references=[typed(2)];
    rows[7].selected_evidence_span_ids.push(id('evidence-span',2));
  }
  if(options.calculationSourceAnchor){
    rows[4].record.value.related_event_references=[{kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',
      evidence_span_id:id('evidence-span',2),document_id:'a'.repeat(64),source_unit_id:id('source-unit',2),...options.calculationSourceAnchor}];
    rows[4].selected_evidence_span_ids.push(id('evidence-span',2));
    if(options.candidateBeforeSourceAnchor)rows[4].record.value.related_event_references.unshift(typed(2));
    if(options.ambiguousCalculationAnchor)rows[0].selected_evidence_span_ids.push(id('evidence-span',2));
    if(options.heldCalculation)rows[4].checks.model.state='UNRESOLVED';
  }
  if(options.typedPrior)rows[5].record.value.prior_bid_reference=typed(1);
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',dated_occurrences:rows.map((r,i)=>({occurrence_id:r.record_ref.occurrence_id,
    timing:{state:'EXACT_DATE',label:'2025-09-'+String(i+8).padStart(2,'0'),sort_key:'2025-09-'+String(i+8).padStart(2,'0')},records:[clone(r.record)]})),uncertain_occurrences:[]};
  const units=rows.map((_,i)=>id('source-unit',i+1));
  const fact_account=seal('combined-fact-account',{schema:'storylines-combined-fact-account/1.0.0',source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:options.sourceBinding||{background_range:{source_unit_ids:units}},records:rows,held_records:[],coverage:{source_examination:'NOT_ESTABLISHED'},
    evidence_catalog:options.sourceEvidence||rows.map((r,i)=>({evidence_span_id:id('evidence-span',i+1),source_unit_id:units[i],document_id:options.calculationSourceAnchor?'a'.repeat(64):id('document',1),start_byte:i*20,end_byte:i*20+10,quotation:i===1&&options.boardSourceQuote?options.boardSourceQuote:i===4&&options.reportedPremium?(options.reportedQuotation||options.reportedPremium.reported_result_text):'Source '+(i+1)}))},'account_id');
  const claim=(n,text,refs)=>({claim_id:id('combined-event-claim',n),text,references:refs.map(ref),presentation:{state:'DRAFT'}});
  const ev=(n,members,context,claims)=>{
    const membership_id=id('combined-event-membership',n);
    for(const c of claims){c.fact_account_id=fact_account.account_id;c.membership_id=membership_id;
      c.claim_id=contentId('combined-event-claim',{fact_account_id:c.fact_account_id,membership_id,text:c.text,references:c.references});}
    return {event_id:id('occurrence',n),membership_id,anchor:ref(n),members:members.map(ref),context:context.map(ref),claims,
      presentation:{membership:{state:'DRAFT'},displayable_claim_ids:claims.map(c=>c.claim_id),held_claim_ids:[]}};
  };
  const events=[ev(1,[1],[],[claim(1,options.nda?'No standstill provisions.':'Prior consideration',[1])]),
    ev(options.contactOwnedProposal?8:2,options.contactOwnedProposal?[8,2,3,4,5,6]:options.heldCalculation?[2,3,4,6]:[2,3,4,5,6],[1],[claim(2,'Revised consideration',[2]),claim(3,'Subject to support agreements.',[3]),claim(4,'Changes prior proposal.',[1,2,6])]),
    ev(7,[7],[],[claim(7,'Counterproposal',[7])])];
  const event_account=seal('combined-event-account',{schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,events,
    unassigned_fact_refs:[],held_fact_refs:[],source_examination:'NOT_ESTABLISHED'},'event_account_id');
  const source_index=seal('combined-lawyer-reading-source-index',{schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:fact_account.account_id,
    source_units:units.map((source_unit_id,index)=>({index,source_unit_id})),evidence:rows.map((_,i)=>({evidence_span_id:id('evidence-span',i+1),source_unit_id:units[i],index:i}))},'source_index_id');
  const layout=seal('combined-lawyer-reading-layout',{schema:'storylines-combined-lawyer-reading-layout/1.0.0',fact_account_id:fact_account.account_id,
    event_account_id:event_account.event_account_id,source_index_id:source_index.source_index_id,
    events:events.map(e=>({event_id:e.event_id,kind:options.documents&&[events[0],events[1]].includes(e)?'EVENT':options.nda&&e===events[0]?'NDA':'PROPOSAL',title_record_id:e.anchor.record_ref.record_id,
      title_claim_id:e.claims[0].claim_id,identity_record_ids:[options.contactOwnedProposal&&e===events[1]?id('candidate',2):e.anchor.record_ref.record_id],
      claims:e.claims.map((c,i)=>({claim_id:c.claim_id,detail_section:'terms',card_role:options.documents&&e!==events[2]?(i===0?'EVENT_POINT':'NONE'):options.nda&&e===events[0]?'NDA_STANDSTILL':i===0?'PROPOSAL_TERM':'NONE',term_label:options.documents&&e!==events[2]||options.nda&&e===events[0]?null:i===0?'CONSIDERATION':null})),
      relationships:e===events[1]?[{event_id:id('occurrence',1),relationship:'CHANGES',claim_id:e.claims[2].claim_id}]:[]})),
    views:{process:[],documents:[],advisers:[]}},'layout_id');
  if(options.aggregate){
    const selected=layout.events[0];selected.kind='EVENT';selected.identity_record_ids=[];
    for(const placement of selected.claims){placement.card_role='EVENT_POINT';placement.term_label=null;}
    layout.layout_id=contentId('combined-lawyer-reading-layout',Object.fromEntries(Object.entries(layout).filter(([key])=>key!=='layout_id')));
  }
  if(options.boardMeeting){
    const selected=layout.events[1];selected.kind='EVENT';selected.identity_record_ids=[];
    for(const placement of selected.claims)if(placement.card_role==='PROPOSAL_TERM'){
      placement.card_role='EVENT_POINT';placement.term_label=null;
    }
    layout.layout_id=contentId('combined-lawyer-reading-layout',Object.fromEntries(Object.entries(layout).filter(([key])=>key!=='layout_id')));
  }
  return {source_account,fact_account,event_account,source_index,layout};
}
module.exports={fixture,id,seal,clone};
