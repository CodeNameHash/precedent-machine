'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRegisteredMeaningAnswerRuntime,createRegisteredMeaningAnswerHandler}=require('../lib/server/registered-combined-meaning-answer');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedSearchMeaningRequest,partitionCombinedSearchMeaning}=require('../lib/server/combined-search-meaning');
function fixture(){
  const ids=['occurrence:'+ '1'.repeat(64),'occurrence:'+'2'.repeat(64)];
  const source=['The Board found the proposal insufficient unless improved.','Party 1 proposed cash.','The competing proposal was worth more.'];
  const passages=source.map((text,i)=>({source_index:i,source_unit_id:'unit'+i,document_id:'doc',start_byte:i*1000,end_byte:i*1000+Buffer.byteLength(text),text}));
  const record=(id,concept,value,i,owner)=>({record_ref:{record_id:id,concept_id:concept,record_kind:'DRAFT_PROPOSAL',occurrence_id:owner||ids[0],selected_revision_id:'revision'+id},value,
    held_fields:[],coded_search_eligible:true,source:[{evidence_span_id:'evidence'+id,source_unit_id:'unit'+i,document_id:'doc',start_byte:passages[i].start_byte,end_byte:passages[i].end_byte,quotation:source[i]}],owner_event_id:owner,context_event_ids:[],explicit_dates:[],party_values:[],literal_text:JSON.stringify(value)});
  const records=[record('decision','governance.decision',{decision_body:'Board',decision_action:'Insufficient',conditions:['Unless improved.']},0,ids[0]),
    record('bid','bid.proposal',{bidder:'Party 1'},1,ids[1]),record('context','negotiation.event',{position_owner:'Metsera',disclosed_position:source[2]},2,null)];
  const original_index={schema:'storylines-combined-search-index/1.0.0',fact_account_id:'facts',source_account_id:'sources',event_account_id:'events',semantic_review_id:null,records,
    events:ids.map((event_id,i)=>({event_id,anchor:{record_ref:records[i].record_ref},members:[records[i]],context:i===0?[records[1],records[2]]:[],claims:[]})),excluded_record_refs:[],background_passages:passages};
  seal(original_index);
  const meaning_request=buildCombinedSearchMeaningRequest({index:original_index});
  const c=(text,id,i)=>({text,record_ids:[id],source_indices:[i]});
  const finding={id:'m001',event_id:ids[0],kind:'CONDITIONAL_REJECTION',decision:c('The Board found the proposal insufficient.','decision',0),proposal:{record_ids:['bid'],bidder:'Party 1',label:'Cash proposal',source_indices:[1]},
    reasons_state:'DISCLOSED',reasons:[c(source[2],'context',2)],conditions:[c('Unless improved.','decision',0)],related_communications:[],source_indices:[0,1,2],source_quotes:source.map((quotation,source_index)=>({quotation,source_index})),uncertainty:[]};
  const partition_output={schema:'combined-search-meaning-result/1',question:meaning_request.question,status:'FOUND',findings:[finding],event_checks:meaning_request.events.map(e=>({event_id:e.event_id,state:e.event_id===ids[0]?'FINDING':'NO_FINDING',finding_ids:e.event_id===ids[0]?['m001']:[],reason:'Review metadata only'})),limitations:[],source_examination:'MODEL_REPORTED_ONLY',fact_acceptance:false,human_review:'NOT_REVIEWED'};
  const checked_result=partitionCombinedSearchMeaning(partition_output,meaning_request,{decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'}).supported_result;
  const input={original_index,meaning_request,checked_result,partition_output,source_check:{method:'AGENT_SOURCE_CHECK',request_id:meaning_request.request_id,output_id:contentId('combined-search-meaning-output',checked_result.output),finding_ids:['m001'],audit_sha256:['b'.repeat(64)],human_review:false,fact_acceptance:false}};
  const selection={selection_kind:'COMBINED_READING',registration_key:'test',transaction_id:'c'.repeat(64),reading_revision:'a'.repeat(64)};
  const binding={...selection,registration_id:'registered',binding_id:'bound',preview_id:'preview',fact_account_id:'facts',source_account_id:'sources',event_account_id:'events',event_ids:ids};
  const current={binding,prepared:{index:structuredClone(original_index)},preview:{sourceMode:'shared',previewId:'preview',revision:selection.reading_revision,factAccountId:'facts',sourceAccountId:'sources',eventAccountId:'events',draft:{events:ids.map(id=>({id}))}}};
  return {input,current,selection,query:{example:'board-proposal-reasons',index:original_index.index_id}};
}
function seal(index){delete index.index_id;index.index_id=contentId('combined-search-index',index);}
test('saved example serves exact conditions, full sources and registered owner/context links without a model provider',async()=>{
  const f=fixture(),runtime=createRegisteredMeaningAnswerRuntime({loadSelection:()=>f.current,loadInputs:()=>f.input});
  const answer=await runtime.answer(f.selection,f.query);
  assert.equal(answer.findings[0].conditions[0].text,'Unless improved.');
  assert.equal(answer.findings[0].source_passages[2].text,'The competing proposal was worth more.');
  assert.equal(answer.findings[0].reasons[0].owning_events.length,0);
  const href=answer.findings[0].reasons[0].context_events[0].href;
  assert.match(href,/^\/storylines\/deals\//);assert(href.includes('reading_revision='+f.selection.reading_revision));
  assert.equal(answer.delivery.provider_calls,0);assert.equal(answer.scope.complete_source_examination,false);
  assert.equal(answer.lineage.original_request_id,f.input.meaning_request.request_id);
  assert(!JSON.stringify(answer).includes('Review metadata only'));
});
test('changed evidence, selected versions, held context and ownership refuse reuse, while proof-only changes preserve original bindings',async()=>{
  for(const mutate of [x=>{x.records[0].record_ref.selected_revision_id='later';},x=>{x.records[0].source[0].quotation='Changed';},
    x=>{x.records[2].held_fields=[{field:'disclosed_position'}];},x=>{x.records[0].owner_event_id=x.events[1].event_id;}]){
    const f=fixture();mutate(f.current.prepared.index);seal(f.current.prepared.index);f.query.index=f.current.prepared.index.index_id;
    await assert.rejects(createRegisteredMeaningAnswerRuntime({loadSelection:()=>f.current,loadInputs:()=>f.input}).answer(f.selection,f.query),/DEPENDENCIES_CHANGED/);
  }
  const f=fixture();f.current.prepared.index.event_account_id='proof-added';f.current.prepared.index.events[0].claims.push({text:'New join proof'});
  f.current.binding.event_account_id='proof-added';f.current.preview.eventAccountId='proof-added';seal(f.current.prepared.index);f.query.index=f.current.prepared.index.index_id;
  const result=await createRegisteredMeaningAnswerRuntime({loadSelection:()=>f.current,loadInputs:()=>f.input}).answer(f.selection,f.query);
  assert.equal(result.lineage.reuse,'EXPLICIT_DEPENDENCY_CHECKED_REUSE');
  assert.equal(result.lineage.original_bindings.index_id,f.input.original_index.index_id);
  assert.equal(result.lineage.current_index_id,f.query.index);
});
test('mixed reading revision, preview identity and requested index refuse the saved answer',async()=>{
  for(const mutate of [x=>{x.current.preview.revision='d'.repeat(64);},x=>{x.current.binding.reading_revision='d'.repeat(64);},
    x=>{x.current.preview.previewId='other';},x=>{x.query.index='other';}]){
    const f=fixture();mutate(f);
    await assert.rejects(createRegisteredMeaningAnswerRuntime({loadSelection:()=>f.current,loadInputs:()=>f.input}).answer(f.selection,f.query),/SELECTION_MISMATCH|INDEX_CHANGED/);
  }
});
test('the visible answer retains conditions and context sources without exposing review metadata',async()=>{
  const f=fixture(),answer=await createRegisteredMeaningAnswerRuntime({loadSelection:()=>f.current,loadInputs:()=>f.input}).answer(f.selection,f.query);
  const {SavedMeaningAnswerResult,validateSavedAnswer}=require('../components/storylines/SavedMeaningAnswer');
  const metadata={indexId:f.query.index,readingRevision:f.selection.reading_revision,requestContext:f.selection};
  assert.equal(validateSavedAnswer(answer,metadata),answer);
  assert.throws(()=>validateSavedAnswer(answer,{...metadata,readingRevision:'other'}),/does not match/);
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(SavedMeaningAnswerResult,{answer,styles:{}}));
  assert.match(html,/Unless improved/);assert.match(html,/competing proposal was worth more/);
  assert.match(html,/Open event using this context/);assert.match(html,/Full cited Background passages/);
  assert.match(html,/this is not an exhaustive search/);assert(!html.includes('Review metadata only'));
  assert.equal(html.split('Saved answer to this question.').length-1,1);
  assert(!html.includes('promoted into this answer'));
});
test('actual saved Metsera result keeps all seven findings, withheld m003 and all added full passages',{
  skip:!require('node:fs').existsSync('.extract-runs/meaning-search-current-context-repair-20260914/result.json')
},async()=>{
  const r=require('../lib/server/registered-combined-reading-runtime');
  const answer=await createRegisteredMeaningAnswerRuntime().answer(r.selectionOf(r.METSERA_COMBINED_READING_FINAL_20260914),{
    example:'board-proposal-reasons',index:'combined-search-index:1eb4079a1a5ee8e26f73b35b24509c9072990aac66d1d82d79128ee789531020'});
  assert.equal(answer.findings.length,7);assert.deepEqual(answer.withheld_findings.map(row=>row.id),['m003']);
  assert.deepEqual(answer.withheld_findings[0].source_passages.map(p=>p.source_index),[18,21]);
  for(const i of [32,58,67])assert(answer.findings.some(f=>f.source_passages.some(p=>p.source_index===i&&p.text.length>100)));
  assert(answer.findings.every(f=>f.owning_event.href.startsWith('/storylines/deals/')));
  assert.equal(answer.delivery.provider_calls,0);
});
test('actual saved private registration allows checked answer reuse without replaying historical generation code',{
  skip:!require('node:fs').existsSync('.extract-runs/combined-final-private-view-successor-20260914/registration.json')
},async()=>{
  const fs=require('node:fs'),directory='.extract-runs/combined-final-private-view-successor-20260914/';
  const registration=JSON.parse(fs.readFileSync(directory+'registration.json'));
  const mapping=JSON.parse(fs.readFileSync(directory+'search-binding.json'));
  const input=require('../scripts/experiments/prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs();
  const {METSERA_COMBINED_READING_PRIVATE_20260914,selectionOf}=require('../lib/server/registered-combined-reading-runtime');
  assert.deepEqual(METSERA_COMBINED_READING_PRIVATE_20260914,registration);
  const mappings=require('../lib/server/registered-combined-reading-search').DEFAULT_SEARCH_BINDINGS;
  assert.deepEqual(mappings.find(row=>row.registration_id===registration.registration_id),mapping);
  const selection=selectionOf(registration);
  const answer=await createRegisteredMeaningAnswerRuntime().answer(selection,{example:'board-proposal-reasons',index:mapping.index_id});
  assert.equal(answer.lineage.reuse,'EXPLICIT_DEPENDENCY_CHECKED_REUSE');
  assert.equal(answer.lineage.dependencies.unchanged,true);assert.deepEqual(answer.lineage.dependencies.changed_dependencies,[]);
  assert.equal(answer.lineage.dependencies.event_ids.length,17);assert.equal(answer.lineage.dependencies.record_ids.length,78);
  assert.equal(answer.lineage.dependencies.source_units_checked,95);assert.equal(answer.findings.length,7);
  assert.equal(answer.lineage.original_request_id,input.meaning_request.request_id);
  assert.equal(answer.lineage.original_output_id,input.source_check.output_id);
  assert.equal(answer.delivery.provider_calls,0);
});
test('saved answers refuse arbitrary questions before loading saved evidence',async()=>{
  const runtime=createRegisteredMeaningAnswerRuntime({loadSelection:()=>{throw Error('Should not load');}});
  await assert.rejects(runtime.answer({}, {q:'Why did another deal fail?',index:'anything'}),/QUERY_INVALID/);
});
test('the answer API refuses unauthorised access and non-private environments before reading data',async()=>{
  let reads=0;
  for(const [env,authenticate,status]of [[{NODE_ENV:'development'},()=>{throw Error('No credential');},401],[{NODE_ENV:'production'},()=>{},404]]){
    const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(body){this.body=body;return this;}};
    await createRegisteredMeaningAnswerHandler({environment:()=>env,authenticate,runtimeProvider:()=>{reads++;}})({method:'GET',query:{}},res);
    assert.equal(res.code,status);assert.match(res.headers['Cache-Control'],/no-store/);
  }
  assert.equal(reads,0);
});
test('authenticated read-only API serves only the fixed example and refuses stale dependencies',async()=>{
  const f=fixture(),runtime=createRegisteredMeaningAnswerRuntime({loadSelection:()=>f.current,loadInputs:()=>f.input});
  const handler=createRegisteredMeaningAnswerHandler({environment:()=>({NODE_ENV:'development'}),authenticate:()=>{},runtimeProvider:()=>runtime});
  async function send(method,query){const res={setHeader(){},status(n){this.code=n;return this;},json(body){this.body=body;return this;}};
    await handler({method,query},res);return res;}
  const query={...f.selection,...f.query};
  assert.equal((await send('GET',query)).code,200);
  assert.equal((await send('GET',{...query,q:'An arbitrary question'})).code,400);
  assert.equal((await send('GET',{...query,reading_revision:'d'.repeat(64)})).code,404);
  assert.equal((await send('POST',query)).code,405);
  f.current.prepared.index.records[0].value.decision_action='Accepted';seal(f.current.prepared.index);
  const stale=await send('GET',{...query,index:f.current.prepared.index.index_id});
  assert.equal(stale.code,409);assert.match(stale.body.error,/No substitute answer/);
});
