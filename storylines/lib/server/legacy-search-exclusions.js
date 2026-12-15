'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bytesHash=value=>createHash('sha256').update(value).digest('hex');
const exact=(value,keys)=>assert.deepEqual(Object.keys(value||{}).sort(),keys.sort(),'LEGACY_SEARCH_EXCLUSION_FIELDS_INVALID');
const IDS=Object.freeze([
  'candidate:b67047f9ecf1749f1e5bcb27c9ac2168fd01ee33788d201d73f8a630aa9d4c43',
  'candidate:d1f5759b7fd92d6d66f28e5836159170fe6343a2cbb781712823280a382d9921',
  'candidate:da61cc798ef55fee86d6e8e0a1f833c208f664df68f67f3624d91bacea42d523'
]);

function verifyReview({basisBytes,registration,parent,review}){
  const basis=JSON.parse(basisBytes),{review_id,...body}=review||{};
  exact(body,['schema','registration_id','reading_revision','basis_sha256','parent_index_id','parent_index_sha256',
    'parent_receipt_sha256','prior_coverage_binding','prior_coverage','current_grouping_preparation_id','entries',
    'reviewer_kind','reviewer_id','independent_reviewer_id','human_review','fact_acceptance']);
  assert.equal(body.schema,'reviewed-legacy-search-exclusions/1');
  assert.equal(review_id,contentId('legacy-search-exclusion-review',body),'LEGACY_SEARCH_EXCLUSION_REVIEW_CHANGED');
  assert.equal(registration.registration_key,'metsera-board-detail-consolidated-local-20261027','LEGACY_SEARCH_EXCLUSION_SCOPE_INVALID');
  assert.equal(body.registration_id,registration.registration_id,'LEGACY_SEARCH_EXCLUSION_REGISTRATION_CHANGED');
  assert.equal(body.reading_revision,registration.reading_revision,'LEGACY_SEARCH_EXCLUSION_REVISION_CHANGED');
  assert.equal(body.basis_sha256,bytesHash(basisBytes),'LEGACY_SEARCH_EXCLUSION_BASIS_CHANGED');
  assert.equal(body.parent_index_id,parent.index.index_id,'LEGACY_SEARCH_EXCLUSION_PARENT_CHANGED');
  assert.equal(body.parent_index_sha256,hash(parent.index),'LEGACY_SEARCH_EXCLUSION_PARENT_CHANGED');
  assert(/^[a-f0-9]{64}$/.test(body.parent_receipt_sha256),'LEGACY_SEARCH_EXCLUSION_PARENT_REQUIRED');
  assert.equal(body.reviewer_kind,'AGENT_SOURCE_REVIEW');assert.equal(body.human_review,'NOT_REVIEWED');assert.equal(body.fact_acceptance,false);
  assert(typeof body.reviewer_id==='string'&&body.reviewer_id.trim()&&typeof body.independent_reviewer_id==='string'
    &&body.independent_reviewer_id.trim()&&body.reviewer_id!==body.independent_reviewer_id,'LEGACY_SEARCH_EXCLUSION_REVIEWERS_REQUIRED');
  assert(!basis.reviewed_grouping_binding&&!basis.grouping_coverage&&!parent.index.grouping_search_eligibility
    &&!parent.index.legacy_search_exclusions,'LEGACY_SEARCH_EXCLUSION_SCOPE_INVALID');
  const {binding_id,...binding}=body.prior_coverage_binding;
  assert.equal(binding_id,contentId('reviewed-grouping-reading-basis',binding),'LEGACY_SEARCH_EXCLUSION_PRIOR_CHANGED');
  assert.equal(body.prior_coverage.schema,'metsera-cumulative-grouping-coverage/1');
  assert.equal(binding.coverage_audit_id,contentId('metsera-cumulative-grouping-coverage',body.prior_coverage),'LEGACY_SEARCH_EXCLUSION_PRIOR_CHANGED');
  for(const key of ['fact_account_id','source_account_id','event_account_id'])assert.equal(binding[key],body.prior_coverage[key]);
  assert.equal(binding.grouping_preparation_id,body.prior_coverage.preparation_id);
  assert.equal(body.prior_coverage.counts.PENDING,0);assert.equal(body.prior_coverage.human_review,'NOT_REVIEWED');assert.equal(body.prior_coverage.fact_acceptance,false);
  assert.equal(body.current_grouping_preparation_id,basis.successor_grouping?.preparation_id,'LEGACY_SEARCH_EXCLUSION_GROUPING_CHANGED');
  assert.equal(parent.index.fact_account_id,basis.fact_account.account_id);assert.equal(parent.index.source_account_id,basis.fact_account.source_account_id);
  assert.deepEqual(body.entries.map(row=>row.record_ref.record_id).sort(),[...IDS].sort(),'LEGACY_SEARCH_EXCLUSION_SCOPE_INVALID');
  for(const entry of body.entries){
    exact(entry,['record_ref','source_proof','rationale']);assert(typeof entry.rationale==='string'&&entry.rationale.trim());
    const id=entry.record_ref.record_id,prior=body.prior_coverage.records.find(row=>row.record_ref.record_id===id);
    const fact=basis.fact_account.records.find(row=>row.record_ref.record_id===id),row=parent.index.records.find(row=>row.record_ref.record_id===id);
    assert(prior&&fact&&row,'LEGACY_SEARCH_EXCLUSION_RECORD_MISSING');assert.equal(prior.state,'UNRESOLVED_HELD');
    assert.deepEqual(entry.record_ref,prior.record_ref,'LEGACY_SEARCH_EXCLUSION_REVISION_CHANGED');
    assert.deepEqual(entry.record_ref,fact.record_ref,'LEGACY_SEARCH_EXCLUSION_REVISION_CHANGED');
    assert.deepEqual(entry.record_ref,row.record_ref,'LEGACY_SEARCH_EXCLUSION_REVISION_CHANGED');
    assert.equal(row.owner_event_id,null);assert.deepEqual(row.context_event_ids,[]);assert.equal(row.coded_search_eligible,true);
    for(const account of [basis.event_account,basis.successor_grouping.event_account])assert(!account.events.some(event=>
      [...event.members,...event.context].some(member=>member.record_ref.record_id===id)),'LEGACY_SEARCH_EXCLUSION_NOW_USED');
    const passages=parent.index.background_passages.filter(passage=>row.source.some(source=>source.source_unit_id===passage.source_unit_id));
    assert(passages.length>0);assert.deepEqual(entry.source_proof,passages.map(passage=>({source_index:passage.source_index,
      source_unit_id:passage.source_unit_id,text_sha256:bytesHash(passage.text)})),'LEGACY_SEARCH_EXCLUSION_SOURCE_CHANGED');
    assert(row.source.every(source=>passages.some(passage=>passage.source_unit_id===source.source_unit_id
      &&passage.text.includes(source.quotation))),'LEGACY_SEARCH_EXCLUSION_QUOTATION_CHANGED');
  }
  return IDS;
}

function applyLegacySearchExclusions(input){
  const ids=new Set(verifyReview(input)),next=structuredClone(input.parent);
  for(const row of next.index.records)if(ids.has(row.record_ref.record_id))row.coded_search_eligible=false;
  next.index.legacy_search_exclusions={review_id:input.review.review_id,excluded_record_refs:input.review.entries.map(row=>structuredClone(row.record_ref))};
  delete next.index.index_id;next.index.index_id=contentId('combined-search-index',next.index);
  delete next.preparation.preparation_id;next.preparation.index_id=next.index.index_id;
  next.preparation.files['search-index.json']=hash(next.index);
  next.preparation.preparation_id=contentId(next.preparation.schema==='combined-search-preparation/1'?'combined-search-preparation':'metsera-combined-search-preparation',next.preparation);
  return next;
}
function verifyLegacySearchExclusions({prepared,...input}){
  assert.deepEqual(prepared,applyLegacySearchExclusions(input),'LEGACY_SEARCH_EXCLUSION_SUCCESSOR_CHANGED');
}
module.exports={applyLegacySearchExclusions,verifyLegacySearchExclusions};
