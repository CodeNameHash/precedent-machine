'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {buildCombinedReferenceLimitations}=require('../../lib/server/combined-reference-limitations');
const {buildCombinedGroupingResolutionRequest,validateCombinedGroupingResolution}=require('../../lib/server/combined-event-grouping-generation');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..'),DIRECTORY=path.join(ROOT,'.extract-runs/secureworks-prior-bid-resolution-20261018');
const LIMITS={...SETTINGS,timeout_ms:600000,max_input_bytes:500000,max_output_bytes:524288};
const MODULES=[__filename,require.resolve('../../lib/storylines/local-source-bundle'),require.resolve('../../lib/server/combined-reference-limitations'),
  require.resolve('../../lib/server/combined-event-grouping-generation'),require.resolve('../../lib/server/combined-event-preparation'),
  require.resolve('../../lib/server/combined-model-reference-codec'),require.resolve('./run-metsera-output-pilot.cjs')];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const moduleHashes=()=>MODULES.map(file=>({file,sha256:hash(fs.readFileSync(file))}));
const read=name=>fs.readFileSync(path.join(DIRECTORY,name));
const save=(name,value)=>saveExclusive(path.join(DIRECTORY,name),value);
async function prepare() {
  const input=JSON.parse(fs.readFileSync(path.join(ROOT,'.extract-runs/secureworks-grouping-20261017/basis.json')));
  input.canonical_bytes=loadLocalSourceBundle({directory:path.join(ROOT,'.extract-runs/combined-product-secureworks-20261017')}).readCanonicalBytes();
  const limitations=buildCombinedReferenceLimitations(input);
  const prefixes=['21b19ead','549a75ae','234f52b0','64dc4d6f','93904c66'];
  const records=prefixes.map(prefix=>{
    const matches=input.fact_account.records.filter(row=>row.record_ref.record_id.startsWith('candidate:'+prefix));
    if(matches.length!==1)throw Error('PRIOR_BID_RECORD_NOT_UNIQUE');
    return matches[0].record_ref.record_id;
  });
  const request=buildCombinedGroupingResolutionRequest({...input,reference_limitations:limitations,
    cases:[{case_id:'secureworks-oct16-oct18-prior-proposals',record_ids:records,source_indices:[83,85,86,89,90,101,103]}]});
  return {request,encoding:encodeCombinedModelReferences(request),limitations,
    basis:{snapshot:input.snapshot,fact_account:input.fact_account,source_account:input.source_account},
    provenance:{source_directory:'.extract-runs/combined-product-secureworks-20261017',new_extraction:false}};
}
async function freeze() {
  if(fs.existsSync(DIRECTORY))throw Error('PRIOR_BID_ALREADY_FROZEN');
  const prepared=await prepare(),request=prepared.request,encoded=JSON.stringify(prepared.encoding.model_request);
  if(Buffer.byteLength(encoded)>LIMITS.max_input_bytes)throw Error('PRIOR_BID_INPUT_LIMIT');
  const evaluation={schema:'secureworks-prior-bid-frozen-expectations/1',sent_to_model:false,request_id:request.request_id,
    source_indices:[83,85,86,89,90,101,103],expectations:[
      'Check the prior offer for each October16 and October18 change using the full supplied source.',
      'Preserve October18 offer timing separately from the October19 Board report.',
      'Leave the October16 missing target name unresolved; do not invent a payment form or unchanged terms.',
      'Do not select or change any fact or event grouping in this call.'
    ],human_review:'NOT_REVIEWED',fact_acceptance:false};
  fs.mkdirSync(DIRECTORY,{mode:0o700});
  save('request.json',request);save('model-request.json',prepared.encoding.model_request);save('reference-binding.json',prepared.encoding.reference_binding);
  save('reference-limitations.json',prepared.limitations);save('basis.json',prepared.basis);save('expected-cases.json',evaluation);
  save('frozen.json',{schema:'secureworks-prior-bid-resolution/1',authorised_calls:1,
    authority:'Active product goal authorises one bounded prior-bid reference-resolution call on existing saved SecureWorks records; no retries or selected changes.',
    provenance:prepared.provenance,request_sha256:hash(read('request.json')),model_request_sha256:hash(read('model-request.json')),
    reference_binding_sha256:hash(read('reference-binding.json')),basis_sha256:hash(read('basis.json')),
    limitations_sha256:hash(read('reference-limitations.json')),evaluation_sha256:hash(read('expected-cases.json')),
    module_hashes:moduleHashes(),settings:LIMITS,created_at:new Date().toISOString(),human_review:false,fact_acceptance:false});
  return {state:'FROZEN_NO_CALL',request_id:request.request_id,records:request.records.length,source_indices:request.source_units.map(u=>u.index),
    concept_counts:request.records.reduce((a,r)=>(a[r.record_ref.concept_id]=(a[r.record_ref.concept_id]||0)+1,a),{}),
    limitations:request.reference_limitations.length,model_input_bytes:Buffer.byteLength(encoded),full_input_bytes:read('request.json').length};
}
async function run() {
  const frozen=JSON.parse(read('frozen.json'));
  for(const [name,key] of [['request.json','request_sha256'],['model-request.json','model_request_sha256'],['reference-binding.json','reference_binding_sha256'],
    ['basis.json','basis_sha256'],['reference-limitations.json','limitations_sha256'],['expected-cases.json','evaluation_sha256']])if(hash(read(name))!==frozen[key])throw Error('PRIOR_BID_FROZEN_INPUT_CHANGED');
  if(frozen.authorised_calls!==1||JSON.stringify(frozen.module_hashes)!==JSON.stringify(moduleHashes())||JSON.stringify(frozen.settings)!==JSON.stringify(LIMITS))throw Error('PRIOR_BID_FROZEN_CODE_CHANGED');
  const request=JSON.parse(read('request.json')),model_request=JSON.parse(read('model-request.json')),reference_binding=JSON.parse(read('reference-binding.json'));
  decodeCombinedModelReferences({}, {request,model_request,reference_binding});
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'secureworks-prior-bid-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM',
    'SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';
  save('reservation.json',{request_sha256:frozen.request_sha256,frozen_sha256:hash(read('frozen.json')),started_at:new Date().toISOString(),
    authorised_calls:1,request_retries:0,stream_retries:0,fact_acceptance:false});
  save('invocation.json',{command,binary_real_path:fs.realpathSync(command),args,settings:LIMITS});
  console.log(JSON.stringify({state:'STARTED',request_id:request.request_id}));const start=Date.now();
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:read('model-request.json').toString(),
      timeoutMs:LIMITS.timeout_ms,maxStdoutBytes:LIMITS.max_output_bytes,maxStderrBytes:LIMITS.max_stderr_bytes});
    save('transport.json',{...transport,elapsed_ms:Date.now()-start});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('final.txt',final);
    if(transport.exitCode!==0)throw Error('PRIOR_BID_CALL_FAILED');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('PRIOR_BID_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});save('parsed.json',parsed);
    const output=decodeCombinedModelReferences(parsed.output,{request,model_request,reference_binding});save('decoded-output.json',output);
    const validation=validateCombinedGroupingResolution(output,request);save('validation.json',validation);
    const result={state:'FORMAT_VALID_SOURCE_REVIEW_REQUIRED',request_id:request.request_id,validation_id:validation.validation_id,
      decisions:output.decisions.length,reference_resolutions:output.reference_resolutions.length,elapsed_ms:Date.now()-start,
      usage:parsed.usage,provider_calls:1,request_sha256:frozen.request_sha256,final_sha256:hash(final),human_review:'NOT_REVIEWED',fact_acceptance:false};save('result.json',result);return result;
  }catch(error){if(error.transportResult)save('failed-transport.json',error.transportResult);
    if(fs.existsSync(finalFile)&&!fs.existsSync(path.join(DIRECTORY,'final.txt')))save('final.txt',fs.readFileSync(finalFile,'utf8'));
    save('failure.json',{error:error.message,elapsed_ms:Date.now()-start,fact_acceptance:false});throw error;}
}
module.exports={prepare,freeze,run,DIRECTORY};
if(require.main===module){if(process.argv.length!==3||!['freeze','run'].includes(process.argv[2]))throw Error('Use freeze or run.');
  Promise.resolve().then(()=>process.argv[2]==='freeze'?freeze():run()).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});}
