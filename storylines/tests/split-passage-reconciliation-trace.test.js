'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {buildReconciliationBatches}=require('../lib/storylines/phase1a-section-context');
const limits={max_reconciliation_batch_items:8,max_reconciliation_batch_bytes:65536};

test('section reconciliation does not manufacture a continuation task from prose',()=>{
  const manifest={section_manifest_id:'fixture-section',units:[
    {source_unit_id:'first',text:'retention programme and'},
    {source_unit_id:'second',text:'severance arrangements.'}
  ]};
  assert.deepEqual(buildReconciliationBatches({manifest,unresolvedReferences:[],overflowRecords:[],limits}),[]);
  const pending={unresolved_reference_id:'pending-continuation',source_unit_id:'first',
    reference_text:'The supplied sentence is incomplete.',state:'UNRESOLVED'};
  const batches=buildReconciliationBatches({manifest,unresolvedReferences:[pending],overflowRecords:[],limits});
  assert.equal(batches.length,1);
  assert.deepEqual(batches[0].items,[{...pending,kind:'unresolved_reference'}]);
});

const root=path.resolve(__dirname,'..');
const snapshotFile=path.join(root,'.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json');
const basisFile=path.join(root,'.extract-runs/kcs-private-preview-20261019/basis.json');
test('saved KCS continuation remains explicitly held before reading, not falsely repaired by reconciliation',{
  skip:![snapshotFile,basisFile].every(file=>fs.existsSync(file))
},()=>{
  const snapshot=JSON.parse(fs.readFileSync(snapshotFile)),basis=JSON.parse(fs.readFileSync(basisFile));
  const first=snapshot.source_units[61],second=snapshot.source_units[62];
  assert(first.text.endsWith('retention program and'));
  assert(second.text.startsWith('severance arrangements.'));
  assert.equal(second.start_byte-first.end_byte,22);
  const refs=[first,second].map(unit=>snapshot.section_manifest.unit_provenance.find(row=>row.source_unit_id===unit.source_unit_id).paragraph_ref);
  assert.notEqual(refs[0].paragraph_id,refs[1].paragraph_id);
  assert(refs.every(ref=>ref.fragment_count===1));
  for(const prefix of ['60ff74a6','3a988f7f']){
    const original=snapshot.candidates.find(row=>row.candidate_id.startsWith('candidate:'+prefix));
    const field=prefix==='60ff74a6'?'disclosed_position':'disclosed_substance';
    assert.match(original.value[field],/truncated/);
    const revisions=snapshot.revisions.filter(row=>row.candidate_id===original.candidate_id);
    assert(revisions.length);
    for(const revision of revisions){
      assert.equal(revision.proposed_value[field],original.value[field]);
      assert(!revision.proposed_value[field].includes('severance arrangements'));
    }
    const selected=basis.fact_account.records.find(row=>row.record_ref.record_id===original.candidate_id);
    assert.equal(selected.checks.model.state,'UNRESOLVED');
    assert.match(selected.checks.model.assessment_id,/^combined-source-audit-hold:/);
    assert(!basis.event_account.events.some(event=>event.members.some(row=>row.record_ref.record_id===original.candidate_id)));
  }
});
