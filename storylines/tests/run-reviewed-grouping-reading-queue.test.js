'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execute,fingerprint,POLICY}=require('../scripts/experiments/run-reviewed-grouping-reading-queue.cjs');

function fixture(t,count=4) {
  const temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'reading-queue-test-')));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const directory=path.join(temp,'queue'),input=path.join(temp,'source.json');
  fs.writeFileSync(input,'{"source":"unchanged"}');
  const calls={prepare:0,freeze:[],run:[],active:0,max:0};
  const account={policy:POLICY,budget_id:'budget',event_account_id:'events',totals:{card_words:2400,detail_words:15000}};
  const prepared={binding:{binding_id:'basis',limits:{whole_account_budget:POLICY}},requests:Array.from({length:count},(_,index)=>({
    schema:'storylines-combined-reading-generation-request/1.5.0',request_id:`request-${index}`,event_ids:[`event-${index}`],
    reading_budget:{account,batch:{card_words:10,title_words:4,summary_words:6,detail_words:100}}}))};
  const saveExclusive=(file,value)=>fs.writeFileSync(file,JSON.stringify(value),{flag:'wx'});
  const deps={snapshot:()=>fingerprint([input]),saveExclusive,
    prepare:async options=>{calls.prepare++;assert.deepEqual(options,{preparation_file:'final/reviewed-preparation.json',limits:{whole_account_budget:POLICY}});return structuredClone(prepared);},
    freezeRequest:({directory,request,selection,pack_references,approval})=>{
      assert.equal(pack_references,true);calls.freeze.push(request.request_id);fs.mkdirSync(directory);
      saveExclusive(path.join(directory,'request.json'),request);saveExclusive(path.join(directory,'frozen.json'),{selection,...(approval?{approval}:{})});
    },
    verifyBatch:(directory,current)=>{
      const request=JSON.parse(fs.readFileSync(path.join(directory,'request.json'))),binding=JSON.parse(fs.readFileSync(path.join(directory,'reviewed-grouping-binding.json')));
      assert.deepEqual(request,current.requests[binding.batch_index]);
      assert.deepEqual(binding,{...current.binding,batch_index:binding.batch_index,batch_request_id:request.request_id});
    },
    run:async({directory})=>{
      const request=JSON.parse(fs.readFileSync(path.join(directory,'request.json')));
      saveExclusive(path.join(directory,'generation.reservation.json'),{request_id:request.request_id});
      calls.run.push(request.request_id);calls.active++;calls.max=Math.max(calls.max,calls.active);
      await new Promise(resolve=>setImmediate(resolve));calls.active--;
      return {state:'STRUCTURE_VALID',request_id:request.request_id};
    }};
  const options={directory,preparation_file:'final/reviewed-preparation.json',account_budget:POLICY,max_concurrency:3};
  return {options,deps,calls,prepared,input,directory,ids:prepared.requests.map(row=>row.request_id)};
}

test('freeze once prepares one exact account, saves all batches and does not call provider',async t=>{
  const f=fixture(t),result=await execute(f.options,f.deps);
  assert.equal(result.state,'FROZEN_NO_CALL');assert.equal(f.calls.prepare,1);assert.deepEqual(f.calls.freeze,f.ids);
  assert.deepEqual(f.calls.run,[]);assert.equal(result.fact_acceptance,false);
  assert.equal(result.reading_budget.policy,POLICY);
});
test('existing-deal queue retains explicit authority on every bounded call',async t=>{
  const f=fixture(t),freeze=f.deps.freezeRequest,seen=[];
  f.deps.approval='Approved existing-deal reuse, one call per batch.';
  f.deps.freezeRequest=args=>{seen.push(args.approval);return freeze(args);};
  await execute({...f.options,existing_config_file:'explicit-existing-inputs.json'},f.deps);
  assert.deepEqual(seen,f.ids.map(()=>f.deps.approval));
  assert.equal(f.calls.prepare,1);assert.deepEqual(f.calls.run,[]);
  const file=path.join(f.directory,'batch-01/frozen.json'),frozen=JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file,JSON.stringify({...frozen,approval:'Changed authority'}));
  await assert.rejects(execute({...f.options,mode:'run',authorised_request_ids:f.ids},f.deps),/APPROVAL_CHANGED/);
  assert.deepEqual(f.calls.run,[]);
});
test('run freshly prepares once for the entire queue, bounds concurrency and never repeats a call',async t=>{
  const f=fixture(t,13);await execute(f.options,f.deps);f.calls.prepare=0;
  const result=await execute({...f.options,mode:'run',authorised_request_ids:f.ids},f.deps);
  assert.equal(f.calls.prepare,1);assert.equal(f.calls.max,3);assert.deepEqual(f.calls.run,f.ids);
  assert.equal(result.provider_attempts,13);assert.equal(result.outcomes.length,13);
  assert.equal(result.state,'COMPLETED_FOR_SOURCE_REVIEW');assert.equal(result.outputs_current,true);
  await assert.rejects(execute({...f.options,mode:'run',authorised_request_ids:f.ids},f.deps),/REPEAT_REFUSED/);
  assert.equal(f.calls.run.length,13);
});
test('a provider failure is preserved without retry and does not erase other returned batches',async t=>{
  const f=fixture(t);await execute(f.options,f.deps);
  const run=f.deps.run;f.deps.run=async args=>{const output=await run(args);if(output.request_id==='request-1')throw Error('EXACT_SAVED_FAILURE');return output;};
  const result=await execute({...f.options,mode:'run',authorised_request_ids:f.ids},f.deps);
  assert.deepEqual(result.failed_batches,[1]);assert.equal(result.outcomes[1].error,'EXACT_SAVED_FAILURE');
  assert.equal(result.state,'COMPLETED_WITH_FAILURES');assert.equal(result.provider_attempts,4);assert.equal(new Set(f.calls.run).size,4);
});
test('source changes during preparation prevent all freezes and calls',async t=>{
  const f=fixture(t),prepare=f.deps.prepare;
  f.deps.prepare=async args=>{const value=await prepare(args);fs.writeFileSync(f.input,'changed');return value;};
  await assert.rejects(execute(f.options,f.deps),/INPUT_CHANGED/);
  assert.deepEqual(f.calls.freeze,[]);assert.deepEqual(f.calls.run,[]);assert.equal(fs.existsSync(f.directory),false);
});
test('changes during one freeze prevent the next freeze and preserve the first saved request',async t=>{
  const f=fixture(t),freeze=f.deps.freezeRequest;
  f.deps.freezeRequest=args=>{freeze(args);fs.writeFileSync(f.input,'changed');};
  await assert.rejects(execute(f.options,f.deps),/INPUT_CHANGED/);
  assert.deepEqual(f.calls.freeze,['request-0']);assert.equal(fs.existsSync(path.join(f.directory,'batch-00/request.json')),true);
  assert.deepEqual(f.calls.run,[]);
});
test('changes before a run refuse saved fingerprints even when request IDs remain unchanged',async t=>{
  const f=fixture(t);await execute(f.options,f.deps);fs.writeFileSync(f.input,'changed');
  await assert.rejects(execute({...f.options,mode:'run',authorised_request_ids:f.ids},f.deps),/FROZEN_QUEUE_CHANGED/);
  assert.deepEqual(f.calls.run,[]);
});
test('an input change during a call stops all later dispatch and marks existing outputs non-current',async t=>{
  const f=fixture(t);await execute(f.options,f.deps);const run=f.deps.run;
  f.deps.run=async args=>{fs.writeFileSync(f.input,'changed');return run(args);};
  const result=await execute({...f.options,mode:'run',max_concurrency:1,authorised_request_ids:f.ids},f.deps);
  assert.equal(result.state,'STOPPED_INPUT_CHANGED');assert.equal(result.outputs_current,false);
  assert.deepEqual(f.calls.run,['request-0']);assert.equal(result.unstarted_batches.length,3);
});
test('wrong authority, absent account budget and duplicate request IDs cannot call or freeze',async t=>{
  const f=fixture(t);await assert.rejects(execute({...f.options,account_budget:undefined},f.deps),/EXPLICIT_OPTIONS/);
  await assert.rejects(execute({...f.options,mode:'run'},f.deps),/EXACT_CALL_AUTHORITY/);
  for(const max_concurrency of [0,4,1.5])await assert.rejects(execute({...f.options,max_concurrency},f.deps),/EXPLICIT_OPTIONS/);
  f.prepared.requests[1].request_id=f.prepared.requests[0].request_id;
  await assert.rejects(execute(f.options,f.deps),/DUPLICATE_OR_EMPTY_REQUEST/);
  f.prepared.requests[1].request_id='unique';delete f.prepared.requests[1].reading_budget;
  await assert.rejects(execute(f.options,f.deps),/ACCOUNT_BUDGET_MISSING_OR_MIXED/);
  assert.equal(f.calls.freeze.length,0);assert.equal(f.calls.run.length,0);
});
test('fingerprints detect same-length byte edits, additions, removals and reject symlinks',t=>{
  const f=fixture(t),folder=path.dirname(f.input),before=fingerprint([folder]);
  fs.writeFileSync(f.input,'{"source":"CHANGED!!"}');assert.notDeepEqual(fingerprint([folder]),before);
  const changed=fingerprint([folder]),extra=path.join(folder,'extra');fs.writeFileSync(extra,'new');assert.notDeepEqual(fingerprint([folder]),changed);
  fs.unlinkSync(extra);assert.deepEqual(fingerprint([folder]),changed);
  fs.symlinkSync(f.input,extra);assert.throws(()=>fingerprint([folder]),/UNSAFE_INPUT_PATH/);
});
