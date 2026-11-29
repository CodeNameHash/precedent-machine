'use strict';

const {READING_DEMAND_PROCESS_SUMMARY_SCOPE}=require('../storylines/lawyer-reading-demand-contract');

function pick(value,keys) {
  return value&&Object.fromEntries(keys.filter(key=>Object.hasOwn(value,key)).map(key=>[key,value[key]]));
}

function fieldRows(rows,fields) {
  return (rows||[]).map(row=>({...pick(row,['status','references']),
    fields:Object.fromEntries(fields.filter(key=>row.fields?.[key])
      .map(key=>[key,pick(row.fields[key],['status','value','references'])]))}));
}

function processReferences(value) {
  if(Array.isArray(value))return value.map(processReferences);
  if(!value||typeof value!=='object')return value;
  return Object.fromEntries(Object.entries(value).map(([key,row])=>[key,key==='references'&&Array.isArray(row)
    ?row.map(ref=>({record_ref:{record_id:ref.record_ref?.record_id,concept_id:ref.record_ref?.concept_id},
      owner_event_id:ref.owner_event_id,source_indices:ref.source_indices,evidence_span_ids:ref.evidence_span_ids}))
    :processReferences(row)]));
}

function processViewSummary(event) {
  const detail=event.preparedDetail;
  return {id:event.id,date:event.date,card:event.card,source_units:event.source_units,
    card_sources:event.card_sources,timeline_visibility:event.timeline_visibility,
    detail_scope:READING_DEMAND_PROCESS_SUMMARY_SCOPE,
    detail:{discussion:[],advice:[],decisions:[],terms:[],follow_up:[]},related:[],
    ...(detail?{preparedDetail:processReferences({schema:detail.schema,binding:detail.binding,
      event:{event_id:event.id},proposal:{origin:pick(detail.proposal?.origin,['status','is_bidder_proposal','actor','target','references']),
        current:{consideration:pick(detail.proposal?.current?.consideration,['status','value','references'])},
        movement_evidence:require('../storylines/process-bid-evidence').processBidEvidence(detail)},
      process:{sequence_evidence:require('../storylines/process-bid-sequence').processSequenceBreaks(event),
        actions:fieldRows(detail.process?.actions,['description','disclosed_position']),
        contacts:fieldRows(detail.process?.contacts,['actors','contact_form','subject']),
        exclusivity:(detail.process?.exclusivity||[]).map(row=>({...pick(row,['status','references','held_fields','claim_ids']),
          action_state:pick(row.action_state,['status','value']),value:pick(row.value,[
            'requester','counterparty','authorised_counterparty','proposer','parties','scheduled_end_at',
            'proposed_scheduled_end_at','actual_end_at','prior_scheduled_end_at','conditions'])}))},
      negotiation:{positions:fieldRows(detail.negotiation?.positions,['description','disclosed_position'])},
      documents:{signings:(detail.documents?.signings||[]).map(row=>({...pick(row,['references']),action_state:pick(row.action_state,['status','value'])}))},
      nda:{signing:(detail.nda?.signing||[]).map(row=>pick(row,['status','references']))},
      display_claims:(detail.display_claims||[]).map(row=>pick(row,['claim_id','text','references','owner_event_id','status']))})}:{})};
}

module.exports={processViewSummary};
