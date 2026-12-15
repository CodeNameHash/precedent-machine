'use strict';

const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {SETTINGS:pilotSettings,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {groupRequest,validateGroupOutput}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');

const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/extraction-diagnostic-20260913');
const INPUT_HASHES=new Set(['d6e691439e311333351f470ea70d1502553075b01d3aa5dbaed701550b0eed36',
  '0c06eb220edf6f4d0d3ca57b9a46a66aa92a330cccb39d14a5dfa6b6b29c8418']);
const {summary_word_limit,detail_word_limit,...SETTINGS}=pilotSettings;
const ENV_KEYS=['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE',
  'USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME',
  'XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'];
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const roleFor=(windowId,index)=>`${windowId}.group-${index}`;

function executionBinding(directory=DIRECTORY) {
  const bytes=fs.readFileSync(path.join(directory,'inputs.json'));
  const inputHash=hash(bytes);
  if(!INPUT_HASHES.has(inputHash))throw Error('DIAGNOSTIC_INPUT_CHANGED');
  return {inputs_sha256:inputHash,settings:SETTINGS,group_call_ceiling:5,
    code_hashes:Object.fromEntries([__filename,require.resolve('./prepare-metsera-extraction-diagnostic.cjs'),
      require.resolve('./run-metsera-output-pilot.cjs'),require.resolve('../../lib/storylines/codex-cli-model-provider'),
      require.resolve('../../lib/storylines/process-structural-group-extraction')]
      .map(file=>[path.relative(ROOT,file),hash(fs.readFileSync(file))]))};
}

function approvedInputs(directory) {
  const authorityPath=path.join(directory,'authority.json');
  if(!fs.existsSync(authorityPath))throw Error('DIAGNOSTIC_APPROVAL_REQUIRED');
  const authority=read(authorityPath);
  if(authority.state!=='APPROVED'||typeof authority.approval_text!=='string'||!authority.approval_text.trim()
    ||JSON.stringify(authority.binding)!==JSON.stringify(executionBinding(directory))) {
    throw Error('DIAGNOSTIC_APPROVAL_MISMATCH');
  }
  return read(path.join(directory,'inputs.json'));
}

function parseResponse(transport,final) {
  if(transport.exitCode!==0)throw Error('CODEX_CLI_NONZERO_EXIT');
  if(transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error')) {
    throw Error('DIAGNOSTIC_EXTRA_ATTEMPT_REFUSED');
  }
  return parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',
    nativeFinalResponse:final,nativeFinalRequired:true});
}

function preparedCall(inputs,directory,windowId,groupIndex) {
  const prior=[];
  // Rebuild each prior request so a result from another group cannot supply context.
  const window=inputs.windows.find(item=>item.id===windowId);
  if(!window||!Number.isInteger(groupIndex)||groupIndex<0
    ||groupIndex>=window.section_manifest.structural_groups.length)throw Error('DIAGNOSTIC_GROUP_UNKNOWN');
  for(let index=0;index<groupIndex;index++) {
    const prefix=path.join(directory,roleFor(windowId,index));
    const result=read(prefix+'.result.json');
    const raw=parseResponse(read(prefix+'.transport.json'),fs.readFileSync(prefix+'.final.txt','utf8'));
    if(JSON.stringify(raw.output)!==JSON.stringify(result.output))throw Error('DIAGNOSTIC_PRIOR_OUTPUT_CHANGED');
    const prompt=JSON.stringify(groupRequest(inputs,windowId,index,prior));
    if(result.request_sha256!==hash(prompt))throw Error('DIAGNOSTIC_PRIOR_REQUEST_CHANGED');
    validateGroupOutput(inputs,windowId,index,prior,result.output);
    prior.push(result.output);
  }
  const prompt=JSON.stringify(groupRequest(inputs,windowId,groupIndex,prior));
  if(Buffer.byteLength(prompt)>SETTINGS.max_input_bytes)throw Error('DIAGNOSTIC_INPUT_LIMIT');
  return {prompt,prior};
}

async function runGroup(windowId,groupIndex,{directory=DIRECTORY,transport=createCodexCliTransport()}={}) {
  const inputs=approvedInputs(directory);
  const {prompt,prior}=preparedCall(inputs,directory,windowId,groupIndex);
  const role=roleFor(windowId,groupIndex);
  const file=suffix=>path.join(directory,role+suffix);
  const request_sha256=hash(prompt);
  // A reserved call is spent even if its process fails. There is no automatic retry.
  saveExclusive(file('.reservation.json'),{role,request_sha256,started_at:new Date().toISOString(),
    authority_sha256:hash(fs.readFileSync(path.join(directory,'authority.json')))});
  saveExclusive(file('.prompt.txt'),prompt);
  const started=Date.now();
  let result;
  try {
    const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-extraction-diagnostic-'));
    fs.chmodSync(work,0o700);
    const finalFile=path.join(work,'final-response.json');
    const command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex');
    const args=buildArgs(work,finalFile);
    const env=Object.fromEntries(ENV_KEYS.filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
    env.NO_COLOR='1';
    saveExclusive(file('.invocation.json'),{command,binary_real_path:fs.realpathSync(command),args,settings:SETTINGS});
    result=await transport({command,args,cwd:work,env,stdin:prompt,timeoutMs:SETTINGS.timeout_ms,
      maxStdoutBytes:SETTINGS.max_output_bytes,maxStderrBytes:SETTINGS.max_stderr_bytes});
    saveExclusive(file('.transport.json'),{...result,elapsed_ms:Date.now()-started});
    const present=fs.existsSync(finalFile);
    if(present&&fs.statSync(finalFile).size>SETTINGS.max_output_bytes)throw Error('DIAGNOSTIC_OUTPUT_LIMIT');
    const final=present?fs.readFileSync(finalFile,'utf8'):null;
    if(present)saveExclusive(file('.final.txt'),final);
    const parsed=parseResponse(result,final);
    saveExclusive(file('.parsed.json'),parsed);
    const normalized=validateGroupOutput(inputs,windowId,groupIndex,prior,parsed.output);
    const saved={role,request_sha256,...parsed,normalized,elapsed_ms:Date.now()-started,
      purpose:'ISOLATED_DIAGNOSTIC',fact_acceptance:false};
    saveExclusive(file('.result.json'),saved);
    return {role,state:'NORMALISED_NOT_ACCEPTED',usage:parsed.usage,elapsed_ms:saved.elapsed_ms};
  } catch(error) {
    if(error.transportResult&&!fs.existsSync(file('.transport.json'))) {
      saveExclusive(file('.transport.json'),{...error.transportResult,elapsed_ms:Date.now()-started});
    }
    saveExclusive(file('.failure.json'),{role,error:error.message,elapsed_ms:Date.now()-started});
    throw error;
  }
}

if(require.main===module) {
  if(process.argv[2]==='inspect')console.log(JSON.stringify({binding:executionBinding(),
    approval_present:fs.existsSync(path.join(DIRECTORY,'authority.json')),provider_calls:0},null,2));
  else if(process.argv[2]==='run')runGroup(process.argv[3],Number(process.argv[4]),
    process.argv[5]==='explicit-evidence'?{directory:DIRECTORY+'-explicit-evidence'}:{})
    .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.message);process.exitCode=1;});
  else {console.error('Use inspect, or run WINDOW_ID GROUP_INDEX after explicit approval.');process.exitCode=1;}
}

module.exports={executionBinding,runGroup};
