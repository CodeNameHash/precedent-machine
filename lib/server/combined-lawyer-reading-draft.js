'use strict';

function documentAdviserIdentityLabels(claims,safeRecords){
  return claims.flatMap(claim=>{
    const references=claim.references.filter(ref=>ref.record_ref.concept_id==='adviser.engagement');
    if(references.length!==1)return [];
    const safe=safeRecords.get(references[0].record_ref.record_id);
    if(!safe||safe.held_fields.some(hold=>['adviser','concept_id'].includes(hold.field))
      ||typeof safe.safe_value?.adviser!=='string'||!safe.safe_value.adviser.trim())return [];
    return [{record_id:claim.claim_id,label:safe.safe_value.adviser}];
  });
}

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const {orderLawyerReadingEvents}=require('../storylines/lawyer-reading-order');
const {selectProposalChartRows}=require('../storylines/lawyer-proposal-chart');
const {selectEventProposalRecord}=require('./combined-event-proposal-selection');
const {explicitAdviserRole}=require('../storylines/lawyer-reading-selections');

const SECTIONS=['discussion','advice','decisions','terms','follow_up'];
const KINDS=['BOARD','PROPOSAL','NDA','EVENT'];
const CARD_ROLES=['NONE','BOARD_DETERMINATION','BOARD_POINT','PROPOSAL_TERM','NDA_STANDSTILL','EVENT_POINT'];
const TERM_LABELS={STATUS:'Status',CONSIDERATION:'Consideration',CONDITION:'Condition',
  EXCLUSIVITY:'Exclusivity',CHANGES:'Changes',OTHER_TERM:'Other term'};
const RELATIONSHIPS=['SAME_SUBJECT','CHANGES','FOLLOWS','RESPONDS_TO'];
const clone=value=>structuredClone(value);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const nonblank=value=>typeof value==='string'&&value.trim().length>0;
const exact=(value,keys)=>object(value)&&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
function fail(code){throw Error(`COMBINED_LAWYER_READING_DRAFT_${code}`);}
function content(kind,value,key) {
  if(!object(value)||!nonblank(value[key]))fail(`${key.toUpperCase()}_INVALID`);
  const body=clone(value);const actual=body[key];delete body[key];
  if(actual!==contentId(kind,body))fail(`${key.toUpperCase()}_INVALID`);
  return body;
}
function plural(count,singular,pluralValue=`${singular}s`) {
  return `${count} ${count===1?singular:pluralValue}`;
}

function inspectSourceIndex(value,facts) {
  const body=content('combined-lawyer-reading-source-index',value,'source_index_id');
  if(!exact(body,['schema','fact_account_id','source_units','evidence'])
    ||body.schema!=='storylines-combined-lawyer-reading-source-index/1.0.0'
    ||body.fact_account_id!==facts.account_id||!Array.isArray(body.source_units)||!body.source_units.length
    ||!Array.isArray(body.evidence))fail('SOURCE_INDEX_INVALID');
  const expectedUnits=require('./combined-source-collection').selectedSourceIds(facts.source_binding);
  if(!Array.isArray(expectedUnits)||expectedUnits.length!==body.source_units.length)fail('SOURCE_INDEX_UNITS_MISMATCH');
  const units=new Map();
  for(const [index,row] of body.source_units.entries()) {
    if(!exact(row,['index','source_unit_id'])||row.index!==index||!nonblank(row.source_unit_id)
      ||units.has(row.source_unit_id)||row.source_unit_id!==expectedUnits[index])fail('SOURCE_INDEX_UNITS_MISMATCH');
    units.set(row.source_unit_id,index);
  }
  const catalog=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  if(catalog.size!==facts.evidence_catalog.length||body.evidence.length!==catalog.size)fail('SOURCE_INDEX_EVIDENCE_MISMATCH');
  const evidence=new Map();
  for(const row of body.evidence) {
    if(!exact(row,['evidence_span_id','source_unit_id','index'])||!nonblank(row.evidence_span_id)
      ||evidence.has(row.evidence_span_id)||!Number.isSafeInteger(row.index)||row.index<0
      ||row.index>=body.source_units.length||body.source_units[row.index].source_unit_id!==row.source_unit_id) {
      fail('SOURCE_INDEX_EVIDENCE_MISMATCH');
    }
    const saved=catalog.get(row.evidence_span_id);
    if(!saved||saved.source_unit_id!==row.source_unit_id)fail('SOURCE_INDEX_EVIDENCE_MISMATCH');
    evidence.set(row.evidence_span_id,row.index);
  }
  if([...catalog.keys()].some(id=>!evidence.has(id)))fail('SOURCE_INDEX_EVIDENCE_MISMATCH');
  return {body,evidence,sourceCount:body.source_units.length};
}

function readingDate(timing) {
  if(!object(timing)||!nonblank(timing.label))fail('CHRONOLOGY_TIMING_INVALID');
  if(timing.state==='EXACT_DATE'&&/^\d{4}-\d{2}-\d{2}$/.test(timing.sort_key||'')) {
    return {label:timing.label,start:timing.sort_key,end:timing.sort_key,precision:'DAY'};
  }
  if(['EXACT_RANGE','RANGE'].includes(timing.state)
    &&/^\d{4}-\d{2}-\d{2}$/.test(timing.start||'')&&/^\d{4}-\d{2}-\d{2}$/.test(timing.end||'')
    &&timing.start<=timing.end)return {label:timing.label,start:timing.start,end:timing.end,precision:'RANGE'};
  if(timing.state==='RELATIVE_ONLY')return {label:timing.label,start:null,end:null,precision:'RELATIVE'};
  if(['STATED_DATE_UNSORTED','UNSTATED'].includes(timing.state))return {label:timing.label,start:null,end:null,precision:'UNKNOWN'};
  fail('CHRONOLOGY_TIMING_INVALID');
}
function recordParty(record) {
  const value=record.record.value;
  if(record.record_ref.concept_id==='bid.proposal'&&nonblank(value.bidder))return value.bidder;
  if(record.record_ref.concept_id==='negotiation.event'&&nonblank(value.position_owner))return value.position_owner;
  fail('PARTY_RECORD_INVALID');
}
function explicitParties(record) {
  const value=record.record.value;
  return [value.bidder,value.position_owner,value.recipient,
    ...(record.record_ref.concept_id==='process.aggregate_activity'&&Array.isArray(value.known_participants)?value.known_participants:[]),
    ...(Array.isArray(value.actors)?value.actors:[]),
    ...(Array.isArray(value.parties)?value.parties:[]),
    ...(Array.isArray(value.recipients)?value.recipients:[])].filter(nonblank);
}
function evidenceIndices(ids,evidence) {
  const indices=[];
  for(const id of ids) {
    const index=evidence.get(id);
    if(index===undefined)fail('SELECTED_EVIDENCE_NOT_INDEXED');
    if(!indices.includes(index))indices.push(index);
  }
  return indices.sort((a,b)=>a-b);
}
function claimBody(claim) {
  return {fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,
    references:claim.references};
}
function claimSources(claim,evidence) {
  if(claim.claim_id!==contentId('combined-event-claim',claimBody(claim))||!nonblank(claim.text))fail('CLAIM_INVALID');
  return evidenceIndices(claim.references.flatMap(row=>row.evidence_span_ids),evidence);
}
function recordSources(record,evidence) {
  return evidenceIndices(record.selected_evidence_span_ids,evidence);
}
function selectedTitle(kind,record) {
  const value=record.record.value,concept=record.record_ref.concept_id;
  const candidates=kind==='BOARD'?[value.meeting_label,value.subject]:kind==='PROPOSAL'
    ?(concept==='bid.proposal'?[value.proposal_label,value.source_binding_characterisation]:[value.subject])
    :kind==='NDA'?[value.agreement_name]:[value.subject,value.agreement_name,value.disclosed_role,
      value.meeting_label,value.proposal_label];
  const title=candidates.find(nonblank);
  if(!title)fail('TITLE_RECORD_INVALID');
  return title;
}
function topicFor(section) {
  return {discussion:'Discussion',advice:'Advice or opinion',decisions:'Decision or direction',terms:'Term',follow_up:'After the event'}[section];
}
function assertCardKind(kind,records,sourceBoard=false) {
  if(kind==='PROPOSAL'&&!records.some(row=>['bid.proposal','negotiation.event'].includes(row.record_ref.concept_id))) {
    fail('PROPOSAL_EVENT_INVALID');
  }
  if(kind==='BOARD'&&!sourceBoard&&!records.some(row=>(row.record_ref.concept_id==='meeting.occurrence'
      &&/\b(?:board|committee)\b/i.test(row.record.value.meeting_label||''))
    ||(row.record_ref.concept_id==='governance.decision'
      &&/\b(?:board|committee)\b/i.test(row.record.value.decision_body||''))))fail('BOARD_EVENT_INVALID');
  if(kind==='NDA'&&!records.some(row=>row.record_ref.concept_id==='process.signing'
    &&/\b(?:confidentiality|non[- ]disclosure|nondisclosure)\b|\bNDA\b/i.test(row.record.value.agreement_name||''))) {
    fail('NDA_EVENT_INVALID');
  }
}
function cardFor(kind,title,placements,identities,titleSources,titleClaimId,eventMembership,titleOnlyMeeting=false) {
  if(kind==='BOARD') {
    const attendees=identities.map(record=>{
      if(record.record_ref.concept_id!=='meeting.attendance'
        ||!nonblank(record.record.value.attendee_name))fail('BOARD_ATTENDEE_INVALID');
      const role=nonblank(record.record.value.attendee_role)?record.record.value.attendee_role:'Role not stated';
      return {role,name:record.record.value.attendee_name,source_units:record._source_units};
    });
    const determinations=placements.filter(row=>['BOARD_DETERMINATION','BOARD_POINT'].includes(row.card_role)).map(row=>({
      text:row.claim.text,record_ids:[row.claim.claim_id],source_units:row.source_units}));
    if(!determinations.length&&!titleOnlyMeeting)fail('BOARD_CARD_CLAIM_REQUIRED');
    return {card:{kind:'board',title,subject:null,attendees,determinations,assessment:null,
      ...(placements.some(row=>row.card_role==='BOARD_POINT')?{summary_label:'Key points'}:{})},
    card_sources:{title:titleSources}};
  }
  if(kind==='PROPOSAL') {
    if(identities.length!==1)fail('PROPOSAL_PARTY_INVALID');
    const party=recordParty(identities[0]),terms=placements.filter(row=>row.card_role==='PROPOSAL_TERM').map(row=>({
      label:TERM_LABELS[row.term_label],prefix:null,emphasis:null,text:row.claim.text,previous:null,
      record_ids:[row.claim.claim_id],source_units:row.source_units}));
    if(!terms.length&&!require('../storylines/title-only-unpriced-proposal').permitsTitleOnlyProposal({
      event:eventMembership,title,placements,identity:identities[0]}))fail('PROPOSAL_CARD_CLAIM_REQUIRED');
    return {card:{kind:'proposal',title,partyLabel:'FROM',party,terms,note:null},
      card_sources:{title:titleSources,party:identities[0]._source_units}};
  }
  if(kind==='NDA') {
    if(identities.length!==1||identities[0].record_ref.concept_id!=='process.signing')fail('NDA_SIGNING_INVALID');
    const parties=identities[0].record.value.parties;
    if(!Array.isArray(parties)||parties.length<2||new Set(parties).size!==parties.length||!parties.every(nonblank))fail('NDA_SIGNING_INVALID');
    const standstills=placements.filter(row=>row.card_role==='NDA_STANDSTILL');
    if(standstills.length>1)fail('NDA_STANDSTILL_INVALID');
    if(standstills.length) {
      const referenced=standstills[0].resolved_records.filter(row=>row.record_ref.concept_id==='confidentiality.standstill_terms');
      const signingReferenced=standstills[0].resolved_records.some(row=>
        row.record_ref.record_id===identities[0].record_ref.record_id);
      const sharedSigningPassage=standstills[0].claim.references.length===1
        &&standstills[0].claim.references.every(ref=>ref.record_ref.concept_id==='process.material_event'
          &&eventMembership.members.some(member=>isDeepStrictEqual(member.record_ref,ref.record_ref)
            &&ref.evidence_span_ids.length>0&&ref.evidence_span_ids.every(id=>member.evidence_span_ids.includes(id)
              &&eventMembership.anchor.evidence_span_ids.includes(id)
              &&identities[0].selected_evidence_span_ids.includes(id))));
      if(!signingReferenced&&!sharedSigningPassage&&(referenced.length!==1
        ||typeof referenced[0].record.value.contained_standstill_provisions!=='boolean'))fail('NDA_STANDSTILL_INVALID');
    }
    const standstill=standstills[0]?.claim.text||null;
    return {card:{kind:'nda',title,parties:clone(parties),standstill},
      card_sources:{title:titleSources,parties:identities[0]._source_units,
        ...(standstill?{standstill:standstills[0].source_units}:{})}};
  }
  const points=placements.filter(row=>row.card_role==='EVENT_POINT').map(row=>({text:row.claim.text,
    record_ids:[row.claim.claim_id],source_units:row.source_units}));
  if(!points.length&&!titleClaimId)fail('EVENT_CARD_CLAIM_REQUIRED');
  return {card:{kind:'event',title,points,...(!points.length?{record_ids:[titleClaimId]}:{})},card_sources:{title:titleSources}};
}

function buildCombinedLawyerReadingDraft({source_account:source,fact_account:facts,event_account:account,
  source_index:sourceIndex,layout,semantic_review=null,adviser_identity_links=null,document_history_reviews=[],document_activity_reviews=[],adviser_work_reviews=[],board_topic_reviews=[],process_participant_reviews=[],reading_limitation_reviews=[],original_generations=[],calculation_association_reviews=[],proposal_source_context_reviews=[],source_origin_snapshot=null,draft_correction_input=null,detail_consolidation_review=null}) {
  const factBody=content('combined-fact-account',facts,'account_id');
  const sourceOrigins=source_origin_snapshot===null?null:require('./selected-source-origins')
    .selectedSourceOrigins({snapshot:source_origin_snapshot,fact_account:facts,draft_correction_input});
  const originByRecord=new Map((sourceOrigins?.rows||[]).map(row=>[row.record_ref.record_id,row]));
  const originPositions=new Map(sourceOrigins?facts.evidence_catalog.map(row=>[row.evidence_span_id,row.start_byte]):[]);
  if(factBody.schema!=='storylines-combined-fact-account/1.0.0')fail('FACT_ACCOUNT_INVALID');
  if(!object(source)||source.schema!=='storylines-ordinary-chronological-account/1.0.0'
    ||contentId('ordinary-chronological-account',source)!==facts.source_account_id
    ||!Array.isArray(source.dated_occurrences)||!Array.isArray(source.uncertain_occurrences))fail('SOURCE_ACCOUNT_INVALID');
  const timingByOccurrence=new Map([...source.dated_occurrences,...source.uncertain_occurrences]
    .map(row=>[row.occurrence_id,row.timing]));
  if(timingByOccurrence.size!==source.dated_occurrences.length+source.uncertain_occurrences.length)fail('SOURCE_ACCOUNT_INVALID');
  const eventBody=content('combined-event-account',account,'event_account_id');
  if(eventBody.schema!=='storylines-combined-event-account/1.0.0'
    ||eventBody.fact_account_id!==facts.account_id||!Array.isArray(eventBody.events))fail('EVENT_ACCOUNT_INVALID');
  const layoutBody=content('combined-lawyer-reading-layout',layout,'layout_id');
  if(detail_consolidation_review!==null||Object.hasOwn(layoutBody,'detail_consolidation_review_id'))
    require('./combined-event-detail-consolidation').validateAppliedEventDetailConsolidation({source_account:source,fact_account:facts,event_account:account,layout,semantic_review,detail_consolidation_review,calculation_association_reviews});
  if(!exact(layoutBody,['schema','fact_account_id','event_account_id','source_index_id','events','views',
      ...(Object.hasOwn(layoutBody,'detail_consolidation_review_id')?['detail_consolidation_review_id']:[]),
      ...(Object.hasOwn(layoutBody,'order')?['order']:[]),
      ...(Object.hasOwn(layoutBody,'month_precision_order')?['month_precision_order']:[]),
      ...(Object.hasOwn(layoutBody,'reading_limitation_review_ids')?['reading_limitation_review_ids']:[]),
      ...(Object.hasOwn(layoutBody,'document_activity_review_ids')?['document_activity_review_ids']:[]),
      ...(Object.hasOwn(layoutBody,'process_activity_review_ids')?['process_activity_review_ids']:[]),
      ...(Object.hasOwn(layoutBody,'standalone_activity_record_ids')?['standalone_activity_record_ids']:[]),
      ...(Object.hasOwn(layoutBody,'proposal_source_context_review_ids')?['proposal_source_context_review_ids']:[]),
      ...(Object.hasOwn(layoutBody,'calculation_association_review_ids')?['calculation_association_review_ids']:[]),
      ...(Object.hasOwn(layoutBody,'proposal_chart_selection_version')?['proposal_chart_selection_version']:[])])
    ||(Object.hasOwn(layoutBody,'proposal_chart_selection_version')&&![1,2,3].includes(layoutBody.proposal_chart_selection_version))
    ||(Object.hasOwn(layoutBody,'order')&&layoutBody.order!=='CHRONOLOGICAL')
    ||(Object.hasOwn(layoutBody,'month_precision_order')&&(layoutBody.month_precision_order!==true||layoutBody.order!=='CHRONOLOGICAL'))
    ||layoutBody.schema!=='storylines-combined-lawyer-reading-layout/1.0.0'||!Array.isArray(layoutBody.events)
    ||!layoutBody.events.length||!exact(layoutBody.views,['process','documents','advisers',
      ...(Object.hasOwn(layoutBody.views,'proposal_chart')?['proposal_chart']:[]),
      ...(Object.hasOwn(layoutBody.views,'board_topics')?['board_topics']:[]),
      ...(Object.hasOwn(layoutBody.views,'timeline_groups')?['timeline_groups']:[])])
    ||!Array.isArray(layoutBody.views.process)||!Array.isArray(layoutBody.views.documents)
    ||!Array.isArray(layoutBody.views.advisers)
    ||(Object.hasOwn(layoutBody.views,'board_topics')&&!Array.isArray(layoutBody.views.board_topics))
    ||(Object.hasOwn(layoutBody.views,'proposal_chart')&&!Array.isArray(layoutBody.views.proposal_chart))
    ||(Object.hasOwn(layoutBody.views,'timeline_groups')&&!Array.isArray(layoutBody.views.timeline_groups)))fail('LAYOUT_INVALID');
  if(layoutBody.fact_account_id!==facts.account_id)fail('LAYOUT_FACT_ACCOUNT_MISMATCH');
  if(layoutBody.event_account_id!==account.event_account_id)fail('LAYOUT_EVENT_ACCOUNT_MISMATCH');
  if(layoutBody.source_index_id!==sourceIndex.source_index_id)fail('LAYOUT_SOURCE_INDEX_MISMATCH');
  if(Object.hasOwn(layoutBody,'reading_limitation_review_ids')){
    if(!Array.isArray(layoutBody.reading_limitation_review_ids)||!layoutBody.reading_limitation_review_ids.length
      ||!isDeepStrictEqual(layoutBody.reading_limitation_review_ids,reading_limitation_reviews.map(row=>row.review_id)))fail('READING_LIMITATION_REVIEWS_INVALID');
    for(const review of reading_limitation_reviews)require('./combined-reading-limitation-review').validateReadingLimitationReview(
      {event_account:account,layout,original_generations},review,{applied:true});
  }else if(reading_limitation_reviews.length)fail('READING_LIMITATION_REVIEWS_INVALID');
  const {evidence,sourceCount}=inspectSourceIndex(sourceIndex,facts);
  require('./combined-calculation-associations').selectReviewedCalculationAssociations({basis:{
    source_account:source,fact_account:facts,event_account:account,source_index:sourceIndex,layout,semantic_review,calculation_association_reviews,detail_consolidation_review}});
  const factRows=new Map(factBody.records.map(row=>[row.record_ref.record_id,row]));
  if(factRows.size!==facts.records.length)fail('FACT_ACCOUNT_INVALID');
  let semanticProjection;
  const projectedSemanticFacts=()=>semanticProjection||(semanticProjection=require('./combined-semantic-review')
    .projectCombinedSemanticFacts({fact_account:facts,source_account:source,review:semantic_review,
      expected_review_id:semantic_review.review_id}));
  const proposalRecordFor=event=>selectEventProposalRecord({event,records:factRows,heldFields:id=>{
    if(!semantic_review)return [];
    const projection=projectedSemanticFacts();
    const row=[...projection.records,...projection.excluded_records].find(item=>item.record_ref.record_id===id);
    return row?.held_fields||[{field:'concept_id'}];
  }});
  const resolveRecord=recordId=>{
    const record=factRows.get(recordId);if(!record)fail('RECORD_NOT_FOUND');
    return record;
  };
  const resolveReference=reference=>{
    const record=resolveRecord(reference?.record_ref?.record_id);
    if(!isDeepStrictEqual(record.record_ref,reference.record_ref)
      ||!hasSelectedFactEvidence(reference.evidence_span_ids,record.selected_evidence_span_ids))fail('RECORD_REFERENCE_INVALID');
    return record;
  };
  const eventRows=new Map(eventBody.events.map(row=>[row.event_id,row]));
  const accountEventIds=account.events.map(row=>row.event_id);
  const selectedEventIds=layoutBody.events.map(row=>row.event_id);
  if(new Set(accountEventIds).size!==accountEventIds.length
    ||new Set(selectedEventIds).size!==layoutBody.events.length
    ||layoutBody.events.some(row=>!accountEventIds.includes(row.event_id)))fail('LAYOUT_EVENT_SET_MISMATCH');
  const selectedClaims=new Map(),allDisplayable=new Set(),heldClaims=new Set();
  for(const event of account.events) {
    const displayable=event.claims.filter(claim=>claim.presentation?.state!=='HELD').map(claim=>claim.claim_id);
    const held=event.claims.filter(claim=>claim.presentation?.state==='HELD').map(claim=>claim.claim_id);
    if(displayable.some(id=>allDisplayable.has(id)||heldClaims.has(id))
      ||held.some(id=>allDisplayable.has(id)||heldClaims.has(id))
      ||!isDeepStrictEqual(event.presentation?.displayable_claim_ids,displayable)
      ||!isDeepStrictEqual(event.presentation?.held_claim_ids,held))fail('EVENT_ACCOUNT_PRESENTATION_INVALID');
    displayable.forEach(id=>allDisplayable.add(id));held.forEach(id=>heldClaims.add(id));
  }
  const resolvedEvents=new Map(layoutBody.events.map(selected=>{
    const event=eventRows.get(selected.event_id);
    const records=[...event.members,...event.context].map(resolveReference);
    resolveReference(event.anchor);
    return [selected.event_id,{event:{...event,
      claims:event.claims.filter(claim=>claim.presentation.state!=='HELD')},records}];
  }));
  const eventRecordSelections=new Map([...resolvedEvents].map(([eventId,resolved])=>[eventId,
    new Set(resolved.records.map(row=>row.record_ref.record_id))]));
  const events=[],anchorSourceIndices=new Map();
  for(const selected of layoutBody.events) {
    if(!exact(selected,['event_id','kind','title_record_id','identity_record_ids','claims','relationships',
      ...(Object.hasOwn(selected,'title_claim_id')?['title_claim_id']:[]),
      ...(Object.hasOwn(selected,'reading_limitations')?['reading_limitations']:[]),
      ...(Object.hasOwn(selected,'timeline_visibility')?['timeline_visibility']:[])])
      ||(Object.hasOwn(selected,'title_claim_id')&&!nonblank(selected.title_claim_id))
      ||(Object.hasOwn(selected,'timeline_visibility')&&!['TIMELINE','DETAIL_ONLY'].includes(selected.timeline_visibility))
      ||!KINDS.includes(selected.kind)||!nonblank(selected.title_record_id)||!Array.isArray(selected.identity_record_ids)
      ||new Set(selected.identity_record_ids).size!==selected.identity_record_ids.length||!Array.isArray(selected.claims)
      ||!selected.claims.length||!Array.isArray(selected.relationships))fail('LAYOUT_EVENT_INVALID');
    if(Object.hasOwn(selected,'reading_limitations')&&(!Array.isArray(selected.reading_limitations)
      ||!selected.reading_limitations.every(nonblank)||new Set(selected.reading_limitations).size!==selected.reading_limitations.length))fail('READING_LIMITATIONS_INVALID');
    const resolved=resolvedEvents.get(selected.event_id);
    const anchorId=resolved.event.anchor.record_ref.record_id;
    const anchorRecord=resolveRecord(anchorId);
    const safeBoardDecision=record=>{
      if(record.checks.structural.state!=='PASS'||['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state))return false;
      if(!semantic_review)return true;
      const projection=projectedSemanticFacts();
      const safe=[...projection.records,...projection.excluded_records]
        .find(row=>isDeepStrictEqual(row.record_ref,record.record_ref));
      if(!safe)throw Error('COMBINED_FACT_ACCOUNT_RECORD_REFERENCE_INVALID');
      return safe.coded_search_eligible&&!safe.held_fields.some(row=>row.field==='decision_body');
    };
    const proposalIdentity=selected.kind==='PROPOSAL'?proposalRecordFor(resolved.event):null;
    const kindEvidence=selected.kind==='PROPOSAL'?[...(proposalIdentity?[proposalIdentity]:[])]:selected.kind==='BOARD'&&anchorRecord.record_ref.concept_id==='meeting.occurrence'
      ?[anchorRecord,...resolved.event.members.filter(row=>row.record_ref.concept_id==='governance.decision').map(resolveReference).filter(safeBoardDecision)]
      :[anchorRecord];
    const boardHolds=semantic_review?[...projectedSemanticFacts().records,...projectedSemanticFacts().excluded_records]
      .find(row=>isDeepStrictEqual(row.record_ref,anchorRecord.record_ref))?.held_fields||[{field:'concept_id'}]:[];
    const sourceBoard=selected.kind==='BOARD'&&require('./combined-reading-card-policy')
      .sourceBoardMeeting({...anchorRecord,selected_evidence_span_ids:resolved.event.anchor.evidence_span_ids},facts.evidence_catalog,boardHolds);
    assertCardKind(selected.kind,kindEvidence,sourceBoard);
    const eventRecordIds=new Set(resolved.event.members.map(row=>row.record_ref.record_id));
    if(!eventRecordIds.has(selected.title_record_id)||selected.identity_record_ids.some(id=>!eventRecordIds.has(id)))fail('EVENT_RECORD_SELECTION_INVALID');
    if(['PROPOSAL','NDA'].includes(selected.kind)
      &&(selected.identity_record_ids.length!==1||selected.identity_record_ids[0]!==
        (selected.kind==='PROPOSAL'?proposalIdentity?.record_ref.record_id:anchorId)))fail('EVENT_IDENTITY_INVALID');
    const titleRecord=resolveRecord(selected.title_record_id);
    const date=readingDate(timingByOccurrence.get(selected.event_id));
    const dateSources=recordSources(resolveRecord(resolved.event.anchor.record_ref.record_id),evidence);
    const origin=originByRecord.get(resolved.event.anchor.record_ref.record_id);
    anchorSourceIndices.set(selected.event_id,sourceOrigins
      ?origin?.start_byte??Math.min(...resolved.event.anchor.evidence_span_ids.map(id=>originPositions.get(id)))
      :Math.min(...dateSources));
    const identities=selected.identity_record_ids.map(id=>resolveRecord(id));
    for(const record of identities)record._source_units=recordSources(record,evidence);
    const available=new Map(resolved.event.claims.map(claim=>[claim.claim_id,claim]));
    const placements=selected.claims.map(row=>{
      if(!exact(row,['claim_id','detail_section','card_role','term_label',...(Object.hasOwn(row,'detail_visibility')?['detail_visibility']:[])])
        ||(Object.hasOwn(row,'detail_visibility')&&(row.detail_visibility!=='SUPPRESSED_BY_REVIEW'
          ||detail_consolidation_review?.schema!=='reviewed-event-detail-consolidation/2'))||!SECTIONS.includes(row.detail_section)
        ||!CARD_ROLES.includes(row.card_role)||selectedClaims.has(row.claim_id))fail('CLAIM_PLACEMENT_INVALID');
      const claim=available.get(row.claim_id);
      if(!claim) {
        if(heldClaims.has(row.claim_id))fail('CLAIM_NOT_DISPLAYABLE');
        fail('CLAIM_NOT_FOUND');
      }
      const allowedRoles={BOARD:['NONE','BOARD_DETERMINATION','BOARD_POINT'],PROPOSAL:['NONE','PROPOSAL_TERM'],
        NDA:['NONE','NDA_STANDSTILL'],EVENT:['NONE','EVENT_POINT']}[selected.kind];
      if(!allowedRoles.includes(row.card_role)||(row.card_role==='PROPOSAL_TERM')!==Object.hasOwn(TERM_LABELS,row.term_label)
        ||(row.card_role==='BOARD_DETERMINATION'&&row.detail_section!=='decisions')
        ||(row.card_role!=='PROPOSAL_TERM'&&row.term_label!==null))fail('CARD_ROLE_INVALID');
      const resolved_records=claim.references.map(resolveReference);
      const value={...row,claim,resolved_records,source_units:claimSources(claim,evidence)};
      selectedClaims.set(row.claim_id,{event_id:selected.event_id,claim,source_units:value.source_units});return value;
    });
    const titlePlacement=Object.hasOwn(selected,'title_claim_id')
      ?placements.find(row=>row.claim.claim_id===selected.title_claim_id):null;
    if(Object.hasOwn(selected,'title_claim_id')&&(!titlePlacement
      ||!titlePlacement.claim.references.some(row=>eventRecordIds.has(row.record_ref.record_id))))fail('TITLE_CLAIM_INVALID');
    const title=titlePlacement?titlePlacement.claim.text:selectedTitle(selected.kind,titleRecord);
    const titleSources=titlePlacement?titlePlacement.source_units:recordSources(titleRecord,evidence);
    const titleOnlyMeeting=selected.kind==='BOARD'&&selected.reading_limitations?.length>0
      &&resolved.event.anchor.record_ref.concept_id==='meeting.occurrence'
      &&/^(?:meeting of (?:the )?.+\bboard|board meeting|committee meeting|First Transaction Committee meeting)$/i.test(anchorRecord.record.value.meeting_label?.trim()||'')
      &&resolved.event.members.every(member=>['meeting.occurrence','meeting.attendance'].includes(member.record_ref.concept_id))
      &&titlePlacement?.claim.references.some(ref=>isDeepStrictEqual(ref.record_ref,resolved.event.anchor.record_ref));
    const {card,card_sources}=cardFor(selected.kind,title,placements,identities,titleSources,titlePlacement?.claim.claim_id,resolved.event,titleOnlyMeeting);
    const detail=Object.fromEntries(SECTIONS.map(section=>[section,placements.filter(row=>row.detail_section===section&&row.detail_visibility!=='SUPPRESSED_BY_REVIEW').map(row=>({
      id:row.claim.claim_id,topic:topicFor(section),text:row.claim.text,source_units:row.source_units}))]));
    const cardReferences=new Set(['points','determinations','terms'].flatMap(key=>(card[key]||[]).flatMap(row=>row.record_ids||[])));
    const cardSupport=placements.filter(row=>row.detail_visibility==='SUPPRESSED_BY_REVIEW'&&cardReferences.has(row.claim.claim_id))
      .map(row=>({id:row.claim.claim_id,section:row.detail_section,topic:topicFor(row.detail_section),text:row.claim.text,source_units:row.source_units}));
    const related=selected.relationships.map(row=>{
      if(!exact(row,['event_id','relationship','claim_id',...(Object.hasOwn(row,'orders_events')?['orders_events']:[])])
        ||(Object.hasOwn(row,'orders_events')&&typeof row.orders_events!=='boolean')||!selectedEventIds.includes(row.event_id)
        ||row.event_id===selected.event_id||!RELATIONSHIPS.includes(row.relationship))fail('RELATIONSHIP_INVALID');
      const support=placements.find(item=>item.claim.claim_id===row.claim_id);
      const targetRecords=eventRecordSelections.get(row.event_id);
      if(!support||!support.claim.references.some(reference=>targetRecords.has(reference.record_ref.record_id))) {
        fail('RELATIONSHIP_CLAIM_INVALID');
      }
      const {claim,source_units}=support;
      return {event_id:row.event_id,relationship:row.relationship,basis:claim.text,source_units,
        ...(Object.hasOwn(row,'orders_events')?{orders_events:row.orders_events}:{})};
    });
    const source_units=[...new Set([...dateSources,...titleSources,...identities.flatMap(row=>row._source_units),
      ...placements.flatMap(row=>row.source_units),...related.flatMap(row=>row.source_units)])].sort((a,b)=>a-b);
    events.push({id:selected.event_id,date,source_units,card,card_sources,detail,related,
      ...(cardSupport.length?{card_support:cardSupport}:{}),
      ...(Object.hasOwn(selected,'reading_limitations')?{reading_limitations:clone(selected.reading_limitations)}:{}),
      ...(Object.hasOwn(selected,'timeline_visibility')?{timeline_visibility:selected.timeline_visibility}:{})});
  }
  const citedByUnit=new Map(Array.from({length:sourceCount},(_row,index)=>[index,[]]));
  for(const event of events)for(const index of event.source_units)citedByUnit.get(index).push(event.id);
  const heldClaimCount=heldClaims.size,heldFactCount=account.held_fact_refs.length,
    unassignedFactCount=account.unassigned_fact_refs.length,unselectedClaimCount=allDisplayable.size-selectedClaims.size,
    unselectedEventCount=accountEventIds.length-selectedEventIds.length;
  const limitations=[
    `${plural(heldClaimCount,'claim')} ${heldClaimCount===1?'is':'are'} withheld.`,
    `${plural(heldFactCount,'fact')} ${heldFactCount===1?'is':'are'} withheld.`,
    `${plural(unassignedFactCount,'fact')} ${unassignedFactCount===1?'is':'are'} not assigned to an event.`,
    `${plural(unselectedClaimCount,'displayable claim')} ${unselectedClaimCount===1?'is':'are'} not selected for display.`,
    `${plural(unselectedEventCount,'event')} ${unselectedEventCount===1?'is':'are'} not selected for display.`
  ];
  if(account.source_examination!=='ESTABLISHED_COMPLETE')limitations.push('Complete source examination is not established.');
  const draft={schema:'lawyer-reading-draft/1',events:layoutBody.order==='CHRONOLOGICAL'?orderLawyerReadingEvents(events,anchorSourceIndices,{month_precision_order:layoutBody.month_precision_order===true}):events,coverage:[...citedByUnit].map(([unit,eventIds])=>({unit,
    events:[...new Set(eventIds)],omission_reason:eventIds.length?null:'No displayed event uses this source passage.'})),limitations};
  const selectedDetailIds=new Set([...selectedClaims.keys()]);
  const relationshipClaims=new Map([...resolvedEvents.values()].flatMap(({event})=>event.claims.map(claim=>[claim.claim_id,claim])));
  for(const claim of relationshipClaims.values()){claimSources(claim,evidence);claim.references.forEach(resolveReference);}
  const claimRecordIds=id=>relationshipClaims.get(id)?.references.map(row=>row.record_ref.record_id)||[];
  const groupedEvents=new Set(),groupIds=new Set();
  const timeline_groups=layoutBody.views.timeline_groups?.map(row=>{
    if(!exact(row,['group_id','event_ids','title_claim_id','summary_claim_id','date_claim_id'])
      ||!Array.isArray(row.event_ids)||!row.event_ids.length||new Set(row.event_ids).size!==row.event_ids.length
      ||groupIds.has(row.group_id)||selectedEventIds.includes(row.group_id)
      ||row.group_id!==contentId('combined-timeline-group',{fact_account_id:facts.account_id,event_ids:row.event_ids})) {
      fail('TIMELINE_GROUP_INVALID');
    }
    const members=row.event_ids.map(id=>{
      const event=draft.events.find(item=>item.id===id);
      const underlying=resolvedEvents.get(id)?.event;
      const groupable=event?.card.kind==='event'||event?.card.kind==='board'
        &&underlying?.anchor.record_ref.concept_id==='governance.decision';
      if(!event||!groupable||groupedEvents.has(id))fail('TIMELINE_GROUP_MEMBER_INVALID');
      groupedEvents.add(id);return event;
    });
    groupIds.add(row.group_id);
    const source_units=[...new Set(members.flatMap(event=>event.source_units))].sort((a,b)=>a-b);
    const anchors=row.event_ids.map(id=>resolvedEvents.get(id).event.anchor.record_ref.record_id);
    const selectedText=id=>{
      const claim=relationshipClaims.get(id),references=claimRecordIds(id);
      if(!claim||!anchors.every(anchor=>references.includes(anchor))
        ||claimSources(claim,evidence).some(unit=>!source_units.includes(unit)))fail('TIMELINE_GROUP_CLAIM_INVALID');
      return claim.text;
    };
    return {group_id:row.group_id,date_label:selectedText(row.date_claim_id),title:selectedText(row.title_claim_id),
      summary:selectedText(row.summary_claim_id),event_ids:clone(row.event_ids),source_units};
  });
  const linksFor=(row,field,items,itemKey,code)=>{
    const values=Object.hasOwn(row,field)?row[field]:[];
    if(!Array.isArray(values))fail(code);
    const links=new Map();
    for(const link of values) {
      if(!exact(link,[itemKey,'relationship_claim_id'])||!items.includes(link[itemKey])
        ||links.has(link[itemKey])||!relationshipClaims.has(link.relationship_claim_id))fail(code);
      links.set(link[itemKey],link.relationship_claim_id);
    }
    return links;
  };
  const linked=(claimId,identityId,targetIds)=>{
    const ids=claimRecordIds(claimId);
    return ids.includes(identityId)&&ids.some(id=>targetIds.includes(id));
  };
  const checkClaimIdentity=(row,identityId,code,historyProof=new Set())=>{
    const links=linksFor(row,'identity_links',row.claim_ids,'claim_id',code);
    for(const claimId of row.claim_ids) {
      const targetIds=claimRecordIds(claimId),proof=links.get(claimId);
      if(proof&&!linked(proof,identityId,targetIds))fail(code);
      if(!targetIds.includes(identityId)&&!proof&&!historyProof.has(claimId))fail(code);
    }
  };
  if(!Array.isArray(process_participant_reviews))fail('PROCESS_VIEW_INVALID');
  const participantProofs=new Map();
  for(const review of process_participant_reviews){
    for(const link of require('./combined-process-participants').validateProcessParticipants({
      basis:{fact_account:facts,event_account:account,source_account:source,semantic_review},review})){
      if(participantProofs.has(link.link_id))fail('PROCESS_VIEW_INVALID');
      participantProofs.set(link.link_id,link);
    }
  }
  const process=layoutBody.views.process.map(row=>{
    if(!exact(row,['party_record_id','event_ids',
      ...(Object.hasOwn(row,'party_label')?['party_label']:[]),
      ...(Object.hasOwn(row,'identity_links')?['identity_links']:[]),
      ...(Object.hasOwn(row,'participant_links')?['participant_links']:[])])||!Array.isArray(row.event_ids)||!row.event_ids.length
      ||new Set(row.event_ids).size!==row.event_ids.length||row.event_ids.some(id=>!selectedEventIds.includes(id)))fail('PROCESS_VIEW_INVALID');
    const identity=resolveRecord(row.party_record_id);
    const party=Object.hasOwn(row,'party_label')?row.party_label:recordParty(identity);
    if(!nonblank(party)||!explicitParties(identity).includes(party))fail('PROCESS_VIEW_INVALID');
    const links=linksFor(row,'identity_links',row.event_ids,'event_id','PROCESS_VIEW_INVALID');
    const participants=new Map();
    if(row.participant_links!==undefined&&!Array.isArray(row.participant_links))fail('PROCESS_VIEW_INVALID');
    for(const selection of row.participant_links||[]){
      const proof=participantProofs.get(selection?.link_id);
      if(!exact(selection,['event_id','link_id'])||!proof||!row.event_ids.includes(selection.event_id)
        ||participants.has(selection.event_id)||proof.event_id!==selection.event_id||proof.party!==party
        ||proof.identity.record_ref.record_id!==row.party_record_id)fail('PROCESS_VIEW_INVALID');
      participants.set(selection.event_id,proof);
    }
    for(const eventId of row.event_ids) {
      const event=resolvedEvents.get(eventId).event;
      const ownedIds=event.members.map(item=>item.record_ref.record_id),proof=links.get(eventId);
      if(proof&&!linked(proof,row.party_record_id,ownedIds))fail('PROCESS_VIEW_INVALID');
      const direct=ownedIds.some(id=>explicitParties(resolveRecord(id)).includes(party))
        ||[...selectedClaims.values()].some(item=>item.event_id===eventId
          &&item.claim.references.some(ref=>ref.record_ref.record_id===row.party_record_id));
      if(!direct&&!proof&&!participants.has(eventId))fail('PROCESS_VIEW_INVALID');
    }
    return {party,event_ids:clone(row.event_ids)};
  });
  const historyReviews=new Map();
  if(!Array.isArray(document_history_reviews))fail('DOCUMENT_VIEW_INVALID');
  for(const review of document_history_reviews){
    if(historyReviews.has(review?.review_id))fail('DOCUMENT_VIEW_INVALID');
    const histories=require('./combined-reading-classifications').validateReviewedDocumentHistory({
      basis:{source_account:source,fact_account:facts,event_account:account,source_index:sourceIndex,layout,semantic_review},review});
    historyReviews.set(review.review_id,histories);
  }
  const safeDocumentIdentities=document_history_reviews.length?new Map((semantic_review
    ?projectedSemanticFacts().records
    :facts.records.filter(record=>record.checks.structural.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state))
      .map(record=>({record_ref:record.record_ref,safe_value:record.record.value,held_fields:[]})))
    .map(row=>[row.record_ref.record_id,row])):null;
  if(!Array.isArray(document_activity_reviews))fail('DOCUMENT_ACTIVITY_INVALID');
  if(!isDeepStrictEqual(layoutBody.document_activity_review_ids||[],document_activity_reviews.map(r=>r.review_id)))fail('DOCUMENT_ACTIVITY_INVALID');
  const activityContexts=document_activity_reviews.flatMap(review=>require('./combined-document-activity-review').validateReviewedDocumentActivity({basis:{fact_account:facts,event_account:account,layout,source_origin_snapshot},review}));
  if(new Set(activityContexts.map(r=>r.record_id)).size!==activityContexts.length)fail('DOCUMENT_ACTIVITY_DUPLICATE');
  const processActivity=Object.hasOwn(layoutBody,'process_activity_review_ids');
  if(processActivity&&(!activityContexts.length||!isDeepStrictEqual(layoutBody.process_activity_review_ids,document_activity_reviews.map(r=>r.review_id))))fail('PROCESS_ACTIVITY_INVALID');
  const documents=layoutBody.views.documents.map(row=>{
    if(!exact(row,['title_record_id','claim_ids',
      ...(Object.hasOwn(row,'title_claim_id')?['title_claim_id']:[]),
      ...(Object.hasOwn(row,'identity_links')?['identity_links']:[]),
      ...(Object.hasOwn(row,'history_links')?['history_links']:[])])||!Array.isArray(row.claim_ids)||!row.claim_ids.length
      ||new Set(row.claim_ids).size!==row.claim_ids.length||row.claim_ids.some(id=>!selectedDetailIds.has(id)))fail('DOCUMENT_VIEW_INVALID');
    const record=resolveRecord(row.title_record_id);
    if(!['process.signing','negotiation.event','process.material_event','exclusivity.entered'].includes(record.record_ref.concept_id))fail('DOCUMENT_VIEW_INVALID');
    const reviewedTitle=Object.hasOwn(row,'title_claim_id')&&row.history_links?.some(link=>
      historyReviews.get(link.review_id)?.some(history=>history.title_record_ref.record_id===row.title_record_id
        &&history.title_claim_id===row.title_claim_id&&history.claim_reviews.some(item=>item.claim_id===link.claim_id)));
    const titleClaim=Object.hasOwn(row,'title_claim_id')?(selectedClaims.get(row.title_claim_id)
      ||(reviewedTitle&&relationshipClaims.has(row.title_claim_id)?{claim:relationshipClaims.get(row.title_claim_id)}:null)):null;
    if(Object.hasOwn(row,'title_claim_id')&&(!titleClaim
      ||!claimRecordIds(row.title_claim_id).includes(row.title_record_id)))fail('DOCUMENT_VIEW_INVALID');
    const title=titleClaim?titleClaim.claim.text:record.record.value.agreement_name||record.record.value.subject;
    if(!nonblank(title))fail('DOCUMENT_VIEW_INVALID');
    const historyProof=new Set(),document_dates=[],partyLabels=new Map();
    if(row.history_links!==undefined){
      if(!Array.isArray(row.history_links))fail('DOCUMENT_VIEW_INVALID');
      for(const link of row.history_links){
        const history=historyReviews.get(link?.review_id)?.find(item=>item.title_record_ref.record_id===row.title_record_id);
        if(!exact(link,['claim_id','review_id'])||historyProof.has(link.claim_id)||!row.claim_ids.includes(link.claim_id)
          ||!history?.claim_reviews.some(item=>item.claim_id===link.claim_id))fail('DOCUMENT_VIEW_INVALID');
        historyProof.add(link.claim_id);
        if(history.party_identity)partyLabels.set(link.claim_id,history.party_identity.label);
        const date=history.claim_reviews.find(item=>item.claim_id===link.claim_id).date_reference;
        if(date)document_dates.push({record_id:link.claim_id,label:date.expected_value,purpose:date.purpose,
          record_ref:clone(date.record_ref),field:date.field,evidence_span_ids:clone(date.evidence_span_ids),
          source_units:evidenceIndices(date.evidence_span_ids,evidence)});
      }
    }
    checkClaimIdentity(row,row.title_record_id,'DOCUMENT_VIEW_INVALID',historyProof);
    const identity_labels=safeDocumentIdentities?documentAdviserIdentityLabels(row.claim_ids.filter(id=>historyProof.has(id)&&!partyLabels.has(id))
      .map(id=>selectedClaims.get(id).claim),safeDocumentIdentities):[];
    identity_labels.push(...[...partyLabels].map(([record_id,label])=>({record_id,label})));
    const discussion_contexts=activityContexts.filter(context=>context.document_record_id===row.title_record_id);
    return {title,record_ids:clone(row.claim_ids),...(identity_labels.length?{identity_labels}:{}),
      ...(discussion_contexts.length?{discussion_contexts}:{}),
      ...(document_dates.length?{document_dates}:{})};
  });
  const typedAdvisers=layoutBody.views.advisers.some(row=>row.kind==='TYPED_IDENTITY'||row.kind==='ATTENDANCE_ONLY');
  const safeAdvisers=typedAdvisers?new Map((semantic_review
    ?projectedSemanticFacts().records
    :facts.records.filter(record=>record.checks.structural.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state))
      .map(record=>({record_ref:record.record_ref,safe_value:record.record.value,held_fields:[]})))
    .map(row=>[row.record_ref.record_id,row])):null;
  const adviserIdentityLinks=new Map((adviser_identity_links?require('./combined-adviser-identity').validateCombinedAdviserIdentityLinks({
    fact_account:facts,source_account:source,identity_links:adviser_identity_links,semantic_review}):[]).map(link=>[link.link_id,link]));
  const adviserWorkReviews=new Map(adviser_work_reviews.map(review=>[review.review_id,
    require('./combined-adviser-work').validateReviewedAdviserWork({basis:{fact_account:facts,source_account:source,event_account:account,layout,semantic_review},review})]));
  const advisers=layoutBody.views.advisers.map(row=>{
    if(row.kind==='ATTENDANCE_ONLY'){
      if(!exact(row,['kind','attendance_record_ids'])||!Array.isArray(row.attendance_record_ids)||row.attendance_record_ids.length!==1)fail('ADVISER_VIEW_INVALID');
      const id=row.attendance_record_ids[0],record=resolveRecord(id),safe=safeAdvisers.get(id),value=safe?.safe_value;
      const owner=layoutBody.events.find(selected=>selected.kind==='BOARD'&&selected.identity_record_ids.includes(id)
        &&resolvedEvents.get(selected.event_id).event.presentation.membership.state!=='HELD');
      if(record.record_ref.concept_id!=='meeting.attendance'||!value||!nonblank(value.attendee_name)
        ||!explicitAdviserRole(value.attendee_role)||!owner)fail('ADVISER_VIEW_INVALID');
      const item={event_id:owner.event_id,name:value.attendee_name,role:value.attendee_role,source_units:recordSources(record,evidence)};
      return {kind:'ATTENDANCE_ONLY',adviser:value.attendee_name,client:null,role:value.attendee_role,
        timing:'Engagement timing not established by attendance',record_ids:[],relationship_record_ids:[],
        attendance_names:[value.attendee_name],attendance_items:[item]};
    }
    const typed=row.kind==='TYPED_IDENTITY';
    if(!exact(row,['adviser_record_id','claim_ids','relationship_claim_ids','attendance_record_ids',
      ...(typed?['kind']:[]),
      ...(Object.hasOwn(row,'identity_links')?['identity_links']:[]),
      ...(Object.hasOwn(row,'attendance_links')?['attendance_links']:[]),
      ...(Object.hasOwn(row,'work_links')?['work_links']:[]),
      ...(Object.hasOwn(row,'attendance_identity_links')?['attendance_identity_links']:[])])
      ||!Array.isArray(row.claim_ids)||(!typed&&!row.claim_ids.length)||new Set(row.claim_ids).size!==row.claim_ids.length
      ||row.claim_ids.some(id=>!selectedDetailIds.has(id))||!Array.isArray(row.relationship_claim_ids)
      ||(!typed&&!row.relationship_claim_ids.length)||new Set(row.relationship_claim_ids).size!==row.relationship_claim_ids.length
      ||row.relationship_claim_ids.some(id=>!row.claim_ids.includes(id))||!Array.isArray(row.attendance_record_ids)
      ||new Set(row.attendance_record_ids).size!==row.attendance_record_ids.length)fail('ADVISER_VIEW_INVALID');
    const record=resolveRecord(row.adviser_record_id),safe=typed?safeAdvisers.get(row.adviser_record_id):null,
      value=typed?safe?.safe_value:record.record.value;
    if(!value||typed&&safe.held_fields.some(hold=>['adviser','client','disclosed_role'].includes(hold.field)))fail('ADVISER_VIEW_INVALID');
    if(record.record_ref.concept_id!=='adviser.engagement'||!nonblank(value.adviser)||!nonblank(value.disclosed_role))fail('ADVISER_VIEW_INVALID');
    const workProof=new Set();
    if(row.work_links!==undefined){
      if(!Array.isArray(row.work_links))fail('ADVISER_VIEW_INVALID');
      for(const link of row.work_links){
        if(!exact(link,['claim_id','review_id'])||workProof.has(link.claim_id)||!row.claim_ids.includes(link.claim_id)
          ||!adviserWorkReviews.get(link.review_id)?.some(proof=>proof.claim_id===link.claim_id
            &&isDeepStrictEqual(proof.adviser_record_ref,record.record_ref)))fail('ADVISER_VIEW_INVALID');
        workProof.add(link.claim_id);
      }
    }
    checkClaimIdentity(row,row.adviser_record_id,'ADVISER_VIEW_INVALID',workProof);
    const identityOwner=typed?layoutBody.events.find(selected=>{
      const event=resolvedEvents.get(selected.event_id).event;return event.presentation.membership.state!=='HELD'
        &&[...event.members,...event.context].some(ref=>ref.record_ref.record_id===row.adviser_record_id);
    }):null;
    if(typed&&!identityOwner)fail('ADVISER_VIEW_INVALID');
    const attendanceLinks=linksFor(row,'attendance_links',row.attendance_record_ids,'attendance_record_id','ADVISER_VIEW_INVALID');
    const identityAttendance=new Map();
    if(row.attendance_identity_links!==undefined){
      if(!Array.isArray(row.attendance_identity_links))fail('ADVISER_VIEW_INVALID');
      for(const selected of row.attendance_identity_links){
        const proof=adviserIdentityLinks.get(selected?.identity_link_id);
        if(!exact(selected,['attendance_record_id','identity_link_id'])||!row.attendance_record_ids.includes(selected.attendance_record_id)
          ||identityAttendance.has(selected.attendance_record_id)||!proof||!isDeepStrictEqual(proof.adviser_record_ref,record.record_ref)
          ||!isDeepStrictEqual(proof.attendance_record_ref,resolveRecord(selected.attendance_record_id).record_ref))fail('ADVISER_VIEW_INVALID');
        identityAttendance.set(selected.attendance_record_id,proof);
      }
    }
    const attendance_items=[];
    const attendance_names=row.attendance_record_ids.map(id=>resolveRecord(id)).map(item=>{
      const recordId=item.record_ref.record_id,proof=attendanceLinks.get(recordId);
      if(item.record_ref.concept_id!=='meeting.attendance'||!nonblank(item.record.value.attendee_name)
        ||(proof&&!linked(proof,row.adviser_record_id,[recordId]))
        ||(typed?!proof&&!identityAttendance.has(recordId):item.record.value.attendee_name!==value.adviser&&!proof&&!identityAttendance.has(recordId)))fail('ADVISER_VIEW_INVALID');
      const owner=layoutBody.events.find(selected=>selected.kind==='BOARD'&&selected.identity_record_ids.includes(recordId));
      const name=item.record.value.attendee_name,role=nonblank(item.record.value.attendee_role)?item.record.value.attendee_role:'Role not stated';
      if(!owner)fail('ADVISER_VIEW_INVALID');
      attendance_items.push({event_id:owner.event_id,name,role,source_units:recordSources(item,evidence)});
      return name;
    });
    return {...(typed?{kind:'TYPED_IDENTITY',identity_item:{record_id:row.adviser_record_id,event_id:identityOwner.event_id,
      source_units:recordSources(record,evidence)}}:{}),adviser:value.adviser,client:nonblank(value.client)?value.client:null,role:value.disclosed_role,
      timing:typed&&safe.held_fields.some(hold=>['engagement_date','relative_time'].includes(hold.field))?'Exact timing not stated'
        :readingDate(timingByOccurrence.get(record.record_ref.occurrence_id)).label,
      record_ids:clone(row.claim_ids),relationship_record_ids:clone(row.relationship_claim_ids),attendance_names,attendance_items};
  });
  const chartSelections=layoutBody.views.proposal_chart;
  const safeChart=layoutBody.proposal_chart_selection_version===3?new Map((semantic_review
    ?projectedSemanticFacts().records
    :facts.records.filter(record=>record.checks.structural.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(record.checks.model.state))
      .map(record=>({record_ref:record.record_ref,safe_value:record.record.value,held_fields:[]})))
    .map(row=>[row.record_ref.record_id,row])):null;
  const proposal_chart=chartSelections===undefined?undefined:selectProposalChartRows({events:draft.events,
    selection_version:layoutBody.proposal_chart_selection_version??1,
    records:[...new Set(chartSelections.flatMap(row=>[row.proposal_record_id,row.calculation_record_id]))]
      .map(id=>{const record=resolveRecord(id),safe=safeChart?.get(id);
        if(safeChart&&(!safe||safe.held_fields.length||!isDeepStrictEqual(safe.safe_value,record.record.value)))fail('CHART_DEPENDENCY_HELD');
        return {...record,source_units:recordSources(record,evidence)};}),
    selections:chartSelections,event_bindings:layoutBody.events.filter(row=>row.kind==='PROPOSAL').map(row=>{
      const event=resolvedEvents.get(row.event_id).event;
      return {event_id:row.event_id,proposal_record_id:proposalRecordFor(event)?.record_ref.record_id,
        record_ids:event.members.map(member=>member.record_ref.record_id)};
    })});
  const board_topics=layoutBody.views.board_topics===undefined?undefined:require('./combined-board-topic-review').selectReviewedBoardTopics({
    basis:{source_account:source,fact_account:facts,event_account:account,source_index:sourceIndex,layout,semantic_review},reviews:board_topic_reviews});
  const standaloneActivities=Object.hasOwn(layoutBody,'standalone_activity_record_ids')
    ?require('./combined-standalone-activities').selectStandaloneActivities({fact_account:facts,event_account:account,source_index:sourceIndex,
      record_ids:layoutBody.standalone_activity_record_ids,draft_correction_input}):null;
  if(proposal_source_context_reviews.length||Object.hasOwn(layoutBody,'proposal_source_context_review_ids'))require('./combined-proposal-source-context').selectProposalSourceContexts({basis:{source_account:source,fact_account:facts,event_account:account,source_index:sourceIndex,layout,source_origin_snapshot,proposal_source_context_reviews}});
  const revision=createHash('sha256').update(JSON.stringify({draft,source_account_id:facts.source_account_id,fact_account_id:facts.account_id,
    event_account_id:account.event_account_id,source_index_id:sourceIndex.source_index_id,layout_id:layout.layout_id,
    ...(sourceOrigins?{source_origin_id:sourceOrigins.origin_id}:{})})).digest('hex');
  return {draft,revision,viewSelections:{draft_revision:revision,process,documents,advisers,
    ...(processActivity?{activity_periods:clone(activityContexts)}:{}),
    ...(standaloneActivities===null?{}:{standalone_activities:standaloneActivities}),
    ...(board_topics===undefined?{}:{board_topics}),
    ...(proposal_chart===undefined?{}:{proposal_chart}),...(timeline_groups===undefined?{}:{timeline_groups})},
    ...(sourceOrigins?{source_origin_id:sourceOrigins.origin_id}:{}),
    source_account_id:facts.source_account_id,fact_account_id:facts.account_id,event_account_id:account.event_account_id,
    source_index_id:sourceIndex.source_index_id,layout_id:layout.layout_id};
}

function createCombinedLawyerReadingDraft(input){
  const reading=buildCombinedLawyerReadingDraft(input);
  if(input.detail_consolidation_review){
    const parent=buildCombinedLawyerReadingDraft({...input,layout:input.detail_consolidation_review.parent_layout,detail_consolidation_review:null});
    if(parent.revision!==input.detail_consolidation_review.reading_revision)throw Error('EVENT_DETAIL_CONSOLIDATION_PARENT_REVISION_CHANGED');
  }
  return reading;
}
module.exports={createCombinedLawyerReadingDraft,documentAdviserIdentityLabels};
