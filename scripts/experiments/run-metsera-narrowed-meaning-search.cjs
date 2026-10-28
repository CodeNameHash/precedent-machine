'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {prepareCombinedSearchCandidates}=require('../../lib/server/combined-search-candidates');
const {QUESTION,buildCombinedSearchMeaningRequest,validateCombinedSearchMeaning}=require('../../lib/server/combined-search-meaning');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/meaning-search-narrowed-metsera-20260913');
const BASELINE=path.join(ROOT,'.extract-runs/meaning-search-metsera-20260913');
const PREPARATION=path.join(ROOT,'.extract-runs/meaning-search-candidates-metsera-20260913');
const INDEX=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913/combined-search-versions/0a23030e28d72dcc9047877cb3782d542760df49d4e353e88bb75e70baedeea9/search-index.json');
const MODULES=['lib/server/combined-search-meaning.js','lib/server/combined-search-candidates.js','lib/server/combined-model-reference-codec.js'];
const LIMITS={...SETTINGS,timeout_ms:600000,max_input_bytes:600000,max_output_bytes:524288};
const POLICY={decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=name=>fs.readFileSync(path.join(DIRECTORY,name));
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const save=(name,value)=>saveExclusive(path.join(DIRECTORY,name),value);

function freeze(){
  if(fs.existsSync(DIRECTORY))throw Error('NARROWED_MEANING_ALREADY_FROZEN');
  const index=json(INDEX),selection=prepareCombinedSearchCandidates({index});
  assert.deepEqual(selection.primary,json(path.join(PREPARATION,'primary-narrowed.json')));
  if(selection.primary.events.length!==38)throw Error('NARROWED_MEANING_EVENT_COUNT_CHANGED');
  const request=buildCombinedSearchMeaningRequest({index,question:QUESTION,candidate_selection:selection});
  const encoded=encodeCombinedModelReferences(request);
  assert.deepEqual(decodeCombinedModelReferences(encoded.model_request,{request,...encoded}),request);
  if(Buffer.byteLength(JSON.stringify(encoded.model_request))>LIMITS.max_input_bytes)throw Error('NARROWED_MEANING_INPUT_LIMIT');
  fs.mkdirSync(DIRECTORY,{mode:0o700});
  save('expected-comparison.json',json(path.join(PREPARATION,'expected-finding-references.json')));
  save('candidate-selection.json',selection);
  save('request.json',request);save('coded-request.json',encoded.model_request);save('reference-binding.json',encoded.reference_binding);
  for(const modulePath of MODULES)save(path.basename(modulePath)+'.frozen.txt',fs.readFileSync(path.join(ROOT,modulePath),'utf8'));
  const frozen={schema:'metsera-narrowed-meaning-experiment/1',authorised_calls:1,
    authority:'One additional bounded narrowed Metsera meaning-search call, no retries, expected findings outside prompt.',
    settings:LIMITS,validation_policy:POLICY,index_sha256:hash(fs.readFileSync(INDEX)),
    source_inputs_sha256:json(path.join(BASELINE,'frozen.json')).source_inputs_sha256,
    original_request_sha256:hash(fs.readFileSync(path.join(BASELINE,'request.json'))),
    baseline_result_sha256:hash(fs.readFileSync(path.join(BASELINE,'parsed.json'))),
    request_sha256:hash(read('request.json')),coded_request_sha256:hash(read('coded-request.json')),
    reference_binding_sha256:hash(read('reference-binding.json')),comparison_sha256:hash(read('expected-comparison.json')),
    selection_sha256:hash(read('candidate-selection.json')),runner_sha256:hash(fs.readFileSync(__filename)),
    module_sha256:Object.fromEntries(MODULES.map(p=>[p,hash(fs.readFileSync(path.join(ROOT,p)))])),
    created_at:new Date().toISOString(),human_review:false,fact_acceptance:false};
  save('frozen.json',frozen);
  return {state:'FROZEN_NO_CALL',directory:DIRECTORY,request_id:request.request_id,
    raw_bytes:read('request.json').length,coded_bytes:read('coded-request.json').length,
    events:request.events.length,records:request.records.length,source_units:request.source_units.length,
    expected_findings_sent_to_model:false,reference_dictionary_sent_to_model:false};
}

async function run(){
  const frozen=JSON.parse(read('frozen.json'));
  for(const [field,file] of [['request_sha256','request.json'],['coded_request_sha256','coded-request.json'],
    ['reference_binding_sha256','reference-binding.json'],['comparison_sha256','expected-comparison.json'],['selection_sha256','candidate-selection.json']])
    if(hash(read(file))!==frozen[field])throw Error('NARROWED_MEANING_FROZEN_INPUT_CHANGED');
  if(frozen.authorised_calls!==1||JSON.stringify(frozen.settings)!==JSON.stringify(LIMITS)
    ||hash(fs.readFileSync(__filename))!==frozen.runner_sha256
    ||MODULES.some(p=>hash(fs.readFileSync(path.join(ROOT,p)))!==frozen.module_sha256[p]))throw Error('NARROWED_MEANING_FROZEN_CODE_CHANGED');
  const request=JSON.parse(read('request.json')),model_request=JSON.parse(read('coded-request.json')),
    reference_binding=JSON.parse(read('reference-binding.json'));
  assert.deepEqual(decodeCombinedModelReferences(model_request,{request,model_request,reference_binding}),request);
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-narrowed-meaning-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex');
  const args=buildArgs(work,finalFile),env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG',
    'LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME',
    'XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';
  save('reservation.json',{coded_request_sha256:frozen.coded_request_sha256,frozen_sha256:hash(read('frozen.json')),
    started_at:new Date().toISOString(),authorised_calls:1,request_retries:0,stream_retries:0,fact_acceptance:false});
  save('invocation.json',{command,binary_real_path:fs.realpathSync(command),args,settings:LIMITS});
  console.log(JSON.stringify({state:'STARTED',request_id:request.request_id,input_bytes:read('coded-request.json').length}));
  const started=Date.now();
  try{
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:read('coded-request.json').toString('utf8'),
      timeoutMs:LIMITS.timeout_ms,maxStdoutBytes:LIMITS.max_output_bytes,maxStderrBytes:LIMITS.max_stderr_bytes});
    save('transport.json',{...transport,elapsed_ms:Date.now()-started});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('raw-final.txt',final);
    if(transport.exitCode!==0)throw Error('NARROWED_MEANING_CALL_FAILED');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('NARROWED_MEANING_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    save('parsed.json',parsed);save('coded-result.json',parsed.output);
    const output=decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});save('decoded-result.json',output);
    const checked=validateCombinedSearchMeaning(output,request,POLICY);
    save('result.json',{...checked,usage:parsed.usage,elapsed_ms:Date.now()-started,provider_calls:1,
      raw_final_sha256:hash(final),request_sha256:frozen.request_sha256,coded_request_sha256:frozen.coded_request_sha256,
      reference_binding_sha256:frozen.reference_binding_sha256});
    return {state:'FORMAT_VALID_NOT_ACCEPTED',findings:output.findings.length,checked_events:output.event_checks.length,elapsed_ms:Date.now()-started,usage:parsed.usage};
  }catch(error){
    if(error.transportResult)save('failed-transport.json',error.transportResult);
    if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(DIRECTORY,'raw-final.txt')))save('raw-final.txt',fs.readFileSync(finalFile,'utf8'));
    save('failure.json',{error:error.message,elapsed_ms:Date.now()-started,fact_acceptance:false});throw error;
  }
}

module.exports={freeze,run,DIRECTORY};
if(require.main===module){const action=process.argv[2];if(process.argv.length!==3||!['freeze','run'].includes(action))throw Error('Use freeze or run.');
  Promise.resolve().then(()=>action==='freeze'?freeze():run()).then(r=>console.log(JSON.stringify(r)))
    .catch(error=>{console.error(error.message);process.exitCode=1;});}
