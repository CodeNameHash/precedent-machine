'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertRecordedGroupingPacket:convert}=require('../lib/server/combined-event-grouping-packet');
const directory=path.resolve('.extract-runs/jnj-momenta-grouping-sol-20261101/packets/combined-event-grouping-request:dd342992e0063683d3bbe2b945ce347f9f292057145c3ca32b784a6ffea5e978');
const available=fs.existsSync(path.join(directory,'parsed.json'));
function input(){const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
  return {raw:read('parsed').output,binding:{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')}};}
test('exact prior-only context and typed owner subspan convert deterministically with original evidence retained',{skip:!available},()=>{
  const {raw,binding}=input(),before=structuredClone(raw),result=convert(raw,binding);
  assert.equal(result.validation.structural_state,'PASS');assert.deepEqual(raw,before);
  assert.equal(result.receipt.changes.length,5);
  const subs=result.receipt.changes.filter(row=>row.operation==='RESTORE_EXACT_REFERENCED_OWNER_SUBSPAN');
  assert.equal(subs.length,4);
  for(const row of subs){assert.equal(row.original.source_unit_id,row.replacement.source_unit_id);
    assert(row.original.quotation.includes(row.replacement.quotation));
    assert.equal(row.original.quotation,row.retained_member_citation.quotation);
    assert(result.output.decisions.some(d=>d.record_id===row.member_record_id
      &&d.evidence.some(q=>JSON.stringify(q)===JSON.stringify(row.retained_member_citation))));}
  assert.equal(result.output.context_edges.length,8);
  assert.equal(result.receipt.changes.filter(row=>row.operation==='REMOVE_DUPLICATE_PRIOR_CONTEXT_EDGE').length,1);
  const decoded=require('../lib/server/combined-model-reference-codec').decodeCombinedModelReferences(raw,binding);
  result.output.decisions.forEach((row,i)=>{for(const field of ['record_id','disposition','owner_record_id','rationale','uncertainty'])
    assert.deepEqual(row[field],decoded.decisions[i][field]);});
  assert.deepEqual(result.output.reference_resolutions,decoded.reference_resolutions);
  assert.deepEqual(convert(raw,binding),result);assert.equal(result.receipt.selected_fact_mutations,0);
  assert.equal(result.receipt.human_review,'NOT_REVIEWED');assert.equal(result.receipt.fact_acceptance,false);
  if(fs.existsSync(path.join(directory,'conversion-receipt.json'))){
    const verified=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(directory,{require_current_code:false});
    const reopened=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput(directory,verified);
    assert.deepEqual(reopened,result.output);
  }
});
test('owner subspan conversion refuses changed source, absent retained quote and unrelated ownership',{skip:!available},()=>{
  for(const change of [
    x=>x.raw.decisions[0].evidence[0].quotation+=' invented',
    x=>x.raw.decisions[1].evidence.shift(),
    x=>x.raw.decisions[1].owner_record_id=x.raw.decisions[3].record_id,
    x=>{const r=x.binding.request.records[1];r.value.related_event_references=[];},
    x=>{x.binding.request.records[1].required_unresolved=true;},
    x=>{const span=x.binding.request.evidence.find(e=>e.evidence_span_id===x.binding.request.records[1].value.related_event_references[0].evidence_span_id);span.start_byte=-1;},
  ]){const x=input();change(x);assert.throws(()=>convert(x.raw,x.binding));}
});
test('prior-only duplicate removal refuses changed quote, absent prior relation or a current decision',{skip:!available},()=>{
  for(const change of [
    x=>x.raw.context_edges[8].evidence[0].quotation+=' invented',
    x=>x.binding.request.existing_context_anchors[0].context_record_ids=[],
    x=>x.raw.decisions.push({...x.raw.decisions[0],record_id:x.raw.context_edges[8].context_record_id}),
    x=>x.raw.context_edges.push(structuredClone(x.raw.context_edges[8])),
  ]){const x=input();change(x);assert.throws(()=>convert(x.raw,x.binding));}
});
