'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const diagnostic=require('../scripts/experiments/prepare-audit-prose-support-diagnostic.cjs');
const {createOrdinaryAnalysisResultFixture}=require('./helpers/ordinary-analysis-result-fixture');
const profile=require('../lib/storylines/phase2-disclosure-profile').DISCLOSURE_PROCESS_PROFILE;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function saved(t,text,description){
  const value={event_date:null,relative_time:null,actors:['Board'],subject:'Transaction discussion',
    description,conditions:[],related_event_references:[]};
  const fixture=await createOrdinaryAnalysisResultFixture(t,{sourceText:text,
    extractionCandidateFactory:request=>request.source_unit.text.includes(text)?[{
      concept_id:'process.material_event',quotation:text,value,
      field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,{origin:'CURRENT_EVIDENCE',evidence_span_ids:[]}]))
    }]:[]});
  const store=JSON.parse(fs.readFileSync(path.join(fixture.sourceDirectory,'analysis/candidate-source-audit.json')));
  const model=Object.values(store.model_runs).find(row=>row.request?.candidates?.length);
  assert(model);
  const requestBytes=Buffer.from(JSON.stringify(model.request)+'\n');
  const baselineBytes=Buffer.from(diagnostic.expectedBaseline(model.request,profile));
  return {fixture,requestBytes,baselineBytes,processProfile:profile,requestSha256:sha(requestBytes),
    baselineSha256:sha(baselineBytes),version:diagnostic.VERSION,baselineProvenance:'RECONSTRUCTED_FROM_FROZEN_RENDERER'};
}
for(const [name,text,description]of [
  ['mixed prose','The Board discussed a proposed transaction.','The Board discussed a proposed transaction, but the supplied input is cut off.'],
  ['source-stated uncertainty','The Board stated that discussions did not guarantee a transaction.','The Board stated that discussions did not guarantee a transaction.'],
  ['source-stated incompleteness','The Board stated that the diligence report was incomplete and the terms were not disclosed.','The Board stated that the diligence report was incomplete and the terms were not disclosed.']
])test(`diagnostic preparation preserves ${name} without sanitisation or semantic verdict`,async t=>{
  const input=await saved(t,text,description),before=Buffer.from(input.requestBytes);
  const result=diagnostic.prepareDiagnostic(input);
  assert(result.baseline.equals(input.baselineBytes));
  assert(result.request.equals(before));
  assert(result.variant.subarray(result.variant.length-input.baselineBytes.length).equals(input.baselineBytes));
  assert(result.variant.toString().includes(description));
  assert.equal(result.receipt.improvement_established,false);
  assert.equal(result.receipt.provider_calls,0);
  assert.equal(result.receipt.fact_acceptance,false);
  assert.equal(result.receipt.baseline_provenance,'RECONSTRUCTED_FROM_FROZEN_RENDERER');
  assert.equal(result.receipt.baseline_provenance_basis,'CALLER_DECLARED_NOT_NATIVE_DISPATCH_PROOF');
  assert.match(diagnostic.RULE,/Preserve uncertainty, qualifications, non-disclosure and incompleteness/);
  assert.match(diagnostic.RULE,/mark the whole field UNSUPPORTED/);
  assert.equal(result.variant.toString().split('\n').filter(line=>line.startsWith('REQUEST_JSON:')).length,1);
});
test('complete baseline, sole payload, hashes, process binding and variant version are mandatory',async t=>{
  const input=await saved(t,'The Board met.','The Board met.');
  for(const mutate of [
    x=>{x.requestSha256='0'.repeat(64);},
    x=>{x.baselineSha256='0'.repeat(64);},
    x=>{x.version='audit-prose-support-diagnostic/2';},
    x=>{x.baselineProvenance='NATIVE_DISPATCH_PROVED';},
    x=>{x.baselineBytes=Buffer.from(x.baselineBytes.toString()+'\nREQUEST_JSON:{}');x.baselineSha256=sha(x.baselineBytes);},
    x=>{x.baselineBytes=Buffer.from(x.baselineBytes.toString().split('\n').slice(1).join('\n'));x.baselineSha256=sha(x.baselineBytes);},
    x=>{x.baselineBytes=Buffer.from(x.baselineBytes.toString().replace('Do not use tools.','Use external tools.'));x.baselineSha256=sha(x.baselineBytes);},
    x=>{const request=JSON.parse(x.requestBytes);request.candidates[0].value.description='Changed';
      x.requestBytes=Buffer.from(JSON.stringify(request));x.requestSha256=sha(x.requestBytes);},
    x=>{x.processProfile={...profile,version:'unknown'};}
  ]){
    const changed={...input};mutate(changed);
    assert.throws(()=>diagnostic.prepareDiagnostic(changed));
  }
});
test('file preparation is new-sibling only, pins exact bytes and refuses tamper, traversal and symlinks',async t=>{
  const input=await saved(t,'The Board met.','The Board met.');
  const work=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'audit-prose-diagnostic-')));
  t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
  const source=path.join(work,'inputs'),output=path.join(work,'prepared');fs.mkdirSync(source);
  const descriptor=(name,bytes)=>{fs.writeFileSync(path.join(source,name),bytes,{flag:'wx'});return {path:name,sha256:sha(bytes)};};
  const config={inputDirectory:source,outputDirectory:output,version:diagnostic.VERSION,
    baselineProvenance:input.baselineProvenance,
    request:descriptor('request.json',input.requestBytes),baseline:descriptor('prompt.txt',input.baselineBytes),
    processProfile:descriptor('profile.json',Buffer.from(JSON.stringify(profile)))};
  for(const mutate of [
    x=>{x.outputDirectory=x.inputDirectory;},
    x=>{x.outputDirectory=path.join(x.inputDirectory,'nested');},
    x=>{x.request={...x.request,path:'../request.json'};},
    x=>{x.request={...x.request,sha256:'0'.repeat(64)};}
  ]){const changed=structuredClone(config);mutate(changed);assert.throws(()=>diagnostic.prepareFiles(changed));}
  fs.symlinkSync(path.join(source,'request.json'),path.join(source,'linked.json'));
  assert.throws(()=>diagnostic.prepareFiles({...config,request:{...config.request,path:'linked.json'}}),/SYMLINK/);
  const before=fs.readFileSync(path.join(source,'request.json'));
  const receipt=diagnostic.prepareFiles(config);
  assert(fs.readFileSync(path.join(output,'baseline.txt')).equals(input.baselineBytes));
  assert(fs.readFileSync(path.join(output,'request.json')).equals(before));
  assert(fs.readFileSync(path.join(source,'request.json')).equals(before));
  assert.equal(receipt.normal_audit_store_changes,false);
  assert.equal(receipt.files['variant.txt'],sha(fs.readFileSync(path.join(output,'variant.txt'))));
  assert.throws(()=>diagnostic.prepareFiles(config),/OUTPUT_EXISTS/);
});
