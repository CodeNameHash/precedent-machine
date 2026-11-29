'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {buildTargetedSourceRepairRequest,applyTargetedSourceRepair}=require('./targeted-source-repair.cjs');
const {readCombinedExtractionResult}=require('./verify-combined-extraction-result.cjs');
const {validateCombinedOutput}=require('./metsera-combined-extraction.cjs');
const {batchRequest,validateBatchOutput}=require('./run-metsera-batch-diagnostic.cjs');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const ROOT=path.resolve(__dirname,'../..');
const ORIGINAL=path.join(ROOT,'.extract-runs/extraction-combined-20260913');
const DIRECTORY=path.join(ROOT,'.extract-runs/combined-board-payment-repair-20260913');
const WINDOW='september-first-meeting';
const CANDIDATE='candidate:7a8260ca459bd9d8a1e89f89a652762131742850b2805e64fdf1bfc8e3f8617e';
const sha=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const dependencies=()=>Object.fromEntries([__filename,require.resolve('./targeted-source-repair.cjs'),
  require.resolve('./metsera-combined-extraction.cjs'),require.resolve('./run-metsera-batch-diagnostic.cjs'),
  require.resolve('./run-metsera-output-pilot.cjs')].map(file=>[path.relative(ROOT,file),sha(fs.readFileSync(file))]));
const inputOf=request=>Object.fromEntries(['original_output','source_request','allowed_targets','review_issues'].map(key=>[key,request[key]]));

async function prepare() {
  if(fs.existsSync(DIRECTORY))throw Error('REPAIR_ALREADY_PREPARED');
  const originalPath=suffix=>path.join(ORIGINAL,WINDOW+suffix);
  const verified=readCombinedExtractionResult({directory:ORIGINAL,windowId:WINDOW});
  const original=read(originalPath('.result.json')),sourceRequest=read(originalPath('.request.json'));
  const account=await prepareMetseraEventAccount();
  const selected=account.fact_account.records.find(row=>row.record_ref.record_id===CANDIDATE);
  if(!selected||selected.checks.structural.state!=='PASS')throw Error('SELECTED_TARGET_UNAVAILABLE');
  const matches=original.output.group_outputs.flatMap(group=>group.output.candidates
    .filter(row=>row.candidate_ref==='g4_board_risk_assessment').map(candidate=>({group,candidate})));
  if(matches.length!==1)throw Error('RAW_TARGET_AMBIGUOUS');
  const {group,candidate}=matches[0];
  if(!isDeepStrictEqual(candidate.value,selected.record.value))throw Error('SELECTED_VALUE_DIFFERS_FROM_ORIGINAL');
  const source86=account.source_units[86];
  if(candidate.source_unit_id!==source86.source_unit_id
    ||!source86.text.includes('the CVRs would not be paid to holders'))throw Error('SOURCE_TARGET_CHANGED');
  const allowed_targets=[{structural_group_id:group.structural_group_id,candidate_ref:candidate.candidate_ref,field:'description'}];
  const request={...buildTargetedSourceRepairRequest({original_output:original.output,source_request:sourceRequest,allowed_targets,
    review_issues:["Check the description's consequence if stockholders do not approve the transaction. Compare its statement about receiving CVRs with the payment consequence in source unit 86 and the candidate's conditions. Preserve the distinction between payment under a right and receipt of the instrument. Check independently; the reviewer may be wrong. Scope is the description field only, preserving all other reported risks, conditions, attribution and uncertainty."]}),
    window_id:WINDOW,original_result_sha256:verified.sha256};
  if(Buffer.byteLength(JSON.stringify(request))>SETTINGS.max_input_bytes)throw Error('REPAIR_INPUT_TOO_LARGE');
  fs.mkdirSync(DIRECTORY,{recursive:false,mode:0o700});
  saveExclusive(path.join(DIRECTORY,'request.json'),request);
  saveExclusive(path.join(DIRECTORY,'binding.json'),{schema:'recorded-board-payment-repair-binding/1',
    generation_id:randomUUID(),authorised_calls:1,approval:'Root authorised one targeted upstream description correction on 13 September 2026. No other field, provider retry or product write.',
    selected_record_ref:selected.record_ref,selected_evidence_span_ids:selected.selected_evidence_span_ids,
    source_binding:account.fact_account.source_binding,source86,
    original_directory:path.relative(ROOT,ORIGINAL),original_result_sha256:verified.sha256,
    source_inputs_sha256:sha(fs.readFileSync(path.join(ORIGINAL,'inputs.json'))),
    source_request_sha256:sha(fs.readFileSync(originalPath('.request.json'))),
    request_sha256:sha(fs.readFileSync(path.join(DIRECTORY,'request.json'))),
    dependency_hashes:dependencies(),settings:SETTINGS,fact_acceptance:false,human_review_state:'NOT_REVIEWED'});
  return {state:'PREPARED',directory:DIRECTORY,input_bytes:Buffer.byteLength(JSON.stringify(request)),allowed_targets,
    selected_record_ref:selected.record_ref};
}

async function run() {
  const binding=read(path.join(DIRECTORY,'binding.json')),request=read(path.join(DIRECTORY,'request.json'));
  const prompt=fs.readFileSync(path.join(DIRECTORY,'request.json'),'utf8');
  if(binding.authorised_calls!==1||binding.fact_acceptance!==false||binding.human_review_state!=='NOT_REVIEWED'
    ||!isDeepStrictEqual(binding.settings,SETTINGS)||!isDeepStrictEqual(binding.dependency_hashes,dependencies())
    ||binding.request_sha256!==sha(prompt))throw Error('FROZEN_REPAIR_CHANGED');
  readCombinedExtractionResult({directory:ORIGINAL,windowId:WINDOW,expectedSha256:binding.original_result_sha256});
  if(binding.source_inputs_sha256!==sha(fs.readFileSync(path.join(ORIGINAL,'inputs.json')))
    ||binding.source_request_sha256!==sha(fs.readFileSync(path.join(ORIGINAL,WINDOW+'.request.json'))))throw Error('ORIGINAL_SOURCE_CHANGED');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-board-payment-'));fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json');
  const command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const invocation={command,args,settings:SETTINGS};
  const started=Date.now();
  saveExclusive(path.join(DIRECTORY,'reservation.json'),{generation_id:binding.generation_id,started_at:new Date(started).toISOString(),
    binding_sha256:sha(fs.readFileSync(path.join(DIRECTORY,'binding.json'))),request_sha256:sha(prompt),invocation});
  const journal=createFileCodexCliResponseJournal({directory:path.join(DIRECTORY,'journal')});
  const attempt=journal.prepareAttempt({request_digest:sha(prompt),provider_invocation:invocation});
  if(attempt.action!=='EXECUTE')throw Error('REPEAT_REFUSED');
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM',
    'SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  env.NO_COLOR='1';let received=false;
  console.log(JSON.stringify({state:'STARTED',generation_id:binding.generation_id,input_bytes:Buffer.byteLength(prompt)}));
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:prompt,timeoutMs:SETTINGS.timeout_ms,
      maxStdoutBytes:SETTINGS.max_output_bytes,maxStderrBytes:SETTINGS.max_stderr_bytes});
    saveExclusive(path.join(DIRECTORY,'transport.json'),{...transport,elapsed_ms:Date.now()-started});
    const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;
    if(final!==null)saveExclusive(path.join(DIRECTORY,'final.txt'),final);
    journal.recordReceived({attempt_id:attempt.attempt_id,stdout:transport.stdout,final_response:final,
      exit_code:transport.exitCode,exit_signal:transport.exitSignal||null,exit_classification:transport.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;
    if(transport.exitCode!==0)throw Error('CODEX_CLI_NONZERO_EXIT');
    if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))throw Error('CODEX_CLI_RECONNECT_REFUSED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    saveExclusive(path.join(DIRECTORY,'parsed.json'),parsed);
    const applied=applyTargetedSourceRepair(inputOf(request),parsed.output);
    const normalized=validateCombinedOutput(read(path.join(ORIGINAL,'inputs.json')),WINDOW,applied.expanded,batchRequest,validateBatchOutput);
    saveExclusive(path.join(DIRECTORY,'result.json'),{...parsed,...applied,normalized,elapsed_ms:Date.now()-started});
    journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'targeted-source-repair/1',state:'ACCEPTED',result_code:'STRUCTURE_VALID_NOT_FACT_ACCEPTANCE'});
    return {state:'STRUCTURE_VALID_NOT_ACCEPTED',operations:parsed.output.operations,usage:parsed.usage,elapsed_ms:Date.now()-started};
  } catch(error) {
    if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'targeted-source-repair/1',state:'REFUSED',result_code:'OUTPUT_REFUSED'});
    else {journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'CODEX_CLI_BOARD_PAYMENT_REPAIR_FAILED',stdout:error.transportResult?.stdout||null});
      if(error.transportResult)saveExclusive(path.join(DIRECTORY,'failed-transport.json'),error.transportResult);}
    saveExclusive(path.join(DIRECTORY,'failure.json'),{error:error.message,elapsed_ms:Date.now()-started,fact_acceptance:false});throw error;
  }
}
if(require.main===module)(process.argv[2]==='prepare'?prepare():process.argv[2]==='run'?run():Promise.reject(Error('Use prepare or run.')))
  .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={prepare,run};
