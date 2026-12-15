'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareEvidenceCorrection}=require('../lib/server/combined-grouping-evidence-correction');
const {deferNoOptionsContext,verifyNoOptionsReview}=require('../lib/server/combined-grouping-no-options-hold');
const {buildCombinedGroupingPacketRequest,validateCombinedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
function fixture(){
  const {fixture:base,id}=require('./helpers/combined-event-detail-fixture');const {fact_account,source_account}=base();
  for(const row of fact_account.records){delete row.record.value.related_event_references;delete row.record.value.revised_bid_reference;}
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records){delete record.value.related_event_references;delete record.value.revised_bid_reference;}
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const span of fact_account.evidence_catalog)span.end_byte=span.start_byte+Buffer.byteLength(span.quotation);
  for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records)record.evidence_span_ids=fact_account.records.find(row=>row.record_ref.record_id===record.record_id).selected_evidence_span_ids;
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  const request=buildCombinedGroupingPacketRequest({fact_account,source_account,reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},
    source_units:fact_account.evidence_catalog.map((span,index)=>({index,source_unit_id:span.source_unit_id,text:span.quotation+(index===0?' Further context.':'')})),
    cases:[{case_id:'portable',record_ids:fact_account.records.map(row=>row.record_ref.record_id),source_indices:[0,1,2,3,4,5,6]}]});
  const original={...request.evidence[0],evidence_span_id:id('evidence-span',80),quotation:'Further context.'};
  original.start_byte=request.evidence[0].end_byte+1;original.end_byte=original.start_byte+Buffer.byteLength(original.quotation);request.evidence.push(original);
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const output={schema:'combined-event-grouping-output/3',request_id:request.request_id,decisions:request.records.map(record=>{
    const span=request.evidence.find(span=>record.evidence_span_ids.includes(span.evidence_span_id));return {record_id:record.record_ref.record_id,disposition:'SEPARATE',owner_record_id:null,
      evidence:[{record_id:record.record_ref.record_id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation}],rationale:'Synthetic source-bound fixture.',uncertainty:[]};}),
    context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  assert.equal(validateCombinedGroupingPacket(output,request).structural_state,'PASS');
  output.context_edges=[{event_anchor_record_id:output.decisions[0].record_id,context_record_id:output.decisions[1].record_id,rationale:'An optional proposed context link.',
    evidence:[...output.decisions[0].evidence,...output.decisions[1].evidence,{record_id:output.decisions[0].record_id,evidence_span_id:original.evidence_span_id,source_unit_id:original.source_unit_id,quotation:original.quotation}]}];
  return {request,output,correction_request:prepareEvidenceCorrection({request,output})};
}
function review(result){return {schema:'combined-grouping-evidence-hold-review/1',hold_id:result.receipt.hold_id,reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'independent-test',
  findings:result.receipt.held.map(row=>({target_id:row.target_id,state:'WITHHELD_UNRESOLVED',rationale:'Exact selected proof is unavailable; the optional link stays unaccepted.'})),human_review:'NOT_REVIEWED',fact_acceptance:false};}
test('empty correction choices deterministically withhold optional context without a model call',()=>{
  const f=fixture(),before=structuredClone(f),result=deferNoOptionsContext(f);assert.deepEqual(f,before);
  assert.deepEqual(result.output.decisions,f.output.decisions);assert.deepEqual(result.output.reference_resolutions,f.output.reference_resolutions);
  assert.deepEqual(result.output.context_edges,[]);assert.equal(result.receipt.provider_calls,0);assert.equal(result.receipt.withheld_context_edges,1);
  assert.equal(result.validation.structural_state,'PASS');assert(verifyNoOptionsReview(result,review(result)));
  assert(!JSON.stringify(result.receipt).includes('model_hold_reason'));
});
test('no-options deferral refuses invented choices, changed facts, ownership targets and incomplete review',()=>{
  for(const mutate of [f=>f.correction_request.targets[0].allowed_replacements.push(f.output.decisions[0].evidence[0]),
    f=>f.correction_request.targets[0].collection='decisions',f=>f.output.decisions[0].disposition='UNRESOLVED',
    f=>f.correction_request.targets[0].original.quotation='invented',f=>f.correction_request.targets=[],
    f=>f.correction_request.targets[0].source_unit.text='invented']){const f=fixture();mutate(f);assert.throws(()=>deferNoOptionsContext(f));}
  const result=deferNoOptionsContext(fixture());for(const mutate of [r=>r.findings=[],r=>r.hold_id='invented',r=>r.fact_acceptance=true,r=>r.findings[0].state='SUPPORTED']){
    const r=review(result);mutate(r);assert.throws(()=>verifyNoOptionsReview(result,r));}
});
const directory=path.resolve('.extract-runs/bms-mirati-grouping-packet3-evidence-correction-20261110');
test('saved Mirati failure replays all62 decisions and withholds exactly three optional edges',{skip:!fs.existsSync(path.join(directory,'frozen.json'))},()=>{
  const {checked,result}=require('../scripts/experiments/defer-grouping-no-options-context.cjs').replay(directory);
  assert.equal(result.output.decisions.length,62);assert.deepEqual(result.output.decisions,checked.decoded.decisions);
  assert.equal(result.output.context_edges.length,6);assert.deepEqual(result.output.context_edges,checked.decoded.context_edges.filter((_row,index)=>![2,3,4].includes(index)));
  assert.equal(result.receipt.provider_calls,0);assert.equal(result.validation.structural_state,'PASS');
});
const rayze=path.resolve('.extract-runs/bms-rayzebio-packet2-no-options-hold-20261110');
test('four exact target proofs allow only pinned value restoration with separate format review',{skip:!fs.existsSync(path.join(rayze,'frozen.json'))},()=>{
  const {checked,result}=require('../scripts/experiments/defer-grouping-no-options-context.cjs').replay(rayze);
  assert.equal(result.receipt.schema,'combined-grouping-no-options-context-hold/2');
  assert.equal(result.output.decisions.length,22);assert.deepEqual(result.output.decisions,checked.decoded.decisions);
  const before=checked.decoded.reference_resolutions[0],after=result.output.reference_resolutions[0];
  assert.deepEqual(after.evidence,before.evidence);assert.equal(after.proposed_target_record_refs.length,1);
  assert.equal(after.evidence.filter(row=>row.record_id===after.proposed_target_record_refs[0].record_id).length,4);
  assert.equal(after.state,before.state);assert.equal(after.target_field,before.target_field);assert.equal(after.rationale,before.rationale);
  const reviewed={...review(result),schema:'combined-grouping-no-options-context-hold-review/2',conversion_review:result.receipt.subsequent_conversion.changes.map(row=>({
    path:row.path,state:'SUPPORTED_FORMAT_ONLY',rationale:'Exact frozen record identity and value restored; all original target proofs retained.'}))};
  assert(verifyNoOptionsReview(result,reviewed));assert.throws(()=>verifyNoOptionsReview(result,{...reviewed,conversion_review:[]}));
  for(const mutate of [row=>row.selected_value+=' changed',row=>row.evidence.push(structuredClone(row.evidence.at(-1))),
    row=>row.evidence.at(-1).quotation='invented',row=>row.proposed_target_record_refs[0]='invented']){
    const output=structuredClone(checked.decoded);mutate(output.reference_resolutions[0]);
    assert.throws(()=>deferNoOptionsContext({request:checked.request,output,correction_request:prepareEvidenceCorrection({request:checked.request,output})}));
  }
});
test('no-options runner refuses any reserved provider call or changed saved result',{skip:!fs.existsSync(path.join(directory,'no-options-review.json'))},()=>{
  const temporary=fs.mkdtempSync(path.resolve('.extract-runs/no-options-hold-test-'));
  try{
    for(const name of ['frozen.json','request.json','model-request.json'])fs.copyFileSync(path.join(directory,name),path.join(temporary,name));
    const runner=require('../scripts/experiments/defer-grouping-no-options-context.cjs');
    assert.equal(runner.replay(temporary).result.receipt.provider_calls,0);
    fs.writeFileSync(path.join(temporary,'reservation.json'),'{}');assert.throws(()=>runner.replay(temporary),/PROVIDER_CALL_REFUSED/);
    fs.unlinkSync(path.join(temporary,'reservation.json'));
    const result=runner.replay(temporary).result;result.output.decisions[0].rationale='changed';
    fs.writeFileSync(path.join(temporary,'no-options-result.json'),JSON.stringify(result));
    assert.throws(()=>runner.select({directory:temporary,reviewFile:path.join(directory,'no-options-review.json')}));
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
});
