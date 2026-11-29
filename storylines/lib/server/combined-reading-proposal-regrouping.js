'use strict';
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {createCombinedEventAccount}=require('./combined-event-account');
const {createCombinedLawyerReadingDraft}=require('./combined-lawyer-reading-draft');
const clone=value=>structuredClone(value);
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sha=value=>createHash('sha256').update(value).digest('hex');
const seal=(kind,body,key)=>({...body,[key]:contentId(kind,body)});
function applyReviewedProposalRegrouping({basis,review,expected_review_id}){
  assert(!basis.proposal_regrouping,'Nested regrouping is not supported');
  const parent=createCombinedLawyerReadingDraft(basis),{review_id,...body}=review;
  assert.equal(review_id,expected_review_id);
  assert.equal(review_id,contentId('combined-proposal-regrouping-review',body));
  assert.equal(body.schema,'combined-proposal-regrouping-review/1');
  assert.equal(body.parent_revision,parent.revision);
  assert.equal(body.fact_account_sha256,hash(basis.fact_account));
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');
  assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
  assert.equal(body.relationship,'SAME_DISCLOSED_PROPOSAL');
  assert(typeof body.rationale==='string'&&body.rationale.trim());
  const owner=basis.event_account.events.find(e=>e.event_id===body.owner_event_id);
  const child=basis.event_account.events.find(e=>e.event_id===body.component_event_id);
  assert(owner&&child&&owner!==child);
  assert.equal(owner.anchor.record_ref.concept_id,'bid.proposal');
  assert.equal(child.anchor.record_ref.concept_id,'negotiation.event');
  assert.equal(child.members.length,1,'Composite component requires separate review');
  assert.deepEqual(body.anchors,[owner.anchor,child.anchor]);
  assert.equal(body.source.text_sha256,sha(body.source.text));
  assert.deepEqual(body.source,basis.source_origin_snapshot?.source_units.find(s=>s.source_unit_id===body.source.source_unit_id),'Complete source changed');
  assert.equal(body.source.document_id,basis.fact_account.source_binding.document_id);
  assert(basis.fact_account.source_binding.background_range.source_unit_ids.includes(body.source.source_unit_id));
  assert(basis.source_index.source_units.some(s=>s.source_unit_id===body.source.source_unit_id));
  assert.equal(body.evidence.length,2);
  const possibleOwners=basis.event_account.events.filter(e=>e.anchor.record_ref.concept_id==='bid.proposal'
    &&e.anchor.evidence_span_ids.some(id=>basis.fact_account.evidence_catalog.some(s=>s.evidence_span_id===id&&s.source_unit_id===body.source.source_unit_id)));
  assert.equal(possibleOwners.length,1,'Ambiguous proposal ownership');
  for(const [index,event]of [owner,child].entries()){
    assert.notEqual(event.presentation.membership.state,'HELD');
    assert(!['CONFLICTING','UNRESOLVED'].includes(event.membership_checks.model.state));
    assert.equal(event.membership_checks.human,'NOT_REVIEWED','Human-reviewed membership requires a separate transfer');
    const fact=basis.fact_account.records.find(r=>r.record_ref.record_id===event.anchor.record_ref.record_id);
    assert(fact&&fact.checks.structural.state==='PASS');
    assert(!['CONFLICTING','UNRESOLVED'].includes(fact.checks.model.state));
    if(basis.semantic_review){
      const fields=require('./combined-semantic-review').resolveCombinedSemanticFields({fact_account:basis.fact_account,
        source_account:basis.source_account,review:basis.semantic_review,record_ref:fact.record_ref});
      assert(fields.coded_search_eligible&&!fields.held_fields.length);
    }
    const proof=body.evidence[index];assert.equal(proof.record_id,fact.record_ref.record_id);
    assert(event.anchor.evidence_span_ids.includes(proof.evidence_span_id));
    const span=basis.fact_account.evidence_catalog.find(s=>s.evidence_span_id===proof.evidence_span_id);
    assert(span&&span.source_unit_id===body.source.source_unit_id&&span.document_id===body.source.document_id);
    assert.equal(span.quotation,proof.quotation);
    assert.equal(body.source.text.split(span.quotation).length,2);
  }
  const ownerRow=basis.layout.events.find(e=>e.event_id===owner.event_id),childRow=basis.layout.events.find(e=>e.event_id===child.event_id);
  assert.equal(ownerRow.kind,'PROPOSAL');assert.equal(childRow.kind,'PROPOSAL');
  assert(!(basis.layout.views.timeline_groups||[]).some(g=>g.event_ids.some(id=>[owner.event_id,child.event_id].includes(id))));
  for(const event of [owner,child])for(const claim of event.claims){
    assert(!['CONFLICTING','UNRESOLVED'].includes(claim.checks.model.state),'Held claim cannot be regrouped');
    assert.equal(claim.checks.human,'NOT_REVIEWED','Human-reviewed claims require a separate transfer');
  }
  const draft={fact_account_id:basis.fact_account.account_id,events:basis.event_account.events.filter(e=>e!==child).map(e=>({
    anchor:clone(e.anchor),members:clone(e.members.slice(1)),context:clone(e.context),
    claims:e.claims.map(c=>({text:c.text,references:clone(c.references)}))}))};
  const target=draft.events.find(e=>e.anchor.record_ref.record_id===owner.anchor.record_ref.record_id);
  target.members.push(clone(child.anchor));
  const owned=new Set([target.anchor,...target.members].map(r=>r.record_ref.record_id));
  for(const ref of child.context)if(!owned.has(ref.record_ref.record_id)&&!target.context.some(r=>r.record_ref.record_id===ref.record_ref.record_id))target.context.push(clone(ref));
  target.context=target.context.filter(r=>!owned.has(r.record_ref.record_id));
  target.claims.push(...child.claims.map(c=>({text:c.text,references:clone(c.references)})));
  const links=basis.event_account.events.flatMap(e=>(e.membership_links||[]).map(l=>({fact_account_id:l.fact_account_id,anchor:clone(l.anchor),member:clone(l.member),relation:l.relation})));
  const link={fact_account_id:basis.fact_account.account_id,anchor:clone(owner.anchor),member:clone(child.anchor),relation:'PROPOSAL_COMPONENT'};
  links.push(link);
  const assessments=basis.event_account.events.flatMap(e=>[
    {target_id:e.membership_id,checks:e.membership_checks},...e.claims.map(c=>({target_id:c.claim_id,checks:c.checks})),
    ...(e.membership_links||[]).map(l=>({target_id:l.link_id,checks:l.checks}))
  ].filter(x=>x.checks.model.assessment_id).map(x=>({target_id:x.target_id,...clone(x.checks.model)})));
  const affected=new Set([owner.membership_id,child.membership_id,...owner.claims.map(c=>c.claim_id),...child.claims.map(c=>c.claim_id)]);
  const retained=assessments.filter(a=>!affected.has(a.target_id));
  retained.push({target_id:contentId('combined-event-membership-link',link),state:'SUPPORTED',assessment_id:review_id});
  const build=()=>createCombinedEventAccount({...basis,event_draft:draft,membership_links:links,assessments:retained,
    selected_bid_reference_policy:basis.event_account.selected_bid_reference_policy||null,draft_correction_input:basis.draft_correction_input||null});
  let account=build(),nextOwner=account.events.find(e=>e.event_id===owner.event_id);const mapping=new Map();
  [...owner.claims,...child.claims].forEach((claim,index)=>{
    const next=nextOwner.claims[index];assert.equal(next.text,claim.text);assert.deepEqual(next.references,claim.references);
    mapping.set(claim.claim_id,next.claim_id);
    if(claim.checks.model.assessment_id)retained.push({target_id:next.claim_id,...clone(claim.checks.model)});
  });
  account=build();nextOwner=account.events.find(e=>e.event_id===owner.event_id);
  [...owner.claims,...child.claims].forEach((claim,index)=>assert.deepEqual(nextOwner.claims[index].checks,claim.checks,'Claim checks changed'));
  for(const event of basis.event_account.events)if(event!==owner&&event!==child)
    assert.deepEqual(account.events.find(e=>e.event_id===event.event_id),event,'Unrelated event changed');
  const replace=value=>typeof value==='string'?(mapping.get(value)||(value===child.event_id?owner.event_id:value))
    :Array.isArray(value)?value.map(replace):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,replace(v)])):value;
  const layout=clone(basis.layout);layout.events=layout.events.filter(e=>e.event_id!==child.event_id);
  const row=layout.events.find(e=>e.event_id===owner.event_id);
  row.claims.push(...clone(childRow.claims));
  const childTitle=row.claims.find(c=>c.claim_id===childRow.title_claim_id);
  assert(childTitle,'Component title must remain available');
  if(childTitle.card_role==='NONE'){
    childTitle.card_role='PROPOSAL_TERM';childTitle.term_label='OTHER_TERM';
  }
  row.reading_limitations=[...new Set([...(row.reading_limitations||[]),...(childRow.reading_limitations||[])])];
  const mapped=replace(layout);mapped.event_account_id=account.event_account_id;
  for(const process of mapped.views.process)process.event_ids=[...new Set(process.event_ids)];
  delete mapped.layout_id;mapped.layout_id=contentId('combined-lawyer-reading-layout',mapped);
  const nextBasis={...basis,event_account:account,layout:mapped};delete nextBasis.display_preferences;delete nextBasis.presentation_hints;
  const reading=createCombinedLawyerReadingDraft(nextBasis);
  for(const event of parent.draft.events)if(![owner.event_id,child.event_id].includes(event.id))
    assert.deepEqual(reading.draft.events.find(e=>e.id===event.id),event,'Unrelated card or detail changed');
  const receipt=seal('combined-proposal-regrouping',{schema:'combined-proposal-regrouping/1',review:clone(review),
    parent_event_account:clone(basis.event_account),parent_layout:clone(basis.layout),
    parent_display_preferences:clone(basis.display_preferences||null),parent_presentation_hints:clone(basis.presentation_hints||null),
    parent_revision:parent.revision,revision:reading.revision,claim_mapping:[...mapping],changed_fact_values:0,
    fact_acceptance:false,human_review:'NOT_REVIEWED'},'regrouping_id');
  nextBasis.proposal_regrouping=receipt;
  return {basis:nextBasis,reading,receipt};
}
function restoreProposalRegroupingParent(basis){
  const {regrouping_id,...body}=basis.proposal_regrouping||{};
  assert.equal(regrouping_id,contentId('combined-proposal-regrouping',body));
  const parent={...basis,event_account:clone(body.parent_event_account),layout:clone(body.parent_layout)};
  delete parent.proposal_regrouping;
  for(const [key,value]of [['display_preferences',body.parent_display_preferences],['presentation_hints',body.parent_presentation_hints]]){
    if(value)parent[key]=clone(value);else delete parent[key];
  }
  const replay=applyReviewedProposalRegrouping({basis:parent,review:body.review,expected_review_id:body.review.review_id});
  assert.deepEqual(replay.receipt,basis.proposal_regrouping);assert.deepEqual(replay.basis.event_account,basis.event_account);
  assert.deepEqual(replay.basis.layout,basis.layout);return parent;
}
module.exports={applyReviewedProposalRegrouping,restoreProposalRegroupingParent};
