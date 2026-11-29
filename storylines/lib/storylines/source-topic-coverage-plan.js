'use strict';
const assert=require('node:assert/strict');
const {prepareSourceTopicCoverageReview}=require('./source-topic-coverage-review');
const {assertRepairPlainData}=require('./extraction-response-repair');

function planSourceTopicCoverageReview({source_units,candidates,scope_id,target_bytes=80000,max_source_units=16}){
  assertRepairPlainData({source_units,candidates,scope_id,target_bytes,max_source_units});
  assert(Array.isArray(source_units)&&source_units.length>0,'TOPIC_PLAN_SOURCES');
  assert(Array.isArray(candidates),'TOPIC_PLAN_CANDIDATES');
  assert(Number.isSafeInteger(target_bytes)&&target_bytes>0&&target_bytes<=262144,'TOPIC_PLAN_BOUND');
  assert(Number.isSafeInteger(max_source_units)&&max_source_units>0&&max_source_units<=16,'TOPIC_PLAN_BOUND');
  const graph=new Map(source_units.map(unit=>[unit.source_unit_id,new Set()]));
  assert.equal(graph.size,source_units.length,'TOPIC_PLAN_DUPLICATE_SOURCE');
  assert.equal(new Set(candidates.map(c=>c.candidate_id)).size,candidates.length,'TOPIC_PLAN_DUPLICATE_CANDIDATE');
  for(const candidate of candidates){
    assert(graph.has(candidate.source_unit_id),'TOPIC_PLAN_FOREIGN_CANDIDATE');
    for(const evidence of [candidate.evidence,...(candidate.supporting_evidence||[])]){
      assert(graph.has(evidence?.source_unit_id),'TOPIC_PLAN_FOREIGN_EVIDENCE');
      graph.get(candidate.source_unit_id).add(evidence.source_unit_id);
      graph.get(evidence.source_unit_id).add(candidate.source_unit_id);
    }
  }
  const seen=new Set(),components=[];
  for(const unit of source_units){
    if(seen.has(unit.source_unit_id))continue;
    const ids=[unit.source_unit_id];
    for(let i=0;i<ids.length;i++){
      seen.add(ids[i]);for(const neighbour of graph.get(ids[i]))if(!ids.includes(neighbour))ids.push(neighbour);
    }
    components.push(ids);
  }
  function packet(ids){
    assert(ids.length<=max_source_units,'TOPIC_PLAN_COMPONENT_TOO_LARGE');
    const selected=new Set(ids),input={scope_id,
      source_units:structuredClone(source_units.filter(unit=>selected.has(unit.source_unit_id))),
      candidates:structuredClone(candidates.filter(candidate=>selected.has(candidate.source_unit_id)))};
    const request=prepareSourceTopicCoverageReview(input);
    const stdin=JSON.stringify(request),transport_input_bytes=Buffer.byteLength(stdin);
    assert(transport_input_bytes<=262144,'TOPIC_PLAN_TRANSPORT_BOUND');
    return {input,request,transport_input_bytes,exceeds_soft_target:transport_input_bytes>target_bytes};
  }
  const packets=[];let current=[];
  for(const component of components){
    const single=packet(component);
    if(current.length){
      let combined=null;
      if(current.length+component.length<=max_source_units){
        try{combined=packet([...current,...component]);}
        catch(error){if(error.message!=='TOPIC_REVIEW_INPUT_BOUND'&&error.message!=='TOPIC_REVIEW_CANDIDATES')throw error;}
      }
      if(!combined||combined.transport_input_bytes>target_bytes){packets.push(packet(current));current=[];}
    }
    if(single.exceeds_soft_target){assert.equal(current.length,0);packets.push(single);}
    else current.push(...component);
  }
  if(current.length)packets.push(packet(current));
  assert.equal(packets.reduce((sum,p)=>sum+p.input.source_units.length,0),source_units.length);
  assert.equal(packets.reduce((sum,p)=>sum+p.input.candidates.length,0),candidates.length);
  return {version:'source-topic-coverage-plan/1.0.0',scope_id,
    source_unit_ids:source_units.map(u=>u.source_unit_id),candidate_ids:candidates.map(c=>c.candidate_id),
    maximum_calls:packets.length,packets,application:false,acceptance:false,publication:false};
}
module.exports={planSourceTopicCoverageReview};
