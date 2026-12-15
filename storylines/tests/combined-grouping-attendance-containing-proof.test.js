'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertRecordedGroupingPacket:convert}=require('../lib/server/combined-event-grouping-packet');
const directory=path.resolve('.extract-runs/jnj-cougar-grouping-sol-20261101/packets/combined-event-grouping-request:31449a9f35bb20e93909a9590587bad633c4a6604faeaf441ee397bbe18e8b77');
const available=fs.existsSync(path.join(directory,'parsed.json'));
const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
function input(){return {raw:read('parsed').output,binding:{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')}};}
const operation='RESTORE_ATTENDANCE_MEETING_SELECTED_CONTAINING_PROOF';
const oneProofDirectory=path.resolve('.extract-runs/jnj-ambrx-grouping-sol-20261101/packets/combined-event-grouping-request:762e5d3926f740125f2f29aff9633ccaec57e3a557c64cde1d47868ec457831f');
function oneProofInput(){const get=n=>JSON.parse(fs.readFileSync(path.join(oneProofDirectory,n+'.json')));return {raw:get('parsed').output,binding:{request:get('request'),model_request:get('model-request'),reference_binding:get('reference-binding')}};}
test('one exact selected meeting proof replaces only retained full paragraph references',{
  skip:!fs.existsSync(path.join(oneProofDirectory,'parsed.json'))
},()=>{
  const x=oneProofInput(),before=structuredClone(x.raw),r=convert(x.raw,x.binding);
  assert.deepEqual(x.raw,before);assert.equal(r.validation.structural_state,'PASS');
  const changes=r.receipt.changes.filter(c=>c.operation==='RESTORE_EXACT_SELECTED_MEETING_PROOFS');
  assert.equal(changes.length,4);for(const c of changes){assert.equal(c.replacement.length,1);assert.ok(c.retained_selected_records.length);}
  assert.equal(r.receipt.selected_fact_mutations,0);assert.deepEqual(convert(x.raw,x.binding),r);
  for(const mutate of [
    y=>y.raw.decisions[9].evidence[1].quotation+=' altered',
    y=>{const d=y.raw.decisions.find(d=>d.disposition==='SEPARATE'&&d.evidence[0]?.quotation.startsWith('On January 5, 2024, the Board'));d.evidence.push(structuredClone(d.evidence[0]));},
    y=>{const d=y.raw.decisions.find(d=>d.disposition==='SEPARATE'&&d.evidence[0]?.quotation.startsWith('On January 5, 2024, the Board'));d.evidence=[];},
    y=>{y.binding.request.evidence.find(e=>e.evidence_span_id.includes('82f37256')).end_byte++;},
    y=>{y.binding.request.records.forEach(r=>r.evidence_span_ids=r.evidence_span_ids.filter(id=>!id.includes('82f37256')));},
  ]){const y=oneProofInput();mutate(y);assert.throws(()=>convert(y.raw,y.binding));}
});
test('locked attendance preserves an exact meeting prefix while restoring its unique selected containing proof',{skip:!available},()=>{
  const {raw,binding}=input(),before=structuredClone(raw),result=convert(raw,binding);
  assert.deepEqual(raw,before);assert.equal(result.validation.structural_state,'PASS');
  const changes=result.receipt.changes.filter(x=>x.operation===operation);assert.equal(changes.length,1);
  const change=changes[0];assert.equal(change.matching_selected_containing_spans,1);
  assert.equal(change.original_span.start_byte,97410);assert.equal(change.original_span.end_byte,97479);
  assert.equal(change.selected_containing_span.start_byte,97410);assert.equal(change.selected_containing_span.end_byte,98220);
  assert.equal(result.output.decisions[18].disposition,'SEPARATE');
  assert.deepEqual(result.output.decisions[17],change.retained_attendance_decision);
  assert.deepEqual(result.output.decisions[18],{...change.retained_meeting_decision,evidence:[change.replacement]});
  assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.fact_acceptance,false);
  assert.deepEqual(convert(raw,binding),result);
});
test('meeting containing-proof repair refuses changes to source, bounds, uniqueness, owner or locked attendance',{skip:!available},()=>{
  for(const mutate of [
    x=>x.raw.decisions[18].evidence[0].quotation+=' changed',
    x=>x.raw.decisions[18].disposition='CONTEXT',
    x=>x.raw.decisions[17].owner_record_id=null,
    x=>x.raw.decisions[17].evidence.shift(),
    x=>x.raw.decisions[17].evidence.pop(),
    x=>{x.binding.request.records.find(r=>r.record_ref.record_id.endsWith('2af1a5195960a7cc0c5f68d24024f7882772e877c87be574bfc84feb77280f31')).required_unresolved=true;},
    x=>{x.binding.request.records.find(r=>r.record_ref.concept_id==='meeting.attendance'&&r.locked_owner_record_id?.includes('2af1a519')).locked_owner_record_id=null;},
    x=>{x.binding.request.evidence.find(e=>e.evidence_span_id.includes('38e3fc49')).start_byte++;},
    x=>{x.binding.request.evidence.find(e=>e.evidence_span_id.includes('38e3fc49')).document_id='changed';},
    x=>{const e=x.binding.request.evidence.find(e=>e.evidence_span_id.includes('38e3fc49'));x.binding.request.evidence.push({...e,evidence_span_id:'duplicate'});x.binding.request.records.find(r=>r.record_ref.record_id.includes('2af1a519')).evidence_span_ids.push('duplicate');}
  ]){const x=input();mutate(x);assert.throws(()=>convert(x.raw,x.binding));}
});
test('saved meeting proof replay rejects changed receipt, output and validation',{skip:!available},t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'attendance-proof-replay-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const name of ['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json',
    'converted-output.json','converted-validation.json','conversion-receipt.json'])fs.copyFileSync(path.join(directory,name),path.join(dir,name));
  const args={frozen:read('frozen'),request:read('request'),encoding:{model_request:read('model-request'),reference_binding:read('reference-binding')}};
  const replay=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput;
  const change=x=>x.changes.find(c=>c.operation===operation);
  assert.deepEqual(replay(dir,args),read('converted-output'));
  for(const [name,mutate]of [
    ['conversion-receipt',x=>change(x).original_span.start_byte++],
    ['conversion-receipt',x=>change(x).matching_selected_containing_spans=2],
    ['conversion-receipt',x=>change(x).retained_attendance_decision.owner_record_id='changed'],
    ['conversion-receipt',x=>change(x).replacement.quotation+=' changed'],
    ['converted-output',x=>x.decisions[18].evidence=[change(read('conversion-receipt')).original]],
    ['converted-validation',x=>x.validation_id='changed']
  ]){const value=read(name);mutate(value);fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(value));
    assert.throws(()=>replay(dir,args));fs.copyFileSync(path.join(directory,name+'.json'),path.join(dir,name+'.json'));}
});
