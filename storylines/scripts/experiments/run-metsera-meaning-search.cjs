'use strict';

const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {loadLocalCombinedSearch}=require('../../lib/server/combined-reading-search');
const {QUESTION,buildCombinedSearchMeaningRequest,validateCombinedSearchMeaning}=require('../../lib/server/combined-search-meaning');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/meaning-search-metsera-20260913');
const MODULE=require.resolve('../../lib/server/combined-search-meaning');
const LIMITS={...SETTINGS,timeout_ms:600000,max_input_bytes:1000000,max_output_bytes:524288};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=name=>fs.readFileSync(path.join(DIRECTORY,name));
const save=(name,value)=>saveExclusive(path.join(DIRECTORY,name),value);
const EXPECTED_CASES=[
  {source_index:4,expectation:'January 23 Board: Party 1 proposal insufficient in value and closing certainty. Preserve regulatory-clearance timing/non-clearance concerns and IPO unless material improvement. The later communication is separate.'},
  {source_index:10,expectation:'June 3 Board: Pfizer June 2 proposal insufficient. Continue engaging for improvement and assess other strategic opportunities. The later rejection letter states significant undervaluation and is not a second Board meeting.'},
  {source_index:26,expectation:'Second August 15 Board: Party 1 August 15 call proposal insufficient; direct management to say so. Do not invent a further reason not disclosed in this passage. Keep the later communication separate.'}
];

function freeze() {
  if(fs.existsSync(DIRECTORY))throw Error('MEANING_EXPERIMENT_ALREADY_FROZEN');
  const prepared=loadLocalCombinedSearch(),request=buildCombinedSearchMeaningRequest({index:prepared.index,question:QUESTION});
  if(request.source_units.length!==95)throw Error('MEANING_METSERA_SCOPE_INVALID');
  const original=fs.readFileSync(path.join(ROOT,'.extract-runs/extraction-full-background-20260913/inputs.json'));
  const source=JSON.parse(original).source_units;
  if(JSON.stringify(source.map(({index,source_unit_id,text})=>({index,source_unit_id,text})))!==JSON.stringify(request.source_units)) {
    throw Error('MEANING_SOURCE_TEXT_CHANGED');
  }
  const prompt=JSON.stringify(request);
  if(Buffer.byteLength(prompt)>LIMITS.max_input_bytes)throw Error('MEANING_INPUT_LIMIT');
  const evaluation={schema:'metsera-meaning-search-frozen-evaluation/1',question:QUESTION,
    request_id:request.request_id,source_inputs_sha256:hash(original),sent_to_model:false,
    purpose:'Three predeclared checks, not a complete answer key or retrieval filter.',
    cases:EXPECTED_CASES.map(c=>({...c,source_unit_id:source[c.source_index].source_unit_id,source_text:source[c.source_index].text})),
    human_review:false,fact_acceptance:false};
  fs.mkdirSync(DIRECTORY,{mode:0o700});
  save('expected-cases.json',evaluation);
  save('request.json',request);
  const frozen={schema:'metsera-meaning-search-experiment/1',authorised_calls:1,
    authority:'Parent task authorises one bounded source-grounded Metsera meaning-search call; no retries or other deals.',
    question:QUESTION,preparation_id:prepared.preparation.preparation_id,index_id:prepared.index.index_id,
    source_inputs_sha256:hash(original),request_sha256:hash(prompt),evaluation_sha256:hash(read('expected-cases.json')),
    runner_sha256:hash(fs.readFileSync(__filename)),module_sha256:hash(fs.readFileSync(MODULE)),settings:LIMITS,
    created_at:new Date().toISOString(),human_review:false,fact_acceptance:false};
  save('frozen.json',frozen);
  return {state:'FROZEN_NO_CALL',directory:DIRECTORY,request_id:request.request_id,
    input_bytes:Buffer.byteLength(prompt),events:request.events.length,records:request.records.length,
    source_units:request.source_units.length,expected_cases_in_prompt:false};
}

async function run() {
  const frozen=JSON.parse(read('frozen.json')),requestBytes=read('request.json'),request=JSON.parse(requestBytes);
  if(frozen.authorised_calls!==1||hash(requestBytes)!==frozen.request_sha256
    ||hash(read('expected-cases.json'))!==frozen.evaluation_sha256
    ||hash(fs.readFileSync(__filename))!==frozen.runner_sha256||hash(fs.readFileSync(MODULE))!==frozen.module_sha256
    ||JSON.stringify(frozen.settings)!==JSON.stringify(LIMITS))throw Error('MEANING_FROZEN_INPUT_CHANGED');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-meaning-search-'));
  fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex');
  const args=buildArgs(work,finalFile),env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG',
    'LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME',
    'XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  env.NO_COLOR='1';
  save('reservation.json',{request_sha256:frozen.request_sha256,frozen_sha256:hash(read('frozen.json')),
    started_at:new Date().toISOString(),authorised_calls:1,request_retries:0,stream_retries:0,fact_acceptance:false});
  save('invocation.json',{command,binary_real_path:fs.realpathSync(command),args,settings:LIMITS});
  console.log(JSON.stringify({state:'STARTED',request_id:request.request_id,input_bytes:requestBytes.length}));
  const started=Date.now();
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:requestBytes.toString('utf8'),
      timeoutMs:LIMITS.timeout_ms,maxStdoutBytes:LIMITS.max_output_bytes,maxStderrBytes:LIMITS.max_stderr_bytes});
    save('transport.json',{...transport,elapsed_ms:Date.now()-started});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;
    if(final!==null)save('final.txt',final);
    if(transport.exitCode!==0)throw Error('MEANING_CALL_FAILED');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('MEANING_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',
      nativeFinalResponse:final,nativeFinalRequired:true});
    save('parsed.json',parsed);
    const checked=validateCombinedSearchMeaning(parsed.output,request);
    save('result.json',{...checked,usage:parsed.usage,elapsed_ms:Date.now()-started,
      final_sha256:hash(final),request_sha256:frozen.request_sha256,provider_calls:1});
    return {state:'FORMAT_VALID_NOT_ACCEPTED',findings:checked.output.findings.length,
      checked_events:checked.output.event_checks.length,elapsed_ms:Date.now()-started,usage:parsed.usage};
  } catch(error) {
    if(error.transportResult)save('failed-transport.json',error.transportResult);
    if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(DIRECTORY,'final.txt')))save('final.txt',fs.readFileSync(finalFile,'utf8'));
    save('failure.json',{error:error.message,elapsed_ms:Date.now()-started,fact_acceptance:false});
    throw error;
  }
}

module.exports={freeze,run,EXPECTED_CASES,DIRECTORY};
if(require.main===module) {
  const action=process.argv[2];
  if(process.argv.length!==3||!['freeze','run'].includes(action))throw Error('Use freeze or run.');
  Promise.resolve().then(()=>action==='freeze'?freeze():run()).then(result=>console.log(JSON.stringify(result)))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
