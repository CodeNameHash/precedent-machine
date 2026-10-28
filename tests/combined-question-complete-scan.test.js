'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const api=require('../lib/server/combined-question-complete-scan');
function fixture(){
  const body={background_passages:[
    {passage_id:'p1',source_index:0,text:'Party 1 proposed $10 on June 1.'},
    {passage_id:'p2',source_index:1,text:'The Board discussed the June 1 proposal.'},
    {passage_id:'p3',source_index:2,text:'Party 1 raised its proposal to $11 on June 3.'}]};
  const index={...body,index_id:contentId('combined-search-index',body)};
  return {index,question:'How many distinct Party 1 proposals are disclosed? List all of them.',
    unit_definition:'Each initial or revised Party 1 offer; repeated reports and discussions of the same offer count once.'};
}
function scan(request){return {request_id:request.request_id,unit_definition:request.questions[0].unit_definition,
  examined:request.passages.map((p,i)=>({passage_id:p.passage_id,item_keys:[i===2?'revised':'initial'],reason:'Describes this offer.'})),
  items:[{key:'initial',label:'June 1: $10',citations:request.passages.slice(0,2).map(p=>({passage_id:p.passage_id,quotation:p.text}))},
    {key:'revised',label:'June 3: $11',citations:[{passage_id:'p3',quotation:request.passages[2].text}]}],ambiguities:[]};}
function audit(request){return {request_id:request.request_id,examined_passage_ids:request.passages.map(p=>p.passage_id),
  missing_items:[],unsupported_item_keys:[],duplicate_groups:[],ambiguities:[]};}
test('complete review counts distinct offers, not repeated mentions or top matches',async()=>{
  const input=fixture(),calls=[];
  const answer=await api.answerCompleteBackgroundQuestion({...input,generate:async({stage,request})=>{
    calls.push(stage);assert.equal(request.passages.length,3);return stage==='COMPLETE_SCAN'?scan(request):audit(request);
  }});
  assert.deepEqual(calls,['COMPLETE_SCAN','COMPLETE_AUDIT']);assert.equal(answer.total,2);
  assert.equal(answer.scope,'SUPPLIED_BACKGROUND_ONLY');assert.equal(answer.fact_acceptance,false);
  assert.equal(answer.human_review,'NOT_REVIEWED');assert.equal(answer.items.length,2);
});
test('omitted, duplicate, reordered or foreign passage coverage cannot yield a count',async()=>{
  for(const change of [o=>o.examined.pop(),o=>{o.examined[1]=o.examined[0];},o=>o.examined.reverse(),
    o=>{o.examined[1].passage_id='foreign';},o=>{o.items[0].citations[0].quotation='Invented';},
    o=>{o.examined[0].item_keys=['unknown'];},o=>{o.request_id='stale';},o=>{o.total=2;}]){
    let calls=0;
    await assert.rejects(api.answerCompleteBackgroundQuestion({...fixture(),generate:async({request})=>{
      calls++;const output=scan(request);change(output);return output;
    }}));assert.equal(calls,1);
  }
});
test('missing items, duplicates, unsupported inclusions or either review ambiguity withhold every total',async()=>{
  for(const issue of ['scan','missing_items','unsupported_item_keys','duplicate_groups','ambiguities']){
    const result=await api.answerCompleteBackgroundQuestion({...fixture(),generate:async({stage,request})=>{
      if(stage==='COMPLETE_SCAN'){const output=scan(request);if(issue==='scan')output.ambiguities=['Unclear proposal identity.'];return output;}
      const output=audit(request);
      if(issue==='missing_items')output.missing_items=['Another offer in p3'];
      if(issue==='unsupported_item_keys')output.unsupported_item_keys=['revised'];
      if(issue==='duplicate_groups')output.duplicate_groups=[['initial','revised']];
      if(issue==='ambiguities')output.ambiguities=['Revised versus repeated offer is unclear.'];
      return output;
    }});
    assert.equal(result.total,null);assert.equal(result.status,'UNRESOLVED');assert.deepEqual(result.items,[]);
  }
});
test('audit must cover the exact complete source and exact proposed inventory',async()=>{
  for(const change of [o=>o.examined_passage_ids.pop(),o=>o.examined_passage_ids.reverse(),o=>{o.request_id='other-definition';}]){
    await assert.rejects(api.answerCompleteBackgroundQuestion({...fixture(),generate:async({stage,request})=>{
      if(stage==='COMPLETE_SCAN')return scan(request);const output=audit(request);change(output);return output;
    }}));
  }
  const input=fixture(),before=api.prepareCompleteScan(input);input.index.background_passages[0].text+=' changed';
  assert.throws(()=>api.prepareCompleteScan(input),/Search index changed/);
  const changed=fixture();changed.unit_definition='Each mention counts separately.';
  assert.notEqual(api.prepareCompleteScan(changed).request_id,before.request_id);
});
test('input limit stops without truncation, fallback or a provider call',async()=>{
  const input=fixture();input.index.background_passages[0].text='x'.repeat(500001);
  const {index_id,...body}=input.index;input.index.index_id=contentId('combined-search-index',body);
  let calls=0;
  await assert.rejects(api.answerCompleteBackgroundQuestion({...input,generate:async()=>{calls++;}}),/input limit/);
  assert.equal(calls,0);
});
test('zero requires two complete examinations, not an empty shortlist',async()=>{
  const calls=[],input=fixture();
  input.index.background_passages.forEach((row,i)=>{row.text=['The company was incorporated.','It appointed a new director.','It opened an office.'][i];});
  const {index_id,...body}=input.index;input.index.index_id=contentId('combined-search-index',body);
  const result=await api.answerCompleteBackgroundQuestion({...input,generate:async({stage,request})=>{
    calls.push(stage);
    if(stage==='COMPLETE_AUDIT')return audit(request);
    return {request_id:request.request_id,unit_definition:request.questions[0].unit_definition,
      examined:request.passages.map(row=>({passage_id:row.passage_id,item_keys:[],reason:'Synthetic no-match case.'})),items:[],ambiguities:[]};
  }});
  assert.deepEqual(calls,['COMPLETE_SCAN','COMPLETE_AUDIT']);assert.equal(result.total,0);
  assert.equal(result.examined_passage_ids.length,3);
});
