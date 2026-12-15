// Query half of Storylines' combined-search engine. Inputs are pinned, compiled indexes.
'use strict';
const crypto = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {validateValueFilter,valueMatches} = require('../../../storylines/lib/server/combined-search-values');
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function contentId(kind, value) {
  const digest = crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
  return `${kind}:${digest}`;
}

function escapeRegExp(value) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function mentionsExactPartyName(text, name) {
  if (typeof text !== 'string' || typeof name !== 'string' || !name) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}(?=$|[^\\p{L}\\p{N}])`, 'iu')
    .test(text);
}
function searchTerms(query) {
  return [...String(query || '').matchAll(/["“]([^"”]+)["”]|([^\s]+)/g)]
    .map(match => normal(match[1] || match[2])).filter(Boolean);
}
const SCHEMA='storylines-combined-search-index/1.0.0';
const clone=value=>structuredClone(value);
const fail=code=>{throw Error(`COMBINED_SEARCH_${code}`);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&isDeepStrictEqual(Object.keys(value).sort(),[...keys].sort());
function strings(value) {
  if(typeof value==='string')return [value];
  if(Array.isArray(value))return value.flatMap(strings);
  if(value&&typeof value==='object')return Object.entries(value)
    .filter(([key])=>!key.endsWith('_reference')&&!key.endsWith('_references')).flatMap(([,item])=>strings(item));
  return [];
}
function exactDate(value) {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
}
function explicitDate(value){
  if(exactDate(value))return value;
  if(typeof value!=='string')return null;
  const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
  const match=/^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(value);
  if(!match)return null;
  const month=months.findIndex(name=>name.toLowerCase()===match[1].toLowerCase())+1;
  if(!month)return null;
  const date=`${match[3]}-${String(month).padStart(2,'0')}-${match[2].padStart(2,'0')}`;
  return exactDate(date)?date:null;
}
const normal=value=>value.toLocaleLowerCase('en-US').replace(/\s+/g,' ');
const immutableIndexes=new WeakSet();
function assertIndex(index) {
  if(immutableIndexes.has(index))return;
  const {index_id,...body}=index||{};
  if(body.schema!==SCHEMA||index_id!==contentId('combined-search-index',body))fail('INDEX_VERSION_MISMATCH');
}
function verifyAndFreezeSearchIndex(index) {
  assertIndex(index);
  const seen=new WeakSet();
  function freeze(value) {
    if(!value||typeof value!=='object'||seen.has(value))return;
    if(!Array.isArray(value)&&![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail('INDEX_VERSION_MISMATCH');
    seen.add(value);
    for(const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
      if(!Object.hasOwn(descriptor,'value'))fail('INDEX_VERSION_MISMATCH');
      freeze(descriptor.value);
    }
    Object.freeze(value);
  }
  freeze(index);
  immutableIndexes.add(index);
  return index;
}
function searchDates(index,row) {
  if(row.explicit_dates.length)return row.explicit_dates;
  if(row.record_ref.concept_id!=='meeting.attendance'||!row.coded_search_eligible
    ||!row.owner_event_id||row.withheld_group_id
    ||row.held_fields.some(hold=>hold.field==='meeting_reference'))return [];
  const reference=row.value.meeting_reference;
  if(reference?.kind!=='CANDIDATE'||reference.concept_id!=='meeting.occurrence')return [];
  const meetings=index.records.filter(item=>item.record_ref.record_id===reference.candidate_id
    &&item.record_ref.concept_id==='meeting.occurrence');
  if(meetings.length!==1)return [];
  const meeting=meetings[0],owner=index.events.find(event=>event.event_id===row.owner_event_id);
  if(!meeting.coded_search_eligible||meeting.withheld_group_id||meeting.owner_event_id!==row.owner_event_id
    ||meeting.held_fields.some(hold=>hold.field==='meeting_date')
    ||!explicitDate(meeting.value.meeting_date)||!meeting.explicit_dates.includes(explicitDate(meeting.value.meeting_date))
    ||![row,meeting].every(item=>owner?.members.some(member=>isDeepStrictEqual(member.record_ref,item.record_ref))))return [];
  const evidence=row.source.find(item=>item.evidence_span_id===reference.evidence_span_id);
  if(!evidence||!meeting.source.some(item=>isDeepStrictEqual(item,evidence)))return [];
  return [explicitDate(meeting.value.meeting_date)];
}
function proposalForValue(index,row){
  if(row.record_ref.concept_id!=='process.consideration_calculation'||!row.coded_search_eligible
    ||!row.owner_event_id||row.withheld_group_id||row.held_fields.some(hold=>hold.field==='related_event_references'))return null;
  const references=row.value.related_event_references;
  if(!Array.isArray(references)||references.length!==1)return null;
  const reference=references[0];
  if(reference.kind!=='CANDIDATE'||reference.concept_id!=='bid.proposal')return null;
  const targets=index.records.filter(item=>item.record_ref.record_id===reference.candidate_id&&item.record_ref.concept_id==='bid.proposal');
  if(targets.length!==1)return null;
  const proposal=targets[0],owner=index.events.find(event=>event.event_id===row.owner_event_id);
  const evidence=row.source.find(item=>item.evidence_span_id===reference.evidence_span_id);
  if(!proposal.coded_search_eligible||proposal.withheld_group_id||proposal.owner_event_id!==row.owner_event_id
    ||![row,proposal].every(item=>owner?.members.some(member=>isDeepStrictEqual(member.record_ref,item.record_ref)))
    ||!evidence||!proposal.source.some(item=>isDeepStrictEqual(item,evidence)))return null;
  return {proposal,evidence};
}
function queryValue(query) {
  if(!exact(query,['text','concept_id','party','date_from','date_to','limit','cursor',...(Object.hasOwn(query||{},'value')?['value']:[])])
    ||![query.text,query.party].every(value=>value===null||typeof value==='string'&&value.trim()&&value.length<=300)
    ||!(query.concept_id===null||typeof query.concept_id==='string'&&/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(query.concept_id))
    ||![query.date_from,query.date_to].every(value=>value===null||exactDate(value))
    ||query.date_from&&query.date_to&&query.date_from>query.date_to
    ||!Number.isInteger(query.limit)||query.limit<1||query.limit>50
    ||!(query.cursor===null||typeof query.cursor==='string'))fail('QUERY_INVALID');
  if(query.value!==undefined)validateValueFilter(query.value);
  return clone(query);
}
function resultsFor(index,records) {
  const groups=new Map();
  for(const record of records) {
    const key=record.owner_event_id||record.record_ref.record_id;
    if(!groups.has(key))groups.set(key,{kind:record.owner_event_id?'OWNER_EVENT':'UNOWNED_RECORD',
      owner_event:record.owner_event_id?clone(index.events.find(event=>event.event_id===record.owner_event_id)):null,
      matched_record_refs:[],unowned_records:[],context_event_refs:[],withheld_group_refs:[]});
    const result=groups.get(key);result.matched_record_refs.push(clone(record.record_ref));
    if(record.value_matches){result.matched_values||=[];result.matched_values.push({record_ref:clone(record.record_ref),items:clone(record.value_matches)});}
    if(record.filter_reference){result.filter_references||=[];result.filter_references.push({record_ref:clone(record.record_ref),...clone(record.filter_reference)});}
    if(!record.owner_event_id){const {literal_text,party_values,explicit_dates,...detail}=record;result.unowned_records.push(clone(detail));}
    if(record.withheld_group_id)result.withheld_group_refs.push({event_account_id:index.event_account_id,event_id:record.withheld_group_id,state:'HELD'});
    for(const id of record.context_event_ids)if(!result.context_event_refs.some(ref=>ref.event_id===id))result.context_event_refs.push({event_account_id:index.event_account_id,event_id:id});
  }
  return [...groups.values()];
}
function createCombinedMeaningCandidates({index,query_text,record_refs}) {
  assertIndex(index);
  if(typeof query_text!=='string'||!query_text.trim()||query_text.length>300||!Array.isArray(record_refs)
    ||record_refs.length>100||new Set(record_refs.map(ref=>ref.record_id)).size!==record_refs.length)fail('MEANING_CANDIDATES_INVALID');
  for(const reference of record_refs)if(!index.records.some(row=>isDeepStrictEqual(row.record_ref,reference)))fail('MEANING_REFERENCE_INVALID');
  const body={index_id:index.index_id,query_text,record_refs:clone(record_refs),method:'CALLER_SUPPLIED_CANDIDATES',
    semantic_check:'NOT_RUN',embeddings_run:false,model_check_run:false};
  return {...body,candidates_id:contentId('combined-meaning-candidates',body)};
}

function searchCombinedBackgroundPassages({index,expected_index_id:expected,text,limit=50,cursor=null}) {
  assertIndex(index);if(index.index_id!==expected)fail('INDEX_VERSION_MISMATCH');
  if(typeof text!=='string'||!text.trim()||text.length>300||!Number.isInteger(limit)||limit<1||limit>50
    ||!(cursor===null||typeof cursor==='string'))fail('BACKGROUND_QUERY_INVALID');
  const words=searchTerms(text),passages=(index.background_passages||[])
    .filter(row=>words.every(word=>normal(row.text).includes(word)));
  const pageCursor=offset=>contentId('combined-background-cursor',{index_id:index.index_id,text,limit,offset});
  let offset=0;
  if(cursor!==null){offset=-1;for(let i=limit;i<passages.length;i+=limit)if(pageCursor(i)===cursor)offset=i;if(offset<0)fail('BACKGROUND_CURSOR_INVALID');}
  return {state:index.background_passages?'AVAILABLE':'NOT_INDEXED',index_id:index.index_id,source_account_id:index.source_account_id,
    match_basis:'LITERAL_TERMS_IN_SAME_BACKGROUND_PASSAGE',text,matched_passage_count:passages.length,
    results:clone(passages.slice(offset,offset+limit)).map(passage=>({kind:'BACKGROUND_PASSAGE',...passage,
      owner_event_id:null,classification:null,semantic_check:'NOT_RUN'})),
    next_cursor:offset+limit<passages.length?pageCursor(offset+limit):null,
    limitation:'Source text matches only. No event ownership, concept, party role, date or claim support is inferred.'};
}

function searchCombinedAccount({index,expected_index_id:expected,query,meaning_candidates:meaning=null}) {
  assertIndex(index);if(index.index_id!==expected)fail('INDEX_VERSION_MISMATCH');
  const selected=queryValue(query),words=searchTerms(selected.text);
  let unknownDates=0;
  const filterReferences=new Map();
  const matches=(row,literal,countUnknown=false)=>{
    if(!row.coded_search_eligible)return false;
    if(selected.concept_id&&row.record_ref.concept_id!==selected.concept_id)return false;
    if(literal&&words.some(word=>!normal(row.literal_text).includes(word)))return false;
    const linked=selected.value?proposalForValue(index,row):null,fields=[];
    if(selected.party&&!row.party_values.some(value=>mentionsExactPartyName(value,selected.party))){
      const matching=linked&&['bidder','target'].filter(field=>!linked.proposal.held_fields.some(hold=>hold.field===field)
        &&strings(linked.proposal.value[field]).some(value=>mentionsExactPartyName(value,selected.party)));
      if(!matching?.length)return false;fields.push(...matching);
    }
    if(selected.value&&!valueMatches(row,selected.value).length)return false;
    if(selected.date_from||selected.date_to) {
      let dates=searchDates(index,row);
      if(!dates.length&&linked&&!linked.proposal.held_fields.some(hold=>hold.field==='proposal_date')
        &&explicitDate(linked.proposal.value.proposal_date)&&linked.proposal.explicit_dates.includes(explicitDate(linked.proposal.value.proposal_date))){
        dates=[explicitDate(linked.proposal.value.proposal_date)];fields.push('proposal_date');
      }
      if(!dates.length){if(countUnknown)unknownDates++;return false;}
      if(!dates.some(date=>(!selected.date_from||date>=selected.date_from)&&(!selected.date_to||date<=selected.date_to)))return false;
    }
    if(fields.length)filterReferences.set(row.record_ref.record_id,{referenced_record_ref:linked.proposal.record_ref,
      fields:Object.fromEntries(fields.map(field=>[field,linked.proposal.value[field]])),source:[linked.evidence]});
    return true;
  };
  const withFilterEvidence=row=>selected.value?{...row,value_matches:valueMatches(row,selected.value),
    ...(filterReferences.has(row.record_ref.record_id)?{filter_reference:filterReferences.get(row.record_ref.record_id)}:{})}:row;
  const matched=index.records.filter(row=>matches(row,true,true)).map(withFilterEvidence);
  const results=resultsFor(index,matched),cursor=offset=>contentId('combined-search-cursor',{
    index_id:index.index_id,query:{...selected,cursor:null},offset});
  let offset=0;
  if(selected.cursor!==null){offset=-1;for(let i=selected.limit;i<results.length;i+=selected.limit)if(cursor(i)===selected.cursor)offset=i;if(offset<0)fail('CURSOR_INVALID');}
  let meaningResults=null;
  if(meaning){const {candidates_id,...body}=meaning;if(candidates_id!==contentId('combined-meaning-candidates',body)
    ||!isDeepStrictEqual(meaning,createCombinedMeaningCandidates({index,query_text:meaning.query_text,record_refs:meaning.record_refs}))
    ||meaning.query_text!==selected.text)fail('MEANING_BINDING_INVALID');
    meaningResults={...clone(meaning),results:resultsFor(index,meaning.record_refs.map(reference=>index.records.find(row=>isDeepStrictEqual(row.record_ref,reference))).filter(row=>matches(row,false)).map(withFilterEvidence))};}
  return {schema:'storylines-combined-search-result/1.0.0',index_id:index.index_id,
    fact_account_id:index.fact_account_id,event_account_id:index.event_account_id,source_account_id:index.source_account_id,
    semantic_review_id:index.semantic_review_id,query:selected,match_basis:'LITERAL_TERMS_IN_SAME_FIELD_SAFE_RECORD; EXACT_CONCEPT; PARTY_NAME_IN_EXPLICIT_PARTICIPANT_FIELD; EXPLICIT_DATES_OR_REFERENCED_MEETING_DATE',
    results:results.slice(offset,offset+selected.limit),next_cursor:offset+selected.limit<results.length?cursor(offset+selected.limit):null,
    coverage:{eligible_record_count:index.records.filter(row=>row.coded_search_eligible).length,matched_record_count:matched.length,matched_result_count:results.length,
      excluded_semantic_record_count:index.excluded_record_refs.length,excluded_unknown_date_count:unknownDates},
    meaning_candidates:meaningResults,
    background_passages:selected.concept_id||selected.party||selected.date_from||selected.date_to||selected.value
      ?{state:'NOT_SEARCHED_TYPED_FILTERS',results:[],limitation:'Uncoded passages cannot be assumed to meet concept, participant-role or event-date filters.'}
      :selected.text?searchCombinedBackgroundPassages({index,expected_index_id:expected,text:selected.text,limit:selected.limit})
        :{state:'TEXT_REQUIRED',results:[],limitation:'Enter literal source text to search Background passages.'},
    semantic_check:'NOT_RUN',embeddings_run:false,model_check_run:false};
}


module.exports = {searchCombinedAccount,searchCombinedBackgroundPassages,verifyAndFreezeSearchIndex};
