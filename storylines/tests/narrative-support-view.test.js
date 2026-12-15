'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assertNarrativeSupportView}=require('../lib/client/narrative-support-view');
const id=(prefix,char='a')=>prefix+':'+char.repeat(64);
function fixture(){
  const ref={occurrence_id:id('occurrence'),revision_id:id('reviewed-revision'),evidence_span_ids:[id('evidence-span')]};
  return {schema:'storylines-narrative-support-view/1.0.0',storyline_release_id:id('storyline-release'),
    narrative_revision_id:id('narrative-revision'),is_current_head:true,source_scope:'SUPPLIED_ELIGIBLE_FACTS_ONLY',
    assessments:[{assessment_id:id('narrative-support-assessment'),reviewed_at:'2026-10-19T00:00:00.000Z',
      outcome:'SUPPORTED_WITHIN_ELIGIBLE_INPUT',assertion_checks:[{assertion_id:id('narrative-assertion'),
        outcome:'SUPPORTED',explanation:'Synthetic validator fixture only.',references:[ref]}],
      fact_coverage:[{...structuredClone(ref),outcome:'COVERED',assertion_ids:[id('narrative-assertion')],
        explanation:'Synthetic validator fixture only.'}]}]};
}
const check=view=>assertNarrativeSupportView(view,view);
test('accepts internally consistent views without changing them',()=>{
  const v=fixture(),before=structuredClone(v);assert.equal(check(v),v);assert.deepEqual(v,before);
  const empty=fixture();empty.assessments=[];assert.doesNotThrow(()=>check(empty));
  for(const outcome of ['UNCERTAIN','OMITTED','NOT_MATERIAL_TO_SUMMARY']){
    const v=fixture(),r=v.assessments[0];r.fact_coverage[0].outcome=outcome;r.fact_coverage[0].assertion_ids=[];
    r.outcome=outcome==='OMITTED'?'ISSUES_FOUND':outcome==='UNCERTAIN'?'UNCERTAIN':'SUPPORTED_WITHIN_ELIGIBLE_INPUT';
    assert.doesNotThrow(()=>check(v));
  }
});
test('refuses optimistic or inconsistent aggregate outcomes',()=>{
  for(const mutate of [
    r=>{r.assertion_checks[0].outcome='UNSUPPORTED';r.fact_coverage[0].outcome='OMITTED';r.fact_coverage[0].assertion_ids=[];},
    r=>{r.fact_coverage[0].outcome='UNCERTAIN';},
    r=>{r.outcome='ISSUES_FOUND';},
    r=>{r.outcome='UNCERTAIN';}
  ]){const v=fixture();mutate(v.assessments[0]);assert.throws(()=>check(v),/NARRATIVE_SUPPORT_VIEW_INVALID/);}
});
test('requires nonempty unique references and evidence and unique coverage assertion IDs',()=>{
  for(const mutate of [
    r=>{r.assertion_checks[0].references=[];},
    r=>{r.assertion_checks[0].references.push(structuredClone(r.assertion_checks[0].references[0]));},
    r=>{r.assertion_checks[0].references[0].evidence_span_ids=[];},
    r=>{r.assertion_checks[0].references[0].evidence_span_ids.push(id('evidence-span'));},
    r=>{r.fact_coverage[0].evidence_span_ids=[];},
    r=>{r.fact_coverage[0].evidence_span_ids.push(id('evidence-span'));},
    r=>{r.fact_coverage[0].assertion_ids.push(id('narrative-assertion'));},
    r=>{r.assertion_checks[0]=null;}
  ]){const v=fixture();mutate(v.assessments[0]);assert.throws(()=>check(v),/NARRATIVE_SUPPORT_VIEW_INVALID/);}
});
test('covered facts require the exact referenced fact revision and supported assertion',()=>{
  for(const mutate of [
    r=>{r.fact_coverage[0].assertion_ids=[];},
    r=>{r.fact_coverage[0].assertion_ids=[id('narrative-assertion','b')];},
    r=>{r.fact_coverage[0].revision_id=id('reviewed-revision','b');},
    r=>{r.fact_coverage[0].occurrence_id=id('occurrence','b');},
    r=>{r.assertion_checks[0].outcome='UNCERTAIN';r.outcome='UNCERTAIN';},
    r=>{r.assertion_checks[0].outcome='UNSUPPORTED';r.outcome='ISSUES_FOUND';},
    r=>{r.fact_coverage[0].outcome='OMITTED';r.outcome='ISSUES_FOUND';},
    r=>{r.fact_coverage[0].outcome='NOT_MATERIAL_TO_SUMMARY';}
  ]){const v=fixture();mutate(v.assessments[0]);assert.throws(()=>check(v),/NARRATIVE_SUPPORT_VIEW_INVALID/);}
});
