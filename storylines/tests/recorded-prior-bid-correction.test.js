'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCompletedModelRunRecord}=require('../lib/storylines/phase1a-analysis');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {parseCodexJsonLines}=require('../lib/storylines/codex-cli-model-provider');
const {encodeCombinedModelReferences}=require('../lib/server/combined-model-reference-codec');
const {convertRecordedGroupingPacket}=require('../lib/server/combined-event-grouping-packet');
const api=require('../lib/storylines/recorded-reference-correction');
const directory=path.resolve(__dirname,'../.extract-runs/secureworks-grouping-20261017/packets/combined-event-grouping-request:29ad818fc86dc88837a5a9bf765348f22ec6897c2d4ddaf773a5794989b60871');
const present=fs.existsSync(path.join(directory,'parsed.json'));
const hash=value=>createHash('sha256').update(value).digest('hex');
function fixture(){
  const bytes=name=>fs.readFileSync(path.join(directory,name)),read=name=>JSON.parse(bytes(name));
  const frozen=read('frozen.json'),reservation=read('reservation.json'),transport=read('transport.json');
  for(const name of ['request.json','model-request.json','reference-binding.json','fact-account.json','selection-snapshot.json','selection-parent_snapshot.json'])assert.equal(hash(bytes(name)),frozen.file_hashes[name]);
  assert.equal(transport.exitCode,0);
  assert.equal(reservation.frozen_sha256,hash(bytes('frozen.json')));
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:bytes('final.txt').toString(),nativeFinalRequired:true});
  assert.deepEqual(parsed,read('parsed.json'));
  const request=read('request.json'),current=read('selection-snapshot.json'),base=read('selection-parent_snapshot.json');
  const converted=convertRecordedGroupingPacket(parsed.output,{request,...encodeCombinedModelReferences(request)});
  const resolution=converted.output.reference_resolutions.find(row=>row.unresolved_reference_id.startsWith('unresolved-reference:a37334f8'));
  const resolution_id=contentId('combined-proposed-reference-resolution',{request_id:request.request_id,row:resolution});
  const source_review={resolution_id,unresolved_reference_id:resolution.unresolved_reference_id,state:'SUPPORTED_PROPOSAL_NOT_SELECTED',
    evidence:resolution.evidence,reference_list_complete:true,selected_value_unchanged:true,
    rationale:'Sources 81 and 83 identify the October 11 differential offer and October 14 further revised offer. Link only the prior proposal; preserve the mixed price direction and all other fields.'};
  const model=createCompletedModelRunRecord({analysis_run_id:current.analysis_run_id,purpose:'recorded-source-grouping-reference-proposal',
    request:read('model-request.json'),response:{provider:'codex-cli',model:frozen.settings.model,
      parameters:{reasoning_effort:frozen.settings.reasoning,recorded_import:true,actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',
        original_request_sha256:hash(bytes('model-request.json')),original_final_sha256:hash(bytes('final.txt')),original_raw_output:true},
      output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
    prompt_template_digest:contentId('recorded-grouping-prompt',request.instructions),extraction_profile_version:current.extraction_profile.version,
    source_unit_digest:contentId('recorded-grouping-source',request.source_units),started_at_ms:Date.parse(reservation.started_at),
    completed_at_ms:Date.parse(reservation.started_at)+transport.elapsed_ms});
  const facts=read('fact-account.json');
  const provenance={schema:'recorded-grouping-reference-correction-proof/2',request,reference_binding:read('reference-binding.json'),
    raw_output:parsed.output,resolution_id,source_review,source_review_artifact_sha256:hash(JSON.stringify(source_review)),
    parent_fact_account_id:facts.account_id,parent_analysis_snapshot_id:current.analysis_snapshot_id,human_review:'NOT_REVIEWED',fact_acceptance:false};
  const store=createFilePhase1AStore({directory:path.resolve(__dirname,'../.extract-runs/combined-product-secureworks-20261017/analysis'),readOnly:true});
  return {base_snapshot:base,current_snapshot:current,fact_account:facts,recorded_model_run:model,provenance,
    recorded_model_runs:store.listModelRuns(current.analysis_run_id).filter(row=>current.model_runs.some(saved=>saved.model_run_id===row.model_run_id))};
}
test('recorded prior-bid correction changes only the null reference and preserves mixed consideration',{skip:!present},()=>{
  const input=fixture(),before=structuredClone(input),result=api.appendRecordedReferenceCorrection(input);
  assert.deepEqual(input,before);
  const prior=input.current_snapshot.revisions.find(row=>row.revision_id===result.revision.prior_revision_id);
  assert.equal(result.correction.field,'prior_bid_reference');
  assert.equal(result.correction.expected_value,null);
  assert.equal(result.correction.replacement_value.candidate_id,'candidate:030fb32bdc1beba521d491b672157f4005bf5076a9b9e00122f8abb14b623c69');
  assert.deepEqual(result.revision.proposed_value,{...prior.proposed_value,prior_bid_reference:result.correction.replacement_value});
  assert.equal(result.revision.proposed_value.change_type,'MIXED');
  assert.deepEqual(result.snapshot.unresolved_references,input.current_snapshot.unresolved_references);
  assert.equal(result.state,'PREPARED_NOT_SELECTED');
  assert.equal(result.provider_calls,0);
  assert(api.verifyRecordedReferenceCorrectionModelRun(result.snapshot,result.correction,input.recorded_model_run));
});
test('scalar prior-bid proof refuses changed output, field, quotation and review',{skip:!present},()=>{
  const input=fixture(),result=api.appendRecordedReferenceCorrection(input);
  for(const mutate of [
    c=>{c.field='revised_bid_reference';},
    c=>{c.expected_value={kind:'CANDIDATE'};},
    c=>{c.reference_resolution_provenance.source_review.reference_list_complete=false;},
    c=>{c.reference_resolution_provenance.source_review.evidence[0].quotation+=' invented';},
    c=>{c.reference_resolution_provenance.raw_output.reference_resolutions.at(-1).proposed_target_record_refs=[];}
  ]){const changed=structuredClone(result.correction);mutate(changed);assert.throws(()=>api.assertRecordedReferenceCorrection(changed,result.snapshot));}
});
test('recorded correction batch preserves single-result identity and refuses duplicate candidates',{skip:!present},()=>{
  const {recorded_model_run,provenance,...input}=fixture(),proposal={recorded_model_run,provenance};
  const single=api.appendRecordedReferenceCorrection({...input,...proposal});
  const batch=api.appendRecordedReferenceCorrections({...input,proposals:[proposal]});
  assert.deepEqual(batch.snapshot,single.snapshot);
  assert.deepEqual(batch.corrections,[single.correction]);
  assert.deepEqual(batch.recorded_model_runs,[recorded_model_run]);
  assert.throws(()=>api.appendRecordedReferenceCorrections({...input,proposals:[proposal,proposal]}),/BATCH_CANDIDATE_DUPLICATE/);
  assert.throws(()=>api.appendRecordedReferenceCorrections({...input,proposals:[]}),/BATCH_EMPTY/);
  assert.throws(()=>api.appendRecordedReferenceCorrections({...input,proposals:[{...proposal,current_snapshot:input.current_snapshot}]}),/BATCH_PROPOSAL_INVALID/);
});
test('a revised offer cannot also be its own prior offer',{skip:!present},()=>{
  const input=fixture(),result=api.appendRecordedReferenceCorrection(input),correction=structuredClone(result.correction);
  const provenance=correction.reference_resolution_provenance,request=provenance.request;
  const converted=convertRecordedGroupingPacket(provenance.raw_output,{request,...encodeCombinedModelReferences(request)});
  const row=converted.output.reference_resolutions.find(row=>row.unresolved_reference_id===provenance.source_review.unresolved_reference_id);
  const target=request.records.find(record=>record.record_ref.record_id===row.selected_value.revised_bid_reference.candidate_id);
  const evidence=request.evidence.find(quote=>target.evidence_span_ids.includes(quote.evidence_span_id));
  row.proposed_target_record_refs=[target.record_ref];
  row.evidence=[...row.evidence.filter(quote=>quote.record_id===row.owner_record_ref.record_id),
    {record_id:target.record_ref.record_id,evidence_span_id:evidence.evidence_span_id,source_unit_id:evidence.source_unit_id,quotation:evidence.quotation}];
  provenance.raw_output=converted.output;
  provenance.resolution_id=contentId('combined-proposed-reference-resolution',{request_id:request.request_id,row});
  provenance.source_review.resolution_id=provenance.resolution_id;provenance.source_review.evidence=structuredClone(row.evidence);
  convertRecordedGroupingPacket(provenance.raw_output,{request,...encodeCombinedModelReferences(request)});
  assert.throws(()=>api.assertRecordedReferenceCorrection(correction,result.snapshot),/SCALAR_TARGET_INVALID/);
});
test('three recorded prior-bid links share a checked successor without changing other values',{
  skip:!fs.existsSync(path.resolve(__dirname,'../.extract-runs/secureworks-prior-bid-resolution-20261018/parsed.json'))
},()=>{
  const result=require('../scripts/experiments/prepare-secureworks-prior-bid-corrections.cjs').prepare();
  assert.equal(result.corrections.length,3);
  assert.equal(result.recorded_model_runs.length,2);
  assert.equal(result.proposed_selections.length,6);
  const original=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.extract-runs/secureworks-grouping-20261017/basis.json')));
  const expected=new Map([['c7c7f1df','030fb32b'],['21b19ead','234f52b0'],['549a75ae','64dc4d6f']]);
  for(const correction of result.corrections){
    const prefix=correction.candidate_id.slice(10,18);
    assert(correction.replacement_value.candidate_id.startsWith('candidate:'+expected.get(prefix)));
    const prior=result.snapshot.revisions.find(row=>row.revision_id===correction.prior_revision_id);
    const next=result.revisions.find(row=>row.candidate_id===correction.candidate_id);
    assert.deepEqual(next.proposed_value,{...prior.proposed_value,prior_bid_reference:correction.replacement_value});
    const selected=original.fact_account.records.find(row=>row.record_ref.record_id===correction.candidate_id);
    assert(selected.selected_evidence_span_ids.every(id=>next.evidence_span_ids.includes(id)));
  }
  assert.equal(result.selected,false);
  assert.equal(result.provider_calls,0);
});
