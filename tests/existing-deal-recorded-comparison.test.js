'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {readRecordedCall,prepareRecordedComparison,readRecordedComparison}=require('../scripts/experiments/read-existing-deal-extraction.cjs');
const {prepareRequest}=require('../scripts/experiments/run-existing-deal-extraction.cjs');
const first=path.resolve('.extract-runs/secureworks-combined-reuse-20261017');
const second=path.resolve('.extract-runs/secureworks-combined-reuse-20261017-v2');
const available=fs.existsSync(path.join(first,'source-0-7.result.json'))&&fs.existsSync(path.join(second,'inputs.json'));

test('recorded calls reuse unchanged requests across a later source-window correction',{skip:!available},()=>{
  const input=JSON.parse(fs.readFileSync(path.join(second,'inputs.json')));
  const request=prepareRecordedComparison({input,outlineCall:{directory:first},
    detailCalls:[{directory:first,role:'source-0-7'}],owned_indices:[0,1,2,3,4,5,6,7]});
  assert.equal(request.source_units.length,121);
  assert.equal(request.candidates.length,20);
  assert.equal(request.fact_acceptance,false);
  const comparison={outlineCall:{directory:first},detailCalls:[{directory:first,role:'source-0-7'}]};
  assert.deepEqual(prepareRequest(input,'compare-0-7',comparison),request);
  const withContext=prepareRequest(input,'compare-0-7',{...comparison,includeOutlineScope:true,includeUnresolvedReferences:true});
  assert.equal(withContext.unresolved_references.length,5);
  assert.match(withContext.instructions,/explicitly unresolved cross-group link/);
  assert.deepEqual(withContext.candidates,request.candidates);
  assert.deepEqual(withContext.outline_events,request.outline_events);
  assert.equal(request.unresolved_references,undefined);
  for(const role of ['compare-7-0','compare-0-121','compare-0-999999999999999999999'])
    assert.throws(()=>prepareRequest(input,role,comparison),/COMPARISON_RANGE_INVALID/);
  assert.throws(()=>prepareRequest(input,'source-0-7',comparison),/COMPARISON_ROLE_INVALID/);
  assert.throws(()=>prepareRequest(input,'compare-0-7'),/COMPARISON_RANGE_INVALID/);
  assert.match(request.instructions,/all 121 source passages/);
  assert.doesNotMatch(JSON.stringify(request),/SOURCE_REVIEW_NO_MATERIAL_ERROR_FOUND/);
  assert.throws(()=>prepareRecordedComparison({input,outlineCall:{directory:first},
    detailCalls:[{directory:first,role:'source-0-7'}],owned_indices:[8]}),/MISSING_DETAILED_SOURCE/);
  assert.throws(()=>prepareRecordedComparison({input,outlineCall:{directory:first},
    detailCalls:[{directory:first,role:'source-0-7'},{directory:first,role:'source-0-7'}],owned_indices:[0]}),/DUPLICATE_OWNERSHIP/);
  const changed=structuredClone(input);changed.source_units[0].text+=' changed';
  assert.throws(()=>readRecordedCall({directory:first,role:'source-0-7',input:changed}));
  assert.throws(()=>readRecordedCall({directory:first,role:'../source-0-7',input}),/ROLE_INVALID/);
});

test('tampered saved normalisation cannot become comparison evidence',{skip:!available},()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'recorded-extraction-check-'));
  try {
    for(const name of fs.readdirSync(first).filter(name=>name==='inputs.json'||name.startsWith('source-0-7.')))
      fs.copyFileSync(path.join(first,name),path.join(dir,name));
    const result=JSON.parse(fs.readFileSync(path.join(dir,'source-0-7.result.json')));
    result.normalized=[];fs.writeFileSync(path.join(dir,'source-0-7.result.json'),JSON.stringify(result));
    const input=JSON.parse(fs.readFileSync(path.join(second,'inputs.json')));
    assert.throws(()=>readRecordedCall({directory:dir,role:'source-0-7',input}),/Recorded normalized changed/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('targeted correction request binds original call and exact allowed fields',{
  skip:!fs.existsSync(path.join(second,'repair-58-65-inputs.json'))},()=>{
  const input=JSON.parse(fs.readFileSync(path.join(second,'inputs.json')));
  const repair=JSON.parse(fs.readFileSync(path.join(second,'repair-58-65-inputs.json')));
  const request=prepareRequest(input,'repair-source-58-65',null,repair);
  assert.equal(request.allowed_targets.length,3);
  assert(request.allowed_targets.every(row=>row.field==='parties'));
  assert.equal(request.original_result_sha256,repair.original_result_sha256);
  assert.equal(request.fact_acceptance,false);
  assert.throws(()=>prepareRequest(input,'repair-source-0-7',null,repair),/REPAIR_ROLE_INVALID/);
  assert.throws(()=>prepareRequest(input,'repair-source-58-65',null,{...repair,original_result_sha256:'changed'}),/TARGET_CHANGED/);
});

test('recorded comparison replays exact inputs and rejects altered judgements',{
  skip:!fs.existsSync(path.join(second,'compare-16-39.result.json'))},()=>{
  const input=JSON.parse(fs.readFileSync(path.join(second,'inputs.json')));
  const comparison=JSON.parse(fs.readFileSync(path.join(second,'comparison-16-39-inputs.json')));
  const checked=readRecordedComparison({directory:second,role:'compare-16-39',input,comparison});
  assert.equal(checked.comparison.source_coverage.length,24);
  assert.equal(checked.fact_acceptance,false);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'recorded-comparison-check-'));
  try {
    for(const name of fs.readdirSync(second).filter(name=>name==='inputs.json'||name.startsWith('compare-16-39.')))
      fs.copyFileSync(path.join(second,name),path.join(directory,name));
    const result=JSON.parse(fs.readFileSync(path.join(directory,'compare-16-39.result.json')));
    result.comparison.record_checks[0].state='CONFLICTING';
    fs.writeFileSync(path.join(directory,'compare-16-39.result.json'),JSON.stringify(result));
    assert.throws(()=>readRecordedComparison({directory,role:'compare-16-39',input,comparison}),/Recorded comparison comparison changed/);
  } finally {fs.rmSync(directory,{recursive:true,force:true});}
});
