'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {prepareDiagnostic,groupRequest,validateGroupOutput}=require('../scripts/experiments/prepare-metsera-extraction-diagnostic.cjs');
const {existsSync}=require('node:fs');
const sourceAvailable=existsSync(require('node:path').join(__dirname,
  '../.extract-runs/output-method-pilot-20260913/inputs.json'));

test('prepared recorded diagnostic keeps exact groups, baseline ownership and prior-only source',
  {skip:!sourceAvailable},()=>{
    const experiment=prepareDiagnostic();
    experiment.windows[0].baseline[0].candidate.value.__sentinel='BASELINE_MUST_NOT_ENTER_PROMPT';
    const before=JSON.stringify(experiment);
    assert.equal(experiment.execution_authority,'NOT_GRANTED');
    assert.equal(experiment.runtime_ready,false);
    assert.equal(experiment.extraction_profile.version,'2.1.0');
    assert.deepEqual(experiment.windows.map(window=>window.baseline.length),[9,2]);
    const observed=[];
    for(const window of experiment.windows) {
      const prior=[];
      for(let index=0;index<window.section_manifest.structural_groups.length;index++) {
        const request=groupRequest(experiment,window.id,index,prior);
        assert.equal(request.prior_context.candidates.length,0);
        assert.equal(Object.hasOwn(request,'baseline'),false);
        assert.equal(JSON.stringify(request).includes('current_leaf_revision_ids'),false);
        assert.equal(JSON.stringify(request).includes('BASELINE_MUST_NOT_ENTER_PROMPT'),false);
        assert(request.prior_context.completed_structural_groups.every(group=>group.semantic_coverage==='PARTIAL'));
        observed.push(request.prior_context.source_units.map(unit=>unit.sequence_index));
        const output={candidates:[],unresolved_references:[],member_coverage:request.source_units.map(unit=>({
          source_unit_id:unit.source_unit_id,state:'PARTIAL',concept_ids:[]
        }))};
        const normalized=validateGroupOutput(experiment,window.id,index,prior,output);
        assert.equal(normalized.runtime_ready,false);
        assert.throws(()=>validateGroupOutput(experiment,window.id,index,prior,{...output,member_coverage:[]}),/COVERAGE_INVALID/);
        prior.push(output);
      }
      assert.throws(()=>groupRequest(experiment,window.id,1,[]),/PRIOR_RESULTS/);
      assert.throws(()=>groupRequest(experiment,window.id,-1,[]),/GROUP_UNKNOWN/);
    }
    assert.deepEqual(observed,[[],[45],[45,46,47],[],[63]]);
    assert.equal(JSON.stringify(experiment),before);
  });

test('corrupt prior output cannot become a completed group or source context',{skip:!sourceAvailable},()=>{
  const experiment=prepareDiagnostic();
  const window=experiment.windows[0];
  assert.throws(()=>groupRequest(experiment,window.id,1,[{candidates:[],unresolved_references:[],member_coverage:[]}]),/COVERAGE_INVALID/);
});
