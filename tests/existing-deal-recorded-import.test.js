'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {prepareExistingDealImport}=require('../scripts/experiments/import-existing-deal-extraction.cjs');
const {importRecordedGroupAnalysis}=require('../lib/storylines/recorded-group-analysis');
const {createMemoryPhase1AStore}=require('../lib/storylines/phase1a-store');
const {contentId}=require('../lib/storylines/phase0-analysis');
const directory='.extract-runs/secureworks-combined-reuse-20261017-v2';
const available=fs.existsSync(directory+'/source-118-120.result.json');
let fixture;
function prepared() {
  if(!fixture){
    const input=JSON.parse(fs.readFileSync(directory+'/inputs.json'));
    fixture=prepareExistingDealImport({input,sourceDirectory:'.extract-runs/secureworks-continuation-root-SQAgpu',
      calls:input.windows.map((row,index)=>({role:row.id,
        directory:index?directory:'.extract-runs/secureworks-combined-reuse-20261017'}))});
  }
  return {...fixture,store:createMemoryPhase1AStore()};
}

test('all fourteen real calls import without changing original legacy source or model outputs',{skip:!available},()=>{
  const p=prepared(),original=JSON.stringify(p.source_bundle);
  const result=importRecordedGroupAnalysis(p),snapshot=p.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.candidates.length,296);
  assert.equal(snapshot.source_units.length,121);
  assert.equal(p.store.getRun(result.analysis_run_id).source_bundle_id,p.source_bundle.bundle_id);
  assert.equal(JSON.stringify(p.source_bundle),original);
  const models=p.store.listModelRuns(result.analysis_run_id);
  assert.equal(models.length,14);
  assert.deepEqual(models.map(row=>row.response),p.recorded_calls.map(row=>row.response));
  assert(snapshot.candidates.every(row=>row.review_state==='PROPOSED'));
  assert.equal(snapshot.source_scope.selected_ranges.length,1);
  assert.equal(snapshot.source_scope.selected_ranges[0].scope_role,'BACKGROUND');
});

test('legacy source cannot be relabelled or shortened even with a recomputed bundle ID',{skip:!available},async t=>{
  for(const [name,change] of [
    ['fabricated identity',b=>{b.ordered_section.section_id='background-section:fabricated';}],
    ['missing heading proof',b=>{delete b.ordered_section.structural_provenance;}],
    ['changed heading',b=>{b.ordered_section.structural_provenance.start_heading.label='Other section';}],
    ['changed bounds',b=>{b.ordered_section.end_byte--;}],
    ['missing unit',b=>{b.source_units.pop();b.ordered_section.source_unit_ids.pop();}],
    ['reordered units',b=>{b.ordered_section.source_unit_ids.reverse();}]
  ])await t.test(name,()=>{
    const p=prepared();p.source_bundle=structuredClone(p.source_bundle);change(p.source_bundle);
    const {bundle_id,...body}=p.source_bundle;
    p.source_bundle.bundle_id=contentId('local-source-bundle',body);
    assert.throws(()=>importRecordedGroupAnalysis(p),/SOURCE_BUNDLE_INVALID/);
    assert.equal(p.store.listRuns().length,0);
  });
});

test('derived manifest cannot add a range or omit a legacy source unit',{skip:!available},()=>{
  for(const change of [m=>{m.ranges.push({...m.ranges[0],range_key:'ADVISER_FEES'});},m=>{m.units.pop();}]){
    const p=prepared();p.section_manifest=structuredClone(p.section_manifest);change(p.section_manifest);
    const {section_manifest_id,...body}=p.section_manifest;
    p.section_manifest.section_manifest_id=contentId('ordered-section-manifest',body);
    assert.throws(()=>importRecordedGroupAnalysis(p),/BACKGROUND_SELECTION_INVALID/);
    assert.equal(p.store.listRuns().length,0);
  }
});
