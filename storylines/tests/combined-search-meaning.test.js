'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {QUESTION,buildCombinedSearchMeaningRequest,validateCombinedSearchMeaning}=require('../lib/server/combined-search-meaning');

function fixture() {
  const passages=['The Board found the Party 1 proposal insufficient because its value was too low, unless improved.',
    'Party 1 proposed $20 per share.','Management discussed routine diligence with Party 7.'];
  const source=passages.map((text,index)=>({source_index:index,source_unit_id:'unit'+index,
    document_id:'document',start_byte:index*500,end_byte:index*500+Buffer.byteLength(text),text}));
  const record=(id,concept,value,index,owner)=>({record_ref:{record_id:id,concept_id:concept,record_kind:'DRAFT_PROPOSAL',
    occurrence_id:owner,selected_revision_id:'revision-'+id},value,held_fields:[],coded_search_eligible:true,
    source:[{evidence_span_id:'evidence-'+id,source_unit_id:'unit'+index,document_id:'document',start_byte:index*500,
      end_byte:index*500+Buffer.byteLength(passages[index]),quotation:passages[index]}],
    owner_event_id:owner,context_event_ids:[],explicit_dates:[],party_values:[],literal_text:JSON.stringify(value)});
  const d=record('decision','governance.decision',{decision_body:'Board',decision_action:'Insufficient value.',conditions:['Unless improved.']},0,'board');
  const p=record('proposal','bid.proposal',{bidder:'Party 1',proposal_label:'Party 1 proposal',consideration:'$20 per share'},1,'bid');
  const c=record('contact','contact.event',{actors:['Management','Party 7'],subject:'Routine diligence'},2,'contact-event');
  const e=(id,anchor,context=[])=>({event_id:id,anchor:{record_ref:anchor.record_ref},members:[anchor],context,
    claims:[{text:'AUTHOR PROSE POISON, not source evidence.'}]});
  const body={schema:'storylines-combined-search-index/1.0.0',fact_account_id:'facts',source_account_id:'source',
    event_account_id:'events',semantic_review_id:'review',records:[d,p,c],events:[e('board',d,[p]),e('bid',p),e('contact-event',c)],
    excluded_record_refs:[],background_passages:source};
  const index={...body,index_id:contentId('combined-search-index',body)};
  const request=buildCombinedSearchMeaningRequest({index});
  const claim=(text,record_ids,source_indices)=>({text,record_ids,source_indices});
  const output={schema:'combined-search-meaning-result/1',question:QUESTION,status:'FOUND',findings:[{
    id:'m001',event_id:'board',kind:'CONDITIONAL_REJECTION',decision:claim('Board found the proposal insufficient.',['decision'],[0]),
    proposal:{record_ids:['proposal'],bidder:'Party 1',label:'Party 1 proposal',source_indices:[1]},reasons_state:'DISCLOSED',
    reasons:[claim('The Board considered its value too low.',['decision'],[0])],
    conditions:[claim('Unless improved.',['decision'],[0])],related_communications:[],source_indices:[0,1],
    source_quotes:[{source_index:0,quotation:passages[0]},{source_index:1,quotation:passages[1]}],uncertainty:[]}],
    event_checks:request.events.map(e=>({event_id:e.event_id,state:e.event_id==='board'?'FINDING':'NO_FINDING',
      finding_ids:e.event_id==='board'?['m001']:[],reason:e.event_id==='board'?'Board assessment.':'No Board rejection reported.'})),
    limitations:['No guarantee of complete extraction.'],source_examination:'MODEL_REPORTED_ONLY',fact_acceptance:false,human_review:'NOT_REVIEWED'};
  return {index,request,output};
}

test('broad retrieval retains complete owners, unrelated communications and source, but no authored claims',()=>{
  const {request}=fixture();
  assert.equal(request.records.length,3);assert.equal(request.events.length,3);
  assert(request.retrieval.seed_record_ids.includes('contact'));
  assert.deepEqual(request.events.find(e=>e.event_id==='board').context_record_ids,['proposal']);
  assert.equal(request.source_units.length,3);assert.equal(request.retrieval.authored_claims_included,false);
  assert(!JSON.stringify(request).includes('AUTHOR PROSE POISON'));
  assert(!Object.hasOwn(request,'expected_cases'));
});

test('valid format remains explicitly unaccepted and source coverage is not asserted as truth',()=>{
  const {request,output}=fixture(),checked=validateCombinedSearchMeaning(output,request);
  assert.equal(checked.structural_validation,'PASS');assert.equal(checked.semantic_validation,'NOT_ACCEPTED');
  assert.equal(checked.fact_acceptance,false);assert.equal(checked.human_review,'NOT_REVIEWED');
  assert.equal(checked.breadth.complete_source_examination,'NOT_ESTABLISHED');
});

test('wrong party, context-owned decision, missing conditions citation and forged quotes are refused',()=>{
  const {request,output}=fixture();
  for(const mutate of [
    o=>{o.findings[0].proposal.bidder='Pfizer';},
    o=>{o.findings[0].event_id='bid';},
    o=>{o.findings[0].conditions[0].source_indices=[1];},
    o=>{o.findings[0].source_quotes[0].quotation='The Board accepted the proposal.';},
    o=>{o.findings[0].reasons[0].record_ids=['unseen'];},
    o=>{o.findings[0].decision.extra='ignored';},
    o=>{o.findings[0].source_indices=[0];},
    o=>{o.findings[0].source_quotes.pop();},
    o=>{o.fact_acceptance=true;}
  ]){const changed=structuredClone(output);mutate(changed);assert.throws(()=>validateCombinedSearchMeaning(changed,request),/COMBINED_SEARCH_MEANING_/);}
});

test('every retrieved event needs a consistent assessment, even unrelated events',()=>{
  const {request,output}=fixture();
  for(const mutate of [o=>o.event_checks.pop(),o=>o.event_checks.push(o.event_checks[0]),
    o=>{o.event_checks[0].finding_ids=[];},o=>{o.event_checks[1].state='FINDING';}]){
    const changed=structuredClone(output);mutate(changed);assert.throws(()=>validateCombinedSearchMeaning(changed,request),/COMBINED_SEARCH_MEANING_/);
  }
});

test('not found, not disclosed and unclear have different states',()=>{
  const {request,output}=fixture();
  const absent=structuredClone(output);absent.status='NOT_FOUND';absent.findings=[];
  absent.event_checks.forEach(c=>{c.state='NO_FINDING';c.finding_ids=[];});
  assert.equal(validateCombinedSearchMeaning(absent,request).output.status,'NOT_FOUND');
  absent.event_checks[0].state='UNCERTAIN';assert.throws(()=>validateCombinedSearchMeaning(absent,request),/STATUS_INVALID/);
  absent.status='UNRESOLVED';assert.equal(validateCombinedSearchMeaning(absent,request).output.status,'UNRESOLVED');
  const undisclosed=structuredClone(output);undisclosed.findings[0].reasons_state='NOT_DISCLOSED';
  assert.throws(()=>validateCombinedSearchMeaning(undisclosed,request),/REASONS_STATE_INVALID/);
  undisclosed.findings[0].reasons=[];assert.equal(validateCombinedSearchMeaning(undisclosed,request).output.findings[0].reasons_state,'NOT_DISCLOSED');
  undisclosed.findings[0].reasons_state='UNCLEAR';assert.throws(()=>validateCombinedSearchMeaning(undisclosed,request),/REASONS_STATE_INVALID/);
});

test('tampered request or source quotation and held values are not silently accepted',()=>{
  const {index,request,output}=fixture(),changed=structuredClone(request);
  changed.question='A different question';assert.throws(()=>validateCombinedSearchMeaning(output,changed),/REQUEST_INVALID/);
  const source=structuredClone(index);source.records[0].source[0].quotation='Not in the source.';
  const {index_id,...body}=source;source.index_id=contentId('combined-search-index',body);
  assert.throws(()=>buildCombinedSearchMeaningRequest({index:source}),/EVIDENCE_OUTSIDE_SOURCE/);
  const held=structuredClone(index);held.records[0].held_fields=[{field:'decision_action'}];
  const {index_id:old,...heldBody}=held;held.index_id=contentId('combined-search-index',heldBody);
  assert.throws(()=>buildCombinedSearchMeaningRequest({index:held}),/HELD_FIELD_VISIBLE/);
});

test('owned assessments require explicit v2 policy and never acquire acceptance',()=>{
  const {request,output}=fixture();
  request.records.find(r=>r.record_ref.record_id==='decision').record_ref.concept_id='adviser.advice';
  const seal=()=>{const {request_id,...body}=request;request.request_id=contentId('combined-search-meaning-request',body);};
  seal();
  assert.throws(()=>validateCombinedSearchMeaning(output,request),/DECISION_NOT_OWNED/);
  const policy={decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'};
  const checked=validateCombinedSearchMeaning(output,request,policy);
  assert.equal(checked.validation_policy,policy.decision_anchor_policy);
  assert.equal(checked.semantic_validation,'NOT_ACCEPTED');assert.equal(checked.fact_acceptance,false);
  assert.throws(()=>validateCombinedSearchMeaning(output,request,{decision_anchor_policy:'ANY_RECORD'}),/VALIDATION_POLICY_INVALID/);
  request.events.find(e=>e.event_id==='board').member_record_ids=[];
  request.events.find(e=>e.event_id==='board').context_record_ids.push('decision');seal();
  assert.throws(()=>validateCombinedSearchMeaning(output,request,policy),/DECISION_NOT_OWNED/);
});

test('explicit candidate selection is recomputed, source-bound and never reports exhaustive coverage',()=>{
  const {index,output}=fixture();
  const {prepareCombinedSearchCandidates}=require('../lib/server/combined-search-candidates');
  const selection=prepareCombinedSearchCandidates({index});
  const request=buildCombinedSearchMeaningRequest({index,candidate_selection:selection});
  assert.equal(request.schema,'combined-search-meaning-request/2');
  assert.deepEqual(request.events,selection.primary.events);
  assert.deepEqual(request.records,selection.primary.records);
  assert.deepEqual(request.source_units,selection.primary.source_units);
  output.schema='combined-search-meaning-result/2';output.coverage=structuredClone(request.retrieval.coverage);
  output.event_checks=output.event_checks.filter(c=>request.events.some(e=>e.event_id===c.event_id));
  assert.equal(validateCombinedSearchMeaning(output,request).breadth.candidate_scope.complete_source_examination,false);
  output.coverage.raw_background_fallback_examined=true;
  assert.throws(()=>validateCombinedSearchMeaning(output,request),/OUTPUT_SCOPE_INVALID/);
  const forged=structuredClone(selection);forged.primary.records[0].value.decision_action='Accepted.';
  const {preparation_id,...body}=forged;forged.preparation_id=contentId('combined-search-candidate-preparation',body);
  assert.throws(()=>buildCombinedSearchMeaningRequest({index,candidate_selection:forged}),/CANDIDATE_SELECTION_INVALID/);
  const incomplete=structuredClone(selection);incomplete.primary.events[0].member_record_ids=[];
  assert.throws(()=>buildCombinedSearchMeaningRequest({index,candidate_selection:incomplete}),/CANDIDATE_SELECTION_INVALID/);
});

test('unsupported owned findings are recorded separately without discarding valid findings',()=>{
  const {request,output}=fixture();
  const {partitionCombinedSearchMeaning}=require('../lib/server/combined-search-meaning');
  const extra=structuredClone(output.findings[0]);extra.id='m002';extra.event_id='contact-event';
  extra.decision={text:'An objection recorded as a contact, not a supported Board decision.',record_ids:['contact'],source_indices:[2]};
  extra.reasons=[];extra.reasons_state='NOT_DISCLOSED';extra.conditions=[];extra.source_indices=[1,2];
  extra.source_quotes=request.source_units.filter(s=>[1,2].includes(s.index)).map(s=>({source_index:s.index,quotation:s.text}));
  output.findings.push(extra);
  Object.assign(output.event_checks.find(c=>c.event_id==='contact-event'),{state:'FINDING',finding_ids:['m002']});
  const result=partitionCombinedSearchMeaning(output,request);
  assert.deepEqual(result.supported_result.output.findings.map(f=>f.id),['m001']);
  assert.deepEqual(result.withheld_findings[0].finding,extra);
  assert.equal(result.supported_result.output.event_checks.find(c=>c.event_id==='contact-event').state,'UNCERTAIN');
  assert.equal(result.fact_acceptance,false);assert.equal(result.all_original_reference_bindings_checked,true);
  assert.equal(output.findings.length,2);
  const malformed=structuredClone(output);malformed.findings[1].source_quotes[0].quotation='Invented quotation';
  assert.throws(()=>partitionCombinedSearchMeaning(malformed,request),/QUOTE_INVALID/);
  malformed.findings[1]=structuredClone(extra);malformed.findings[1].event_id='bid';
  assert.throws(()=>partitionCombinedSearchMeaning(malformed,request),/DECISION_NOT_OWNED/);
  malformed.findings[1]=structuredClone(extra);malformed.findings[1].decision.record_ids=['missing'];
  assert.throws(()=>partitionCombinedSearchMeaning(malformed,request),/CLAIM_INVALID/);
});
