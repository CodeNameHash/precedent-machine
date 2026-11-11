'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareEvidenceCorrection:prepare,applyEvidenceCorrection:apply,verifyEvidenceCorrectionReview:review}
  =require('../lib/server/combined-grouping-evidence-correction');
const {buildCombinedGroupingPacketRequest,validateCombinedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
const runner=require('../scripts/experiments/run-grouping-evidence-correction.cjs');

function fixture(){
  const {fixture:base,id}=require('./helpers/combined-event-detail-fixture');
  const {fact_account,source_account}=base();
  for(const row of fact_account.records){delete row.record.value.related_event_references;delete row.record.value.revised_bid_reference;}
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records){delete record.value.related_event_references;delete record.value.revised_bid_reference;}
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const span of fact_account.evidence_catalog)span.end_byte=span.start_byte+Buffer.byteLength(span.quotation);
  for(const row of fact_account.records)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  for(const occurrence of source_account.dated_occurrences)for(const record of occurrence.records)
    record.evidence_span_ids=fact_account.records.find(row=>row.record_ref.record_id===record.record_id).selected_evidence_span_ids;
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,
    source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  const request=buildCombinedGroupingPacketRequest({fact_account,source_account,
    reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},
    source_units:fact_account.evidence_catalog.map((span,index)=>({index,source_unit_id:span.source_unit_id,
      text:span.quotation+(index===0?'. Further context.':'')})),
    cases:[{case_id:'portable',record_ids:fact_account.records.map(row=>row.record_ref.record_id),source_indices:[0,1,2,3,4,5,6]}]});
  const original={...request.evidence[0],evidence_span_id:id('evidence-span',80),quotation:'Source 1. Further context.'};
  original.end_byte=original.start_byte+Buffer.byteLength(original.quotation);request.evidence.push(original);
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const clean={schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:request.records.map(record=>{const span=request.evidence.find(span=>record.evidence_span_ids.includes(span.evidence_span_id));
      return {record_id:record.record_ref.record_id,disposition:'SEPARATE',owner_record_id:null,
        evidence:[{record_id:record.record_ref.record_id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation}],
        rationale:'Synthetic grouping fixture.',uncertainty:[]};}),context_edges:[],reference_resolutions:[],
    source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  assert.equal(validateCombinedGroupingPacket(clean,request).structural_state,'PASS');
  const output=structuredClone(clean);output.decisions[0].evidence[0]={record_id:output.decisions[0].record_id,
    evidence_span_id:original.evidence_span_id,source_unit_id:original.source_unit_id,quotation:original.quotation};
  return {request,output,clean};
}
function operation(correction_request){return {schema:correction_request.owner_evidence_scope?
  'combined-grouping-evidence-correction-output/2':'combined-grouping-evidence-correction-output/1',
  correction_request_id:correction_request.correction_request_id,operations:correction_request.targets.map(target=>({
    target_id:target.target_id,state:'CHECKED_REPLACEMENT',replacements:[target.allowed_replacements[0]],
    rationale:'The exact selected span supports this unchanged synthetic decision.'})),human_review:'NOT_REVIEWED',fact_acceptance:false};}
function prepared(){const f=fixture(),correction_request=prepare(f);return {...f,correction_request,correction_output:operation(correction_request)};}
function sourceReview(result){return {schema:'combined-grouping-evidence-correction-source-review/1',
  correction_id:result.receipt.correction_id,reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'independent-test-agent',
  findings:result.receipt.changes.map(row=>({target_id:row.target_id,state:'SUPPORTED_REPLACEMENT',rationale:'Checked the exact original source and unchanged decision.'})),
  conversion_review:(result.receipt.subsequent_conversion?.changes||[]).map(row=>({path:row.path,state:'SUPPORTED_FORMAT_ONLY',
    rationale:'The exact citation remains separately retained, without changing the unresolved reference.'})),
  human_review:'NOT_REVIEWED',fact_acceptance:false};}

test('evidence correction changes only an exact same-record source citation',()=>{
  const f=prepared(),before=structuredClone(f),result=apply(f);
  assert.deepEqual(result.output,f.clean);assert.deepEqual(f,before);
  assert.equal(result.receipt.grouping_decision_mutations,0);assert.equal(result.receipt.selected_fact_mutations,0);
  assert.equal(result.receipt.human_review,'NOT_REVIEWED');assert.equal(result.receipt.fact_acceptance,false);
  assert.equal(result.receipt.source_review,'REQUIRED');assert(review(result,sourceReview(result)));
});

test('valid, invented, cross-source and byte-mismatched citations cannot enter correction',()=>{
  for(const mutate of [
    f=>f.output=structuredClone(f.clean),
    f=>f.output.decisions[0].evidence[0].quotation='Invented source',
    f=>f.output.decisions[0].evidence[0].evidence_span_id='evidence-span:'+'f'.repeat(64),
    f=>f.request.evidence.at(-1).document_id='different-document',
    f=>f.request.evidence.at(-1).start_byte+=1,
    f=>f.request.evidence.at(-1).end_byte+=1,
    f=>f.request.source_units[0].text='Unrelated source',
    f=>f.output.decisions[0].evidence[0].record_id=f.output.decisions[1].record_id,
  ]){const f=fixture();mutate(f);delete f.request.request_id;f.request.request_id=contentId('combined-event-grouping-request',f.request);
    f.output.request_id=f.request.request_id;assert.throws(()=>prepare(f));}
});

test('fact edits, ownership edits, new targets, extra quotes and holds cannot be applied',()=>{
  for(const mutate of [
    f=>f.correction_output.decisions=[],
    f=>f.correction_output.operations[0].owner_record_id=f.output.decisions[1].record_id,
    f=>f.correction_output.operations[0].replacements[0].record_id=f.output.decisions[1].record_id,
    f=>f.correction_output.operations[0].replacements[0].quotation+=' changed',
    f=>f.correction_output.operations[0].replacements=[],
    f=>f.correction_output.operations.push(structuredClone(f.correction_output.operations[0])),
    f=>f.correction_output.operations=[],
    f=>f.correction_output.operations[0].state='HOLD',
    f=>f.correction_output.operations[0].target_id='new-target',
    f=>f.correction_request.targets[0].allowed_replacements.push(f.output.decisions[1].evidence[0]),
    f=>f.correction_output.fact_acceptance=true,
  ]){const f=prepared();f.correction_output=structuredClone(f.correction_output);mutate(f);assert.throws(()=>apply(f));}
});

test('source review must cover the exact correction and cannot claim human acceptance',()=>{
  const result=apply(prepared());
  for(const mutate of [r=>r.findings=[],r=>r.correction_id+='x',r=>r.fact_acceptance=true,
    r=>r.human_review='REVIEWED',r=>r.reviewer_kind='MODEL_REPORTED',r=>r.findings[0].state='NOT_CHECKED',
    r=>r.conversion_review=[{path:'new',state:'SUPPORTED_FORMAT_ONLY',rationale:'Not a real operation.'}]]){
    const value=sourceReview(result);mutate(value);assert.throws(()=>review(result,value));
  }
});

test('correction model settings require Sol high and zero retries',()=>{
  assert.equal(runner.SETTINGS.model,'gpt-5.6-sol');assert.equal(runner.SETTINGS.reasoning,'high');
  assert.equal(runner.SETTINGS.request_retries,0);assert.equal(runner.SETTINGS.stream_retries,0);
});
test('mixed corrections retain a held context edge and accept only exact bounded citations elsewhere',()=>{
  const f=fixture();f.output=structuredClone(f.clean);
  const quote=index=>structuredClone(f.clean.decisions[index].evidence[0]);
  const wrong={...quote(1),record_id:f.clean.decisions[0].record_id};
  const full=f.request.evidence.at(-1),containing={record_id:f.clean.decisions[0].record_id,
    evidence_span_id:full.evidence_span_id,source_unit_id:full.source_unit_id,quotation:full.quotation};
  f.output.context_edges=[
    {event_anchor_record_id:f.clean.decisions[1].record_id,context_record_id:f.clean.decisions[0].record_id,
      evidence:[quote(1),wrong],rationale:'Unsupported context cannot be accepted.'},
    {event_anchor_record_id:f.clean.decisions[2].record_id,context_record_id:f.clean.decisions[0].record_id,
      evidence:[quote(2),containing],rationale:'Synthetic context with a containing selected citation.'}];
  const correction_request=prepare(f);assert.equal(correction_request.targets.length,2);
  assert.deepEqual(correction_request.targets[0].allowed_replacements,[]);
  const correction_output=operation(correction_request);
  Object.assign(correction_output.operations[0],{state:'HOLD',replacements:[],rationale:'No permitted selected citation supports the link.'});
  const input={...f,correction_request,correction_output};
  const {deferHeldEvidence,verifyHoldReview}=require('../lib/server/combined-grouping-evidence-hold');
  const result=deferHeldEvidence(input);
  assert.deepEqual(result.output.decisions,f.clean.decisions);assert.equal(result.output.context_edges.length,1);
  assert.equal(result.receipt.schema,'combined-grouping-evidence-hold/2');assert.equal(result.receipt.held.length,1);
  assert.deepEqual(result.receipt.held[0].original_row,f.output.context_edges[0]);
  assert.equal(result.receipt.replaced_citations.length,1);assert.equal(result.receipt.selected_fact_mutations,0);
  const review={schema:'combined-grouping-evidence-hold-review/2',hold_id:result.receipt.hold_id,
    reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'test',human_review:'NOT_REVIEWED',fact_acceptance:false,
    findings:[{target_id:result.receipt.held[0].target_id,state:'WITHHELD_UNRESOLVED',rationale:'Keep unresolved.'}],
    replacement_findings:[{target_id:result.receipt.replaced_citations[0].target_id,state:'SUPPORTED_REPLACEMENT',rationale:'Exact permitted source.'}],conversion_review:[]};
  assert(verifyHoldReview(result,review));
  for(const mutate of [x=>x.correction_output.operations[0].state='CHECKED_REPLACEMENT',
    x=>x.correction_output.operations[1].replacements[0].quotation+=' invented',
    x=>x.correction_output.operations[1].replacements.push(quote(2)),
    x=>x.correction_output.operations[1].owner_record_id='invented']){
    const changed=structuredClone(input);mutate(changed);assert.throws(()=>deferHeldEvidence(changed));}
  const missing=structuredClone(review);missing.replacement_findings=[];assert.throws(()=>verifyHoldReview(result,missing));
});

test('a checked correction can retain exact context proof while removing its duplicate decision citation',()=>{
  const f=fixture(),anchor=f.output.decisions[1],context=f.output.decisions[2];
  context.disposition='CONTEXT';context.evidence.push(structuredClone(anchor.evidence[0]));
  f.output.context_edges.push({event_anchor_record_id:anchor.record_id,context_record_id:context.record_id,
    evidence:[structuredClone(anchor.evidence[0]),structuredClone(context.evidence[0])],rationale:'The exact records supply context.'});
  const correction_request=prepare(f),result=apply({...f,correction_request,correction_output:operation(correction_request)});
  assert.deepEqual(result.output.context_edges,f.output.context_edges);
  assert.deepEqual(result.output.decisions.map(({evidence,...row})=>row),f.output.decisions.map(({evidence,...row})=>row));
  assert.deepEqual(result.output.decisions[2].evidence,[context.evidence[0]]);
  assert.deepEqual(result.receipt.subsequent_conversion.changes.map(row=>row.operation),['REMOVE_DUPLICATE_EDGE_CITATION']);
  assert(review(result,sourceReview(result)));
});

const miratiPacket=path.resolve(__dirname,'../.extract-runs/bms-mirati-joined-grouping-sol-20261110/packets/combined-event-grouping-request:f32f1f1bd47f90d46015202241b311a851974e2ffcb1605882eea957341bb7d1');
test('saved Mirati correction composes only pinned values and retained duplicate citations',
  {skip:!fs.existsSync(path.join(miratiPacket,'decoded-output.json'))},()=>{
    const request=JSON.parse(fs.readFileSync(path.join(miratiPacket,'request.json'))),output=JSON.parse(fs.readFileSync(path.join(miratiPacket,'decoded-output.json')));
    const before=structuredClone(output),correction_request=prepare({request,output});assert.equal(correction_request.targets.length,1);
    const result=apply({request,output,correction_request,correction_output:operation(correction_request)});
    assert.deepEqual(output,before);assert.equal(result.validation.structural_state,'PASS');
    const noEvidence=rows=>rows.map(({evidence,...row})=>row);
    assert.deepEqual(noEvidence(result.output.decisions),noEvidence(output.decisions));
    assert.deepEqual(noEvidence(result.output.context_edges),noEvidence(output.context_edges));
    assert.deepEqual(result.output.reference_resolutions.map(({selected_value,...row})=>row),output.reference_resolutions.map(({selected_value,...row})=>row));
    for(const row of result.output.reference_resolutions)assert.deepEqual(row.selected_value,
      request.records.find(record=>record.record_ref.record_id===row.owner_record_ref.record_id).value);
    assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.grouping_decision_mutations,0);
    assert.equal(result.receipt.subsequent_conversion.changes.length,9);assert(review(result,sourceReview(result)));
    for(const value of ['Invented reference',{invented:'value'}]){
      const changed=structuredClone(output);changed.reference_resolutions[0].selected_value=value;
      const changedRequest=prepare({request,output:changed});
      assert.throws(()=>apply({request,output:changed,correction_request:changedRequest,correction_output:operation(changedRequest)}));
    }
  });

const packet=path.resolve(__dirname,'../.extract-runs/bms-karuna-grouping-sol-20261110/packets/combined-event-grouping-request:e5a182021edc59be6bad38b41b705ad486c7c688970f9c916c03c78f79e4a882');
test('saved Karuna correction preserves six decisions and keeps two comparator citations in the audit',
  {skip:!fs.existsSync(path.join(packet,'decoded-output.json'))},()=>{
    const request=JSON.parse(fs.readFileSync(path.join(packet,'request.json'))),output=JSON.parse(fs.readFileSync(path.join(packet,'decoded-output.json')));
    const before=structuredClone(output),correction_request=prepare({request,output});assert.equal(correction_request.targets.length,6);
    assert(correction_request.targets.every(row=>row.collection!=='reference_resolutions'));
    const result=apply({request,output,correction_request,correction_output:operation(correction_request)});
    assert.equal(result.validation.structural_state,'PASS');assert.deepEqual(output,before);
    const withoutEvidence=rows=>rows.map(({evidence,...row})=>row);
    for(const key of ['decisions','context_edges','reference_resolutions'])assert.deepEqual(withoutEvidence(result.output[key]),withoutEvidence(output[key]));
    assert.deepEqual(result.receipt.subsequent_conversion.changes.map(row=>row.operation),[
      'REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_CITATION','REMOVE_DUPLICATE_UNRESOLVED_COMPARATOR_CITATION']);
    assert(review(result,sourceReview(result)));
  });

test('one saved correction call replays, requires review and rejects altered saved files',
  {skip:!fs.existsSync(path.join(packet,'decoded-output.json'))},async()=>{
    const parent=fs.mkdtempSync(path.resolve(__dirname,'../.extract-runs/evidence-correction-test-'));
    const copied=path.join(parent,path.basename(packet)),directory=path.join(parent,'correction');
    try{
      fs.cpSync(packet,copied,{recursive:true});
      for(const name of ['evidence-correction-selection.json','source-review.json','reviewed-preparation.json']){
        const file=path.join(copied,name);if(fs.existsSync(file))fs.unlinkSync(file);
      }
      runner.freeze({packet_directory:copied,directory});let calls=0;
      const transport=async invocation=>{
        calls++;assert.equal(invocation.env.OPENAI_API_KEY,undefined);
        const input=JSON.parse(invocation.stdin).input,answer=operation(input),final=JSON.stringify(answer);
        fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],final);
        return {exitCode:0,stderr:'',stdout:[{type:'thread.started',thread_id:'test'},
          {type:'turn.started'},{type:'item.completed',item:{id:'answer',type:'agent_message',text:final}},
          {type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}].map(JSON.stringify).join('\n')};
      };
      await runner.run({directory,command:process.execPath,transport});assert.equal(calls,1);
      await assert.rejects(runner.run({directory,command:process.execPath,transport}),/CALL_ALREADY_RESERVED/);assert.equal(calls,1);
      const {result}=runner.replay(directory),reviewFile=path.join(directory,'audit.json');
      assert.throws(()=>runner.replaySelectedCorrection(copied));
      fs.writeFileSync(reviewFile,JSON.stringify(sourceReview(result)));runner.select({directory,review_file:reviewFile});
      assert.deepEqual(runner.replaySelectedCorrection(copied),result);
      fs.writeFileSync(path.join(copied,'source-review.json'),'{}');
      assert.deepEqual(runner.replaySelectedCorrection(copied),result);
      assert.equal(runner.selectedCorrectionFiles(copied).length,11);
      const parsedFile=path.join(directory,'parsed.json'),before=fs.readFileSync(parsedFile);
      fs.writeFileSync(parsedFile,'{}');assert.throws(()=>runner.replaySelectedCorrection(copied),/SAVED_INPUT_CHANGED/);
      fs.writeFileSync(parsedFile,before);
      const selectedFile=path.join(copied,'evidence-correction-selection.json'),selected=JSON.parse(fs.readFileSync(selectedFile));
      selected.files={};fs.writeFileSync(selectedFile,JSON.stringify(selected));
      assert.throws(()=>runner.replaySelectedCorrection(copied),/SELECTED_FILE_SET_CHANGED/);
    }finally{fs.rmSync(parent,{recursive:true,force:true});}
  });

module.exports={fixture,prepared,operation,sourceReview};

function ownerFixture(){
  const f=fixture(),owner=f.request.records[0],child=f.output.decisions[1];
  owner.record_ref.concept_id='meeting.occurrence';owner.value={meeting_date:'December 21, 2023',meeting_label:'Board meeting'};
  child.disposition='OWNED';child.owner_record_id=owner.record_ref.record_id;
  child.evidence.push({...child.evidence[0],record_id:owner.record_ref.record_id});
  delete f.request.request_id;f.request.request_id=contentId('combined-event-grouping-request',f.request);
  f.output.request_id=f.request.request_id;
  const body={schema:'combined-grouping-owner-evidence-scope/1',mode:'UNCHANGED_MEETING_OWNER_SELECTED_SPAN',
    grouping_request_id:f.request.request_id,original_output_id:contentId('combined-grouping-output',f.output),
    reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'synthetic-source-check',source_context:f.request.source_units.slice(0,2),
    changes:[{path:'decisions[1].evidence[1]',owner_record_id:owner.record_ref.record_id,
      replacement:structuredClone(f.clean.decisions[0].evidence[0]),rationale:'Synthetic source continuity is checked separately.'}],
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  const owner_evidence_scope={...body,scope_id:contentId('combined-grouping-owner-evidence-scope',body)};
  return {...f,owner_evidence_scope};
}
function resignOwnerScope(f){
  const {scope_id,...body}=f.owner_evidence_scope;
  body.original_output_id=contentId('combined-grouping-output',f.output);
  f.owner_evidence_scope={...body,scope_id:contentId('combined-grouping-owner-evidence-scope',body)};
}

test('explicit owner mode permits only a reviewed existing passage on the unchanged meeting owner',()=>{
  const f=ownerFixture(),before=structuredClone(f);
  assert.throws(()=>prepare({request:f.request,output:f.output}),/NO_SAME_SOURCE_REPLACEMENT/);
  const correction_request=prepare(f);assert.equal(correction_request.schema,'combined-grouping-evidence-correction-request/2');
  assert.equal(correction_request.targets.length,2);
  const target=correction_request.targets[1];assert.equal(target.replacement_mode,'UNCHANGED_MEETING_OWNER_SELECTED_SPAN');
  assert.deepEqual(target.source_context,f.owner_evidence_scope.source_context);
  assert.deepEqual(target.allowed_replacements,[f.owner_evidence_scope.changes[0].replacement]);
  const result=apply({...f,correction_request,correction_output:operation(correction_request)});
  assert.equal(result.receipt.schema,'combined-grouping-evidence-correction/2');
  assert.equal(result.receipt.owner_evidence_scope_id,f.owner_evidence_scope.scope_id);
  const locked=rows=>rows.map(({evidence,...row})=>row);
  for(const key of ['decisions','context_edges','reference_resolutions'])assert.deepEqual(locked(result.output[key]),locked(f.output[key]));
  assert.deepEqual(f,before);assert(review(result,sourceReview(result)));
});

test('owner mode refuses changed owners, other event types, missing context and unlisted citations',()=>{
  for(const mutate of [
    f=>f.owner_evidence_scope.changes[0].path='context_edges[0].evidence[0]',
    f=>f.owner_evidence_scope.changes[0].path='decisions[0].evidence[0]',
    f=>f.owner_evidence_scope.changes[0].owner_record_id=f.request.records[2].record_ref.record_id,
    f=>f.owner_evidence_scope.changes[0].replacement.record_id=f.request.records[2].record_ref.record_id,
    f=>f.owner_evidence_scope.changes[0].replacement.quotation+=' fabricated',
    f=>f.owner_evidence_scope.source_context=[f.request.source_units[0],f.request.source_units[2]],
    f=>f.owner_evidence_scope.source_context[1].text+=' changed',
    f=>f.owner_evidence_scope.source_context.pop(),
    f=>f.owner_evidence_scope.changes.push(structuredClone(f.owner_evidence_scope.changes[0])),
    f=>f.owner_evidence_scope.fact_acceptance=true,
    f=>f.output.decisions[1].owner_record_id=f.request.records[2].record_ref.record_id,
    f=>f.output.decisions[1].disposition='CONTEXT',
    f=>f.output.decisions[0].disposition='CONTEXT',
    f=>f.request.records[0].record_ref.concept_id='contact.event',
    f=>f.output.decisions[1].evidence.shift(),
  ]){const f=ownerFixture();mutate(f);resignOwnerScope(f);assert.throws(()=>prepare(f));}
  const f=ownerFixture(),correction_request=prepare(f),correction_output=operation(correction_request);
  correction_output.schema='combined-grouping-evidence-correction-output/1';
  assert.throws(()=>apply({...f,correction_request,correction_output}),/OUTPUT_INVALID/);
  const changed=structuredClone(correction_request);changed.owner_evidence_scope.changes[0].rationale+=' Changed';
  assert.throws(()=>apply({...f,correction_request:changed,correction_output:operation(changed)}),/SCOPE_CHANGED/);
});

const finalKarunaPacket=path.resolve(__dirname,'../.extract-runs/bms-karuna-grouping-retry-sol-20261110/packets/combined-event-grouping-request:35246cee112bc5b67ee26abb8e14496fd72ed017b1d6e7753ecb4b4d04e99de8');
function finalKarunaScope(request,output){
  const owner=request.records[20],span=request.evidence.find(row=>row.evidence_span_id===owner.evidence_span_ids[0]);
  const body={schema:'combined-grouping-owner-evidence-scope/1',mode:'UNCHANGED_MEETING_OWNER_SELECTED_SPAN',
    grouping_request_id:request.request_id,original_output_id:contentId('combined-grouping-output',output),
    reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'test-only-source-review',source_context:request.source_units.filter(row=>row.index>=77&&row.index<=82),
    changes:[27,28,29,30,31,32].map(index=>({path:`decisions[${index}].evidence[1]`,owner_record_id:owner.record_ref.record_id,
      replacement:{record_id:owner.record_ref.record_id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation},
      rationale:'Source 77 resumes the meeting. Sources 78–79 are page furniture, source 80 continues its sentence, and sources 81–82 report that meeting and further discussion.'})),
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,scope_id:contentId('combined-grouping-owner-evidence-scope',body)};
}
test('final Karuna owner correction keeps all six decisions and their source-specific child evidence',
  {skip:!fs.existsSync(path.join(finalKarunaPacket,'decoded-output.json'))},()=>{
    const request=JSON.parse(fs.readFileSync(path.join(finalKarunaPacket,'request.json'))),output=JSON.parse(fs.readFileSync(path.join(finalKarunaPacket,'decoded-output.json')));
    const owner_evidence_scope=finalKarunaScope(request,output),correction_request=prepare({request,output,owner_evidence_scope});
    assert.equal(correction_request.targets.length,11);assert.equal(correction_request.targets.filter(row=>row.replacement_mode).length,6);
    const result=apply({request,output,correction_request,correction_output:operation(correction_request)});
    assert.equal(result.validation.structural_state,'PASS');
    for(let index=27;index<=32;index++){
      assert.deepEqual(result.output.decisions[index].evidence[0],output.decisions[index].evidence[0]);
      assert.equal(result.output.decisions[index].owner_record_id,output.decisions[index].owner_record_id);
    }
    assert.equal(result.receipt.selected_fact_mutations,0);assert.equal(result.receipt.grouping_decision_mutations,0);
  });

test('version two owner scope is saved in the exact request and requires a separately checked selection',
  {skip:!fs.existsSync(path.join(finalKarunaPacket,'decoded-output.json'))},async()=>{
    const parent=fs.mkdtempSync(path.resolve(__dirname,'../.extract-runs/owner-evidence-correction-test-'));
    const copied=path.join(parent,path.basename(finalKarunaPacket)),directory=path.join(parent,'correction');
    try{
      fs.cpSync(finalKarunaPacket,copied,{recursive:true});
      for(const name of ['evidence-correction-selection.json','source-review.json','reviewed-preparation.json']){
        const file=path.join(copied,name);if(fs.existsSync(file))fs.unlinkSync(file);
      }
      const request=JSON.parse(fs.readFileSync(path.join(copied,'request.json'))),output=JSON.parse(fs.readFileSync(path.join(copied,'decoded-output.json')));
      const scope=finalKarunaScope(request,output),scopeFile=path.join(parent,'owner-scope.json');
      fs.writeFileSync(scopeFile,JSON.stringify(scope));
      runner.freeze({packet_directory:copied,directory,owner_evidence_scope_file:scopeFile});
      assert.equal(runner.verify(directory).frozen.schema,'grouping-evidence-correction-freeze/2');
      assert.deepEqual(runner.verify(directory).correction_request.owner_evidence_scope,scope);
      let calls=0;
      const transport=async invocation=>{
        calls++;const modelRequest=JSON.parse(invocation.stdin);
        assert.match(modelRequest.instructions,/UNCHANGED_MEETING_OWNER_SELECTED_SPAN/);
        assert.match(modelRequest.instructions,/output\/2/);
        assert.doesNotMatch(modelRequest.instructions,/options share the original source/);
        const final=JSON.stringify(operation(modelRequest.input));
        fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],final);
        return {exitCode:0,stderr:'',stdout:[{type:'thread.started',thread_id:'test'},
          {type:'turn.started'},{type:'item.completed',item:{id:'answer',type:'agent_message',text:final}},
          {type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,reasoning_output_tokens:0}}].map(JSON.stringify).join('\n')};
      };
      await runner.run({directory,command:process.execPath,transport});assert.equal(calls,1);
      await assert.rejects(runner.run({directory,command:process.execPath,transport}),/CALL_ALREADY_RESERVED/);
      const {result}=runner.replay(directory),reviewFile=path.join(directory,'audit.json');
      fs.writeFileSync(reviewFile,JSON.stringify(sourceReview(result)));runner.select({directory,review_file:reviewFile});
      assert.deepEqual(runner.replaySelectedCorrection(copied),result);
      assert.equal(runner.selectedCorrectionFiles(copied).length,11);
      const saved=path.join(directory,'request.json'),changed=JSON.parse(fs.readFileSync(saved));
      changed.owner_evidence_scope.source_context[0].text+=' changed';fs.writeFileSync(saved,JSON.stringify(changed));
      assert.throws(()=>runner.replaySelectedCorrection(copied),/SAVED_INPUT_CHANGED/);
    }finally{fs.rmSync(parent,{recursive:true,force:true});}
  });
