'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),parentDirectory=path.join(root,'.extract-runs/qts-checked-response-development-20261019');
const directory=path.join(root,'.extract-runs/qts-two-source-omission-20261019');
const read=f=>JSON.parse(fs.readFileSync(f)),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const save=(name,v)=>require('./run-metsera-output-pilot.cjs').saveExclusive(path.join(directory,name),v);
function modules(){const loc=read(path.join(parentDirectory,'runtime-location.json')),base=path.join(loc.runtime,'lib/storylines');
  const parent=require(path.join(loc.runtime,loc.driver));const frozen=parent.verify();
  assert.equal(sha(fs.readFileSync(path.join(parentDirectory,'frozen.json'))),loc.frozen_sha256);
  return {frozen,parent,loc,audit:require(path.join(base,'phase1c-candidate-source-audit')),
    runner:require(path.join(base,'phase1c-candidate-source-audit-runner')),format:require(path.join(base,'phase1c-candidate-source-audit-format')),
    provider:require(path.join(base,'codex-cli-model-provider')),journal:require(path.join(base,'codex-cli-response-journal')),
    digest:require(path.join(base,'phase1a-model-provider')).modelRequestDigest,contentId:require(path.join(base,'phase0-analysis')).contentId};}
function build(){const m=modules(),saved=read(path.join(parentDirectory,'saved-output-validation.json')),snapshot=saved.snapshot;
  assert.equal(saved.provider_calls,0);assert.equal(snapshot.candidates.length,14);
  const profile=m.audit.PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const size=batch=>m.runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile,batch});
  const batches=m.audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:[],profile,rendered_prompt_byte_count:size});
  const ids=read(path.join(parentDirectory,'input.json')).ordered_section.source_unit_ids;
  assert.deepEqual(batches.flatMap(b=>b.omission_target_source_unit_ids).sort(),[...ids].sort());
  assert(batches.every(b=>b.source_units.every(u=>ids.includes(u.source_unit_id))));
  assert.deepEqual([...new Set(batches.flatMap(b=>b.omission_existing_candidate_inventory.map(c=>c.candidate_id)))].sort(),snapshot.candidates.map(c=>c.candidate_id).sort());
  return {m,snapshot,profile,packets:batches.map(batch=>{
    const request={purpose:'candidate-source-audit',contract_version:profile.contract_version,source_audit_profile:profile,
      prompt:m.runner.SOURCE_AUDIT_PROMPT,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
      base_analysis_snapshot_digest:m.contentId('candidate-source-audit-base-snapshot',snapshot),target_scope:profile.target_scope,...batch};
    request.request_digest=m.digest(request);return {batch,request,rendered_bytes:size(batch)};
  })};}
function prepare(){assert(!fs.existsSync(directory),'OMISSION_DESTINATION_EXISTS');const built=build();
  fs.mkdirSync(directory,{mode:0o700});const packets=built.packets.map((p,i)=>{const file=`packet-${i}.json`;save(file,p);
    return {file,sha256:sha(fs.readFileSync(path.join(directory,file))),rendered_bytes:p.rendered_bytes,target_ids:p.batch.omission_target_source_unit_ids};});
  const parentFiles=['frozen.json','runtime-location.json','input.json','sources.json','stage-0-request.json','stage-1-request.json',
    'stage-0-response.json','stage-1-response.json','saved-output-validation.json'];
  save('frozen.json',{schema:'qts-two-source-omission/1',scope:'Two-source development diagnostic only, not complete Background',
    parent_files:Object.fromEntries(parentFiles.map(f=>[f,sha(fs.readFileSync(path.join(parentDirectory,f)))])),
    driver_sha256:sha(fs.readFileSync(__filename)),settings:built.m.frozen.settings,binary:built.m.frozen.binary,
    packets,maximum_calls:packets.length,retries:0,original_snapshot_status:built.snapshot.status,reconciliation_not_run:true,
    candidate_audit_not_run:true,acceptance:false,qualification:false,publication:false});
  return {directory,packets:packets.length,frozen_sha256:sha(fs.readFileSync(path.join(directory,'frozen.json'))),rendered_bytes:packets.map(p=>p.rendered_bytes),provider_calls:0};}
function verify(expected){assert.equal(sha(fs.readFileSync(path.join(directory,'frozen.json'))),expected);const f=read(path.join(directory,'frozen.json'));
  assert.equal(sha(fs.readFileSync(__filename)),f.driver_sha256);const m=modules();assert.deepEqual(m.frozen.settings,f.settings);assert.equal(m.frozen.binary,f.binary);
  for(const [file,hash]of Object.entries(f.parent_files))assert.equal(sha(fs.readFileSync(path.join(parentDirectory,file))),hash);
  for(const p of f.packets)assert.equal(sha(fs.readFileSync(path.join(directory,p.file))),p.sha256);
  const rebuilt=build().packets;assert.equal(rebuilt.length,f.packets.length);f.packets.forEach((p,i)=>assert.deepEqual(read(path.join(directory,p.file)),rebuilt[i]));return {f,m};}
async function execute(expected){const {f,m}=verify(expected),p=f.packets.find(p=>!fs.existsSync(path.join(directory,p.file+'.result.json')));
  assert(p,'OMISSION_CALL_CAP_REACHED');for(const old of f.packets){const result=path.join(directory,old.file+'.result.json');if(fs.existsSync(result))assert.equal(read(result).status,'VALIDATED');}
  const {batch,request}=read(path.join(directory,p.file));save(p.file+'.reservation.json',{frozen_sha256:expected,request_digest:request.request_digest,maximum_calls:1});
  const native=m.provider.createCodexCliTransport();let calls=0;
  const provider=m.provider.createCodexCliModelProvider({...f.settings,binaryPath:f.binary,
    journal:m.journal.createFileCodexCliResponseJournal({directory:path.join(directory,'journal')}),transport:async input=>{
      verify(expected);assert.equal(calls++,0);const final=input.args[input.args.indexOf('--output-last-message')+1];
      const args=require(path.join(m.loc.runtime,'scripts/experiments/run-metsera-output-pilot.cjs')).buildArgs(input.cwd,final);
      assert(args.some(a=>a.includes('request_max_retries=0,stream_max_retries=0')));
      save(p.file+'.invocation.json',{command:input.command,args,stdin_sha256:sha(input.stdin)});return native({...input,args});
    }});
  const started=Date.now();let result;
  try{const response=await provider.complete(request);save(p.file+'.response.json',response);
    const derived=m.format.deriveCandidateSourceAuditOutput({batch,raw_output:response.output,
      output_contract_version:response.parameters?.output_contract_version,output_contract_digest:response.parameters?.output_contract_digest});
    const checked=m.audit.validateCandidateSourceAuditOutput({batch,output:derived.output});
    assert.deepEqual(checked.missing_omission_source_unit_ids,[]);assert.deepEqual(checked.missing_candidate_ids,[]);
    save(p.file+'.checked.json',checked);result={status:'VALIDATED',usage:response.usage};
  }catch(e){result={status:'FAILED',failure:e.message};}
  verify(expected);const receipt={...result,calls,elapsed_ms:Date.now()-started,retries:0,acceptance:false,publication:false};
  save(p.file+'.result.json',receipt);return receipt;}
module.exports={build,prepare,verify,execute,directory};
if(require.main===module)Promise.resolve().then(()=>{const [action,hash]=process.argv.slice(2);
  if(action==='--prepare')return prepare();if(action==='--verify')return verify(hash).f;if(action==='--execute')return execute(hash);
  throw new Error('UNKNOWN_ACTION');}).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.stack);process.exitCode=1;});
