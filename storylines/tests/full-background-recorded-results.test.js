'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {verifyFullBackgroundRecordedResult,readFullBackgroundDetailedResults}
  =require('../scripts/experiments/read-full-background-results.cjs');
const directory=path.resolve(__dirname,'../.extract-runs/extraction-full-background-20260913');
function fixture(role='source-0-7') {
  const read=suffix=>fs.readFileSync(path.join(directory,role+suffix),'utf8');
  return {role,input_bytes:fs.readFileSync(path.join(directory,'inputs.json'),'utf8'),
    request_bytes:read('.request.json'),reservation:JSON.parse(read('.reservation.json')),
    transport:JSON.parse(read('.transport.json')),final:read('.final.txt'),
    result:JSON.parse(read('.format-converted-result.json'))};
}
test('saved format conversion retains actual response and exact normalised facts',()=>{
  const input=fixture(),checked=verifyFullBackgroundRecordedResult(input);
  assert.deepEqual(checked.normalized,input.result.normalized);
  assert.deepEqual(checked.format_conversion,input.result.format_conversion);
  assert.equal(checked.decoder_version,input.result.decoder_version);
  assert.equal(checked.fact_acceptance,false);
  for(const field of ['output','normalized','usage']) {
    const changed=structuredClone(input);changed.result[field]=[];
    assert.throws(()=>verifyFullBackgroundRecordedResult(changed),/RECORDED_(RESPONSE|FACTS)_CHANGED/);
  }
  const changed=fixture();changed.request_bytes+=' ';
  assert.throws(()=>verifyFullBackgroundRecordedResult(changed),/REQUEST_CHANGED/);
});
test('partial results declare missing windows and never claim source examination',()=>{
  const result=readFullBackgroundDetailedResults({directory,allow_partial:true});
  assert(result.calls.some(row=>row.role==='source-0-7'));
  assert(result.calls.some(row=>row.reused));
  assert.equal(new Set(result.owned_source_unit_indices).size,result.owned_source_unit_indices.length);
  assert.equal(result.source_examination,'NOT_ESTABLISHED');
  assert.equal(result.fact_acceptance,false);
  if(result.missing_windows.length)assert.throws(()=>readFullBackgroundDetailedResults({directory}),/WINDOWS_MISSING/);
});
