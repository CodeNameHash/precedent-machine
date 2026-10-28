'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {extendDraftCorrectionEvents}=require('../lib/server/extend-draft-correction-events');
const root=path.resolve(__dirname,'..'),selected=path.join(root,'.extract-runs/tiffany-null-audit-selected-source-20261019');
test('Tiffany exact typed members extend two meetings while two opinions remain explicitly unassigned',{
 skip:!fs.existsSync(path.join(selected,'application.json'))},async()=>{
 const read=file=>JSON.parse(fs.readFileSync(file)),q=read(path.join(root,'.extract-runs/tiffany-reading-queue-20261019/queue-inputs.json'));
 const original=read(path.join(root,'.extract-runs/tiffany-grouping-prepared-20261019-v2/basis.json'));
 const application=read(path.join(selected,'application.json'));
 const loaded=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext({
  fact_account:application.fact_account,source_account:application.source_account,correction_selection_directory:selected});
 const prior=read(path.resolve(root,q.preparation_file)),opinions=application.fact_account.records.filter(r=>r.draft_correction_lineage&&r.record_ref.concept_id==='adviser.opinion').map(r=>r.record_ref.record_id);
 const input={original_fact_account:original.fact_account,original_source_account:original.source_account,
  original_preparation:prior,expected_preparation_id:prior.preparation_id,original_draft_correction_input:null,
  fact_account:application.fact_account,draft_correction_input:loaded.basis.draft_correction_input,
  legacy_material_meeting_members:true,deferred_record_ids:opinions};
 const result=extendDraftCorrectionEvents(input);
 assert.equal(result.event_account.events.length,192);assert.equal(result.changed_event_ids.length,2);
 assert.deepEqual(result.deferred_record_ids,opinions);
 for(const id of opinions)assert(result.event_account.unassigned_fact_refs.some(r=>r.record_id===id));
 const added=result.event_account.events.flatMap(e=>e.members).filter(m=>m.record_ref.record_id.startsWith('draft-correction-record:'));
 assert.equal(added.length,3);assert.equal(result.provider_calls,0);
 assert.throws(()=>extendDraftCorrectionEvents({...input,legacy_material_meeting_members:false}));
 assert.throws(()=>extendDraftCorrectionEvents({...input,deferred_record_ids:[]}));
 assert.throws(()=>extendDraftCorrectionEvents({...input,deferred_record_ids:[...opinions,'foreign']}));
});
