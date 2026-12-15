'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {verifyCombinedExtractionResult}=require('../scripts/experiments/verify-combined-extraction-result.cjs');
const {prepareFullBackground,sourceReadingRequest}=require('../scripts/experiments/prepare-metsera-full-background.cjs');
const {combinedRequest}=require('../scripts/experiments/metsera-combined-extraction.cjs');
const {batchRequest}=require('../scripts/experiments/run-metsera-batch-diagnostic.cjs');
const {requestFor,validateResult}=require('../scripts/experiments/run-metsera-full-background.cjs');
const {compactBatchEvidence}=require('../scripts/experiments/compact-batch-evidence.cjs');
let input;
const get=()=>input||(input=prepareFullBackground());
test('all95 source passages are owned once, intact, with only earlier context',()=>{
  const inputs=get();
  assert.deepEqual(inputs.windows.flatMap(row=>row.owned_indices),Array.from({length:95},(_,i)=>i));
  assert.equal(inputs.windows.filter(row=>row.reuse).length,4);
  for(const window of inputs.windows) {
    const request=combinedRequest(inputs,window.id,batchRequest);
    assert.deepEqual(request.groups.filter(row=>row.extraction_role==='OWNED')
      .flatMap(row=>row.source_units.map(unit=>unit.sequence_index)),window.owned_indices);
    assert(window.indices.filter(index=>!window.owned_indices.includes(index))
      .every(index=>index<window.owned_indices[0]));
    assert(Buffer.byteLength(JSON.stringify(request))<1500000);
    assert(!Object.hasOwn(request,'baseline'));
  }
});
test('the independent reading receives source only, without corrected examples or detailed outputs',()=>{
  const inputs=get(),request=sourceReadingRequest(inputs);
  assert.deepEqual(Object.keys(request),['purpose','instructions','source_bundle_sha256','source_units','fact_acceptance']);
  assert.deepEqual(request.source_units.map(row=>row.index),Array.from({length:95},(_,i)=>i));
  assert.doesNotMatch(request.instructions,/11-to-17 August|Reuse previous IDs|audit observations|closing-delay\/funding/);
  assert.equal(request.fact_acceptance,false);
});

test('changed saved output cannot be newly pinned as a genuine reused run',()=>{
  const directory=path.join(__dirname,'../.extract-runs/extraction-combined-20260913');
  const windowId='counterproposal-origin',read=suffix=>fs.readFileSync(path.join(directory,windowId+suffix),'utf8');
  const inputBytes=fs.readFileSync(path.join(directory,'inputs.json'),'utf8');
  const input={experiment:JSON.parse(inputBytes),windowId,inputBytes,
    reservation:JSON.parse(read('.reservation.json')),request:JSON.parse(read('.request.json')),
    final:read('.final.txt'),result:JSON.parse(read('.result.json'))};
  const changed=structuredClone(input);
  changed.result.output.group_outputs[0].output.candidates=[];
  assert.throws(()=>verifyCombinedExtractionResult(changed),/SAVED_OUTPUT_MISMATCH/);
  const replaced=structuredClone(input);
  replaced.result.normalized=[];
  assert.throws(()=>verifyCombinedExtractionResult(replaced),/SAVED_NORMALISATION_MISMATCH/);
});

test('compact response encoding expands to the same actual facts and evidence',()=>{
  const inputs=get(),id='counterproposal-origin';
  const result=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/extraction-combined-20260913',id+'.result.json')));
  const encoded=compactBatchEvidence(result.output);
  assert(Buffer.byteLength(JSON.stringify(encoded))<Buffer.byteLength(JSON.stringify(result.output)));
  assert.deepEqual(validateResult(inputs,id,encoded).normalized,result.normalized);
  assert.throws(()=>requestFor(inputs,id),/NEW_CALL_NOT_ALLOWED/);
  assert.equal(requestFor(inputs,'source-0-7').wire_format,'shared-evidence/1');
});
