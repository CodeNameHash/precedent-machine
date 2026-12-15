'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('./phase0-analysis');
const THRESHOLDS=Object.freeze({unsupported_assertions:0,false_absence_claims:0,
  eligible_facts_without_exact_evidence:0,material_omissions_without_correction_or_visible_issue:0});
const clone=value=>structuredClone(value);
const invalid=()=>{throw Error('RELEASE_THRESHOLD_ASSESSMENT_INPUT_INVALID');};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&equal(Reflect.ownKeys(value).sort(),[...keys].sort());
const text=value=>typeof value==='string'&&value.trim().length>0;
function list(value){
  if(!Array.isArray(value)||Reflect.ownKeys(value).length!==value.length+1
    ||Array.from({length:value.length},(_,index)=>String(index)).some(key=>!Object.hasOwn(value,key)))invalid();
}
function ids(value){list(value);if(value.some(id=>!text(id))||new Set(value).size!==value.length)invalid();}
function validateBinding(binding){
  if(!exact(binding,['analysis_run_id','analysis_snapshot_id','source_sha256','source_scope_sha256','model_settings_sha256','extraction_profile_sha256','source_audit_profile_sha256','output_sha256'])
    ||!/^analysis-run:[a-f0-9]{64}$/.test(binding.analysis_run_id)||!/^analysis-snapshot:[a-f0-9]{64}$/.test(binding.analysis_snapshot_id)
    ||['source_sha256','source_scope_sha256','model_settings_sha256','extraction_profile_sha256','source_audit_profile_sha256','output_sha256'].some(key=>!(/^[a-f0-9]{64}$/).test(binding[key])))invalid();
}
function measure(rows,complete){
  const failed=rows.filter(row=>row.state==='FAIL').map(row=>row.id),unknown=rows.filter(row=>row.state==='NOT_EVALUATED').map(row=>row.id);
  return {state:failed.length?'FAIL':!complete||unknown.length?'NOT_EVALUATED':rows.length?'PASS':'NOT_APPLICABLE',
    denominator:rows.length,failed_count:failed.length,not_evaluated_count:unknown.length,failed_ids:failed,not_evaluated_ids:unknown};
}

function assessReleaseThresholds({binding,selection,review=null}){
  validateBinding(binding);
  if(!exact(selection,['assertions','visible_unresolved_ids','corrected_omission_ids']))invalid();
  list(selection.assertions);ids(selection.visible_unresolved_ids);ids(selection.corrected_omission_ids);
  const assertions=new Map();
  for(const row of selection.assertions){
    if(!exact(row,['assertion_id','origin','eligible','published','kind','evidence_span_ids'])||!text(row.assertion_id)
      ||assertions.has(row.assertion_id)||!['HUMAN_ACCEPTED','MACHINE_CHECKED'].includes(row.origin)
      ||typeof row.eligible!=='boolean'||typeof row.published!=='boolean'||!['POSITIVE','ABSENCE'].includes(row.kind))invalid();
    ids(row.evidence_span_ids);assertions.set(row.assertion_id,row);
  }
  const selection_id=contentId('release-threshold-selection',{binding,selection});
  let inventory=null,checks=new Map(),omissions=[],complete=false,reviewId=null;
  if(review!==null){
    if(!exact(review,['review_id','binding','selection_id','inventory','assertion_checks','material_omissions','omission_check_complete'])
      ||!text(review.review_id)||!equal(review.binding,binding)||review.selection_id!==selection_id
      ||typeof review.omission_check_complete!=='boolean')invalid();
    reviewId=review.review_id;inventory=review.inventory;
    if(inventory!==null){
      if(!exact(inventory,['inventory_id','independent','complete','item_ids'])||!text(inventory.inventory_id)
        ||typeof inventory.independent!=='boolean'||typeof inventory.complete!=='boolean')invalid();
      ids(inventory.item_ids);
    }
    list(review.assertion_checks);list(review.material_omissions);
    for(const row of review.assertion_checks){
      const assertion=assertions.get(row.assertion_id);
      if(!exact(row,['assertion_id','support','absence','evidence','evidence_span_ids'])||!assertion||checks.has(row.assertion_id)
        ||!['SUPPORTED','UNSUPPORTED','NOT_REVIEWED'].includes(row.support)
        ||!['SUPPORTED','FALSE','NOT_REVIEWED','NOT_APPLICABLE'].includes(row.absence)
        ||!['EXACT','INVALID','NOT_REVIEWED'].includes(row.evidence)
        ||(assertion.kind==='POSITIVE')!==(row.absence==='NOT_APPLICABLE'))invalid();
      ids(row.evidence_span_ids);
      if(row.evidence==='EXACT'&&(!row.evidence_span_ids.length
        ||!equal([...row.evidence_span_ids].sort(),[...assertion.evidence_span_ids].sort())))invalid();
      checks.set(row.assertion_id,row);
    }
    const seen=new Set();
    for(const row of review.material_omissions){
      if(!exact(row,['inventory_item_id','disposition','resolution_id'])||!inventory?.item_ids.includes(row.inventory_item_id)
        ||seen.has(row.inventory_item_id)||!['CORRECTED','VISIBLE_UNRESOLVED','UNRESOLVED'].includes(row.disposition)
        ||(row.disposition==='UNRESOLVED'?row.resolution_id!==null:!text(row.resolution_id)))invalid();
      seen.add(row.inventory_item_id);
      omissions.push({...clone(row),linked:row.disposition==='CORRECTED'?selection.corrected_omission_ids.includes(row.resolution_id)
        :row.disposition==='VISIBLE_UNRESOLVED'&&selection.visible_unresolved_ids.includes(row.resolution_id)});
    }
    complete=inventory?.independent===true&&inventory.complete===true&&inventory.item_ids.length>0;
  }
  const inScope=selection.assertions.filter(row=>row.eligible||row.published),eligible=inScope.filter(row=>row.eligible);
  const thresholds={
    unsupported_assertions:measure(inScope.map(row=>({id:row.assertion_id,state:checks.get(row.assertion_id)?.support==='UNSUPPORTED'?'FAIL'
      :checks.get(row.assertion_id)?.support==='SUPPORTED'?'PASS':'NOT_EVALUATED'})),complete),
    false_absence_claims:measure(inScope.filter(row=>row.kind==='ABSENCE').map(row=>({id:row.assertion_id,
      state:checks.get(row.assertion_id)?.absence==='FALSE'?'FAIL':checks.get(row.assertion_id)?.absence==='SUPPORTED'?'PASS':'NOT_EVALUATED'})),complete),
    eligible_facts_without_exact_evidence:measure(eligible.map(row=>({id:row.assertion_id,state:!row.evidence_span_ids.length||checks.get(row.assertion_id)?.evidence==='INVALID'?'FAIL'
      :checks.get(row.assertion_id)?.evidence==='EXACT'?'PASS':'NOT_EVALUATED'})),complete),
    material_omissions_without_correction_or_visible_issue:measure(omissions.map(row=>({id:row.inventory_item_id,state:row.linked?'PASS':'FAIL'})),complete&&review?.omission_check_complete===true)
  };
  const states=Object.values(thresholds).map(row=>row.state);
  const denominators={unsupported_assertions:'ELIGIBLE_OR_PUBLISHED_ASSERTIONS',false_absence_claims:'ELIGIBLE_OR_PUBLISHED_ABSENCE_ASSERTIONS',
    eligible_facts_without_exact_evidence:'ELIGIBLE_FACT_ASSERTIONS',material_omissions_without_correction_or_visible_issue:'IDENTIFIED_MATERIAL_OMISSIONS'};
  for(const [key,row]of Object.entries(thresholds))row.denominator_kind=denominators[key];
  const state=states.includes('FAIL')?'FAIL':!inScope.length||states.includes('NOT_EVALUATED')?'NOT_EVALUATED':'PASS';
  const body={schema:'release-threshold-assessment/1',binding:clone(binding),selection_id,review_id:reviewId,
    review_content_id:review===null?null:contentId('release-threshold-review-observations',review),inventory_id:inventory?.inventory_id||null,
    limits:clone(THRESHOLDS),state,thresholds,inventory_item_count:inventory?.item_ids.length??null,
    in_scope_assertion_count:inScope.length,excluded_assertion_count:selection.assertions.length-inScope.length,
    basis:'SUPPLIED_REVIEW_OBSERVATIONS_ONLY',semantic_revalidation_performed:false,
    qualification_effect:'NONE',publication_effect:'NONE',fact_acceptance:false,provider_calls:0};
  return {...body,assessment_id:contentId('release-threshold-assessment',body)};
}
module.exports={RELEASE_THRESHOLDS:THRESHOLDS,assessReleaseThresholds};
