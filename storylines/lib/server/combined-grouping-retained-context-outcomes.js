'use strict';
const assert=require('node:assert/strict');
const {contentId}=require('../storylines/phase0-analysis');
const exact=(value,keys)=>assert.deepEqual(Object.keys(value).sort(),keys.sort(),'Unexpected correction field');
function checked(value,key,kind){const {[key]:id,...body}=value;assert.equal(id,contentId(kind,body),'Correction proof changed');return body;}
function applyRetainedContextOutcomes({fact_account,preparation,outcomes,steps,review}){
  const body=checked(review,'review_id','combined-grouping-retained-context-review');
  exact(body,['schema','fact_account_id','preparation_id','reviewer_kind','human_review','fact_acceptance','changes']);
  assert.equal(body.schema,'combined-grouping-retained-context-review/1');
  assert.equal(body.fact_account_id,fact_account.account_id);assert.equal(body.preparation_id,preparation.preparation_id);
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
  assert(Array.isArray(body.changes)&&body.changes.length,'No context correction');
  const selected=structuredClone(outcomes),seen=new Set(),history=[];
  for(const change of body.changes){
    exact(change,['record_id','request_id','conversion_id','source_review_id','state','rationale']);
    assert.equal(change.state,'SUPPORTED');assert(typeof change.rationale==='string'&&change.rationale.trim());
    const id=change.record_id;assert(!seen.has(id),'Duplicate correction');seen.add(id);
    const old=outcomes.find(row=>row.record_ref.record_id===id);assert(old,'Missing outcome');
    assert.equal(old.disposition,'UNRESOLVED');assert.equal(old.owner_record_id,null);assert.equal(old.review_state,'SUPPORTED');
    assert.equal(old.withheld_reason,null,'Withheld context cannot be restored');
    assert.equal(old.request_id,change.request_id);assert.equal(old.review_id,change.source_review_id);
    const stepIndex=steps.findIndex(row=>row.request.request_id===change.request_id);assert(stepIndex>=0);
    const step=steps[stepIndex],receipt=step.conversion_receipt;
    checked(receipt,'conversion_id','combined-grouping-packet-format-conversion');
    assert.equal(receipt.conversion_id,change.conversion_id);assert.equal(receipt.request_id,change.request_id);
    assert.equal(receipt.selected_fact_mutations,0);assert.equal(receipt.fact_acceptance,false);assert.equal(receipt.human_review,'NOT_REVIEWED');
    assert.equal(step.source_review.review_id,change.source_review_id);
    const sourceReview=step.source_review.decisions.find(row=>row.decision_id===old.decision_id);
    assert(sourceReview&&sourceReview.state==='SUPPORTED','Original review must support retained context');
    assert.equal(old.reason,sourceReview.rationale);
    const index=step.output.decisions.findIndex(row=>row.record_id===id),decision=step.output.decisions[index];
    assert(decision&&decision.disposition==='UNRESOLVED'&&decision.owner_record_id===null,'Changed decision');
    const conversions=receipt.changes.filter(row=>row.operation==='DOWNGRADE_DUPLICATE_PRIOR_CONTEXT_DECISION'&&row.path===`decisions[${index}]`);
    assert.equal(conversions.length,1,'Exact duplicate-prior conversion required');
    const conversion=conversions[0];
    assert.deepEqual(conversion.original,{disposition:'CONTEXT',owner_record_id:null,uncertainty:[]});
    assert.deepEqual(conversion.replacement,{disposition:'UNRESOLVED',owner_record_id:null,
      uncertainty:['The supported context relation is already retained in the prior event account; this packet asserts no new occurrence or owner.']});
    assert.deepEqual(decision.uncertainty,conversion.replacement.uncertainty);
    assert.equal(conversion.retained_at,'request.existing_context_anchors');
    const record=fact_account.records.find(row=>row.record_ref.record_id===id);assert(record,'Missing selected record');
    assert.deepEqual(record.record_ref,old.record_ref,'Selected fact changed');
    const selectedRecord=step.request.records.find(row=>row.record_ref.record_id===id);assert(selectedRecord);
    assert.deepEqual(selectedRecord.record_ref,old.record_ref,'Record revision changed');
    const retained=preparation.event_account.events.filter(event=>event.context.some(row=>row.record_ref.record_id===id));
    assert(retained.length,'No retained context');
    assert(!preparation.event_account.events.some(event=>event.members.some(row=>row.record_ref.record_id===id)),'Ownership cannot change');
    const anchorIds=retained.map(event=>event.anchor.record_ref.record_id).sort();
    assert.deepEqual([...old.context_anchor_record_ids].sort(),anchorIds,'Context targets changed');
    const removed=receipt.changes.filter(row=>row.operation==='REMOVE_DUPLICATE_PRIOR_CONTEXT_EDGE'&&row.original.context_record_id===id);
    const removedAnchors=removed.map(row=>row.original.event_anchor_record_id);
    assert(removedAnchors.length&&new Set(removedAnchors).size===removedAnchors.length
      &&removedAnchors.every(anchor=>anchorIds.includes(anchor)),'Exact removed context edges required');
    const proofs=[];
    for(const event of retained){
      const anchor=event.anchor.record_ref.record_id;
      const prior=step.request.existing_context_anchors.find(row=>row.anchor_record_id===anchor);
      if(removedAnchors.includes(anchor))assert(prior&&prior.context_record_ids.includes(id)&&!prior.owned_record_ids.includes(id),'Exact prior context required');
      const priorEvent=steps[stepIndex-1]?.preparation.event_account.events.find(row=>row.anchor.record_ref.record_id===anchor);
      assert(priorEvent&&priorEvent.context.some(row=>row.record_ref.record_id===id)
        &&!priorEvent.members.some(row=>row.record_ref.record_id===id),'Prior event relation changed');
      assert.deepEqual(event.context.find(row=>row.record_ref.record_id===id).record_ref,old.record_ref);
      const matches=[];
      for(const previous of steps.slice(0,stepIndex))for(const edge of previous.validation.context_edge_bindings){
        if(edge.context_record_id!==id||edge.event_anchor_record_id!==anchor)continue;
        const edgeReview=previous.source_review.context_edges.find(row=>row.edge_id===edge.edge_id);
        if(edgeReview?.state==='SUPPORTED'&&!previous.preparation.withheld_context_edges.some(row=>row.edge_id===edge.edge_id)){
          const original=previous.output.context_edges.find(row=>row.context_record_id===id&&row.event_anchor_record_id===anchor);
          assert(original,'Missing original edge');
          for(const endpoint of [id,anchor])assert.deepEqual(previous.request.records.find(row=>row.record_ref.record_id===endpoint)?.record_ref,
            fact_account.records.find(row=>row.record_ref.record_id===endpoint)?.record_ref,'Prior endpoint changed');
          matches.push({request_id:previous.request.request_id,source_review_id:previous.source_review.review_id,edge,source_review:edgeReview,original});
        }
      }
      assert.equal(matches.length,1,'Unique supported prior edge required');proofs.push(matches[0]);
    }
    selected.find(row=>row.record_ref.record_id===id).disposition='CONTEXT';
    history.push({prior_outcome:structuredClone(old),conversion:structuredClone(conversion),removed_edges:structuredClone(removed),
      conversion_id:receipt.conversion_id,source_review:structuredClone(sourceReview),prior_edge_proofs:structuredClone(proofs)});
  }
  const receiptBody={schema:'combined-grouping-retained-context-outcomes/1',review_id:review.review_id,
    fact_account_id:fact_account.account_id,preparation_id:preparation.preparation_id,history,
    selected_fact_mutations:0,event_mutations:0,ownership_mutations:0,outcome_mutations:history.length,
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  return {outcomes:selected,receipt:{...receiptBody,correction_id:contentId('combined-grouping-retained-context-outcomes',receiptBody)}};
}
module.exports={applyRetainedContextOutcomes};
