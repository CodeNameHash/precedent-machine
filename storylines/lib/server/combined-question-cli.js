'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createFileCodexCliResponseJournal}=require('../storylines/codex-cli-response-journal');
const {createCodexCliTransport,parseCodexJsonLines}=require('../storylines/codex-cli-model-provider');
const {buildArgs,saveExclusive}=require('../../scripts/experiments/run-metsera-output-pilot.cjs');
const {validateQuestionShortlist}=require('./combined-question-shortlist');
const {validateQuestionEvidenceCheck}=require('./combined-question-evidence-check');
const {validateQuestionScope,validateAnswerScope}=require('./combined-question-scope');
const {validateCompleteScan,validateCompleteScanAudit}=require('./combined-question-complete-scan');
const stages={SHORTLIST:['combined-cli-shortlist-request/1',validateQuestionShortlist],
  ANSWER_CHECK:['combined-question-evidence-check-request/1',validateQuestionEvidenceCheck],
  QUESTION_SCOPE:['combined-question-scope-request/1',validateQuestionScope],
  ANSWER_SCOPE:['combined-question-answer-scope-request/1',validateAnswerScope],
  COMPLETE_SCAN:['combined-question-complete-scan-request/1',validateCompleteScan],
  COMPLETE_AUDIT:['combined-question-complete-audit-request/1',validateCompleteScanAudit]};
const hash=value=>createHash('sha256').update(value).digest('hex');
const limits={timeoutMs:600000,maxStdoutBytes:524288,maxStderrBytes:131072};
const envKeys=['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','USER','LOGNAME','SHELL',
  'SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'];
function defaultCommand(){
  const targets={'darwin-arm64':'aarch64-apple-darwin','darwin-x64':'x86_64-apple-darwin',
    'linux-arm64':'aarch64-unknown-linux-musl','linux-x64':'x86_64-unknown-linux-musl'};
  const platform=process.platform+'-'+process.arch,target=targets[platform];
  assert(target,'Unsupported local question platform');
  return path.join(require('../root').storylinesRoot(),'.extract-runs/codex-cli/node_modules/@openai/codex-'+platform,'vendor',target,'bin/codex');
}

function readFinal(file) {
  let fd;
  try {
    if(!fs.lstatSync(file).isFile())return {final_response:null,final_response_state:'INVALID_TYPE'};
    fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
    const stat=fs.fstatSync(fd);
    if(!stat.isFile())return {final_response:null,final_response_state:'INVALID_TYPE'};
    if(stat.size>limits.maxStdoutBytes)return {final_response:null,final_response_state:'LIMIT_EXCEEDED'};
    const buffer=Buffer.alloc(limits.maxStdoutBytes+1);let count=0,n;
    while(count<buffer.length&&(n=fs.readSync(fd,buffer,count,buffer.length-count,null))>0)count+=n;
    if(count>limits.maxStdoutBytes)return {final_response:null,final_response_state:'LIMIT_EXCEEDED'};
    return {final_response:buffer.subarray(0,count).toString('utf8'),final_response_state:'PRESENT'};
  }catch(error){return {final_response:null,final_response_state:error.code==='ENOENT'?'MISSING':error.code==='ELOOP'?'INVALID_TYPE':'IO_FAILURE'};}
  finally{if(fd!==undefined)fs.closeSync(fd);}
}

function createQuestionCliGenerator({directory,index_id,reading_revision,transport=createCodexCliTransport(),
  command=defaultCommand()}={}) {
  assert(path.isAbsolute(directory)&&/^combined-search-index:[a-f0-9]{64}$/.test(index_id));
  assert(/^[a-f0-9]{64}$/.test(reading_revision));
  assert(fs.lstatSync(directory).isDirectory()&&!fs.lstatSync(directory).isSymbolicLink());
  assert((fs.statSync(directory).mode&0o077)===0,'Private question directory required');
  const executable=fs.realpathSync(command);
  const execution_profile={executable,executable_sha256:hash(fs.readFileSync(executable)),
    args:buildArgs('/QUESTION_WORK','/QUESTION_WORK/final.json')};
  const journal=createFileCodexCliResponseJournal({directory:path.join(directory,'responses'),maxResponseBytes:limits.maxStdoutBytes});
  const fixed={index_id,reading_revision,provider:'codex-cli',model:'gpt-6-astra',reasoning_effort:'medium',
    permission_profile:'NO_TOOLS_NO_NETWORK',request_retries:0,stream_retries:0,execution_profile,...limits};
  const exclusive=(file,value)=>{
    try{saveExclusive(file,value);}catch(error){if(error.code!=='EEXIST')throw error;
      assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),value,'Question stage binding changed');}
  };
  exclusive(path.join(directory,'binding.json'),fixed);
  return async function generate({stage,request}) {
    assert.equal(fs.realpathSync(command),executable,'Question executable changed');
    assert.equal(hash(fs.readFileSync(executable)),execution_profile.executable_sha256,'Question executable changed');
    request=structuredClone(request);
    assert(Object.hasOwn(stages,stage));
    assert.equal(request.index_id,index_id);
    assert.equal(request.questions.length,1);
    assert.equal(request.questions[0].id,'question');
    assert.equal(request.schema,stages[stage][0]);
    const bytes=JSON.stringify(request);assert(Buffer.byteLength(bytes)<=500000);
    const request_digest=hash(bytes),provider_invocation={...fixed,stage,
      output_contract_digest:hash(JSON.stringify(request.output_contract)),adapter_version:'combined-question-cli/1'};
    exclusive(path.join(directory,stage+'.request.json'),JSON.parse(bytes));
    const attempt=journal.prepareAttempt({request_digest,provider_invocation});
    let response=attempt.response;
    if(attempt.action==='EXECUTE') {
      const work=path.join(directory,stage+'-work');fs.mkdirSync(work,{mode:0o700});
      const finalFile=path.join(work,'final.json'),args=buildArgs(work,finalFile);
      exclusive(path.join(directory,stage+'.invocation.json'),{command,args,request_digest,attempt_id:attempt.attempt_id});
      const env=Object.fromEntries(envKeys.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
      const started=Date.now();let received=false;
      try{
        const result=await transport({command:executable,args,cwd:work,env,stdin:bytes,...limits});
        const final=readFinal(finalFile);
        response=journal.recordReceived({attempt_id:attempt.attempt_id,stdout:result.stdout,
          ...final,exit_code:result.exitCode,exit_signal:result.exitSignal||null,
          exit_classification:result.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});
        received=true;
        exclusive(path.join(directory,stage+'.timing.json'),{elapsed_ms:Date.now()-started});
      }catch(error){
        if(!received){
          const final=readFinal(finalFile);
          const partial=error.transportResult?.stdout;
          journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'CODEX_CLI_QUESTION_TRANSPORT_FAILED',
            stdout:typeof partial==='string'&&partial.length&&Buffer.byteLength(partial)<=limits.maxStdoutBytes?partial:null,
            ...final,exit_signal:error.transportResult?.exitSignal||null});
        }
        throw error;
      }
    }
    let parsed;
    try{
      assert.equal(response.exit_code,0);assert.equal(response.final_response_state,'PRESENT');
      assert(!response.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'),'Reconnect refused');
      parsed=parseCodexJsonLines(response.stdout,{nativeFinalState:response.final_response_state,
        nativeFinalResponse:response.final_response,nativeFinalRequired:true});
      stages[stage][1](parsed.output,request);
    }catch(error){
      journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'question-'+stage.toLowerCase()+'/1',state:'REFUSED',result_code:'QUESTION_OUTPUT_REFUSED'});
      throw error;
    }
    journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'question-'+stage.toLowerCase()+'/1',state:'ACCEPTED',result_code:'FORMAT_AND_CITATIONS_PASS'});
    exclusive(path.join(directory,stage+'.usage.json'),parsed.usage);
    return structuredClone(parsed.output);
  };
}
module.exports={createQuestionCliGenerator};
