'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {bindingOptions,localPath}=require('../scripts/experiments/run-existing-deal-reading.cjs');
const {freezeRequest}=require('../scripts/experiments/run-combined-reading-generation.cjs');

test('existing-deal execution requires its bound config and original input hash',()=>{
  for(const binding of [null,{}, {existing_deal_inputs:{config:{}}}])
    assert.throws(()=>bindingOptions(binding),/binding required/);
  const config={input_file:'.extract-runs/example/inputs.json'};
  const result=bindingOptions({existing_deal_inputs:{config,input_sha256:'hash'},
    preparation_file:'.extract-runs/example/preparation.json',limits:{whole_account_budget:'budget'}});
  assert.deepEqual(result,{config,preparation_file:'.extract-runs/example/preparation.json',
    limits:{whole_account_budget:'budget'}});
});

test('execution paths cannot escape local extraction storage',()=>{
  for(const value of [null,'','/tmp/other','.extract-runs/../other'])
    assert.throws(()=>localPath(value));
});

test('new reading calls record explicit authority while old default stays unchanged',()=>{
  const parent=fs.mkdtempSync(path.resolve('.extract-runs/reading-authority-test-'));
  const request={request_id:'request',binding:{source_binding:{}},events:[],records:[],evidence_bank:[],source_units:[]};
  try {
    for(const [name,approval] of [['new','One bounded call under the approved existing-deal plan.'],['old',undefined]]) {
      const directory=path.join(parent,name);
      freezeRequest({directory,request,selection:{},...(approval?{approval}:{})});
      const frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json')));
      assert.equal(frozen.authorised_calls,1);
      if(approval)assert.equal(frozen.approval,approval);
      else assert.match(frozen.approval,/selected Metsera events on 13 September 2026/);
      for(const file of fs.readdirSync(directory))fs.unlinkSync(path.join(directory,file));
      fs.rmdirSync(directory);
    }
    assert.throws(()=>freezeRequest({directory:path.join(parent,'invalid'),request,approval:''}),/APPROVAL_DESCRIPTION_INVALID/);
    assert.equal(fs.existsSync(path.join(parent,'invalid')),false);
  } finally {fs.rmdirSync(parent);}
});
