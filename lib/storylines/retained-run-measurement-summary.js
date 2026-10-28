'use strict';
const {contentId}=require('./phase0-analysis');
const fail=()=>{throw Error('RETAINED_RUN_MEASUREMENT_INPUT_INVALID');};
function unique(values){return Array.isArray(values)&&values.every(v=>typeof v==='string'&&v.length>0)&&new Set(values).size===values.length;}
function retainedRunMeasurementSummary({run,snapshot,sourceAuditRun=null}){
  if(typeof run?.analysis_run_id!=='string'||!run.analysis_run_id.trim()
    ||typeof run.analysis_snapshot_id!=='string'||!run.analysis_snapshot_id.trim()
    ||snapshot?.analysis_run_id!==run.analysis_run_id
    ||snapshot.analysis_snapshot_id!==run.analysis_snapshot_id||!Array.isArray(snapshot.source_units)
    ||!unique(run.completed_source_unit_ids)||!run.unit_results||typeof run.unit_results!=='object'||Array.isArray(run.unit_results)
    ||!Array.isArray(snapshot.candidates)||!unique(snapshot.candidates.map(c=>c?.candidate_id)))fail();
  const sourceIds=snapshot.source_units.map(s=>s.source_unit_id);
  if(!unique(sourceIds)||run.completed_source_unit_ids.some(id=>!sourceIds.includes(id))
    ||Object.keys(run.unit_results).length!==run.completed_source_unit_ids.length
    ||Object.keys(run.unit_results).some(id=>!run.completed_source_unit_ids.includes(id)))fail();
  const snapshotCandidates=new Map(snapshot.candidates.map(c=>[c.candidate_id,c])),seen=new Set();
  const candidates=[];
  for(const id of run.completed_source_unit_ids){
    const result=run.unit_results[id];
    if(!result||!Array.isArray(result.candidates))fail();
    for(const candidate of result.candidates){
      const saved=snapshotCandidates.get(candidate?.candidate_id);
      if(!saved||seen.has(candidate.candidate_id)||candidate.source_unit_id!==id||saved.source_unit_id!==id
        ||candidate.evidence?.source_unit_id!=null&&candidate.evidence.source_unit_id!==id
        ||saved.evidence?.source_unit_id!=null&&saved.evidence.source_unit_id!==id
        ||saved.evidence?.verification_state!==candidate.evidence?.verification_state)fail();
      if(candidate.evidence?.verification_state==='EXACT_UNIQUE_MATCH'&&candidate.evidence.source_unit_id!==id)fail();
      seen.add(candidate.candidate_id);
    }
    candidates.push(...result.candidates);
  }
  if(seen.size!==snapshotCandidates.size)fail();
  const states=candidates.map(c=>c.evidence?.verification_state);
  if(states.some(s=>s!=null&&!['EXACT_UNIQUE_MATCH','NO_MATCH','AMBIGUOUS_MATCH'].includes(s)))fail();
  const known=states.every(s=>typeof s==='string'&&s.length>0);
  const nonMatches=known?states.filter(s=>s!=='EXACT_UNIQUE_MATCH').length:null;
  let sourceChecks={stage:'SEMANTIC_SOURCE_CHECK_BATCHES',completed:null,total:null,state:'NOT_PROVIDED'};
  if(sourceAuditRun){
    if(sourceAuditRun.base_analysis_snapshot_id!==snapshot.analysis_snapshot_id
      ||sourceAuditRun.base_analysis_snapshot_digest!==contentId('candidate-source-audit-base-snapshot',snapshot)
      ||!unique(sourceAuditRun.batch_ids)||!unique(sourceAuditRun.completed_batch_ids)
      ||sourceAuditRun.completed_batch_ids.some(id=>!sourceAuditRun.batch_ids.includes(id))
      ||!sourceAuditRun.batch_outputs||Array.isArray(sourceAuditRun.batch_outputs)||typeof sourceAuditRun.batch_outputs!=='object'
      ||Object.keys(sourceAuditRun.batch_outputs).length!==sourceAuditRun.completed_batch_ids.length
      ||Object.keys(sourceAuditRun.batch_outputs).some(id=>!sourceAuditRun.completed_batch_ids.includes(id))
      ||sourceAuditRun.completed_batch_ids.some(id=>sourceAuditRun.batch_outputs[id]?.audit_batch_id!==id
        ||!Array.isArray(sourceAuditRun.batch_outputs[id].findings)||!Array.isArray(sourceAuditRun.batch_outputs[id].audit_proposals)))fail();
    const completed=sourceAuditRun.completed_batch_ids.length,total=sourceAuditRun.batch_ids.length;
    sourceChecks={stage:'SEMANTIC_SOURCE_CHECK_BATCHES',completed,total,
      state:total===0?'NO_BATCHES':completed===total?'COMPLETE_FOR_SELECTED_BATCHES':'INCOMPLETE'};
  }
  const cost=run.metrics?.model_cost_usd??null,basis=run.metrics?.model_cost_basis;
  if(cost!==null&&(typeof cost!=='number'||!Number.isFinite(cost)||cost<0)
    ||basis!=null&&(typeof basis!=='string'||!basis.trim())
    ||cost!==null&&/NOT_REPORTED|UNKNOWN/i.test(basis||''))fail();
  return {schema:'retained-run-measurement-summary/1',analysis_run_id:run.analysis_run_id,
    analysis_snapshot_id:snapshot.analysis_snapshot_id,
    extraction:{stage:'SOURCE_UNIT_EXTRACTION',completed:run.completed_source_unit_ids.length,total:sourceIds.length},
    quotation_checks:{stage:'EXACT_QUOTATION_LOCATION',non_matches:nonMatches,total_candidates:candidates.length,
      failure_rate:known&&candidates.length?nonMatches/candidates.length:null,
      state:!known?'INCOMPLETE':candidates.length?'MEASURED':'NO_CANDIDATES',
      limitation:'Exact quotation location does not establish field support, concept fit or completeness.'},
    source_checks:sourceChecks,
    semantic_error_rate:{stage:'INDEPENDENT_SOURCE_REVIEW',errors:null,reviewed_candidates:null,rate:null,state:'NOT_MEASURED'},
    linkage_error_rate:{stage:'LINKAGE_REVIEW',errors:null,reviewed_links:null,rate:null,state:'DENOMINATOR_NOT_RECORDED'},
    costs:{dollar_cost:cost,cost_basis:basis??(cost===null?'NOT_REPORTED':'RECORDED_METRIC'),
      lawyer_review_time_ms:null},
    retained_status:{extraction:run.status??null,source_checks:sourceAuditRun?.status??null},
    historical_metrics_changed:false,complete_deal_evaluation:false};
}
module.exports={retainedRunMeasurementSummary};
