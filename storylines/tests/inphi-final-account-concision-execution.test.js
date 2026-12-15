'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const Module=require('node:module');
const {createHash}=require('node:crypto');
const {createRequire}=require('node:module');
const realRunner=require('../scripts/experiments/run-combined-account-summary.cjs');
const accountSummary=require('../lib/server/combined-reading-account-summary');
const {createMeasuredConcisionPlan}=require('../lib/server/combined-summary-concision-plan');
const {fixture:summaryFixture}=require('./helpers/combined-reading-account-summary-fixture');

const FILE=path.resolve(__dirname,'../scripts/experiments/run-inphi-final-account-concision.cjs');
const realRequire=createRequire(FILE),sha=value=>createHash('sha256').update(value).digest('hex'),json=value=>Buffer.from(JSON.stringify(value));
const SETTINGS={model:'fixed',reasoning:'medium',request_retries:0,stream_retries:0};
const DEPENDENCIES={'scripts/experiments/run-combined-account-summary.cjs':'a'.repeat(64)};
const PREP='.extract-runs/inphi-final-account-concision-preparation-20261027-v1';
const AUTH='.extract-runs/inphi-final-account-concision-authority-20261027-v1.json';
const EXEC='.extract-runs/inphi-final-account-concision-execution-20261027-v1';
const RESULT='.extract-runs/inphi-final-account-concision-result-20261027-v1';
const INPUT='.extract-runs/inphi-reviewed-connected-reading-input-20261027-v1';
const ROUTE_DEPENDENCIES=['lib/server/combined-summary-concision-plan.js','scripts/experiments/immutable-committed-directory.cjs',
  'scripts/experiments/assemble-inphi-reviewed-connected-reading.cjs'];

function save(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,Buffer.isBuffer(value)?value:json(value));}
function fixture(root){
  const canonical=Buffer.from('fixed canonical source'),canonicalHash=sha(canonical);
  for(const file of ROUTE_DEPENDENCIES)save(path.join(root,file),fs.readFileSync(path.resolve(__dirname,'..',file)));
  const eventId='occurrence:'+'1'.repeat(64),hiddenId='occurrence:'+'2'.repeat(64),requestId='combined-reading-account-summary-request:'+'3'.repeat(64),
    planId='combined-summary-concision-plan:'+'4'.repeat(64),scopeId='combined-reading-account-summary-scope:'+'5'.repeat(64),
    preparationId='inphi-final-account-concision-preparation:'+'6'.repeat(64),manifestId='local-inphi-reviewed-connected-reading-input-manifest:'+'7'.repeat(64),
    plan={schema:'combined-summary-concision-plan/1',plan_id:planId,scopes:[{event_ids:[eventId]}],excluded_keep_event_ids:[hiddenId]},
    request={schema:'combined-reading-account-summary-request/2',request_id:requestId,instruction_version:'ACCOUNT_CONCISION_V1',
      binding:{source_binding:{canonical_sha256:canonicalHash}},
      source_units:[{index:0,source_unit_id:'source-unit:'+'8'.repeat(64),text:'source'}],source_outline:{value:{output:{events:[]}}},
      events:[{event_id:eventId},{event_id:hiddenId}],concision_plan:plan},scope={scope_id:scopeId,event_ids:[eventId]},
    files={
      'basis.json':json({basis:true}),'concision-plan.json':json(plan),'current-detail-witness.json':json({witness:true}),
      'generation.prompt.txt':Buffer.from('fixed prompt'),'model-input.json':json({scope,input:true}),
      'model-reference-binding.json':json({binding:true}),'model-request.json':json({model:true}),'reading.json':json({revision:'reading:fixed'}),
      'request.json':json(request),'sealed-hidden-keep.json':json({request_id:requestId,reading_revision:'reading:fixed',event_ids:[hiddenId]})};
  const frozen={schema:'inphi-final-account-concision-preparation/1',state:'PREPARED_NOT_AUTHORISED',request_id:requestId,plan_id:planId,
    input_manifest_id:manifestId,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)])),outline_hashes:{},sizes:{},
    measurements:{events:2,visible_events:1,hidden_events:1,visible_card_words:10,hidden_card_words:2,total_card_words:12,detail_words:20,target_card_words:2400},
    required_visible_card_reduction:0,maximum_calls:1,retries:0,provider_calls:0,writes:11,fact_acceptance:false,human_review:'NOT_REVIEWED',
    publication:false,immutable:true,preparation_id:preparationId};
  for(const [name,bytes]of Object.entries(files))save(path.join(root,PREP,name),bytes);save(path.join(root,PREP,'frozen.json'),frozen);
  const manifest={schema:'local-inphi-reviewed-connected-reading-input-manifest/1',manifest_id:manifestId,pins:{canonical_bytes:canonicalHash}};
  save(path.join(root,INPUT,'canonical_bytes.bin'),canonical);save(path.join(root,INPUT,'input-manifest.json'),manifest);
  save(path.join(root,INPUT,'save-receipt.json'),{schema:'local-inphi-reviewed-connected-reading-manifest-save/1',manifest_id:manifestId,
    files:{'canonical_bytes.bin':canonicalHash,'input-manifest.json':sha(json(manifest))}});
  const frozenBytes=fs.readFileSync(path.join(root,PREP,'frozen.json')),
    authority={schema:'inphi-final-account-concision-execution-authority/1',authorised_by:'Ben Goodchild',
      authorisation:'EXPLICIT_YES_TO_EXACT_FROZEN_PACKET',preparation_directory:PREP,preparation_frozen_sha256:sha(frozenBytes),preparation_id:preparationId,
      request_id:requestId,plan_id:planId,input_manifest_id:manifestId,scope_id:scopeId,
      generation_files:Object.fromEntries(['request.json','model-input.json','model-request.json','model-reference-binding.json','generation.prompt.txt']
        .map(name=>[name,frozen.files[name]])),execution_directory:EXEC,result_directory:RESULT,settings:SETTINGS,dependency_hashes:DEPENDENCIES,
      route_dependency_hashes:Object.fromEntries(ROUTE_DEPENDENCIES.map(file=>[file,sha(fs.readFileSync(path.resolve(__dirname,'..',file)))])),
      adapter_sha256:sha(fs.readFileSync(FILE)),maximum_calls:1,retries:0,application_policy:'VALIDATE_ONLY_NO_APPLY_NO_SELECTION',
      fact_acceptance:false,human_review_state:'NOT_REVIEWED',publication:false};
  save(path.join(root,AUTH),authority);return{files,frozen,authority,request,plan,scope,canonical};
}
function load(root,{changeProjection=false,runFailure=false,mutateAfterReplay=false}={}){
  const state={prepare:0,freeze:0,run:0,replay:0},prepared=fixture(root),execution=path.join(root,EXEC);
  const correctionInput={private:true},reconstructed={basis:{...JSON.parse(prepared.files['basis.json']),draft_correction_input:correctionInput},
    reading:JSON.parse(prepared.files['reading.json']),source_units:prepared.request.source_units,canonical_bytes:prepared.canonical,
    correction_input:correctionInput,input_manifest_id:prepared.frozen.input_manifest_id,provider_calls:0,writes:0};
  const api={SETTINGS,dependencyHashes:()=>structuredClone(DEPENDENCIES),async prepare(options,dependencies){state.prepare++;await dependencies.loadInput();return{
      request:prepared.request,scope:prepared.scope,model_input:JSON.parse(prepared.files['model-input.json']),
      encoded:{model_request:JSON.parse(prepared.files['model-request.json']),reference_binding:JSON.parse(prepared.files['model-reference-binding.json'])},
      prompt:prepared.files['generation.prompt.txt'].toString(),input_options:options,input:{input_files:{}},dependency_hashes:DEPENDENCIES};},
    async freeze({directory},dependencies){state.freeze++;await dependencies.loadInput();fs.mkdirSync(execution,{recursive:true});
      for(const name of ['request.json','model-input.json','model-request.json','model-reference-binding.json','generation.prompt.txt'])
        save(path.join(execution,name),changeProjection&&name==='generation.prompt.txt'?Buffer.from('changed'):prepared.files[name]);
      save(path.join(execution,'frozen.json'),{schema:'combined-account-summary-experiment/2',generation_id:'generation:fixed',request_id:prepared.request.request_id,
        maximum_calls:1,fact_acceptance:false,human_review_state:'NOT_REVIEWED',settings:SETTINGS,dependency_hashes:DEPENDENCIES,
        request_sha256:prepared.frozen.files['request.json'],model_input_sha256:prepared.frozen.files['model-input.json'],
        model_request_sha256:prepared.frozen.files['model-request.json'],reference_binding_sha256:prepared.frozen.files['model-reference-binding.json'],
        prompt_sha256:prepared.frozen.files['generation.prompt.txt']});return{directory};},
    async run(){state.run++;if(runFailure){save(path.join(execution,'generation.reservation.json'),{authorised_calls:1});throw Error('NATIVE_FAILED');}
      for(const [name,value]of Object.entries({
      'generation.reservation.json':{authorised_calls:1},'generation.transport.json':{exitCode:0,stdout:'ok'},'generation.final.txt':'{}',
      'generation.parsed.json':{output:{}},'generation.decoded.json':{output:{}},
      'generation.result.json':{source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false}}))save(path.join(execution,name),value);
      return{state:'RECORDED_FOR_SOURCE_REVIEW',provider_calls:1,preview_selected:false,validation:{structural:'PASS'},usage:{input_tokens:1}};},
    replayRecordedScope(){state.replay++;const names=['frozen.json','request.json','model-input.json','model-request.json','model-reference-binding.json',
      'generation.prompt.txt','generation.reservation.json','generation.transport.json','generation.final.txt','generation.parsed.json',
      'generation.decoded.json','generation.result.json'],file_sha256=Object.fromEntries(names.map(name=>[name,sha(fs.readFileSync(path.join(execution,name)))]));
      if(mutateAfterReplay)fs.appendFileSync(path.join(execution,'generation.result.json'),' ');
      return{scope:prepared.scope,output:{},receipt:{directory:EXEC,file_sha256,source_semantics:'NOT_CHECKED',
        human_review_state:'NOT_REVIEWED',fact_acceptance:false}};}};
  const source=fs.readFileSync(FILE,'utf8').replace("const ROOT=path.resolve(__dirname,'../..');",'const ROOT=globalThis.__root;');
  const module={exports:{}},sandbox={__root:root,Buffer,console,process,setTimeout,clearTimeout,structuredClone};
  const customRequire=id=>id==='./run-combined-account-summary.cjs'?api:id==='./run-metsera-output-pilot.cjs'?{SETTINGS}:
    id==='../../storylines/lib/server/combined-reading-account-summary'?{createCombinedReadingAccountSummaryScope:()=>prepared.scope}:
      id==='./assemble-inphi-reviewed-connected-reading.cjs'?{reconstructFixedInphiReviewedConnectedReadingForConcision:async()=>reconstructed}:
      id==='node:util'?{isDeepStrictEqual:(left,right)=>JSON.stringify(left)===JSON.stringify(right)}:realRequire(id);
  vm.runInNewContext(`(function(exports,require,module,__filename,__dirname){${source}\n})`,sandbox)(module.exports,customRequire,module,FILE,path.dirname(FILE));
  return{execute:module.exports.executeFixedInphiFinalAccountConcision,state,prepared};
}
function temporary(t){const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'inphi-concision-run-')));t.after(()=>{for(const name of [RESULT]){
  const file=path.join(root,name);if(fs.existsSync(file))fs.chmodSync(file,0o700);}fs.rmSync(root,{recursive:true,force:true});});return root;}

test('fixed adapter requires exact authority before any execution action',async t=>{
  const root=temporary(t),loaded=load(root);fs.unlinkSync(path.join(root,AUTH));
  await assert.rejects(loaded.execute(),/AUTHORITY|INPUT_INVALID/);assert.deepEqual(loaded.state,{prepare:0,freeze:0,run:0,replay:0});
});

test('authority binds frozen bytes, IDs, generation hashes, paths, settings, dependencies and one-attempt policy',async t=>{
  for(const mutate of [a=>a.preparation_frozen_sha256='0'.repeat(64),a=>a.scope_id='wrong',a=>a.generation_files['request.json']='0'.repeat(64),
    a=>a.execution_directory='.extract-runs/other',a=>a.settings.model='other',a=>a.dependency_hashes={},a=>a.maximum_calls=2,
    a=>a.route_dependency_hashes[ROUTE_DEPENDENCIES[0]]='0'.repeat(64),
    a=>a.route_dependency_hashes[ROUTE_DEPENDENCIES[1]]='0'.repeat(64),a=>a.route_dependency_hashes[ROUTE_DEPENDENCIES[2]]='0'.repeat(64),
    a=>a.adapter_sha256='0'.repeat(64),a=>a.retries=1,a=>a.application_policy='APPLY']){
    const root=temporary(t),loaded=load(root),file=path.join(root,AUTH),authority=JSON.parse(fs.readFileSync(file));mutate(authority);save(file,authority);
    await assert.rejects(loaded.execute(),/AUTHORITY_INVALID/);assert.equal(loaded.state.run,0);
  }
});

test('byte-changed generic projection is refused before the existing runner can call a provider',async t=>{
  const root=temporary(t),loaded=load(root,{changeProjection:true});
  await assert.rejects(loaded.execute(),/PROJECTION_CHANGED/);assert.equal(loaded.state.run,0);
});

test('changed committed canonical bytes are refused before the existing runner can call a provider',async t=>{
  const root=temporary(t),loaded=load(root);fs.appendFileSync(path.join(root,INPUT,'canonical_bytes.bin'),'changed');
  await assert.rejects(loaded.execute(),/CANONICAL_INPUT_INVALID/);assert.equal(loaded.state.run,0);
});

test('one scoped existing-runner call publishes only an immutable validation result and cannot repeat',async t=>{
  const root=temporary(t),loaded=load(root),result=await loaded.execute();
  assert.equal(loaded.state.run,1);assert.equal(loaded.state.replay,1);assert.equal(result.state,'RECORDED_FOR_INDEPENDENT_SOURCE_REVIEW');
  assert.equal(result.applied,false);assert.equal(result.selected,false);assert.equal(fs.statSync(path.join(root,RESULT)).mode&0o777,0o500);
  const receipt=JSON.parse(fs.readFileSync(path.join(root,RESULT,'receipt.json'))),validation=JSON.parse(fs.readFileSync(path.join(root,RESULT,'validation-only.json')));
  assert.equal(receipt.maximum_calls,1);assert.equal(receipt.retries,0);assert.equal(receipt.application_policy,'VALIDATE_ONLY_NO_APPLY_NO_SELECTION');
  assert.equal(receipt.applied,false);assert.equal(receipt.selected,false);assert.equal(receipt.independent_source_review,'REQUIRED');
  assert.equal(validation.source_semantics,'NOT_CHECKED');assert.equal(validation.independent_source_review,'REQUIRED');
  assert.equal(fs.existsSync(path.join(root,EXEC,'candidate-reading.json')),false);
  await assert.rejects(loaded.execute(),/OUTPUT_EXISTS/);assert.equal(loaded.state.run,1);
});

test('a failed native attempt remains reserved and cannot be retried',async t=>{
  const root=temporary(t),loaded=load(root,{runFailure:true});
  await assert.rejects(loaded.execute(),/NATIVE_FAILED/);assert.equal(loaded.state.run,1);
  assert.equal(fs.existsSync(path.join(root,EXEC,'generation.reservation.json')),true);
  assert.equal(fs.existsSync(path.join(root,RESULT)),false);
  await assert.rejects(loaded.execute(),/OUTPUT_EXISTS/);assert.equal(loaded.state.run,1);
});

test('post-replay execution mutation is refused before immutable publication',async t=>{
  const root=temporary(t),loaded=load(root,{mutateAfterReplay:true});
  await assert.rejects(loaded.execute(),/REPLAY_COPY_CHANGED/);assert.equal(loaded.state.run,1);assert.equal(loaded.state.replay,1);
  assert.equal(fs.existsSync(path.join(root,RESULT)),false);
});

test('saved canonical bytes reconstruct the omitted basis field through the real builder and runner prepare path',async t=>{
  const root=temporary(t),f=summaryFixture('EVENT'),canonical=f.input.basis.canonical_bytes,{canonical_bytes,...savedBasis}=f.input.basis,
    correctionInput={private:true},privateBasis={...savedBasis,draft_correction_input:correctionInput},
    witness={reading_revision:f.input.reading.revision,basis_sha256:sha(json(privateBasis)),events:savedBasis.layout.events.map(event=>({event_id:event.event_id,
      claims:structuredClone(savedBasis.event_account.events.find(row=>row.event_id===event.event_id).claims),placements:structuredClone(event.claims)}))},
    common={...f.input,basis:{...privateBasis,canonical_bytes},output_mode:'EDIT_ONLY',current_detail_witness:witness},
    clarity=accountSummary.buildCombinedReadingAccountSummaryRequest({...common,instruction_version:'ACCOUNT_CLARITY_V1'}),
    eventIds=clarity.events.map(event=>event.event_id),plan=createMeasuredConcisionPlan({request:clarity,partitions:[eventIds]}),
    request=accountSummary.buildCombinedReadingAccountSummaryRequest({...common,instruction_version:'ACCOUNT_CONCISION_V1',concision_plan:plan}),
    scope=accountSummary.createCombinedReadingAccountSummaryScope(request,eventIds),packed=realRunner.packCombinedAccountSummaryRequest(request,scope),
    manifestId='inphi-reviewed-connected-reading-input-manifest:'+'9'.repeat(64),prepared={request,plan,scope,
      frozen:{input_manifest_id:manifestId},frozenBytes:json({frozen:true}),bytes:{'reading.json':json(f.input.reading),'basis.json':json(savedBasis),
        'current-detail-witness.json':json(witness),'request.json':json(request),'concision-plan.json':json(plan),'model-input.json':json(packed.model_input),
        'model-request.json':json(packed.encoded.model_request),'model-reference-binding.json':json(packed.encoded.reference_binding),
        'generation.prompt.txt':Buffer.from(packed.prompt),'sealed-hidden-keep.json':json({})}};
  for(const [name,bytes]of Object.entries(prepared.bytes))save(path.join(root,PREP,name),bytes);save(path.join(root,PREP,'frozen.json'),prepared.frozenBytes);
  const canonicalHash=sha(canonical),manifest={schema:'local-inphi-reviewed-connected-reading-input-manifest/1',manifest_id:manifestId,
    pins:{canonical_bytes:canonicalHash}};
  save(path.join(root,INPUT,'canonical_bytes.bin'),canonical);save(path.join(root,INPUT,'input-manifest.json'),manifest);
  save(path.join(root,INPUT,'save-receipt.json'),{schema:'local-inphi-reviewed-connected-reading-manifest-save/1',manifest_id:manifestId,
    files:{'canonical_bytes.bin':canonicalHash,'input-manifest.json':sha(json(manifest))}});
  const source=fs.readFileSync(FILE,'utf8').replace("const ROOT=path.resolve(__dirname,'../..');",`const ROOT=${JSON.stringify(root)};`)
    +'\nmodule.exports.__testLoadInput=loadInput;\n',compiled=new Module(FILE);compiled.filename=FILE;compiled.paths=Module._nodeModulePaths(path.dirname(FILE));compiled._compile(source,FILE);
  const reconstructed={basis:privateBasis,reading:f.input.reading,
    source_units:request.source_units,canonical_bytes:canonical,correction_input:correctionInput,input_manifest_id:manifestId,provider_calls:0,writes:0},
    loaded=compiled.exports.__testLoadInput(root,prepared,reconstructed);
  assert(Buffer.isBuffer(loaded.basis.canonical_bytes));assert.deepEqual(loaded.basis.canonical_bytes,canonical);
  assert.equal(loaded.basis.draft_correction_input,correctionInput);
  assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(path.join(root,PREP,'basis.json'))),'draft_correction_input'),false);
  const rebuilt=await realRunner.prepare({output_mode:'EDIT_ONLY',instruction_version:'ACCOUNT_CONCISION_V1',event_ids:eventIds},
    {loadInput:async()=>({...loaded,input_files:{}})});
  assert.deepEqual(rebuilt.request,request);assert.deepEqual(rebuilt.scope,scope);assert.deepEqual(rebuilt.model_input,packed.model_input);
  assert.equal(rebuilt.prompt,packed.prompt);
});

test('real fixed cold reconstruction reproduces every saved generation byte without persisting private context',async t=>{
  const repository=path.resolve(__dirname,'..'),directory=path.join(repository,PREP);
  if(!fs.existsSync(directory)){t.skip('Fixed preparation is not installed.');return;}
  const outputPaths=[path.join(repository,EXEC),path.join(repository,RESULT)],
    finalDirectory=path.join(repository,'.extract-runs/inphi-reviewed-connected-reading-final-20261027-v1'),
    finalBefore=fs.existsSync(finalDirectory)?Object.fromEntries(fs.readdirSync(finalDirectory).sort()
      .map(name=>[name,sha(fs.readFileSync(path.join(finalDirectory,name)))])):null;
  assert(outputPaths.every(file=>!fs.existsSync(file)));
  const bytes=Object.fromEntries(['basis.json','concision-plan.json','current-detail-witness.json','generation.prompt.txt','model-input.json',
    'model-reference-binding.json','model-request.json','reading.json','request.json','sealed-hidden-keep.json'].map(name=>[name,fs.readFileSync(path.join(directory,name))])),
    frozenBytes=fs.readFileSync(path.join(directory,'frozen.json')),frozen=JSON.parse(frozenBytes),request=JSON.parse(bytes['request.json']),
    plan=JSON.parse(bytes['concision-plan.json']),scope=accountSummary.createCombinedReadingAccountSummaryScope(request,plan.scopes[0].event_ids),
    prepared={bytes,frozenBytes,frozen,request,plan,scope};
  const source=fs.readFileSync(FILE,'utf8')+'\nmodule.exports.__testLoadInput=loadInput;\n',compiled=new Module(FILE);
  compiled.filename=FILE;compiled.paths=Module._nodeModulePaths(path.dirname(FILE));compiled._compile(source,FILE);
  const assembly=require('../scripts/experiments/assemble-inphi-reviewed-connected-reading.cjs'),
    reconstructed=await assembly.reconstructFixedInphiReviewedConnectedReadingForConcision(),loaded=compiled.exports.__testLoadInput(repository,prepared,reconstructed),
    rebuilt=await realRunner.prepare({output_mode:'EDIT_ONLY',instruction_version:'ACCOUNT_CONCISION_V1',event_ids:scope.event_ids},{loadInput:async()=>loaded});
  assert.deepEqual(rebuilt.request,request);assert.deepEqual(rebuilt.scope,scope);
  assert.deepEqual(rebuilt.model_input,JSON.parse(bytes['model-input.json']));assert.deepEqual(rebuilt.encoded.model_request,JSON.parse(bytes['model-request.json']));
  assert.deepEqual(rebuilt.encoded.reference_binding,JSON.parse(bytes['model-reference-binding.json']));assert.equal(rebuilt.prompt,bytes['generation.prompt.txt'].toString());
  assert.equal(Object.hasOwn(JSON.parse(bytes['basis.json']),'draft_correction_input'),false);
  assert(reconstructed.basis.draft_correction_input===reconstructed.correction_input);
  assert(outputPaths.every(file=>!fs.existsSync(file)));
  assert.deepEqual(fs.existsSync(finalDirectory)?Object.fromEntries(fs.readdirSync(finalDirectory).sort()
    .map(name=>[name,sha(fs.readFileSync(path.join(finalDirectory,name)))])):null,finalBefore);
});

test('real runner failure records failure, failed transport and journal, then refuses a repeated attempt',async t=>{
  const root=temporary(t),runnerFile=path.resolve(__dirname,'../scripts/experiments/run-combined-account-summary.cjs'),
    source=fs.readFileSync(runnerFile,'utf8').replace("const ROOT=path.resolve(__dirname,'../..');",`const ROOT=${JSON.stringify(root)};`),
    compiled=new Module(runnerFile);compiled.filename=runnerFile;compiled.paths=Module._nodeModulePaths(path.dirname(runnerFile));compiled._compile(source,runnerFile);
  const testedRunner=compiled.exports,f=summaryFixture('EVENT'),{canonical_bytes,...savedBasis}=f.input.basis,
    witness={reading_revision:f.input.reading.revision,basis_sha256:sha(json(savedBasis)),events:savedBasis.layout.events.map(event=>({event_id:event.event_id,
      claims:structuredClone(savedBasis.event_account.events.find(row=>row.event_id===event.event_id).claims),placements:structuredClone(event.claims)}))},
    common={...f.input,output_mode:'EDIT_ONLY',current_detail_witness:witness},clarity=accountSummary.buildCombinedReadingAccountSummaryRequest({...common,
      instruction_version:'ACCOUNT_CLARITY_V1'}),eventIds=clarity.events.map(event=>event.event_id),plan=createMeasuredConcisionPlan({request:clarity,partitions:[eventIds]}),
    loaded={...f.input,current_detail_witness:witness,concision_plan:plan,input_files:{}},dependencies={loadInput:async()=>loaded},directory=path.join(root,'.extract-runs/failure');
  fs.mkdirSync(path.join(root,'.extract-runs'),{recursive:true});
  const frozen=await testedRunner.freeze({directory,output_mode:'EDIT_ONLY',instruction_version:'ACCOUNT_CONCISION_V1',event_ids:eventIds},dependencies);
  let calls=0;const transport=async()=>{calls++;const error=Error('TEST_TRANSPORT_FAILED');error.transportResult={stdout:'partial',stderr:'failed',
    exitCode:null,exitSignal:'SIGTERM'};throw error;};
  await assert.rejects(testedRunner.run({directory,authorised_request_id:frozen.request_id,authorised_scope_id:frozen.scope_id,command:process.execPath},
    {...dependencies,transport}),/TEST_TRANSPORT_FAILED/);
  assert.equal(calls,1);assert.equal(fs.existsSync(path.join(directory,'generation.failure.json')),true);
  assert.equal(fs.existsSync(path.join(directory,'generation.failed-transport.json')),true);
  const journalFiles=fs.readdirSync(path.join(directory,'journal')).filter(name=>name.endsWith('.json'));assert.equal(journalFiles.length,1);
  const attempt=JSON.parse(fs.readFileSync(path.join(directory,'journal',journalFiles[0])));
  assert.match(attempt.attempt_id,/^codex-cli-attempt:[a-f0-9]{64}$/);assert.equal(attempt.state,'TRANSPORT_FAILED');
  await assert.rejects(testedRunner.run({directory,authorised_request_id:frozen.request_id,authorised_scope_id:frozen.scope_id,command:process.execPath},
    {...dependencies,transport}),/EEXIST|REPEAT_REFUSED/);
  assert.equal(calls,1);
});

test('production export has no path, provider or dependency override surface',async()=>{
  const api=require('../scripts/experiments/run-inphi-final-account-concision.cjs');
  assert.deepEqual(Object.keys(api),['executeFixedInphiFinalAccountConcision']);
  await assert.rejects(api.executeFixedInphiFinalAccountConcision({transport:()=>{}}),/ARGUMENTS_INVALID/);
});
