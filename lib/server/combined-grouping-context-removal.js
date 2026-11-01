'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const clone=value=>structuredClone(value);
const seal=(kind,body,key)=>({...body,[key]:contentId(kind,body)});
function exact(value,keys) { assert(value&&typeof value==='object'&&!Array.isArray(value));assert.deepEqual(Object.keys(value).sort(),keys.sort()); }
function checked(value,key,kind) { const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'Context removal binding changed');return body; }

function applyReviewedGroupingContextRemoval({fact_account:facts,source_account:source,
  prior_preparation:prior,prior_preparation_sha256:priorHash,prior_outcomes:outcomes,review}) {
  checked(prior,'preparation_id','combined-reviewed-grouping-packet-preparation');
  const body=checked(review,'review_id','combined-grouping-context-removal-review');
  exact(body,['schema','fact_account_id','prior_preparation_id','prior_preparation_sha256',
    'reviewer_kind','human_review','fact_acceptance','changes']);
  assert.equal(body.schema,'combined-grouping-context-removal-review/1');
  assert.equal(body.fact_account_id,facts.account_id);
  assert.equal(body.prior_preparation_id,prior.preparation_id);
  assert.match(priorHash,/^[a-f0-9]{64}$/);
  assert.equal(body.prior_preparation_sha256,priorHash,'Context removal parent hash changed');
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');
  assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
  assert(Array.isArray(body.changes)&&body.changes.length,'Empty context removal');
  assert(Array.isArray(outcomes)&&new Set(outcomes.map(row=>row.record_ref.record_id)).size===outcomes.length);
  const build=(draft,assessments)=>createCombinedEventAccount({fact_account:facts,source_account:source,
    event_draft:draft,membership_links:prior.membership_links,assessments,meeting_anchors:prior.meeting_anchors});
  assert.deepEqual(build(prior.event_draft,prior.assessments),prior.event_account,'Original preparation changed');
  const draft=clone(prior.event_draft),affected=new Set(),removed=new Set(),history=[];
  for(const change of body.changes) {
    exact(change,['event_anchor','context','prior_outcome','state','rationale','evidence']);
    assert.equal(change.state,'SUPPORTED');
    assert(typeof change.rationale==='string'&&change.rationale.trim()&&change.rationale.length<=4000);
    const id=change.context.record_id,old=outcomes.find(row=>row.record_ref.record_id===id);
    assert(old,'Context outcome missing');assert.deepEqual(old,change.prior_outcome,'Context outcome changed');
    assert(old.review_state!=='SUPPORTED'||old.disposition==='UNRESOLVED','Only held context can be removed');
    assert.deepEqual(old.record_ref,change.context,'Context revision changed');
    assert(!prior.event_account.events.some(event=>event.members.some(row=>row.record_ref.record_id===id)),
      'Owned record cannot be removed');
    const event=draft.events.find(row=>row.anchor.record_ref.record_id===change.event_anchor.record_id);
    assert(event,'Context owner missing');assert.deepEqual(event.anchor.record_ref,change.event_anchor,'Owner revision changed');
    assert.equal(event.claims.length,0,'Authored claims require separate source review');
    const matches=event.context.filter(row=>row.record_ref.record_id===id);
    assert.equal(matches.length,1,'Context display missing or repeated');
    assert.deepEqual(matches[0].record_ref,change.context);
    const key=change.event_anchor.record_id+'\0'+id;
    assert(!removed.has(key),'Repeated context removal');removed.add(key);
    assert(Array.isArray(change.evidence)&&change.evidence.length>=2,'Both context endpoints require evidence');
    const seen=new Set(),endpoints=new Set();
    for(const quote of change.evidence) {
      exact(quote,['record_id','evidence_span_id','source_unit_id','quotation']);
      const selection=quote.record_id===id?matches[0]:quote.record_id===change.event_anchor.record_id?event.anchor:null;
      assert(selection&&selection.evidence_span_ids.includes(quote.evidence_span_id),'Evidence outside context endpoints');
      const span=facts.evidence_catalog.find(row=>row.evidence_span_id===quote.evidence_span_id);
      assert(span&&span.source_unit_id===quote.source_unit_id&&span.quotation===quote.quotation,'Changed context evidence');
      const evidenceKey=quote.record_id+'\0'+quote.evidence_span_id;
      assert(!seen.has(evidenceKey),'Repeated context evidence');seen.add(evidenceKey);endpoints.add(quote.record_id);
    }
    assert.equal(endpoints.size,2,'Both context endpoints require evidence');
    event.context=event.context.filter(row=>row.record_ref.record_id!==id);
    affected.add(change.event_anchor.occurrence_id);
    history.push({event_anchor:clone(change.event_anchor),removed_context:clone(matches[0]),prior_outcome:clone(old)});
  }
  const oldMemberships=new Set(prior.event_account.events.filter(row=>affected.has(row.event_id)).map(row=>row.membership_id));
  const provisional=build(draft,prior.assessments.filter(row=>!oldMemberships.has(row.target_id)));
  const replacements=new Map(prior.event_account.events.filter(row=>affected.has(row.event_id)).map(row=>
    [row.membership_id,provisional.events.find(next=>next.event_id===row.event_id).membership_id]));
  const assessments=prior.assessments.map(row=>({...clone(row),target_id:replacements.get(row.target_id)||row.target_id}));
  const account=build(draft,assessments);
  assert.equal(account.events.length,prior.event_account.events.length,'Context removal changed event count');
  for(const event of account.events) {
    const old=prior.event_account.events.find(row=>row.event_id===event.event_id);assert(old);
    if(!affected.has(event.event_id))assert.deepEqual(event,old,'Unrelated event changed');
    else {assert.deepEqual(event.anchor,old.anchor);assert.deepEqual(event.members,old.members);
      assert.deepEqual(event.claims,old.claims);assert.deepEqual(event.context,old.context.filter(row=>
        !removed.has(old.anchor.record_ref.record_id+'\0'+row.record_ref.record_id)));}
  }
  const {preparation_id,...priorBody}=prior;
  const preparation=seal('combined-reviewed-grouping-packet-preparation',{...clone(priorBody),event_draft:draft,
    event_account:account,assessments,context_removal:{prior_preparation_id:preparation_id,
      prior_preparation_sha256:priorHash,review_id:review.review_id}},'preparation_id');
  const receipt=seal('combined-grouping-context-removal',{schema:'combined-grouping-context-removal/1',
    prior_preparation_id:preparation_id,prior_preparation_sha256:priorHash,preparation_id:preparation.preparation_id,
    review_id:review.review_id,history,selected_fact_mutations:0,ownership_mutations:0,outcome_mutations:0,
    provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false},'amendment_id');
  return {preparation,outcomes:clone(outcomes),receipt};
}
module.exports={applyReviewedGroupingContextRemoval};
