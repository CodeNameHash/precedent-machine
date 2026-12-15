'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {prepare}=require('../scripts/experiments/prepare-narrative-support-review.cjs');
const {recordNarrativeSupportReview}=require('../lib/storylines/narrative-support-review');
const {appendEditedNarrativeRevision,assertOrdinaryNarrativeState}=require('../lib/storylines/ordinary-narrative-revision');
const {readNarrativeSupportAssessments,appendNarrativeSupportAssessment}=require('../lib/storylines/narrative-support-assessment-store');
const {createNarrativeSupportAssessmentRuntime}=require('../lib/server/narrative-support-assessment-runtime');
const {createFilePhase1BStore}=require('../lib/storylines/phase1b-store');
function fixture(){
  const {state,request}=prepare();
  const response={request_digest:request.request_digest,provider:'synthetic-test-only',model:'not-a-model-call',
    parameters:{synthetic:true},usage:{input_tokens:0,output_tokens:0,cost_usd:0},output:{
      assertion_checks:request.assertions.map(a=>({assertion_id:a.assertion_id,outcome:'UNCERTAIN',
        explanation:'Synthetic uncertainty for persistence testing only.',references:a.references})),
      fact_coverage:request.narrative_input.facts.map(f=>({occurrence_id:f.occurrence_id,revision_id:f.revision_id,
        outcome:'UNCERTAIN',assertion_ids:[],evidence_span_ids:f.evidence_span_ids,
        explanation:'No real support review has run.'}))}};
  return {state,storyline_release_id:request.storyline_release_id,narrative_revision_id:request.narrative_revision_id,
    assessment:recordNarrativeSupportReview({state,request,response,reviewed_at:'2026-10-19T00:00:00.000Z'})};
}
function edit(state,id){
  const parent=state.narrative_revisions[id];
  return appendEditedNarrativeRevision(state,{request_id:'11111111-1111-4111-8111-111111111111',
    expected_narrative_head_id:id,parent_narrative_revision_id:id,
    assertions:parent.assertions.map(a=>({text:a.text,references:a.references})),
    actor_id:'test-reviewer',recorded_at:'2026-10-19T01:00:00.000Z'});
}
test('separate append-only collection replays without promoting or changing narrative data',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f=fixture(),before=structuredClone(f.state),saved=appendNarrativeSupportAssessment(f);
  assert.equal(saved.assessment.outcome,'UNCERTAIN');assert.equal(saved.replayed,false);
  assert.deepEqual(f.state,before);
  const {narrative_support_assessments,...unchanged}=saved.state;
  assert.deepEqual(unchanged,before);assert.equal(Object.keys(narrative_support_assessments).length,1);
  assert.doesNotThrow(()=>assertOrdinaryNarrativeState(saved.state));
  assert.equal(appendNarrativeSupportAssessment({...f,state:saved.state}).replayed,true);
  const read=readNarrativeSupportAssessments({...f,state:saved.state});
  assert.deepEqual(Object.keys(read).sort(),['assessments','is_current_head','narrative_revision_id','source_scope','storyline_release_id']);
  assert.equal(read.is_current_head,true);read.assessments[0].outcome='altered';
  assert.equal(readNarrativeSupportAssessments({...f,state:saved.state}).assessments[0].outcome,'UNCERTAIN');
});
test('actual edit transition preserves historic checks but the successor never inherits them',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f=fixture(),saved=appendNarrativeSupportAssessment(f),next=edit(saved.state,f.narrative_revision_id);
  assert.deepEqual(next.state.narrative_support_assessments,saved.state.narrative_support_assessments);
  const old=readNarrativeSupportAssessments({...f,state:next.state});
  assert.equal(old.is_current_head,false);assert.equal(old.assessments.length,1);
  const current=readNarrativeSupportAssessments({...f,state:next.state,narrative_revision_id:next.revision.narrative_revision_id});
  assert.equal(current.is_current_head,true);assert.deepEqual(current.assessments,[]);
  const withoutCheck=edit(f.state,f.narrative_revision_id);
  assert.throws(()=>appendNarrativeSupportAssessment({...f,state:withoutCheck.state}),/STALE_HEAD/);
  assert.equal(appendNarrativeSupportAssessment({...f,state:next.state}).replayed,true);
});
test('refuses changed records, wrong release, absent revision and malformed collection',(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f=fixture(),saved=appendNarrativeSupportAssessment(f);
  const tampered=structuredClone(saved.state);
  tampered.narrative_support_assessments[f.assessment.assessment_id].outcome='SUPPORTED_WITHIN_ELIGIBLE_INPUT';
  assert.throws(()=>readNarrativeSupportAssessments({...f,state:tampered}),/ASSESSMENT_MISMATCH/);
  assert.throws(()=>appendNarrativeSupportAssessment({...f,storyline_release_id:'wrong'}),/RELEASE_MISMATCH/);
  assert.throws(()=>readNarrativeSupportAssessments({...f,narrative_revision_id:'missing'}),/REVISION_MISMATCH/);
  assert.throws(()=>readNarrativeSupportAssessments({...f,state:{...f.state,narrative_support_assessments:[]}}),/STATE_INVALID/);
});
test('existing file store persists assessment through restart and ordinary edit with no migration',async t=>{
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f=fixture(),directory=fs.mkdtempSync(path.join(os.tmpdir(),'narrative-assessment-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const store=createFilePhase1BStore({directory,analysisSnapshots:[f.state.analysis_snapshot]});
  await store.compareAndSwap(f.state.analysis_snapshot.analysis_snapshot_id,0,f.state);
  const runtime=createNarrativeSupportAssessmentRuntime({store,reviewer:{reviewer_id:'test-reviewer'}});
  const result=await runtime.save(f.storyline_release_id,f.assessment);assert.equal(result.replayed,false);
  const reopened=createFilePhase1BStore({directory});
  const second=createNarrativeSupportAssessmentRuntime({store:reopened,reviewer:{reviewer_id:'test-reviewer'}});
  assert.equal((await second.read(f.storyline_release_id,f.narrative_revision_id)).assessments.length,1);
  assert.equal((await second.save(f.storyline_release_id,f.assessment)).replayed,true);
  const entry=await reopened.readByStorylineReleaseId(f.storyline_release_id),next=edit(entry.state,f.narrative_revision_id);
  await reopened.compareAndSwap(entry.analysis_snapshot_id,entry.version,next.state);
  assert.deepEqual((await second.read(f.storyline_release_id,next.revision.narrative_revision_id)).assessments,[]);
  assert.equal((await second.read(f.storyline_release_id,f.narrative_revision_id)).is_current_head,false);
});
test('runtime propagates stale-store refusal and never reports an unsaved check',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f=fixture();let writes=0;
  const runtime=createNarrativeSupportAssessmentRuntime({reviewer:{reviewer_id:'test-reviewer'},store:{
    async readByStorylineReleaseId(){return{analysis_snapshot_id:f.state.analysis_snapshot.analysis_snapshot_id,version:2,state:f.state};},
    async compareAndSwap(){writes++;throw new Error('PHASE1B_STORE_STALE_VERSION');}}});
  await assert.rejects(runtime.save(f.storyline_release_id,f.assessment),/STALE_VERSION/);
  assert.equal(writes,1);assert.deepEqual((await runtime.read(f.storyline_release_id,f.narrative_revision_id)).assessments,[]);
});
test('save retains the selected assessment while storage is loading',async(t)=>{
  if (skipWithoutLocalRun(t, '.extract-runs/phase1c-preview-parent-v9.json')) return;
  const f=fixture();let finish,stored;
  f.assessment=structuredClone(f.assessment);
  const runtime=createNarrativeSupportAssessmentRuntime({reviewer:{reviewer_id:'test-reviewer'},store:{
    readByStorylineReleaseId(){return new Promise(resolve=>{finish=resolve;});},
    async compareAndSwap(snapshot,version,state){stored=state;}}});
  const expected=structuredClone(f.assessment);
  const pending=runtime.save(f.storyline_release_id,f.assessment);
  f.assessment.outcome='SUPPORTED_WITHIN_ELIGIBLE_INPUT';
  finish({analysis_snapshot_id:f.state.analysis_snapshot.analysis_snapshot_id,version:2,state:f.state});
  const result=await pending;
  assert.deepEqual(result.assessment,expected);
  assert.deepEqual(stored.narrative_support_assessments[expected.assessment_id],expected);
});
