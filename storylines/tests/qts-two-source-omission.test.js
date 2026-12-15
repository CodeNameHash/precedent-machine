const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const available=fs.existsSync(path.join(__dirname,'../.extract-runs/qts-two-source-omission-20261019/frozen.json'));
test('fresh omission packet covers only two exact sources and all fourteen fresh candidates, with no expected hints',{skip:!available},()=>{
  const directory=path.join(__dirname,'../.extract-runs/qts-two-source-omission-20261019');
  const parent=path.join(__dirname,'../.extract-runs/qts-checked-response-development-20261019');
  const read=file=>JSON.parse(fs.readFileSync(file)),sha=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const frozen=read(path.join(directory,'frozen.json'));
  for(const [file,digest]of Object.entries(frozen.parent_files))assert.equal(sha(fs.readFileSync(path.join(parent,file))),digest);
  const original=read(path.join(parent,'frozen.json'));assert.equal(sha(fs.readFileSync(original.binary)),original.binary_sha256);
  for(const packet of frozen.packets)assert.equal(sha(fs.readFileSync(path.join(directory,packet.file))),packet.sha256);
  const saved=read(path.join(parent,'saved-output-validation.json')),snapshot=saved.snapshot;assert.equal(saved.provider_calls,0);
  const audit=require('../lib/storylines/phase1c-candidate-source-audit'),runner=require('../lib/storylines/phase1c-candidate-source-audit-runner');
  const {contentId}=require('../lib/storylines/phase0-analysis'),{modelRequestDigest}=require('../lib/storylines/phase1a-model-provider');
  const profile=audit.PHASE2_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE;
  const size=batch=>runner.candidateSourceAuditRenderedPromptByteCount({analysis_snapshot:snapshot,profile,batch});
  const packets=audit.planCandidateSourceAuditBatches({analysis_snapshot:snapshot,target_candidate_ids:[],profile,rendered_prompt_byte_count:size}).map(batch=>{
    const request={purpose:'candidate-source-audit',contract_version:profile.contract_version,source_audit_profile:profile,
      prompt:runner.SOURCE_AUDIT_PROMPT,base_analysis_snapshot_id:snapshot.analysis_snapshot_id,
      base_analysis_snapshot_digest:contentId('candidate-source-audit-base-snapshot',snapshot),target_scope:profile.target_scope,...batch};
    request.request_digest=modelRequestDigest(request);return {batch,request,rendered_bytes:size(batch)};
  });
  assert.deepEqual(packets,frozen.packets.map(packet=>read(path.join(directory,packet.file))));
  assert.equal(packets.length,1);const p=packets[0];
  assert.equal(p.batch.omission_target_source_unit_ids.length,2);assert.equal(p.batch.source_units.length,2);
  assert.equal(p.batch.omission_existing_candidate_inventory.length,14);assert.equal(snapshot.status,'partial');
  assert.deepEqual(p.batch.target_candidate_ids,[]);assert(p.rendered_bytes<128*1024);
  assert.equal(p.request.extraction_profile,undefined);
  assert.equal(p.request.target_process_profile_binding.version,'2.6.0');
  assert.equal(Object.hasOwn(p.request,'expected'),false);
  for(const unit of p.batch.source_units)assert(snapshot.source_units.some(s=>s.source_unit_id===unit.source_unit_id&&s.text===unit.text));
});
test('saved omission checker result preserves its missed narrative coverage issue without calling it complete',{skip:!fs.existsSync(path.join(__dirname,'../.extract-runs/qts-two-source-omission-20261019/source-review.json'))},()=>{
  const dir=path.join(__dirname,'../.extract-runs/qts-two-source-omission-20261019'),read=n=>JSON.parse(fs.readFileSync(path.join(dir,n)));
  const result=read('packet-0.json.response.json').output,review=read('source-review.json'),packet=read('packet-0.json');
  assert.equal(result.omission_assessments.length,2);assert(result.omission_assessments.every(r=>r.state==='NO_ADDITIONAL_MATERIAL_CANDIDATE_PROPOSED'));
  assert.equal(review.semantic_detection_result,'KNOWN_NARRATIVE_OMISSION_NOT_DETECTED');
  assert(packet.batch.source_units.find(s=>s.source_unit_id===review.source_unit_id).text.includes(review.exact_missing_passage));
  assert.equal(read('packet-0.json.result.json').calls,1);assert.equal(review.acceptance,false);assert.equal(review.qualification,false);
});
