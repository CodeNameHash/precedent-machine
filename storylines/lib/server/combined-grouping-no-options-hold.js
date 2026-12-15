'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareEvidenceCorrection}=require('./combined-grouping-evidence-correction');
const {deferHeldEvidence,verifyHoldReview}=require('./combined-grouping-evidence-hold');

function deferNoOptionsContext({request,output,correction_request}){
  assert.deepEqual(correction_request,prepareEvidenceCorrection({request,output}),'NO_OPTIONS_HOLD_REQUEST_CHANGED');
  assert(correction_request.targets.length,'NO_OPTIONS_HOLD_TARGET_REQUIRED');
  for(const target of correction_request.targets){
    assert.equal(target.collection,'context_edges','NO_OPTIONS_HOLD_OPTIONAL_CONTEXT_ONLY');
    assert.deepEqual(target.allowed_replacements,[],'NO_OPTIONS_HOLD_REPLACEMENT_AVAILABLE');
  }
  const result=deferHeldEvidence({request,output,correction_request,allow_pinned_value_restoration:true,correction_output:{
    schema:'combined-grouping-evidence-correction-output/1',correction_request_id:correction_request.correction_request_id,
    operations:correction_request.targets.map(target=>({target_id:target.target_id,state:'HOLD',replacements:[],
      rationale:'No exact same-record replacement is available. This optional context link is withheld, not accepted.'})),
    human_review:'NOT_REVIEWED',fact_acceptance:false}});
  const conversions=result.receipt.subsequent_conversion.changes;
  assert(conversions.every(change=>['RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_UNRESOLVED_REFERENCE_TEXT',
    'RESTORE_PINNED_SELECTED_VALUE_FROM_EXACT_PROPOSED_REFERENCE_TEXT','EXPAND_EXACT_RECORD_REFERENCE'].includes(change.operation)),'NO_OPTIONS_HOLD_OTHER_CONVERSION_REFUSED');
  assert.deepEqual(result.output.decisions,output.decisions);
  const originalReferences=structuredClone(result.output.reference_resolutions);
  for(const [index,row] of originalReferences.entries())row.selected_value=structuredClone(output.reference_resolutions[index].selected_value);
  for(const change of conversions.filter(row=>row.operation==='EXPAND_EXACT_RECORD_REFERENCE')){
    const match=change.path.match(/^reference_resolutions\[(\d+)\]\.(owner_record_ref|proposed_target_record_refs\[(\d+)\])$/);
    assert(match,'NO_OPTIONS_HOLD_REFERENCE_PATH_REFUSED');const index=Number(match[1]);
    if(match[2]==='owner_record_ref')originalReferences[index].owner_record_ref=structuredClone(output.reference_resolutions[index].owner_record_ref);
    else originalReferences[index].proposed_target_record_refs[Number(match[3])]=structuredClone(output.reference_resolutions[index].proposed_target_record_refs[Number(match[3])]);
  }
  assert.deepEqual(originalReferences,output.reference_resolutions);
  const {hold_id,...prior}=result.receipt;
  const body={...prior,schema:conversions.length?'combined-grouping-no-options-context-hold/2':'combined-grouping-no-options-context-hold/1',
    held:prior.held.map(({model_hold_reason,...row})=>({...row,deferral_reason:model_hold_reason})),
    basis:'EXACT_EMPTY_ALLOWED_REPLACEMENTS',provider_calls:0};
  return {...result,receipt:{...body,hold_id:contentId('combined-grouping-no-options-context-hold',body)}};
}
function verifyNoOptionsReview(result,review){
  assert(['combined-grouping-no-options-context-hold/1','combined-grouping-no-options-context-hold/2'].includes(result.receipt.schema));
  assert.equal(result.receipt.provider_calls,0);
  if(result.receipt.schema==='combined-grouping-no-options-context-hold/2'){
    assert.equal(review.schema,'combined-grouping-no-options-context-hold-review/2');
    assert(Array.isArray(review.conversion_review));
    assert.equal(review.conversion_review.length,result.receipt.subsequent_conversion.changes.length);
    for(const change of result.receipt.subsequent_conversion.changes){
      const rows=review.conversion_review.filter(row=>row.path===change.path);assert.equal(rows.length,1);
      assert.deepEqual(Object.keys(rows[0]).sort(),['path','rationale','state']);assert.equal(rows[0].state,'SUPPORTED_FORMAT_ONLY');
      assert(typeof rows[0].rationale==='string'&&rows[0].rationale.trim());
    }
    const {conversion_review,...heldReview}=review;
    return verifyHoldReview(result,{...heldReview,schema:'combined-grouping-evidence-hold-review/1'});
  }
  return verifyHoldReview(result,review);
}
module.exports={deferNoOptionsContext,verifyNoOptionsReview};
