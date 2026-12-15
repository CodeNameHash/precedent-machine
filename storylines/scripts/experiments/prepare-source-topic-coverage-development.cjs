'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/source-topic-coverage-development-v2-20261019');
const {prepareSourceTopicCoverageReview}=require('../../lib/storylines/source-topic-coverage-review');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(path.join(root,f)));
function control(complete){
  const text='On June 3, the board met to consider refinancing. The directors discussed the September debt maturity and the need to retain the listing. They requested revised financing terms.';
  const source={document_id:'synthetic-topic-control',start_byte:0,end_byte:Buffer.byteLength(text),text,text_sha256:sha(text)};
  source.source_unit_id='source-unit:'+sha(`${source.document_id}:0:${source.end_byte}`);
  const evidence={document_id:source.document_id,source_unit_id:source.source_unit_id,start_byte:0,end_byte:source.end_byte,
    quotation:text,quotation_sha256:sha(text),verification_state:'EXACT_UNIQUE_MATCH'};
  evidence.evidence_span_id=contentId('evidence-span',evidence);
  const values=[['meeting.occurrence',{meeting_date:'June 3',meeting_body:'board of directors',subject:complete?'Refinancing, September debt maturity and need to retain the listing':'Refinancing'}],
    ['governance.decision',{decision_date:'June 3',decision_maker:'board of directors',decision:'The directors requested revised financing terms.'}]];
  const candidates=values.map(([concept_id,value])=>{const body={concept_id,value,document_id:source.document_id,source_unit_id:source.source_unit_id,
    evidence,producer_model_run_id:'synthetic-control',extraction_profile_id:'synthetic',extraction_profile_version:'1'};
    return {...body,candidate_id:contentId('candidate',body),disposition:'resolved'};});
  return {scope_id:complete?'diagnostic-control-b':'diagnostic-control-a',source_units:[source],candidates};
}
function build(){
  const base='.extract-runs/qts-checked-response-development-20261019/';
  const snapshot=read(base+'saved-output-validation.json').snapshot,ids=read(base+'input.json').ordered_section.source_unit_ids;
  return [control(false),control(true),{scope_id:'qts-two-source-fresh-2.6-diagnostic',
    source_units:snapshot.source_units.filter(u=>ids.includes(u.source_unit_id)),candidates:snapshot.candidates}];
}
function prepare(){
  assert(!fs.existsSync(directory),'TOPIC_DIAGNOSTIC_ALREADY_PREPARED');
  const inputs=build(),requests=inputs.map(prepareSourceTopicCoverageReview);
  fs.mkdirSync(directory,{mode:0o700});const save=(name,value)=>saveExclusive(path.join(directory,name),value);
  inputs.forEach((input,i)=>{save(`case-${i}-input.json`,input);save(`case-${i}-request.json`,requests[i]);});
  save('expected.json',{schema:'source-topic-diagnostic-expectations/1',not_sent_to_model:true,
    cases:[{index:0,synthetic:true,required_missing_topics:['September debt maturity','need to retain the listing'],
      already_represented:['June 3 board meeting about refinancing','request for revised financing terms'],missing_detail_can_attach_to_existing_meeting:true},
    {index:1,synthetic:true,required_missing_topics:[],all_source_topics_represented:true},
    {index:2,synthetic:false,known_missing_topics:['standalone business prospects and performance','moving quickly to avoid disruption and rumours or leaks'],
      preserve_existing_conditions:true,do_not_turn_discussion_into_causal_reason:true,scope:'Only the two supplied units, not the complete Background'}],
    acceptance:false,publication:false});
  const originalFiles=['.extract-runs/source-topic-coverage-development-20261019/prepared.json',
    '.extract-runs/source-topic-coverage-development-20261019/expected.json',
    '.extract-runs/source-topic-coverage-development-20261019/case-0-response.json',
    '.extract-runs/source-topic-coverage-development-20261019/case-0-failure.json',
    '.extract-runs/qts-two-source-omission-20261019/frozen.json',
    '.extract-runs/qts-two-source-omission-20261019/packet-0.json.response.json',
    '.extract-runs/qts-two-source-omission-20261019/source-review.json',
    '.extract-runs/qts-checked-response-development-20261019/saved-output-validation.json',
    '.extract-runs/qts-checked-response-development-20261019/input.json'];
  const dependencies=Object.keys(require.cache).filter(f=>f.startsWith(root+path.sep)&&!f.includes('/node_modules/'));
  const files=[...originalFiles,...dependencies.map(f=>path.relative(root,f))];
  const bindings=Object.fromEntries([...new Set(files)].map(f=>[f,sha(fs.readFileSync(path.join(root,f)))]));
  const localFiles=fs.readdirSync(directory).map(f=>path.relative(root,path.join(directory,f)));
  for(const f of localFiles)bindings[f]=sha(fs.readFileSync(path.join(root,f)));
  save('prepared.json',{schema:'source-topic-coverage-development/1',stage:'PREPARED_NOT_EXECUTED',
    files:bindings,cases:requests.map((r,i)=>({index:i,request_digest:r.request_digest,bytes:Buffer.byteLength(JSON.stringify(r))})),
    proposed_call_cap:3,retries:0,requires_frozen_execution_driver:true,model_calls:0,application:false,acceptance:false,publication:false});
  return {directory,prepared_sha256:sha(fs.readFileSync(path.join(directory,'prepared.json'))),cases:requests.map(r=>Buffer.byteLength(JSON.stringify(r))),model_calls:0};
}
module.exports={control,build,prepare,directory};
if(require.main===module)console.log(JSON.stringify(prepare()));
