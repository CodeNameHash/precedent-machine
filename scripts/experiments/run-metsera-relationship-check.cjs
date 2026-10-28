'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {SETTINGS,buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {prepareRelationshipCheck,validateRelationshipCheck}=require('./metsera-relationship-check.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/extraction-diagnostic-20260913-explicit-evidence');
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));

function requestFor(windowId,targetCandidateId,editableFields,directory=DIRECTORY) {
  const inputBytes=fs.readFileSync(path.join(directory,'inputs.json'));
  const authority=read(path.join(directory,'authority.json'));
  if(authority.state!=='APPROVED'||hash(inputBytes)!==authority.binding.inputs_sha256)throw Error('RELATIONSHIP_INPUT_CHANGED');
  const experiment=JSON.parse(inputBytes),window=experiment.windows.find(row=>row.id===windowId);
  if(!window)throw Error('RELATIONSHIP_WINDOW_UNKNOWN');
  const outputs=[];
  window.section_manifest.structural_groups.forEach((_group,index)=>{
    const prefix=path.join(directory,`${windowId}.group-${index}`);
    const saved=read(prefix+'.result.json'),transport=read(prefix+'.transport.json');
    const final=fs.readFileSync(prefix+'.final.txt','utf8');
    if(transport.exitCode!==0)throw Error('RELATIONSHIP_FAILED_GROUP');
    const raw=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    if(!isDeepStrictEqual(raw.output,saved.output)
      ||saved.request_sha256!==hash(JSON.stringify(groupRequest(experiment,windowId,index,outputs))))throw Error('RELATIONSHIP_FIRST_PASS_CHANGED');
    outputs.push(raw.output);
  });
  return prepareRelationshipCheck({experiment,windowId,outputs,targetCandidateId,editableFields});
}

async function run(windowId,targetCandidateId,editableFields) {
  const request=requestFor(windowId,targetCandidateId,editableFields);
  const prompt=JSON.stringify(request),file=suffix=>path.join(DIRECTORY,windowId+'.relationship'+suffix);
  if(Buffer.byteLength(prompt)>SETTINGS.max_input_bytes)throw Error('RELATIONSHIP_INPUT_LIMIT');
  saveExclusive(file('.reservation.json'),{approval:'Ben: do as many as you need - I just want a working product, 13 September 2026.',
    purpose:'Targeted isolated relationship check, not production fact acceptance',request_sha256:hash(prompt),
    runner_sha256:hash(fs.readFileSync(__filename)),validator_sha256:hash(fs.readFileSync(require.resolve('./metsera-relationship-check.cjs'))),
    started_at:new Date().toISOString()});
  saveExclusive(file('.request.json'),request);
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-relationship-check-'));
  fs.chmodSync(work,0o700);
  const finalFile=path.join(work,'final-response.json');
  const command=path.join(ROOT,'.extract-runs/codex-cli/node_modules/.bin/codex'),args=buildArgs(work,finalFile);
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE',
    'USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME',
    'XDG_STATE_HOME','XDG_CACHE_HOME'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  env.NO_COLOR='1';
  saveExclusive(file('.invocation.json'),{command,args});
  const started=Date.now();
  try {
    const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:prompt,timeoutMs:SETTINGS.timeout_ms,
      maxStdoutBytes:SETTINGS.max_output_bytes,maxStderrBytes:SETTINGS.max_stderr_bytes});
    saveExclusive(file('.transport.json'),{...transport,elapsed_ms:Date.now()-started});
    if(fs.statSync(finalFile).size>SETTINGS.max_output_bytes)throw Error('RELATIONSHIP_OUTPUT_LIMIT');
    const final=fs.readFileSync(finalFile,'utf8');
    saveExclusive(file('.final.txt'),final);
    if(transport.exitCode!==0)throw Error('RELATIONSHIP_CALL_FAILED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    saveExclusive(file('.parsed.json'),parsed);
    const checked=validateRelationshipCheck(request,parsed.output);
    saveExclusive(file('.result.json'),{...parsed,checked,elapsed_ms:Date.now()-started});
    return {state:checked.state,fact_acceptance:false,usage:parsed.usage,elapsed_ms:Date.now()-started};
  } catch(error) {
    if(error.transportResult)saveExclusive(file('.failed-transport.json'),error.transportResult);
    saveExclusive(file('.failure.json'),{error:error.message,elapsed_ms:Date.now()-started});throw error;
  }
}

if(require.main===module)run(process.argv[2],process.argv[3],process.argv.slice(4))
  .then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={requestFor};
