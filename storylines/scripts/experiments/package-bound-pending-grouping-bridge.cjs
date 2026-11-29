'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const ROOT=path.resolve(__dirname,'../..'),SCHEMA='package-bound-pending-grouping-bridge/1';
const POLICY='DEFER_UNPROCESSED_GROUPING_RECORDS_V1';
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const hash=file=>sha(fs.readFileSync(file)),read=file=>JSON.parse(fs.readFileSync(file));
function pinned({file,sha256}){
  assert(path.isAbsolute(file)&&fs.realpathSync(file)===file&&fs.lstatSync(file).isFile());
  assert.equal(hash(file),sha256,'BRIDGE_PIN_CHANGED');return read(file);
}
function local(directory,fresh=false){
  assert(path.isAbsolute(directory)&&path.resolve(directory)===directory
    &&directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));
  assert.equal(fs.realpathSync(fresh?path.dirname(directory):directory),fresh?path.dirname(directory):directory);
  if(fresh)assert(!fs.existsSync(directory),'BRIDGE_OUTPUT_EXISTS');
}
function save(file,value){
  const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,JSON.stringify(value)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const parent=fs.openSync(path.dirname(file),fs.constants.O_RDONLY);try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
}
function codePins(){
  return Object.fromEntries([__filename,'package-bound-grouping-conversion.cjs','run-package-bound-lawyer-reading.cjs',
    'run-package-bound-lawyer-reading-v2.cjs','prepare-local-ordinary-package-grouping.cjs','local-observation-reading-runtime.cjs',
    'reopen-immutable-grouping-conversion.cjs','reopen-immutable-observation-grouping.cjs','immutable-observation-code-map.cjs']
    .map(name=>path.isAbsolute(name)?name:require.resolve('./'+name)).map(file=>[file,hash(file)]));
}
function replayPendingPacket({original,target,output,validation,source_review},runtime){
  assert.deepEqual(target.basis,original.basis,'BRIDGE_BASIS_CHANGED');
  assert.deepEqual(target.plan,original.plan,'BRIDGE_PLAN_CHANGED');
  assert.deepEqual(target.prepared.request,original.prepared.request,'BRIDGE_REQUEST_CHANGED');
  assert.deepEqual(target.prepared.packet_input,original.prepared.packet_input,'BRIDGE_PACKET_INPUT_CHANGED');
  assert.deepEqual(output,validation.output,'BRIDGE_OUTPUT_CHANGED');
  const packet=require(path.join(runtime,'lib/server/combined-event-grouping-packet'));
  assert.deepEqual(packet.validateCombinedGroupingPacket(output,target.prepared.request),validation,'BRIDGE_VALIDATION_CHANGED');
  return packet.assembleReviewedCombinedGroupingPacket({request:target.prepared.request,
    packet_input:target.prepared.packet_input,validation,source_review,pending_record_policy:POLICY});
}
function runtimeFor(grouping){
  const receipt=pinned({file:path.join(grouping.directory,'receipt.json'),sha256:grouping.receiptSha256});
  assert(receipt.downstreamRuntime,'BRIDGE_NEW_FROZEN_RUNTIME_REQUIRED');return receipt.downstreamRuntime;
}
async function checked(input){
  assert.deepEqual(Object.keys(input).sort(),['conversion','sourceReview','targetGrouping']);
  assert.deepEqual(Object.keys(input.conversion).sort(),input.conversion.validatorSnapshot
    ?['directory','receiptSha256','validatorSnapshot']:['directory','receiptSha256']);
  assert.deepEqual(Object.keys(input.targetGrouping).sort(),['directory','receiptSha256']);
  const initial={conversion:hash(path.join(input.conversion.directory,'receipt.json')),
    target:hash(path.join(input.targetGrouping.directory,'receipt.json')),review:hash(input.sourceReview.file)};
  const old=await require('./reopen-immutable-grouping-conversion.cjs').reopen(input.conversion);
  assert.equal(old.frozen.index,0,'BRIDGE_FIRST_PACKET_ONLY');
  assert.deepEqual(old.frozen.reviewedPackets,[],'BRIDGE_PREFIX_NOT_EMPTY');
  const grouping=require('./prepare-local-ordinary-package-grouping.cjs');
  const original=await require('./reopen-immutable-observation-grouping.cjs').reopenPackageGrouping({
    ...old.frozen.grouping,validatorSnapshot:input.conversion.validatorSnapshot});
  const target=await grouping.reopenPackageGrouping(input.targetGrouping);
  assert.notEqual(target.runtime,original.runtime,'BRIDGE_RUNTIME_NOT_SEPARATE');
  assert.notEqual(input.targetGrouping.directory,old.frozen.grouping.directory,'BRIDGE_GROUPING_NOT_SEPARATE');
  const downstream=runtimeFor(input.targetGrouping);
  assert.equal(target.runtime,downstream.directory);
  const use=relative=>require(path.join(target.runtime,relative));
  const source=use('lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:target.packageDirectory});
  const originalFile=path.join(target.packageDirectory,'analysis/registered-snapshot.json');
  const next=await use('scripts/experiments/run-metsera-grouping-packet.cjs').prepare({
    packet_index:0,root:ROOT,activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY',
    original_read_scope:{file:path.relative(ROOT,originalFile),sha256:hash(originalFile)},prior_grouping_file:null,
    loadInputs:async()=>({...target.basis,canonical_bytes:source.readCanonicalBytes()})});
  assert.equal(next.state,'PREPARED_NO_CALL');
  const source_review=pinned(input.sourceReview);
  const prepared=JSON.parse(JSON.stringify({request:next.request,packet_input:next.packet_input,preparation:next.preparation}));
  const preparation=replayPendingPacket({original:{basis:original.basis,plan:original.plan,prepared:old.prepared},
    target:{basis:target.basis,plan:target.plan,prepared},output:old.output,validation:old.validation,source_review},target.runtime);
  assert.deepEqual({conversion:hash(path.join(input.conversion.directory,'receipt.json')),
    target:hash(path.join(input.targetGrouping.directory,'receipt.json')),review:hash(input.sourceReview.file)},initial,
  'BRIDGE_INPUT_CHANGED_DURING_READ');
  return {prepared,output:old.output,validation:old.validation,source_review,preparation,
    chain:{grouping:input.targetGrouping,index:0,reviewedPackets:[]},downstream};
}
async function derive(input){
  assert.deepEqual(Object.keys(input).sort(),['conversion','outputDirectory','sourceReview','targetGrouping']);
  local(input.outputDirectory,true);
  assert.equal(path.dirname(input.outputDirectory),path.dirname(input.targetGrouping.directory));
  const {outputDirectory,...bindings}=input,result=await checked(bindings);
  const receipt={schema:SCHEMA,bindings,code_files:codePins(),pending_record_policy:POLICY,
    request_id:result.prepared.request.request_id,output:result.output,validation:result.validation,
    preparation:result.preparation,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false,publication:false};
  fs.mkdirSync(outputDirectory,{mode:0o700});
  save(path.join(outputDirectory,'receipt.json'),receipt);
  save(path.join(outputDirectory,'source-review.json'),result.source_review);
  save(path.join(outputDirectory,'reviewed-preparation.json'),result.preparation);
  return {kind:'PENDING_CONVERSION_BRIDGE_V1',directory:outputDirectory,
    receiptSha256:hash(path.join(outputDirectory,'receipt.json'))};
}
async function reopen(input){
  assert.deepEqual(Object.keys(input).sort(),['directory','kind','receiptSha256']);
  assert.equal(input.kind,'PENDING_CONVERSION_BRIDGE_V1');local(input.directory);
  const receipt=pinned({file:path.join(input.directory,'receipt.json'),sha256:input.receiptSha256});
  assert.equal(receipt.schema,SCHEMA);assert.deepEqual(receipt.code_files,codePins());
  const result=await checked(receipt.bindings);
  assert.deepEqual(receipt,{schema:SCHEMA,bindings:receipt.bindings,code_files:codePins(),pending_record_policy:POLICY,
    request_id:result.prepared.request.request_id,output:result.output,validation:result.validation,
    preparation:result.preparation,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false,publication:false});
  assert.deepEqual(read(path.join(input.directory,'source-review.json')),result.source_review);
  assert.deepEqual(read(path.join(input.directory,'reviewed-preparation.json')),result.preparation);
  return {...result,directory:input.directory,provider_calls:0};
}
async function dispatch(action,input){
  const bindings=action==='derive'?input:pinned({file:path.join(input.directory,'receipt.json'),sha256:input.receiptSha256}).bindings;
  const downstream=runtimeFor(bindings.targetGrouping),loader=require('./local-observation-reading-runtime.cjs'),pins=codePins();
  loader.verifyObservationReadingRuntime(downstream);
  const result=require('node:child_process').spawnSync(process.execPath,
    ['-e',`(${loader.checkedCodeBootstrap.toString()})()`,'--',JSON.stringify(pins),__filename,'child'],{
      input:JSON.stringify({action,input,downstream,pins}),encoding:'utf8',env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''},
      maxBuffer:128*1024*1024,timeout:1800000});
  loader.verifyObservationReadingRuntime(downstream);assert.deepEqual(codePins(),pins);
  assert(!result.error&&result.status===0&&result.signal===null,`BRIDGE_CHILD_REFUSED: ${result.error?.message||result.stderr}`);
  return JSON.parse(result.stdout);
}
module.exports={derive:input=>dispatch('derive',input),reopen:input=>dispatch('reopen',input),replayPendingPacket};
if(require.main===module){
  assert.equal(process.argv[2],'child');const payload=JSON.parse(fs.readFileSync(0,'utf8'));
  assert.deepEqual(codePins(),payload.pins);
  require('./local-observation-reading-runtime.cjs').installObservationRuntimeLoader(payload.downstream);
  assert(['derive','reopen'].includes(payload.action));
  (payload.action==='derive'?derive:reopen)(payload.input).then(result=>{
    require('./local-observation-reading-runtime.cjs').verifyObservationReadingRuntime(payload.downstream);
    assert.deepEqual(codePins(),payload.pins);console.log(JSON.stringify(result));
  }).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
