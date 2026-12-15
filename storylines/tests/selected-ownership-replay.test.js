'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {replaySelectedOwnership}=require('../lib/server/selected-ownership-replay');
const {prepareFromSelectedReplay}=require('../scripts/experiments/prepare-reviewed-grouping-reading.cjs');
test('selected reading branch rejects absent replay and invented chains without provider calls',()=>{
  for(const selected_replay of [null,{}, {schema:'legacy-preparation'}])
    assert.throws(()=>prepareFromSelectedReplay({selected_replay}),/SELECTED_REPLAY_REQUIRED/);
  assert.throws(()=>prepareFromSelectedReplay({selected_replay:{schema:'verified-selected-ownership-replay/1'},packets:[]}),/PACKETS_REQUIRED/);
});
test('ownership replay requires a complete verified packet chain',()=>{
  for(const packets of [null,[],[{}]])assert.throws(()=>replaySelectedOwnership({packets}),/SELECTED_OWNERSHIP_REPLAY/);
});
const base=path.resolve(__dirname,'../.extract-runs/taleo-grouping-prepared-20261019-v2');
test('actual replay retains original packets, all selected facts, holds and semantic claims',{
  skip:!fs.existsSync(path.join(base,'completion-review.json'))
},async()=>{
  const read=file=>JSON.parse(fs.readFileSync(file));
  const receipt=read(path.join(base,'completion-review.json'));
  const verify=require('../scripts/experiments/run-metsera-grouping-packet.cjs').verifyFreeze;
  const retained=[];
  const packets=receipt.packets.map(row=>{
    const dir=path.resolve(__dirname,'..',row.directory),v=verify(dir,{require_current_code:false});
    for(const name of ['decoded-output.json','source-review.json','reviewed-preparation.json','failure.json']){
      const file=path.join(dir,name);if(fs.existsSync(file))retained.push([file,fs.readFileSync(file)]);
    }
    return {packet_input:v.packet_input,request:v.request,
      validation:read(path.join(dir,fs.existsSync(path.join(dir,'converted-validation.json'))?'converted-validation.json':'validation.json')),
      source_review:read(path.join(dir,'source-review.json'))};
  });
  const before=structuredClone(packets),result=replaySelectedOwnership({packets});
  assert.equal(result.attachments.length,55);
  assert.equal(result.event_account.events.length,61);
  assert.equal(result.held_record_refs.length,1);
  assert.equal(result.unresolved.length,1);
  assert.match(result.unresolved[0].record_id,/66269606/);
  assert.equal(result.provider_calls,0);assert.equal(result.fact_acceptance,false);
  assert.equal(result.changed_fact_values,0);assert.equal(result.changed_original_outputs,0);
  const final=read(path.resolve(__dirname,'..',receipt.packets.at(-1).directory,'reviewed-preparation.json'));
  for(const old of final.event_draft.events){
    const current=result.event_draft.events.find(row=>row.anchor.record_ref.record_id===old.anchor.record_ref.record_id);
    assert.deepEqual(current.anchor,old.anchor);assert.deepEqual(current.context,old.context);
    assert.deepEqual(current.claims,old.claims);
    for(const member of old.members)assert(current.members.some(row=>JSON.stringify(row)===JSON.stringify(member)));
  }
  const members=result.event_account.events.flatMap(row=>row.members.map(member=>member.record_ref.record_id));
  assert.equal(new Set(members).size,members.length);
  for(const proof of result.attachments){
    const event=result.event_account.events.find(row=>row.anchor.record_ref.record_id===proof.owner_record_id);
    assert.equal(event.membership_checks.model.state,'NOT_CHECKED');
  }
  assert.deepEqual(packets,before);
  for(const [file,bytes]of retained)assert.deepEqual(fs.readFileSync(file),bytes);
  assert.throws(()=>replaySelectedOwnership({packets:packets.slice(1)}),/CHAIN_INVALID/);
  assert.throws(()=>replaySelectedOwnership({packets:packets.slice(0,-1)}),/POPULATION_INCOMPLETE/);
  const source=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.resolve(__dirname,'../.extract-runs/taleo-reconciliation-only-20261019')});
  const input={packets,selected_replay:result,canonical_bytes:source.readCanonicalBytes(),source_units:source.bundle.source_units};
  const prepared=prepareFromSelectedReplay(input);
  assert.equal(prepared.batches.coverage.prepared_event_count,61);
  assert.equal(prepared.selected_bid_reference_policy,'VERIFIED_SELECTED_REVISED_BID_V1');
  assert.equal(prepared.coverage.held_record_refs.length,1);
  assert.equal(prepared.coverage.unresolved.length,1);
  assert.equal(prepared.provider_calls,0);
  assert.equal(prepared.full_coverage_acceptance,'NOT_ESTABLISHED');
  const product=path.resolve(__dirname,'../.extract-runs/taleo-reconciliation-only-20261019');
  const snapshot=read(path.join(base,'basis.json')).snapshot;
  const reader=require('../lib/server/storyline-read-scope').createSavedStorylineReadScopeReader({directory:product,
    reviewStore:{readByStorylineReleaseId:async()=>null},pinnedSnapshot:{analysis_run_id:snapshot.analysis_run_id,
      analysis_snapshot_id:snapshot.analysis_snapshot_id}});
  const scope=packets[0].packet_input.fact_account.source_binding.read_scope;
  const read_scope=await reader.read(scope);
  const source_audit_input={directory:product,selectedAudit:read(path.resolve(__dirname,'../.extract-runs/taleo-candidate-review-20261019-v3/selected-audit-descriptor.json')),
    fact_inputs:{snapshot,read_scope,ordered_background_directory:product,evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0})}};
  const held=prepareFromSelectedReplay({...input,source_audit_input});
  assert.equal(held.batches.coverage.prepared_event_count,60);
  assert.equal(held.held_events.length,1);
  assert.match(held.held_events[0].affected_record_refs[0].record_id,/e15b79/);
  assert(held.held_events[0].original_event.members.length>0);
  assert.equal(held.source_audit_handoff.model_assessments.length,1);
  assert.notEqual(held.fact_account.account_id,result.fact_account_id);
  assert.equal(held.fact_account.records.length,153);
  assert.deepEqual(held.fact_account.records.map(row=>row.record.value),packets[0].packet_input.fact_account.records.map(row=>row.record.value));
  const originalHeld=result.event_draft.events.find(event=>event.members.some(member=>
    member.record_ref.record_id===held.held_events[0].affected_record_refs[0].record_id));
  assert.deepEqual(held.held_events[0].original_event,originalHeld);
  assert.equal(held.held_events[0].state,'REVIEW_REQUIRED');
  assert.equal(held.batches.requests.reduce((count,request)=>count+request.event_ids.length,0),60);
  assert.equal(held.fact_acceptance,false);
  assert.equal(held.human_review_state,'NOT_REVIEWED');
  assert.equal(held.source_comparison,'NOT_RUN');
  for(const change of [copy=>{copy.event_account.selected_bid_reference_policy=null;},copy=>{copy.attachments.pop();},copy=>{copy.event_draft.events[0].claims.push({text:'Invented claim'});}]){
    const copy=structuredClone(result);change(copy);
    assert.throws(()=>prepareFromSelectedReplay({...input,selected_replay:copy}),/SELECTED_REPLAY_CHANGED/);
  }
});
