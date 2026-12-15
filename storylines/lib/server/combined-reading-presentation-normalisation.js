'use strict';

const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {validateCombinedReadingGeneration}=require('./combined-reading-generation');
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail=code=>{throw Error(`COMBINED_READING_PRESENTATION_${code}`);};

function normaliseCombinedReadingPresentation({request,output}={}) {
  let originalFailure=null;
  try {validateCombinedReadingGeneration(output,request);}
  catch(error) {
    if(error.message!=='COMBINED_READING_GENERATION_CARD_ROLE_INVALID')throw error;
    originalFailure=error.message;
  }
  const successor=structuredClone(output),changes=[];
  if(originalFailure)for(const proposed of successor.proposed_claims) {
    const event=request.events.find(row=>row.event_id===proposed.event_id);
    const concept=event?.anchor.record_ref.concept_id;
    if(!['process.material_event','contact.event'].includes(concept))continue;
    if(event.members.some(row=>['meeting.occurrence','meeting.attendance','governance.decision'].includes(row.record_ref.concept_id)))continue;
    proposed.summary.forEach((row,index)=>{
      if(row.card_role!=='BOARD_POINT'||row.term_label!==null
        ||!['discussion','advice','follow_up'].includes(row.detail_section))return;
      changes.push({event_id:proposed.event_id,summary_index:index,anchor_record_ref:structuredClone(event.anchor.record_ref),
        from:'BOARD_POINT',to:'EVENT_POINT',detail_section:row.detail_section,
        unchanged_claim_sha256:sha({text:row.text,references:row.references}),
        rule:'ORDINARY_ANCHOR_NONDETERMINATIVE_POINT_ONLY'});
      row.card_role='EVENT_POINT';
    });
  }
  const validation=validateCombinedReadingGeneration(successor,request);
  const restored=structuredClone(successor);
  for(const change of changes)restored.proposed_claims.find(row=>row.event_id===change.event_id).summary[change.summary_index].card_role=change.from;
  if(!isDeepStrictEqual(restored,output))fail('NON_PRESENTATION_CHANGE');
  return {output:successor,validation,receipt:{schema:'storylines-combined-reading-presentation-normalisation/1.0.0',
    request_id:request.request_id,request_sha256:sha(request),original_output_sha256:sha(output),
    successor_output_sha256:sha(successor),original_format_failure:originalFailure,changes,
    text_references_sections_unchanged:true,source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false}};
}
module.exports={normaliseCombinedReadingPresentation};
