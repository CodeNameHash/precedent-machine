'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {rebindDraftCorrectionEvents}=require('../lib/server/draft-correction-event-rebind');
test('event correction refuses an unbound original replay',()=>{
  assert.throws(()=>rebindDraftCorrectionEvents({original_replay:{replay_id:'wrong'},expected_replay_id:'expected'}));
});
test('actual Taleo reclassification changes only the Jan13 member and resets membership checks',async t=>{
  const root=path.resolve(__dirname,'../.extract-runs'),directory=path.join(root,'taleo-status-selected-draft-20261019');
  if(!fs.existsSync(path.join(directory,'application.json')))return t.skip('Private selected correction unavailable');
  const read=file=>JSON.parse(fs.readFileSync(file)),config=read(path.join(directory,'config.json'));
  const selections=read(path.join(directory,'selections.json'));
  const prepared=await require('../scripts/experiments/prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({
    product_directory:config.product_directory,selected_audit:config.selected_audit,selections,source_review_ids:[config.expected_review_id]});
  const context=require('../lib/server/draft-correction-selection').createDraftCorrectionContext({
    base_input:prepared.base_input,selections,source_review_ids:[config.expected_review_id]});
  const basis=read(path.join(root,'taleo-grouping-prepared-20261019-v2/basis.json'));
  const replay=read(path.join(root,'taleo-selected-ownership-replay-20261019/replay.json')),before=structuredClone(replay);
  const input={original_fact_account:basis.fact_account,original_source_account:basis.source_account,
    original_replay:replay,expected_replay_id:replay.replay_id,fact_account:prepared.application.fact_account,draft_correction_input:context};
  const result=rebindDraftCorrectionEvents(input);
  const limitInput={snapshot:prepared.base_input.snapshot,fact_account:prepared.application.fact_account,
    source_units:prepared.bundle.bundle.source_units.map((row,index)=>({...row,index})),canonical_bytes:prepared.base_input.canonical_bytes};
  const buildLimits=require('../lib/server/combined-reference-limitations').buildCombinedReferenceLimitations;
  assert.throws(()=>buildLimits(limitInput),/RECORD_BINDING_INVALID/);
  const limits=buildLimits({...limitInput,draft_correction_input:context});
  assert.equal(limits.items.length+limits.unbound_items.length,prepared.base_input.snapshot.unresolved_references.filter(row=>row.state==='UNRESOLVED').length);
  assert(limits.items.every(row=>row.state==='RECORDED_UNRESOLVED_REQUIRES_SOURCE_CHECK'));
  assert.throws(()=>buildLimits({...limitInput,draft_correction_input:{}}));
  assert.equal(result.event_account.events.length,61);assert.equal(result.changed_event_ids.length,1);
  assert.equal(result.changed_event_ids[0],'occurrence:e030e7f5d0e2445ead5b135afff14ea982bbf7271692ee34cf539ccb875aa572');
  assert.deepEqual(replay,before);assert.equal(result.fact_acceptance,false);
  assert(result.event_account.events.every(row=>row.membership_checks.model.state==='NOT_CHECKED'));
  const event=result.event_account.events.find(row=>row.event_id===result.changed_event_ids[0]);
  assert(event.members.some(row=>row.record_ref.record_id.startsWith('draft-correction-record:')));
  assert(!event.members.some(row=>row.record_ref.concept_id==='adviser.advice'));
  assert.throws(()=>rebindDraftCorrectionEvents({...input,expected_replay_id:'stale'}));
  assert.throws(()=>rebindDraftCorrectionEvents({...input,draft_correction_input:{}}));
});
