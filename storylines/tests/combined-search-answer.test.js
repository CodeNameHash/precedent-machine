'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedSearchMeaningRequest,partitionCombinedSearchMeaning}=require('../lib/server/combined-search-meaning');
const {prepareCombinedMeaningAnswer,checkMeaningAnswerDependencies}=require('../lib/server/combined-search-answer');
const POLICY={decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'};
function seal(index){const {index_id,...body}=index;index.index_id=contentId('combined-search-index',body);return index;}
function fixture(){
  const texts=['The Board found Party 1 insufficient unless improved. Value and closing certainty were insufficient.',
    'Party 1 proposed cash.','An adviser objected to an exclusivity term.'];
  const sources=texts.map((text,i)=>({source_index:i,source_unit_id:'unit'+i,document_id:'doc',start_byte:i*1000,end_byte:i*1000+Buffer.byteLength(text),text}));
  const r=(id,concept_id,value,i,owner)=>({record_ref:{record_id:id,concept_id,record_kind:'DRAFT_PROPOSAL',occurrence_id:owner,selected_revision_id:'revision'+id},
    value,held_fields:[],coded_search_eligible:true,source:[{evidence_span_id:'evidence'+id,source_unit_id:'unit'+i,document_id:'doc',start_byte:sources[i].start_byte,end_byte:sources[i].end_byte,quotation:texts[i]}],
    owner_event_id:owner,context_event_ids:[],explicit_dates:[],party_values:[],literal_text:JSON.stringify(value)});
  const d=r('decision','governance.decision',{decision_body:'Board',decision_action:'Insufficient',conditions:['Unless improved.']},0,'board');
  const p=r('proposal','bid.proposal',{bidder:'Party 1'},1,'bid');
  const t=r('term','bid.term',{description:'Exclusivity objection'},2,'term-event');
  const e=(id,anchor,context=[])=>({event_id:id,anchor:{record_ref:anchor.record_ref},members:[anchor],context,claims:[{text:'Never render authored prose.'}]});
  const original_index=seal({schema:'storylines-combined-search-index/1.0.0',fact_account_id:'facts',source_account_id:'source',event_account_id:'events',semantic_review_id:'review',
    records:[d,p,t],events:[e('board',d,[p,t]),e('bid',p),e('term-event',t)],excluded_record_refs:[],background_passages:sources});
  // A typed material event keeps the term-owned event available without changing its term anchor.
  const m=r('material','process.material_event',{actors:['Board'],description:'Discussion'},2,'term-event');
  original_index.records.push(m);original_index.events[2].members.push(m);seal(original_index);
  const meaning_request=buildCombinedSearchMeaningRequest({index:original_index});
  const c=(text,id,i)=>({text,record_ids:[id],source_indices:[i]});
  const finding={id:'m001',event_id:'board',kind:'CONDITIONAL_REJECTION',decision:c('The Board found the proposal insufficient.','decision',0),
    proposal:{record_ids:['proposal'],bidder:'Party 1',label:'Cash proposal',source_indices:[1]},reasons_state:'DISCLOSED',
    reasons:[c('Value and closing certainty were insufficient.','decision',0)],conditions:[c('Unless improved.','decision',0)],related_communications:[],
    source_indices:[0,1],source_quotes:[0,1].map(i=>({source_index:i,quotation:texts[i]})),uncertainty:[]};
  const extra={...structuredClone(finding),id:'m002',event_id:'term-event',decision:c('An exclusivity term was opposed.','term',2),
    reasons_state:'NOT_DISCLOSED',reasons:[],conditions:[],source_indices:[1,2],source_quotes:[1,2].map(i=>({source_index:i,quotation:texts[i]}))};
  const partition_output={schema:'combined-search-meaning-result/1',question:meaning_request.question,status:'FOUND',findings:[finding,extra],
    event_checks:meaning_request.events.map(e=>({event_id:e.event_id,state:e.event_id==='bid'?'NO_FINDING':'FINDING',
      finding_ids:e.event_id==='board'?['m001']:e.event_id==='term-event'?['m002']:[],reason:'EVENT CHECK POISON: sent rather than directed.'})),
    limitations:[],source_examination:'MODEL_REPORTED_ONLY',fact_acceptance:false,human_review:'NOT_REVIEWED'};
  const checked_result=partitionCombinedSearchMeaning(partition_output,meaning_request,POLICY).supported_result;
  const current_index=structuredClone(original_index);
  const preview={sourceMode:'shared',factAccountId:'facts',sourceAccountId:'source',eventAccountId:'events',revision:'a'.repeat(64),draft:{events:original_index.events.map(e=>({id:e.event_id}))}};
  const source_check={method:'AGENT_SOURCE_CHECK',request_id:meaning_request.request_id,output_id:contentId('combined-search-meaning-output',checked_result.output),
    finding_ids:['m001'],audit_sha256:['b'.repeat(64)],human_review:false,fact_acceptance:false};
  return {original_index,current_index,meaning_request,checked_result,partition_output,source_check,preview};
}
function additiveContextFixture(){
  const x=fixture();
  x.original_index.events[0].context=x.original_index.events[0].context.filter(row=>row.record_ref.record_id!=='proposal');seal(x.original_index);
  x.meaning_request=buildCombinedSearchMeaningRequest({index:x.original_index});
  x.checked_result=partitionCombinedSearchMeaning(x.partition_output,x.meaning_request,POLICY).supported_result;
  x.source_check.request_id=x.meaning_request.request_id;
  x.source_check.output_id=contentId('combined-search-meaning-output',x.checked_result.output);
  x.current_index=structuredClone(x.original_index);
  x.current_index.events[0].context.push(structuredClone(x.current_index.records.find(row=>row.record_ref.record_id==='proposal')));seal(x.current_index);
  x.reuse={original_index_id:x.original_index.index_id,current_index_id:x.current_index.index_id,preview_revision:x.preview.revision};
  return x;
}
test('explicit reuse can retain unchanged answer prose after an already-cited context addition',()=>{
  const x=additiveContextFixture();
  assert.throws(()=>prepareCombinedMeaningAnswer(x),/DEPENDENCIES_CHANGED/);
  assert.throws(()=>prepareCombinedMeaningAnswer({...x,reuse:null,allow_cited_context_additions:true}),/EXPLICIT_REUSE_REQUIRED/);
  const answer=prepareCombinedMeaningAnswer({...x,allow_cited_context_additions:true});
  assert.equal(answer.findings[0].decision.text,x.checked_result.output.findings[0].decision.text);
  assert.deepEqual(answer.lineage.dependencies.cited_context_additions,[{event_id:'board',record_ref:x.current_index.records[1].record_ref}]);
});
test('context reuse cannot add uncited context, remove context or change facts, ownership, holds or sources',()=>{
  for(const mutate of [
    x=>{x.current_index.events[0].context.push(x.current_index.records.find(row=>row.record_ref.record_id==='material'));},
    x=>{x.current_index.events[0].context.shift();},
    x=>{x.current_index.events[0].context.push(x.current_index.events[0].context[0]);},
    x=>{x.current_index.records[1].value.bidder='Other';},
    x=>{x.current_index.records[1].owner_event_id='board';},
    x=>{x.current_index.records[1].held_fields=[{field:'bidder'}];},
    x=>{x.current_index.records[1].source[0].quotation='Different';},
    x=>{x.current_index.events[1].context.push(x.current_index.records[0]);}
  ]){
    const x=additiveContextFixture();mutate(x);seal(x.current_index);x.reuse.current_index_id=x.current_index.index_id;
    assert.throws(()=>prepareCombinedMeaningAnswer({...x,allow_cited_context_additions:true}),/DEPENDENCIES_CHANGED/);
  }
});

test('all conditions and exact evidence survive, while event-check prose and unsupported findings do not become answers',()=>{
  const input=fixture(),before=structuredClone(input),answer=prepareCombinedMeaningAnswer(input);
  assert.equal(answer.findings.length,1);assert.equal(answer.withheld_findings.length,1);
  assert.equal(answer.findings[0].conditions[0].text,'Unless improved.');
  assert.equal(answer.findings[0].conditions[0].evidence[0].evidence_span_id,'evidencedecision');
  assert.equal(answer.findings[0].conditions[0].record_refs[0].selected_revision_id,'revisiondecision');
  assert.match(answer.findings[0].proposal.owning_events[0].href,/event=bid/);
  assert.equal(answer.fact_acceptance,false);assert.equal(answer.scope.complete_source_examination,false);
  assert.equal(answer.scope.source_only.status,'NOT_PROMOTED_TO_ANSWER');
  assert(!JSON.stringify(answer).includes('EVENT CHECK POISON'));assert(!JSON.stringify(answer).includes('Never render authored prose'));
  assert.deepEqual(input,before);
});

test('a malformed withheld finding fails the whole preparation rather than hiding its bad references',()=>{
  const input=fixture();input.partition_output.findings[1].decision.record_ids=['invented'];
  assert.throws(()=>prepareCombinedMeaningAnswer(input),/CLAIM_INVALID/);
});

test('all-withheld means unresolved, not a false not-found answer, and still needs the exact current preview',()=>{
  const x=fixture();x.partition_output.findings.shift();
  Object.assign(x.partition_output.event_checks.find(c=>c.event_id==='board'),{state:'NO_FINDING',finding_ids:[]});
  x.checked_result=partitionCombinedSearchMeaning(x.partition_output,x.meaning_request,POLICY).supported_result;
  x.source_check.finding_ids=[];x.source_check.output_id=contentId('combined-search-meaning-output',x.checked_result.output);
  const result=prepareCombinedMeaningAnswer(x);
  assert.equal(result.status,'UNRESOLVED');assert.equal(result.findings.length,0);assert.equal(result.withheld_findings.length,1);
  x.preview.sourceAccountId='other';assert.throws(()=>prepareCombinedMeaningAnswer(x),/CURRENT_PREVIEW_BINDING_INVALID/);
});

test('mixed requests, output audits and current previews are refused',()=>{
  for(const mutate of [x=>{x.meaning_request.question='Different question';},x=>{x.checked_result.output.findings[0].conditions=[];},
    x=>{x.source_check.output_id='other';},x=>{x.preview.factAccountId='other';},x=>{x.source_check.human_review=true;}]){
    const x=fixture();mutate(x);assert.throws(()=>prepareCombinedMeaningAnswer(x));
  }
});

test('new index identity needs explicit reuse and retains the original question and version',()=>{
  const x=fixture();x.current_index.semantic_review_id='new-review';seal(x.current_index);
  assert.throws(()=>prepareCombinedMeaningAnswer(x),/EXPLICIT_REUSE_REQUIRED/);
  x.reuse={original_index_id:x.original_index.index_id,current_index_id:x.current_index.index_id,preview_revision:x.preview.revision};
  const answer=prepareCombinedMeaningAnswer(x);
  assert.equal(answer.lineage.original_bindings.index_id,x.original_index.index_id);
  assert.equal(answer.lineage.current_index_id,x.current_index.index_id);
  assert.equal(answer.question,x.meaning_request.question);assert.match(answer.label,/Not a new or exhaustive search/);
});

test('changed selected versions, corrected values, held context and changed ownership are reported, not rebound',()=>{
  for(const mutate of [x=>{x.records[0].record_ref.selected_revision_id='correction';},x=>{x.records[0].value.decision_action='Accepted';},
    x=>{x.records[2].held_fields=[{field:'description'}];},x=>{x.records[0].owner_event_id='bid';},
    x=>{x.events[0].context.pop();},x=>{x.events[0].members[0].value.decision_action='Changed embedded event';},
    x=>{x.background_passages[0].text='Different source';}]){
    const x=fixture();mutate(x.current_index);seal(x.current_index);
    const result=checkMeaningAnswerDependencies({original_index:x.original_index,current_index:x.current_index,output:x.checked_result.output});
    assert.equal(result.unchanged,false);assert(result.changed_dependencies.length);
    assert.throws(()=>prepareCombinedMeaningAnswer(x),/DEPENDENCIES_CHANGED/);
  }
});

test('historical corrections cannot reuse the source check for the earlier uncorrected output',()=>{
  const x=fixture();const old=structuredClone(x.checked_result);
  x.checked_result.output.findings[0].conditions[0].text='The Board continued talks.';
  assert.throws(()=>prepareCombinedMeaningAnswer(x));
  x.checked_result=old;assert.equal(prepareCombinedMeaningAnswer(x).findings[0].conditions[0].text,'Unless improved.');
});

test('material uncertainty is a bound qualification, never omitted or turned into a formal decision',()=>{
  const x=fixture();x.checked_result.output.findings[0].uncertainty=['This was a joint assessment, not a formal rejection.'];
  x.source_check.output_id=contentId('combined-search-meaning-output',x.checked_result.output);
  const answer=prepareCombinedMeaningAnswer(x),qualification=answer.findings[0].qualifications[0];
  assert.equal(qualification.text,'This was a joint assessment, not a formal rejection.');
  assert(qualification.record_refs.length);assert(qualification.evidence.length);assert(qualification.owning_events.length);
});

test('pinned local preparation refuses production before reading files',async()=>{
  const {prepareLocalCheckedMeaningAnswer}=require('../lib/server/combined-reading-meaning-answer');
  await assert.rejects(()=>prepareLocalCheckedMeaningAnswer({environment:'production',allow_dependency_checked_reuse:true}),/LOCAL_ONLY/);
});

test('complete Background candidate requests replay exactly without implying full examination',()=>{
  const x=fixture();
  const {prepareCombinedSearchCandidates}=require('../lib/server/combined-search-candidates');
  x.meaning_request=buildCombinedSearchMeaningRequest({index:x.original_index,
    candidate_selection:prepareCombinedSearchCandidates({index:x.original_index}),include_raw_background_fallback:true});
  x.partition_output.schema='combined-search-meaning-result/2';
  x.partition_output.coverage=structuredClone(x.meaning_request.retrieval.coverage);
  x.partition_output.event_checks=x.partition_output.event_checks.filter(c=>x.meaning_request.events.some(e=>e.event_id===c.event_id));
  x.checked_result=partitionCombinedSearchMeaning(x.partition_output,x.meaning_request,POLICY).supported_result;
  x.source_check.request_id=x.meaning_request.request_id;
  x.source_check.output_id=contentId('combined-search-meaning-output',x.checked_result.output);
  const answer=prepareCombinedMeaningAnswer(x);
  assert.equal(answer.scope.original_retrieval.source_context,'COMPLETE_BACKGROUND_FALLBACK');
  assert.equal(answer.scope.complete_source_examination,false);
});

test('explicit full passages retain exact source beyond historical short excerpts, with legacy shape unchanged',()=>{
  const x=fixture();
  x.partition_output.findings[0].source_quotes[0].quotation='The Board found Party 1 insufficient unless improved.';
  x.checked_result=partitionCombinedSearchMeaning(x.partition_output,x.meaning_request,POLICY).supported_result;
  x.source_check.output_id=contentId('combined-search-meaning-output',x.checked_result.output);
  const legacy=prepareCombinedMeaningAnswer(x);
  assert.equal(Object.hasOwn(legacy.findings[0],'source_passages'),false);
  const answer=prepareCombinedMeaningAnswer({...x,include_full_source_passages:true});
  assert.deepEqual(answer.findings[0].source_passages,x.current_index.background_passages.slice(0,2));
  assert.match(answer.findings[0].source_passages[0].text,/Value and closing certainty/);
  assert.deepEqual(answer.findings[0].cited_passages,legacy.findings[0].cited_passages);
  assert.equal(answer.fact_acceptance,false);
  assert.throws(()=>prepareCombinedMeaningAnswer({...x,include_full_source_passages:'true'}),/SOURCE_OPTION_INVALID/);
});

test('unowned explicit context keeps its source and labelled context link without inventing an owner',()=>{
  const x=fixture();
  x.original_index.records.find(r=>r.record_ref.record_id==='term').owner_event_id=null;
  x.original_index.records.find(r=>r.record_ref.record_id==='term').context_event_ids=['board'];
  seal(x.original_index);x.current_index=structuredClone(x.original_index);
  x.meaning_request=buildCombinedSearchMeaningRequest({index:x.original_index});
  x.partition_output.findings[0].reasons.push({text:'An adviser opposed an exclusivity term.',record_ids:['term'],source_indices:[2]});
  x.partition_output.findings[0].source_indices.push(2);
  x.partition_output.findings[0].source_quotes.push({source_index:2,quotation:x.original_index.background_passages[2].text});
  x.checked_result=partitionCombinedSearchMeaning(x.partition_output,x.meaning_request,POLICY).supported_result;
  x.source_check.request_id=x.meaning_request.request_id;
  x.source_check.output_id=contentId('combined-search-meaning-output',x.checked_result.output);
  const reason=prepareCombinedMeaningAnswer(x).findings[0].reasons[1];
  assert.deepEqual(reason.owning_events,[]);
  assert.equal(reason.context_events[0].event_id,'board');
  assert.equal(reason.record_refs[0].record_id,'term');
  assert.equal(reason.evidence[0].evidence_span_id,'evidenceterm');
  x.original_index.events.find(e=>e.event_id==='board').context=x.original_index.events.find(e=>e.event_id==='board').context.filter(r=>r.record_ref.record_id!=='term');
  seal(x.original_index);x.current_index=structuredClone(x.original_index);
  x.meaning_request=buildCombinedSearchMeaningRequest({index:x.original_index});
  x.checked_result=partitionCombinedSearchMeaning(x.partition_output,x.meaning_request,POLICY).supported_result;
  x.source_check.request_id=x.meaning_request.request_id;
  assert.throws(()=>prepareCombinedMeaningAnswer(x),/UNOWNED_CONTEXT_UNBOUND/);
});
