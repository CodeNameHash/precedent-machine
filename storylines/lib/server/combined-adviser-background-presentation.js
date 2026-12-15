'use strict';

function isAdviserBackgroundDetail(detail) {
  const event=detail?.event, rows=detail?.fallback?.owned_records;
  if(event?.kind!=='EVENT'||event.date?.precision!=='UNKNOWN'
    ||event.date.start!==null||event.date.end!==null
    ||!Array.isArray(rows)||rows.length===0)return false;
  return rows.every(row=>{
    if(row?.status!=='STATED'||!row.value||(row.held_fields!==undefined&&(!Array.isArray(row.held_fields)||row.held_fields.length>0))
      ||!Array.isArray(row.references)||!row.references.length
      ||row.references.some(ref=>ref.owner_event_id!==event.event_id
        ||ref.record_ref?.concept_id!==row.concept_id
        ||!Array.isArray(ref.evidence_span_ids)||!ref.evidence_span_ids.length))return false;
    const value=row.value;
    if(row.concept_id==='adviser.engagement')return value.engagement_date===null
      &&value.related_event_reference===null&&Array.isArray(value.conditions)&&value.conditions.length===0
      &&typeof value.adviser==='string'&&value.adviser.trim().length>0
      &&typeof value.disclosed_role==='string'&&value.disclosed_role.trim().length>0;
    if(row.concept_id==='adviser.advice')return value.advice_date===null
      &&value.meeting_reference===null&&value.disclosed_substance===null
      &&value.substance_disclosure==='ADVICE_REPORTED_ONLY';
    return false;
  });
}

function adviserBackgroundPresentation(detail) {
  return isAdviserBackgroundDetail(detail)?{adviser_background:true}:null;
}

module.exports={isAdviserBackgroundDetail,adviserBackgroundPresentation};
