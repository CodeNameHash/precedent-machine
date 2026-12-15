'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertRecordedGroupingPacket:convert}=require('../lib/server/combined-event-grouping-packet');
const directory=path.resolve('.extract-runs/jnj-momenta-grouping-sol-20261101/packets/combined-event-grouping-request:f8702a7c475d3af61278d2c57ab365ade1b0a5a64546212853ebf54369cdc156');
const available=fs.existsSync(path.join(directory,'parsed.json'));
function input(){const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n+'.json')));return {raw:read('parsed').output,
  binding:{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')}};}
test('selected owner endpoint proofs restore only the exact pinned owner value and replay unchanged',{skip:!available},()=>{
  const {raw,binding}=input(),before=structuredClone(raw),result=convert(raw,binding);
  assert.deepEqual(raw,before);assert.equal(result.validation.structural_state,'PASS');
  const row=result.output.reference_resolutions[3],record=binding.request.records.find(r=>r.record_ref.record_id===row.owner_record_ref.record_id);
  assert.deepEqual(row.selected_value,record.value);assert.equal(row.evidence.length,3);
  const decoded=require('../lib/server/combined-model-reference-codec').decodeCombinedModelReferences(raw,binding);
  assert.deepEqual(result.output.decisions,decoded.decisions);
  result.output.context_edges.forEach((edge,i)=>{
    const original=decoded.context_edges[i];
    assert.deepEqual({...edge,evidence:[]},{...original,evidence:[]});
    for(const quote of original.evidence) assert.ok(edge.evidence.some(q=>JSON.stringify(q)===JSON.stringify(quote))||
      result.output.decisions.some(d=>d.evidence.some(q=>JSON.stringify(q)===JSON.stringify(quote))));
  });
  result.output.reference_resolutions.forEach((r,i)=>{const original=structuredClone(decoded.reference_resolutions[i]);
    original.selected_value=r.selected_value;assert.deepEqual(r,original);});
  assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.fact_acceptance,false);
  assert.deepEqual(convert(raw,binding),result);
  if(fs.existsSync(path.join(directory,'conversion-receipt.json'))){
    const f=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(directory,{require_current_code:false});
    assert.deepEqual(require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput(directory,f),result.output);
  }
});
test('selected endpoint restoration refuses changed labels, target, quote, missing proof and held owner',{skip:!available},()=>{
  for(const change of [
    x=>x.raw.reference_resolutions[3].selected_value+=' changed',
    x=>x.raw.reference_resolutions[3].evidence[0].quotation+=' invented',
    x=>x.raw.reference_resolutions[3].evidence.splice(0,2),
    x=>x.raw.reference_resolutions[3].evidence.pop(),
    x=>x.raw.reference_resolutions[3].proposed_target_record_refs=[],
    x=>x.raw.reference_resolutions[3].target_field='related_event_references',
    x=>{const id=x.binding.request.reference_limitations[3].related_record_ref.record_id;x.binding.request.records.find(r=>r.record_ref.record_id===id).required_unresolved=true;},
  ]){const x=input();change(x);assert.throws(()=>convert(x.raw,x.binding));}
});
