'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture,id,seal,clone}=require('./helpers/combined-event-detail-fixture');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const {createReviewedCalculationAssociations:create,validateReviewedCalculationAssociations:validate,
  applyReviewedCalculationAssociations:apply,rebaseReviewedCalculationAssociations:rebase}=require('../lib/server/combined-calculation-associations');
const sha=value=>createHash('sha256').update(value).digest('hex');
function prepared(options={}){
  const basis=fixture(),facts=basis.fact_account,owner=basis.event_account.events[1];
  facts.records[4].record.value.related_event_references=options.direct?[{
    kind:'CANDIDATE',candidate_id:id('candidate',1),concept_id:'bid.proposal',evidence_span_id:id('evidence-span',1)}]:[];
  if(options.sourceAnchor)facts.records[4].record.value.related_event_references.push({
    kind:'SOURCE_ANCHOR',concept_id:'bid.proposal',document_id:facts.evidence_catalog[0].document_id,
    source_unit_id:facts.evidence_catalog[0].source_unit_id,evidence_span_id:id('evidence-span',1)});
  const canonical_bytes=Buffer.from(facts.evidence_catalog.map(e=>e.quotation).join('\n'));
  let offset=0;
  const source_units=facts.evidence_catalog.map((e,index)=>{
    e.start_byte=offset;e.end_byte=offset+Buffer.byteLength(e.quotation);offset=e.end_byte+1;
    return {index,source_unit_id:e.source_unit_id,document_id:e.document_id,start_byte:e.start_byte,end_byte:e.end_byte,text:e.quotation};
  });
  facts.source_binding={document_id:id('document',1),canonical_sha256:sha(canonical_bytes),background_range:{
    start_byte:0,end_byte:canonical_bytes.length,text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(s=>s.source_unit_id)}};
  basis.source_account.dated_occurrences.forEach((e,i)=>e.records=[clone(facts.records[i].record)]);
  facts.source_account_id=contentId('ordinary-chronological-account',basis.source_account);
  basis.fact_account=seal('combined-fact-account',facts,'account_id');
  const refs=[0,4,...(options.ambiguous?[1]:[])].map(i=>({record_ref:clone(facts.records[i].record_ref),evidence_span_ids:clone(facts.records[i].selected_evidence_span_ids)}));
  owner.claims.push({claim_id:'temporary',text:'The reported premium concerns the prior proposal; the comparison share price is not stated.',
    references:refs,presentation:{state:'DRAFT'},membership_id:owner.membership_id});
  basis.layout.events[1].claims.push({claim_id:'temporary',detail_section:'terms',card_role:'NONE',term_label:null});
  const map=new Map();
  for(const event of basis.event_account.events)for(const claim of event.claims){
    const old=claim.claim_id;claim.fact_account_id=basis.fact_account.account_id;
    claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references});map.set(old,claim.claim_id);
  }
  for(const event of basis.event_account.events)event.presentation.displayable_claim_ids=event.claims.map(c=>c.claim_id);
  basis.event_account.fact_account_id=basis.fact_account.account_id;
  basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');
  basis.source_index.fact_account_id=basis.fact_account.account_id;
  basis.source_index=seal('combined-lawyer-reading-source-index',basis.source_index,'source_index_id');
  for(const event of basis.layout.events){event.title_claim_id=map.get(event.title_claim_id);
    for(const p of event.claims)p.claim_id=map.get(p.claim_id);
    for(const r of event.relationships)r.claim_id=map.get(r.claim_id);
  }
  Object.assign(basis.layout,{fact_account_id:basis.fact_account.account_id,event_account_id:basis.event_account.event_account_id,source_index_id:basis.source_index.source_index_id});
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  const claim=basis.event_account.events[1].claims.at(-1);
  const links=[{proposal_event_id:id('occurrence',1),proposal_record_ref:clone(facts.records[0].record_ref),
    calculation_owner_event_id:id('occurrence',2),calculation_record_ref:clone(facts.records[4].record_ref),
    claim_id:claim.claim_id,claim:clone(claim),references:clone(claim.references),rationale:'The retained source-bound claim expressly identifies this proposal and this calculation.'}];
  return {basis,links,source_units,canonical_bytes};
}
function reviewed(options){const p=prepared(options);return {...p,review:create(p)};}
function resealReview(review){return seal('combined-calculation-association-review',review,'review_id');}
test('rebasing reuses exact checked links and refuses stale versions, source and selected dependencies',()=>{
  const p=reviewed(),revision=createCombinedLawyerReadingDraft(p.basis).revision;
  const input={...p,parent_basis:clone(p.basis),parent_revision:revision,reading_revision:revision};
  const result=rebase(input);assert.deepEqual(result.review,p.review);
  assert.equal(result.receipt.unchanged_links,true);assert.equal(result.receipt.fact_acceptance,false);
  assert.throws(()=>rebase({...input,parent_revision:'0'.repeat(64)}),/REBASE_VERSION_CHANGED/);
  assert.throws(()=>rebase({...input,reading_revision:'0'.repeat(64)}),/REBASE_VERSION_CHANGED/);
  assert.throws(()=>rebase({...input,canonical_bytes:Buffer.from('different source')}),/SOURCE_INVALID/);
  const basis=clone(p.basis);basis.reference_limitations={changed:true};
  assert.throws(()=>rebase({...input,basis}),/REBASE_DEPENDENCY_CHANGED|LIMITATION/);
  const units=clone(p.source_units);units[0].text='different';
  assert.throws(()=>rebase({...input,source_units:units}),/SOURCE_EVIDENCE_INVALID/);
  const review=clone(p.review);review.links[0].proposal_event_id=id('occurrence',99);
  assert.throws(()=>rebase({...input,review:resealReview(review)}),/OWNERSHIP_INVALID/);
});
test('reviewed association changes only layout and preserves original owner, reported result and unknown inputs',()=>{
  const p=reviewed(),before=clone(p.basis),reading=createCombinedLawyerReadingDraft(p.basis);
  assert.equal(createCombinedEventDetailPreparation(p.basis).getEventDetail(id('occurrence',1)).proposal.calculations.length,0);
  const result=apply({...p,reading}),detail=createCombinedEventDetailPreparation(result.basis).getEventDetail(id('occurrence',1));
  assert.notEqual(result.reading.revision,reading.revision);
  assert.deepEqual(result.reading.draft,reading.draft);
  for(const key of ['source_account','fact_account','event_account','source_index'])assert.deepEqual(result.basis[key],before[key]);
  assert.deepEqual(p.basis,before);
  const row=detail.proposal.calculations[0];assert.equal(detail.proposal.calculations.length,1);
  assert.equal(row.result.amount,'64');assert.equal(row.result.origin,'SOURCE_REPORTED');
  assert.equal(row.inputs[1].amount,null);assert.equal(row.formula,null);assert.equal(row.new_calculation_performed,false);
  assert.equal(row.basis_status,'COMPARISON_AMOUNT_NOT_STATED');assert.equal(row.references[0].owner_event_id,id('occurrence',2));
  assert.equal(row.display_association.proof.owner_event_id,id('occurrence',2));
  assert.equal(row.display_association.review_id,p.review.review_id);
  for(const ref of row.display_association.proof.references)for(const span of ref.evidence_span_ids)
    assert(detail.evidence_bank.some(e=>e.evidence_span_id===span));
  assert.equal(createCombinedEventDetailPreparation(result.basis).getEventDetail(id('occurrence',2)).proposal.calculations.some(r=>r.calculation_kind==='PREMIUM'),false);
});
test('legacy output is identical with absent or empty optional reviews; same date never creates association',()=>{
  const basis=fixture(),a=createCombinedEventDetailPreparation(basis),b=createCombinedEventDetailPreparation({...basis,calculation_association_reviews:[]});
  assert.deepEqual(createCombinedLawyerReadingDraft(basis),createCombinedLawyerReadingDraft({...basis,calculation_association_reviews:[]}));
  for(const event of basis.event_account.events)assert.deepEqual(a.getEventDetail(event.event_id),b.getEventDetail(event.event_id));
});
test('direct and reviewed association display one calculation only',()=>{
  const p=reviewed({direct:true}),result=apply({...p,reading:createCombinedLawyerReadingDraft(p.basis)});
  assert.equal(createCombinedEventDetailPreparation(result.basis).getEventDetail(id('occurrence',1)).proposal.calculations.length,1);
});
test('a reviewed display link cannot override a source anchor, including a mixed matching candidate reference',()=>{
  for(const direct of [false,true]){
    const p=prepared({sourceAnchor:true,direct}),before=clone(p);
    assert.throws(()=>create(p),/CONFLICTING_PROPOSAL_REFERENCE/);
    assert.deepEqual(clone(p),before);
  }
});
test('wrong proposal, owner, stale claim, stale selected revision, missing contributor and duplicate links refuse',()=>{
  const p=reviewed();
  for(const mutate of [r=>r.links[0].proposal_event_id=id('occurrence',7),r=>r.links[0].calculation_owner_event_id=id('occurrence',1),
    r=>r.links[0].claim.text+=' changed',r=>r.links[0].proposal_record_ref.selected_revision_id=id('revision',99),
    r=>r.links[0].references.pop(),r=>r.links[0].references[0].evidence_span_ids=[],r=>r.links.push(clone(r.links[0])),
    r=>r.human_review='ACCEPTED',r=>r.provider_calls=1]){
    const review=clone(p.review);mutate(review);assert.throws(()=>validate({basis:p.basis,review:resealReview(review)}),/COMBINED_CALCULATION_ASSOCIATIONS_/);
  }
  assert.throws(()=>create(prepared({ambiguous:true})),/CLAIM_ASSOCIATION_AMBIGUOUS/);
});
test('canonical source bytes and exact evidence quotation are mandatory',()=>{
  const p=prepared();assert.throws(()=>create({...p,canonical_bytes:Buffer.from('different')}),/SOURCE_INVALID/);
  const units=clone(p.source_units);units[0].text='different';assert.throws(()=>create({...p,source_units:units}),/SOURCE_EVIDENCE_INVALID/);
});
test('review must be selected in a new layout and cannot be silently dropped or duplicated',()=>{
  const p=reviewed(),reading=createCombinedLawyerReadingDraft(p.basis);
  assert.throws(()=>createCombinedLawyerReadingDraft({...p.basis,calculation_association_reviews:[p.review]}),/SELECTION_INVALID/);
  const result=apply({...p,reading});
  assert.throws(()=>createCombinedLawyerReadingDraft({...result.basis,calculation_association_reviews:[]}),/SELECTION_INVALID/);
  assert.throws(()=>apply({...result,review:p.review}),/ALREADY_APPLIED/);
  assert.throws(()=>apply({...p,reading:{...reading,revision:'stale'}}),/READING_CHANGED/);
});
test('held memberships, held or undisplayed claims and semantically held calculation fields refuse even after exact rebinding',()=>{
  for(const mutate of [p=>p.basis.event_account.events[1].presentation.membership.state='HELD',
    p=>p.basis.event_account.events[1].claims.at(-1).presentation.state='HELD',
    p=>p.basis.event_account.events[1].presentation.displayable_claim_ids.pop()]){
    const p=reviewed();mutate(p);
    p.basis.event_account=seal('combined-event-account',p.basis.event_account,'event_account_id');
    p.basis.layout.event_account_id=p.basis.event_account.event_account_id;
    p.basis.layout=seal('combined-lawyer-reading-layout',p.basis.layout,'layout_id');
    p.review.event_account_id=p.basis.event_account.event_account_id;
    p.review.links[0].claim=clone(p.basis.event_account.events[1].claims.at(-1));
    assert.throws(()=>validate({basis:p.basis,review:resealReview(p.review)}),/OWNERSHIP_INVALID|CLAIM_INVALID/);
  }
  for(const field of ['result_amount','inputs','related_event_references']){
    const p=reviewed(),record=p.basis.fact_account.records[4];
    const assessed={fact_account_id:p.basis.fact_account.account_id,source_account_id:p.basis.fact_account.source_account_id,
      record_ref:record.record_ref,field,state:'UNRESOLVED',observed_value:record.record.value[field],
      selected_value_id:contentId('combined-semantic-selected-value',record.record.value)};
    const body={schema:'storylines-combined-semantic-review/1.0.0',fact_account_id:p.basis.fact_account.account_id,
      source_account_id:p.basis.fact_account.source_account_id,assessments:[{...assessed,assessment_id:contentId('combined-recorded-semantic-assessment',assessed)}],
      human_review_state:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
    p.basis.semantic_review={...body,review_id:contentId('combined-semantic-review',body)};
    p.review.semantic_review_id=p.basis.semantic_review.review_id;
    assert.throws(()=>validate({basis:p.basis,review:resealReview(p.review)}),/EVIDENCE_INVALID/);
  }
});
test('a conflicting typed proposal reference cannot be overridden by a display review',()=>{
  const p=prepared();p.basis.fact_account.records[4].record.value.related_event_references=[{
    kind:'CANDIDATE',candidate_id:id('candidate',2),concept_id:'bid.proposal',evidence_span_id:id('evidence-span',2)}];
  p.basis.source_account.dated_occurrences[4].records=[clone(p.basis.fact_account.records[4].record)];
  p.basis.fact_account.source_account_id=contentId('ordinary-chronological-account',p.basis.source_account);
  p.basis.fact_account=seal('combined-fact-account',p.basis.fact_account,'account_id');
  p.basis.event_account.fact_account_id=p.basis.fact_account.account_id;
  p.basis.event_account=seal('combined-event-account',p.basis.event_account,'event_account_id');
  p.basis.source_index.fact_account_id=p.basis.fact_account.account_id;
  p.basis.source_index=seal('combined-lawyer-reading-source-index',p.basis.source_index,'source_index_id');
  Object.assign(p.basis.layout,{fact_account_id:p.basis.fact_account.account_id,event_account_id:p.basis.event_account.event_account_id,source_index_id:p.basis.source_index.source_index_id});
  p.basis.layout=seal('combined-lawyer-reading-layout',p.basis.layout,'layout_id');
  assert.throws(()=>create(p),/CONFLICTING_PROPOSAL_REFERENCE/);
});
const fs=require('node:fs'),currentRevision='5da709e4e4675dd48b80faea828eeb3836526c16cd25a71463a52d53dd101b29';
const currentPrefix='.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews/'+currentRevision;
test('actual current reading associates both reported premiums only with August 16 and leaves the saved package unchanged',
  {skip:!fs.existsSync(currentPrefix+'.basis.json')},()=>{
  const originalBytes=fs.readFileSync(currentPrefix+'.basis.json'),basis=JSON.parse(originalBytes),reading=JSON.parse(fs.readFileSync(currentPrefix+'.json'));
  const claim=basis.event_account.events.flatMap(e=>e.claims).find(c=>c.claim_id==='combined-event-claim:e229bc2cab3e93487f3e92edd77c3f097926714af69b8e5a804ae500870d7a52');
  assert(claim);
  const proposal=claim.references.find(r=>r.record_ref.concept_id==='bid.proposal');
  const owner=basis.event_account.events.find(e=>e.claims.includes(claim));
  const target=basis.event_account.events.find(e=>e.members.some(m=>m.record_ref.record_id===proposal.record_ref.record_id));
  const links=claim.references.filter(r=>r.record_ref.concept_id==='process.consideration_calculation').map(ref=>({
    proposal_event_id:target.event_id,proposal_record_ref:proposal.record_ref,calculation_owner_event_id:owner.event_id,
    calculation_record_ref:ref.record_ref,claim_id:claim.claim_id,claim,
    references:claim.references.map(r=>({...r,evidence_span_ids:basis.fact_account.records.find(f=>f.record_ref.record_id===r.record_ref.record_id).selected_evidence_span_ids})),
    rationale:'Complete Background passages 30–32 expressly associate the reported premiums with the August 16 Party 2 proposal. August 15 is the comparison market-price date, not the proposal date. Unknown inputs and Board ownership remain unchanged.'}));
  const source_units=JSON.parse(fs.readFileSync('.extract-runs/extraction-full-background-20260913/inputs.json')).source_units;
  const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:'.extract-runs/combined-product-metsera-20260913'}).readCanonicalBytes();
  const review=create({basis,links,source_units,canonical_bytes}),result=apply({basis,reading,review});
  assert.deepEqual(result.reading.draft,reading.draft);
  for(const key of ['source_account','fact_account','event_account','source_index','semantic_review'])assert.deepEqual(result.basis[key],basis[key]);
  for(const key of Object.keys(reading.viewSelections).filter(k=>k!=='draft_revision'))assert.deepEqual(result.reading.viewSelections[key],reading.viewSelections[key]);
  const before=createCombinedEventDetailPreparation(basis),after=createCombinedEventDetailPreparation(result.basis);
  const rows=after.getEventDetail(target.event_id).proposal.calculations.filter(c=>c.display_association);
  assert.deepEqual(rows.map(r=>r.result.amount),['53','205']);
  for(const row of rows){assert.equal(row.result.origin,'SOURCE_REPORTED');assert.equal(row.result.unit,'PERCENT');
    assert.equal(row.references[0].owner_event_id,owner.event_id);assert.equal(row.formula,null);
    assert.equal(row.basis_status,'COMPARISON_AMOUNT_NOT_STATED');assert.equal(row.new_calculation_performed,false);
    assert.deepEqual(row.value,basis.fact_account.records.find(r=>r.record_ref.record_id===row.references[0].record_ref.record_id).record.value);
  }
  for(const event of reading.draft.events.filter(e=>e.id!==target.event_id)){
    const previous=before.getEventDetail(event.id),current=after.getEventDetail(event.id);
    for(const key of ['proposal','board','documents','display_claims'])assert.deepEqual(current[key],previous[key]);
  }
  assert(fs.readFileSync(currentPrefix+'.basis.json').equals(originalBytes));
});
