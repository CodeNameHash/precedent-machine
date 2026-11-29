'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../lib/server/combined-event-account');
const {applyReviewedGroupingContextRemoval:apply}=require('../lib/server/combined-grouping-context-removal');
const id=(kind,n)=>kind+':'+n.toString(16).padStart(64,'0');
const clone=x=>structuredClone(x);
function seal(value,key,kind){delete value[key];value[key]=contentId(kind,value);return value;}
function fixture() {
  const records=['negotiation.event','contact.event','process.signing'].map((concept,i)=>{
    const ref={occurrence_id:id('occurrence',i+1),concept_id:concept,record_kind:'DRAFT_PROPOSAL',
      record_id:id('candidate',i+1),selected_revision_id:id('revision',i+1)};
    return {record_ref:ref,record:{...ref,value:{event_date:i===1?null:'2008-11-11',
      relative_time:i===1?'the following week':null},evidence_span_ids:[id('evidence-span',i+1)],later_revisions:[]},
      selected_evidence_span_ids:[id('evidence-span',i+1)],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
  });
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',scope_kind:'ANALYSIS_RUN',
    read_scope:{analysis_run_id:id('analysis-run',1)},analysis_snapshot_id:id('analysis-snapshot',1),record_count:3,
    occurrence_count:3,uncertain_occurrences:[],dated_occurrences:records.map(row=>({occurrence_id:row.record_ref.occurrence_id,
      timing:{state:'EXACT_DATE',sort_key:'2008-11-11'},records:[row.record]}))};
  const fact_account=seal({schema:'storylines-combined-fact-account/1.0.0',
    source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:source_account.analysis_snapshot_id},
    records,held_records:[],coverage:{source_examination:'NOT_ESTABLISHED'},evidence_catalog:records.map((row,i)=>({
      evidence_span_id:id('evidence-span',i+1),source_unit_id:id('source-unit',i+1),quotation:['They discussed price.','They agreed to meet the following week.','Signing followed the meeting.'][i]}))},'account_id','combined-fact-account');
  const ref=i=>({record_ref:clone(records[i].record_ref),evidence_span_ids:clone(records[i].selected_evidence_span_ids)});
  const event_draft={fact_account_id:fact_account.account_id,events:[{anchor:ref(0),members:[],context:[ref(1)],claims:[]}]};
  const event_account=createCombinedEventAccount({fact_account,source_account,event_draft});
  const prior_preparation=seal({event_account,event_draft,membership_links:[],assessments:[],meeting_anchors:null,
    unassigned_record_ids:[records[1].record_ref.record_id,records[2].record_ref.record_id]},'preparation_id','combined-reviewed-grouping-packet-preparation');
  const prior_outcomes=records.map((row,i)=>({record_ref:clone(row.record_ref),disposition:i===0?'SEPARATE':'UNRESOLVED',
    owner_record_id:null,decision_id:id('decision',i+1),review_id:id('review',1),review_state:i===0?'SUPPORTED':'UNRESOLVED',
    context_anchor_record_ids:i===1?[records[0].record_ref.record_id]:[],reason:i===2?'Signing date not stated':'Earlier review',withheld_reason:null}));
  const quote=i=>({record_id:records[i].record_ref.record_id,...fact_account.evidence_catalog[i]});
  const review=seal({schema:'combined-grouping-context-removal-review/1',fact_account_id:fact_account.account_id,
    prior_preparation_id:prior_preparation.preparation_id,prior_preparation_sha256:'b'.repeat(64),reviewer_kind:'AGENT_SOURCE_REVIEW',
    human_review:'NOT_REVIEWED',fact_acceptance:false,changes:[{event_anchor:clone(records[0].record_ref),context:clone(records[1].record_ref),
      prior_outcome:clone(prior_outcomes[1]),state:'SUPPORTED',rationale:'Remove inherited display of the held future meeting without changing its hold.',evidence:[quote(0),quote(1)]}]},
    'review_id','combined-grouping-context-removal-review');
  return {fact_account,source_account,prior_preparation,prior_preparation_sha256:'b'.repeat(64),prior_outcomes,review};
}
test('removes only the held context and preserves every outcome, selected fact and independent signing hold',()=>{
  const f=fixture(),before=JSON.stringify(f),result=apply(f);
  assert.equal(JSON.stringify(f),before);assert.equal(result.preparation.event_account.events.length,1);
  assert.deepEqual(result.preparation.event_account.events[0].context,[]);
  assert.deepEqual(result.preparation.event_account.events[0].members,f.prior_preparation.event_account.events[0].members);
  assert.deepEqual(result.outcomes,f.prior_outcomes);assert.equal(result.outcomes[2].reason,'Signing date not stated');
  assert.equal(result.receipt.ownership_mutations,0);assert.equal(result.receipt.selected_fact_mutations,0);
  assert.equal(result.receipt.outcome_mutations,0);assert.equal(result.receipt.provider_calls,0);
  assert.equal(result.receipt.fact_acceptance,false);assert.equal(result.receipt.human_review,'NOT_REVIEWED');
});
test('stale parent, evidence, revision and outcome are refused even with a newly sealed review',()=>{
  for(const mutate of [
    f=>f.prior_preparation_sha256='c'.repeat(64),
    f=>f.review.changes[0].context.selected_revision_id=id('revision',9),
    f=>f.review.changes[0].event_anchor.selected_revision_id=id('revision',9),
    f=>f.review.changes[0].evidence[0].quotation+=' invented',
    f=>f.review.changes[0].prior_outcome.reason='different',
    f=>f.review.changes[0].evidence.pop(),
    f=>f.review.changes.push(clone(f.review.changes[0])),
    f=>f.review.human_review='APPROVED',
    f=>f.review.fact_acceptance=true,
    f=>{f.prior_outcomes[1].review_state='SUPPORTED';f.prior_outcomes[1].disposition='CONTEXT';f.review.changes[0].prior_outcome=clone(f.prior_outcomes[1]);},
    f=>{f.prior_preparation.event_draft.events[0].members.push(clone(f.prior_preparation.event_draft.events[0].context[0]));},
  ]) {const f=fixture();mutate(f);seal(f.review,'review_id','combined-grouping-context-removal-review');assert.throws(()=>apply(f));}
});
test('existing membership hold survives a changed membership identity',()=>{
  const f=fixture(),p=f.prior_preparation;
  p.assessments=[{target_id:p.event_account.events[0].membership_id,state:'UNRESOLVED',assessment_id:'independent-membership-hold'}];
  p.event_account=createCombinedEventAccount({fact_account:f.fact_account,source_account:f.source_account,
    event_draft:p.event_draft,assessments:p.assessments});
  seal(p,'preparation_id','combined-reviewed-grouping-packet-preparation');
  f.review.prior_preparation_id=p.preparation_id;seal(f.review,'review_id','combined-grouping-context-removal-review');
  const result=apply(f);assert.equal(result.preparation.event_account.events[0].membership_checks.model.state,'UNRESOLVED');
  assert.equal(result.preparation.event_account.events[0].membership_checks.model.assessment_id,'independent-membership-hold');
});
