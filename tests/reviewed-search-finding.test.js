'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {loadReviewedSearchFinding}=require('../lib/client/reviewed-search-finding');
const {ReviewedSearchFinding}=require('../components/storylines/ReviewedSearchFinding');
const saved=require('../.extract-runs/secureworks-reviewed-search-20261017.json');
const entry=require('../lib/server/ordinary-analysis-search-runtime').CATALOGUE.find(row=>row.scope_key==='secureworks-sophos-reviewed');
const scope={scope_key:entry.scope_key,label:entry.label,lane:entry.lane,result_locator:{transaction_id:entry.transaction_id,
  ordinary_analysis_job_id:entry.ordinary_analysis_job_id,storyline_release_id:entry.storyline_release_id}};
function fetcher(body=saved,status=200,calls=[]){return async(url,options)=>{calls.push({url,options});return {status,ok:status===200,json:async()=>structuredClone(body)};};}
test('actual reviewed SecureWorks absence remains separate from zero positive facts and retains all examined units',async()=>{
  const calls=[],result=await loadReviewedSearchFinding({scope,fetcher:fetcher(saved,200,calls)});
  assert.equal(saved.result.facts.length,0);assert.equal(result.state,'SAVED_FINDING');
  assert.deepEqual(result.finding.source_scope.examined_source_unit_ids,saved.result.negative_disclosures[0].source_scope.examined_source_unit_ids);
  assert.equal(new Set(result.finding.source_scope.examined_source_unit_ids).size,121);
  assert.equal(result.finding.source_scope.whole_filing_complete,false);assert.equal(result.finding.review_state,'ACCEPTED');
  const url=new URL(calls[0].url,'https://private.example');
  assert.equal(url.pathname,'/api/storylines/analysis-result');assert.equal(url.searchParams.get('storyline_release_id'),entry.storyline_release_id);
  assert.equal(url.searchParams.get('job_id'),entry.ordinary_analysis_job_id);assert.equal(calls.length,1);assert(!calls[0].options.method);
  assert.match(result.href,/storyline_release_id=storyline-release%3A93c1bdff/);
});
test('wrong release, transaction, missing acceptance and authentication cannot yield an absence finding',async()=>{
  for(const mutate of [b=>{b.result.read_scope.storyline_release_id='storyline-release:'+'a'.repeat(64);},
    b=>{b.result.transaction_id='different';},b=>{b.result.negative_disclosures[0].review_state='PROPOSED';},
    b=>{b.result.trust.negative_disclosure_confirmation_ids=[];},b=>{b.result.negative_disclosures[0].source_scope.whole_filing_complete=true;}]){
    const body=structuredClone(saved);mutate(body);await assert.rejects(loadReviewedSearchFinding({scope,fetcher:fetcher(body)}));
  }
  await assert.rejects(loadReviewedSearchFinding({scope,fetcher:fetcher({},401)}));
  await assert.rejects(loadReviewedSearchFinding({scope:{...scope,lane:'DRAFT'},fetcher:()=>{throw Error('Must not load');}}));
});
test('reviewed finding is requested explicitly and discarded after unmount',async()=>{
  const original={useState:React.useState,useRef:React.useRef,useEffect:React.useEffect};
  let state={status:'IDLE'},cleanup,resolve;const ref={current:0};
  React.useState=()=>[state,value=>{state=value;}];React.useRef=()=>ref;React.useEffect=callback=>{cleanup=callback();};
  try{
    const delayed=()=>new Promise(done=>{resolve=()=>done({status:200,ok:true,json:async()=>structuredClone(saved)});});
    const tree=ReviewedSearchFinding({scope,fetcher:delayed});assert.equal(resolve,undefined);
    const button=tree.props.children.find(row=>row?.type==='button');const pending=button.props.onClick();
    cleanup();resolve();await pending;assert.equal(state.status,'LOADING');
    const loaded=await loadReviewedSearchFinding({scope,fetcher:fetcher()});state={status:'READY',result:loaded};
    const html=renderToStaticMarkup(ReviewedSearchFinding({scope,fetcher:fetcher()}));
    assert.match(html,/121/);assert.match(html,/does not establish that no arrangement existed/);
    assert.match(html,/does not cover the whole filing/);assert.match(html,/Open reviewed deal/);
  }finally{Object.assign(React,original);}
});
