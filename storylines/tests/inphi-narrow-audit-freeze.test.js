'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {verify}=require('../scripts/experiments/run-inphi-narrow-audit-development-v2.cjs');
const root=path.resolve(__dirname,'..'),packet=path.join(root,'.extract-runs/inphi-narrow-audit-development-20261018-v3');
test('frozen Inphi configuration and independent expectations bind exact input without calls',()=>{
  const {request,execution}=verify();
  const frozen=JSON.parse(fs.readFileSync(path.join(packet,'frozen.json')));
  assert(frozen.files['.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI/local-source-bundle.json']);
  assert(frozen.files['scripts/experiments/run-metsera-output-pilot.cjs']);
  assert(frozen.files['scripts/experiments/run-inphi-narrow-audit-development-v2.cjs']);
  assert(frozen.files['.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI/analysis/candidate-source-audit.json']);
  assert(frozen.files['.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI/analysis/phase1a-analysis.json']);
  assert(Object.keys(frozen.files).some(file=>file.includes('cli-responses/874b9378')));
  assert.throws(()=>verify(packet,'0'.repeat(64)),/preparation identity changed/);
  assert.equal(execution.provider_calls,0);assert.equal(request.candidates.length,8);
  assert(!JSON.stringify(request).includes('case_checks'));
});
test('changed settings, binary, transport policy, expectations and executor hashes refuse before reservation',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'inphi-frozen-test-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const cases=[['execution.json',r=>r.settings.model='changed'],['execution.json',r=>r.settings.binaryPath='/changed'],
    ['execution.json',r=>r.transport_configuration='retry'],['expected.json',r=>r.case_checks=[]],
    ['frozen.json',r=>r.files['scripts/experiments/run-inphi-narrow-audit-development-v2.cjs']='0'.repeat(64)]];
  for(const[file,change]of cases){
    for(const name of ['request.json','prepared.json','execution.json','expected.json','frozen.json'])fs.copyFileSync(path.join(packet,name),path.join(temp,name));
    const value=JSON.parse(fs.readFileSync(path.join(temp,file)));change(value);fs.writeFileSync(path.join(temp,file),JSON.stringify(value));
    assert.throws(()=>verify(temp),/Frozen/);assert.equal(fs.existsSync(path.join(temp,'execution')),false);
  }
});
