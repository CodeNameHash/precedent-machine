'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {buildTargetedSourceRepairRequest,applyTargetedSourceRepair}=require('./targeted-source-repair.cjs');
const {verifyFullBackgroundRecordedResult}=require('./read-full-background-results.cjs');
const {validateCombinedOutput}=require('./metsera-combined-extraction.cjs');
const {batchRequest,validateBatchOutput}=require('./run-metsera-batch-diagnostic.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const ROOT=path.resolve(__dirname,'../..');
const ORIGINAL=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
const BASELINE=path.join(ROOT,'.extract-runs/combined-account-summary-baseline-20260914');
const DIRECTORY=path.join(ROOT,'.extract-runs/combined-summer-diligence-repair-20260914');
const WINDOW='source-8-13',RAW_REF='g7_party1_diligence';
const CANDIDATE='candidate:80b17453488222ce83b6f67dc3e666db844988a7cac234b63b25316a8390ed6c';
const REVISION='revision:cf0ba418ff4fde50a2f03742a2bab663cdbed264c6568c8f476f160399ed3261';
const FIELDS=['actors','description','subject'];
const LIMITS={...SETTINGS,timeout_ms:300000,max_input_bytes:150000,max_output_bytes:262144};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const save=(name,value)=>saveExclusive(path.join(DIRECTORY,name),value);
const dependencies=()=>Object.fromEntries([__filename,require.resolve('./targeted-source-repair.cjs'),
  require.resolve('./read-full-background-results.cjs'),require.resolve('./metsera-combined-extraction.cjs'),
  require.resolve('./run-metsera-batch-diagnostic.cjs'),require.resolve('./run-metsera-output-pilot.cjs'),
  require.resolve('../../lib/storylines/codex-cli-model-provider'),require.resolve('../../lib/storylines/codex-cli-response-journal')]
  .map(file=>[path.relative(ROOT,file),hash(fs.readFileSync(file))]));
const inputOf=request=>Object.fromEntries(['original_output','source_request','allowed_targets','review_issues'].map(key=>[key,request[key]]));
function original() {
  const input_bytes=fs.readFileSync(path.join(ORIGINAL,'inputs.json'));
  const get=suffix=>fs.readFileSync(path.join(ORIGINAL,WINDOW+suffix),'utf8');
  const verified=verifyFullBackgroundRecordedResult({input_bytes,role:WINDOW,request_bytes:get('.request.json'),
    reservation:JSON.parse(get('.reservation.json')),transport:JSON.parse(get('.transport.json')),
    final:get('.final.txt'),result:JSON.parse(get('.result.json'))});
  return {verified,inputs:JSON.parse(input_bytes),input_bytes,result_sha256:hash(get('.result.json'))};
}
function prepare() {
  if(fs.existsSync(DIRECTORY))throw Error('SUMMER_REPAIR_ALREADY_PREPARED');
  const originalData=original(),{verified}=originalData,basis=read(path.join(BASELINE,'basis.json'));
  const selected=basis.fact_account.records.find(row=>row.record_ref.record_id===CANDIDATE);
  if(!selected||selected.record_ref.selected_revision_id!==REVISION||selected.checks.structural.state!=='PASS'
    ||!basis.event_account.unassigned_fact_refs.some(ref=>equal(ref,selected.record_ref))
    ||basis.event_account.events.some(event=>[...event.members,...event.context].some(ref=>ref.record_ref.record_id===CANDIDATE)))throw Error('SUMMER_REPAIR_SELECTED_TARGET_CHANGED');
  const group=verified.expanded.group_outputs.find(row=>row.output.candidates.some(candidate=>candidate.candidate_ref===RAW_REF));
  const sourceGroup=verified.request.groups.find(row=>row.structural_group.structural_group_id===group.structural_group_id);
  const candidate=group.output.candidates.find(row=>row.candidate_ref===RAW_REF);
  if(!FIELDS.every(field=>equal(candidate.value[field],selected.record.value[field])))throw Error('SUMMER_REPAIR_ORIGINAL_VALUE_CHANGED');
  const source11=originalData.inputs.source_units[11];
  if(candidate.source_unit_id!==source11.source_unit_id||sourceGroup.source_units.length!==1
    ||sourceGroup.source_units[0].text!==source11.text)throw Error('SUMMER_REPAIR_SOURCE_CHANGED');
  const request={...buildTargetedSourceRepairRequest({original_output:{group_outputs:[group]},
    source_request:{...verified.request,groups:[sourceGroup]},allowed_targets:FIELDS.map(field=>({structural_group_id:group.structural_group_id,candidate_ref:RAW_REF,field})),
    review_issues:['The source reports further due diligence alongside the discussions with three named parties. Check whether the selected actors, description and subject wrongly convert this collective disclosure into a separately established party-specific diligence commencement. Preserve the disclosed relative period, uncertainty about who performed diligence and the distinction between this disclosure and the separately described Pfizer activity. Independently check only the three allowed fields, without asserting three separate commencements, exact start dates, a joint diligence session or additional source facts. Existing related_event_references are unchanged partial context, not a complete list of the discussions. If a source-faithful change requires any untargeted field to change, return UNRESOLVED.']}),
    window_id:WINDOW,original_result_sha256:originalData.result_sha256};
  const prompt=JSON.stringify(request);if(Buffer.byteLength(prompt)>LIMITS.max_input_bytes)throw Error('SUMMER_REPAIR_INPUT_LIMIT');
  const files=[path.join(BASELINE,'basis.json'),path.join(BASELINE,'source-units.json'),path.join(ORIGINAL,'inputs.json'),
    ...['.request.json','.reservation.json','.transport.json','.final.txt','.result.json'].map(suffix=>path.join(ORIGINAL,WINDOW+suffix))];
  const binding={schema:'recorded-summer-diligence-repair-binding/1',generation_id:randomUUID(),authorised_calls:1,
    authority:'Root authorised exactly one source11 upstream three-field correction on 14 September 2026. No retry, selection, grouping change or other candidate/field change.',
    selected_record_ref:selected.record_ref,selected_value:selected.record.value,selected_evidence_span_ids:selected.selected_evidence_span_ids,
    source_binding:basis.fact_account.source_binding,fact_account_id:basis.fact_account.account_id,source11,
    original_group_id:group.structural_group_id,original_candidate_sha256:hash(JSON.stringify(candidate)),
    original_result_sha256:originalData.result_sha256,request_sha256:hash(prompt),settings:LIMITS,
    input_hashes:Object.fromEntries(files.map(file=>[path.relative(ROOT,file),hash(fs.readFileSync(file))])),
    dependency_hashes:dependencies(),fact_acceptance:false,human_review_state:'NOT_REVIEWED',selected:false};
  fs.mkdirSync(DIRECTORY,{mode:0o700});save('request.json',request);save('binding.json',binding);
  return {state:'PREPARED_NO_CALL',directory:DIRECTORY,request_sha256:binding.request_sha256,input_bytes:Buffer.byteLength(prompt),targets:request.allowed_targets};
}
async function run() {
  const binding=read(path.join(DIRECTORY,'binding.json')),prompt=fs.readFileSync(path.join(DIRECTORY,'request.json'),'utf8'),request=JSON.parse(prompt);
  if(binding.authorised_calls!==1||!equal(binding.settings,LIMITS)||binding.request_sha256!==hash(prompt)
    ||!equal(binding.dependency_hashes,dependencies())||binding.fact_acceptance!==false||binding.selected!==false)throw Error('SUMMER_REPAIR_FROZEN_CHANGED');
  for(const [file,digest]of Object.entries(binding.input_hashes))if(hash(fs.readFileSync(path.join(ROOT,file)))!==digest)throw Error('SUMMER_REPAIR_INPUT_CHANGED');
  const originalData=original();if(originalData.result_sha256!==binding.original_result_sha256)throw Error('SUMMER_REPAIR_ORIGINAL_CHANGED');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-summer-repair-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json'),command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const invocation={command,binary_real_path:fs.realpathSync(command),args,settings:LIMITS},started=Date.now();
  save('reservation.json',{generation_id:binding.generation_id,started_at:new Date(started).toISOString(),authorised_calls:1,
    binding_sha256:hash(fs.readFileSync(path.join(DIRECTORY,'binding.json'))),request_sha256:hash(prompt),invocation});
  const journal=createFileCodexCliResponseJournal({directory:path.join(DIRECTORY,'journal')});
  const attempt=journal.prepareAttempt({request_digest:hash(prompt),provider_invocation:invocation});if(attempt.action!=='EXECUTE')throw Error('SUMMER_REPAIR_REPEAT_REFUSED');
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM',
    'SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));env.NO_COLOR='1';
  let received=false;
  console.log(JSON.stringify({state:'STARTED',generation_id:binding.generation_id,input_bytes:Buffer.byteLength(prompt),authorised_calls:1}));
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:prompt,timeoutMs:LIMITS.timeout_ms,
      maxStdoutBytes:LIMITS.max_output_bytes,maxStderrBytes:LIMITS.max_stderr_bytes});
    save('transport.json',{...transport,elapsed_ms:Date.now()-started});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('final.txt',final);
    journal.recordReceived({attempt_id:attempt.attempt_id,stdout:transport.stdout,final_response:final,
      exit_code:transport.exitCode,exit_signal:transport.exitSignal||null,exit_classification:transport.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;
    if(transport.exitCode!==0)throw Error('SUMMER_REPAIR_NATIVE_FAILURE');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('SUMMER_REPAIR_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});save('parsed.json',parsed);
    const applied=applyTargetedSourceRepair(inputOf(request),parsed.output),full=structuredClone(originalData.verified.expanded);
    const index=full.group_outputs.findIndex(group=>group.structural_group_id===binding.original_group_id);full.group_outputs[index]=applied.expanded.group_outputs[0];
    const normalized=validateCombinedOutput(originalData.inputs,WINDOW,full,batchRequest,validateBatchOutput);
    save('result.json',{...parsed,...applied,normalized,elapsed_ms:Date.now()-started,selected:false});
    journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'targeted-source-repair/1',state:'ACCEPTED',result_code:'STRUCTURE_VALID_NOT_FACT_ACCEPTANCE'});
    return {state:'STRUCTURE_VALID_NOT_ACCEPTED',operations:parsed.output.operations,usage:parsed.usage,elapsed_ms:Date.now()-started,selected:false};
  } catch(error) {
    if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'targeted-source-repair/1',state:'REFUSED',result_code:'OUTPUT_REFUSED'});
    else {const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('final.txt',final);
      save('failed-transport.json',{...(error.transportResult||{}),final_response:final});
      journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'SUMMER_REPAIR_FAILED',stdout:error.transportResult?.stdout||null,final_response:final});}
    save('failure.json',{error:error.message,elapsed_ms:Date.now()-started,fact_acceptance:false});throw error;
  }
}
module.exports={prepare,run,DIRECTORY,original};
if(require.main===module)Promise.resolve().then(()=>process.argv[2]==='prepare'?prepare():process.argv[2]==='run'?run():Promise.reject(Error('Use prepare or run.')))
  .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
