'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),read=file=>JSON.parse(fs.readFileSync(file)),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const settings={model:'gpt-6-astra',reasoning_effort:'medium',timeout_ms:900000,max_input_bytes:120000,max_output_bytes:1048576,max_stderr_bytes:131072,request_retries:0,stream_retries:0};
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(row=>{assert(!row.isSymbolicLink());const file=path.join(dir,row.name);return row.isDirectory()?files(file):[file];});}
function modules(runtime){return {prepare:require(path.join(runtime,'scripts/experiments/prepare-draft-correction-source.cjs')),
 selector:require(path.join(runtime,'lib/server/draft-correction-selection')),packet:require(path.join(runtime,'lib/server/combined-event-grouping-packet')),
 codec:require(path.join(runtime,'lib/server/combined-model-reference-codec')),provider:require(path.join(runtime,'lib/storylines/codex-cli-model-provider')),
 journal:require(path.join(runtime,'lib/storylines/codex-cli-response-journal')),pilot:require(path.join(runtime,'scripts/experiments/run-metsera-output-pilot.cjs'))};}
function native(binary){assert.equal(fs.realpathSync(binary),binary);assert(['cffaedfe','feedfacf','cefaedfe','feedface','cafebabe','bebafeca','7f454c46'].includes(fs.readFileSync(binary).subarray(0,4).toString('hex')));}
function argsFor(m,work,final){const args=m.pilot.buildArgs(work,final);assert.equal(args[args.indexOf('--model')+1],settings.model);
 assert(args.includes(`model_reasoning_effort="${settings.reasoning_effort}"`));assert(args.some(arg=>arg.includes('request_max_retries=0,stream_max_retries=0')));return args;}
async function rebuild(m,input){
 const config=input.selection_config;
 const prepared=await m.prepare.prepareDraftCorrectionSource({product_directory:config.product_directory,selections:input.selections,
  source_review_ids:input.source_review_ids,selected_audit:config.selected_audit});
 assert.deepEqual(prepared.application.fact_account,input.packet_input.fact_account);
 assert.deepEqual(prepared.application.source_account,input.packet_input.source_account);
 const context=m.selector.createDraftCorrectionContext({base_input:prepared.base_input,selections:input.selections,source_review_ids:input.source_review_ids});
 const packet_input={...input.packet_input,draft_correction_input:context},request=m.packet.buildCombinedGroupingPacketRequest(packet_input);
 return {packet_input,request,encoding:m.codec.encodeCombinedModelReferences(request)};
}
async function prepare({grouping_directory,packet_index,destination,binary,prior_file=null}){
 const dir=path.resolve(grouping_directory),target=path.resolve(destination);assert(!fs.existsSync(target));
  assert(target.startsWith(path.join(root,'.extract-runs')+path.sep));assert(Number.isSafeInteger(packet_index)&&packet_index>=0);native(binary);
 const executionRoot=dir+'-execution';assert.equal(target,path.join(executionRoot,'packet-'+packet_index));
 const inputFiles=files(dir),initial=Object.fromEntries(inputFiles.map(file=>[file,sha(fs.readFileSync(file))]));
 const provenance=read(path.join(dir,'provenance.json')),selectionDir=provenance.selection_directory;
 for(const [file,hash]of Object.entries({...provenance.input_hashes,...provenance.selection_hashes}))assert.equal(sha(fs.readFileSync(file)),hash);
 const packets=read(path.join(dir,'packets.json')),packet=packets[packet_index];assert(packet);
 for(let index=0;index<packet_index;index++){
  const previous=path.join(executionRoot,'packet-'+index),reviewFile=path.join(previous,'source-review.json');
  const previousInputFile=path.join(previous,'input.json'),previousInput=read(previousInputFile);
  const {prior_grouping_preparation:previousPrior,...previousBase}=previousInput.packet_input;
  const {prior_grouping_preparation:originalPrior,...originalBase}=packets[index].packet_input;
  assert.deepEqual(previousBase,originalBase);assert.equal(previousInput.packet_index,index);
  if(index<3)assert.deepEqual(previousPrior,originalPrior);
  const review=read(reviewFile),{review_id,...body}=review;
  assert(['NATIVE_VALIDATED','FORMAT_CONVERSION'].includes(review.selection));
  const resultName=review.selection==='FORMAT_CONVERSION'?'converted-result.json':'result.json';assert.equal(review.result_file,resultName);
  const resultFile=path.join(previous,resultName),result=read(resultFile),decodedFile=path.join(previous,'decoded-output.json');
  assert.equal(review_id,require('../../lib/storylines/phase0-analysis').contentId('draft-grouping-source-review',body));
  assert.equal(review.state,'SOURCE_REVIEWED_NOT_ACCEPTED');assert.equal(review.request_id,read(path.join(previous,'request.json')).request_id);
  assert.equal(result.request_id,review.request_id);assert.equal(review.validation_id,result.validation_id);
  assert.equal(result.state,'REQUIRES_SEPARATE_SOURCE_REVIEW');
  assert.equal(sha(fs.readFileSync(resultFile)),review.result_sha256);assert.equal(sha(fs.readFileSync(decodedFile)),review.decoded_output_sha256);
  const priorFiles=[reviewFile,resultFile,decodedFile,previousInputFile];
  if(review.selection==='FORMAT_CONVERSION'){
    const outputFile=path.join(previous,'converted-output.json'),conversionFile=path.join(previous,'format-conversion.json'),failureFile=path.join(previous,'failure.json');
    assert.equal(sha(fs.readFileSync(outputFile)),review.selected_output_sha256);assert.equal(sha(fs.readFileSync(conversionFile)),review.conversion_sha256);
    assert.equal(sha(fs.readFileSync(failureFile)),review.original_failure_sha256);
    const request=read(path.join(previous,'request.json'));
    const conversion=read(conversionFile),held=require('../../lib/server/combined-grouping-held-comparator-conversion');
    assert(['combined-grouping-packet-format-conversion/1',held.SCHEMA,'combined-grouping-sibling-evidence-conversion/1'].includes(conversion.schema));
    const convert=conversion.schema==='combined-grouping-sibling-evidence-conversion/1'?
      require('../../lib/server/combined-grouping-sibling-evidence-conversion').convertSiblingEvidence:
      conversion.schema===held.SCHEMA?held.convertHeldComparatorOutput:require('../../lib/server/combined-event-grouping-packet').convertRecordedGroupingPacket;
    const converted=convert(read(path.join(previous,'response.json')).output,
      {request,model_request:read(path.join(previous,'model-request.json')),reference_binding:read(path.join(previous,'reference-binding.json'))});
    assert.deepEqual(converted.output,read(outputFile));assert.deepEqual(converted.receipt,read(conversionFile));assert.equal(converted.validation.validation_id,review.validation_id);
    priorFiles.push(outputFile,conversionFile,failureFile,...['request.json','response.json','model-request.json','reference-binding.json'].map(name=>path.join(previous,name)));
  }else{
    assert.equal(review.selected_output_sha256,review.decoded_output_sha256);
    const requestFile=path.join(previous,'request.json'),request=read(requestFile);
    const validation=require('../../lib/server/combined-event-grouping-packet').validateCombinedGroupingPacket(read(decodedFile),request);
    assert.equal(validation.validation_id,review.validation_id);priorFiles.push(requestFile);
  }
  for(const file of priorFiles)initial[file]=sha(fs.readFileSync(file));
 }
 let prior=null;
 if(prior_file!==null){
  assert(packet_index>=3);const file=path.resolve(prior_file);initial[file]=sha(fs.readFileSync(file));prior=read(file);
  const previous=path.join(executionRoot,'packet-'+(packet_index-1));
  const derived=packet_index===3?await require('./combine-draft-correction-grouping.cjs').combine({
   directories:[0,1,2].map(index=>path.join(executionRoot,'packet-'+index)),save:false}):
   (await require('./assemble-draft-correction-grouping.cjs').assemble(previous,{save:false})).preparation;
  assert.deepEqual(prior,derived);
  for(const [file,hash]of Object.entries(prior.input_hashes||{}))initial[file]=hash;
 }
 assert(packet_index<3||prior!==null,'PRIOR_REVIEWED_COLLECTION_REQUIRED');
 const input={packet_index,grouping_directory:dir,selection_config:read(path.join(selectionDir,'config.json')),
  selections:read(path.join(selectionDir,'selections.json')),source_review_ids:read(path.join(selectionDir,'receipt.json')).source_review_ids,
  original_request_id:packet.request.request_id,prior_file:prior_file===null?null:path.resolve(prior_file),
  packet_input:prior===null?packet.packet_input:{...packet.packet_input,prior_grouping_preparation:prior}};
 if(!fs.existsSync(executionRoot))fs.mkdirSync(executionRoot,{mode:0o700});
 fs.mkdirSync(target,{mode:0o700});const runtime=path.join(target,'runtime');fs.mkdirSync(runtime,{mode:0o700});
 for(const name of ['lib','scripts'])fs.cpSync(path.join(root,name),path.join(runtime,name),{recursive:true});
 fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
 const m=modules(runtime),rebuilt=await rebuild(m,input);
 if(prior===null){assert.deepEqual(rebuilt.request,packet.request);assert.deepEqual(rebuilt.encoding,packet.encoding);}
 else{assert.notEqual(rebuilt.request.request_id,packet.request.request_id);assert.deepEqual(rebuilt.request.owned_record_ids,packet.request.owned_record_ids);}
 const save=(name,value)=>m.pilot.saveExclusive(path.join(target,name),value);
 argsFor(m,'/tmp/grouping-args-check','/tmp/grouping-args-check/final.json');
 save('input.json',input);save('request.json',rebuilt.request);save('model-request.json',rebuilt.encoding.model_request);save('reference-binding.json',rebuilt.encoding.reference_binding);
 const originals={...initial,...provenance.input_hashes,...provenance.selection_hashes};
 for(const [file,hash]of Object.entries(originals))assert.equal(sha(fs.readFileSync(file)),hash);
 const bytes=Buffer.byteLength(JSON.stringify(rebuilt.encoding.model_request));assert(bytes<=settings.max_input_bytes);
 save('frozen.json',{schema:'draft-correction-grouping-freeze/3',packet_index,settings,binary,binary_sha256:sha(fs.readFileSync(binary)),
  maximum_calls:1,retries:0,runtime_files:Object.fromEntries(files(runtime).map(file=>[path.relative(runtime,file),sha(fs.readFileSync(file))])),
  original_files:originals,input_files:Object.fromEntries(['input.json','request.json','model-request.json','reference-binding.json'].map(name=>[name,sha(fs.readFileSync(path.join(target,name)))])),
  request_id:rebuilt.request.request_id,encoded_bytes:bytes,output_state:'REQUIRES_SEPARATE_SOURCE_REVIEW',fact_acceptance:false,publication:false});
 return {directory:target,frozen_sha256:sha(fs.readFileSync(path.join(target,'frozen.json'))),request_id:rebuilt.request.request_id,encoded_bytes:bytes,provider_calls:0};
}
async function verify(directory,expected){
 assert.equal(sha(fs.readFileSync(path.join(directory,'frozen.json'))),expected);const frozen=read(path.join(directory,'frozen.json')),runtime=path.join(directory,'runtime');
 assert.deepEqual(frozen.settings,settings);assert.equal(frozen.maximum_calls,1);assert.equal(frozen.retries,0);
 assert.equal(sha(fs.readFileSync(__filename)),frozen.runtime_files['scripts/experiments/run-draft-correction-grouping.cjs']);
 for(const [file,hash]of Object.entries(frozen.runtime_files))assert.equal(sha(fs.readFileSync(path.join(runtime,file))),hash);
 for(const [file,hash]of Object.entries(frozen.original_files))assert.equal(sha(fs.readFileSync(file)),hash);
 for(const [file,hash]of Object.entries(frozen.input_files))assert.equal(sha(fs.readFileSync(path.join(directory,file))),hash);
 native(frozen.binary);assert.equal(sha(fs.readFileSync(frozen.binary)),frozen.binary_sha256);
 const m=modules(runtime),input=read(path.join(directory,'input.json')),rebuilt=await rebuild(m,input);
 assert.deepEqual(rebuilt.request,read(path.join(directory,'request.json')));assert.deepEqual(rebuilt.encoding.model_request,read(path.join(directory,'model-request.json')));
 assert.deepEqual(rebuilt.encoding.reference_binding,read(path.join(directory,'reference-binding.json')));
 assert.equal(rebuilt.request.request_id,frozen.request_id);assert.equal(Buffer.byteLength(JSON.stringify(rebuilt.encoding.model_request)),frozen.encoded_bytes);
 return {frozen,m,input,...rebuilt};
}
async function execute(directory,expected){
 const {frozen,m,request,encoding}=await verify(directory,expected),save=(name,value)=>m.pilot.saveExclusive(path.join(directory,name),value);
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'draft-grouping-'));fs.chmodSync(work,0o700);
 const finalFile=path.join(work,'final.json'),args=argsFor(m,work,finalFile),invocation={command:frozen.binary,args,settings},stdin=JSON.stringify(encoding.model_request),started=Date.now();
 save('reservation.json',{frozen_sha256:expected,request_id:request.request_id,invocation,maximum_calls:1});
 const journal=m.journal.createFileCodexCliResponseJournal({directory:path.join(directory,'journal'),maxResponseBytes:settings.max_output_bytes});
 const attempt=journal.prepareAttempt({request_digest:sha(stdin),provider_invocation:invocation});assert.equal(attempt.action,'EXECUTE');let received=false;
 const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));env.NO_COLOR='1';
 try{
  const transport=await m.provider.createCodexCliTransport()({command:frozen.binary,args,cwd:work,env,stdin,timeoutMs:settings.timeout_ms,maxStdoutBytes:settings.max_output_bytes,maxStderrBytes:settings.max_stderr_bytes});save('transport.json',transport);
  const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('native-final.txt',final);
  journal.recordReceived({attempt_id:attempt.attempt_id,stdout:transport.stdout,final_response:final,exit_code:transport.exitCode,exit_signal:transport.exitSignal||null,exit_classification:transport.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;
  assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
  const parsed=m.provider.parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});save('response.json',parsed);
  const output=m.codec.decodeCombinedModelReferences(parsed.output,{request,reference_binding:encoding.reference_binding,model_request:encoding.model_request});save('decoded-output.json',output);
  const validation=m.packet.validateCombinedGroupingPacket(output,request);await verify(directory,expected);save('validation.json',validation);
  journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'draft-correction-grouping/1',state:'ACCEPTED',result_code:'REQUIRES_SOURCE_REVIEW'});
  const result={state:'REQUIRES_SEPARATE_SOURCE_REVIEW',request_id:request.request_id,validation_id:validation.validation_id,calls:1,elapsed_ms:Date.now()-started,fact_acceptance:false,publication:false};save('result.json',result);return result;
 }catch(error){if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:'draft-correction-grouping/1',state:'REFUSED',result_code:'OUTPUT_REFUSED'});
  else journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'GROUPING_TRANSPORT_FAILED',stdout:error.transportResult?.stdout||null,final_response:fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null});
  save('failure.json',{error:error.message,calls:1,fact_acceptance:false});throw error;}
}
module.exports={prepare,verify,execute};
if(require.main===module)Promise.resolve().then(()=>{const[action,a,b,c,d,e]=process.argv.slice(2);if(action==='--prepare')return prepare({grouping_directory:a,packet_index:Number(b),destination:c,binary:d,prior_file:e||null});if(action==='--verify')return verify(a,b).then(()=>({verified:true,calls:0}));if(action==='--execute')return execute(a,b);throw Error('UNKNOWN_ACTION');})
 .then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
