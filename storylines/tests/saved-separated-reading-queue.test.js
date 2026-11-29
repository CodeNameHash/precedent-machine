'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normaliseCodeStats}=require('../scripts/experiments/run-saved-separated-reading-queue.cjs');
test('saved code byte lengths use the original receipt while live data remains live',()=>{
  const code='/repo/lib/server/adapter.js',data='/repo/.extract-runs/source.json';
  const original={[code]:{type:'file',bytes:10,sha256:'old'},[data]:{type:'file',bytes:20,sha256:'data'}};
  const actual={[code]:{type:'file',bytes:100,sha256:'old'},[data]:{type:'file',bytes:21,sha256:'new-data'}};
  const result=normaliseCodeStats(actual,original,'/repo');
  assert.deepEqual(result[code],original[code]);assert.deepEqual(result[data],actual[data]);
  assert.equal(actual[code].bytes,100);
  assert.throws(()=>normaliseCodeStats({...actual,[code]:{type:'file',bytes:100,sha256:'changed'}},original,'/repo'),/fingerprint changed/);
  assert.throws(()=>normaliseCodeStats({...actual,'/repo/lib/new.js':{type:'file',bytes:10,sha256:'old'}},original,'/repo'),/Unrecorded code/);
});
