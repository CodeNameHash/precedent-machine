'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {encodeCombinedModelReferences}=require('../lib/server/combined-model-reference-codec');
const {convertSelectedValueCopy:convert}=require('../lib/server/combined-grouping-selected-value-conversion');
const {validateCombinedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
function fixture(){
  const id=(kind,n)=>`${kind}:${String(n).padStart(64,'0')}`;
  const values=[{actors:['Buyer','CEO'],subject:'Buyer requested a meeting that week.'},{meeting_label:'Meeting that week'},{meeting_label:'Earlier board meeting'}];
  const records=values.map((value,index)=>({record_ref:{record_id:id('candidate',index),occurrence_id:id('occurrence',index),
    concept_id:index?'meeting.occurrence':'contact.event',record_kind:'DRAFT_PROPOSAL',selected_revision_id:id('revision',index)},
    value,evidence_span_ids:[id('evidence-span',index)]}));
  const evidence=records.map((record,index)=>({evidence_span_id:record.evidence_span_ids[0],source_unit_id:id('source-unit',index),
    document_id:id('document',1),start_byte:index*100,end_byte:index*100+10,quotation:JSON.stringify(record.value)}));
  const quote=index=>({record_id:records[index].record_ref.record_id,evidence_span_id:evidence[index].evidence_span_id,
    source_unit_id:evidence[index].source_unit_id,quotation:evidence[index].quotation});
  const issue={unresolved_reference_id:id('unresolved-reference',1),related_record_ref:records[0].record_ref,
    allowed_target_fields:['related_event_references'],evidence:evidence[0]};
  const body={schema:'combined-event-grouping-request/3',instructions:'Portable selected-value copy fixture.',records,evidence,reference_limitations:[issue],context_reference_limitations:[],
    source_units:evidence.map(span=>({source_unit_id:span.source_unit_id,text:span.quotation})),owned_record_ids:records.map(r=>r.record_ref.record_id),
    context_record_ids:[],existing_context_anchors:[],prior_event_ids:[]};
  const request={...body,request_id:contentId('combined-event-grouping-request',body)};
  const clean={schema:'combined-event-grouping-output/3',request_id:request.request_id,
    decisions:records.map((record,index)=>({record_id:record.record_ref.record_id,disposition:'SEPARATE',owner_record_id:null,
      evidence:[quote(index)],rationale:'Source-supported separate activity.',uncertainty:[]})),context_edges:[],
    reference_resolutions:[{unresolved_reference_id:issue.unresolved_reference_id,owner_record_ref:records[0].record_ref,
      selected_value:records[0].value,state:'PROPOSED_TARGETS',target_field:'related_event_references',proposed_target_record_refs:[records[1].record_ref],
      evidence:[quote(0),quote(1)],rationale:'The source identifies the requested meeting.',reference_list_complete:false}],
    source_examination:'MODEL_REPORTED_ONLY',human_review:'NOT_REVIEWED',fact_acceptance:false};
  validateCombinedGroupingPacket(clean,request);
  const raw=structuredClone(clean);raw.reference_resolutions[0].selected_value=structuredClone(records[2].value);
  return {raw,clean,binding:{request,...encodeCombinedModelReferences(request)}};
}
test('one exact other-record copy restores only the pinned owner value',()=>{
  const {raw,clean,binding}=fixture(),before=structuredClone(raw),result=convert(raw,binding);
  assert.deepEqual(result.output,clean);assert.deepEqual(raw,before);assert.equal(result.validation.structural_state,'PASS');
  assert.equal(result.receipt.changes.length,1);assert.equal(result.receipt.selected_fact_mutations,0);
  assert.equal(result.receipt.grouping_decision_mutations,0);assert.equal(result.receipt.human_review,'NOT_REVIEWED');
});
test('unknown values, wrong owner, missing endpoint proof, source changes and extra repairs refuse',()=>{
  for(const mutate of [
    x=>x.raw.reference_resolutions[0].selected_value={meeting_label:'Invented'},
    x=>x.raw.reference_resolutions[0].owner_record_ref=x.binding.request.records[1].record_ref,
    x=>x.raw.reference_resolutions[0].evidence.pop(),
    x=>x.raw.reference_resolutions[0].evidence[0].quotation+=' invented',
    x=>x.binding.request.source_units[0].text='Different source',
    x=>x.binding.request.records[0].required_unresolved=true,
    x=>x.raw.reference_resolutions[0].state='UNRESOLVED',
    x=>x.raw.reference_resolutions[0].target_field='invented',
    x=>x.raw.reference_resolutions[0].selected_value=x.binding.request.records[0].value,
    x=>x.raw.decisions[0].evidence[0].quotation+=' invented',
    x=>x.binding.request.records.push(structuredClone(x.binding.request.records[2])),
  ]){const next=fixture();mutate(next);assert.throws(()=>convert(next.raw,next.binding));}
});
const directory=path.resolve(__dirname,'../.extract-runs/bms-karuna-grouping-sol-20261110/packets/combined-event-grouping-request:ccf44a8643cfcc7fb91eb4e5e9a00509ed6c4c2c5a57041ebd8944ee77083e54');
test('saved Karuna output keeps every ownership decision, context edge and proposed target',
  {skip:!fs.existsSync(path.join(directory,'parsed.json'))},()=>{
    const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name+'.json'))),raw=read('parsed').output,before=structuredClone(raw);
    const result=convert(raw,{request:read('request'),model_request:read('model-request'),reference_binding:read('reference-binding')});
    assert.deepEqual(raw,before);assert.equal(result.validation.structural_state,'PASS');
    assert.deepEqual(result.output.decisions,read('decoded-output').decisions);
    assert.deepEqual(result.output.context_edges,read('decoded-output').context_edges);
    assert.equal(result.receipt.changes[0].path,'reference_resolutions[0].selected_value');
    assert.equal(result.receipt.subsequent_conversion.changes.length,39);
  });
