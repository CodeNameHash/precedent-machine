'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertRecordedGroupingPacket:convert}=require('../lib/server/combined-event-grouping-packet');
const directory=path.resolve('.extract-runs/jnj-cougar-grouping-sol-20261101/packets/combined-event-grouping-request:86a0fb05a1221dc424d361be81f2a32d33194c04e3644afbf0b79d3234366e01');
const available=fs.existsSync(path.join(directory,'parsed.json'));
const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n+'.json')));
function input(){return {raw:read('parsed').output,binding:{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')}};}
const edgeOp='RESTORE_PRIOR_MEETING_SELECTED_CONTAINING_PROOF',refOp='RESTORE_PROPOSED_PRIOR_MEETING_CONTAINING_PROOF';
test('prior meeting containment restores only exact edge and unchanged proposed-target evidence',{skip:!available},()=>{
  const x=input(),before=structuredClone(x.raw),r=convert(x.raw,x.binding);assert.deepEqual(x.raw,before);
  assert.equal(r.validation.structural_state,'PASS');assert.equal(r.receipt.changes.filter(c=>c.operation===edgeOp).length,5);
  assert.equal(r.receipt.changes.filter(c=>c.operation===refOp).length,4);
  for(const c of r.receipt.changes.filter(c=>c.operation===edgeOp)){
    assert.equal(c.original_span.start_byte,97410);assert.equal(c.original_span.end_byte,97479);
    assert.equal(c.selected_containing_span.start_byte,97410);assert.equal(c.selected_containing_span.end_byte,98220);
    assert.equal(c.matching_selected_containing_spans,1);
  }
  assert.equal(r.receipt.selected_fact_mutations,0);assert.equal(r.receipt.fact_acceptance,false);
  assert.deepEqual(convert(x.raw,x.binding),r);
});
test('prior meeting proof refuses altered anchor, source, bounds, target and missing owner proof',{skip:!available},()=>{
  for(const mutate of [
    x=>x.raw.context_edges[2].evidence[1].quotation+=' altered',
    x=>x.raw.context_edges[2].evidence.shift(),
    x=>{x.binding.request.existing_context_anchors=x.binding.request.existing_context_anchors.filter(a=>!a.anchor_record_id.includes('2af1a519'));},
    x=>{x.binding.request.evidence.find(e=>e.evidence_span_id.includes('38e3fc49')).start_byte++;},
    x=>{x.binding.request.evidence.find(e=>e.evidence_span_id.includes('38e3fc49')).document_id='other';},
    x=>{const e=x.binding.request.evidence.find(e=>e.evidence_span_id.includes('38e3fc49'));x.binding.request.evidence.push({...e,evidence_span_id:'duplicate'});x.binding.request.records.find(r=>r.record_ref.record_id.includes('2af1a519')).evidence_span_ids.push('duplicate');},
    x=>x.raw.reference_resolutions[0].proposed_target_record_refs=[],
    x=>x.raw.reference_resolutions[0].evidence.shift(),
    x=>x.raw.reference_resolutions[0].reference_list_complete=true,
    x=>x.raw.reference_resolutions[0].selected_value='altered',
  ]){const x=input();mutate(x);assert.throws(()=>convert(x.raw,x.binding));}
});
test('prior meeting proof replay refuses changed receipt, endpoints and reference target',{skip:!available},t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'prior-meeting-replay-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json','converted-output.json','converted-validation.json','conversion-receipt.json'])fs.copyFileSync(path.join(directory,name),path.join(dir,name));
  const args={frozen:read('frozen'),request:read('request'),encoding:{model_request:read('model-request'),reference_binding:read('reference-binding')}};
  const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
  assert.deepEqual(replay(dir,args),read('converted-output'));
  for(const [name,mutate]of [
    ['conversion-receipt',x=>x.changes.find(c=>c.operation===edgeOp).original_span.start_byte++],
    ['conversion-receipt',x=>x.changes.find(c=>c.operation===edgeOp).retained_prior_anchor.anchor_record_id='changed'],
    ['conversion-receipt',x=>x.changes.find(c=>c.operation===refOp).retained_reference_identity.proposed_target_record_refs=[]],
    ['converted-output',x=>x.context_edges[2].context_record_id='changed'],
    ['converted-output',x=>x.reference_resolutions[0].proposed_target_record_refs=[]],
  ]){const v=read(name);mutate(v);fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(v));assert.throws(()=>replay(dir,args));fs.copyFileSync(path.join(directory,name+'.json'),path.join(dir,name+'.json'));}
});
