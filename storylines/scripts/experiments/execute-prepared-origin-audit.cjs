'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {saveExclusive,buildArgs}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=b=>createHash('sha256').update(b).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p));
const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{assert(!e.isSymbolicLink());const p=path.join(dir,e.name);return e.isDirectory()?files(p):[p];});
function preparedFiles(p){
 if(['ordinary-role-source-audit-preparation/1','ordinary-role-source-audit-preparation/2'].includes(p.schema)){
  assert.equal(p.state,'PREPARED_NOT_DISPATCHED');assert.equal(p.provider_calls,0);assert.equal(p.maximum_calls,1);assert.equal(p.retries,0);
  if(p.schema==='ordinary-role-source-audit-preparation/2')assert.equal(p.diagnostic_profile.assessment_partition,'DEVELOPMENT');
  else {assert.equal(p.selection,false);assert.equal(p.acceptance,false);assert.equal(p.publication,false);}
  for(const hash of [p.request_sha256,p.snapshot_sha256])assert.match(hash,/^[a-f0-9]{64}$/);
  return {'request.json':p.request_sha256,'snapshot.json':p.snapshot_sha256};
 }
 return p.files;
}
function freeze(directory){
 directory=fs.realpathSync(directory);const p=read(path.join(directory,'prepared.json'));
 for(const[f,h]of Object.entries(p.input_hashes))assert.equal(sha(fs.readFileSync(f)),h);
 for(const[f,h]of Object.entries(preparedFiles(p)))assert.equal(sha(fs.readFileSync(path.join(directory,f))),h);
 const runtime=fs.mkdtempSync('/private/tmp/inphi-origin-audit29-');for(const name of ['lib','scripts'])fs.cpSync(path.join(root,name),path.join(runtime,name),{recursive:true});fs.symlinkSync(path.join(root,'node_modules'),path.join(runtime,'node_modules'));
 const frozen={schema:'prepared-origin-audit-execution/1',runtime,prepared_sha256:sha(fs.readFileSync(path.join(directory,'prepared.json'))),runtime_files:Object.fromEntries(['lib','scripts'].flatMap(n=>files(path.join(runtime,n))).map(f=>[path.relative(runtime,f),sha(fs.readFileSync(f))])),maximum_calls:1,retries:0};
 saveExclusive(path.join(directory,'execution-frozen.json'),frozen);return{runtime,frozen_sha256:sha(fs.readFileSync(path.join(directory,'execution-frozen.json')))};
}
function verify(directory,expected){
 directory=fs.realpathSync(directory);const file=path.join(directory,'execution-frozen.json');assert.equal(sha(fs.readFileSync(file)),expected);const f=read(file),p=read(path.join(directory,'prepared.json'));
 assert.equal(sha(fs.readFileSync(path.join(directory,'prepared.json'))),f.prepared_sha256);
 for(const[n,h]of Object.entries(f.runtime_files))assert.equal(sha(fs.readFileSync(path.join(f.runtime,n))),h);
 for(const[n,h]of Object.entries(p.input_hashes))assert.equal(sha(fs.readFileSync(n)),h);
 for(const[n,h]of Object.entries(preparedFiles(p)))assert.equal(sha(fs.readFileSync(path.join(directory,n))),h);
 assert.equal(fs.realpathSync(p.binary),p.binary);assert.equal(sha(fs.readFileSync(p.binary)),p.binary_sha256);
 const extractionFrozen=read(Object.keys(p.input_hashes).find(n=>n.endsWith('/frozen.json')));
 for(const[n,h]of Object.entries(extractionFrozen.original_files))assert.equal(sha(fs.readFileSync(n)),h);
 const sourcePaths=Object.keys(extractionFrozen.original_files).filter(n=>path.basename(n)==='local-source-bundle.json');assert.equal(sourcePaths.length,1);
 const loaded=require(path.join(f.runtime,'lib/storylines/local-source-bundle')).loadLocalSourceBundle({directory:path.dirname(sourcePaths[0])}),request=read(path.join(directory,'request.json'));
 for(const unit of request.source_units){const canonical=loaded.bundle.source_units.find(x=>x.source_unit_id===unit.source_unit_id);assert(canonical);for(const key of ['text','text_sha256','document_id','start_byte','end_byte'])assert.deepEqual(unit[key],canonical[key]);}
 return{directory,f,p,request};
}
async function execute(directory,expected){
 const x=verify(directory,expected),{f,p,request}=x;directory=x.directory;const save=(n,v)=>saveExclusive(path.join(directory,n),v);
 const providerApi=require(path.join(f.runtime,'lib/storylines/codex-cli-model-provider')),transport=providerApi.createCodexCliTransport();let calls=0;
 const provider=providerApi.createCodexCliModelProvider({...p.settings,binaryPath:p.binary,journal:require(path.join(f.runtime,'lib/storylines/codex-cli-response-journal')).createFileCodexCliResponseJournal({directory:path.join(directory,'journal')}),transport:async o=>{
  verify(directory,expected);assert.equal(calls++,0);assert.equal(sha(o.stdin),p.encoded_request_sha256);const final=o.args[o.args.indexOf('--output-last-message')+1],args=buildArgs(o.cwd,final);assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));
  save('invocation.json',{command:o.command,args,stdin_sha256:sha(o.stdin),stdin_bytes:Buffer.byteLength(o.stdin)});
  try{const result=await transport({...o,args});save('transport.json',result);return result;}finally{if(fs.existsSync(final))save('native-final.txt',fs.readFileSync(final,'utf8'));}
 }});assert.deepEqual(provider.describeRequestIdentity(request),p.request_identity);
 save('reservation.json',{frozen_sha256:expected,maximum_calls:1,retries:0,started_at:new Date().toISOString()});
 try{const response=await provider.complete(request);save('response.json',response);verify(directory,expected);
  const checked=require(path.join(f.runtime,'lib/storylines/phase1c-candidate-source-audit')).validateCandidateSourceAuditOutput({batch:request,output:response.output});save('checked.json',checked);
  const result={calls,usage:response.usage,source_review_required:true,selected_candidates:0,acceptance:false,publication:false};save('result.json',result);return result;
 }catch(error){save('failure.json',{error:error.message,calls});throw error;}
}
module.exports={freeze,verify,execute};
if(require.main===module){const[action,d,h]=process.argv.slice(2);Promise.resolve().then(()=>{if(action==='--freeze')return freeze(d);if(action==='--execute')return execute(d,h);throw Error('UNKNOWN_ACTION');}).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});}
