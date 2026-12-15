'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const harness=require('./helpers/inphi-final-account-concision-harness');
const fixed=require('../scripts/experiments/prepare-inphi-final-account-concision.cjs');
const runner=require('../scripts/experiments/run-combined-account-summary.cjs');
const summary=require('../lib/server/combined-reading-account-summary');
const {createMeasuredConcisionPlan}=require('../lib/server/combined-summary-concision-plan');
const {fixture}=require('./helpers/combined-reading-account-summary-fixture');

const repository=path.resolve(__dirname,'..'),outline='.extract-runs/inphi-source-outline-20261019',
  sourceUnits=JSON.parse(fs.readFileSync(path.join(repository,'.extract-runs/inphi-reviewed-connected-reading-input-20261027-v1/source_units.json')));
function copied(t){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-concision-outline-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'.extract-runs'),{recursive:true});fs.cpSync(path.join(repository,outline),path.join(root,outline),{recursive:true});return root;
}
const words=(count,label='word')=>Array.from({length:count},(_,index)=>label+index).join(' ');
function fixedState({oversize=false}={}){
  const events=Array.from({length:106},(_,index)=>{
    const hidden=index<15,cardWords=hidden?31:index<21?38:37,detailWords=index<92?59:58;
    return {id:`occurrence:${String(index).padStart(64,'0')}`,timeline_visibility:hidden?'DETAIL_ONLY':'VISIBLE',
      card:{kind:'event',title:words(cardWords,`card${index}-`),points:[]},
      detail:{discussion:[{text:words(detailWords,`detail${index}-`)}],advice:[],decisions:[],terms:[],follow_up:[]}};
  });
  const token=new WeakMap(),basis={draft_correction_input:token,layout:{events:events.map(event=>({event_id:event.id,claims:[]}))},
    event_account:{events:events.map(event=>({event_id:event.id,claims:[]}))}},reading={revision:'reading:fixed',draft:{events}};
  return {oversize,token,committed:{manifest:{manifest_id:'manifest:fixed'}},stage:{current:{basis,reading},correctionInput:token,
    source_units:Array.from({length:76},(_,index)=>({index,source_unit_id:`unit:${index}`,text:`source ${index}`})),canonical_bytes:Buffer.from('canonical')},
    outline:{source_outline:{output:{events:[]}},hashes:{outline:'a'.repeat(64)}}};
}
async function withFixedRoot(t,state,fn){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-concision-fixed-')));t.after(()=>{
    if(fs.existsSync(root))for(const entry of fs.readdirSync(path.join(root,'.extract-runs'),{withFileTypes:true}))if(entry.isDirectory())fs.chmodSync(path.join(root,'.extract-runs',entry.name),0o700);
    fs.rmSync(root,{recursive:true,force:true});
  });
  fs.mkdirSync(path.join(root,'.extract-runs'));harness.setState(state);
  const real=fs.realpathSync;fs.realpathSync=function(value,...args){return path.resolve(value)===repository?root:real.call(this,value,...args);};
  try{return await fn(root);}finally{fs.realpathSync=real;}
}
test('fixed outline replay accepts only the exact current 76 source texts and saved provider result',()=>{
  const loaded=harness.loadFixedSourceOutline(repository,sourceUnits);
  assert.equal(sourceUnits.length,76);assert.equal(loaded.source_outline.output.schema,'source-event-skeleton/1');
  assert.equal(Object.keys(loaded.hashes).length,8);
});
test('fixed outline replay rejects changed source text, result, transport and symlink inputs',t=>{
  for(const mutation of ['source','result','transport','symlink']){
    const root=copied(t),dir=path.join(root,outline);
    if(mutation==='source'){
      const request=JSON.parse(fs.readFileSync(path.join(dir,'source-outline.request.json')));request.source_units[0].text+=' changed';
      fs.writeFileSync(path.join(dir,'source-outline.request.json'),JSON.stringify(request));
    }else if(mutation==='result'){
      const result=JSON.parse(fs.readFileSync(path.join(dir,'source-outline.result.json')));result.output.events[0].summary+=' changed';
      fs.writeFileSync(path.join(dir,'source-outline.result.json'),JSON.stringify(result));
    }else if(mutation==='transport'){
      const transport=JSON.parse(fs.readFileSync(path.join(dir,'source-outline.transport.json')));transport.stdout+='changed';
      fs.writeFileSync(path.join(dir,'source-outline.transport.json'),JSON.stringify(transport));
    }else{fs.unlinkSync(path.join(dir,'source-outline.parsed.json'));fs.symlinkSync(path.join(repository,outline,'source-outline.parsed.json'),path.join(dir,'source-outline.parsed.json'));}
    assert.throws(()=>harness.loadFixedSourceOutline(root,sourceUnits),/CONCISION_(?:OUTLINE|INPUT)_INVALID/);
  }
});
test('fixed outline replay binds frozen request, inputs, reservation and every frozen file',t=>{
  for(const mutation of ['request-pin','input-pin','reservation','file-pin']){
    const root=copied(t),dir=path.join(root,outline),frozenFile=path.join(dir,'frozen.json'),frozen=JSON.parse(fs.readFileSync(frozenFile));
    if(mutation==='request-pin')frozen.request_sha256='0'.repeat(64);
    if(mutation==='input-pin')frozen.input_sha256='0'.repeat(64);
    if(mutation==='reservation'){
      const reservation=JSON.parse(fs.readFileSync(path.join(dir,'source-outline.reservation.json')));reservation.request_sha256='0'.repeat(64);
      fs.writeFileSync(path.join(dir,'source-outline.reservation.json'),JSON.stringify(reservation));
    }
    if(mutation==='file-pin')frozen.files[0].sha256='0'.repeat(64);
    if(mutation!=='reservation')fs.writeFileSync(frozenFile,JSON.stringify(frozen));
    assert.throws(()=>harness.loadFixedSourceOutline(root,sourceUnits),/CONCISION_(?:OUTLINE|INPUT)_INVALID/);
  }
});
test('fixed outline replay rejects a coherently resealed mutable package',t=>{
  const root=copied(t),dir=path.join(root,outline),requestFile=path.join(dir,'source-outline.request.json'),inputFile=path.join(dir,'inputs.json'),
    frozenFile=path.join(dir,'frozen.json'),reservationFile=path.join(dir,'source-outline.reservation.json'),crypto=require('node:crypto'),digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const request=JSON.parse(fs.readFileSync(requestFile)),inputs=JSON.parse(fs.readFileSync(inputFile));request.coherent_reseal=true;inputs.coherent_reseal=true;
  fs.writeFileSync(requestFile,JSON.stringify(request));fs.writeFileSync(inputFile,JSON.stringify(inputs));
  const frozen=JSON.parse(fs.readFileSync(frozenFile)),reservation=JSON.parse(fs.readFileSync(reservationFile));
  frozen.request_sha256=digest(requestFile);frozen.input_sha256=digest(inputFile);reservation.request_sha256=frozen.request_sha256;reservation.source_inputs_sha256=frozen.input_sha256;
  fs.writeFileSync(frozenFile,JSON.stringify(frozen));fs.writeFileSync(reservationFile,JSON.stringify(reservation));
  assert.throws(()=>harness.loadFixedSourceOutline(root,sourceUnits),/CONCISION_OUTLINE_INVALID/);
});
test('normal account-summary packer builds one exact measured concision scope without provider use',()=>{
  const f=fixture('EVENT'),{canonical_bytes,...core}=f.input.basis,current_detail_witness={reading_revision:f.input.reading.revision,
    basis_sha256:require('node:crypto').createHash('sha256').update(JSON.stringify(core)).digest('hex'),events:core.layout.events.map(event=>({event_id:event.event_id,
      claims:structuredClone(core.event_account.events.find(row=>row.event_id===event.event_id).claims),placements:structuredClone(event.claims)}))},
    common={...f.input,output_mode:'EDIT_ONLY',current_detail_witness},clarity=summary.buildCombinedReadingAccountSummaryRequest({...common,instruction_version:'ACCOUNT_CLARITY_V1'}),
    ids=clarity.events.map(event=>event.event_id),plan=createMeasuredConcisionPlan({request:clarity,partitions:[ids]}),
    request=summary.buildCombinedReadingAccountSummaryRequest({...common,instruction_version:'ACCOUNT_CONCISION_V1',concision_plan:plan}),
    scope=summary.createCombinedReadingAccountSummaryScope(request,ids),packed=runner.packCombinedAccountSummaryRequest(request,scope);
  assert.equal(packed.model_input.concision_plan.plan_id,plan.plan_id);assert.equal(packed.scope.scope_id,scope.scope_id);
  assert.equal(packed.sizes.prompt_bytes,Buffer.byteLength(packed.prompt));assert.equal(packed.sizes.prompt_characters,packed.prompt.length);
  assert.throws(()=>runner.packCombinedAccountSummaryRequest(request,scope,{}),/PACK_ARGUMENT_INVALID/);
});
test('production wrapper is fixed and refuses all caller arguments',async()=>{
  await assert.rejects(fixed.prepareAndSaveFixedInphiAccountConcision('override'),/ARGUMENTS_INVALID/);
  assert.deepEqual(Object.keys(fixed),['prepareAndSaveFixedInphiAccountConcision']);
});
test('zero-argument fixed wrapper publishes the exact visible-only preparation and reuses it',async t=>withFixedRoot(t,fixedState(),async root=>{
  const first=await harness.prepare(),directory=path.join(root,'.extract-runs/inphi-final-account-concision-preparation-20261027-v1');
  assert.equal(first.reused,false);assert.equal(first.provider_calls,0);assert.equal(first.directory,directory);
  const names=fs.readdirSync(directory).sort();assert.equal(names.at(-1)!==undefined,true);assert(names.includes('frozen.json'));
  const frozen=JSON.parse(fs.readFileSync(path.join(directory,'frozen.json'))),plan=JSON.parse(fs.readFileSync(path.join(directory,'concision-plan.json'))),
    hidden=JSON.parse(fs.readFileSync(path.join(directory,'sealed-hidden-keep.json'))),basis=JSON.parse(fs.readFileSync(path.join(directory,'basis.json')));
  assert.deepEqual(frozen.measurements,{events:106,visible_events:91,hidden_events:15,visible_card_words:3373,hidden_card_words:465,
    total_card_words:3838,detail_words:6240,target_card_words:2400});
  assert.equal(frozen.required_visible_card_reduction,973);assert.equal(plan.current_card_words,3373);assert.equal(plan.required_reduction,973);
  assert.equal(plan.scopes[0].event_ids.length,91);assert.equal(plan.excluded_keep_event_ids.length,15);assert.equal(hidden.event_ids.length,15);
  assert.equal(Object.hasOwn(basis,'draft_correction_input'),false);
  const refusal=path.join(repository,'.extract-runs',`inphi-concision-runner-refusal-${process.pid}-${Date.now()}`);
  fs.cpSync(directory,refusal,{recursive:true});
  try{
    await assert.rejects(runner.run({directory:path.relative(repository,refusal),authorised_request_id:frozen.request_id}),/FROZEN_OR_AUTHORITY_CHANGED/);
    assert.equal(fs.existsSync(path.join(refusal,'generation.reservation.json')),false);
  }finally{fs.chmodSync(refusal,0o700);fs.rmSync(refusal,{recursive:true,force:true});}
  const second=await harness.prepare();assert.equal(second.reused,true);assert.equal(second.preparation_id,first.preparation_id);
}));
test('fixed wrapper canonicalises interleaved hidden reading rows to request event order',async t=>{
  const state=fixedState(),rows=state.stage.current.reading.draft.events;
  state.request_events=[...rows.slice(15),...rows.slice(0,15)];
  await withFixedRoot(t,state,async root=>{
    await harness.prepare();
    const directory=path.join(root,'.extract-runs/inphi-final-account-concision-preparation-20261027-v1'),
      plan=JSON.parse(fs.readFileSync(path.join(directory,'concision-plan.json'))),request=JSON.parse(fs.readFileSync(path.join(directory,'request.json')));
    assert.deepEqual(plan.excluded_keep_event_ids,request.events.slice(91).map(event=>event.event_id));
    assert.deepEqual(plan.scopes[0].event_ids,request.events.slice(0,91).map(event=>event.event_id));
  });
});
test('fixed wrapper writes nothing when the whole visible-only packet is over limit',async t=>withFixedRoot(t,fixedState({oversize:true}),async root=>{
  const result=await harness.prepare();assert.equal(result.state,'WHOLE_ACCOUNT_PACKET_EXCEEDS_LIMIT');assert.equal(result.provider_calls,0);
  assert.equal(fs.existsSync(path.join(root,'.extract-runs/inphi-final-account-concision-preparation-20261027-v1')),false);
}));
test('fixed wrapper refuses partial, symlink and foreign output without replacing it',async t=>{
  for(const kind of ['partial','symlink','foreign'])await withFixedRoot(t,fixedState(),async root=>{
    const directory=path.join(root,'.extract-runs/inphi-final-account-concision-preparation-20261027-v1');
    if(kind==='symlink')fs.symlinkSync(os.tmpdir(),directory);
    else {fs.mkdirSync(directory);fs.writeFileSync(path.join(directory,kind==='partial'?'request.json':'foreign.txt'),kind);}
    await assert.rejects(harness.prepare(),/INPHI_REVIEWED_CONNECTED_READING_(?:COMMITTED_OUTPUT|CONCISION_OUTPUT)_INVALID/);
    if(kind==='symlink')assert.equal(fs.lstatSync(directory).isSymbolicLink(),true);
    else assert.equal(fs.readFileSync(path.join(directory,kind==='partial'?'request.json':'foreign.txt'),'utf8'),kind);
  });
});
