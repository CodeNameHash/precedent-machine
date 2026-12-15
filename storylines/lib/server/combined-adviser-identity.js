'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {resolveCombinedFact}=require('./combined-fact-account');
const {hasSelectedFactEvidence}=require('../storylines/selected-fact-evidence');
const {projectCombinedSemanticFacts}=require('./combined-semantic-review');
const clone=value=>structuredClone(value),sha=value=>createHash('sha256').update(value).digest('hex');
const text=value=>typeof value==='string'&&value.trim().length>0;
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Object.keys(value).sort(),[...keys].sort());
const fail=code=>{throw Error('COMBINED_ADVISER_IDENTITY_'+code);};

function validateCombinedAdviserIdentityLinks({fact_account,source_account,identity_links,semantic_review=null}){
  const {account_id,...factBody}=fact_account;
  if(contentId('combined-fact-account',factBody)!==account_id)fail('FACT_ACCOUNT_INVALID');
  const {identity_links_id,...body}=identity_links||{};
  if(!exact(body,['schema','fact_account_id','source_account_id','source_binding','links','human_review','fact_acceptance'])
    ||body.schema!=='combined-adviser-identity-links/1'||identity_links_id!==contentId('combined-adviser-identity-links',body)
    ||body.fact_account_id!==fact_account.account_id||body.source_account_id!==fact_account.source_account_id
    ||contentId('ordinary-chronological-account',source_account)!==body.source_account_id
    ||!equal(body.source_binding,fact_account.source_binding)||body.human_review!=='NOT_REVIEWED'||body.fact_acceptance!==false
    ||!Array.isArray(body.links))fail('BINDING_INVALID');
  const projected=semantic_review?projectCombinedSemanticFacts({fact_account,source_account,review:semantic_review,
    expected_review_id:semantic_review.review_id}):null;
  const safe=new Map((projected?projected.records:fact_account.records.filter(row=>row.checks.structural.state==='PASS'
    &&!['CONFLICTING','UNRESOLVED'].includes(row.checks.model.state)).map(row=>({record_ref:row.record_ref,
      safe_value:row.record.value,held_fields:[]}))).map(row=>[row.record_ref.record_id,row]));
  const evidence=new Map(fact_account.evidence_catalog.map(row=>[row.evidence_span_id,row])),seen=new Set(),pairs=new Set();
  for(const link of body.links){
    const {link_id,...value}=link||{};
    if(!exact(value,['adviser_record_ref','attendance_record_ref','alias_record_refs','references','source_assessment'])
      ||link_id!==contentId('combined-adviser-identity-link',value)||seen.has(link_id)
      ||!Array.isArray(value.alias_record_refs)||!Array.isArray(value.references))fail('LINK_INVALID');
    seen.add(link_id);
    const pair=JSON.stringify([value.adviser_record_ref?.record_id,value.attendance_record_ref?.record_id]);
    if(pairs.has(pair))fail('LINK_DUPLICATE');pairs.add(pair);
    const refs=[value.adviser_record_ref,value.attendance_record_ref,...value.alias_record_refs];
    if(new Set(refs.map(ref=>ref?.record_id)).size!==refs.length||value.references.length!==refs.length)fail('REFERENCE_INVALID');
    const records=refs.map(ref=>{
      resolveCombinedFact(fact_account,{account_id:fact_account.account_id,record_ref:ref});
      const row=safe.get(ref.record_id);if(!row||!equal(row.record_ref,ref))fail('RECORD_HELD');return row;
    });
    const adviser=records[0],attendance=records[1];
    if(adviser.record_ref.concept_id!=='adviser.engagement'||attendance.record_ref.concept_id!=='meeting.attendance'
      ||!text(adviser.safe_value.adviser)||!text(adviser.safe_value.disclosed_role)||!text(attendance.safe_value.attendee_name)
      ||adviser.held_fields.some(hold=>['adviser','client','disclosed_role'].includes(hold.field))
      ||attendance.held_fields.some(hold=>['attendee_name'].includes(hold.field)))fail('IDENTITY_INVALID');
    for(const alias of records.slice(2))if(alias.record_ref.concept_id!=='entity.alias'
      ||!text(alias.safe_value.entity_name)||!text(alias.safe_value.alias)
      ||![alias.safe_value.entity_name,alias.safe_value.alias].includes(adviser.safe_value.adviser))fail('ALIAS_INVALID');
    const referenced=new Set();
    for(const ref of value.references){
      if(!exact(ref,['record_ref','evidence_span_ids'])||!refs.some(expected=>equal(expected,ref.record_ref))
        ||referenced.has(ref.record_ref.record_id))fail('REFERENCE_INVALID');
      referenced.add(ref.record_ref.record_id);
      const row=fact_account.records.find(row=>equal(row.record_ref,ref.record_ref));
      if(!hasSelectedFactEvidence(ref.evidence_span_ids,row.selected_evidence_span_ids)
        ||ref.evidence_span_ids.some(id=>!evidence.has(id)))fail('EVIDENCE_INVALID');
    }
    const assessment=value.source_assessment;
    if(!exact(assessment,['state','method','rationale','human_review','provider_call'])||assessment.state!=='SUPPORTED_PROPOSED'
      ||assessment.method!=='AGENT_SOURCE_COMPARISON'||!text(assessment.rationale)||assessment.rationale.length>3000
      ||assessment.human_review!=='NOT_REVIEWED'||assessment.provider_call!==null)fail('ASSESSMENT_INVALID');
  }
  return clone(body.links);
}

function createCombinedAdviserIdentityLinks({basis,links,source_units,canonical_bytes}){
  const facts=basis.fact_account,binding=facts.source_binding,range=binding.background_range;
  if(!Buffer.isBuffer(canonical_bytes)||sha(canonical_bytes)!==binding.canonical_sha256
    ||!Number.isSafeInteger(range.start_byte)||!Number.isSafeInteger(range.end_byte)||range.start_byte<0
    ||range.end_byte>canonical_bytes.length||range.end_byte<=range.start_byte
    ||sha(canonical_bytes.subarray(range.start_byte,range.end_byte))!==range.text_sha256||!Array.isArray(source_units))fail('SOURCE_INVALID');
  const body={schema:'combined-adviser-identity-links/1',fact_account_id:facts.account_id,source_account_id:facts.source_account_id,
    source_binding:clone(binding),links:links.map(link=>({...clone(link),link_id:contentId('combined-adviser-identity-link',link)})),
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  const result={...body,identity_links_id:contentId('combined-adviser-identity-links',body)};
  validateCombinedAdviserIdentityLinks({fact_account:facts,source_account:basis.source_account,identity_links:result,
    semantic_review:basis.semantic_review});
  const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  for(const id of new Set(links.flatMap(link=>link.references.flatMap(ref=>ref.evidence_span_ids)))){
    const span=evidence.get(id),unit=source_units.find(unit=>unit.source_unit_id===span.source_unit_id);
    if(!unit||unit.document_id!==binding.document_id||span.document_id!==binding.document_id
      ||!range.source_unit_ids.includes(unit.source_unit_id)||!Number.isSafeInteger(unit.start_byte)||!Number.isSafeInteger(unit.end_byte)
      ||unit.start_byte<range.start_byte||unit.end_byte>range.end_byte||unit.end_byte<=unit.start_byte
      ||!text(unit.text)||!Buffer.from(unit.text).equals(canonical_bytes.subarray(unit.start_byte,unit.end_byte))
      ||!Number.isSafeInteger(span.start_byte)||!Number.isSafeInteger(span.end_byte)||span.start_byte<unit.start_byte
      ||span.end_byte>unit.end_byte||span.end_byte<=span.start_byte||!text(span.quotation)
      ||!Buffer.from(span.quotation).equals(canonical_bytes.subarray(span.start_byte,span.end_byte)))fail('SOURCE_EVIDENCE_INVALID');
  }
  return result;
}
module.exports={createCombinedAdviserIdentityLinks,validateCombinedAdviserIdentityLinks};
