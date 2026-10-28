'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const source=path.join(root,'.extract-runs/kcs-corrected-prefix-replay-20261019-v4');
const destination=path.join(root,'.extract-runs/kcs-corrected-background-instruction13-20261019');
const hash=b=>createHash('sha256').update(b).digest('hex');
function files(p){return fs.readdirSync(p,{withFileTypes:true}).flatMap(e=>{const f=path.join(p,e.name);if(e.isDirectory())return files(f);assert(e.isFile());return[f];});}
function modes(p){const d=fs.statSync(p).isDirectory();fs.chmodSync(p,d?0o700:0o600);if(d)for(const n of fs.readdirSync(p))modes(path.join(p,n));}
function save(p,v){fs.writeFileSync(p,JSON.stringify(v,null,2),{flag:'wx',mode:0o600});}
assert(!fs.existsSync(destination));
const proof=JSON.parse(fs.readFileSync(path.join(source,'replay-proof.json')));
assert.equal(proof.result.completed_source_units,23);assert.equal(proof.result.replayed_calls,23);assert.equal(proof.live_calls,0);
const originalFiles=Object.fromEntries(files(source).map(f=>[path.relative(source,f),hash(fs.readFileSync(f))]));
fs.mkdirSync(destination,{mode:0o700});
for(const n of ['analysis','local-source-bundle.json','profile.json'])fs.cpSync(path.join(source,n),path.join(destination,n),{recursive:true,errorOnExist:true,force:false});
modes(destination);
const runtime=path.join(destination,'runtime');fs.mkdirSync(runtime,{mode:0o700});
for(const n of ['lib','scripts'])fs.cpSync(path.join(root,n),path.join(runtime,n),{recursive:true,errorOnExist:true,force:false});
fs.symlinkSync(fs.realpathSync(path.join(root,'node_modules')),path.join(runtime,'node_modules'),'dir');
const dependencies=Object.fromEntries(['lib','scripts'].flatMap(n=>files(path.join(runtime,n))).sort().map(f=>[path.relative(runtime,f),hash(fs.readFileSync(f))]));
const old=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/kcs-instruction13-bound-continuation-20261019/prepared.json')));
save(path.join(destination,'prepared.json'),{schema:'released-pilot-first-pass/1',key:'kcs-corrected-background',settings:old.settings,
  source:path.join(source,'local-source-bundle.json'),source_sha256:hash(fs.readFileSync(path.join(source,'local-source-bundle.json'))),source_units:99,
  binary:old.binary,binary_sha256:old.binary_sha256,dependencies,profile_sha256:hash(fs.readFileSync(path.join(destination,'profile.json'))),
  prompt:'1.3.0',maximum_calls_per_batch:4,retries:0,human_acceptance:false,production_changes:false});
save(path.join(destination,'continuation-proof.json'),{schema:'kcs-corrected-continuation/1',source,original_files:originalFiles,
  previous_replay_proof_sha256:hash(fs.readFileSync(path.join(source,'replay-proof.json'))),
  first_live_sequence_index:23,original_model_responses:23,derived_replay_records:23,live_provider:'ordinary Codex CLI, no replay ranking override',
  current_profile:'2.1.0',prompt:'1.3.0',provider_calls_during_preparation:0,human_acceptance:false});
for(const [p,h]of Object.entries(originalFiles))assert.equal(hash(fs.readFileSync(path.join(source,p))),h);
require(path.join(runtime,'scripts/experiments/run-released-pilot-first-pass.cjs')).verify(destination);
console.log(JSON.stringify({destination,next_sequence_index:23,total_units:99,provider_calls:0}));
