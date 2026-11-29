'use strict';

const {processBidEvidence}=require('./process-bid-evidence');
const escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const stopped=/\b(?:no longer (?:able|willing) to (?:proceed|pursue)|(?:did|does) not intend to (?:continue )?(?:pursue|pursuing|proceed)|(?:was |is |were |are )?(?:pausing|paused|suspending|suspended|withdrawing|withdrew))\b[^.!?]{0,150}\b(?:transaction|acquisition|proposal|offer|consideration)\b/i;
function sequenceBreakText(description){
  const stop=typeof description==='string'?description.match(stopped):null;
  return !!stop&&!/\b(?:may|might|could|would|if|unless|considered|considering|not|whether)\b[^.!?]*$/i.test(description.slice(0,stop.index))
    &&!/\b(?:collaboration|partnership|licensing)\b/i.test(description)
    &&!(/\b(?:paus(?:ed|ing)|suspend(?:ed|ing))\b/i.test(stop[0])
      &&/\b(?:temporar(?:y|ily)|briefly|short[ -]term|a few days|until|pending)\b/i.test(description));
}
function isoDay(value){
  if(typeof value!=='string')return null;
  const text=value.trim();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(text)&&!/^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/.test(text))return null;
  const stamp=Date.parse(text);if(!Number.isFinite(stamp))return null;
  const date=new Date(stamp).toISOString().slice(0,10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text)&&date!==text?null:date;
}
function boundValue(row,key,eventId,recordId){
  const field=row.fields?.[key];
  return field?.status==='STATED'&&field.references?.some(ref=>ref.owner_event_id===eventId
    &&ref.record_ref?.record_id===recordId&&ref.source_indices?.length&&ref.evidence_span_ids?.length)?field.value:null;
}
function deriveBreaks(event){
  const detail=event.preparedDetail;
  if(detail?.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id||!detail.binding?.reading_revision)return [];
  const rows=[...(detail.negotiation?.positions||[]),...(detail.process?.actions||[])],result=[];
  for(const row of rows){
    const refs=row.references||[],ref=refs[0],concept=ref?.record_ref?.concept_id;
    if(refs.length!==1||ref.owner_event_id!==event.id||!['negotiation.event','process.material_event'].includes(concept)
      ||!ref.evidence_span_ids?.length||!ref.source_indices?.length)continue;
    const recordId=ref.record_ref.record_id,key=concept==='negotiation.event'?'disclosed_position':'description';
    const description=boundValue(row,key,event.id,recordId);
    if(!sequenceBreakText(description))continue;
    const spans=ref.evidence_span_ids.map(id=>(detail.evidence_bank||[]).filter(span=>span.evidence_span_id===id));
    if(spans.some(values=>values.length!==1))continue;
    const evidence=spans.flat();
    if(evidence.some(span=>!ref.source_indices.includes(span.source_index)||!Number.isSafeInteger(span.start_byte)
      ||!Number.isSafeInteger(span.end_byte)||span.start_byte<0||span.end_byte<=span.start_byte||!span.document_id)
      ||new Set(evidence.map(span=>span.document_id)).size!==1)continue;
    let actors=[];
    if(concept==='negotiation.event'){
      const owner=boundValue(row,'position_owner',event.id,recordId);
      if(typeof owner==='string'&&owner.trim())actors=[owner];
    }else{
      const named=boundValue(row,'actors',event.id,recordId);
      if(!Array.isArray(named)||named.some(actor=>typeof actor!=='string'||!actor.trim()))continue;
      const names=named.map(escape).sort((a,b)=>b.length-a.length).join('|');
      const subject=description.match(new RegExp(`\\b(?:${names})(?:(?:,?\\s+(?:and|&)\\s+|,\\s*)(?:${names}))*\\s+(?=${stopped.source})`,'i'))?.[0];
      if(subject)actors=named.filter(actor=>new RegExp(`\\b${escape(actor)}\\b`,'i').test(subject));
    }
    const date=isoDay(boundValue(row,concept==='negotiation.event'?'negotiation_date':'event_date',event.id,recordId));
    for(const actor of actors)result.push({schema:'process-bid-sequence-break/1',event_id:event.id,
      reading_revision:detail.binding.reading_revision,record_id:recordId,concept_id:concept,actor,description,date,
      source_units:[...ref.source_indices],document_id:evidence[0].document_id,
      start_byte:Math.min(...evidence.map(span=>span.start_byte)),end_byte:Math.max(...evidence.map(span=>span.end_byte))});
  }
  return result;
}
function processSequenceBreaks(event){
  const detail=event.preparedDetail,rows=detail?.process?.sequence_evidence;
  if(detail?.schema!=='combined-event-detail/1'||detail.event?.event_id!==event.id||!detail.binding?.reading_revision)return [];
  if(!Array.isArray(rows))return deriveBreaks(event);
  const refs=[...(detail.negotiation?.positions||[]),...(detail.process?.actions||[])].flatMap(row=>row.references||[]);
  return rows.filter(row=>row.schema==='process-bid-sequence-break/1'&&row.event_id===event.id
    &&row.reading_revision===detail.binding?.reading_revision&&typeof row.actor==='string'
    &&sequenceBreakText(row.description)&&row.source_units?.length
    &&Number.isSafeInteger(row.start_byte)&&Number.isSafeInteger(row.end_byte)&&row.end_byte>row.start_byte
    &&refs.some(ref=>ref.owner_event_id===event.id&&ref.record_ref?.record_id===row.record_id
      &&ref.record_ref?.concept_id===row.concept_id&&ref.evidence_span_ids?.length
      &&row.source_units.every(index=>ref.source_indices?.includes(index))));
}
function relativeToBreak(event,boundary){
  if(event.preparedDetail?.binding?.reading_revision!==boundary.reading_revision)return null;
  const proof=event.preparedDetail?.proposal?.movement_evidence||processBidEvidence(event.preparedDetail);
  const valid=proof?.schema==='process-bid-evidence/1'&&proof.event_id===event.id
    &&proof.reading_revision===event.preparedDetail?.binding?.reading_revision
    &&event.preparedDetail.proposal?.origin?.references?.some(ref=>ref.owner_event_id===event.id
      &&ref.record_ref?.record_id===proof.origin_record_id&&ref.record_ref?.concept_id==='bid.proposal');
  if(!valid)return null;
  const sourceOrder=valid&&proof.document_id===boundary.document_id
    ?proof.end_byte<=boundary.start_byte?-1:proof.start_byte>=boundary.end_byte?1:null:null;
  const start=isoDay(event.date?.start),end=isoDay(event.date?.precision==='RANGE'?event.date?.end:event.date?.start);
  const dateOrder=boundary.date&&['DAY','RANGE'].includes(event.date?.precision)&&start&&end
    ?end<boundary.date?-1:start>boundary.date?1:null:null;
  if(sourceOrder&&dateOrder&&sourceOrder!==dateOrder)return null;
  return sourceOrder||dateOrder;
}
const beforeBreak=(event,boundary)=>relativeToBreak(event,boundary)===-1;
const afterBreak=(event,boundary)=>relativeToBreak(event,boundary)===1;

module.exports={processSequenceBreaks,beforeBreak,afterBreak};
