'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {partitionCombinedSearchMeaning}=require('../../lib/server/combined-search-meaning');
const {buildCombinedMeaningRepairRequest,applyCombinedMeaningRepair}=require('../../lib/server/combined-search-meaning-repair');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..'),DIRECTORY=path.join(ROOT,'.extract-runs/meaning-search-current-context-repair-20260914');
const ORIGINAL=path.join(ROOT,'.extract-runs/meaning-search-current-metsera-20260914');
const MODULES=['lib/server/combined-search-meaning.js','lib/server/combined-search-meaning-repair.js','lib/server/combined-model-reference-codec.js','lib/storylines/codex-cli-model-provider.js','scripts/experiments/run-metsera-output-pilot.cjs'];
const LIMITS={...SETTINGS,timeout_ms:600000,max_input_bytes:300000,max_output_bytes:262144};
const hash=b=>createHash('sha256').update(b).digest('hex'),read=n=>fs.readFileSync(path.join(DIRECTORY,n));
const json=p=>JSON.parse(fs.readFileSync(p,'utf8')),save=(n,v)=>saveExclusive(path.join(DIRECTORY,n),v);

function freeze(){
  if(fs.existsSync(DIRECTORY))throw Error('MEANING_REPAIR_ALREADY_FROZEN');
  const meaning_request=json(path.join(ORIGINAL,'request.json')),original=json(path.join(ORIGINAL,'decoded-result.json'));
  const partition=partitionCombinedSearchMeaning(original,meaning_request,{decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'});
  assert.deepEqual(partition.withheld_findings.map(w=>w.finding.id),['m003']);
  const output=partition.supported_result.output;
  const request=buildCombinedMeaningRepairRequest({meaning_request,output,targets:[
    {finding_id:'m006',field:'reasons',issue_category:'MATERIAL_REASON_OMISSION'},
    {finding_id:'m008',field:'reasons',issue_category:'MATERIAL_REASON_OMISSION'}]});
  assert.equal(request.request_id,'combined-meaning-field-repair-request:a74409373fcb46d5c12305a6d94bb3d37fd33b9a48dd5eac67ed3810ede9809d');
  assert.deepEqual(request,json(path.join(ORIGINAL,'context-repair-request.json')));
  assert.deepEqual(partition,json(path.join(ORIGINAL,'partition.json')));
  for(const source of request.source_units)assert.deepEqual(source,meaning_request.source_units.find(s=>s.index===source.index));
  const encoded=encodeCombinedModelReferences(request);assert.deepEqual(decodeCombinedModelReferences(encoded.model_request,{request,...encoded}),request);
  if(Buffer.byteLength(JSON.stringify(encoded.model_request))>LIMITS.max_input_bytes)throw Error('MEANING_REPAIR_INPUT_LIMIT');
  fs.mkdirSync(DIRECTORY,{mode:0o700});save('partition.json',partition);save('withheld-findings.json',partition.withheld_findings);
  save('meaning-request.json',meaning_request);save('original-supported-output.json',output);
  save('request.json',request);save('coded-request.json',encoded.model_request);save('reference-binding.json',encoded.reference_binding);
  for(const p of MODULES)save(path.basename(p)+'.frozen.txt',fs.readFileSync(path.join(ROOT,p),'utf8'));
  const names=['partition.json','withheld-findings.json','meaning-request.json','original-supported-output.json','request.json','coded-request.json','reference-binding.json'];
  save('frozen.json',{schema:'metsera-meaning-repair-experiment/1',authorised_calls:1,settings:LIMITS,
    authority:'One bounded correction call on m006.reasons and m008.reasons only. No preferred prose, no other finding changes, no retries.',
    original_failure_sha256:hash(fs.readFileSync(path.join(ORIGINAL,'failure.json'))),
    original_decoded_output_sha256:hash(fs.readFileSync(path.join(ORIGINAL,'decoded-result.json'))),
    original_source_audit_sha256:hash(fs.readFileSync(path.join(ORIGINAL,'source-audit.json'))),
    source_inputs_sha256:hash(fs.readFileSync(path.join(ORIGINAL,'request.json'))),
    original_files_sha256:Object.fromEntries(['request.json','decoded-result.json','failure.json','partition.json','source-audit.json','context-repair-request.json','next-correction-preparation.json'].map(n=>[n,hash(fs.readFileSync(path.join(ORIGINAL,n)))])),
    input_sha256:Object.fromEntries(names.map(n=>[n,hash(read(n))])),runner_sha256:hash(fs.readFileSync(__filename)),
    module_sha256:Object.fromEntries(MODULES.map(p=>[p,hash(fs.readFileSync(path.join(ROOT,p)))])),
    created_at:new Date().toISOString(),human_review:false,fact_acceptance:false});
  return {state:'FROZEN_NO_CALL',request_id:request.request_id,targets:request.targets.map(({finding_id,field,issue_category})=>({finding_id,field,issue_category})),
    input_bytes:read('coded-request.json').length,events:request.events.length,records:request.records.length,source_units:request.source_units.length,withheld_findings:1};
}

async function run(){
  const frozen=JSON.parse(read('frozen.json'));
  if(frozen.authorised_calls!==1||JSON.stringify(frozen.settings)!==JSON.stringify(LIMITS)
    ||Object.entries(frozen.input_sha256).some(([n,h])=>hash(read(n))!==h)
    ||hash(fs.readFileSync(__filename))!==frozen.runner_sha256
    ||MODULES.some(p=>hash(fs.readFileSync(path.join(ROOT,p)))!==frozen.module_sha256[p]))throw Error('MEANING_REPAIR_FROZEN_CHANGED');
  for(const [n,h]of Object.entries(frozen.original_files_sha256))assert.equal(hash(fs.readFileSync(path.join(ORIGINAL,n))),h);
  const request=JSON.parse(read('request.json')),model_request=JSON.parse(read('coded-request.json')),reference_binding=JSON.parse(read('reference-binding.json'));
  assert.deepEqual(encodeCombinedModelReferences(request),{model_request,reference_binding});
  assert.deepEqual(decodeCombinedModelReferences(model_request,{request,model_request,reference_binding}),request);
  assert.deepEqual(buildCombinedMeaningRepairRequest({meaning_request:JSON.parse(read('meaning-request.json')),output:JSON.parse(read('original-supported-output.json')),targets:request.targets.map(({finding_id,field,issue_category})=>({finding_id,field,issue_category}))}),request);
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-meaning-repair-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';
  save('reservation.json',{coded_request_sha256:hash(read('coded-request.json')),started_at:new Date().toISOString(),authorised_calls:1,request_retries:0,stream_retries:0,fact_acceptance:false});
  save('invocation.json',{command,binary_real_path:fs.realpathSync(command),args,settings:LIMITS});
  console.log(JSON.stringify({state:'STARTED',request_id:request.request_id,input_bytes:read('coded-request.json').length}));
  const started=Date.now();
  try{
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:read('coded-request.json').toString('utf8'),timeoutMs:LIMITS.timeout_ms,maxStdoutBytes:LIMITS.max_output_bytes,maxStderrBytes:LIMITS.max_stderr_bytes});
    save('transport.json',{...transport,elapsed_ms:Date.now()-started});const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('raw-final.txt',final);
    if(transport.exitCode!==0)throw Error('MEANING_REPAIR_CALL_FAILED');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('MEANING_REPAIR_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    save('parsed.json',parsed);save('coded-result.json',parsed.output);
    const model_result=decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});save('decoded-result.json',model_result);
    const applied=applyCombinedMeaningRepair({repair_request:request,model_result,meaning_request:JSON.parse(read('meaning-request.json')),output:JSON.parse(read('original-supported-output.json'))});
    for(const [n,h]of Object.entries(frozen.original_files_sha256))assert.equal(hash(fs.readFileSync(path.join(ORIGINAL,n))),h);
    assert.equal(hash(fs.readFileSync(__filename)),frozen.runner_sha256);
    for(const p of MODULES)assert.equal(hash(fs.readFileSync(path.join(ROOT,p))),frozen.module_sha256[p]);
    save('result.json',{...applied,provider_calls:1,usage:parsed.usage,elapsed_ms:Date.now()-started,completed_at:new Date().toISOString(),raw_final_sha256:hash(final)});
    return {state:'FORMAT_VALID_NOT_ACCEPTED',operations:model_result.operations.map(o=>({finding_id:o.finding_id,field:o.field,status:o.status})),elapsed_ms:Date.now()-started,usage:parsed.usage};
  }catch(error){if(error.transportResult)save('failed-transport.json',error.transportResult);
    if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(DIRECTORY,'raw-final.txt')))save('raw-final.txt',fs.readFileSync(finalFile,'utf8'));
    save('failure.json',{error:error.message,elapsed_ms:Date.now()-started,fact_acceptance:false});throw error;}
}

module.exports={freeze,run,DIRECTORY};
if(require.main===module){const action=process.argv[2];if(process.argv.length!==3||!['freeze','run'].includes(action))throw Error('Use freeze or run.');Promise.resolve().then(()=>action==='freeze'?freeze():run()).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.message);process.exitCode=1;});}
