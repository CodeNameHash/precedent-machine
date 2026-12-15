'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {createInitialRunReviewReader,isInitialRunReviewKey}=require('../lib/server/initial-run-review');
const {createInitialRunReviewHandler}=require('../lib/server/initial-run-review-route');
const {resolveOrdinaryAnalysisPage}=require('../lib/server/ordinary-analysis-page');
const env={NODE_ENV:'development',STORYLINES_REVIEWER_CREDENTIALS_JSON:JSON.stringify([
  {login:'ben',reviewer_id:'reviewer-ben',secret:'a-long-test-only-secret-for-review'}])};
const request=()=>({method:'GET',query:{evaluation:'kcs-cp-2021'},headers:{
  authorization:'Basic '+Buffer.from('ben:a-long-test-only-secret-for-review').toString('base64')}});
function response(){return {headers:{},statusCode:null,body:null,setHeader(k,v){this.headers[k]=v;},
  status(s){this.statusCode=s;return this;},json(b){this.body=b;return this;}};}

test('diagnostic route is authenticated, local-only, GET-only and rejects foreign selectors before opening files',async()=>{
  let reads=0;const factory=()=>({read:async input=>{reads++;return {input};}});
  for(const [change,expected,environment]of [
    [r=>{r.headers={};},401,env],[r=>{r.method='POST';},405,env],
    [r=>{r.query.evaluation='taleo-oracle-2012';},400,env],
    [r=>{r.query.evaluation='tiffany-lvmh-2019';},400,env],
    [r=>{r.query.directory='/tmp';},400,env],[r=>{r.query.analysis_snapshot_id='foreign';},400,env],
    [r=>{r.query.cursor='foreign';},400,env],[r=>{},404,{...env,VERCEL_ENV:'preview'}],
    [r=>{},404,{...env,VERCEL_ENV:'production'}]]) {
    const req=request(),res=response();change(req);await createInitialRunReviewHandler({env:environment,readerFactory:factory})(req,res);
    assert.equal(res.statusCode,expected);assert.equal(res.headers['Cache-Control'],'private, no-store, max-age=0');
    if(expected===401)assert.match(res.headers['WWW-Authenticate'],/^Basic realm="Deal Storylines review"/);
  }
  assert.equal(reads,0);
  const res=response();await createInitialRunReviewHandler({env,readerFactory:factory})(request(),res);
  assert.equal(res.statusCode,200);assert.equal(reads,1);
  const failed=response();await createInitialRunReviewHandler({env,readerFactory:()=>({read(){
    throw Error('canonical source changed at /private/path with secret');}})})(request(),failed);
  assert.equal(failed.statusCode,503);assert.deepEqual(failed.body,{error:'saved_initial_run_unavailable'});
});

test('reader refuses changed snapshot identity and does not open unlisted deals',async()=>{
  let opened=0;
  const reader=createInitialRunReviewReader({storeFactory:()=>{opened++;return {getSnapshot:()=>({analysis_snapshot_id:'foreign'})};},
    readerFactory(){throw Error('Must not open scope');}});
  await assert.rejects(reader.read({key:'taleo-oracle-2012'}));assert.equal(opened,0);
  await assert.rejects(reader.read({key:'kcs-cp-2021'}));assert.equal(opened,1);
  assert.equal(isInitialRunReviewKey('__proto__'),false);
});

test('evaluation page has no ordinary job mode and hosted view is explicitly unavailable',async()=>{
  const req=request();
  const local=await resolveOrdinaryAnalysisPage({req,res:response(),query:req.query,env},{allowJobLink:true});
  assert.deepEqual(local.props,{evaluationKey:'kcs-cp-2021',unavailable:null});
  const hosted=await resolveOrdinaryAnalysisPage({req,res:response(),query:req.query,env:{...env,VERCEL_ENV:'preview'}},{allowJobLink:true});
  assert.match(hosted.props.unavailable,/local development machine/);
  assert.deepEqual(await resolveOrdinaryAnalysisPage({req,res:response(),query:{...req.query,job_id:'foreign'},env}),{notFound:true});
});

test('actual retained snapshots page separately, preserve terminal failures and reopen exact source without providers',{
  skip:!fs.existsSync(path.resolve('.extract-runs/kcs-cp-2021-source-evaluation-aDsnJ7/analysis'))
},async()=>{
  const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
  let openedStores=0;
  const reader=createInitialRunReviewReader({storeFactory:options=>{
    assert.equal(options.readOnly,true);openedStores++;
    const store=createFilePhase1AStore(options);
    return {getSnapshot:store.getSnapshot,getRun:store.getRun,listModelRuns:store.listModelRuns};
  }});let foreignCursor,foreignEvidence;
  for(const [key,processed,total,status]of [['kcs-cp-2021',81,183,'FAILED'],['qts-blackstone-2021-proxy',68,74,'FAILED'],
    ['inphi-marvell-2020',76,76,'RECOVERY_REQUIRED']]) {
    const first=await reader.read({key});assert.equal(first.evaluation.terminal_status,status);
    assert.equal(first.evaluation.processed_source_units,processed);assert.equal(first.evaluation.total_source_units,total);
    assert.equal(first.evaluation.complete_deal_result,false);assert.equal(first.evaluation.unseen_deal_hold,'UNCHANGED');
    assert.equal(first.evaluation.independent_lawyer_inventory,'NOT_COMPLETED');
    const summary=first.evaluation.measurement_summary;
    assert.equal(summary.schema,'retained-run-measurement-summary/1');
    assert.equal(summary.analysis_snapshot_id,first.page.result.analysis_snapshot_id);
    assert.deepEqual(summary.extraction,{stage:'SOURCE_UNIT_EXTRACTION',completed:processed,total});
    assert.equal(summary.quotation_checks.total_candidates,{'kcs-cp-2021':441,'qts-blackstone-2021-proxy':263,'inphi-marvell-2020':342}[key]);
    assert.equal(summary.quotation_checks.non_matches,0);
    assert.equal(summary.semantic_error_rate.rate,null);assert.equal(summary.linkage_error_rate.rate,null);
    assert.equal(summary.costs.dollar_cost,null);assert.equal(summary.costs.lawyer_review_time_ms,null);
    assert.equal(summary.complete_deal_evaluation,false);assert.equal(summary.historical_metrics_changed,false);
    assert.equal(summary.source_checks.total,key==='inphi-marvell-2020'?15:null);
    assert.equal(summary.source_checks.completed,key==='inphi-marvell-2020'?0:null);
    const m=first.evaluation.measurements;
    const expected={
      'kcs-cp-2021':[82,3523505,653312,137735,5817,4823799,9757708],
      'qts-blackstone-2021-proxy':[69,2823899,543232,90391,3526,3210650,4696598],
      'inphi-marvell-2020':[84,3617318,675456,123446,6321,4446059,7154770]
    }[key];
    assert.deepEqual([m.received_calls,m.input_tokens,m.cached_input_tokens,m.output_tokens,m.reasoning_output_tokens,
      m.completed_call_time_ms,m.recorded_analysis_elapsed_ms],expected);
    assert.equal(m.dollar_cost,null);assert.equal(m.lawyer_review_time_ms,null);
    assert.deepEqual(m.source_checks,key==='inphi-marvell-2020'
      ?{completed_batches:0,total_batches:15,state:'INCOMPLETE'}
      :{completed_batches:0,total_batches:null,state:'NOT_STARTED'});
    assert.equal(m.unreceived_attempts,key==='inphi-marvell-2020'?1:0);
    require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_o,k)=>k});};
    const panel=require('react-dom/server').renderToStaticMarkup(require('react').createElement(
      require('../components/storylines/InitialRunReview').RunMeasurements,{measurements:m}));
    assert.match(panel,/Unknown. Not reported/);assert.match(panel,/Neither is the time for a completed deal review/);
    assert.match(panel,/Cached input tokens are included in input tokens/);
    assert.deepEqual(first.page.result.facts,[]);
    const evidenceId=first.page.result.evidence_span_ids[0],evidence=await reader.read({key,evidence_span_id:evidenceId});
    assert.equal(evidence.evidence.evidence_span_id,evidenceId);assert(evidence.evidence.context_text.includes(evidence.evidence.quotation));
    const next=await reader.read({key,cursor:first.page.result.next_cursor});
    assert.equal(next.page.result.start_ordinal,first.page.result.proposals.length);
    assert.deepEqual(next.evaluation,first.evaluation);
    assert.equal(next.page.result.page_set_id,first.page.result.page_set_id);
    assert.doesNotMatch(JSON.stringify(first),/"(?:model_runs|raw_response|stdout|stderr|reviewer_id|directory)"/);
    if(foreignCursor){await assert.rejects(reader.read({key,cursor:foreignCursor}));await assert.rejects(reader.read({key,evidence_span_id:foreignEvidence}));}
    foreignCursor=first.page.result.next_cursor;foreignEvidence=evidenceId;
  }
  assert(openedStores>=9);
});

test('changed run measurements are rejected even when the snapshot is unchanged',{
  skip:!fs.existsSync(path.resolve('.extract-runs/kcs-cp-2021-source-evaluation-aDsnJ7/analysis'))
},async()=>{
  const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
  const reader=createInitialRunReviewReader({storeFactory:options=>{
    const store=createFilePhase1AStore(options);
    return {...store,getRun:id=>{const run=structuredClone(store.getRun(id));run.metrics.analysis_processing_elapsed_ms++;return run;}};
  }});
  await assert.rejects(reader.read({key:'kcs-cp-2021'}),/INITIAL_RUN_REVIEW_UNAVAILABLE/);
});

test('diagnostic UI preserves incomplete labels and refuses mixed page identities',async()=>{
  require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_o,key)=>key});};
  const {checkResponse,InitialRunReviewContent,InitialRunReview}=require('../components/storylines/InitialRunReview');
  const markup=require('react-dom/server').renderToStaticMarkup(require('react').createElement(InitialRunReview,{evaluationKey:'kcs-cp-2021'}));
  assert.match(markup,/<section aria-label="Initial-run diagnostic review"/);
  assert.doesNotMatch(markup,/<main/);
  const body={evaluation:{key:'test',label:'Test deal',review_mode:'READ_ONLY_INITIAL_RUN',complete_deal_result:false,
    unseen_deal_hold:'UNCHANGED',source_check_status:'INCOMPLETE',independent_lawyer_inventory:'NOT_COMPLETED',
    terminal_status:'FAILED',processed_source_units:1,total_source_units:4},page:{result:{
    scope_kind:'ANALYSIS_RUN',schema:'storylines-ordinary-analysis-draft-page/1.0.0',proposals:[],facts:[],release:null,
    candidate_ids:[],start_ordinal:0,total_proposals:0,page_set_id:'one',analysis_snapshot_id:'snapshot',read_scope:{analysis_run_id:'run'}}}};
  assert.equal(checkResponse(body,'test'),body);
  assert.throws(()=>checkResponse(body,'wrong'));
  assert.throws(()=>checkResponse(body,'test',{...body.page.result,page_set_id:'different'}));
  const tree=InitialRunReviewContent({body});
  assert(JSON.stringify(tree).includes('not a completed deal result'));
  assert(JSON.stringify(tree).includes('Taleo and Tiffany remain on hold'));
  assert.equal(tree.props.children.at(-1).props.selectedReview,null);
});
