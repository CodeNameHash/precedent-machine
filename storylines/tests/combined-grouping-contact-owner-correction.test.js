'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const helper=require('../lib/server/combined-grouping-contact-owner-correction');
const {buildCombinedGroupingPacketRequest,validateCombinedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
const runner=require('../scripts/experiments/run-contact-owner-evidence-correction.cjs');
function scopeFor(request,output,indices){
  const changes=indices.map(index=>{const row=output.decisions[index],owner=request.records.find(r=>r.record_ref.record_id===row.owner_record_id);
    const span=request.evidence.find(s=>s.evidence_span_id===owner.evidence_span_ids[0]);
    return {path:`decisions[${index}].evidence[1]`,owner_record_id:row.owner_record_id,
      replacement:{record_id:row.owner_record_id,evidence_span_id:span.evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation},
      rationale:'The exact same paragraph and existing typed path bind this fact to the unchanged contact.'};});
  const body={schema:'combined-grouping-contact-owner-scope/1',mode:helper.MODE,grouping_request_id:request.request_id,
    original_output_id:contentId('combined-grouping-output',output),changes,reviewer_kind:'AGENT_SOURCE_REVIEW',reviewer_id:'test-source-review',
    human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...body,scope_id:contentId('combined-grouping-contact-owner-scope',body)};
}
function fixture(){
  const {fixture:base,id}=require('./helpers/combined-event-detail-fixture');const{fact_account,source_account}=base();
  const rows=fact_account.records,evidence=fact_account.evidence_catalog;
  for(const row of rows){delete row.record.value.related_event_references;delete row.record.value.revised_bid_reference;}
  rows[1].record_ref.concept_id='contact.event';rows[1].record.concept_id='contact.event';
  rows[1].record.value={contact_date:'2025-10-02',actors:['B','A'],subject:'Prior offer'};
  const ownerText='On October 2, B called A',childText='B kept the prior $56 price',calculationText='$56';
  const paragraph=ownerText+' and said '+childText+'.';
  Object.assign(evidence[1],{quotation:ownerText,start_byte:100,end_byte:100+Buffer.byteLength(ownerText)});
  Object.assign(evidence[2],{source_unit_id:evidence[1].source_unit_id,quotation:childText,start_byte:100+Buffer.byteLength(ownerText+' and said '),
    end_byte:100+Buffer.byteLength(ownerText+' and said '+childText)});
  Object.assign(evidence[3],{source_unit_id:evidence[1].source_unit_id,quotation:calculationText,
    start_byte:100+Buffer.byteLength(paragraph.slice(0,paragraph.indexOf(calculationText))),
    end_byte:100+Buffer.byteLength(paragraph.slice(0,paragraph.indexOf(calculationText)))+3});
  const reference=index=>({kind:'CANDIDATE',candidate_id:rows[index].record_ref.record_id,
    concept_id:rows[index].record_ref.concept_id,evidence_span_id:evidence[index].evidence_span_id});
  rows[2].record.value.related_event_references=[reference(1)];rows[3].record.value.related_event_references=[reference(2)];
  for(const row of rows)row.record.evidence_span_ids=row.selected_evidence_span_ids;
  source_account.dated_occurrences.forEach((occurrence,index)=>occurrence.records=[structuredClone(rows[index].record)]);
  Object.assign(source_account,{scope_kind:'ANALYSIS_RUN',read_scope:{analysis_run_id:id('analysis-run',1)},
    analysis_snapshot_id:id('analysis-snapshot',1),record_count:7,occurrence_count:7});
  for(const span of evidence)span.end_byte=span.start_byte+Buffer.byteLength(span.quotation);
  fact_account.source_account_id=contentId('ordinary-chronological-account',source_account);
  fact_account.source_binding.analysis_snapshot_id=source_account.analysis_snapshot_id;
  delete fact_account.account_id;fact_account.account_id=contentId('combined-fact-account',fact_account);
  const limits={fact_account_id:fact_account.account_id,source_account_id:fact_account.source_account_id,
    source_binding:fact_account.source_binding,items:[],unbound_items:[]};
  const unitIds=[...new Set(evidence.map(s=>s.source_unit_id))];
  const source_units=unitIds.map((source_unit_id,index)=>({index,source_unit_id,text:source_unit_id===evidence[1].source_unit_id?paragraph:
    evidence.find(e=>e.source_unit_id===source_unit_id).quotation+(index===0?'. More context.':'')}));
  const request=buildCombinedGroupingPacketRequest({fact_account,source_account,
    reference_limitations:{...limits,reference_limitations_id:contentId('combined-reference-limitations',limits)},source_units,
    cases:[{case_id:'portable-contact-owner',record_ids:rows.map(r=>r.record_ref.record_id),source_indices:source_units.map(u=>u.index)}]});
  const original={...request.evidence[0],evidence_span_id:id('evidence-span',80),quotation:'Source 1. More context.'};
  original.end_byte=original.start_byte+Buffer.byteLength(original.quotation);request.evidence.push(original);
  delete request.request_id;request.request_id=contentId('combined-event-grouping-request',request);
  const quote=(record,index)=>({record_id:request.records[record].record_ref.record_id,evidence_span_id:evidence[index].evidence_span_id,
    source_unit_id:evidence[index].source_unit_id,quotation:evidence[index].quotation});
  const clean={schema:'combined-event-grouping-output/3',request_id:request.request_id,decisions:request.records.map((record,index)=>({
    record_id:record.record_ref.record_id,disposition:[2,3].includes(index)?'OWNED':'SEPARATE',
    owner_record_id:[2,3].includes(index)?request.records[1].record_ref.record_id:null,
    evidence:[quote(index,index),...([2,3].includes(index)?[quote(1,1)]:[])],rationale:'Synthetic source-bound relation.',uncertainty:[]})),
    context_edges:[],reference_resolutions:[],source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  assert.equal(validateCombinedGroupingPacket(clean,request).structural_state,'PASS');
  const output=structuredClone(clean);output.decisions[0].evidence[0]={record_id:output.decisions[0].record_id,
    evidence_span_id:original.evidence_span_id,source_unit_id:original.source_unit_id,quotation:original.quotation};
  for(const index of [2,3])output.decisions[index].evidence[1]=quote(1,2);
  return {request,output,clean,contact_owner_scope:scopeFor(request,output,[2,3])};
}
function prepared(){const f=fixture(),correction_request=helper.prepareContactOwnerCorrection(f);
  const correction_output={schema:'combined-grouping-contact-owner-correction-output/1',correction_request_id:correction_request.correction_request_id,
    operations:correction_request.targets.map(t=>({target_id:t.target_id,state:'CHECKED_REPLACEMENT',replacements:[t.allowed_replacements[0]],
      rationale:'Checked the complete paragraph and unchanged selected owner.'})),human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...f,correction_request,correction_output};}
test('same-paragraph contact correction preserves ownership and selected facts with one- and two-step typed proof',()=>{
  const f=prepared(),before=structuredClone(f),result=helper.applyContactOwnerCorrection(f);
  assert.deepEqual(result.output,f.clean);assert.deepEqual(f,before);
  assert.equal(result.receipt.changes.length,3);assert.equal(result.receipt.selected_fact_mutations,0);
  assert.equal(result.receipt.grouping_decision_mutations,0);
  assert.deepEqual(f.correction_request.targets.filter(t=>t.replacement_mode).map(t=>t.existing_typed_paths[0].references.length),[1,2]);
});
test('contact mode refuses changed owners, missing typed paths, other paragraphs and invented selected spans',()=>{
  for(const mutate of [
    f=>f.output.decisions[1].disposition='CONTEXT',
    f=>f.output.decisions[2].owner_record_id=f.output.decisions[0].record_id,
    f=>f.request.records[1].record_ref.concept_id='meeting.occurrence',
    f=>f.request.records[2].value.related_event_references=[],
    f=>f.request.records[2].value.related_event_references[0].candidate_id=f.request.records[0].record_ref.record_id,
    f=>f.request.records[3].value.related_event_references=[],
    f=>f.request.evidence[1].document_id='another-document',
    f=>f.request.evidence[1].source_unit_id=f.request.evidence[0].source_unit_id,
    f=>f.request.source_units[1].text='No matching contact here.',
    f=>f.output.decisions[2].evidence.shift(),
  ]){const f=fixture();mutate(f);delete f.request.request_id;f.request.request_id=contentId('combined-event-grouping-request',f.request);
    f.output.request_id=f.request.request_id;f.contact_owner_scope=scopeFor(f.request,f.output,[2,3]);assert.throws(()=>helper.prepareContactOwnerCorrection(f));}
});
test('contact correction cannot add operations, change facts, alter citations or turn a hold into acceptance',()=>{
  for(const mutate of [f=>f.correction_output.fact_acceptance=true,f=>f.correction_output.decisions=[],
    f=>f.correction_output.operations.push(structuredClone(f.correction_output.operations[1])),
    f=>f.correction_output.operations[1].state='HOLD',f=>f.correction_output.operations[1].replacements=[],
    f=>f.correction_output.operations[1].replacements[0].quotation+=' invented',
    f=>f.correction_output.operations[1].owner_record_id='new-owner',
    f=>f.correction_request.targets[1].existing_typed_paths=[],
  ]){const f=prepared();mutate(f);assert.throws(()=>helper.applyContactOwnerCorrection(f));}
});
test('contact correction settings require one Sol high call with no retry',()=>{
  assert.equal(runner.SETTINGS.model,'gpt-5.6-sol');assert.equal(runner.SETTINGS.reasoning,'high');
  assert.equal(runner.SETTINGS.request_retries,0);assert.equal(runner.SETTINGS.stream_retries,0);
});
const saved=path.resolve(__dirname,'../.extract-runs/bms-mirati-packet4-contact-correction-20261110');
test('actual Mirati packet keeps all sixty decisions and its prior-price meaning',
  {skip:!fs.existsSync(path.join(saved,'request.json'))},()=>{
    const f=runner.verify(saved),req=f.correction_request;
    const output={schema:'combined-grouping-contact-owner-correction-output/1',correction_request_id:req.correction_request_id,
      operations:req.targets.map(t=>({target_id:t.target_id,state:'CHECKED_REPLACEMENT',replacements:[t.allowed_replacements[0]],
        rationale:'Test only, not a saved model selection.'})),human_review:'NOT_REVIEWED',fact_acceptance:false};
    const result=helper.applyContactOwnerCorrection({request:f.request,output:f.decoded,correction_request:req,correction_output:output});
    assert.equal(result.output.decisions.length,60);assert.equal(result.receipt.changes.length,8);
    assert.deepEqual(result.output.decisions.map(({evidence,...row})=>row),f.decoded.decisions.map(({evidence,...row})=>row));
    assert.match(result.output.decisions[45].rationale,/not a new offer/);
    assert(result.receipt.subsequent_conversion.changes.every(c=>c.operation==='EXPAND_EXACT_RECORD_REFERENCE'));
    if(fs.existsSync(path.join(f.packet_directory,'contact-owner-correction-selection.json'))){
      const selected=runner.replaySelectedCorrection(f.packet_directory,f);
      assert.deepEqual(require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs')
        .recordedOutput(f.packet_directory,require('../scripts/experiments/run-metsera-grouping-packet.cjs')
          .verifyFreeze(f.packet_directory,{require_current_code:false})),selected.output);
      const files=runner.selectedCorrectionFiles(f.packet_directory);
      assert(files.includes(path.join(f.packet_directory,'contact-owner-correction-selection.json')));
      assert(files.includes(path.join(saved,'source-review.json')));
    }
  });
