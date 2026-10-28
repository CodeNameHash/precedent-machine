'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p));
const settings={model:'gpt-6-astra',reasoning_effort:'medium',timeout_ms:900000,max_input_bytes:262144,max_output_bytes:1048576,max_stderr_bytes:131072,request_retries:0,stream_retries:0};
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink());const p=path.join(dir,e.name);return e.isDirectory()?files(p):[p];});}
function modules(runtime){const field=require(path.join(runtime,'lib/storylines/ordered-candidate-source-repair')),composition=require(path.join(runtime,'lib/storylines/audit-composition-repair'));return {repair:{VERSION:'bounded-candidate-repair/1',prepareOrderedCandidateSourceRepair:input=>input.prior_audit?composition.prepareAuditCompositionRepair(input):field.prepareOrderedCandidateSourceRepair(input),recordOrderedCandidateSourceRepair:input=>input.prior_audit?composition.recordAuditCompositionRepair(input):field.recordOrderedCandidateSourceRepair(input)},
 provider:require(path.join(runtime,'lib/storylines/codex-cli-model-provider')),journal:require(path.join(runtime,'lib/storylines/codex-cli-response-journal')),
 pilot:require(path.join(runtime,'scripts/experiments/run-metsera-output-pilot.cjs'))};}
function argsFor(m,work,final){const args=m.pilot.buildArgs(work,final);assert.equal(args[args.indexOf('--model')+1],settings.model);
 assert(args.includes(`model_reasoning_effort="${settings.reasoning_effort}"`));assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));return args;}
function native(binary){assert.equal(fs.realpathSync(binary),binary);assert(['cffaedfe','feedfacf','cefaedfe','feedface','cafebabe','bebafeca','7f454c46'].includes(fs.readFileSync(binary).subarray(0,4).toString('hex')));}
function selectedSnapshot(loaded,snapshotId){
 if(snapshotId===undefined)return loaded.source_origin_snapshot||loaded;
 assert(typeof snapshotId==='string'&&snapshotId.startsWith('analysis-snapshot:'),'REPAIR_SNAPSHOT_SELECTION_INVALID');
 const snapshot=loaded.snapshots?.[snapshotId];
 assert(snapshot&&snapshot.analysis_snapshot_id===snapshotId,'REPAIR_SNAPSHOT_SELECTION_MISSING');
 return snapshot;
}
function prepare(configFile,destination){
 assert(path.isAbsolute(configFile)&&path.isAbsolute(destination)&&!fs.existsSync(destination));
 const config=read(configFile),originalFiles=[configFile,config.snapshot_file,...(config.prior_audit_file?[config.prior_audit_file]:[])];
 const originalHashes=Object.fromEntries(originalFiles.map(p=>[p,sha(fs.readFileSync(p))]));
 const loaded=read(config.snapshot_file),snapshot=selectedSnapshot(loaded,config.snapshot_id);
 const binary=fs.realpathSync(config.binary);native(binary);
 const input=config.prior_audit_file?{snapshot,prior_audit:Object.values(read(config.prior_audit_file).audits).find(a=>a.candidate_source_audit_id===config.expected_prior_audit_id),expected_prior_audit_id:config.expected_prior_audit_id,candidate_id:config.candidate_id,revision_id:config.revision_id}:{snapshot,targets:config.targets};
 const checked=modules(root).repair.prepareOrderedCandidateSourceRepair(input);
 fs.mkdirSync(destination,{mode:0o700});const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime,{mode:0o700});
 for(const name of ['lib','scripts'])fs.cpSync(path.join(root,name),path.join(runtime,name),{recursive:true});
 fs.cpSync(path.dirname(require.resolve('@precedent-machine/shared-source-core')),path.join(runtime,'node_modules/@precedent-machine/shared-source-core'),{recursive:true});
 const m=modules(runtime),save=(n,v)=>m.pilot.saveExclusive(path.join(destination,n),v),request=m.repair.prepareOrderedCandidateSourceRepair(input);assert.deepEqual(request,checked);
 argsFor(m,'/tmp/bounded-repair-check','/tmp/bounded-repair-check/final.json');save('input.json',input);save('request.json',request);
 for(const [p,h]of Object.entries(originalHashes))assert.equal(sha(fs.readFileSync(p)),h);
 save('frozen.json',{version:'bounded-candidate-repair/1',settings,binary,binary_sha256:sha(fs.readFileSync(binary)),maximum_calls:1,retries:0,
  runtime_files:Object.fromEntries(files(runtime).map(p=>[path.relative(runtime,p),sha(fs.readFileSync(p))])),
  original_files:originalHashes,input_files:Object.fromEntries(['input.json','request.json'].map(n=>[n,sha(fs.readFileSync(path.join(destination,n)))])),
  request_digest:request.request_digest,transport_input_bytes:Buffer.byteLength(JSON.stringify(request)),application:false,human_acceptance:false,publication:false});
 return {frozen_sha256:sha(fs.readFileSync(path.join(destination,'frozen.json'))),request_digest:request.request_digest,bytes:Buffer.byteLength(JSON.stringify(request)),calls:0};
}
function verify(destination,expected){
 assert.equal(sha(fs.readFileSync(path.join(destination,'frozen.json'))),expected);const f=read(path.join(destination,'frozen.json')),runtime=path.join(destination,'runtime');
 assert.deepEqual(f.settings,settings);assert.equal(f.maximum_calls,1);assert.equal(f.retries,0);
 assert.equal(sha(fs.readFileSync(__filename)),f.runtime_files['scripts/experiments/run-bounded-candidate-repair.cjs']);
 for(const [p,h]of Object.entries(f.runtime_files))assert.equal(sha(fs.readFileSync(path.join(runtime,p))),h);
 for(const [p,h]of Object.entries(f.original_files))assert.equal(sha(fs.readFileSync(p)),h);
 for(const [p,h]of Object.entries(f.input_files))assert.equal(sha(fs.readFileSync(path.join(destination,p))),h);
 native(f.binary);assert.equal(sha(fs.readFileSync(f.binary)),f.binary_sha256);
 const m=modules(runtime),input=read(path.join(destination,'input.json')),request=read(path.join(destination,'request.json'));
 assert.deepEqual(request,m.repair.prepareOrderedCandidateSourceRepair(input));assert.equal(request.request_digest,f.request_digest);
 assert.equal(Buffer.byteLength(JSON.stringify(request)),f.transport_input_bytes);assert(f.transport_input_bytes<=settings.max_input_bytes);return {f,m,input,request};
}
async function execute(destination,expected){
 const {f,m,input,request}=verify(destination,expected),save=(n,v)=>m.pilot.saveExclusive(path.join(destination,n),v);
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'qts-ordered-repair-'));fs.chmodSync(work,0o700);const finalFile=path.join(work,'final.json'),args=argsFor(m,work,finalFile);
 const invocation={command:f.binary,args,settings},started=Date.now(),stdin=JSON.stringify(request);
 save('reservation.json',{frozen_sha256:expected,request_digest:request.request_digest,invocation,maximum_calls:1});
 const journal=m.journal.createFileCodexCliResponseJournal({directory:path.join(destination,'journal'),maxResponseBytes:settings.max_output_bytes});
 const attempt=journal.prepareAttempt({request_digest:sha(stdin),provider_invocation:invocation});assert.equal(attempt.action,'EXECUTE');let received=false;
 const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));env.NO_COLOR='1';
 try{
  const transport=await m.provider.createCodexCliTransport()({command:f.binary,args,cwd:work,env,stdin,timeoutMs:settings.timeout_ms,maxStdoutBytes:settings.max_output_bytes,maxStderrBytes:settings.max_stderr_bytes});save('transport.json',transport);
  const final=fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null;if(final!==null)save('native-final.txt',final);
  journal.recordReceived({attempt_id:attempt.attempt_id,stdout:transport.stdout,final_response:final,exit_code:transport.exitCode,exit_signal:transport.exitSignal||null,exit_classification:transport.exitCode===0?null:'CODEX_CLI_NONZERO_EXIT'});received=true;
  assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(l=>JSON.parse(l).type==='error'));
  const parsed=m.provider.parseCodexJsonLines(transport.stdout,{nativeFinalState:final===null?'MISSING':'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  const response={provider:'codex-cli',model:settings.model,parameters:invocation,output:parsed.output,usage:parsed.usage};save('response.json',response);
  const correction=m.repair.recordOrderedCandidateSourceRepair({snapshot:input.snapshot,...(input.prior_audit?{prior_audit:input.prior_audit}:{}),request,response,started_at_ms:started,completed_at_ms:Date.now()});verify(destination,expected);save('correction.json',correction);
  journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:m.repair.VERSION,state:'ACCEPTED',result_code:'PROPOSED_REQUIRES_SOURCE_REVIEW'});
  const result={state:'PROPOSED_REQUIRES_SOURCE_REVIEW',correction_id:correction.correction_id,calls:1,elapsed_ms:Date.now()-started,application:false,human_acceptance:false,publication:false};save('result.json',result);return result;
 }catch(error){if(received)journal.recordValidation({attempt_id:attempt.attempt_id,parser_version:m.repair.VERSION,state:'REFUSED',result_code:'OUTPUT_REFUSED'});
  else journal.recordTransportFailure({attempt_id:attempt.attempt_id,failure_code:'ORDERED_REPAIR_TRANSPORT_FAILED',stdout:error.transportResult?.stdout||null,final_response:fs.existsSync(finalFile)?fs.readFileSync(finalFile,'utf8'):null});
  save('failure.json',{error:error.message,calls:1,application:false});throw error;}
}
module.exports={prepare,verify,execute,selectedSnapshot};
if(require.main===module)Promise.resolve().then(()=>{const [action,a,b]=process.argv.slice(2);if(action==='--prepare')return prepare(a,b);if(action==='--verify'){verify(a,b);return {verified:true,calls:0};}if(action==='--execute')return execute(a,b);throw Error('UNKNOWN_ACTION');}).then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
