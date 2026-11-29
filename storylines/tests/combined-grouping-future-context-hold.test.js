'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {holdFutureContext}=require('../lib/server/combined-grouping-future-context-hold');
function input(){
  const {fixture,id}=require('./helpers/combined-event-detail-fixture');
  const {contentId}=require('../lib/storylines/phase0-analysis');
  const {fact_account,source_account}=fixture();
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const o of source_account.dated_occurrences)for(const r of o.records)
    r.evidence_span_ids=fact_account.records.find(x=>x.record_ref.record_id===r.record_id).selected_evidence_span_ids;
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  const request=require('../lib/server/combined-event-grouping-packet').buildCombinedGroupingPacketRequest({fact_account,source_account,
    reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},
    source_units:fact_account.evidence_catalog.map((e,index)=>({index,source_unit_id:e.source_unit_id,text:e.quotation})),
    cases:[{case_id:'portable',record_ids:[id('candidate',1)],source_indices:[0]}],context_record_ids:[2,7].map(n=>id('candidate',n))});
  const q=n=>{const e=request.evidence.find(e=>e.evidence_span_id===id('evidence-span',n));return {record_id:id('candidate',n),evidence_span_id:e.evidence_span_id,source_unit_id:e.source_unit_id,quotation:e.quotation};};
  const raw={schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:[{record_id:id('candidate',1),disposition:'SEPARATE',owner_record_id:null,evidence:[q(1)],rationale:'Separate proposal.',uncertainty:[]}],
    context_edges:[{event_anchor_record_id:id('candidate',1),context_record_id:id('candidate',2),evidence:[q(1),q(2),q(7)],rationale:'Optional relation using another record.'}],
    reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {raw,binding:{request,...require('../lib/server/combined-model-reference-codec').encodeCombinedModelReferences(request)},id};
}
test('withholds one optional future-context edge without changing ownership or source',()=>{
  const x=input(),before=structuredClone(x.raw),r=holdFutureContext(x.raw,x.binding);
  assert.deepEqual(x.raw,before);assert.deepEqual(r.output.decisions,before.decisions);
  assert.equal(r.output.context_edges.length,0);assert.deepEqual(r.receipt.withheld_context_edges[0].original_edge,before.context_edges[0]);
  assert.equal(r.receipt.context_relationships_withheld,1);assert.equal(r.receipt.fact_acceptance,false);
  assert.equal(r.receipt.selected_fact_mutations,0);assert.deepEqual(holdFutureContext(x.raw,x.binding),r);
});
test('refuses invalid source, existing owners, held facts and expanded scope',()=>{
  const mutations=[
    x=>x.raw.context_edges[0].evidence[2].quotation+=' invented',
    x=>x.raw.context_edges[0].evidence[2].source_unit_id=x.id('source-unit',1),
    x=>x.binding.request.source_units.forEach(u=>u.text='absent'),
    x=>x.binding.request.context_record_ids=[],
    x=>x.binding.request.owned_record_ids.push(x.id('candidate',7)),
    x=>x.binding.request.records.find(r=>r.record_ref.record_id===x.id('candidate',7)).required_unresolved=true,
    x=>x.binding.request.records.find(r=>r.record_ref.record_id===x.id('candidate',7)).evidence_span_ids=[],
    x=>x.binding.request.records.find(r=>r.record_ref.record_id===x.id('candidate',1)).evidence_span_ids.push(x.id('evidence-span',7)),
    x=>x.raw.decisions[0].disposition='UNRESOLVED',
    x=>x.raw.context_edges[0].evidence.pop(),
    x=>x.raw.context_edges.push(structuredClone(x.raw.context_edges[0])),
    x=>x.raw.context_edges[0].evidence.push(structuredClone(x.raw.context_edges[0].evidence[2])),
    x=>x.binding.request.existing_context_anchors=[{record_id:x.id('candidate',7)}],
    x=>x.binding.request.existing_context_anchors=[{record_id:x.id('candidate',2)}],
    x=>x.raw.decisions.push({record_id:x.id('candidate',2),disposition:'SEPARATE',owner_record_id:null,evidence:[x.raw.context_edges[0].evidence[1]],rationale:'Existing.',uncertainty:[]})
  ];
  for(const mutate of mutations){const x=input();mutate(x);assert.throws(()=>holdFutureContext(x.raw,x.binding),mutate.toString());}
});
const directory=path.resolve(__dirname,'../.extract-runs/bms-mirati-joined-grouping-sol-20261110/packets/combined-event-grouping-request:7fdf4734d3bae7c5fdd021b75d656eb3a68b4ac92a15eabdaf7bfd0a1f8c08b7');
test('Mirati saved replay preserves 47 decisions and rejects changed receipt, output, validation and transport',
  {skip:!fs.existsSync(path.join(directory,'conversion-receipt.json'))},t=>{
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'future-context-hold-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const names=['reservation.json','transport.json','final.txt','parsed.json','decoded-output.json','frozen.json',
    'converted-output.json','converted-validation.json','conversion-receipt.json'];
  for(const name of names)fs.copyFileSync(path.join(directory,name),path.join(temp,name));
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
  const verified={frozen:read('frozen.json'),request:read('request.json'),encoding:{model_request:read('model-request.json'),reference_binding:read('reference-binding.json')}};
  const {replay}=require('../scripts/experiments/hold-future-grouping-context.cjs');
  const result=replay(temp,verified);assert.equal(result.output.decisions.length,47);assert.equal(result.output.context_edges.length,13);
  assert.deepEqual(require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs').recordedOutput(temp,verified),result.output);
  for(const [name,mutate]of [
    ['conversion-receipt.json',x=>x.withheld_context_edges[0].reason='Changed'],
    ['conversion-receipt.json',x=>x.fact_acceptance=true],
    ['converted-output.json',x=>x.context_edges.push(read('conversion-receipt.json').withheld_context_edges[0].original_edge)],
    ['converted-output.json',x=>x.decisions[0].disposition='UNRESOLVED'],
    ['converted-validation.json',x=>x.validation_id='changed'],
    ['transport.json',x=>x.exitCode=1]
  ]){
    const value=read(name);mutate(value);fs.writeFileSync(path.join(temp,name),JSON.stringify(value));
    assert.throws(()=>replay(temp,verified));fs.copyFileSync(path.join(directory,name),path.join(temp,name));
  }
});
