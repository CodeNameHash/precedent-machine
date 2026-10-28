'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const {buildArgs}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),dir=path.join(root,'.extract-runs/inphi-narrow-audit-development-20261018');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function verify(){
  const frozen=JSON.parse(fs.readFileSync(path.join(dir,'frozen.json')));
  for(const[file,hash]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'Frozen input changed: '+file);
  const bytes=fs.readFileSync(path.join(dir,'request.json'));assert.equal(sha(bytes),frozen.request_sha256);
  const request=JSON.parse(bytes);assert.equal(request.request_digest,modelRequestDigest(request));
  assert.equal(request.candidates.length,8);assert.equal(frozen.maximum_future_calls,1);assert.equal(frozen.retries,0);
  return request;
}
async function main(){
  assert.equal(process.argv[2],'--run-max-one');const request=verify();
  const dest=path.join(dir,'execution');fs.mkdirSync(dest,{mode:0o700});
  const write=(file,value)=>fs.writeFileSync(path.join(dest,file),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  const old=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/metsera-narrative-support-review-preparation-20261018/execution.json')));
  const settings={...old.settings,maxInputBytes:131072,binaryPath:old.provider_identity.provider_invocation.binary_path};
  const config=buildArgs('/ISOLATED_WORK','/ISOLATED_WORK/final.json').find(arg=>arg.startsWith('model_providers.storylines_single_attempt='));
  assert(config.includes('request_max_retries=0,stream_max_retries=0,supports_websockets=false'));
  write('reservation.json',{request_digest:request.request_digest,maximum_calls:1,retries:0,settings,config,
    executor_sha256:sha(fs.readFileSync(__filename)),acceptance:false,publication:false,held_run_resume:false});
  const native=createCodexCliTransport(),provider=createCodexCliModelProvider({...settings,
    journal:createFileCodexCliResponseJournal({directory:path.join(dest,'journal')}),transport:async input=>{
      const args=[...input.args];args.splice(args.indexOf('project_doc_max_bytes=0')-1,0,'-c','model_provider="storylines_single_attempt"','-c',config);
      write('transport.json',{args,prompt_sha256:sha(input.stdin),prompt_bytes:Buffer.byteLength(input.stdin)});
      return native({...input,args});}});
  write('invocation.json',provider.describeRequestIdentity(request));const start=Date.now();let result;
  try{const response=await provider.complete(request);write('response.json',response);result={transport:'RETURNED',usage:response.usage,source_review:'PENDING'};}
  catch(error){result={transport:'FAILED',failure:error.message,source_review:'NOT_COMPLETED'};}
  assert(provider.liveCallCount<=1);verify();
  write('result.json',{...result,calls:provider.liveCallCount,elapsed_ms:Date.now()-start,retries:0,acceptance:false,publication:false,qualification:false});
  console.log(JSON.stringify(result));
}
module.exports={verify};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
