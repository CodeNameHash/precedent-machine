'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),os=require('node:os');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const source=path.join(root,'.extract-runs/kcs-instruction13-restart-20261019');
const destination=path.join(root,'.extract-runs/kcs-instruction13-bound-continuation-20261019');
const hash=b=>createHash('sha256').update(b).digest('hex');
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{const p=path.join(dir,e.name);if(e.isDirectory())return files(p);assert(e.isFile());return[p];});}
function modes(p){const d=fs.statSync(p).isDirectory();fs.chmodSync(p,d?0o700:0o600);if(d)for(const n of fs.readdirSync(p))modes(path.join(p,n));}
function save(p,v){fs.writeFileSync(p,JSON.stringify(v,null,2),{flag:'wx',mode:0o600});}
function copyState(to){fs.mkdirSync(to,{mode:0o700});for(const n of ['local-source-bundle.json','profile.json','analysis','cli-responses'])fs.cpSync(path.join(source,n),path.join(to,n),{recursive:true,errorOnExist:true,force:false});modes(to);}
async function prepare(){
  assert(!fs.existsSync(destination));
  const before=Object.fromEntries(files(source).map(p=>[path.relative(source,p),hash(fs.readFileSync(p))]));
  const old=JSON.parse(fs.readFileSync(path.join(source,'prepared.json')));
  const temp=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'kcs-bound-proof-')),'copy');copyState(temp);
  const {runLocalStorylineAnalysis}=require('../../lib/storylines/local-analysis-runner');
  const {createModelProvider}=require('../../lib/storylines/phase1a-model-provider');
  const profile=JSON.parse(fs.readFileSync(path.join(source,'profile.json')));let next=null;
  const result=await runLocalStorylineAnalysis({directory:temp,extractionProfile:profile,extractionPromptVersion:'1.3.0',maxModelCalls:1,
    provider:createModelProvider({provider:'offline-kcs-continuation',model:'no-live-calls',complete:async request=>{
      assert.equal(request.sequence_index,11,'Saved response must not be requested again');
      assert(Buffer.byteLength(JSON.stringify(request))<=profile.limits.max_extraction_request_bytes);
      next={sequence_index:request.sequence_index,request_digest:request.request_digest,bytes:Buffer.byteLength(JSON.stringify(request))};
      throw Error('OFFLINE_STOP_AT_FIRST_NEW_REQUEST');
    }})});
  assert(next);assert.equal(result.completed_source_units,11);assert.equal(result.failure.message,'OFFLINE_STOP_AT_FIRST_NEW_REQUEST');
  copyState(destination);
  const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime,{mode:0o700});
  for(const n of ['lib','scripts'])fs.cpSync(path.join(root,n),path.join(runtime,n),{recursive:true,errorOnExist:true,force:false});
  fs.symlinkSync(fs.realpathSync(path.join(root,'node_modules')),path.join(runtime,'node_modules'),'dir');
  const dependencies=Object.fromEntries(['lib','scripts'].flatMap(n=>files(path.join(runtime,n))).sort().map(p=>[path.relative(runtime,p),hash(fs.readFileSync(p))]));
  save(path.join(destination,'prepared.json'),{schema:'released-pilot-first-pass/1',key:'kcs-bound-continuation',settings:old.settings,
    source:path.join(source,'local-source-bundle.json'),source_sha256:old.source_sha256,source_units:183,
    binary:old.binary,binary_sha256:old.binary_sha256,dependencies,profile_sha256:old.profile_sha256,
    prompt:'1.3.0',maximum_calls_per_batch:4,retries:0,human_acceptance:false,production_changes:false});
  for(const [p,h]of Object.entries(before))assert.equal(hash(fs.readFileSync(path.join(source,p))),h);
  save(path.join(destination,'continuation-proof.json'),{schema:'kcs-bound-continuation/1',source,original_files:before,
    copied_state_files:Object.fromEntries(['analysis','cli-responses'].flatMap(n=>files(path.join(destination,n))).map(p=>[path.relative(destination,p),hash(fs.readFileSync(p))])),
    offline_result:result,next_request:next,live_calls:0,original_unchanged:true,prompt_unchanged:true,profile_unchanged:true,
    change:'Measure revised prompt size before reducing context; enforce final request bound before provider invocation.',offline_copy:temp});
  console.log(JSON.stringify({destination,completed_after_offline_recovery:11,next,live_calls:0}));
}
if(require.main===module)prepare().catch(e=>{console.error(e.stack);process.exitCode=1;});
module.exports={prepare};
