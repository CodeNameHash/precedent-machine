'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {combinedRequest,validateCombinedOutput}=require('./metsera-combined-extraction.cjs');
const {batchRequest,validateBatchOutput}=require('./run-metsera-batch-diagnostic.cjs');
const {sourceReadingRequest}=require('./prepare-metsera-full-background.cjs');
const {expandBatchEvidence,DECODER_VERSION}=require('./compact-batch-evidence.cjs');
const {inspectLawyerReadingDraft}=require('../../lib/storylines/lawyer-reading-draft');
const {buildSourceEventSkeletonRequest,validateSourceEventSkeleton}=require('./source-event-skeleton.cjs');
const {buildTargetedSourceRepairRequest,applyTargetedSourceRepair}=require('./targeted-source-repair.cjs');
const {buildSourceDetailComparisonRequest,validateSourceDetailComparison,expandComparisonIssues}=require('./source-detail-comparison.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const REPAIR_WINDOWS={
  'repair-source-8-13':'source-8-13','repair-source-14-21':'source-14-21',
  'repair-source-52-58':'source-52-58','repair-calculation-52-58':'source-52-58',
  'repair-source-30-37':'source-30-37','repair-subject-30-37':'source-30-37'
};
const WIRE_INSTRUCTION=`SHARED EVIDENCE OUTPUT ENCODING
The following changes only how repeated evidence is written in the response, not the typed fact contract. The receiver expands these references before applying that contract.
Each group output must have exactly candidates, unresolved_references, member_coverage, evidence_definitions. evidence_definitions is an object keyed q1, q2, etc. Each value is one complete field-support object of the kind required by the supplied contract, such as {"origin":"CURRENT_UNIT","citations":[{"source_unit_id":"exact supplied ID","quotation":"exact source text"}]}, or {"origin":"PRIOR_CONTEXT","evidence_span_ids":["exact supplied earlier evidence span ID"]}. Reuse the same definition when its exact support is repeated. Every candidate field_evidence field is a nonempty array of these string keys, for example {"actors":["q1"],"subject":["q1","q2"]}. No unresolved, duplicate or unused keys are allowed. Keys are local to one group. Every other candidate field, including its primary quotation, is unchanged. Context-only outputs have empty evidence_definitions. This encoding overrides only inline field_evidence serialisation in the earlier instructions. Do not omit fields, citations, qualifications or typed facts to save space.`;

function requestFor(inputs,role) {
  if(['compare-0-29','compare-30-58','compare-59-82','compare-83-94'].includes(role)) {
    const [,first,last]=role.split('-').map((value,index)=>index?Number(value):value);
    const owned_indices=Array.from({length:last-first+1},(_,index)=>first+index);
    const {readFullBackgroundDetailedResults,verifyFullBackgroundRecordedResult}=require('./read-full-background-results.cjs');
    const saved=readFullBackgroundDetailedResults({directory:DIRECTORY,allow_partial:true});
    if(owned_indices.some(index=>!saved.owned_source_unit_indices.includes(index)))throw Error('FULL_BACKGROUND_COMPARISON_NOT_READY');
    const read=suffix=>fs.readFileSync(path.join(DIRECTORY,'source-outline'+suffix),'utf8');
    const outline=verifyFullBackgroundRecordedResult({input_bytes:fs.readFileSync(path.join(DIRECTORY,'inputs.json')),
      request_bytes:read('.request.json'),reservation:JSON.parse(read('.reservation.json')),
      transport:JSON.parse(read('.transport.json')),final:read('.final.txt'),result:JSON.parse(read('.result.json')),role:'source-outline'}).outline;
    const units=new Set(inputs.source_units.filter(unit=>owned_indices.includes(unit.index)).map(unit=>unit.source_unit_id));
    const calls=saved.calls.filter(call=>call.owned_indices.some(index=>owned_indices.includes(index)));
    const candidates=calls.flatMap(call=>call.normalized.flatMap(group=>Object.entries(group.member_results)
      .filter(([id])=>units.has(id)).flatMap(([,member])=>member.candidates)));
    return {...buildSourceDetailComparisonRequest({source_units:inputs.source_units,outline,owned_indices,candidates}),
      recorded_result_hashes:calls.map(call=>({role:call.role,sha256:call.result_sha256})),
      outline_result_sha256:hash(read('.result.json'))};
  }
  if(Object.hasOwn(REPAIR_WINDOWS,role)) {
    const windowId=REPAIR_WINDOWS[role];
    const {readFullBackgroundDetailedResults}=require('./read-full-background-results.cjs');
    const saved=readFullBackgroundDetailedResults({directory:DIRECTORY,allow_partial:true});
    const call=saved.calls.find(row=>row.role===windowId);
    const review=JSON.parse(fs.readFileSync(path.join(DIRECTORY,'source-review.json')))
      .reviewed_windows.find(row=>row.id===windowId);
    if(!call||!review||call.result_sha256!==review.result_sha256)throw Error('FULL_BACKGROUND_REPAIR_TARGET_CHANGED');
    const findings=review.findings.filter(finding=>!finding.repair_role||finding.repair_role===role);
    const allowed_targets=findings.map(finding=>{
      const groups=call.expanded.group_outputs.filter(group=>group.output.candidates
        .some(candidate=>candidate.candidate_ref===finding.candidate_ref));
      if(groups.length!==1)throw Error('FULL_BACKGROUND_REPAIR_TARGET_AMBIGUOUS');
      return {structural_group_id:groups[0].structural_group_id,
        candidate_ref:finding.candidate_ref,field:finding.field};
    });
    return {...buildTargetedSourceRepairRequest({original_output:call.expanded,source_request:call.request,
      allowed_targets,review_issues:findings.map(row=>row.issue)}),
      window_id:windowId,original_result_sha256:call.result_sha256};
  }
  if(role==='source-outline')return buildSourceEventSkeletonRequest(inputs);
  if(role==='source-reading')return sourceReadingRequest(inputs);
  const window=inputs.windows.find(row=>row.id===role);
  if(!window||window.reuse)throw Error('FULL_BACKGROUND_NEW_CALL_NOT_ALLOWED');
  const request=combinedRequest(inputs,role,batchRequest);
  return {...request,wire_format:'shared-evidence/1',instructions:request.instructions+'\n'+WIRE_INSTRUCTION};
}

function validateResult(inputs,role,output,request=null) {
  if(['compare-0-29','compare-30-58','compare-59-82','compare-83-94'].includes(role)) {
    return validateSourceDetailComparison(expandComparisonIssues(output),request);
  }
  if(Object.hasOwn(REPAIR_WINDOWS,role)) {
    if(!request||request.window_id!==REPAIR_WINDOWS[role])throw Error('FULL_BACKGROUND_REPAIR_REQUEST_REQUIRED');
    const input=Object.fromEntries(['original_output','source_request','allowed_targets','review_issues']
      .map(key=>[key,request[key]]));
    const applied=applyTargetedSourceRepair(input,output);
    if(applied.audit.original_sha256!==request.original_sha256)throw Error('FULL_BACKGROUND_REPAIR_ORIGINAL_CHANGED');
    return {...applied,normalized:validateCombinedOutput(inputs,request.window_id,applied.expanded,batchRequest,validateBatchOutput),
      original_result_sha256:request.original_result_sha256};
  }
  if(role==='source-outline') {
    validateSourceEventSkeleton(output,95);
    return {outline:output,fact_acceptance:false};
  }
  if(role==='source-reading') {
    const issues=inspectLawyerReadingDraft(output,95);
    if(issues.length)throw Error('FULL_BACKGROUND_DRAFT_INVALID: '+JSON.stringify(issues));
    return {draft:output,fact_acceptance:false};
  }
  const expanded=expandBatchEvidence(output);
  return {expanded,normalized:validateCombinedOutput(inputs,role,expanded,batchRequest,validateBatchOutput),
    fact_acceptance:false};
}

async function run(role) {
  const inputBytes=fs.readFileSync(path.join(DIRECTORY,'inputs.json'));
  const inputs=JSON.parse(inputBytes),request=requestFor(inputs,role),prompt=JSON.stringify(request);
  if(Buffer.byteLength(prompt)>SETTINGS.max_input_bytes)throw Error('FULL_BACKGROUND_INPUT_LIMIT');
  const file=suffix=>path.join(DIRECTORY,role+suffix);
  saveExclusive(file('.reservation.json'),{approval:'Ben approved the combined extraction and product plan on 13 September 2026.',
    request_sha256:hash(prompt),source_inputs_sha256:hash(inputBytes),runner_sha256:hash(fs.readFileSync(__filename)),
    wire_format:request.wire_format||null,started_at:new Date().toISOString(),fact_acceptance:false});
  if(role!=='source-reading')saveExclusive(file('.request.json'),request);
  else if(fs.readFileSync(file('.request.json'),'utf8')!==prompt)throw Error('FULL_BACKGROUND_SOURCE_REQUEST_CHANGED');
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-full-background-'));
  fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json');
  const command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE',
    'USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME',
    'XDG_STATE_HOME','XDG_CACHE_HOME'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  env.NO_COLOR='1';
  saveExclusive(file('.invocation.json'),{command,args,settings:SETTINGS});
  const started=Date.now();
  console.log(JSON.stringify({role,state:'STARTED',input_bytes:Buffer.byteLength(prompt)}));
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:prompt,timeoutMs:SETTINGS.timeout_ms,
      maxStdoutBytes:SETTINGS.max_output_bytes,maxStderrBytes:SETTINGS.max_stderr_bytes});
    saveExclusive(file('.transport.json'),{...transport,elapsed_ms:Date.now()-started});
    if(fs.statSync(finalFile).size>SETTINGS.max_output_bytes)throw Error('FULL_BACKGROUND_OUTPUT_LIMIT');
    const final=fs.readFileSync(finalFile,'utf8');saveExclusive(file('.final.txt'),final);
    if(transport.exitCode!==0)throw Error('FULL_BACKGROUND_CALL_FAILED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    saveExclusive(file('.parsed.json'),parsed);
    const checked=validateResult(inputs,role,parsed.output,request);
    saveExclusive(file('.result.json'),{...parsed,...checked,decoder_version:DECODER_VERSION,elapsed_ms:Date.now()-started});
    return {role,state:'STRUCTURALLY_VALID_NOT_ACCEPTED',usage:parsed.usage,
      elapsed_ms:Date.now()-started,records:checked.normalized?.flatMap(group=>Object.values(group.member_results)
        .flatMap(member=>member.candidates)).length,event_count:(checked.draft||checked.outline)?.events.length};
  } catch(error) {
    if(error.transportResult)saveExclusive(file('.failed-transport.json'),error.transportResult);
    saveExclusive(file('.failure.json'),{error:error.message,elapsed_ms:Date.now()-started});throw error;
  }
}

function validateSaved(role) {
  const file=suffix=>path.join(DIRECTORY,role+suffix);
  const inputBytes=fs.readFileSync(path.join(DIRECTORY,'inputs.json'));
  const requestBytes=fs.readFileSync(file('.request.json'));
  const reservation=JSON.parse(fs.readFileSync(file('.reservation.json')));
  if(reservation.source_inputs_sha256!==hash(inputBytes)||reservation.request_sha256!==hash(requestBytes)) {
    throw Error('FULL_BACKGROUND_SAVED_REQUEST_CHANGED');
  }
  const transport=JSON.parse(fs.readFileSync(file('.transport.json'))),final=fs.readFileSync(file('.final.txt'),'utf8');
  if(transport.exitCode!==0)throw Error('FULL_BACKGROUND_FAILED_TRANSPORT');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  const checked=validateResult(JSON.parse(inputBytes),role,parsed.output,JSON.parse(requestBytes));
  const result={...parsed,...checked,decoder_version:DECODER_VERSION,elapsed_ms:transport.elapsed_ms,
    format_conversion:{basis:role.startsWith('compare-')?'Serialise complete structured event issues as reversible JSON text. No finding, source reference or assessment changed.':'Combine same-origin field support entries and remove only exact duplicate citations, without changing facts or distinct evidence.',
      original_final_sha256:hash(final),request_sha256:reservation.request_sha256,
      decoder_sha256:hash(fs.readFileSync(require.resolve(role.startsWith('compare-')?'./source-detail-comparison.cjs':'./compact-batch-evidence.cjs'))),provider_calls:0}};
  saveExclusive(file('.format-converted-result.json'),result);
  return {role,state:'FORMAT_CONVERTED_NOT_ACCEPTED',records:checked.normalized?.flatMap(group=>Object.values(group.member_results)
    .flatMap(member=>member.candidates)).length,checks:checked.comparison?.record_checks.length,provider_calls:0};
}
module.exports={requestFor,validateResult,WIRE_INSTRUCTION};
if(require.main===module) {
  if(process.argv[2]==='--validate-saved')console.log(JSON.stringify(validateSaved(process.argv[3])));
  else run(process.argv[2]).then(result=>console.log(JSON.stringify(result)))
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
