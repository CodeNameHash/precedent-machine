'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareSemanticInputs}=require('./combined-semantic-retrieval');

function assembleRetrievedEvidence({index,expected_index_id,question,fact_ids,passage_ids}) {
  assert.equal(index.index_id,expected_index_id,'Search revision changed');
  assert(typeof question==='string'&&question.trim().length>=3&&question.length<=512);
  const input=prepareSemanticInputs(index),entries=new Map(input.entries.map(e=>[e.id,e]));
  for(const [ids,kind] of [[fact_ids,'SAVED_FACT'],[passage_ids,'BACKGROUND_PASSAGE']]) {
    assert(Array.isArray(ids)&&ids.length<=20&&new Set(ids).size===ids.length);
    assert(ids.every(id=>entries.get(id)?.kind===kind),'Unknown or held retrieval result');
  }
  const records=new Map(index.records.map(r=>[r.record_ref.record_id,r]));
  const events=new Map(index.events.map(e=>[e.event_id,e]));
  const selected=new Map(),selectedEvents=new Set(),passages=new Map();
  const addRecord=(id,reason)=>{
    if(!entries.has(id)||entries.get(id).kind!=='SAVED_FACT')return;
    if(!selected.has(id))selected.set(id,{record:records.get(id),reasons:[]});
    if(!selected.get(id).reasons.includes(reason))selected.get(id).reasons.push(reason);
  };
  const addEvent=id=>{
    if(selectedEvents.has(id))return;
    const event=events.get(id);assert(event,'Missing owning event');
    selectedEvents.add(id);
    for(const [rows,role] of [[event.members,'EVENT_MEMBER'],[event.context,'EVENT_CONTEXT']])for(const row of rows){
      const saved=records.get(row.record_ref.record_id);
      assert(saved&&equal(saved.record_ref,row.record_ref)&&equal(saved.value,row.value)&&equal(saved.source,row.source)
        &&equal(saved.held_fields,row.held_fields)&&saved.coded_search_eligible===row.coded_search_eligible,'Changed event record');
      addRecord(row.record_ref.record_id,role);
    }
  };
  for(const id of fact_ids){addRecord(id,'RANKED_FACT');const record=records.get(id);if(record.owner_event_id)addEvent(record.owner_event_id);}
  // Follow explicit proposal links once. A shared date or quotation is not a link.
  const visit=value=>{
    if(Array.isArray(value)){value.forEach(visit);return;}
    if(!value||typeof value!=='object')return;
    if(value.kind==='CANDIDATE'){
      const target=records.get(value.candidate_id);
      if(target?.record_ref.concept_id==='bid.proposal'&&value.concept_id==='bid.proposal'
        &&entries.has(value.candidate_id)&&target.source.some(s=>s.evidence_span_id===value.evidence_span_id)){
        addRecord(value.candidate_id,'LINKED_PROPOSAL');if(target.owner_event_id)addEvent(target.owner_event_id);
      }
      return;
    }
    Object.values(value).forEach(visit);
  };
  [...selected.values()].forEach(({record})=>visit(record.value));
  const addPassage=(sourceIndex,reason)=>{
    const source=index.background_passages[sourceIndex];assert(source?.source_index===sourceIndex);
    if(!passages.has(sourceIndex))passages.set(sourceIndex,{passage:source,reasons:[]});
    if(!passages.get(sourceIndex).reasons.includes(reason))passages.get(sourceIndex).reasons.push(reason);
  };
  passage_ids.forEach(id=>entries.get(id).source_indices.forEach(i=>addPassage(i,'RANKED_PASSAGE')));
  for(const [id] of selected)entries.get(id).source_indices.forEach(i=>addPassage(i,'FACT_OR_EVENT_EVIDENCE'));
  const body={schema:'combined-retrieved-evidence/1',index_id:index.index_id,input_id:input.input_id,question,
    ranked_fact_ids:[...fact_ids],ranked_passage_ids:[...passage_ids],event_ids:[...selectedEvents],
    records:[...selected.values()],passages:[...passages.values()].sort((a,b)=>a.passage.source_index-b.passage.source_index),
    meaning_check:'NOT_RUN',answer_correctness:'NOT_EVALUATED',absence_established:false,complete_source_examination:false};
  return structuredClone({...body,evidence_package_id:contentId('combined-retrieved-evidence',body)});
}
module.exports={assembleRetrievedEvidence};
