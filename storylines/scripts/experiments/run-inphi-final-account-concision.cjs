'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const runner=require('./run-combined-account-summary.cjs');
const {SETTINGS}=require('./run-metsera-output-pilot.cjs');
const summary=require('../../lib/server/combined-reading-account-summary');
const {publishImmutableDirectory}=require('./immutable-committed-directory.cjs');
const {reconstructFixedInphiReviewedConnectedReadingForConcision}=require('./assemble-inphi-reviewed-connected-reading.cjs');

const ROOT=path.resolve(__dirname,'../..');
const PREPARATION='.extract-runs/inphi-final-account-concision-preparation-20261027-v1';
const INPUT='.extract-runs/inphi-reviewed-connected-reading-input-20261027-v1';
const AUTHORITY='.extract-runs/inphi-final-account-concision-authority-20261027-v1.json';
const EXECUTION='.extract-runs/inphi-final-account-concision-execution-20261027-v1';
const RESULT='.extract-runs/inphi-final-account-concision-result-20261027-v1';
const PREPARATION_FILES=['basis.json','concision-plan.json','current-detail-witness.json','generation.prompt.txt','model-input.json',
  'model-reference-binding.json','model-request.json','reading.json','request.json','sealed-hidden-keep.json'];
const GENERATION_FILES=['request.json','model-input.json','model-request.json','model-reference-binding.json','generation.prompt.txt'];
const RECORDED_FILES=['frozen.json',...GENERATION_FILES,'generation.reservation.json','generation.transport.json','generation.final.txt',
  'generation.parsed.json','generation.decoded.json','generation.result.json'];
const HASH=/^[a-f0-9]{64}$/;
const ROUTE_DEPENDENCIES=['lib/server/combined-summary-concision-plan.js','scripts/experiments/immutable-committed-directory.cjs',
  'scripts/experiments/assemble-inphi-reviewed-connected-reading.cjs'];
const sha=value=>createHash('sha256').update(value).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value));
const fail=code=>{throw Error(`INPHI_FINAL_ACCOUNT_CONCISION_RUN_${code}`);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&equal(Object.keys(value).sort(),[...keys].sort());

function safeFile(root,file){
  file=path.resolve(root,file);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||fs.lstatSync(file).isSymbolicLink()
    ||!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file)fail('INPUT_INVALID');
  return file;
}
function readBytes(root,file){return fs.readFileSync(safeFile(root,file));}
function parse(bytes){try{return JSON.parse(bytes);}catch{fail('INPUT_INVALID');}}
function readPreparation(root){
  const directory=path.join(root,PREPARATION),frozenBytes=readBytes(root,path.join(PREPARATION,'frozen.json')),frozen=parse(frozenBytes);
  if(frozen?.schema!=='inphi-final-account-concision-preparation/1'||frozen.state!=='PREPARED_NOT_AUTHORISED'
    ||frozen.maximum_calls!==1||frozen.retries!==0||frozen.provider_calls!==0||frozen.fact_acceptance!==false
    ||frozen.human_review!=='NOT_REVIEWED'||frozen.publication!==false||frozen.immutable!==true
    ||!HASH.test(frozen.preparation_id?.split(':').at(-1)||'')||!HASH.test(frozen.request_id?.split(':').at(-1)||'')
    ||!HASH.test(frozen.plan_id?.split(':').at(-1)||'')||typeof frozen.input_manifest_id!=='string'
    ||!exact(frozen.files,PREPARATION_FILES)||!exact(frozen.measurements,
      ['events','visible_events','hidden_events','visible_card_words','hidden_card_words','total_card_words','detail_words','target_card_words']))fail('PREPARATION_INVALID');
  const expected=[...PREPARATION_FILES,'frozen.json'].sort(),actual=fs.readdirSync(directory).sort();
  if(!equal(actual,expected))fail('PREPARATION_INVALID');
  const bytes={};
  for(const name of PREPARATION_FILES){bytes[name]=readBytes(root,path.join(PREPARATION,name));if(sha(bytes[name])!==frozen.files[name])fail('PREPARATION_INVALID');}
  const request=parse(bytes['request.json']),plan=parse(bytes['concision-plan.json']),modelInput=parse(bytes['model-input.json']),
    reading=parse(bytes['reading.json']),sealed=parse(bytes['sealed-hidden-keep.json']);
  if(request.request_id!==frozen.request_id||request.instruction_version!=='ACCOUNT_CONCISION_V1'
    ||plan.plan_id!==frozen.plan_id||!equal(request.concision_plan,plan)||plan.scopes?.length!==1
    ||!Array.isArray(plan.scopes[0].event_ids)||!plan.scopes[0].event_ids.length
    ||!Array.isArray(plan.excluded_keep_event_ids)||!plan.excluded_keep_event_ids.length
    ||!equal(sealed.event_ids,plan.excluded_keep_event_ids)||sealed.request_id!==request.request_id
    ||sealed.reading_revision!==reading.revision)fail('PREPARATION_INVALID');
  const scope=summary.createCombinedReadingAccountSummaryScope(request,plan.scopes[0].event_ids);
  if(!equal(modelInput.scope,scope))fail('PREPARATION_INVALID');
  return{directory,frozen,frozenBytes,bytes,request,plan,modelInput,reading,sealed,scope};
}
function authorityKeys(){return ['schema','authorised_by','authorisation','preparation_directory','preparation_frozen_sha256','preparation_id',
  'request_id','plan_id','input_manifest_id','scope_id','generation_files','execution_directory','result_directory','settings',
  'dependency_hashes','route_dependency_hashes','adapter_sha256','maximum_calls','retries','application_policy','fact_acceptance','human_review_state','publication'];}
function readAuthority(root,prepared){
  const bytes=readBytes(root,AUTHORITY),value=parse(bytes),dependencies=runner.dependencyHashes(),
    routeDependencies=Object.fromEntries(ROUTE_DEPENDENCIES.map(file=>[file,sha(readBytes(root,file))]));
  if(!exact(value,authorityKeys())||value.schema!=='inphi-final-account-concision-execution-authority/1'
    ||value.authorised_by!=='Ben Goodchild'||value.authorisation!=='EXPLICIT_YES_TO_EXACT_FROZEN_PACKET'
    ||value.preparation_directory!==PREPARATION||value.preparation_frozen_sha256!==sha(prepared.frozenBytes)
    ||value.preparation_id!==prepared.frozen.preparation_id||value.request_id!==prepared.frozen.request_id
    ||value.plan_id!==prepared.frozen.plan_id||value.input_manifest_id!==prepared.frozen.input_manifest_id
    ||value.scope_id!==prepared.scope.scope_id||value.execution_directory!==EXECUTION||value.result_directory!==RESULT
    ||!equal(value.generation_files,Object.fromEntries(GENERATION_FILES.map(name=>[name,prepared.frozen.files[name]])))
    ||!equal(value.settings,SETTINGS)||!equal(value.dependency_hashes,dependencies)||!equal(value.route_dependency_hashes,routeDependencies)
    ||value.adapter_sha256!==sha(fs.readFileSync(__filename))
    ||value.maximum_calls!==1||value.retries!==0
    ||value.application_policy!=='VALIDATE_ONLY_NO_APPLY_NO_SELECTION'||value.fact_acceptance!==false
    ||value.human_review_state!=='NOT_REVIEWED'||value.publication!==false)fail('AUTHORITY_INVALID');
  return{bytes,value,dependencies};
}
function canonicalInput(root,prepared){
  const manifestBytes=readBytes(root,path.join(INPUT,'input-manifest.json')),manifest=parse(manifestBytes),
    receiptBytes=readBytes(root,path.join(INPUT,'save-receipt.json')),receipt=parse(receiptBytes),
    canonical=readBytes(root,path.join(INPUT,'canonical_bytes.bin')),canonicalHash=sha(canonical);
  if(manifest?.schema!=='local-inphi-reviewed-connected-reading-input-manifest/1'
    ||manifest.manifest_id!==prepared.frozen.input_manifest_id||manifest.pins?.canonical_bytes!==canonicalHash
    ||receipt?.schema!=='local-inphi-reviewed-connected-reading-manifest-save/1'||receipt.manifest_id!==manifest.manifest_id
    ||receipt.files?.['canonical_bytes.bin']!==canonicalHash||receipt.files?.['input-manifest.json']!==sha(manifestBytes)
    ||prepared.request.binding?.source_binding?.canonical_sha256!==canonicalHash)fail('CANONICAL_INPUT_INVALID');
  return{canonical,files:{[path.join(INPUT,'canonical_bytes.bin')]:canonicalHash,
    [path.join(INPUT,'input-manifest.json')]:sha(manifestBytes),[path.join(INPUT,'save-receipt.json')]:sha(receiptBytes)}};
}
function loadInput(root,prepared,reconstructed){
  const inputFiles=Object.fromEntries([...PREPARATION_FILES,'frozen.json'].map(name=>{
    const relative=path.join(PREPARATION,name),bytes=name==='frozen.json'?prepared.frozenBytes:prepared.bytes[name];return[relative,sha(bytes)];
  })),canonical=canonicalInput(root,prepared),savedBasis=parse(prepared.bytes['basis.json']),
    {draft_correction_input,...reconstructedBasis}=reconstructed?.basis||{};
  if(Object.hasOwn(savedBasis,'draft_correction_input')||Object.hasOwn(savedBasis,'canonical_bytes')
    ||!draft_correction_input||draft_correction_input!==reconstructed?.correction_input
    ||Object.hasOwn(reconstructedBasis,'canonical_bytes')||!equal(reconstructedBasis,savedBasis)
    ||!equal(reconstructed.reading,parse(prepared.bytes['reading.json']))||!equal(reconstructed.source_units,prepared.request.source_units)
    ||!Buffer.isBuffer(reconstructed.canonical_bytes)||!reconstructed.canonical_bytes.equals(canonical.canonical)
    ||reconstructed.input_manifest_id!==prepared.frozen.input_manifest_id||reconstructed.provider_calls!==0||reconstructed.writes!==0)
    fail('RECONSTRUCTION_INVALID');
  return{reading:reconstructed.reading,basis:{...reconstructed.basis,canonical_bytes:canonical.canonical},source_units:reconstructed.source_units,
    source_outline:prepared.request.source_outline.value,current_detail_witness:parse(prepared.bytes['current-detail-witness.json']),
    concision_plan:prepared.plan,input_files:{...inputFiles,...canonical.files}};
}
function options(prepared){return{output_mode:'EDIT_ONLY',instruction_version:'ACCOUNT_CONCISION_V1',event_ids:prepared.scope.event_ids};}
function exactProjection(prepared,execution){
  for(const name of GENERATION_FILES){
    const actual=readBytes(ROOT,path.join(path.relative(ROOT,execution),name));
    if(!actual.equals(prepared.bytes[name]))fail('PROJECTION_CHANGED');
  }
  const frozen=parse(readBytes(ROOT,path.join(path.relative(ROOT,execution),'frozen.json')));
  if(frozen.schema!=='combined-account-summary-experiment/2'||frozen.request_id!==prepared.request.request_id
    ||frozen.maximum_calls!==1||frozen.fact_acceptance!==false||frozen.human_review_state!=='NOT_REVIEWED'
    ||!equal(frozen.settings,SETTINGS)||!equal(frozen.dependency_hashes,runner.dependencyHashes())
    ||frozen.request_sha256!==prepared.frozen.files['request.json']||frozen.model_input_sha256!==prepared.frozen.files['model-input.json']
    ||frozen.model_request_sha256!==prepared.frozen.files['model-request.json']
    ||frozen.reference_binding_sha256!==prepared.frozen.files['model-reference-binding.json']
    ||frozen.prompt_sha256!==prepared.frozen.files['generation.prompt.txt'])fail('PROJECTION_CHANGED');
  return frozen;
}
function publishResult(root,prepared,authority,replayed,runResult){
  const execution=path.join(root,EXECUTION),directory=path.join(root,RESULT),files={};
  for(const name of RECORDED_FILES)files[name]=readBytes(root,path.join(EXECUTION,name));
  if(!exact(replayed.receipt.file_sha256,RECORDED_FILES)
    ||RECORDED_FILES.some(name=>sha(files[name])!==replayed.receipt.file_sha256[name]))fail('REPLAY_COPY_CHANGED');
  files['authority.json']=authority.bytes;files['preparation-frozen.json']=prepared.frozenBytes;
  files['scope-replay.json']=json(replayed.receipt);
  files['validation-only.json']=json({schema:'inphi-final-account-concision-validation-only/1',request_id:prepared.request.request_id,
    scope_id:prepared.scope.scope_id,state:runResult.state,validation:runResult.validation,usage:runResult.usage,provider_calls:1,
    application_policy:'VALIDATE_ONLY_NO_APPLY_NO_SELECTION',applied:false,selected:false,source_semantics:'NOT_CHECKED',
    human_review_state:'NOT_REVIEWED',fact_acceptance:false,publication:false,independent_source_review:'REQUIRED'});
  const body={schema:'inphi-final-account-concision-result-save/1',preparation_id:prepared.frozen.preparation_id,
    preparation_frozen_sha256:sha(prepared.frozenBytes),authority_sha256:sha(authority.bytes),request_id:prepared.request.request_id,
    plan_id:prepared.plan.plan_id,scope_id:prepared.scope.scope_id,execution_directory:EXECUTION,
    execution_frozen_sha256:sha(files['frozen.json']),files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)])),
    provider_calls:1,maximum_calls:1,retries:0,application_policy:'VALIDATE_ONLY_NO_APPLY_NO_SELECTION',applied:false,
    selected:false,source_semantics:'NOT_CHECKED',human_review_state:'NOT_REVIEWED',fact_acceptance:false,publication:false,
    independent_source_review:'REQUIRED',immutable:true};
  const receipt={...body,receipt_id:'inphi-final-account-concision-result-save:'+sha(json(body))};
  publishImmutableDirectory({directory,files,receipt_name:'receipt.json',receipt_bytes:json(receipt),fail});
  return{directory,receipt_id:receipt.receipt_id,request_id:prepared.request.request_id,scope_id:prepared.scope.scope_id,
    state:'RECORDED_FOR_INDEPENDENT_SOURCE_REVIEW',provider_calls:1,applied:false,selected:false};
}
async function executeAtRoot(root){
  root=fs.realpathSync(root);
  if(root!==ROOT)fail('ROOT_INVALID');
  const prepared=readPreparation(root),authority=readAuthority(root,prepared),execution=path.join(root,EXECUTION),result=path.join(root,RESULT);
  if(fs.existsSync(execution)||fs.existsSync(result))fail('OUTPUT_EXISTS');
  const reconstructed=await reconstructFixedInphiReviewedConnectedReadingForConcision();
  const dependencies={loadInput:async()=>loadInput(root,prepared,reconstructed)};
  const preflight=await runner.prepare(options(prepared),dependencies);
  if(!equal(preflight.request,prepared.request)||!equal(preflight.scope,prepared.scope)
    ||!Buffer.from(JSON.stringify(preflight.model_input)).equals(prepared.bytes['model-input.json'])
    ||!Buffer.from(JSON.stringify(preflight.encoded.model_request)).equals(prepared.bytes['model-request.json'])
    ||!Buffer.from(JSON.stringify(preflight.encoded.reference_binding)).equals(prepared.bytes['model-reference-binding.json'])
    ||Buffer.from(preflight.prompt).compare(prepared.bytes['generation.prompt.txt'])!==0)fail('PROJECTION_CHANGED');
  await runner.freeze({directory:EXECUTION,...options(prepared)},dependencies);
  exactProjection(prepared,execution);
  if(sha(readBytes(root,AUTHORITY))!==sha(authority.bytes)||sha(readBytes(root,path.join(PREPARATION,'frozen.json')))!==sha(prepared.frozenBytes))fail('INPUT_CHANGED');
  const runResult=await runner.run({directory:EXECUTION,authorised_request_id:prepared.request.request_id,
    authorised_scope_id:prepared.scope.scope_id},dependencies);
  if(runResult.state!=='RECORDED_FOR_SOURCE_REVIEW'||runResult.provider_calls!==1||runResult.preview_selected!==false
    ||fs.existsSync(path.join(execution,'candidate-reading.json'))||fs.existsSync(path.join(execution,'candidate-basis.json'))
    ||fs.existsSync(path.join(execution,'application-receipt.json')))fail('APPLICATION_OCCURRED');
  const replayed=runner.replayRecordedScope(EXECUTION,preflight);
  if(replayed.receipt.source_semantics!=='NOT_CHECKED'||replayed.receipt.human_review_state!=='NOT_REVIEWED'
    ||replayed.receipt.fact_acceptance!==false||replayed.scope.scope_id!==prepared.scope.scope_id)fail('REPLAY_INVALID');
  if(sha(readBytes(root,AUTHORITY))!==sha(authority.bytes)||sha(readBytes(root,path.join(PREPARATION,'frozen.json')))!==sha(prepared.frozenBytes))fail('INPUT_CHANGED');
  return publishResult(root,prepared,authority,replayed,runResult);
}
async function executeFixedInphiFinalAccountConcision(){
  if(arguments.length)fail('ARGUMENTS_INVALID');
  return executeAtRoot(ROOT);
}

if(require.main===module){
  if(process.argv.length!==2)fail('ARGUMENTS_INVALID');
  executeFixedInphiFinalAccountConcision().then(value=>process.stdout.write(JSON.stringify(value)+'\n'))
    .catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});
}
module.exports={executeFixedInphiFinalAccountConcision};
