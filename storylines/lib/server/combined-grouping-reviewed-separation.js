'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {resolveCombinedFact}=require('./combined-fact-account');
const {createCombinedEventAccount}=require('./combined-event-account');
const {buildCombinedReadingGenerationRequest}=require('./combined-reading-generation');
const {resolveCombinedSemanticFields}=require('./combined-semantic-review');
const clone=value=>structuredClone(value);
function seal(kind,body,key){return {...body,[key]:contentId(kind,body)};}
function checked(value,key,kind){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'Changed binding');return body;}
function exact(value,keys){assert(value&&typeof value==='object'&&!Array.isArray(value));assert.deepEqual(Object.keys(value).sort(),keys.sort(),'Unexpected fields');}

function applyReviewedSeparation({fact_account:facts,source_account:source,source_units,canonical_bytes,
  prior_preparation:prior,prior_preparation_sha256:priorHash,prior_outcomes:outcomes,review,
  reference_limitations=null,semantic_review=null}) {
  checked(prior,'preparation_id','combined-reviewed-grouping-packet-preparation');
  const body=checked(review,'review_id','combined-grouping-separation-review');
  exact(body,['schema','fact_account_id','prior_preparation_id','prior_preparation_sha256',
    'reviewer_kind','human_review','fact_acceptance','changes']);
  assert.equal(body.schema,'combined-grouping-separation-review/1');
  assert.equal(body.fact_account_id,facts.account_id);
  assert.equal(body.prior_preparation_id,prior.preparation_id);
  assert.match(priorHash,/^[a-f0-9]{64}$/);assert.equal(body.prior_preparation_sha256,priorHash);
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');
  assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
  assert(Array.isArray(body.changes)&&body.changes.length,'Empty separation review');
  assert(Array.isArray(outcomes)&&new Set(outcomes.map(row=>row.record_ref.record_id)).size===outcomes.length);
  assert.deepEqual(outcomes.map(row=>row.record_ref.record_id).sort(),facts.records.map(row=>row.record_ref.record_id).sort(),'Incomplete original outcomes');
  const build=draft=>createCombinedEventAccount({fact_account:facts,source_account:source,event_draft:draft,
    membership_links:prior.membership_links,assessments:prior.assessments,meeting_anchors:prior.meeting_anchors});
  assert.deepEqual(build(prior.event_draft),prior.event_account,'Changed original account');
  const draft=clone(prior.event_draft),nextOutcomes=clone(outcomes),history=[],contextAdditions=[],added=new Set();
  const owned=new Set(prior.event_account.events.flatMap(event=>[event.anchor,...event.members].map(row=>row.record_ref.record_id)));
  function select(reference){
    const fact=resolveCombinedFact(facts,{account_id:facts.account_id,record_ref:reference});
    assert.equal(fact.checks.structural.state,'PASS');
    assert(!['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state),'Held fact cannot be separated');
    if(semantic_review){
      const fields=resolveCombinedSemanticFields({fact_account:facts,source_account:source,review:semantic_review,record_ref:reference});
      assert(fields.coded_search_eligible&&!fields.held_fields.length,'Held semantic fields cannot be separated');
    }
    return {record_ref:clone(reference),evidence_span_ids:clone(fact.selected_evidence_span_ids).sort()};
  }
  for(const change of body.changes){
    exact(change,['record','prior_outcome','context_anchors','state','rationale','evidence']);
    assert.equal(change.state,'SUPPORTED');
    assert(typeof change.rationale==='string'&&change.rationale.trim()&&change.rationale.length<=4000);
    const anchor=select(change.record),id=anchor.record_ref.record_id;
    assert(!owned.has(id)&&!added.has(id),'Record already has an event');added.add(id);
    const old=outcomes.find(row=>row.record_ref.record_id===id);
    assert(old&&old.review_state==='UNRESOLVED','Only a withheld grouping decision can be separated');
    assert.deepEqual(old.record_ref,change.record);assert.deepEqual(change.prior_outcome,old,'Changed prior outcome');
    assert(Array.isArray(change.context_anchors)&&change.context_anchors.length,'Explicit context required');
    const context=change.context_anchors.map(select);
    assert.equal(new Set(context.map(row=>row.record_ref.record_id)).size,context.length,'Repeated context');
    for(const row of context){
      const existing=prior.event_account.events.find(event=>event.anchor.record_ref.record_id===row.record_ref.record_id);
      assert(existing&&existing.presentation.membership.state!=='HELD','Context must be an existing unheld anchor');
      assert.deepEqual(existing.anchor,row,'Changed context evidence');
    }
    const endpoints=[anchor,...context],seen=new Set();
    assert(Array.isArray(change.evidence));
    for(const quote of change.evidence){
      exact(quote,['record_id','evidence_span_id','source_unit_id','quotation']);
      const endpoint=endpoints.find(row=>row.record_ref.record_id===quote.record_id);
      assert(endpoint&&endpoint.evidence_span_ids.includes(quote.evidence_span_id),'Foreign selected evidence');
      const span=facts.evidence_catalog.find(row=>row.evidence_span_id===quote.evidence_span_id);
      assert(span&&span.source_unit_id===quote.source_unit_id&&span.quotation===quote.quotation,'Changed source evidence');
      const key=quote.record_id+'\0'+quote.evidence_span_id;assert(!seen.has(key),'Repeated evidence');seen.add(key);
    }
    for(const endpoint of endpoints)assert(change.evidence.some(row=>row.record_id===endpoint.record_ref.record_id),'Missing endpoint evidence');
    draft.events.push({anchor,members:[],context,claims:[]});
    const replacement={...clone(old),disposition:'SEPARATE',owner_record_id:null,
      decision_id:contentId('combined-grouping-separation-decision',{review_id:review.review_id,change}),
      review_id:review.review_id,review_state:'SUPPORTED',reason:change.rationale,context_anchor_record_ids:[],withheld_reason:null};
    nextOutcomes[nextOutcomes.findIndex(row=>row.record_ref.record_id===id)]=replacement;
    for(const endpoint of context){
      const index=nextOutcomes.findIndex(row=>row.record_ref.record_id===endpoint.record_ref.record_id);
      const before=clone(nextOutcomes[index]);
      assert(before&&before.disposition==='SEPARATE'&&before.review_state==='SUPPORTED','Context requires a reviewed separate event');
      assert(!before.context_anchor_record_ids.includes(id),'Context edge already recorded');
      nextOutcomes[index].context_anchor_record_ids.push(id);
      contextAdditions.push({context_record_id:before.record_ref.record_id,event_anchor_record_id:id,
        prior_outcome:before,replacement_outcome:clone(nextOutcomes[index]),review_id:review.review_id});
    }
    history.push({prior_outcome:clone(old),replacement_outcome:clone(replacement),context_record_ids:context.map(row=>row.record_ref.record_id)});
  }
  const account=build(draft);
  assert.deepEqual(account.events.slice(0,prior.event_account.events.length),prior.event_account.events,'Existing event changed');
  for(const event of account.events.slice(prior.event_account.events.length))
    buildCombinedReadingGenerationRequest({fact_account:facts,source_account:source,event_account:account,
      source_units,canonical_bytes,event_ids:[event.event_id],reference_limitations,semantic_review});
  const {preparation_id,...previous}=prior;
  const preparation=seal('combined-reviewed-grouping-packet-preparation',{...clone(previous),event_draft:draft,event_account:account,
    unassigned_record_ids:prior.unassigned_record_ids.filter(id=>!added.has(id)),
    separation_amendment:{prior_preparation_id:preparation_id,prior_preparation_sha256:priorHash,review_id:review.review_id}},'preparation_id');
  const receipt=seal('combined-grouping-separation-amendment',{schema:'combined-grouping-separation-amendment/1',
    prior_preparation_id:preparation_id,preparation_id:preparation.preparation_id,review_id:review.review_id,history,context_additions:contextAdditions,
    selected_fact_mutations:0,provider_calls:0,human_review:'NOT_REVIEWED',fact_acceptance:false},'amendment_id');
  return {preparation,outcomes:nextOutcomes,receipt};
}
module.exports={applyReviewedSeparation};
