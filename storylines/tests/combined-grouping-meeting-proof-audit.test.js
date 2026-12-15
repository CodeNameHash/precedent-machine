'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertRecordedGroupingPacket:convert}=require('../lib/server/combined-event-grouping-packet');
const {decodeCombinedModelReferences:decode}=require('../lib/server/combined-model-reference-codec');
const directory=path.resolve('.extract-runs/jnj-momenta-grouping-sol-20261101/packets/combined-event-grouping-request:e68c8c91958d3133b0cb2fd00eb30d9ddf702a093f2f16535ce5d819607ff4d2');
const available=fs.existsSync(path.join(directory,'parsed.json'));
function input(){const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n+'.json')));return {raw:read('parsed').output,
  binding:{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')}};}
const withoutEvidence=row=>({...row,evidence:[]});
test('meeting proof substitution and unresolved opinion audit preserve all semantic fields and replay',{skip:!available},()=>{
  const {raw,binding}=input(),before=structuredClone(raw),decoded=decode(raw,binding),result=convert(raw,binding);
  decoded.reference_resolutions.forEach(row=>{row.proposed_target_record_refs=row.proposed_target_record_refs.map(ref=>
    typeof ref==='string'?binding.request.records.find(record=>record.record_ref.record_id===decode({record_id:ref},binding).record_id).record_ref:ref);});
  assert.deepEqual(raw,before);assert.equal(result.validation.structural_state,'PASS');
  for(const key of ['decisions','context_edges','reference_resolutions'])
    assert.deepEqual(result.output[key].map(withoutEvidence),decoded[key].map(withoutEvidence));
  for(const index of [3,4])assert.deepEqual(result.output.decisions[index],decoded.decisions[index]);
  const substitutions=result.receipt.changes.filter(c=>c.operation==='RESTORE_EXACT_SELECTED_MEETING_PROOFS');
  assert.equal(substitutions.length,12);
  for(const change of substitutions){assert.equal(change.replacement.length,2);assert.ok(change.retained_selected_records.length);
    assert.equal(change.original.quotation,change.retained_full_span.quotation);assert.deepEqual(change.replacement,decoded.decisions[0].evidence);}
  const removed=result.receipt.changes.filter(c=>c.operation==='REMOVE_DUPLICATE_UNRESOLVED_OPINION_COMPARATOR');
  assert.equal(removed.length,2);
  for(const change of removed){assert.equal(change.retained_opinion_decision.disposition,'UNRESOLVED');
    assert.ok(change.retained_opinion_decision.evidence.some(q=>JSON.stringify(q)===JSON.stringify(change.original)));
    assert.equal(change.use,'AUDIT_ONLY_NOT_ENDPOINT_EVIDENCE');}
  assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.fact_acceptance,false);
  assert.deepEqual(convert(raw,binding),result);
  if(fs.existsSync(path.join(directory,'conversion-receipt.json'))){
    const f=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze(directory,{require_current_code:false});
    assert.deepEqual(require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput(directory,f),result.output);
  }
});
test('meeting proof repair refuses changed quote, span, source, document, anchor or missing retained proof',{skip:!available},()=>{
  for(const change of [
    x=>x.raw.decisions[1].evidence[1].quotation+=' altered',
    x=>{const q=x.binding.request.evidence.find(e=>e.quotation.startsWith('Later that evening')&&e.quotation.endsWith('meeting:'));q.start_byte++;},
    x=>{const q=x.binding.request.evidence.find(e=>e.quotation.startsWith('Later that evening')&&e.quotation.endsWith('meeting:'));q.document_id='other';},
    x=>x.raw.decisions[0].evidence=[],
    x=>x.binding.request.records[0].required_unresolved=true,
    x=>x.raw.decisions[3].evidence=[],
    x=>x.raw.context_edges[0].evidence[2].quotation+=' altered',
    x=>{const span=x.binding.request.records[1].evidence_span_ids[2];x.binding.request.records.forEach(r=>r.evidence_span_ids=r.evidence_span_ids.filter(id=>id!==span));},
  ]){const x=input();change(x);assert.throws(()=>convert(x.raw,x.binding));}
});
test('recorded meeting and comparator repair rejects replay tampering',{
  skip:!fs.existsSync(path.join(directory,'conversion-receipt.json'))
},t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'meeting-proof-replay-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json',
    'converted-output.json','converted-validation.json','conversion-receipt.json'])fs.copyFileSync(path.join(directory,name),path.join(dir,name));
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const args={frozen:read('frozen.json'),request:read('request.json'),encoding:{model_request:read('model-request.json'),reference_binding:read('reference-binding.json')}};
  const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
  const proof=x=>x.changes.find(c=>c.operation==='RESTORE_EXACT_SELECTED_MEETING_PROOFS');
  const duplicate=x=>x.changes.find(c=>c.operation==='REMOVE_DUPLICATE_UNRESOLVED_OPINION_COMPARATOR');
  assert.deepEqual(replay(dir,args),read('converted-output.json'));
  for(const [name,mutate]of [
    ['conversion-receipt.json',x=>proof(x).retained_full_span.start_byte++],
    ['conversion-receipt.json',x=>proof(x).retained_selected_records=[]],
    ['conversion-receipt.json',x=>duplicate(x).retained_at='changed'],
    ['conversion-receipt.json',x=>duplicate(x).retained_opinion_decision.disposition='OWNED'],
    ['conversion-receipt.json',x=>duplicate(x).retained_context_endpoints.context_record_id='changed'],
    ['converted-output.json',x=>x.decisions[3].disposition='SEPARATE'],
    ['converted-output.json',x=>x.context_edges[0].event_anchor_record_id='changed'],
    ['converted-output.json',x=>x.reference_resolutions[0].proposed_target_record_refs=[]],
  ]){const value=read(name);mutate(value);fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
    assert.throws(()=>replay(dir,args));fs.copyFileSync(path.join(directory,name),path.join(dir,name));}
});
