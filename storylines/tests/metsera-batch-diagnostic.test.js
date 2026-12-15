'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {batchRequest,validateBatchOutput}=require('../scripts/experiments/run-metsera-batch-diagnostic.cjs');
const directory=path.join(__dirname,'../.extract-runs/extraction-diagnostic-20260913-explicit-evidence');
const available=fs.existsSync(path.join(directory,'september-8-proposals.group-2.result.json'));

test('joint window request contains exact source groups but no invented prior results or baseline facts',
  {skip:!available},()=>{
    const experiment=JSON.parse(fs.readFileSync(path.join(directory,'inputs.json')));
    const request=batchRequest(experiment,'september-8-proposals');
    assert.equal(request.groups.length,3);
    assert.deepEqual(request.groups.map(group=>group.source_units.map(unit=>unit.sequence_index)),[[45],[46,47],[48,49]]);
    assert.deepEqual(request.groups.map(group=>group.available_earlier_source_evidence.length),[0,1,3]);
    assert.doesNotMatch(JSON.stringify(request),/BASELINE|baseline_snapshot_id|completed_structural_groups|semantic_coverage/);
    assert.deepEqual(request.extraction_profile,experiment.extraction_profile);
    assert.match(request.instructions,/lookahead/);
  });

test('joint output uses unchanged group normalisation and refuses missing, reordered or invalid final groups',
  {skip:!available},()=>{
    const experiment=JSON.parse(fs.readFileSync(path.join(directory,'inputs.json')));
    for(const window of experiment.windows) {
      const output={group_outputs:window.section_manifest.structural_groups.map((group,index)=>({
        structural_group_id:group.structural_group_id,
        output:JSON.parse(fs.readFileSync(path.join(directory,`${window.id}.group-${index}.result.json`))).output
      }))};
      const before=JSON.stringify(output);
      assert.equal(validateBatchOutput(experiment,window.id,output).length,output.group_outputs.length);
      assert.equal(JSON.stringify(output),before);
      assert.throws(()=>validateBatchOutput(experiment,window.id,{group_outputs:output.group_outputs.slice(1)}),/OUTPUT_INVALID/);
      assert.throws(()=>validateBatchOutput(experiment,window.id,{group_outputs:[...output.group_outputs].reverse()}),/GROUP_ORDER_INVALID/);
      const bad=structuredClone(output);bad.group_outputs.at(-1).output.member_coverage=[];
      assert.throws(()=>validateBatchOutput(experiment,window.id,bad),/COVERAGE_INVALID/);
    }
  });
