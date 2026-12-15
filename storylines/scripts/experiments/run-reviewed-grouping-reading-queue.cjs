'use strict';

const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const ROOT=path.resolve(__dirname,'../..');
const POLICY='LAWYER_READING_2400_15000_V1';
const hash=value=>createHash('sha256').update(value).digest('hex');
const fail=code=>{throw Error('REVIEWED_READING_QUEUE_'+code);};
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));

function fingerprint(paths) {
  const rows={};
  function visit(file) {
    file=path.resolve(file);
    const before=fs.lstatSync(file,{bigint:true});
    if(before.isSymbolicLink()||fs.realpathSync(file)!==file)fail('UNSAFE_INPUT_PATH');
    if(before.isDirectory()) {
      const names=fs.readdirSync(file).sort();
      rows[file]={type:'directory',names};
      for(const name of names)visit(path.join(file,name));
      if(!equal(names,fs.readdirSync(file).sort()))fail('INPUT_CHANGED_DURING_HASH');
    } else {
      if(!before.isFile())fail('UNSAFE_INPUT_PATH');
      const sha256=hash(fs.readFileSync(file)),after=fs.lstatSync(file,{bigint:true});
      if(before.ino!==after.ino||before.dev!==after.dev||before.size!==after.size
        ||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)fail('INPUT_CHANGED_DURING_HASH');
      rows[file]={type:'file',bytes:Number(before.size),sha256};
    }
  }
  for(const file of [...new Set(paths.map(file=>path.resolve(file)))].sort())visit(file);
  return rows;
}

function loadDependencies(existingConfigFile=null) {
  const cached=new Set(Object.keys(require.cache));
  const direct=require('./run-reviewed-grouping-reading.cjs');
  const generation=require('./run-combined-reading-generation.cjs');
  const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
  const packets=path.join(ROOT,'.extract-runs/metsera-grouping-packets-20260913');
  const launcher=existingConfigFile?'./prepare-existing-deal-reading.cjs':path.join(packets,'freeze-packet1-ongoing-reconsideration.cjs');
  const existing=existingConfigFile?require(launcher):null;
  if(!existing)require(launcher);
  const configPath=existingConfigFile?path.resolve(ROOT,existingConfigFile):null;
  if(configPath&&(!configPath.startsWith(path.join(ROOT,'.extract-runs')+path.sep)
    ||fs.realpathSync(configPath)!==configPath||!fs.lstatSync(configPath).isFile()))fail('UNSAFE_CONFIG_PATH');
  const config=configPath?read(configPath):null;
  const code=new Set([__filename]),visited=new Set();
  function visit(mod) {
    if(!mod||visited.has(mod.filename))return;
    visited.add(mod.filename);
    if(mod.filename!==__filename) {
      if(cached.has(mod.filename))fail('PRELOADED_DEPENDENCY_USE_FRESH_PROCESS');
      code.add(mod.filename);
    }
    for(const child of mod.children)visit(child);
  }
  for(const file of ['./run-reviewed-grouping-reading.cjs','./run-combined-reading-generation.cjs',launcher])visit(require.cache[require.resolve(file)]);
  const product=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
  const historical=path.join(ROOT,'.extract-runs/event-grouping-metsera-20260913');
  const inputPaths=config?[configPath,...['product_directory','input_file','outline_directory','output_directory',
    ...(config.ownership_review_file?['ownership_review_file']:[])].map(key=>{
      if(typeof config[key]!=='string')fail('EXPLICIT_CONFIG_PATH_REQUIRED');
      const file=path.resolve(ROOT,config[key]);
      if(!file.startsWith(path.join(ROOT,'.extract-runs')+path.sep))fail('UNSAFE_CONFIG_PATH');
      return file;
    }),...code]:[packets,path.join(product,'analysis'),path.join(product,'local-source-bundle.json'),
    path.join(product,'automated-source-correction-selection-v4.json'),historical,
    path.join(ROOT,'.extract-runs/event-grouping-aug11-metsera-20260913'),read(path.join(historical,'frozen.json')).basis_file,
    path.join(ROOT,require('./run-metsera-grouping-packet.cjs').SEMANTIC_REVIEW_FILE),
    ...['inputs.json','source-outline.request.json','source-outline.result.json'].map(name=>path.join(ROOT,'.extract-runs/extraction-full-background-20260913',name)),
    ...code];
  const loadedCode=fingerprint([...code]);
  return {prepare:existing?options=>existing.prepare({...options,config}):direct.prepare,
    ...(existing?{approval:'One bounded reading-generation call under the approved existing-deal reuse item in docs/core/PLAN.md. No retries, new deals, remote writes or fact acceptance.'}:{}),
    freezeRequest:generation.freezeRequest,verifyBatch:direct.verifyBatch,
    run:generation.run,saveExclusive,inputPaths,
    snapshot:()=>{
      if(!equal(fingerprint([...code]),loadedCode))fail('LOADED_CODE_CHANGED');
      return fingerprint(inputPaths);
    }};
}

async function execute(options={},injected=null) {
  const {mode='freeze',preparation_file,account_budget,max_concurrency=1,authorised_request_ids}=options;
  if(!['freeze','run'].includes(mode)||typeof preparation_file!=='string'||!preparation_file
    ||account_budget!==POLICY||!Number.isSafeInteger(max_concurrency)||max_concurrency<1||max_concurrency>3
    ||typeof options.directory!=='string'||!options.directory)fail('EXPLICIT_OPTIONS_REQUIRED');
  if(mode==='run'&&(!Array.isArray(authorised_request_ids)||!authorised_request_ids.length
    ||new Set(authorised_request_ids).size!==authorised_request_ids.length))fail('EXACT_CALL_AUTHORITY_REQUIRED');
  const deps=injected||loadDependencies(options.existing_config_file),directory=path.resolve(ROOT,options.directory);
  if(!injected&&(!directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep)
    ||deps.inputPaths.some(input=>directory===input||directory.startsWith(input+path.sep))))fail('OUTPUT_OVERLAPS_INPUT');
  const baseline=deps.snapshot();
  const assertUnchanged=()=>{if(!equal(deps.snapshot(),baseline))fail('INPUT_CHANGED');};
  const verifyBatch=directory=>{
    deps.verifyBatch(directory,prepared);
    if(deps.approval&&read(path.join(directory,'frozen.json')).approval!==deps.approval)fail('APPROVAL_CHANGED');
  };
  const started=performance.now();
  const prepared=await deps.prepare({preparation_file,limits:{whole_account_budget:account_budget}});
  const preparation_elapsed_ms=performance.now()-started;
  assertUnchanged();
  const requestIds=prepared.requests.map(request=>request.request_id);
  if(!requestIds.length||requestIds.some(id=>typeof id!=='string'||!id)||new Set(requestIds).size!==requestIds.length)fail('DUPLICATE_OR_EMPTY_REQUEST');
  const budget=prepared.requests[0].reading_budget?.account;
  for(const request of prepared.requests)if(request.schema!=='storylines-combined-reading-generation-request/1.5.0'
    ||!budget||budget.policy!==account_budget||!equal(request.reading_budget?.account,budget)
    ||!request.reading_budget?.batch)fail('ACCOUNT_BUDGET_MISSING_OR_MIXED');
  const manifest={schema:'reviewed-grouping-reading-queue/1',preparation_file:path.relative(ROOT,path.resolve(ROOT,preparation_file)),
    account_budget,reviewed_grouping_binding:prepared.binding,input_fingerprints:baseline,
    request_ids:requestIds,request_sha256:prepared.requests.map(request=>hash(JSON.stringify(request))),
    reading_budget:budget,fact_acceptance:false,human_review:'NOT_REVIEWED'};
  const batches=prepared.requests.map((request,batch_index)=>({batch_index,request_id:request.request_id,
    directory:path.join(directory,`batch-${String(batch_index).padStart(2,'0')}`)}));
  if(mode==='freeze') {
    fs.mkdirSync(directory,{recursive:false,mode:0o700});
    deps.saveExclusive(path.join(directory,'queue-inputs.json'),manifest);
    for(const row of batches) {
      assertUnchanged();
      const request=prepared.requests[row.batch_index],binding={...prepared.binding,batch_index:row.batch_index,batch_request_id:request.request_id};
      deps.freezeRequest({directory:row.directory,request,selection:binding,pack_references:true,
        ...(deps.approval?{approval:deps.approval}:{})});
      deps.saveExclusive(path.join(row.directory,'reviewed-grouping-binding.json'),binding);
      verifyBatch(row.directory);
      assertUnchanged();
    }
    const result={state:'FROZEN_NO_CALL',directory,preparation_elapsed_ms,batches,reading_budget:budget,provider_calls:0,
      fact_acceptance:false,human_review:'NOT_REVIEWED'};
    deps.saveExclusive(path.join(directory,'queue-freeze-result.json'),result);
    return result;
  }
  if(!equal(authorised_request_ids,requestIds))fail('EXACT_CALL_AUTHORITY_CHANGED');
  if(!equal(read(path.join(directory,'queue-inputs.json')),manifest))fail('FROZEN_QUEUE_CHANGED');
  for(const row of batches) {
    verifyBatch(row.directory);
    if(fs.existsSync(path.join(row.directory,'generation.reservation.json')))fail('REPEAT_REFUSED');
  }
  assertUnchanged();
  deps.saveExclusive(path.join(directory,'queue-reservation.json'),{request_ids:requestIds,max_concurrency,
    preparation_elapsed_ms,input_fingerprints_sha256:hash(JSON.stringify(baseline)),started_at:new Date().toISOString()});
  let next=0,stopped=null;
  const outcomes=[];
  async function worker() {
    while(next<batches.length&&!stopped) {
      const row=batches[next++];
      try {assertUnchanged();verifyBatch(row.directory);assertUnchanged();}catch(error){stopped=error.message;break;}
      try {
        const output=await deps.run({directory:row.directory});
        outcomes.push({...row,state:'RETURNED_FOR_SOURCE_REVIEW',output});
      } catch(error) {outcomes.push({...row,state:'FAILED_NO_RETRY',error:error.message});}
      try {assertUnchanged();}catch(error){stopped=error.message;}
    }
  }
  await Promise.all(Array.from({length:max_concurrency},worker));
  const attempted=new Set(outcomes.map(row=>row.batch_index));
  const result={state:stopped?'STOPPED_INPUT_CHANGED':outcomes.some(row=>row.state==='FAILED_NO_RETRY')?'COMPLETED_WITH_FAILURES':'COMPLETED_FOR_SOURCE_REVIEW',
    directory,preparation_elapsed_ms,elapsed_ms:performance.now()-started,max_concurrency,stopped,
    outcomes:outcomes.sort((a,b)=>a.batch_index-b.batch_index),
    failed_batches:outcomes.filter(row=>row.state==='FAILED_NO_RETRY').map(row=>row.batch_index),
    unstarted_batches:batches.filter(row=>!attempted.has(row.batch_index)),
    outputs_current:stopped===null,provider_attempts:outcomes.length,fact_acceptance:false,human_review:'NOT_REVIEWED'};
  deps.saveExclusive(path.join(directory,'queue-result.json'),result);
  return result;
}

if(require.main===module) {
  const [mode,preparation_file,directory,...args]=process.argv.slice(2);
  const options={mode,preparation_file,directory};
  for(let i=0;i<args.length;i+=2) {
    if(args[i]==='--account-budget')options.account_budget=args[i+1];
    else if(args[i]==='--concurrency')options.max_concurrency=Number(args[i+1]);
    else if(args[i]==='--authorised-requests')options.authorised_request_ids=read(path.resolve(ROOT,args[i+1]));
    else if(args[i]==='--existing-config')options.existing_config_file=args[i+1];
    else fail('UNKNOWN_OPTION');
  }
  execute(options).then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={execute,fingerprint,loadDependencies,POLICY};
