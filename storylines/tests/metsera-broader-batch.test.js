'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {prepareBroaderBatch,savePreparedInputs,WINDOWS,SOURCE_BUNDLE_SHA256,PROFILE_SHA256,
  INSTRUCTIONS_SHA256}=require('../scripts/experiments/prepare-metsera-broader-batch.cjs');
const {batchRequest}=require('../scripts/experiments/run-metsera-batch-diagnostic.cjs');

const hash=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');

test('preparation reconstructs the three exact saved Background windows and structural groups',()=>{
  const inputs=prepareBroaderBatch();
  assert.equal(inputs.schema,'metsera-broader-batch-inputs/1');
  assert.equal(inputs.source_bundle_sha256,SOURCE_BUNDLE_SHA256);
  assert.equal(inputs.extraction_profile.version,'2.1.0');
  assert.equal(hash(inputs.extraction_profile),PROFILE_SHA256);
  assert.equal(hash(inputs.instructions),INSTRUCTIONS_SHA256);
  assert.equal(inputs.output_contract_digest,'b92475d37587e761d2a859fc4e8175528e56e20e4014d121d8681841e2ff877a');
  assert.equal(inputs.serialization_revision,'explicit-evidence-v2');
  assert.deepEqual(inputs.planned_calls,{batch_extraction:3,total_ceiling:3});
  assert.deepEqual(inputs.windows.map(window=>window.indices),WINDOWS.map(window=>window.indices));

  inputs.windows.forEach((window,index)=>{
    const expected=WINDOWS[index];
    assert.deepEqual([window.source_units[0].start_byte,window.source_units.at(-1).end_byte],expected.range);
    assert.deepEqual(window.source_units.map(unit=>unit.sequence_index),expected.indices);
    assert.deepEqual(window.section_manifest.structural_groups.map(group=>group.structural_group_id),
      expected.structural_group_ids);
    const selectedIds=new Set(window.source_units.map(unit=>unit.source_unit_id));
    assert.deepEqual(window.section_manifest.source_unit_ids,[...selectedIds]);
    for(const unit of window.source_units) {
      assert.equal(createHash('sha256').update(unit.text).digest('hex'),unit.text_sha256);
      assert.equal(unit.end_byte-unit.start_byte,Buffer.byteLength(unit.text));
    }
    for(const group of window.section_manifest.structural_groups)
      assert(group.members.every(member=>selectedIds.has(member.source_unit_id)));
  });
});

test('batch requests preserve the frozen format and contain only the selected source and earlier source evidence',()=>{
  const inputs=prepareBroaderBatch();
  for(const window of inputs.windows) {
    const request=batchRequest(inputs,window.id);
    assert.equal(hash(request.instructions),'204a61f33c14751f4d12294f72b3b3092f09bf732f3da13b9aeb2598dcf58387');
    assert.deepEqual(request.extraction_profile,inputs.extraction_profile);
    assert.deepEqual(request.group_output_contract,inputs.output_contract);
    assert.deepEqual(request.groups.map(group=>group.structural_group.structural_group_id),
      window.section_manifest.structural_groups.map(group=>group.structural_group_id));
    const selectedIds=new Set(window.source_units.map(unit=>unit.source_unit_id));
    const requestIds=new Set(request.groups.flatMap(group=>group.source_units.map(unit=>unit.source_unit_id)));
    assert.deepEqual(requestIds,selectedIds);
    for(const group of request.groups) {
      assert(group.source_units.every(unit=>selectedIds.has(unit.source_unit_id)));
      assert(group.available_earlier_source_evidence.every(evidence=>selectedIds.has(evidence.source_unit_id)));
    }
    const serialised=JSON.stringify(request);
    assert.doesNotMatch(serialised,/baseline_snapshot_id|"baseline"|reading_draft|completed_structural_groups|semantic_coverage/);
    assert.doesNotMatch(serialised,/known omission|known failure|bug fix|regression target/i);
  }
});

test('prepared inputs contain no saved facts, readings or model output',()=>{
  const inputs=prepareBroaderBatch();
  assert.deepEqual(Object.keys(inputs),['schema','execution_authority','accuracy_claim','runtime_ready',
    'source_bundle_sha256','extraction_profile','output_contract','output_contract_digest','instructions','windows',
    'planned_calls','serialization_revision']);
  for(const window of inputs.windows)
    assert.deepEqual(Object.keys(window),['id','indices','source_units','section_manifest']);
  const serialised=JSON.stringify(inputs);
  assert.doesNotMatch(serialised,/baseline_snapshot_id|"baseline"|reading_draft|model_response|accepted_facts/);
});

test('save writes the prepared file once and refuses replacement',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'metsera-broader-batch-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const inputs={schema:'test'};
  const target=savePreparedInputs(inputs,{root});
  assert.deepEqual(JSON.parse(fs.readFileSync(target,'utf8')),inputs);
  assert.equal(fs.statSync(target).mode&0o777,0o600);
  assert.throws(()=>savePreparedInputs(inputs,{root}),error=>error.code==='EEXIST');
});
