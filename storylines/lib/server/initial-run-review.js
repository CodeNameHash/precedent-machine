'use strict';

const path=require('node:path');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {createFilePhase1AStore}=require('../storylines/phase1a-store');
const {createSavedStorylineReadScopeReader}=require('./storyline-read-scope');
const {selectOrdinaryAnalysisDraftPage}=require('./ordinary-analysis-draft-pages');
const {retainedRunMeasurementSummary}=require('../storylines/retained-run-measurement-summary');

const ENTRIES=Object.freeze({
  'kcs-cp-2021':Object.freeze({label:'Kansas City Southern / Canadian Pacific (2021)',
    directory:'kcs-cp-2021-source-evaluation-aDsnJ7',
    analysis_run_id:'analysis-run:33c9c7ad9aa713312ed9c0e67c727926766b2cb8e5ec30ac64ee5aad5b4e6440',
    analysis_snapshot_id:'analysis-snapshot:8c925fb7dcc108e2646b298f1e51e76244d4668e1ffd89ac7d7e62edc9d2d2e7',
    terminal_status:'FAILED',failure:'CONTEXT_FIELD_SUPPORT_INVALID',processed:81,total:183,snapshot_status:'partial',
    run_hash:'100456c94060694d9b7b785c5e88a4f2da22586295c0a45c19dda97bd1b5d2f2',
    models_hash:'568a01a459649c4d6ec6dfe67c433b63c0fb16495e4d49ef362793fbd295cf16',
    journals_hash:'23912b5d0ba194eb243f254afd17ec22666edd6a1c09d33416058adbf70770d1'}),
  'qts-blackstone-2021-proxy':Object.freeze({label:'QTS / Blackstone (2021), proxy only',
    directory:'qts-blackstone-2021-evaluation-first-pass-source-v1/prepared-two-run-v1/prior-source',
    analysis_run_id:'analysis-run:66cdbcc5ab4068a707d984ffec4b7c98d5671715eabf6debf30c28b5e3da2cde',
    analysis_snapshot_id:'analysis-snapshot:8cb4d167f1cd2927409698c71f0241077f5781c1f4e71cf12d659a05c9ff06c7',
    terminal_status:'FAILED',failure:'CONTEXT_FIELD_SUPPORT_INVALID',processed:68,total:74,snapshot_status:'partial',
    run_hash:'49f9752c5be4effb4d346ebf84240ec2af8f041be12fcfd4b4e88983adc56b9b',
    models_hash:'7d69d786703e3c64d1814b247e66ffed6380547f2c350e58e1ebad630849fa8d',
    journals_hash:'d8473fb701429f0ac67bb3ec8f8a56d51b4aac0f0855f02e99dcbd2682aa9190'}),
  'inphi-marvell-2020':Object.freeze({label:'Inphi / Marvell (2020)',
    directory:'inphi-marvell-2020-source-evaluation-yxLSxI',
    analysis_run_id:'analysis-run:f510d2da25eb9e7915d817a2ae464800d30c48e40274194ba265e420439d9a17',
    analysis_snapshot_id:'analysis-snapshot:8136e3cb61d04b98da35ff86b32906c8b6694953b9bd8ee1fccba79bc2cf51c2',
    terminal_status:'RECOVERY_REQUIRED',failure:'SOURCE_CHECK_RESPONSE_NOT_RECEIVED',processed:76,total:76,snapshot_status:'completed',
    run_hash:'2007c93a6d0a231ae2ccce419f9fd5ee78efa0c896bf8b40d64b3814c1170ebf',
    models_hash:'5bf565cef58313db8ed802d5eb994415b74da69df441fd13dd06ca6c40e0ddc5',
    journals_hash:'25787bd8acdf53a9a00a736f54fc1ac243663aea5bd8c8d146330e46fc3e9572',
    audit_hash:'db4852ecdd0209194bfd1d2a4b51717870379fadaede5068ccfeeac7f6743084'})
});
function fail(){throw Error('INITIAL_RUN_REVIEW_UNAVAILABLE');}
function isInitialRunReviewKey(key){return typeof key==='string'&&Object.hasOwn(ENTRIES,key);}
const hash=value=>createHash('sha256').update(value).digest('hex');
const hashObject=value=>hash(JSON.stringify(value));
function readMeasurements(entry,directory,store,snapshot) {
  const run=store.getRun(entry.analysis_run_id),models=store.listModelRuns(entry.analysis_run_id)
    .sort((a,b)=>a.model_run_id.localeCompare(b.model_run_id));
  if(hashObject(run)!==entry.run_hash||run.analysis_snapshot_id!==entry.analysis_snapshot_id
    ||hashObject(models.map(row=>({id:row.model_run_id,sha256:hashObject(row)})))!==entry.models_hash)fail();
  const journalDirectory=path.join(directory,'cli-responses');
  const files=fs.readdirSync(journalDirectory).filter(name=>name.endsWith('.json')).sort()
    .map(name=>({name,bytes:fs.readFileSync(path.join(journalDirectory,name))}));
  if(hashObject(files.map(row=>({name:row.name,sha256:hash(row.bytes)})))!==entry.journals_hash)fail();
  const journals=files.map(row=>JSON.parse(row.bytes)),received=journals.filter(row=>row.state==='RECEIVED');
  const completed=models.filter(row=>row.status==='COMPLETED');
  if(completed.length!==received.length)fail();
  const tokens={input_tokens:0,cached_input_tokens:0,output_tokens:0,reasoning_output_tokens:0};
  for(const journal of received) {
    const turns=journal.response.stdout.trim().split('\n').map(line=>JSON.parse(line)).filter(row=>row.type==='turn.completed');
    if(turns.length!==1)fail();
    for(const key of Object.keys(tokens)) {
      const value=turns[0].usage?.[key];if(!Number.isSafeInteger(value)||value<0)fail();tokens[key]+=value;
    }
  }
  let sourceChecks={completed_batches:0,total_batches:null,state:'NOT_STARTED'};
  let sourceAuditRun=null;
  const auditFile=path.join(directory,'analysis','candidate-source-audit.json');
  if(entry.audit_hash) {
    const bytes=fs.readFileSync(auditFile);if(hash(bytes)!==entry.audit_hash)fail();
    const audits=Object.values(JSON.parse(bytes).runs);if(audits.length!==1||audits[0].base_analysis_snapshot_id!==entry.analysis_snapshot_id)fail();
    sourceAuditRun=audits[0];
    sourceChecks={completed_batches:audits[0].completed_batch_ids.length,total_batches:audits[0].batch_ids.length,state:'INCOMPLETE'};
  }else if(fs.existsSync(auditFile))fail();
  return {measurement_summary:retainedRunMeasurementSummary({run,snapshot,sourceAuditRun}),
    measurements:{...tokens,received_calls:received.length,unreceived_attempts:journals.length-received.length,
    completed_call_time_ms:completed.reduce((sum,row)=>sum+row.elapsed_ms,0),
    recorded_analysis_elapsed_ms:run.metrics.analysis_processing_elapsed_ms,
    dollar_cost:null,dollar_cost_basis:'NOT_REPORTED_BY_CLI',lawyer_review_time_ms:null,
    independent_inventory:'NOT_COMPLETED',source_checks:sourceChecks,
    evidence_hashes:{run:entry.run_hash,models:entry.models_hash,journals:entry.journals_hash,audit:entry.audit_hash||null}}};
}
function createInitialRunReviewReader({directory=require('../root').storylinesRoot(),storeFactory=createFilePhase1AStore,
  readerFactory=createSavedStorylineReadScopeReader}={}) {
  if(!path.isAbsolute(directory))fail();
  async function read({key,cursor=null,evidence_span_id=null}) {
    if(!isInitialRunReviewKey(key)||cursor!==null&&evidence_span_id!==null)fail();
    const entry=ENTRIES[key],sourceDirectory=path.join(directory,'.extract-runs',entry.directory);
    const store=storeFactory({directory:path.join(sourceDirectory,'analysis'),readOnly:true});
    const snapshot=await store.getSnapshot(entry.analysis_snapshot_id);
    if(!snapshot||snapshot.analysis_run_id!==entry.analysis_run_id||snapshot.analysis_snapshot_id!==entry.analysis_snapshot_id
      ||snapshot.status!==entry.snapshot_status||snapshot.source_units?.length!==entry.total)fail();
    const scope={analysis_run_id:entry.analysis_run_id};
    const reader=readerFactory({directory:sourceDirectory,
      pinnedSnapshot:{...scope,analysis_snapshot_id:entry.analysis_snapshot_id},
      reviewStore:{readByStorylineReleaseId(){fail();}}});
    const result=await reader.read(scope);
    if(result.analysis_snapshot_id!==entry.analysis_snapshot_id||result.scope_kind!=='ANALYSIS_RUN'
      ||result.read_scope?.analysis_run_id!==entry.analysis_run_id
      ||result.execution_coverage?.processed_source_unit_ids?.length!==entry.processed)fail();
    const evaluation={key,label:entry.label,terminal_status:entry.terminal_status,failure:entry.failure,
      processed_source_units:entry.processed,total_source_units:entry.total,
      source_check_status:'INCOMPLETE',independent_lawyer_inventory:'NOT_COMPLETED',
      review_mode:'READ_ONLY_INITIAL_RUN',complete_deal_result:false,unseen_deal_hold:'UNCHANGED',
      ...readMeasurements(entry,sourceDirectory,store,snapshot)};
    if(evidence_span_id!==null) {
      if(!result.evidence_span_ids.includes(evidence_span_id))fail();
      return {evaluation,evidence:await reader.readEvidence(scope,evidence_span_id)};
    }
    return {evaluation,page:selectOrdinaryAnalysisDraftPage({result},cursor)};
  }
  return Object.freeze({read});
}
module.exports={createInitialRunReviewReader,isInitialRunReviewKey};
