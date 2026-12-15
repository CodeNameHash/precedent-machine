'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const hash=b=>require('node:crypto').createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f));
const save=(f,v)=>fs.writeFileSync(f,JSON.stringify(v),{flag:'wx',mode:0o600});
function modules(config) {
  const runtime=path.join(config.runtimeReviewDirectory,'runtime');
  return {runtime,verifier:require(path.join(runtime,'scripts/experiments/run-pilot-candidate-review.cjs')),
    prepare:require(path.join(runtime,'scripts/experiments/prepare-existing-deal-extraction.cjs')).prepareExistingDeal,
    skeleton:require(path.join(runtime,'scripts/experiments/source-event-skeleton.cjs')).buildSourceEventSkeletonRequest};
}
function inputs(config,m) {
  const input=m.prepare({sourceDirectory:config.sourceDirectory,baseline:read(config.baselineFile)}).input;
  let snapshot;
  if(config.snapshotId) {
    assert.equal(path.basename(config.snapshotFile),'phase1a-analysis.json');
    snapshot=require(path.join(m.runtime,'lib/storylines/phase1a-store')).createFilePhase1AStore({
      directory:path.dirname(config.snapshotFile),readOnly:true}).getSnapshot(config.snapshotId);
    assert.equal(snapshot.analysis_snapshot_id,config.snapshotId);
  } else snapshot=read(config.snapshotFile);
  assert.equal(input.source_units.length,config.expectedUnits);
  assert.deepEqual(input.source_units.map(({index,paragraph_ref,...unit})=>unit),snapshot.source_units);
  return {input,request:m.skeleton(input,{expectedUnitCount:config.expectedUnits})};
}
function prepare(config) {
  for(const key of ['runtimeReviewDirectory','sourceDirectory','snapshotFile','baselineFile','destination'])assert(path.isAbsolute(config[key]));
  assert(Number.isSafeInteger(config.expectedUnits)&&config.expectedUnits>0);
  assert(!fs.existsSync(config.destination));
  const relative=path.relative(path.resolve('.extract-runs'),config.destination);
  assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));
  const m=modules(config),runtime=m.verifier.verify(config.runtimeReviewDirectory,config.runtimePreparedSha);
  const {input,request}=inputs(config,m);
  fs.mkdirSync(config.destination,{mode:0o700});
  const files=[__filename,config.baselineFile,config.snapshotFile,path.join(config.sourceDirectory,'local-source-bundle.json')]
    .map(file=>({file,sha256:hash(fs.readFileSync(file))}));
  save(path.join(config.destination,'frozen.json'),{schema:'saved-pilot-source-outline/1',config,files,
    input_sha256:hash(JSON.stringify(input)),request_sha256:hash(JSON.stringify(request)),
    binary:runtime.binary,binary_sha256:runtime.binary_sha256,maximum_calls:1,retries:0,acceptance:false,publication:false});
  return {frozen_sha256:hash(fs.readFileSync(path.join(config.destination,'frozen.json'))),
    units:input.source_units.length,request_bytes:Buffer.byteLength(JSON.stringify(request)),calls:0};
}
function verify(destination,expected) {
  const file=path.join(destination,'frozen.json');assert.equal(hash(fs.readFileSync(file)),expected);
  const frozen=read(file);assert.equal(frozen.schema,'saved-pilot-source-outline/1');
  assert.equal(frozen.config.destination,destination);
  assert.equal(hash(fs.readFileSync(__filename)),frozen.files.find(row=>row.file.endsWith('/run-saved-pilot-source-outline.cjs')).sha256);
  modules(frozen.config).verifier.verify(frozen.config.runtimeReviewDirectory,frozen.config.runtimePreparedSha);
  for(const row of frozen.files)assert.equal(hash(fs.readFileSync(row.file)),row.sha256);
  assert.equal(hash(fs.readFileSync(frozen.binary)),frozen.binary_sha256);
  return frozen;
}
async function execute(destination,expected) {
  const frozen=verify(destination,expected),config=frozen.config,m=modules(config);
  const {input,request}=inputs(config,m);
  assert.equal(hash(JSON.stringify(input)),frozen.input_sha256);
  assert.equal(hash(JSON.stringify(request)),frozen.request_sha256);
  assert(!fs.existsSync(path.join(destination,'source-outline.reservation.json')),'OUTLINE_ALREADY_ATTEMPTED');
  const provider=require(path.join(m.runtime,'lib/storylines/codex-cli-model-provider'));
  const original=provider.createCodexCliTransport;let calls=0;
  provider.createCodexCliTransport=()=>async options=>{
    verify(destination,expected);assert.equal(calls,0);assert.equal(hash(options.stdin),frozen.request_sha256);
    const args=[...options.args],index=args.indexOf('project_doc_max_bytes=0');assert(index>0);
    args.splice(index-1,0,'-c','model_provider="storylines_single_attempt"','-c',
      'model_providers.storylines_single_attempt={name="OpenAI single attempt",wire_api="responses",requires_openai_auth=true,request_max_retries=0,stream_max_retries=0,supports_websockets=false}');
    save(path.join(destination,'source-outline.actual-invocation.json'),{command:frozen.binary,args,
      request_sha256:frozen.request_sha256,retries:0,maximum_calls:1});
    calls++;return original()({...options,command:frozen.binary,args});
  };
  try {
    const runnerPath=path.join(m.runtime,'scripts/experiments/run-existing-deal-extraction.cjs');
    delete require.cache[require.resolve(runnerPath)];
    const result=await require(runnerPath).run({sourceDirectory:config.sourceDirectory,baseline:read(config.baselineFile),
      outputDirectory:destination,role:'source-outline'});
    verify(destination,expected);assert.equal(calls,1);
    return {...result,calls,acceptance:false,publication:false};
  } finally {provider.createCodexCliTransport=original;}
}
module.exports={prepare,verify,execute};
if(require.main===module)Promise.resolve().then(()=>{
  const [action,first,second]=process.argv.slice(2);
  if(action==='--prepare')return prepare(read(first));
  if(action==='--verify')return verify(path.resolve(first),second);
  if(action==='--execute')return execute(path.resolve(first),second);
  throw Error('OUTLINE_ACTION_INVALID');
}).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
