'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {convertQuotationSuffix:convert}=require('../lib/server/combined-grouping-quotation-suffix-conversion');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedGroupingPacketRequest,validateCombinedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
const {encodeCombinedModelReferences}=require('../lib/server/combined-model-reference-codec');

function portable(){
  const {fixture,id}=require('./helpers/combined-event-detail-fixture');
  const {fact_account,source_account}=fixture();
  for(const row of fact_account.records){delete row.record.value.related_event_references;delete row.record.value.revised_bid_reference;}
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records){delete record.value.related_event_references;delete record.value.revised_bid_reference;}
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records)
    record.evidence_span_ids=fact_account.records.find(row=>row.record_ref.record_id===record.record_id).selected_evidence_span_ids;
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,
    source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  const request=buildCombinedGroupingPacketRequest({fact_account,source_account,
    reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},
    source_units:fact_account.evidence_catalog.map((span,index)=>({index,source_unit_id:span.source_unit_id,text:span.quotation})),
    cases:[{case_id:'portable',record_ids:fact_account.records.map(row=>row.record_ref.record_id),source_indices:[0,1,2,3,4,5,6]}]});
  const clean={schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:request.records.map(record=>{const span=request.evidence.find(span=>record.evidence_span_ids.includes(span.evidence_span_id));
      return {record_id:record.record_ref.record_id,disposition:'SEPARATE',owner_record_id:null,
        evidence:[{record_id:record.record_ref.record_id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation}],
        rationale:'Synthetic grouping fixture.',uncertainty:[]};}),context_edges:[],reference_resolutions:[],
    source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  assert.equal(validateCombinedGroupingPacket(clean,request).structural_state,'PASS');
  const raw=structuredClone(clean);raw.decisions[0].evidence[0].quotation+=' р';
  return {raw,clean,binding:{request,...encodeCombinedModelReferences(request)}};
}

test('one trailing stray character restores only the selected source quotation',()=>{
  const {raw,clean,binding}=portable(),original=structuredClone(raw),result=convert(raw,binding);
  assert.deepEqual(result.output,clean);assert.deepEqual(raw,original);
  assert.equal(result.validation.structural_state,'PASS');assert.equal(result.receipt.changes.length,1);
  assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.grouping_decision_mutations,0);
  assert.equal(result.receipt.fact_acceptance,false);assert.equal(result.receipt.human_review,'NOT_REVIEWED');
});

test('substantive, ambiguous, multiple and unbound quotation changes are refused',()=>{
  for(const mutate of [
    x=>x.raw.decisions[0].evidence[0].quotation=x.clean.decisions[0].evidence[0].quotation+' not',
    x=>x.raw.decisions[0].evidence[0].quotation=x.clean.decisions[0].evidence[0].quotation+' a',
    x=>x.raw.decisions[0].evidence[0].quotation=x.clean.decisions[0].evidence[0].quotation+' рр',
    x=>x.raw.decisions[0].evidence[0].quotation='Changed '+x.raw.decisions[0].evidence[0].quotation,
    x=>x.raw.decisions[1].evidence[0].quotation+=' р',
    x=>x.raw.decisions[0].evidence[0].record_id=x.raw.decisions[1].record_id,
    x=>x.raw.decisions[0].evidence[0].source_unit_id=x.raw.decisions[1].evidence[0].source_unit_id,
    x=>x.binding.request.evidence.push(structuredClone(x.binding.request.evidence[0])),
    x=>x.binding.request.source_units[0].text=x.raw.decisions[0].evidence[0].quotation,
    x=>x.raw.decisions[0].evidence[0].quotation=x.clean.decisions[0].evidence[0].quotation,
  ]){const next=portable();mutate(next);assert.throws(()=>convert(next.raw,next.binding));}
});

const directory=path.resolve(__dirname,'../.extract-runs/bms-2seventy-grouping-sol-20261110/packets/combined-event-grouping-request:43ce3b47df3650ef46bb17042dd53f36b21d76a6f38eb8b30f3a08f82532a2b2');
test('saved 2seventy output passes without changing grouping decisions or original files',
  {skip:!fs.existsSync(path.join(directory,'parsed.json'))},()=>{
    const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json')));
    const originalNames=['request','parsed','decoded-output','failure'];
    const originalFiles=originalNames.map(name=>fs.readFileSync(path.join(directory,name+'.json'),'utf8'));
    const raw=read('parsed').output,before=JSON.stringify(raw),decoded=read('decoded-output');
    const result=convert(raw,{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')});
    assert.equal(result.validation.structural_state,'PASS');assert.equal(JSON.stringify(raw),before);
    assert.deepEqual(result.output.decisions,decoded.decisions);
    const edges=structuredClone(decoded.context_edges);edges[1].evidence[0].quotation=edges[1].evidence[0].quotation.slice(0,-2);
    assert.deepEqual(result.output.context_edges,edges);
    assert.equal(result.receipt.subsequent_conversion.changes.length,1);
    assert.equal(result.receipt.subsequent_conversion.changes[0].operation,'EXPAND_EXACT_RECORD_REFERENCE');
    assert.equal(result.receipt.changes[0].path,'context_edges[1].evidence[0].quotation');
    assert.deepEqual(originalNames.map(name=>fs.readFileSync(path.join(directory,name+'.json'),'utf8')),originalFiles);
  });
