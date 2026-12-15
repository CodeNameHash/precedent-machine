'use strict';
const {searchCombinedAccount,searchCombinedBackgroundPassages}=require('./index-query');
const {VALUE_KEYS,valueFilterFromFields}=require('../../../storylines/lib/server/combined-search-values');
const MAX_BYTES=250000;
function titleFor(record) {
  const value=record?.value||{};
  return [value.meeting_label,value.proposal_label,value.agreement_name,value.subject,value.disclosed_role]
    .find(value=>typeof value==='string'&&value.trim())||(record?.record_ref.concept_id||'Saved event')
      .replace(/[._]/g,' ').replace(/^./,letter=>letter.toUpperCase());
}
function summaryFor(record) {
  const value=record.value;
  const fields=Object.entries(value).filter(([key])=>!key.endsWith('_reference')&&!key.endsWith('_references'))
    .filter(([,value])=>value!==null&&value!==''&&(!Array.isArray(value)||value.length));
  return {record_ref:record.record_ref,fields,held_fields:record.held_fields,
    ...(record.reference_limitations?{reference_limitations:record.reference_limitations,source_semantics:record.source_semantics}:{})};
}
function bounded(value) {
  if(Buffer.byteLength(JSON.stringify(value))>MAX_BYTES)throw Error('SEARCH_RESPONSE_TOO_LARGE');return value;
}
async function runLocalSearch(input,{prepared}={}) {
  const valueKeys=VALUE_KEYS;
  const keys=['mode','q','concept','party','from','to','cursor','index','id',...valueKeys];
  if(!input||Object.keys(input).some(key=>!keys.includes(key))||Object.values(input).some(value=>typeof value!=='string'))throw Error('SEARCH_QUERY_INVALID');
  const index=prepared.index;
  if(input.index!==index.index_id)throw Error('SEARCH_INDEX_CHANGED');
  const mode=input.mode||'search';
  if(mode!=='search'&&valueKeys.some(key=>input[key]))throw Error('SEARCH_QUERY_INVALID');
  if(mode==='detail') {
    if(!input.id)throw Error('SEARCH_QUERY_INVALID');
    const row=index.records.find(row=>row.owner_event_id===input.id||row.owner_event_id===null&&row.record_ref.record_id===input.id);
    if(!row)throw Error('SEARCH_DETAIL_UNKNOWN');
    const event=row.owner_event_id?index.events.find(event=>event.event_id===row.owner_event_id):null;
    const detail=event?{event_id:event.event_id,membership_id:event.membership_id,anchor:event.anchor,
      members:event.members,context:event.context,presentation:event.presentation}:null;
    return bounded({index_id:index.index_id,kind:event?'OWNER_EVENT':'UNOWNED_RECORD',event:detail,
      record:event?null:row,preview_link:null});
  }
  if(mode==='passages') {
    if(['concept','party','from','to','id'].some(key=>input[key]))throw Error('SEARCH_QUERY_INVALID');
    return bounded(searchCombinedBackgroundPassages({index,expected_index_id:index.index_id,
      text:input.q||'',limit:10,cursor:input.cursor||null}));
  }
  if(mode!=='search')throw Error('SEARCH_QUERY_INVALID');
  const query={text:input.q||null,concept_id:input.concept||null,party:input.party||null,
    date_from:input.from||null,date_to:input.to||null,limit:10,cursor:input.cursor||null};
  const value=valueFilterFromFields(input);if(value)query.value=value;
  const result=searchCombinedAccount({index,expected_index_id:index.index_id,query});
  return bounded({index_id:index.index_id,query,coverage:result.coverage,next_cursor:result.next_cursor,
    results:result.results.map(row=>{
      const event=row.owner_event,records=event?.members||row.unowned_records;
      const anchor=event?records.find(record=>record.record_ref.record_id===event.anchor.record_ref.record_id):records[0];
      return {kind:row.kind,id:event?.event_id||records[0].record_ref.record_id,title:titleFor(anchor),
        record_count:event?.members.length||1,context_count:event?.context.length||0,
        matched_records:records.filter(record=>row.matched_record_refs.some(ref=>ref.record_id===record.record_ref.record_id)).map(record=>({...summaryFor(record),
          ...(row.matched_values?{value_matches:row.matched_values.find(item=>item.record_ref.record_id===record.record_ref.record_id)?.items||[]}:{} ),
          ...(row.filter_references?.some(item=>item.record_ref.record_id===record.record_ref.record_id)?{filter_reference:row.filter_references.find(item=>item.record_ref.record_id===record.record_ref.record_id)}:{})})),
        withheld_group_refs:row.withheld_group_refs,preview_link:null};
    }),background_passages:result.background_passages,
    limitation:'Literal word matching, not an answer by meaning. Compact matches omit other event fields; expand a result for every saved event field and source quotation.'});
}

module.exports={runLocalSearch};
