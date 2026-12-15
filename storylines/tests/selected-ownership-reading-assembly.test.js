'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const Module=require('node:module'),{createHash}=require('node:crypto');
const {assemble}=require('../scripts/experiments/assemble-selected-ownership-reading.cjs');
const {verifyRetainedInputs}=require('../scripts/experiments/run-selected-ownership-reading.cjs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'../.extract-runs'),configFile=path.join(root,'taleo-reading-assembly-config-20261019.json');
const policyRelative='lib/server/combined-reading-card-policy.js';
const policyHash='ac33c28eff104f88aca439aad7190adcd0968a828b104af328c8e4c7237df75b';
const boardEventId='occurrence:8e986e22bce199297d59132eaab6e47b075965ae827aa1e4498b85927f6e8b12';
const boardClaimId='combined-event-claim:0b8a5299d03c94376d19e4351f75add51cc67cb4e7ca20d986a83699c94330b3';
function isolatedModule(file,bytes,imports=new Map()){
  const selected=new Module(file,module),native=Module.createRequire(file);
  selected.filename=file;selected.paths=Module._nodeModulePaths(path.dirname(file));
  selected.require=request=>imports.get(native.resolve(request))||native(request);
  selected._compile(bytes.toString('utf8'),file);selected.loaded=true;return selected.exports;
}
function retainedPolicy(bytes,file){
  assert.equal(createHash('sha256').update(bytes).digest('hex'),policyHash);
  return isolatedModule(file,bytes);
}
function retainedCardAssembly(config){
  const frozen=verifyRetainedInputs(config.execution_directory,config.execution_hash);
  assert.equal(frozen.runtime_hashes[policyRelative],policyHash);
  const policyFile=path.join(config.execution_directory,'runtime',policyRelative);
  const policy=retainedPolicy(fs.readFileSync(policyFile),policyFile);
  const adapterFile=require.resolve('../lib/server/combined-generated-reading-adapter');
  // Pin only the adapter's historic card choice. Current source and claim validators stay active.
  const adapter=isolatedModule(adapterFile,fs.readFileSync(adapterFile),new Map([
    [require.resolve('../lib/server/combined-reading-card-policy'),policy]
  ]));
  const assemblyFile=require.resolve('../scripts/experiments/assemble-selected-ownership-reading.cjs');
  return isolatedModule(assemblyFile,fs.readFileSync(assemblyFile),new Map([[adapterFile,adapter]])).assemble;
}
function assertUnknownCessation(reading){
  const cessation=reading.draft.events.find(row=>row.id==='occurrence:810c436c29b7ccc59d08a8fb866be59545af66ce454944594b80d79aad1da499');
  assert(cessation);assert.doesNotMatch(cessation.date.label,/February 15/);
}
test('saved checked summaries reproduce with their retained card policy and retain unknown cessation timing',{skip:!fs.existsSync(configFile)},t=>{
  const temp=fs.mkdtempSync(path.join(root,'assembly-test-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const config=JSON.parse(fs.readFileSync(configFile)),destination=path.join(temp,'reading');
  const retainedAssemble=retainedCardAssembly(config),result=retainedAssemble({...config,destination});
  const prior=JSON.parse(fs.readFileSync(path.join(config.destination,'reading.json'))),next=JSON.parse(fs.readFileSync(path.join(destination,'reading.json')));
  const basis=JSON.parse(fs.readFileSync(path.join(destination,'basis.json')));
  const origins=require('../lib/server/selected-source-origins').selectedSourceOrigins({
    snapshot:basis.source_origin_snapshot,fact_account:basis.fact_account});
  assert.equal(result.events,60);assert.equal(result.held_events,1);
  assert.deepEqual(next,{...prior,source_origin_id:origins.origin_id});
  assert.equal(next.revision,prior.revision);
  assertUnknownCessation(next);
  assert.throws(()=>retainedAssemble({...config,destination}));
});
test('retained Taleo card policy refuses changed bytes',{skip:!fs.existsSync(configFile)},()=>{
  const config=JSON.parse(fs.readFileSync(configFile));
  const file=path.join(config.execution_directory,'runtime',policyRelative),bytes=fs.readFileSync(file);
  assert.throws(()=>retainedPolicy(Buffer.concat([bytes,Buffer.from('\n')]),file),{code:'ERR_ASSERTION'});
});
test('current card policy changes only the source-owned Taleo board presentation',{skip:!fs.existsSync(configFile)},t=>{
  const temp=fs.mkdtempSync(path.join(root,'assembly-test-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const config=JSON.parse(fs.readFileSync(configFile)),destination=path.join(temp,'reading');
  const result=assemble({...config,destination});
  const expected=JSON.parse(fs.readFileSync(path.join(config.destination,'reading.json')));
  const next=JSON.parse(fs.readFileSync(path.join(destination,'reading.json'))),basis=JSON.parse(fs.readFileSync(path.join(destination,'basis.json')));
  const origins=require('../lib/server/selected-source-origins').selectedSourceOrigins({snapshot:basis.source_origin_snapshot,fact_account:basis.fact_account});
  const event=expected.draft.events.find(row=>row.id===boardEventId),layout=expected.layout.events.find(row=>row.event_id===boardEventId);
  assert.equal(event.card.kind,'event');assert.equal(layout.kind,'EVENT');
  const claim=layout.claims.find(row=>row.claim_id===boardClaimId);
  assert.equal(claim.card_role,'EVENT_POINT');assert.equal(claim.detail_section,'decisions');
  event.card={kind:'board',title:event.card.title,subject:null,attendees:[],determinations:event.card.points,assessment:null,summary_label:'Key points'};
  layout.kind='BOARD';claim.card_role='BOARD_POINT';
  const {layout_id:priorLayoutId,...layoutBody}=expected.layout;
  expected.layout_id=expected.layout.layout_id=contentId('combined-lawyer-reading-layout',layoutBody);
  assert.notEqual(expected.layout_id,priorLayoutId);
  expected.source_origin_id=origins.origin_id;
  expected.revision=createHash('sha256').update(JSON.stringify({draft:expected.draft,source_account_id:expected.source_account_id,
    fact_account_id:expected.fact_account_id,event_account_id:expected.event_account_id,source_index_id:expected.source_index_id,
    layout_id:expected.layout_id,source_origin_id:origins.origin_id})).digest('hex');
  expected.viewSelections.draft_revision=expected.presentation_hints.draft_revision=expected.revision;
  assert.equal(result.events,60);assert.equal(result.held_events,1);
  assert.deepEqual(next,expected);assertUnknownCessation(next);
});
