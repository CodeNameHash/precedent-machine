'use strict';

const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {deriveCombinedReadingViews}=require('../../lib/server/combined-reading-views');

const SCHEMA='local-inphi-connected-view-worklist/1';
const INVENTORY_SCHEMA='local-inphi-connected-view-selection-inventory/1';
const IDENTITY_FIELDS=['parties','party','bidder','position_owner'];
const ACTIVITY_FIELDS=['bidder','position_owner','recipient','actors','parties','recipients'];
const clone=structuredClone;
const text=value=>typeof value==='string'&&value.trim().length>0;
const fail=code=>{throw Error(`INPHI_CONNECTED_VIEW_WORKLIST_${code}`);};
const values=value=>Array.isArray(value)?value:[value];
const safe=row=>row?.checks?.structural?.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(row.checks?.model?.state);
const refKey=ref=>JSON.stringify(ref);
function validateGeneratedClaim(claim){
  if(!text(claim?.text)||!Array.isArray(claim.references))fail('CLAIM_ID_INVALID');
  const body=Object.hasOwn(claim,'fact_account_id')||Object.hasOwn(claim,'membership_id')
    ?{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references}
    :{text:claim.text,references:claim.references};
  if(claim.claim_id!==contentId('combined-event-claim',body))fail('CLAIM_ID_INVALID');
}

function actualReadingIndex({basis,reading}){
  if(!basis?.fact_account||!basis?.event_account||!basis?.layout||!reading
    ||reading.fact_account_id!==basis.fact_account.account_id
    ||reading.event_account_id!==basis.event_account.event_account_id
    ||reading.layout_id!==basis.layout.layout_id)fail('READING_BINDING_INVALID');
  const ids=[['fact_account','account_id','combined-fact-account'],['event_account','event_account_id','combined-event-account'],
    ['source_index','source_index_id','combined-lawyer-reading-source-index'],['layout','layout_id','combined-lawyer-reading-layout']];
  for(const [name,key,kind]of ids){
    const value=basis[name];if(!value)fail('READING_BINDING_INVALID');
    const body=clone(value),actual=body[key];delete body[key];
    if(actual!==contentId(kind,body))fail('READING_BINDING_INVALID');
  }
  let rebuilt;
  try{rebuilt=createCombinedLawyerReadingDraft(basis);}catch{fail('READING_BINDING_INVALID');}
  if(Object.keys(rebuilt).some(key=>!isDeepStrictEqual(reading[key],rebuilt[key])))fail('READING_BINDING_INVALID');
  for(const key of ['event_account','source_index','layout'])if(reading[key]&&!isDeepStrictEqual(reading[key],basis[key]))fail('READING_BINDING_INVALID');
  if(['process','documents','advisers'].some(view=>(basis.layout.views?.[view]||[]).length))fail('VIEWS_ALREADY_SELECTED');
  const facts=new Map(basis.fact_account.records.map(row=>[row.record_ref.record_id,row]));
  const events=new Map(basis.event_account.events.map(row=>[row.event_id,row]));
  const layouts=new Map(basis.layout.events.map(row=>[row.event_id,row]));
  if(facts.size!==basis.fact_account.records.length||events.size!==basis.event_account.events.length
    ||layouts.size!==basis.layout.events.length||events.size!==layouts.size
    ||[...events.keys()].some(eventId=>!layouts.has(eventId)))fail('READING_COVERAGE_INVALID');
  const claims=new Map(),eventClaims=new Map(),owners=new Map();
  for(const [eventId,event]of events){
    const layout=layouts.get(eventId),eventRows=Array.isArray(event.claims)?event.claims:[],layoutRows=Array.isArray(layout.claims)?layout.claims:null;
    if(!layoutRows||!Array.isArray(event.presentation?.displayable_claim_ids))fail('READING_COVERAGE_INVALID');
    for(const claim of eventRows)validateGeneratedClaim(claim);
    const eventIds=eventRows.map(row=>row.claim_id),layoutIds=layoutRows.map(row=>row.claim_id);
    const placedIds=[layout.title_claim_id,...layoutIds].filter(Boolean),displayableIds=event.presentation.displayable_claim_ids;
    const eventSet=new Set(eventIds),placed=new Set(placedIds),displayable=new Set(displayableIds);
    if(eventSet.size!==eventIds.length||new Set(layoutIds).size!==layoutIds.length||displayable.size!==displayableIds.length
      ||placed.size!==new Set(placedIds).size||[...placed].some(id=>!eventSet.has(id))
      ||[...displayable].some(id=>!eventSet.has(id))||placed.size!==displayable.size
      ||[...placed].some(id=>!displayable.has(id)))fail('READING_COVERAGE_INVALID');
    if(event.presentation?.membership?.state==='HELD')continue;
    const rows=eventRows.filter(row=>placed.has(row.claim_id));
    eventClaims.set(eventId,rows);
    for(const claim of rows){
      if(claims.has(claim.claim_id))fail('CLAIM_DUPLICATE');claims.set(claim.claim_id,{event_id:eventId,claim});
    }
    for(const member of [...event.members,...event.context]){
      const list=owners.get(member.record_ref.record_id)||[];list.push({event_id:eventId,member,event,layout});owners.set(member.record_ref.record_id,list);
    }
  }
  return {facts,events,layouts,claims,eventClaims,owners};
}
function claimCandidates(index,recordId,eventId=null){
  const rows=eventId?index.eventClaims.get(eventId)||[]:[...index.claims.values()].map(row=>row.claim);
  return rows.filter(claim=>claim.references.some(reference=>reference.record_ref.record_id===recordId))
    .map(claim=>claim.claim_id);
}
function inventoryRecord(index,row){
  const fact=index.facts.get(row?.record_ref?.record_id);
  if(!fact||!isDeepStrictEqual(fact.record_ref,row.record_ref)||!safe(fact))return null;
  return fact;
}
function unsupported(view,code,record_ref,detail){
  return {view,code,record_ref:record_ref?clone(record_ref):null,detail,state:'REVIEW_REQUIRED'};
}

function exactPartyField(value,party,fields){
  return fields.find(field=>Object.hasOwn(value,field)&&values(value[field]).includes(party))||null;
}
function processWorklist({index,inventory,basis}){
  const candidates=[],unsupportedRows=[],seenLanes=new Set(),seenActivities=new Set();
  let derived;
  try{derived=deriveCombinedReadingViews({basis,requested_views:['process']});}catch{fail('PROCESS_DERIVATION_INVALID');}
  const lanes=derived?.layout?.views?.process;
  if(!Array.isArray(lanes))fail('PROCESS_DERIVATION_INVALID');
  const laneLabels=new Set(lanes.map(lane=>lane?.party_label)),targetRecords=new Map();
  for(const fact of basis.fact_account.records)if(safe(fact)&&fact.record_ref.concept_id==='bid.proposal'&&text(fact.record.value.target)){
    const rows=targetRecords.get(fact.record.value.target)||[];rows.push(clone(fact.record_ref));targetRecords.set(fact.record.value.target,rows);
  }
  for(const [target_party,target_record_refs]of targetRecords)if(!laneLabels.has(target_party))unsupportedRows.push(unsupported('process',
    'NORMAL_DERIVATION_EXCLUDES_BID_PROPOSAL_TARGET_LANE',null,{target_party,target_record_refs,identity_record_ref:null,
      candidate_created:false,link_created:false}));
  for(const lane of lanes){
    if(!text(lane?.party_record_id)||!text(lane?.party_label)||!Array.isArray(lane.event_ids)
      ||!lane.event_ids.length||new Set(lane.event_ids).size!==lane.event_ids.length)fail('PROCESS_LANE_INVALID');
    const laneKey=lane.party_record_id+'|'+lane.party_label;
    if(seenLanes.has(laneKey))fail('PROCESS_LANE_DUPLICATE');seenLanes.add(laneKey);
    const identity=index.facts.get(lane.party_record_id),identityField=identity&&safe(identity)
      ?exactPartyField(identity.record.value,lane.party_label,IDENTITY_FIELDS):null;
    if(!identity||!identityField)fail('PROCESS_LANE_IDENTITY_INVALID');
    const identityInventory=inventory.records.find(row=>isDeepStrictEqual(row.record_ref,identity.record_ref));
    for(const eventId of lane.event_ids){
      const event=index.events.get(eventId);
      if(!event||!Array.isArray(event.members))fail('PROCESS_LANE_EVENT_INVALID');
      for(const member of event.members){
        const fact=index.facts.get(member?.record_ref?.record_id);
        if(!fact||!safe(fact)||!isDeepStrictEqual(fact.record_ref,member.record_ref))continue;
        if(fact.record_ref.concept_id==='process.aggregate_activity'){
          if(Array.isArray(fact.record.value.known_participants)&&fact.record.value.known_participants.includes(lane.party_label))
            unsupportedRows.push(unsupported('process','KNOWN_PARTICIPANTS_NOT_SUPPORTED_BY_PROCESS_LINK_API',fact.record_ref,
              {event_id:eventId,party:lane.party_label,allowed_activity_fields:ACTIVITY_FIELDS}));
          continue;
        }
        const activityField=exactPartyField(fact.record.value,lane.party_label,ACTIVITY_FIELDS);
        if(!activityField)continue;
        const activityKey=[laneKey,eventId,fact.record_ref.record_id].join('|');
        if(seenActivities.has(activityKey))fail('PROCESS_ACTIVITY_DUPLICATE');seenActivities.add(activityKey);
        const generated_claim_ids=claimCandidates(index,fact.record_ref.record_id,eventId);
        if(!generated_claim_ids.length){unsupportedRows.push(unsupported('process','OWNER_EVENT_HAS_NO_ACTUAL_GENERATED_CLAIM',fact.record_ref,
          {event_id:eventId,party:lane.party_label}));continue;}
        candidates.push({state:'REVIEW_REQUIRED',event_id:eventId,membership_id:event.membership_id,party:lane.party_label,
          identity:{record_ref:clone(identity.record_ref),field:identityField,expected_value:clone(identity.record.value[identityField]),
            evidence_span_ids:clone(identity.selected_evidence_span_ids)},
          activity:{record_ref:clone(fact.record_ref),field:activityField,expected_value:clone(fact.record.value[activityField]),
            evidence_span_ids:clone(fact.selected_evidence_span_ids)},generated_claim_ids,
          inventory_owner_event_ids:clone(identityInventory?.owner_event_ids||[]),required_review:'AGENT_SOURCE_COMPARISON_AND_CAPACITY_SELECTION'});
      }
    }
  }
  return {candidates,unsupported:dedupeUnsupported(unsupportedRows)};
}
function documentWorklist({index,inventory}){
  const candidates=[],unsupportedRows=[],identities=[];
  for(const row of inventory.records){
    if(!['process.signing','exclusivity.entered'].includes(row.record_ref.concept_id))continue;
    const fact=inventoryRecord(index,row);
    if(!fact){unsupportedRows.push(unsupported('documents','IDENTITY_NOT_SAFE_OR_NOT_CURRENT',row.record_ref,{}));continue;}
    identities.push(fact);
    const owners=index.owners.get(fact.record_ref.record_id)||[];
    if(!owners.length){unsupportedRows.push(unsupported('documents','NO_GENERATED_OWNER_EVENT',fact.record_ref,{}));continue;}
    for(const owner of owners){
      const owner_claim_ids=(index.eventClaims.get(owner.event_id)||[]).map(claim=>claim.claim_id);
      const identity_claim_ids=claimCandidates(index,fact.record_ref.record_id,owner.event_id);
      if(!owner_claim_ids.length||!identity_claim_ids.length){unsupportedRows.push(unsupported('documents','NO_ACTUAL_GENERATED_CLAIM',fact.record_ref,
        {event_id:owner.event_id}));continue;}
      candidates.push({state:'REVIEW_REQUIRED',title_record_ref:clone(fact.record_ref),owner_event_id:owner.event_id,
        owner_claim_ids,identity_claim_ids,possible_title_claim_ids:identity_claim_ids,
        evidence_span_ids:clone(fact.selected_evidence_span_ids),
        required_review:'CLAIM_SUPPORT_DATE_PARTY_IDENTITY_AND_REDUNDANCY'});
    }
  }
  const duplicateGroups=new Map();
  for(const fact of identities){
    const value=fact.record.value,key=JSON.stringify({name:(value.agreement_name||value.subject||'').trim().toLowerCase(),
      date:value.signing_date||value.entered_date||null,parties:[...(value.parties||[])].sort()});
    const rows=duplicateGroups.get(key)||[];rows.push(fact);duplicateGroups.set(key,rows);
  }
  for(const rows of duplicateGroups.values())if(rows.length>1)unsupportedRows.push(unsupported('documents',
    'POSSIBLE_SHARED_DOCUMENT_IDENTITY_REQUIRES_REVIEW',rows[0].record_ref,{record_refs:rows.map(row=>clone(row.record_ref))}));
  return {candidates,unsupported:dedupeUnsupported(unsupportedRows)};
}
function adviserWorklist({index,inventory}){
  const candidates=[],unsupportedRows=[];
  const identities=inventory.records.map(row=>inventoryRecord(index,row)).filter(row=>row?.record_ref.concept_id==='adviser.engagement');
  for(const row of inventory.adviser_work_candidates){
    const fact=inventoryRecord(index,row);
    if(!fact){unsupportedRows.push(unsupported('advisers','WORK_RECORD_NOT_SAFE_OR_NOT_CURRENT',row.record_ref,{}));continue;}
    const matching=identities.filter(identity=>identity.record.value.adviser===row.adviser);
    if(!matching.length){unsupportedRows.push(unsupported('advisers','ADVISER_ENGAGEMENT_IDENTITY_REQUIRED',fact.record_ref,
      {adviser:row.adviser}));continue;}
    const owners=index.owners.get(fact.record_ref.record_id)||[];
    const rows=[];
    for(const owner of owners)for(const claim_id of claimCandidates(index,fact.record_ref.record_id,owner.event_id))
      for(const identity of matching)rows.push({state:'REVIEW_REQUIRED',adviser_record_ref:clone(identity.record_ref),
        alias_record_refs:[],owner_event_id:owner.event_id,claim_id,claim:clone(index.claims.get(claim_id).claim),
        work_record_ref:clone(fact.record_ref),identity_evidence_span_ids:clone(identity.selected_evidence_span_ids),
        work_evidence_span_ids:clone(fact.selected_evidence_span_ids),required_review:'FULL_CONTRIBUTOR_AND_IDENTITY_SOURCE_SUPPORT'});
    if(!rows.length)unsupportedRows.push(unsupported('advisers','NO_ACTUAL_GENERATED_CLAIM',fact.record_ref,{adviser:row.adviser}));
    else candidates.push(...rows);
  }
  const opinions=new Map();
  for(const row of candidates.filter(row=>row.work_record_ref.concept_id==='adviser.opinion')){
    const key=row.owner_event_id+'|'+row.adviser_record_ref.record_id,list=opinions.get(key)||[];
    if(!list.some(item=>refKey(item.work_record_ref)===refKey(row.work_record_ref)))list.push(row);opinions.set(key,list);
  }
  for(const rows of opinions.values())if(rows.length>1)unsupportedRows.push(unsupported('advisers',
    'POSSIBLE_DUPLICATE_OPINION_REQUIRES_REVIEW',rows[0].work_record_ref,
    {owner_event_id:rows[0].owner_event_id,record_refs:rows.map(row=>clone(row.work_record_ref))}));
  return {identity_candidates:identities.map(row=>({state:'MECHANICAL_IDENTITY_CANDIDATE',record_ref:clone(row.record_ref),
    adviser:row.record.value.adviser,client:row.record.value.client,disclosed_role:row.record.value.disclosed_role,
    generated_claim_ids:claimCandidates(index,row.record_ref.record_id)})),candidates,unsupported:dedupeUnsupported(unsupportedRows)};
}
function dedupeUnsupported(rows){
  const seen=new Set();return rows.filter(row=>{const key=JSON.stringify(row);if(seen.has(key))return false;seen.add(key);return true;});
}
function createInphiConnectedViewWorklist({assembled=null,basis=assembled?.basis,reading=assembled?.reading,inventory}={}){
  if(inventory?.schema!==INVENTORY_SCHEMA||inventory.status!=='PREPARATION_ONLY'||inventory.applied!==false
    ||inventory.fact_acceptance!==false||!Array.isArray(inventory.records)||!Array.isArray(inventory.adviser_work_candidates)
    ||inventory.input?.fact_account_id!==basis?.fact_account?.account_id)fail('INVENTORY_INVALID');
  const index=actualReadingIndex({basis,reading});
  const process=processWorklist({index,inventory,basis}),documents=documentWorklist({index,inventory}),advisers=adviserWorklist({index,inventory});
  const allUnsupported=[...process.unsupported,...documents.unsupported,...advisers.unsupported];
  const body={schema:SCHEMA,fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,
    reading_revision:reading.revision,inventory_fact_account_id:inventory.input.fact_account_id,
    inventory_event_account_id:inventory.input.event_account_id,actual_generated_claim_count:index.claims.size,
    process,documents,advisers,review_required:true,unsupported_count:allUnsupported.length,
    application_performed:false,assembly_performed:false,registration_performed:false,provider_calls:0,fact_acceptance:false};
  return {...body,worklist_id:contentId('inphi-connected-view-worklist',body)};
}

module.exports={SCHEMA,createInphiConnectedViewWorklist};
