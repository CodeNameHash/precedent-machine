'use strict';
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {buildCombinedReferenceLimitations}=require('./combined-reference-limitations');

function projectReferenceSearchFacts({fact_account:facts,source_account:source,reference_limitations:limitations,background_source:background,draft_correction_input=null}){
  const {account_id,...body}=facts||{};
  if(account_id!==contentId('combined-fact-account',body)
    ||facts.source_account_id!==contentId('ordinary-chronological-account',source))throw Error('COMBINED_SEARCH_FACT_ACCOUNT_INVALID');
  if(!limitations||!background)throw Error('COMBINED_SEARCH_REFERENCE_SCOPE_REQUIRED');
  const range=facts.source_binding.background_range;
  const source_units=facts.source_binding.source_collection?require('./combined-source-collection').readSourceSnapshots({
    binding:facts.source_binding,...background}).source_units:background.snapshot.source_units.filter(unit=>range.source_unit_ids.includes(unit.source_unit_id))
    .sort((a,b)=>a.start_byte-b.start_byte).map((unit,index)=>({...unit,index,
      text:background.canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8')}));
  const checked=buildCombinedReferenceLimitations({snapshot:background.snapshot,fact_account:facts,
    source_units,canonical_bytes:background.canonical_bytes,draft_correction_input});
  if(!isDeepStrictEqual(checked,limitations))throw Error('COMBINED_SEARCH_REFERENCE_SCOPE_CHANGED');
  const rows=facts.records.map(fact=>{
    const warnings=limitations.items.filter(item=>isDeepStrictEqual(item.related_record_ref,fact.record_ref));
    const safe_value=structuredClone(fact.record.value),held_fields=[];
    for(const item of warnings)if(item.recorded_field){
      if(item.recorded_field!=='concept_id'&&!Object.hasOwn(safe_value,item.recorded_field))throw Error('COMBINED_SEARCH_REFERENCE_FIELD_INVALID');
      if(item.recorded_field!=='concept_id')safe_value[item.recorded_field]=null;
      held_fields.push({field:item.recorded_field,state:'UNRESOLVED',assessment_id:item.unresolved_reference_id});
    }
    return {record_ref:structuredClone(fact.record_ref),safe_value,held_fields,
      coded_search_eligible:fact.checks.structural.state==='PASS'
        &&!['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state)
        &&!held_fields.some(hold=>hold.field==='concept_id'),
      reference_limitations:structuredClone(warnings),source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED'};
  });
  return {records:rows.filter(row=>row.coded_search_eligible),excluded_records:rows.filter(row=>!row.coded_search_eligible)};
}
module.exports={projectReferenceSearchFacts};
