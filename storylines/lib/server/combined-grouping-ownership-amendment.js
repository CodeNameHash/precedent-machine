'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const {resolveCombinedFact}=require('./combined-fact-account');
const {createCombinedEventAccount}=require('./combined-event-account');
const {resolveCombinedSemanticFields}=require('./combined-semantic-review');
const {buildCombinedReadingGenerationRequest}=require('./combined-reading-generation');
const {MEETING_REFERENCE_POLICY}=require('../storylines/meeting-reference-policy');
const clone=value=>structuredClone(value);
const seal=(kind,body,key)=>({...body,[key]:contentId(kind,body)});
function exact(value,keys) {
  assert(value&&typeof value==='object'&&!Array.isArray(value),'Invalid amendment object');
  assert.deepEqual(Object.keys(value).sort(),keys.sort(),'Unexpected amendment fields');
}
function checked(value,key,kind) {
  const {[key]:id,...body}=value;
  assert.equal(id,contentId(kind,body),'Amendment binding changed');
  return body;
}

function applyReviewedGroupingOwnershipAmendment({fact_account:facts,source_account:source,
  source_units,canonical_bytes,prior_preparation:prior,prior_preparation_sha256:priorHash,
  prior_outcomes:outcomes,reference_limitations=null,semantic_review=null,review}) {
  checked(prior,'preparation_id','combined-reviewed-grouping-packet-preparation');
  const body=checked(review,'review_id','combined-grouping-ownership-review');
  exact(body,['schema','fact_account_id','prior_preparation_id','prior_preparation_sha256',
    'reviewer_kind','human_review','fact_acceptance','changes']);
  assert.equal(body.schema,'combined-grouping-ownership-review/1');
  assert.equal(body.fact_account_id,facts.account_id);
  assert.equal(body.prior_preparation_id,prior.preparation_id);
  assert.match(priorHash,/^[a-f0-9]{64}$/);
  assert.equal(body.prior_preparation_sha256,priorHash);
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');
  assert.equal(body.human_review,'NOT_REVIEWED');
  assert.equal(body.fact_acceptance,false);
  assert(Array.isArray(body.changes)&&body.changes.length,'Empty ownership amendment');
  assert(Array.isArray(outcomes)&&new Set(outcomes.map(row=>row.record_ref.record_id)).size===outcomes.length,
    'Original outcomes must be unique');
  const build=(draft,links,assessments,anchors)=>createCombinedEventAccount({fact_account:facts,
    source_account:source,event_draft:draft,membership_links:links,assessments,meeting_anchors:anchors});
  assert.deepEqual(build(prior.event_draft,prior.membership_links,prior.assessments,prior.meeting_anchors),
    prior.event_account,'Original preparation changed');
  const draft=clone(prior.event_draft),links=clone(prior.membership_links),newAssessments=[];
  let anchors=clone(prior.meeting_anchors);
  const owned=new Set(prior.event_account.events.flatMap(event=>event.members.map(row=>row.record_ref.record_id)));
  const affected=new Set(),children=new Set(),history=[];
  const nextOutcomes=clone(outcomes);
  function select(reference) {
    const fact=resolveCombinedFact(facts,{account_id:facts.account_id,record_ref:reference});
    assert.equal(fact.checks.structural.state,'PASS');
    assert(!['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state),'Held ownership endpoint');
    if(semantic_review) {
      const fields=resolveCombinedSemanticFields({fact_account:facts,source_account:source,
        review:semantic_review,record_ref:reference});
      assert(fields.coded_search_eligible,'Held ownership endpoint');
      const ownershipFields=['concept_id','meeting_reference','revised_bid_reference','engagement_reference',
        'event_date','decision_date','advice_date','meeting_date','proposal_date','relative_time'];
      assert(!fields.held_fields.some(row=>ownershipFields.includes(row.field)),'Held ownership field');
    }
    return {record_ref:clone(reference),evidence_span_ids:clone(fact.selected_evidence_span_ids).sort()};
  }
  function evidence(row,reference) {
    exact(row,['record_id','evidence_span_id','source_unit_id','quotation']);
    assert.equal(row.record_id,reference.record_ref.record_id);
    assert(reference.evidence_span_ids.includes(row.evidence_span_id),'Evidence outside selected record');
    const span=facts.evidence_catalog.find(item=>item.evidence_span_id===row.evidence_span_id);
    assert(span&&span.source_unit_id===row.source_unit_id&&span.quotation===row.quotation,'Changed source evidence');
    return span;
  }
  for(const change of body.changes) {
    exact(change,['member','owner','prior_outcome','state','rationale','evidence']);
    assert.equal(change.state,'SUPPORTED');
    assert(typeof change.rationale==='string'&&change.rationale.trim()&&change.rationale.length<=4000);
    const member=select(change.member),owner=select(change.owner),id=member.record_ref.record_id;
    assert(!owned.has(id)&&!children.has(id),'Child already owned or repeated');children.add(id);
    const old=outcomes.find(row=>row.record_ref.record_id===id);
    assert(old&&['CONTEXT','UNRESOLVED'].includes(old.disposition),'Only previously unowned records can be added');
    assert.deepEqual(change.prior_outcome,old,'Original outcome changed');
    const destination=draft.events.find(event=>event.anchor.record_ref.record_id===owner.record_ref.record_id);
    assert(destination,'Owner is not an existing event anchor');
    const originalEvent=prior.event_account.events.find(event=>event.event_id===owner.record_ref.occurrence_id);
    assert(originalEvent.presentation.membership.state!=='HELD','Held event membership');
    assert.deepEqual(destination.anchor,owner,'Owner evidence changed');
    assert(Array.isArray(change.evidence)&&change.evidence.length>=2,'Both endpoints require source evidence');
    const seen=new Set();
    for(const quote of change.evidence) {
      const key=quote.record_id+'\0'+quote.evidence_span_id;
      assert(!seen.has(key),'Repeated review evidence');seen.add(key);
      evidence(quote,quote.record_id===id?member:owner);
    }
    const childQuotes=change.evidence.filter(row=>row.record_id===id);
    const ownerQuote=change.evidence.find(row=>row.record_id===owner.record_ref.record_id);
    assert(childQuotes.length&&ownerQuote,'Both endpoints require source evidence');
    destination.members.push(member);
    destination.context=destination.context.filter(row=>row.record_ref.record_id!==id);
    affected.add(owner.record_ref.occurrence_id);
    if(owner.record_ref.concept_id==='meeting.occurrence') {
      const childQuote=childQuotes[0],span=evidence(childQuote,member);
      if(!anchors)anchors={schema:'storylines-reading-meeting-anchors/1.2.0',
        ordinary_chronological_account_id:facts.source_account_id,
        analysis_snapshot_id:facts.source_binding.analysis_snapshot_id,anchors:[],source_links:[]};
      anchors.schema='storylines-reading-meeting-anchors/1.2.0';
      anchors.anchors.push({child_occurrence_id:member.record_ref.occurrence_id,
        meeting_occurrence_id:owner.record_ref.occurrence_id,child_candidate_id:id,
        meeting_candidate_id:owner.record_ref.record_id,document_id:span.document_id,
        source_unit_id:childQuote.source_unit_id,child_evidence_span_id:childQuote.evidence_span_id,
        meeting_evidence_span_id:ownerQuote.evidence_span_id,basis:'EXPLICIT_SOURCE_MEETING_REFERENCE',
        unresolved_reference_id:null,meeting_reference_policy:MEETING_REFERENCE_POLICY});
    } else {
      assert(['bid.proposal','negotiation.event'].includes(owner.record_ref.concept_id),'Unsupported amendment owner');
      const value=facts.records.find(row=>row.record_ref.record_id===id).record.value;
      if(!(member.record_ref.concept_id==='bid.change'&&value.revised_bid_reference)) {
        const link={fact_account_id:facts.account_id,anchor:owner,member,relation:'PROPOSAL_COMPONENT'};
        links.push(link);newAssessments.push({target_id:contentId('combined-event-membership-link',link),
          state:'SUPPORTED',assessment_id:review.review_id});
      }
    }
    const replacement={...clone(old),disposition:'OWNED',owner_record_id:owner.record_ref.record_id,
      decision_id:contentId('combined-grouping-ownership-decision',{review_id:review.review_id,change}),
      review_id:review.review_id,review_state:'SUPPORTED',reason:change.rationale,
      context_anchor_record_ids:old.context_anchor_record_ids.filter(id=>id!==owner.record_ref.record_id),withheld_reason:null};
    nextOutcomes[nextOutcomes.findIndex(row=>row.record_ref.record_id===id)]=replacement;
    history.push({prior_outcome:clone(old),replacement_outcome:clone(replacement)});
  }
  const invalidated=new Set(prior.event_account.events.filter(event=>affected.has(event.event_id))
    .flatMap(event=>[event.membership_id,...event.claims.map(claim=>claim.claim_id)]));
  const assessments=[...clone(prior.assessments).filter(row=>!invalidated.has(row.target_id)),...newAssessments];
  const provisional=build(draft,links,assessments,anchors);
  for(const event of provisional.events.filter(row=>affected.has(row.event_id))) {
    const old=prior.event_account.events.find(row=>row.event_id===event.event_id);
    old.claims.forEach((claim,index)=>{
      const held=prior.assessments.find(row=>row.target_id===claim.claim_id&&['CONFLICTING','UNRESOLVED'].includes(row.state));
      if(held)assessments.push({...clone(held),target_id:event.claims[index].claim_id});
    });
  }
  const account=build(draft,links,assessments,anchors);
  for(const event of account.events) {
    const old=prior.event_account.events.find(row=>row.event_id===event.event_id);
    assert(old,'Amendment created an event');
    if(!affected.has(event.event_id))assert.deepEqual(event,old,'Unrelated event changed');
    else {
      assert.deepEqual(event.anchor,old.anchor);
      assert.deepEqual(event.members.slice(0,old.members.length),old.members);
      assert.deepEqual(event.claims.map(row=>({text:row.text,references:row.references})),
        old.claims.map(row=>({text:row.text,references:row.references})),'Amendment changed claim content');
      buildCombinedReadingGenerationRequest({fact_account:facts,source_account:source,event_account:account,
        source_units,canonical_bytes,event_ids:[event.event_id],reference_limitations,semantic_review});
    }
  }
  const {preparation_id:originalId,...priorBody}=prior;
  const preparation=seal('combined-reviewed-grouping-packet-preparation',{...clone(priorBody),
    event_draft:draft,event_account:account,membership_links:links,assessments,meeting_anchors:anchors,
    unassigned_record_ids:prior.unassigned_record_ids.filter(id=>!children.has(id)),
    ownership_amendment:{prior_preparation_id:originalId,prior_preparation_sha256:priorHash,review_id:review.review_id}},'preparation_id');
  const receipt=seal('combined-grouping-ownership-amendment',{schema:'combined-grouping-ownership-amendment/1',
    prior_preparation_id:originalId,preparation_id:preparation.preparation_id,review_id:review.review_id,
    affected_event_ids:[...affected],history,selected_fact_mutations:0,provider_calls:0,
    human_review:'NOT_REVIEWED',fact_acceptance:false},'amendment_id');
  return {preparation,outcomes:nextOutcomes,receipt};
}
module.exports={applyReviewedGroupingOwnershipAmendment};
