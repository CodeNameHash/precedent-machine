'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {resolveCombinedFact}=require('./combined-fact-account');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const clone=value=>structuredClone(value),text=value=>typeof value==='string'&&value.trim().length>0;
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&equal(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_PROCESS_PARTICIPANTS_'+code);};
const sha=value=>createHash('sha256').update(value).digest('hex');

function validateProcessParticipants({basis,review}){
  const facts=basis.fact_account,account=basis.event_account,{review_id,...body}=review||{};
  const {account_id,...factBody}=facts,{event_account_id,...eventBody}=account;
  if(contentId('combined-fact-account',factBody)!==account_id||contentId('combined-event-account',eventBody)!==event_account_id
    ||account.fact_account_id!==account_id||contentId('ordinary-chronological-account',basis.source_account)!==facts.source_account_id)fail('ACCOUNT_INVALID');
  if(!exact(body,['schema','purpose','fact_account_id','event_account_id','source_binding','semantic_review_id','links','human_review','fact_acceptance'])
    ||body.schema!=='combined-process-participants/1'||body.purpose!=='PROCESS_PARTICIPANT_ONLY'||review_id!==contentId('combined-process-participants',body)
    ||body.fact_account_id!==account_id||body.event_account_id!==event_account_id||!equal(body.source_binding,facts.source_binding)
    ||body.semantic_review_id!==(basis.semantic_review?.review_id||null)||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||!Array.isArray(body.links)||!body.links.length)fail('REVIEW_INVALID');
  const projected=basis.semantic_review?projectCombinedSemanticFacts({fact_account:facts,source_account:basis.source_account,
    review:basis.semantic_review,expected_review_id:basis.semantic_review.review_id}).records:
    facts.records.filter(row=>row.checks.structural.state==='PASS'&&!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state))
      .map(row=>({record_ref:row.record_ref,safe_value:row.record.value,held_fields:[]}));
  const safe=new Map(projected.map(row=>[row.record_ref.record_id,row])),seen=new Set();
  for(const link of body.links){
    const {link_id,...value}=link||{};
    if(!exact(value,['event_id','membership_id','party','capacity','identity','activity','source_assessment'])
      ||link_id!==contentId('combined-process-participant',value)||!text(value.party)
      ||!['PRINCIPAL','REPRESENTATIVES','LEGAL_COUNSEL'].includes(value.capacity))fail('LINK_INVALID');
    const pair=value.event_id+'\0'+value.party;
    if(seen.has(pair))fail('DUPLICATE');seen.add(pair);
    const event=account.events.find(row=>row.event_id===value.event_id);
    if(!event||event.membership_id!==value.membership_id||event.presentation.membership.state==='HELD'
      ||!event.members.some(row=>equal(row.record_ref,value.activity?.record_ref)))fail('OWNERSHIP_INVALID');
    for(const [kind,ref] of [['identity',value.identity],['activity',value.activity]]){
      if(!exact(ref,['record_ref','field','expected_value','evidence_span_ids']))fail('REFERENCE_INVALID');
      resolveCombinedFact(facts,{account_id,record_ref:ref.record_ref});
      const row=safe.get(ref.record_ref.record_id),original=facts.records.find(row=>equal(row.record_ref,ref.record_ref));
      if(!row||!equal(row.record_ref,ref.record_ref)||row.held_fields.some(hold=>hold.field===ref.field||hold.field==='concept_id')
        ||!Object.hasOwn(row.safe_value,ref.field)||!equal(row.safe_value[ref.field],ref.expected_value))fail('FIELD_INVALID');
      const allowed=kind==='identity'?['parties','party','bidder','position_owner']:
        ['actors','actor','sender','recipient','recipients','party','parties','bidder','position_owner'];
      if(!allowed.includes(ref.field)||!hasSelectedFactEvidence(ref.evidence_span_ids,original.selected_evidence_span_ids))fail('EVIDENCE_INVALID');
      const values=Array.isArray(ref.expected_value)?ref.expected_value:[ref.expected_value];
      if(!values.length||values.some(item=>!text(item))||(kind==='identity'&&!values.includes(value.party)))fail('IDENTITY_INVALID');
    }
    const check=value.source_assessment;
    if(!exact(check,['state','method','rationale','human_review','provider_call'])||check.state!=='SUPPORTED_PROPOSED'
      ||check.method!=='AGENT_SOURCE_COMPARISON'||!text(check.rationale)||check.rationale.length>3000
      ||check.human_review!=='NOT_REVIEWED'||check.provider_call!==null)fail('ASSESSMENT_INVALID');
  }
  return clone(body.links);
}

function createProcessParticipants({basis,links,source_units,canonical_bytes}){
  const binding=basis.fact_account.source_binding,range=binding.background_range;
  if(!Buffer.isBuffer(canonical_bytes)||sha(canonical_bytes)!==binding.canonical_sha256
    ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)||range.start_byte<0
    ||range.end_byte>canonical_bytes.length||range.end_byte<=range.start_byte
    ||sha(canonical_bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256||!Array.isArray(source_units))fail('SOURCE_INVALID');
  const body={schema:'combined-process-participants/1',purpose:'PROCESS_PARTICIPANT_ONLY',fact_account_id:basis.fact_account.account_id,
    event_account_id:basis.event_account.event_account_id,source_binding:clone(binding),semantic_review_id:basis.semantic_review?.review_id||null,
    links:links.map(link=>({...clone(link),link_id:contentId('combined-process-participant',link)})),human_review:'NOT_REVIEWED',fact_acceptance:false};
  const review={...body,review_id:contentId('combined-process-participants',body)};
  validateProcessParticipants({basis,review});
  const ids=new Set(links.flatMap(link=>[...link.identity.evidence_span_ids,...link.activity.evidence_span_ids]));
  for(const id of ids){
    const span=basis.fact_account.evidence_catalog.find(row=>row.evidence_span_id===id);
    const unit=source_units.find(row=>row.source_unit_id===span?.source_unit_id);
    if(!span||!unit||unit.document_id!==binding.document_id||span.document_id!==binding.document_id
      ||!range.source_unit_ids.includes(unit.source_unit_id)||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)
      ||unit.start_byte<range.start_byte||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte
      ||!text(unit.text)||!Buffer.from(unit.text).equals(canonical_bytes.subarray(unit.start_byte,unit.end_byte))
      ||!Number.isSafeInteger(span.start_byte)||!Number.isSafeInteger(span.end_byte)||span.start_byte<unit.start_byte
      ||span.end_byte>unit.end_byte||span.end_byte<=span.start_byte||!text(span.quotation)
      ||!Buffer.from(span.quotation).equals(canonical_bytes.subarray(span.start_byte,span.end_byte)))fail('SOURCE_EVIDENCE_INVALID');
  }
  return review;
}
function applyProcessParticipants({basis,reading,review}){
  const {createCombinedLawyerReadingDraft:create}=require('./combined-lawyer-reading-draft');
  const original=create(basis);
  if(Object.keys(original).some(key=>!equal(original[key],reading[key])))fail('READING_CHANGED');
  const links=validateProcessParticipants({basis,review}),layout=clone(basis.layout);
  if(basis.process_participant_reviews?.some(row=>row.review_id===review.review_id))fail('ALREADY_APPLIED');
  for(const link of links){
    const lane=layout.views.process.find(row=>row.party_record_id===link.identity.record_ref.record_id&&row.party_label===link.party);
    if(!lane)fail('LANE_MISSING');
    if(!lane.event_ids.includes(link.event_id))lane.event_ids.push(link.event_id);
    lane.participant_links=[...(lane.participant_links||[]),{event_id:link.event_id,link_id:link.link_id}];
  }
  delete layout.layout_id;layout.layout_id=contentId('combined-lawyer-reading-layout',layout);
  const nextBasis={...basis,layout,process_participant_reviews:[...(basis.process_participant_reviews||[]),clone(review)]};
  const nextReading={...reading,...create(nextBasis),event_account:basis.event_account,source_index:basis.source_index,layout};
  if(!equal(nextReading.draft,reading.draft))fail('EXISTING_READING_CHANGED');
  if(reading.presentation_hints){nextReading.presentation_hints={...clone(reading.presentation_hints),draft_revision:nextReading.revision};nextBasis.presentation_hints=clone(nextReading.presentation_hints);}
  return {basis:nextBasis,reading:nextReading,provider_calls:0};
}
module.exports={createProcessParticipants,validateProcessParticipants,applyProcessParticipants};
