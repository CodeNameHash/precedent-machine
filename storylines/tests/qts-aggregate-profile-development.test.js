'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict');
const {prepare}=require('../scripts/experiments/run-qts-aggregate-profile-development.cjs');
const {modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
test('aggregate profile development preserves the entire original source/context and freezes distinct expected meanings',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/qts-blackstone-2021-evaluation-first-pass-source-v1')) return;
  const {request,parent,expected}=prepare();
  const unchanged=structuredClone(request);
  for(const key of ['extraction_profile','prompt_template','request_digest'])unchanged[key]=parent[key];
  assert.deepEqual(unchanged,parent);
  assert.equal(request.extraction_profile.process_contract_version,'storylines-process-extraction/2.5.0');
  assert.equal(request.request_digest,modelRequestDigest(request));
  assert.deepEqual(expected.required_counts.map(row=>row.reported_count),[3,2]);
  assert(expected.prohibited.includes('total five parties'));
});
test('saved single-call aggregate result retains source-reviewed cohort meaning without event expansion',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/qts-aggregate-profile-development-20261018')) return;
  const dir=path.resolve(__dirname,'../.extract-runs/qts-aggregate-profile-development-20261018');
  const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name+'.json')));
  const response=read('response'),prepared=read('prepared'),result=read('result'),review=read('source-review'),reading=read('reading');
  assert.equal(createHash('sha256').update(fs.readFileSync(path.join(dir,'response.json'))).digest('hex'),review.response_sha256);
  assert.equal(result.calls,1);assert.equal(result.retries,0);
  assert.deepEqual(response.output.candidates.map(c=>[c.value.activity_kind,c.value.reported_count,c.value.count_unit]),
    [['NDA',3,'PARTIES'],['INFORMATION_AND_DISCUSSIONS',2,'PARTIES']]);
  for(const row of response.output.candidates){
    assert(prepared.request.source_unit.text.includes(row.quotation));
    assert.equal(row.value.period,'between late 2019 and early 2021');
  }
  const nda=response.output.candidates[0].value;
  assert.deepEqual(nda.known_participants,['Blackstone']);
  assert(nda.conditions.some(x=>x.includes('customary standstill')));
  assert(nda.conditions.some(x=>x.startsWith('None of these non-disclosure agreements')));
  assert(response.output.candidates[1].value.activity_description.includes('two other parties'));
  assert.equal(response.output.unresolved_references[0].reference_text,'as discussed further below');
  assert.deepEqual(reading.events,[]);assert.equal(reading.total_unique_parties,null);
  assert.equal(review.outcome,'PASS_BOUNDED_SOURCE_REVIEW');assert.equal(review.qualification,false);
});
