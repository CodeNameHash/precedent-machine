'use strict';
const dense=rows=>Array.isArray(rows)&&Reflect.ownKeys(rows).length===rows.length+1
  &&Array.from({length:rows.length},(_,i)=>Object.hasOwn(rows,i)).every(Boolean);
function calendarDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const [year,month,day]=value.split('-').map(Number);
  if(year<1000)return null;
  const date=new Date(Date.UTC(year,month-1,day));
  return date.toISOString().slice(0,10)===value?date.getTime():null;
}
function deadlineDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}(?: (?:0?[1-9]|1[0-2]):[0-5]\d [ap]\.m\. (?:Eastern|Central|Mountain|Pacific) Time)?$/.test(value))return null;
  const date=value.slice(0,10);return calendarDate(date)===null?null:date;
}
function exclusivityRequestCalendarDays(detail){
  const origin=detail?.proposal?.origin,target=detail?.event?.reference;
  if(detail?.schema!=='combined-event-detail/1'||detail.event.kind!=='PROPOSAL'
    ||origin?.status!=='STATED'||origin.held_fields?.length||target?.record_ref?.concept_id!=='bid.proposal'
    ||target.owner_event_id!==detail.event.event_id)return [];
  const terms=detail.proposal.current?.terms_and_conditions;
  if(!dense(terms))return [];
  return terms.flatMap(row=>{
    if(row?.concept_id!=='exclusivity.request'||row.status!=='STATED'||row.held_fields?.length
      ||!dense(row.references)||!row.references.length||row.references.some(ref=>ref.owner_event_id!==detail.event.event_id
        ||ref.record_ref?.concept_id!=='exclusivity.request'||!dense(ref.evidence_span_ids)||!ref.evidence_span_ids.length
        ||!dense(ref.source_indices)||!ref.source_indices.length||ref.source_indices.some(i=>!Number.isSafeInteger(i)||i<0)))return [];
    const value=row.value,bid=value?.related_bid_reference;
    if(bid?.kind!=='CANDIDATE'||bid.concept_id!=='bid.proposal'||bid.candidate_id!==target.record_ref.record_id
      ||!target.evidence_span_ids?.includes(bid.evidence_span_id))return [];
    const start=calendarDate(value.request_date),endDate=deadlineDate(value.scheduled_end_at),end=calendarDate(endDate);
    if(start===null||end===null||end<start)return [];
    const days=(end-start)/86400000;
    const claimIds=(detail.display_claims||[]).filter(claim=>claim.owner_event_id===detail.event.event_id
      &&dense(claim.references)&&claim.references.length>0&&claim.references.every(ref=>ref.owner_event_id===detail.event.event_id
        &&ref.record_ref?.concept_id==='exclusivity.request'
        &&row.references.some(record=>record.record_ref.record_id===ref.record_ref.record_id)))
      .map(claim=>claim.claim_id);
    return [{event_id:detail.event.event_id,record_id:row.references[0].record_ref.record_id,
      claim_ids:claimIds.length===1?claimIds:[],
      request_date:value.request_date,requested_deadline:value.scheduled_end_at,deadline_date:endDate,calendar_days:days,
      basis:'DEADLINE_DATE_MINUS_REQUEST_DATE',status:'REQUESTED_NOT_AGREED',
      label:`${days} calendar ${days===1?'day':'days'} from the request date to the requested deadline date.`,
      qualification:'Calculated date difference, not an agreed exclusivity period. Time of day is not used in this calculation.',
      references:structuredClone(row.references)}];
  });
}
module.exports={exclusivityRequestCalendarDays};
