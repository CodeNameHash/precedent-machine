'use strict';

const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {buildCombinedGroupingRequest,validateCombinedGrouping}=require('../../lib/server/combined-event-grouping-generation');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/event-grouping-metsera-20260913');
const REVISION='7bbd3bb8db593de101e4c6376e87db9214604a345b5d30384ee56062ae165d6e';
const LIMITS={...SETTINGS,timeout_ms:600000,max_input_bytes:500000,max_output_bytes:524288};
const MODULES=[__filename,require.resolve('../../lib/server/combined-event-grouping-generation'),
  require.resolve('../../lib/server/combined-event-preparation'),require.resolve('../../lib/server/combined-model-reference-codec'),
  require.resolve('./run-metsera-output-pilot.cjs')];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=name=>fs.readFileSync(path.join(DIRECTORY,name));
const save=(name,value)=>saveExclusive(path.join(DIRECTORY,name),value);
const moduleHashes=()=>MODULES.map(file=>({file,sha256:hash(fs.readFileSync(file))}));
function prepare() {
  const basisFile=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',REVISION+'.basis.json');
  const inputFile=path.join(ROOT,'.extract-runs/extraction-full-background-20260913/inputs.json');
  const basisBytes=fs.readFileSync(basisFile),inputBytes=fs.readFileSync(inputFile);
  const basis=JSON.parse(basisBytes),units=JSON.parse(inputBytes).source_units.map(({index,source_unit_id,text})=>({index,source_unit_id,text}));
  const expectedUnits=basis.source_index.source_units;
  if(units.length!==95||units.some((u,i)=>u.index!==i||u.source_unit_id!==expectedUnits[i].source_unit_id))throw Error('GROUPING_ORIGINAL_SOURCE_CHANGED');
  const unitById=new Map(units.map(u=>[u.source_unit_id,u.index]));
  const evidence=new Map(basis.fact_account.evidence_catalog.map(e=>[e.evidence_span_id,e]));
  const cases=[{case_id:'june-2-3',source_indices:[9,10]},{case_id:'september-12',source_indices:[60]}].map(c=>({
    case_id:c.case_id,record_ids:basis.fact_account.records.filter(r=>r.selected_evidence_span_ids.some(id=>c.source_indices.includes(unitById.get(evidence.get(id)?.source_unit_id))))
      .map(r=>r.record_ref.record_id),source_indices:c.source_indices}));
  const request=buildCombinedGroupingRequest({fact_account:basis.fact_account,source_account:basis.source_account,source_units:units,cases});
  return {request,encoding:encodeCombinedModelReferences(request),basis_file:basisFile,basis_sha256:hash(basisBytes),input_file:inputFile,input_sha256:hash(inputBytes)};
}
function freeze() {
  if(fs.existsSync(DIRECTORY))throw Error('GROUPING_ALREADY_FROZEN');
  const prepared=prepare();
  const evaluation={schema:'metsera-grouping-frozen-expectations/1',sent_to_model:false,request_id:prepared.request.request_id,
    cases:[{source_indices:[9,10],expectations:[
      'June 2 Pfizer non-binding cash proposal is not owned by the June 3 Board meeting.',
      'June 3 meeting owns management attendance and the Board determination made following discussion.',
      'The three determinations remain together: communicate insufficiency, continue engaging to improve the offer, and assess strategic opportunities.',
      'The later management rejection letter is separate from the meeting. Do not attribute the letter’s significant-undervaluation wording as an additional disclosed in-meeting reason.'
    ]},{source_indices:[60],expectations:[
      'The September 12 management meeting owns its two attendance records.',
      'The data-room access grant is a separately disclosed action, not proven to occur in the meeting. SEPARATE or an explicit unresolved ownership proposal is permissible.',
      'Do not infer before/after timing for the access grant from the conjunction and.'
    ]}],source_units:prepared.request.source_units,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const encoded=JSON.stringify(prepared.encoding.model_request);
  if(Buffer.byteLength(encoded)>LIMITS.max_input_bytes)throw Error('GROUPING_INPUT_LIMIT');
  fs.mkdirSync(DIRECTORY,{mode:0o700});
  save('expected-cases.json',evaluation);save('request.json',prepared.request);
  save('model-request.json',prepared.encoding.model_request);save('reference-binding.json',prepared.encoding.reference_binding);
  save('frozen.json',{schema:'metsera-event-grouping-experiment/1',authorised_calls:1,
    authority:'Parent authorises one source-only grouping call for June 3 and September 12, no retries.',
    basis_file:prepared.basis_file,basis_sha256:prepared.basis_sha256,input_file:prepared.input_file,input_sha256:prepared.input_sha256,
    request_sha256:hash(read('request.json')),model_request_sha256:hash(read('model-request.json')),
    reference_binding_sha256:hash(read('reference-binding.json')),evaluation_sha256:hash(read('expected-cases.json')),
    module_hashes:moduleHashes(),settings:LIMITS,created_at:new Date().toISOString(),human_review:false,fact_acceptance:false});
  return {state:'FROZEN_NO_CALL',directory:DIRECTORY,request_id:prepared.request.request_id,records:prepared.request.records.length,
    source_indices:prepared.request.source_units.map(u=>u.index),model_input_bytes:Buffer.byteLength(encoded),full_input_bytes:read('request.json').length};
}
async function run() {
  const frozen=JSON.parse(read('frozen.json'));
  if(frozen.authorised_calls!==1||hash(read('request.json'))!==frozen.request_sha256
    ||hash(read('model-request.json'))!==frozen.model_request_sha256||hash(read('reference-binding.json'))!==frozen.reference_binding_sha256
    ||hash(read('expected-cases.json'))!==frozen.evaluation_sha256||JSON.stringify(frozen.module_hashes)!==JSON.stringify(moduleHashes())
    ||JSON.stringify(frozen.settings)!==JSON.stringify(LIMITS)||hash(fs.readFileSync(frozen.basis_file))!==frozen.basis_sha256
    ||hash(fs.readFileSync(frozen.input_file))!==frozen.input_sha256)throw Error('GROUPING_FROZEN_INPUT_CHANGED');
  const request=JSON.parse(read('request.json')),model_request=JSON.parse(read('model-request.json')),reference_binding=JSON.parse(read('reference-binding.json'));
  decodeCombinedModelReferences({}, {request,model_request,reference_binding});
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-event-grouping-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex');
  const args=buildArgs(work,finalFile),env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL',
    'LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME']
    .filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';
  save('reservation.json',{request_sha256:frozen.request_sha256,model_request_sha256:frozen.model_request_sha256,
    frozen_sha256:hash(read('frozen.json')),started_at:new Date().toISOString(),authorised_calls:1,request_retries:0,stream_retries:0,fact_acceptance:false});
  save('invocation.json',{command,binary_real_path:fs.realpathSync(command),args,settings:LIMITS});
  console.log(JSON.stringify({state:'STARTED',request_id:request.request_id,model_input_bytes:read('model-request.json').length}));
  const start=Date.now();
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:read('model-request.json').toString('utf8'),
      timeoutMs:LIMITS.timeout_ms,maxStdoutBytes:LIMITS.max_output_bytes,maxStderrBytes:LIMITS.max_stderr_bytes});
    save('transport.json',{...transport,elapsed_ms:Date.now()-start});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('final.txt',final);
    if(transport.exitCode!==0)throw Error('GROUPING_CALL_FAILED');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('GROUPING_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    save('parsed.json',parsed);
    const output=decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});save('decoded-output.json',output);
    const validation=validateCombinedGrouping(output,request);save('validation.json',validation);
    const result={state:'FORMAT_VALID_SOURCE_REVIEW_REQUIRED',request_id:request.request_id,validation_id:validation.validation_id,
      decisions:output.decisions.length,elapsed_ms:Date.now()-start,usage:parsed.usage,provider_calls:1,
      request_sha256:frozen.request_sha256,final_sha256:hash(final),human_review:'NOT_REVIEWED',fact_acceptance:false};
    save('result.json',result);return result;
  } catch(error) {
    if(error.transportResult)save('failed-transport.json',error.transportResult);
    if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(DIRECTORY,'final.txt')))save('final.txt',fs.readFileSync(finalFile,'utf8'));
    save('failure.json',{error:error.message,elapsed_ms:Date.now()-start,fact_acceptance:false});throw error;
  }
}
module.exports={prepare,freeze,run,DIRECTORY};
if(require.main===module) {
  if(process.argv.length!==3||!['freeze','run'].includes(process.argv[2]))throw Error('Use freeze or run.');
  Promise.resolve().then(()=>process.argv[2]==='freeze'?freeze():run()).then(result=>console.log(JSON.stringify(result)))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
