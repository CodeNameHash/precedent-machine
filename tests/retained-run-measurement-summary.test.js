'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {retainedRunMeasurementSummary:summary}=require('../lib/storylines/retained-run-measurement-summary');
const {contentId}=require('../lib/storylines/phase0-analysis');
function fixture(){const candidate={candidate_id:'candidate-a',source_unit_id:'a',evidence:{source_unit_id:'a',verification_state:'EXACT_UNIQUE_MATCH'}};
  return {run:{analysis_run_id:'run',analysis_snapshot_id:'snapshot',status:'failed',completed_source_unit_ids:['a'],
  unit_results:{a:{candidates:[candidate]}},
  metrics:{evidence_failure_rate:0,linkage_error_rate:0,model_cost_usd:null,model_cost_basis:'NOT_REPORTED_BY_CLI'}},
  snapshot:{analysis_run_id:'run',analysis_snapshot_id:'snapshot',candidates:[candidate],source_units:[{source_unit_id:'a'},{source_unit_id:'b'}]}};}
function audit(input){return {base_analysis_snapshot_id:'snapshot',base_analysis_snapshot_digest:contentId('candidate-source-audit-base-snapshot',input.snapshot),
  status:'failed',batch_ids:['one','two'],completed_batch_ids:[],batch_outputs:{}};}
test('foreign or duplicate candidate populations, unknown verification labels and inconsistent costs refuse',()=>{
  for(const change of [i=>i.run.unit_results.a.candidates[0].source_unit_id='foreign',
    i=>i.run.unit_results.a.candidates[0].evidence.source_unit_id='foreign',
    i=>i.run.unit_results.a.candidates.push(i.run.unit_results.a.candidates[0]),
    i=>i.snapshot.candidates=[],i=>i.run.unit_results.foreign={candidates:[]},
    i=>i.run.unit_results.a.candidates[0].evidence.verification_state='TYPO',
    i=>i.run.metrics.model_cost_usd=0,i=>i.run.metrics.model_cost_usd=-1,
    i=>i.run.metrics.model_cost_usd=NaN,i=>i.run.metrics.model_cost_usd='0']){
    const i=fixture();change(i);assert.throws(()=>summary(i),/RETAINED_RUN_MEASUREMENT_INPUT_INVALID/);
  }
});
test('completed audit batches require matching retained outputs and exact snapshot content',()=>{
  for(const change of [i=>i.sourceAuditRun.completed_batch_ids=['one'],
    i=>i.sourceAuditRun.batch_outputs.one={audit_batch_id:'one',findings:[],audit_proposals:[]},
    i=>{i.sourceAuditRun.completed_batch_ids=['one'];i.sourceAuditRun.batch_outputs.one={audit_batch_id:'foreign',findings:[],audit_proposals:[]};},
    i=>i.snapshot.source_units[0].extra='changed']){
    const i=fixture();i.sourceAuditRun=audit(i);change(i);assert.throws(()=>summary(i),/RETAINED_RUN_MEASUREMENT_INPUT_INVALID/);
  }
});
test('quotation zero has its own denominator and never becomes semantic accuracy or completed review',()=>{
  const input=fixture(),before=structuredClone(input),result=summary(input);
  assert.deepEqual(result.extraction,{stage:'SOURCE_UNIT_EXTRACTION',completed:1,total:2});
  assert.equal(result.quotation_checks.non_matches,0);assert.equal(result.quotation_checks.total_candidates,1);
  assert.equal(result.quotation_checks.failure_rate,0);assert.equal(result.semantic_error_rate.rate,null);
  assert.equal(result.linkage_error_rate.rate,null);assert.equal(result.costs.dollar_cost,null);
  assert.equal(result.costs.lawyer_review_time_ms,null);assert.equal(result.complete_deal_evaluation,false);
  assert.equal(result.source_checks.completed,null);
  assert.equal(result.retained_status.extraction,'failed');
  assert.deepEqual(input,before);
});
test('reported zero remains zero while missing cost remains unknown',()=>{
  const input=fixture();input.run.metrics={model_cost_usd:0};
  assert.equal(summary(input).costs.dollar_cost,0);assert.equal(summary(input).costs.cost_basis,'RECORDED_METRIC');
  input.run.metrics={};assert.equal(summary(input).costs.dollar_cost,null);assert.equal(summary(input).costs.cost_basis,'NOT_REPORTED');
});

const fs=require('node:fs'),path=require('node:path');
for(const [directory,completed,total,candidates,auditTotal]of [
  ['kcs-cp-2021-source-evaluation-aDsnJ7',81,183,441,null],
  ['qts-blackstone-2021-evaluation-first-pass-source-v1/prepared-two-run-v1/prior-source',68,74,263,null],
  ['inphi-marvell-2020-source-evaluation-yxLSxI',76,76,342,15]
]){
  const analysis=path.resolve('.extract-runs',directory,'analysis');
  test(`saved ${directory} retains separate extraction, quotation and source-check denominators`,{
    skip:!fs.existsSync(path.join(analysis,'phase1a-analysis.json'))
  },()=>{
    const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
    const store=createFilePhase1AStore({directory:analysis,readOnly:true});
    const manifest=JSON.parse(fs.readFileSync(path.join(analysis,'phase1a-analysis.json'),'utf8'));
    const run=store.getRun(manifest.manifest.find(x=>x.key==='runs').entries[0].key);
    const snapshot=store.getSnapshot(run.analysis_snapshot_id);
    const sourceAuditRun=auditTotal===null?null:Object.values(JSON.parse(fs.readFileSync(
      path.join(analysis,'candidate-source-audit.json'),'utf8')).runs)[0];
    const before=JSON.stringify(run),result=summary({run,snapshot,sourceAuditRun});
    assert.deepEqual(result.extraction,{stage:'SOURCE_UNIT_EXTRACTION',completed,total});
    assert.equal(result.quotation_checks.total_candidates,candidates);
    assert.equal(result.quotation_checks.non_matches,0);
    assert.equal(result.source_checks.total,auditTotal);
    assert.equal(result.source_checks.completed,auditTotal===null?null:0);
    assert.equal(result.semantic_error_rate.rate,null);assert.equal(result.linkage_error_rate.rate,null);
    assert.equal(result.costs.dollar_cost,null);assert.equal(result.costs.lawyer_review_time_ms,null);
    assert.equal(result.complete_deal_evaluation,false);assert.equal(JSON.stringify(run),before);
  });
}
test('empty and unknown quotation populations do not report a zero failure rate',()=>{
  const i=fixture();i.run.unit_results.a.candidates=[];i.snapshot.candidates=[];assert.equal(summary(i).quotation_checks.failure_rate,null);
  const candidate={candidate_id:'unknown',source_unit_id:'a'};i.run.unit_results.a.candidates=[candidate];i.snapshot.candidates=[candidate];
  assert.equal(summary(i).quotation_checks.non_matches,null);
  candidate.evidence={verification_state:'NO_MATCH'};
  assert.equal(summary(i).quotation_checks.failure_rate,1);
});
test('source check progress has a separate batch denominator, never acceptance',()=>{
  const i=fixture();i.sourceAuditRun=audit(i);
  assert.deepEqual(summary(i).source_checks,{stage:'SEMANTIC_SOURCE_CHECK_BATCHES',completed:0,total:2,state:'INCOMPLETE'});
  i.sourceAuditRun.completed_batch_ids=['one','two'];
  i.sourceAuditRun.batch_outputs=Object.fromEntries(['one','two'].map(id=>[id,{audit_batch_id:id,findings:[],audit_proposals:[]}]));
  assert.equal(summary(i).source_checks.state,'COMPLETE_FOR_SELECTED_BATCHES');
  assert.equal(summary(i).retained_status.source_checks,'failed');
  assert.equal(summary(i).semantic_error_rate.rate,null);assert.equal(summary(i).complete_deal_evaluation,false);
});
test('foreign snapshots, unsupported completed units and duplicate batch IDs refuse',()=>{
  for(const change of [i=>i.snapshot.analysis_snapshot_id='other',i=>i.run.completed_source_unit_ids=['foreign'],
    i=>i.run.completed_source_unit_ids=['a','a'],i=>delete i.run.unit_results.a,
    i=>i.sourceAuditRun={base_analysis_snapshot_id:'other',batch_ids:[],completed_batch_ids:[]},
    i=>i.sourceAuditRun={base_analysis_snapshot_id:'snapshot',batch_ids:['x','x'],completed_batch_ids:[]}]){
    const i=fixture();change(i);assert.throws(()=>summary(i),/RETAINED_RUN_MEASUREMENT_INPUT_INVALID/);
  }
});
