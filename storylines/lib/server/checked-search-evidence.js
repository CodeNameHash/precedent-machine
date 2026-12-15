'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {createHash}=require('node:crypto');

function prepareCheckedEvidence({entry,index,link,fail}){
  if(!Array.isArray(entry.references)||!entry.references.length||!Array.isArray(entry.source_units)||!entry.source_units.length)fail();
  const event=index.events.find(row=>row.event_id===entry.event_id);if(!event)fail();
  const passages=entry.source_units.map(expected=>{
    const found=index.background_passages.find(row=>row.source_index===expected.source_index);
    if(!found||found.source_unit_id!==expected.source_unit_id||found.text_sha256!==expected.text_sha256
      ||createHash('sha256').update(found.text).digest('hex')!==expected.text_sha256)fail();return found;
  });
  if(new Set(passages.map(row=>row.source_index)).size!==passages.length)fail();
  let owned=false,unownedContext=false;const evidence=[],recordRefs=[],owners=new Set();
  for(const reference of entry.references){
    const record=index.records.find(row=>equal(row.record_ref,reference.record_ref));
    if(!record?.coded_search_eligible||record.held_fields.length||record.withheld_group_id
      ||!Array.isArray(reference.evidence_span_ids)||!reference.evidence_span_ids.length
      ||new Set(reference.evidence_span_ids).size!==reference.evidence_span_ids.length)fail();
    const member=event.members.some(row=>equal(row.record_ref,record.record_ref));
    if(member&&record.owner_event_id===entry.event_id)owned=true;
    else if(!event.context.some(row=>equal(row.record_ref,record.record_ref)))fail();
    if(record.owner_event_id!==null){
      const owner=index.events.find(row=>row.event_id===record.owner_event_id);
      if(!owner?.members.some(row=>equal(row.record_ref,record.record_ref)))fail();
      owners.add(record.owner_event_id);
    }else unownedContext=true;
    recordRefs.push(record.record_ref);
    for(const id of reference.evidence_span_ids){
      const span=record.source.find(row=>row.evidence_span_id===id),passage=span&&passages.find(row=>row.source_unit_id===span.source_unit_id);
      if(!span||!passage||span.document_id!==passage.document_id||span.start_byte<passage.start_byte||span.end_byte>passage.end_byte
        ||Buffer.from(passage.text).subarray(span.start_byte-passage.start_byte,span.end_byte-passage.start_byte).toString('utf8')!==span.quotation)fail();
      evidence.push({...span,record_id:record.record_ref.record_id,source_index:passage.source_index});
    }
  }
  if(!owned||new Set(recordRefs.map(row=>row.record_id)).size!==recordRefs.length
    ||passages.some(passage=>!evidence.some(span=>span.source_unit_id===passage.source_unit_id)))fail();
  return {record_refs:structuredClone(recordRefs),evidence:structuredClone(evidence),owning_events:[...owners].map(link),
    ...(unownedContext?{context_events:[link(entry.event_id)]}:{}),source_passages:structuredClone(passages)};
}
module.exports={prepareCheckedEvidence};
