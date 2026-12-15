'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const {resolveProcessValuesForProfile}=require('../lib/storylines/process-profile-runtime');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const root=path.resolve(__dirname,'..'),packet='.extract-runs/kcs-qts-field-support-development-20261018';
const execution='.extract-runs/kcs-qts-field-support-development-execution-20261018';
const bytes=file=>fs.readFileSync(path.join(root,file)),read=file=>JSON.parse(bytes(file));
const sha=value=>createHash('sha256').update(value).digest('hex');
const hashes={kcs:'9ebf8b19e9354a4926b50d5e096f9376b4b138e9a03b6db77ac2b3019106c67c',
  qts:'55df5b4f393316afe456560fe0c37e531c47e91b092f0adf91c4f5a2dbef8b6c'};
const load=id=>({request:read(packet+'/'+id+'.request.json'),output:read(execution+'/'+id+'/response.json').output});

test('saved two-result regression retains frozen hashes and request bindings, without qualification',()=>{
  const frozen=read(packet+'/frozen.json');
  for(const [file,hash]of Object.entries(frozen.files))assert.equal(sha(bytes(packet+'/'+file)),hash,file);
  for(const [id,hash]of Object.entries(hashes)){
    assert.equal(sha(bytes(execution+'/'+id+'/response.json')),hash);
    const {request,output}=load(id),result=read(execution+'/'+id+'/result.json');
    assert.equal(request.request_digest,modelRequestDigest(request));
    assert.equal(result.request_digest,request.request_digest);
    assert.equal(sha(request.source_unit.text),request.source_unit.text_sha256);
    assert.equal(request.extraction_profile.version,'2.1.0');
    assert.equal(request.prompt_template.version,'1.2.0');
    assert.equal(result.candidate_count,output.candidates.length);
    assert.equal(result.fact_acceptance,false);assert.equal(result.publication,false);
    for(const candidate of output.candidates){
      assert(candidate.quotation.length>0);
      assert.equal(request.source_unit.text.split(candidate.quotation).length-1,1);
      for(const evidence of Object.values(candidate.field_evidence))
        for(const prohibited of read(packet+'/'+id+'.expected.json').prohibited_field_evidence_span_ids)
          assert(!evidence.evidence_span_ids.includes(prohibited));
    }
  }
});

test('KCS prior-only reimbursement details retain exact eligible prior support and unknown negotiation dates',()=>{
  const {request,output}=load('kcs'),row=output.candidates[0];
  const span='evidence-span:c4421eebba018b1868421c86450d88fa8eab42c4b7564f384dbf96c83c534dc5';
  const support=request.section_context.unresolved_references.find(item=>item.evidence_span_id===span);
  assert(support);assert.notEqual(support.evidence_role,'CONTEXT_ONLY');
  assert.equal(support.evidence.verification_state,'EXACT_UNIQUE_MATCH');
  assert.equal(sha(support.evidence.quotation),support.evidence.quotation_sha256);
  assert(support.evidence.quotation.includes('CPRL would remit $1.4 billion to KCS'));
  assert(support.evidence.quotation.includes('KCS’s termination of the CN agreement'));
  for(const field of ['actors','position_owner','subject','disclosed_position','conditions'])
    assert.deepEqual(row.field_evidence[field],{origin:'PRIOR_CONTEXT',evidence_span_ids:[span]});
  assert.deepEqual(row.value.actors,['CPRL','KCS']);assert.equal(row.value.position_owner,'CPRL');
  assert(row.value.disclosed_position.includes('$1.4 billion'));
  assert.equal((row.value.disclosed_position.match(/\$700\.0 million/g)||[]).length,2);
  for(const candidate of output.candidates.filter(c=>c.concept_id==='negotiation.event')){
    assert.equal(candidate.value.negotiation_date,null);assert.equal(candidate.value.relative_time,null);
  }
});

test('KCS five same-unit anchors match full unique targets and resolve under unchanged default policy',()=>{
  const {request,output}=load('kcs'),before=JSON.stringify(output);
  const references=output.candidates.flatMap(row=>Object.values(row.value).flatMap(value=>Array.isArray(value)?value:[value]))
    .filter(value=>value?.kind==='SOURCE_ANCHOR');
  assert.equal(references.length,5);
  for(const ref of references)assert.equal(output.candidates.filter(target=>
    target.concept_id===ref.concept_id&&target.quotation===ref.quotation).length,1);
  const resolve=proposals=>resolveProcessValuesForProfile({profile:request.extraction_profile,proposals,
    unit:request.source_unit,contextPacket:request.section_context,verifyQuotation});
  const resolved=resolve(output.candidates);
  assert.deepEqual(resolved.unresolved_owner_indexes,[]);
  assert.deepEqual(resolved.generated_unresolved_references,[]);
  const shortened=structuredClone(output.candidates);
  shortened[4].value.meeting_reference.quotation='The KCS board convened a meeting on the same day';
  assert(resolve(shortened).unresolved_owner_indexes.includes(4));
  assert.equal(JSON.stringify(output),before);
});

test('QTS records an extant required position, not first demand or borrowed meeting dates',()=>{
  const {request,output}=load('qts'),rows=output.candidates,position=rows[5];
  assert.equal(rows.length,12);
  assert(request.extraction_profile.concepts['negotiation.event'].semantics.includes('or negotiating position'));
  assert(request.source_unit.text.includes('Blackstone was requiring Mr. Williams to agree to'));
  assert.equal(position.concept_id,'negotiation.event');assert.equal(position.value.negotiation_date,null);
  assert.equal(position.value.relative_time,'at the time of the executive session');
  assert.equal(position.value.position_owner,'Blackstone');
  assert(position.value.disclosed_position.includes('retention of 90%'));
  assert(!/first|new demand|agreed to/.test(position.value.disclosed_position));
  for(const row of rows){
    for(const [field,value]of Object.entries(row.value))if(field.endsWith('_date')&&field!=='written_opinion_date')assert.equal(value,null);
    for(const evidence of Object.values(row.field_evidence))assert.deepEqual(evidence,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]});
  }
  assert(rows[3].value.description.includes('without members of Company management'));
  assert(rows[4].value.disclosed_substance.includes('pro rata'));
  assert(rows[4].value.disclosed_substance.includes('immediately following the partnership merger'));
  assert.deepEqual(rows.slice(7,9).map(row=>row.value.adviser),['Morgan Stanley','Jefferies']);
  for(const row of rows.slice(7,9)){
    assert.equal(row.value.written_opinion_date,'June 6, 2021');
    assert.equal(row.value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');
    assert(row.value.disclosed_conclusion.includes('other than Parent and its affiliates'));
    assert(row.value.qualifications[0].includes('qualifications and limitations'));
  }
  assert(rows[10].value.decision_action.includes('approved the mergers'));
  assert(rows[11].value.decision_action.includes('recommended approval'));
  assert.equal(output.proposed_coverage.state,'PARTIAL');
  assert(output.unresolved_references.some(ref=>ref.reference_text.includes('CONTEXT_ONLY')));
});
