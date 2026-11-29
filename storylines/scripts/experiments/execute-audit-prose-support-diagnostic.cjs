'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const preparation=require('./prepare-audit-prose-support-diagnostic.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const SCHEMA='audit-prose-support-execution/1',PARSER='storylines-codex-cli-jsonl/1.2.0';
const SETTINGS=Object.freeze({model:'gpt-6-astra',reasoning_effort:'medium',timeout_ms:900000,
  max_output_bytes:1048576,max_stderr_bytes:131072,max_input_bytes:1500000,request_retries:0,stream_retries:0});
function regular(file){
  assert(path.isAbsolute(file)&&fs.realpathSync(file)===file,'PATH_OR_SYMLINK_INVALID');
  const stat=fs.lstatSync(file);assert(stat.isFile()&&!stat.isSymbolicLink(),'REGULAR_FILE_REQUIRED');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{return fs.readFileSync(fd);}finally{fs.closeSync(fd);}
}
function pinned(descriptor){
  assert.deepEqual(Object.keys(descriptor||{}).sort(),['path','sha256']);
  assert(/^[a-f0-9]{64}$/.test(descriptor.sha256),'HASH_REQUIRED');
  const bytes=regular(descriptor.path);assert.equal(sha(bytes),descriptor.sha256,'PIN_CHANGED');return bytes;
}
function save(file,value){
  const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)+'\n');
  const fd=fs.openSync(file,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const parent=fs.openSync(path.dirname(file),fs.constants.O_RDONLY);
  try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
}
function runtime(descriptor){
  const frozen=JSON.parse(pinned(descriptor));
  assert(['local-ordinary-development/1','local-ordinary-development/2'].includes(frozen.schema),'RUNTIME_SCHEMA_UNSUPPORTED');
  assert(path.isAbsolute(frozen.runtime)&&fs.realpathSync(frozen.runtime)===frozen.runtime,'RUNTIME_PATH_INVALID');
  for(const [file,hash]of Object.entries(frozen.runtime_files)){
    assert(!path.isAbsolute(file)&&file.split('/').every(p=>p&&p!=='.'&&p!=='..'),'RUNTIME_FILE_INVALID');
    pinned({path:path.join(frozen.runtime,file),sha256:hash});
  }
  for(const [file,hash]of Object.entries(frozen.external_files))pinned({path:file,sha256:hash});
  assert.equal(frozen.external_files[fs.realpathSync(process.execPath)],sha(regular(fs.realpathSync(process.execPath)))) ;
  for(const file of ['lib/storylines/codex-cli-model-provider.js','lib/storylines/codex-cli-response-journal.js',
    'lib/storylines/private-kernel-lock.js','lib/storylines/phase1c-candidate-source-audit.js','scripts/experiments/run-metsera-output-pilot.cjs'])
    assert(frozen.runtime_files[file],'RUNTIME_MODULE_UNPINNED');
  return file=>require(path.join(frozen.runtime,file));
}
function readPreparation(directory,hash){
  assert(path.isAbsolute(directory)&&fs.realpathSync(directory)===directory,'PREPARATION_PATH_INVALID');
  const receipt=JSON.parse(pinned({path:path.join(directory,'receipt.json'),sha256:hash}));
  assert.equal(receipt.schema,preparation.VERSION);
  assert.equal(receipt.provider_calls,0);assert.equal(receipt.improvement_established,false);
  assert.equal(receipt.fact_acceptance,false);assert.equal(receipt.normal_audit_store_changes,false);
  const files=Object.fromEntries(['baseline.txt','variant.txt','request.json'].map(file=>[file,
    pinned({path:path.join(directory,file),sha256:receipt.files[file]})]));
  assert.equal(sha(files['baseline.txt']),receipt.baseline_sha256);
  assert.equal(sha(files['variant.txt']),receipt.variant_sha256);
  assert.equal(sha(files['request.json']),receipt.request_sha256);
  assert(files['variant.txt'].equals(Buffer.concat([Buffer.from(`ISOLATED_DIAGNOSTIC_RULE:${preparation.VERSION}\n${preparation.RULE}\n`),files['baseline.txt']])),'VARIANT_CHANGED');
  const request=JSON.parse(files['request.json']);
  const payload=files['baseline.txt'].toString().split('\n').filter(line=>line.startsWith('REQUEST_JSON:'));
  assert.deepEqual(payload,['REQUEST_JSON:'+JSON.stringify(request)],'REQUEST_CHANGED');
  return {receipt,files,request};
}
const codePins=()=>[__filename,require.resolve('./prepare-audit-prose-support-diagnostic.cjs')]
  .map(file=>({path:file,sha256:sha(regular(file))}));
function freeze(input){
  assert.deepEqual(Object.keys(input).sort(),['binary','outputDirectory','preparationDirectory','preparationReceiptSha256','runtimeFrozen'].sort());
  runtime(input.runtimeFrozen);const prepared=readPreparation(input.preparationDirectory,input.preparationReceiptSha256);
  pinned(input.binary);assert(fs.statSync(input.binary.path).mode&0o111,'BINARY_NOT_EXECUTABLE');
  const output=input.outputDirectory;
  assert(path.isAbsolute(output)&&path.resolve(output)===output
    &&path.dirname(output)===path.dirname(input.preparationDirectory)&&output!==input.preparationDirectory,'NEW_SIBLING_REQUIRED');
  assert(!fs.existsSync(output),'OUTPUT_EXISTS');
  assert.equal(fs.realpathSync(path.dirname(output)),path.dirname(output),'OUTPUT_PARENT_INVALID');
  for(const bytes of Object.values(prepared.files))assert(bytes.length<=SETTINGS.max_input_bytes,'INPUT_TOO_LARGE');
  const environment=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','LANG','LC_ALL','USER','LOGNAME','SSL_CERT_FILE','SSL_CERT_DIR']
    .filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
  const frozen={schema:SCHEMA,...input,code_files:codePins(),settings:SETTINGS,environment,parser_version:PARSER,
    maximum_calls:2,calls_per_arm:1,retries:0,arms:['baseline','variant'],normal_audit_store_changes:false,fact_acceptance:false};
  fs.mkdirSync(output,{mode:0o700});for(const arm of frozen.arms)fs.mkdirSync(path.join(output,arm),{mode:0o700});
  save(path.join(output,'frozen.json'),frozen);
  return {directory:output,frozenSha256:sha(regular(path.join(output,'frozen.json'))),provider_calls:0};
}
function verify(directory,hash){
  assert(path.isAbsolute(directory)&&fs.realpathSync(directory)===directory,'EXECUTION_PATH_INVALID');
  const frozen=JSON.parse(pinned({path:path.join(directory,'frozen.json'),sha256:hash}));
  assert.equal(frozen.schema,SCHEMA);assert.equal(frozen.outputDirectory,directory);
  assert.deepEqual(frozen.settings,SETTINGS);assert.equal(frozen.parser_version,PARSER);
  assert.equal(frozen.maximum_calls,2);assert.equal(frozen.calls_per_arm,1);assert.equal(frozen.retries,0);
  assert.deepEqual(frozen.arms,['baseline','variant']);assert.equal(frozen.fact_acceptance,false);
  assert.equal(frozen.normal_audit_store_changes,false);
  assert.deepEqual(frozen.code_files,codePins(),'CODE_CHANGED');pinned(frozen.binary);
  const use=runtime(frozen.runtimeFrozen),prepared=readPreparation(frozen.preparationDirectory,frozen.preparationReceiptSha256);
  for(const arm of frozen.arms){
    const output=path.join(directory,arm),receipt=path.join(output,'result.json');
    if(fs.existsSync(receipt)){
      const result=JSON.parse(regular(receipt));
      assert.equal(result.schema,SCHEMA);assert.equal(result.provider_calls,1);assert.equal(result.retries,0);
      assert.equal(result.semantic_validation,'NOT_ESTABLISHED');assert.equal(result.fact_acceptance,false);
      assert.equal(result.normal_audit_store_changes,false);
      assert.deepEqual(Object.keys(result.files).sort(),['native-final.txt','parsed.json','reservation.json','transport.json']);
      for(const [file,digest]of Object.entries(result.files)){
        assert(path.basename(file)===file,'RESULT_PATH_INVALID');pinned({path:path.join(output,file),sha256:digest});
      }
      assert.equal(result.arm,arm);assert.equal(result.frozen_sha256,hash);
      const parsed=JSON.parse(regular(path.join(output,'parsed.json')));
      assert.deepEqual(result.output,parsed.output,'RESULT_CHANGED');
      assert.deepEqual(result.usage,parsed.usage,'RESULT_CHANGED');
      assert.equal(result.prompt_sha256,sha(prepared.files[arm+'.txt']));
      const reservation=JSON.parse(regular(path.join(output,'reservation.json')));
      assert.equal(reservation.prompt_sha256,result.prompt_sha256);
      assert.equal(reservation.frozen_sha256,hash);assert.equal(reservation.arm,arm);
      const invocation=reservation.invocation;
      assert.equal(invocation.command,frozen.binary.path);assert.equal(invocation.parser_version,PARSER);
      assert.equal(invocation.prompt_sha256,result.prompt_sha256);assert.deepEqual(invocation.settings,SETTINGS);
      assert.equal(invocation.request_sha256,prepared.receipt.request_sha256);
      const saved=use('lib/storylines/codex-cli-response-journal').createFileCodexCliResponseJournal({directory:path.join(output,'journal')})
        .readReceivedAttempt({attempt_id:reservation.attempt_id,request_digest:result.prompt_sha256,provider_invocation:invocation});
      const transport=JSON.parse(regular(path.join(output,'transport.json'))),final=regular(path.join(output,'native-final.txt')).toString();
      assert.equal(saved.response.stdout,transport.stdout);assert.equal(saved.response.final_response,final);
      assert.equal(saved.response.exit_code,0);
      assert.deepEqual(parsed,use('lib/storylines/codex-cli-model-provider').parseCodexJsonLinesV1_2(transport.stdout,
        {nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true}),'PARSED_OUTPUT_CHANGED');
      assert.deepEqual(result.validation,use('lib/storylines/phase1c-candidate-source-audit')
        .validateCandidateSourceAuditOutput({batch:prepared.request,output:parsed.output}),'VALIDATION_CHANGED');
    }
  }
  return {frozen,use,...prepared};
}
async function execute({directory,frozenSha256,arm},{transport=null}={}){
  assert(['baseline','variant'].includes(arm),'ARM_INVALID');
  let checked=verify(directory,frozenSha256);
  const unlock=checked.use('lib/storylines/private-kernel-lock').acquirePrivateKernelLock({
    directory,name:'.execution.kernel-lock',legacy_name:'.execution.legacy-lock'});
  let work;
  try{
    checked=verify(directory,frozenSha256);
    const {frozen,use,request}=checked,output=path.join(directory,arm);
    assert.equal(fs.readdirSync(output).length,0,'ARM_ALREADY_RESERVED_OR_DIRTY');
    const reservations=frozen.arms.filter(name=>fs.existsSync(path.join(directory,name,'reservation.json')));
    assert(reservations.length<2,'CALL_LIMIT');
    const api=use('lib/storylines/codex-cli-model-provider');
    work=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'audit-prose-call-')));fs.chmodSync(work,0o700);
    const finalFile=path.join(work,'final.json'),args=use('scripts/experiments/run-metsera-output-pilot.cjs').buildArgs(work,finalFile);
    assert.equal(args[args.indexOf('--model')+1],SETTINGS.model);
    assert(args.includes(`model_reasoning_effort="${SETTINGS.reasoning_effort}"`));
    assert.equal(args.filter(value=>value.includes('request_max_retries=0,stream_max_retries=0')).length,1);
    const prompt=checked.files[arm+'.txt'];
    const invocation={command:frozen.binary.path,args,settings:SETTINGS,parser_version:PARSER,
      arm,prompt_sha256:sha(prompt),request_sha256:checked.receipt.request_sha256,
      output_contract_version:use('lib/storylines/phase1c-candidate-source-audit-format').PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
      output_contract_digest:use('lib/storylines/phase1c-candidate-source-audit-format').PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_DIGEST};
    const journal=use('lib/storylines/codex-cli-response-journal').createFileCodexCliResponseJournal({directory:path.join(output,'journal')});
    const attempt=journal.prepareAttempt({request_digest:sha(prompt),provider_invocation:invocation});
    assert.equal(attempt.action,'EXECUTE');
    save(path.join(output,'reservation.json'),{arm,frozen_sha256:frozenSha256,prompt_sha256:sha(prompt),
      request_sha256:checked.receipt.request_sha256,attempt_id:attempt.attempt_id,invocation,maximum_calls:1,retries:0});
    let received=false;
    try{
      const result=await (transport||api.createCodexCliTransport())({command:invocation.command,args,cwd:work,
        env:{...frozen.environment,NO_COLOR:'1'},stdin:prompt.toString(),timeoutMs:SETTINGS.timeout_ms,
        maxStdoutBytes:SETTINGS.max_output_bytes,maxStderrBytes:SETTINGS.max_stderr_bytes});
      save(path.join(output,'transport.json'),result);
      const final=fs.existsSync(finalFile)?regular(finalFile):null;
      if(final!==null){assert(final.length<=SETTINGS.max_output_bytes,'FINAL_TOO_LARGE');save(path.join(output,'native-final.txt'),final);}
      journal.recordReceived({attempt_id:attempt.attempt_id,stdout:result.stdout,final_response:final?.toString()??null,
        exit_code:result.exitCode,exit_signal:result.exitSignal||null,
        exit_classification:result.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;
      assert.equal(result.exitCode,0,'NONZERO_EXIT');
      assert(!result.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'),'TOP_LEVEL_ERROR');
      const parsed=api.parseCodexJsonLinesV1_2(result.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',
        nativeFinalResponse:final?.toString()??null,nativeFinalRequired:true});
      save(path.join(output,'parsed.json'),parsed);
      const validation=use('lib/storylines/phase1c-candidate-source-audit').validateCandidateSourceAuditOutput({batch:request,output:parsed.output});
      verify(directory,frozenSha256);
      journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:PARSER,state:'ACCEPTED',result_code:'OUTPUT_VALID'});
      const names=['reservation.json','transport.json','native-final.txt','parsed.json'];
      const value={schema:SCHEMA,arm,frozen_sha256:frozenSha256,prompt_sha256:sha(prompt),output:parsed.output,
        validation,usage:parsed.usage,provider_calls:1,retries:0,semantic_validation:'NOT_ESTABLISHED',
        fact_acceptance:false,normal_audit_store_changes:false,
        files:Object.fromEntries(names.map(name=>[name,sha(regular(path.join(output,name)))]))};
      save(path.join(output,'result.json'),value);return value;
    }catch(error){
      const partial=error.transportResult;
      if(partial&&!fs.existsSync(path.join(output,'transport.json')))save(path.join(output,'transport.json'),partial);
      let final=null;
      if(fs.existsSync(finalFile)){
        try{final=regular(finalFile);}catch{final=null;}
        if(final!==null&&final.length<=SETTINGS.max_output_bytes&&!fs.existsSync(path.join(output,'native-final.txt')))save(path.join(output,'native-final.txt'),final);
      }
      let journalError=null;
      try{
        if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:PARSER,state:'REFUSED',result_code:'OUTPUT_REFUSED'});
        else journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'CODEX_CLI_TRANSPORT_FAILED',
          stdout:partial?.stdout||null,final_response:final&&final.length<=SETTINGS.max_output_bytes?final.toString():null});
      }catch(failure){journalError=failure.message;}
      save(path.join(output,'failure.json'),{arm,error:error.message,journal_error:journalError,provider_calls:1,retries:0});
      throw error;
    }
  }finally{if(work)fs.rmSync(work,{recursive:true,force:true});unlock();}
}
module.exports={freeze,verify,execute,SETTINGS,PARSER};
if(require.main===module){
  const action=process.argv[2];
  Promise.resolve().then(()=>{
    assert(['freeze','execute'].includes(action),'ACTION_INVALID');
    return module.exports[action](JSON.parse(fs.readFileSync(process.argv[3])));
  }).then(value=>process.stdout.write(JSON.stringify(value)+'\n'))
    .catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});
}
