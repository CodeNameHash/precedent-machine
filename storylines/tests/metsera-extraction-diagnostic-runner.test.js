'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {executionBinding,runGroup}=require('../scripts/experiments/run-metsera-extraction-diagnostic.cjs');
const source=path.join(__dirname,'../.extract-runs/extraction-diagnostic-20260913/inputs.json');
const available=fs.existsSync(source);

function fixture(t,approved=true) {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'diagnostic-runner-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  fs.copyFileSync(source,path.join(directory,'inputs.json'));
  if(approved)fs.writeFileSync(path.join(directory,'authority.json'),JSON.stringify({state:'APPROVED',
    approval_text:'Synthetic test authority. Not authority for a real model call.',binding:executionBinding(directory)}));
  return directory;
}

function controlledTransport(t,observed,outputFor) {
  return async invocation=>{
    t.after(()=>fs.rmSync(invocation.cwd,{recursive:true,force:true}));
    const request=JSON.parse(invocation.stdin);
    observed.push(request);
    const output=outputFor?outputFor(request):{candidates:[],unresolved_references:[],
      member_coverage:request.source_units.map(unit=>({source_unit_id:unit.source_unit_id,state:'PARTIAL',concept_ids:[]}))};
    const final=JSON.stringify(output);
    fs.writeFileSync(invocation.args[invocation.args.indexOf('--output-last-message')+1],final);
    return {exitCode:0,stderr:'',stdout:[
      {type:'thread.started',thread_id:'synthetic-test'},
      {type:'turn.started'},
      {type:'item.completed',item:{type:'agent_message',text:final}},
      {type:'turn.completed',usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,
        output_tokens:1,reasoning_output_tokens:0}}
    ].map(JSON.stringify).join('\n')};
  };
}

test('execution refuses missing approval, changed approval, changed inputs and unknown groups before dispatch',
  {skip:!available},async t=>{
    const directory=fixture(t,false);
    let calls=0;
    const options={directory,transport:async()=>{calls++;throw Error('MUST_NOT_DISPATCH');}};
    await assert.rejects(runGroup('september-8-proposals',0,options),/APPROVAL_REQUIRED/);
    assert.deepEqual(fs.readdirSync(directory),['inputs.json']);
    const binding=executionBinding(directory);
    fs.writeFileSync(path.join(directory,'authority.json'),JSON.stringify({state:'APPROVED',approval_text:'Test',
      binding:{...binding,group_call_ceiling:6}}));
    await assert.rejects(runGroup('september-8-proposals',0,options),/APPROVAL_MISMATCH/);
    fs.writeFileSync(path.join(directory,'authority.json'),JSON.stringify({state:'APPROVED',approval_text:'Test',binding}));
    await assert.rejects(runGroup('../outside',0,options),/GROUP_UNKNOWN/);
    await assert.rejects(runGroup('september-8-proposals',3,options),/GROUP_UNKNOWN/);
    fs.appendFileSync(path.join(directory,'inputs.json'),' ');
    await assert.rejects(runGroup('september-8-proposals',0,options),/INPUT_CHANGED/);
    assert.equal(calls,0);
  });

test('all five controlled responses retain prior-only source, raw output and separate normalised results',
  {skip:!available},async t=>{
    const directory=fixture(t),observed=[];
    const options={directory,transport:controlledTransport(t,observed)};
    await assert.rejects(runGroup('september-8-proposals',1,options),/ENOENT/);
    assert.equal(observed.length,0);
    const inputs=JSON.parse(fs.readFileSync(source,'utf8'));
    for(const window of inputs.windows) {
      for(let index=0;index<window.section_manifest.structural_groups.length;index++) {
        const result=await runGroup(window.id,index,options);
        assert.equal(result.state,'NORMALISED_NOT_ACCEPTED');
        const prefix=path.join(directory,`${window.id}.group-${index}`);
        const saved=JSON.parse(fs.readFileSync(prefix+'.result.json','utf8'));
        assert.equal(saved.fact_acceptance,false);
        assert.equal(saved.normalized.runtime_ready,false);
        assert.deepEqual(saved.output,JSON.parse(fs.readFileSync(prefix+'.final.txt','utf8')));
        assert(fs.existsSync(prefix+'.transport.json'));
        await assert.rejects(runGroup(window.id,index,options),/EEXIST/);
      }
    }
    assert.equal(observed.length,5);
    assert.deepEqual(observed.map(request=>request.prior_context.source_units.map(unit=>unit.sequence_index)),
      [[],[45],[45,46,47],[],[63]]);
    assert(observed.every(request=>!JSON.stringify(request).includes('baseline_snapshot_id')));
  });

test('invalid last-group output is preserved but not accepted, and its slot cannot be retried',
  {skip:!available},async t=>{
    const directory=fixture(t),observed=[];
    const id='september-13-14-negotiations';
    await runGroup(id,0,{directory,transport:controlledTransport(t,observed)});
    const options={directory,transport:controlledTransport(t,observed,()=>({candidates:[],unresolved_references:[],member_coverage:[]}))};
    await assert.rejects(runGroup(id,1,options),/COVERAGE_INVALID/);
    const prefix=path.join(directory,id+'.group-1');
    assert(fs.existsSync(prefix+'.parsed.json'));
    assert(fs.existsSync(prefix+'.failure.json'));
    assert.equal(fs.existsSync(prefix+'.result.json'),false);
    await assert.rejects(runGroup(id,1,options),/EEXIST/);
    assert.equal(observed.length,2);
  });

test('changed prior output is rejected against its raw response before the next dispatch',
  {skip:!available},async t=>{
    const directory=fixture(t),observed=[];
    const id='september-13-14-negotiations';
    const options={directory,transport:controlledTransport(t,observed)};
    await runGroup(id,0,options);
    const file=path.join(directory,id+'.group-0.result.json');
    const result=JSON.parse(fs.readFileSync(file,'utf8'));
    result.output.member_coverage[0].state='COMPLETE';
    fs.writeFileSync(file,JSON.stringify(result));
    await assert.rejects(runGroup(id,1,options),/PRIOR_OUTPUT_CHANGED/);
    assert.equal(observed.length,1);
    assert.equal(fs.existsSync(path.join(directory,id+'.group-1.reservation.json')),false);
  });
