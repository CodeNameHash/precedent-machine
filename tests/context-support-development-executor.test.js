'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {verifyPacket,evaluate,runCase}=require('../scripts/experiments/run-context-support-development.cjs');
test('frozen two-case authority retains exact source and independent expectations',()=>{
  const frozen=verifyPacket();assert.deepEqual(frozen.cases.map(c=>c.id),['kcs','qts']);
  assert.equal(frozen.settings.max_calls,2);assert.equal(frozen.expected_sent_to_model,false);
});
test('transport failure consumes one case and cannot retry or reopen it',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'context-support-executor-test-'));let calls=0;
  const transport=async options=>{
    calls++;assert.equal(options.timeoutMs,600000);
    assert(options.args.some(v=>v.includes('request_max_retries=0,stream_max_retries=0')));
    assert(options.args.includes('shell_tool'));assert(options.args.includes('web_search="disabled"'));
    assert(!options.stdin.includes('material_checks'));
    assert(!options.stdin.includes('historical_refused_candidate_indices'));
    throw Error('TEST_OFFLINE_FAILURE');
  };
  const result=await runCase('kcs',{directory,transport});
  assert.equal(result.provider_calls,1);assert.match(result.failure,/TEST_OFFLINE_FAILURE/);
  await assert.rejects(runCase('kcs',{directory,transport}),/EEXIST/);assert.equal(calls,1);
  assert(fs.existsSync(path.join(directory,'kcs/transport-failure.json')));
  assert.equal(fs.readdirSync(path.join(directory,'kcs/responses')).filter(f=>f.endsWith('.json')).length,1);
  await assert.rejects(runCase('inphi',{directory,transport}));assert.equal(calls,1);
});
test('empty output and original context-only candidates do not pass mechanical checks',()=>{
  assert.equal(evaluate({candidates:[],unresolved_references:[],proposed_coverage:{state:'COMPLETE',concept_ids:[]}},{}).mechanical_checks,'REFUSED');
  const frozen=verifyPacket();
  for(const item of frozen.cases){
    const request=JSON.parse(fs.readFileSync(item.original.request_path));
    const output=JSON.parse(JSON.parse(fs.readFileSync(item.original.response_path)).response.final_response);
    const result=evaluate(output,request);assert.equal(result.mechanical_checks,'REFUSED');
    assert(result.failures.includes('CONTEXT_FIELD_SUPPORT_INVALID'));
    assert.equal(result.model_repair_proved,false);assert.equal(result.fact_acceptance,false);
  }
});
