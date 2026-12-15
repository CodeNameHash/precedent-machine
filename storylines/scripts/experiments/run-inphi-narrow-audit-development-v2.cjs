'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs/inphi-narrow-audit-development-20261018-v3');
const sha=b=>createHash('sha256').update(b).digest('hex');
function verify(dir=directory,expectedFrozenSha){
  const frozenBytes=fs.readFileSync(path.join(dir,'frozen.json'));
  if(expectedFrozenSha!==undefined)assert.equal(sha(frozenBytes),expectedFrozenSha,'Frozen preparation identity changed');
  const frozen=JSON.parse(frozenBytes);
  assert.equal(frozen.schema,'inphi-narrow-audit-development/2');assert.equal(frozen.maximum_calls,1);assert.equal(frozen.retries,0);
  for(const[file,hash]of Object.entries(frozen.files))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'Frozen dependency changed: '+file);
  for(const[file,hash]of Object.entries(frozen.packet_files))assert.equal(sha(fs.readFileSync(path.join(dir,file))),hash,'Frozen packet changed: '+file);
  const request=JSON.parse(fs.readFileSync(path.join(dir,'request.json'))),execution=JSON.parse(fs.readFileSync(path.join(dir,'execution.json')));
  const expected=JSON.parse(fs.readFileSync(path.join(dir,'expected.json')));
  assert.deepEqual(request.target_candidate_ids,expected.target_candidate_ids);
  assert.deepEqual(request.candidates.map(row=>row.candidate_id),expected.target_candidate_ids);
  assert.deepEqual(request.source_units.map(row=>row.source_unit_id),expected.source_unit_ids);
  assert.equal(request.request_digest,modelRequestDigest(request));assert.equal(request.candidates.length,8);
  assert.equal(execution.maximum_calls,1);assert.equal(execution.retries,0);
  const provider=createCodexCliModelProvider({...execution.settings,transport:async()=>{throw Error('VERIFY_HAS_NO_TRANSPORT');}});
  assert.deepEqual(provider.describeRequestIdentity(request),execution.provider_identity);
  assert(execution.transport_configuration.includes('request_max_retries=0,stream_max_retries=0,supports_websockets=false'));
  return {request,execution};
}
async function main(){
  assert.equal(process.argv[2],'--run-max-one');assert.equal(process.argv[3],'--frozen-sha');
  const expectedFrozenSha=process.argv[4];assert.match(expectedFrozenSha||'',/^[a-f0-9]{64}$/);
  const {request,execution}=verify(directory,expectedFrozenSha);
  const dest=path.join(directory,'execution');fs.mkdirSync(dest,{mode:0o700});
  const write=(file,value)=>fs.writeFileSync(path.join(dest,file),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  write('reservation.json',{request_digest:request.request_digest,maximum_calls:1,retries:0,held_run_resume:false,
    frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json')))});
  const native=createCodexCliTransport(),provider=createCodexCliModelProvider({...execution.settings,
    journal:createFileCodexCliResponseJournal({directory:path.join(dest,'journal')}),transport:async input=>{
      const args=[...input.args],position=args.indexOf('project_doc_max_bytes=0');assert(position>0);
      args.splice(position-1,0,'-c','model_provider="storylines_single_attempt"','-c',execution.transport_configuration);
      write('transport.json',{args,prompt_sha256:sha(input.stdin),prompt_bytes:Buffer.byteLength(input.stdin)});
      return native({...input,args});}});
  assert.deepEqual(provider.describeRequestIdentity(request),execution.provider_identity);
  const start=Date.now();let result;
  try{const response=await provider.complete(request);write('response.json',response);result={transport:'RETURNED',usage:response.usage,source_review:'PENDING'};}
  catch(error){result={transport:'FAILED',failure:error.message,source_review:'NOT_COMPLETED'};}
  assert(provider.liveCallCount<=1);verify(directory,expectedFrozenSha);
  write('result.json',{...result,calls:provider.liveCallCount,elapsed_ms:Date.now()-start,retries:0,acceptance:false,publication:false,qualification:false});
  console.log(JSON.stringify(result));
}
module.exports={verify};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
