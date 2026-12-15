'use strict';
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const {explicitAdviserRole}=require('../storylines/lawyer-reading-selections');
const clone=value=>structuredClone(value);
const text=value=>typeof value==='string'&&value.trim().length>0;
const parties=(value,concept)=>[value.bidder,value.position_owner,value.recipient,
  ...(concept==='process.aggregate_activity'&&Array.isArray(value.known_participants)?value.known_participants:[]),...['actors','parties','recipients']
  .flatMap(key=>Array.isArray(value[key])?value[key]:[])].filter(text);
const fail=code=>{throw Error('COMBINED_READING_VIEWS_'+code);};

function deriveCombinedReadingViews({basis,semantic_review=basis?.semantic_review||null,
  adviser_identity_links=basis?.adviser_identity_links||null,requested_views=null}={}){
  const requested=requested_views===null?['process','documents','advisers']:requested_views;
  if(!Array.isArray(requested)||!requested.length||new Set(requested).size!==requested.length
    ||requested.some(view=>!['process','documents','advisers'].includes(view)))fail('REQUESTED_VIEWS_INVALID');
  const original=createCombinedLawyerReadingDraft(basis);
  if(requested.some(view=>basis.layout.views[view].length))fail('EXISTING_SELECTIONS_REQUIRE_REVIEW');
  const facts=basis.fact_account,events=new Map(basis.event_account.events.map(event=>[event.event_id,event]));
  const selected=basis.layout.events.filter(row=>events.get(row.event_id).presentation.membership.state!=='HELD');
  const projected=semantic_review?projectCombinedSemanticFacts({fact_account:facts,source_account:basis.source_account,
    review:semantic_review,expected_review_id:semantic_review.review_id}):null;
  const safe=new Map((projected?projected.records:facts.records.filter(record=>record.checks.structural.state==='PASS'
    &&!['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state)).map(record=>({record_ref:record.record_ref,
      safe_value:record.record.value,held_fields:[]}))).map(row=>[row.record_ref.record_id,row]));
  const claims=selected.flatMap(row=>{
    const event=events.get(row.event_id),placed=new Set(row.claims.map(claim=>claim.claim_id));
    return event.claims.filter(claim=>placed.has(claim.claim_id)&&event.presentation.displayable_claim_ids.includes(claim.claim_id))
      .map(claim=>({event_id:row.event_id,claim}));
  });
  const claimsFor=id=>claims.filter(({claim})=>claim.references.some(ref=>ref.record_ref.record_id===id)).map(({claim})=>claim.claim_id);
  const eventIdsFor=id=>selected.filter(row=>[...events.get(row.event_id).members,...events.get(row.event_id).context]
    .some(ref=>ref.record_ref.record_id===id)).map(row=>row.event_id);
  const unsupported=[],views={process:[],documents:[],advisers:[]},used=new Set();
  const recordIds=new Set(facts.records.map(record=>record.record_ref.record_id));
  const mark=(view,id)=>used.add(view+'\0'+id);
  const report=(view,record,reason)=>{if(requested.includes(view))unsupported.push({view,record_ref:clone(record.record_ref),
    event_ids:eventIdsFor(record.record_ref.record_id),claim_ids:claimsFor(record.record_ref.record_id),reason});};
  const identityLinks=adviser_identity_links?require('./combined-adviser-identity').validateCombinedAdviserIdentityLinks({
    fact_account:facts,source_account:basis.source_account,identity_links:adviser_identity_links,semantic_review}):[];
  const targets=new Set([...safe.values()].filter(row=>row.record_ref.concept_id==='bid.proposal')
    .map(row=>row.safe_value.target).filter(text));
  const identities=new Map();
  for(const row of selected){
    const event=events.get(row.event_id),record=safe.get(event.anchor.record_ref.record_id);
    if(!record)continue;
    const value=record.safe_value,labels=record.record_ref.concept_id==='bid.proposal'?[value.bidder]
      :row.kind==='NDA'&&record.record_ref.concept_id==='process.signing'&&text(value.agreement_name)
        ?(Array.isArray(value.parties)?value.parties:[]):[];
    for(const party of labels.filter(text))if(!targets.has(party)&&!identities.has(party))identities.set(party,record);
  }
  for(const [party,identity] of identities){
    const event_ids=selected.filter(row=>events.get(row.event_id).members.some(ref=>{
      const record=safe.get(ref.record_ref.record_id);
      return record&&parties(record.safe_value,record.record_ref.concept_id).includes(party);
    })).map(row=>row.event_id);
    if(event_ids.length){views.process.push({party_record_id:identity.record_ref.record_id,party_label:party,event_ids});
      for(const event_id of event_ids)for(const ref of events.get(event_id).members){
        const record=safe.get(ref.record_ref.record_id);if(record&&parties(record.safe_value,record.record_ref.concept_id).includes(party))mark('process',ref.record_ref.record_id);
      }}
  }
  for(const record of facts.records){
    const id=record.record_ref.record_id,concept=record.record_ref.concept_id,row=safe.get(id),value=row?.safe_value;
    const claim_ids=claimsFor(id);
    if(['process.signing','exclusivity.entered'].includes(concept)){
      const owner=selected.find(event=>events.get(event.event_id).members.some(ref=>ref.record_ref.record_id===id));
      const title=owner&&owner.title_record_id===id&&owner.title_claim_id&&claim_ids.includes(owner.title_claim_id)?owner.title_claim_id:null;
      const identityHeld=row?.held_fields.some(hold=>['agreement_name','subject'].includes(hold.field));
      if(value&&!identityHeld&&claim_ids.length&&(title||text(value.agreement_name)||text(value.subject))){
        views.documents.push({title_record_id:id,...(title?{title_claim_id:title}:{}),claim_ids});mark('documents',id);
      }
    }
    if(concept==='adviser.engagement'&&value&&text(value.adviser)&&text(value.disclosed_role)&&eventIdsFor(id).length){
      const identityHeld=row.held_fields.some(hold=>['adviser','client','disclosed_role'].includes(hold.field));
      const timingHeld=row.held_fields.some(hold=>['engagement_date','relative_time'].includes(hold.field));
      if(!identityHeld){
        views.advisers.push({...(claim_ids.length&&!timingHeld?{}:{kind:'TYPED_IDENTITY'}),
          adviser_record_id:id,claim_ids,relationship_claim_ids:claim_ids,attendance_record_ids:[]});
        mark('advisers',id);
      }
    }
    if(concept==='meeting.attendance'&&value&&text(value.attendee_name)&&explicitAdviserRole(value.attendee_role)
      &&selected.some(event=>event.kind==='BOARD'&&event.identity_record_ids.includes(id))){
      views.advisers.push({kind:'ATTENDANCE_ONLY',attendance_record_ids:[id]});mark('advisers',id);
    }
  }
  for(const selection of views.advisers.filter(row=>row.adviser_record_id)){
    const links=identityLinks.filter(link=>link.adviser_record_ref.record_id===selection.adviser_record_id
      &&selected.some(event=>event.kind==='BOARD'&&event.identity_record_ids.includes(link.attendance_record_ref.record_id)));
    if(links.length){
      selection.attendance_record_ids=[...new Set(links.map(link=>link.attendance_record_ref.record_id))];
      selection.attendance_identity_links=links.map(link=>({attendance_record_id:link.attendance_record_ref.record_id,identity_link_id:link.link_id}));
      for(const id of selection.attendance_record_ids)mark('advisers',id);
    }
  }
  const linkedAttendance=new Set(views.advisers.flatMap(row=>row.adviser_record_id?row.attendance_record_ids:[]));
  views.advisers=views.advisers.filter(row=>row.kind!=='ATTENDANCE_ONLY'||!linkedAttendance.has(row.attendance_record_ids[0]));
  for(const record of facts.records){
    const id=record.record_ref.record_id,concept=record.record_ref.concept_id,row=safe.get(id);
    const candidates=[...((parties(record.record.value,concept).length||['bid.proposal','contact.event'].includes(concept))?['process']:[]),
      ...((['process.signing','negotiation.event','process.material_event'].includes(concept)
        ||concept.startsWith('exclusivity.')||concept.startsWith('confidentiality.'))?['documents']:[]),
      ...((concept.startsWith('adviser.')||concept==='meeting.attendance')?['advisers']:[])];
    for(const view of candidates)if(!used.has(view+'\0'+id))report(view,record,!row?'SELECTED_RECORD_OR_CONCEPT_HELD':
      !eventIdsFor(id).length?'NO_SELECTED_EVENT':!claimsFor(id).length?'NO_DISPLAYED_CLAIM':
      row.held_fields.length?'IDENTITY_OR_PRESENTATION_FIELD_REQUIRES_REVIEW':'EXPLICIT_VIEW_IDENTITY_LINK_REQUIRED');
  }
  if(unsupported.some(row=>!recordIds.has(row.record_ref.record_id)))fail('RECORD_NOT_SELECTED');
  const layout=clone(basis.layout);for(const view of requested)layout.views[view]=views[view];delete layout.layout_id;
  layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const reading=createCombinedLawyerReadingDraft({...basis,layout,semantic_review,adviser_identity_links});
  const body={schema:requested_views===null?'combined-reading-view-derivation/1':'combined-reading-view-derivation/2',
    ...(requested_views===null?{}:{requested_views:[...requested]}),parent_layout_id:basis.layout.layout_id,layout_id:layout.layout_id,
    fact_account_id:facts.account_id,event_account_id:basis.event_account.event_account_id,
    semantic_review_id:semantic_review?.review_id||null,...(adviser_identity_links?{adviser_identity_links_id:adviser_identity_links.identity_links_id}:{}),method:'EXACT_TYPED_IDENTITY_ONLY',
    unsupported_candidates:unsupported,changed_fact_records:0,changed_event_claims:0,
    source_semantics:'NOT_NEWLY_CHECKED',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {layout,reading,parent_revision:original.revision,...body,derivation_id:contentId('combined-reading-view-derivation',body)};
}
module.exports={deriveCombinedReadingViews};
