'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {bindingOptions,localPath}=require('../scripts/experiments/run-separated-deal-reading.cjs');
const {prepare}=require('../scripts/experiments/prepare-separated-deal-reading.cjs');
test('separated reading requires its explicit selection, never an ordinary basis',()=>{
  for(const binding of [null,{}, {schema:'reviewed-grouping-reading-basis/1'},
    {schema:'reviewed-separated-grouping-reading-basis/1',separated_inputs:{config:{}}}])
    assert.throws(()=>bindingOptions(binding));
  const separated_inputs={config:{product_directory:'.extract-runs/source'},preparation_file:'.extract-runs/original.json',review_file:'.extract-runs/review.json'};
  assert.deepEqual(bindingOptions({schema:'reviewed-separated-grouping-reading-basis/1',separated_inputs,limits:{}}),{...separated_inputs,limits:{}});
  assert.throws(()=>localPath('/tmp/outside-reading'));
});
test('preparation refuses a review outside local evidence before any replay or call',async()=>{
  await assert.rejects(prepare({config:{},preparation_file:'.extract-runs/missing.json',review_file:'/tmp/not-authorised.json'}));
});
