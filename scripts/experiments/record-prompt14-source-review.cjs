'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const key=process.argv[2];assert(['qts','tiffany'].includes(key));
const root=path.resolve(__dirname,'../..'),directory=path.join(root,'.extract-runs',key==='qts'?'qts-profile210-role-source-audit-20261019-prompt14':'tiffany-ordinary-role-source-audit-20261019-prompt14');
const read=n=>JSON.parse(fs.readFileSync(path.join(directory,n))),prepared=read('prepared.json'),snapshot=read('snapshot.json'),raw=read('response.json').output;
const originalRequest=JSON.parse(fs.readFileSync(Object.keys(prepared.input_hashes).find(n=>n.endsWith('/request.json'))));
let review;
if(key==='tiffany'){
  const bid=snapshot.candidates.find(c=>c.concept_id==='bid.proposal');
  assert.equal(bid.field_evidence.bidder.origin,'PRIOR_CONTEXT');
  assert.equal(bid.field_evidence.bidder.evidence_span_ids.length,1);
  const role=originalRequest.section_context.prior_source_evidence.sources.find(s=>s.evidence.evidence_span_id===bid.field_evidence.bidder.evidence_span_ids[0]).evidence;
  const support=raw.findings.find(f=>f.candidate_id===bid.candidate_id).field_support.find(s=>s.json_pointer==='/bidder');
  assert.equal(support.origin,'MULTI_UNIT_COMPOSITION');
  const prior=support.citations.find(c=>c.source_unit_id===role.source_unit_id);
  assert(prior&&role.quotation.includes(prior.quotation));
  assert(prior.quotation.includes('Antonio Belloni, Group Managing Director of Parent'));
  assert(support.citations.some(c=>c.source_unit_id===bid.source_unit_id&&c.quotation.includes('$131.00')));
  const ownerless=snapshot.candidates.find(c=>c.concept_id==='negotiation.event'&&c.value.position_owner===null);
  assert(ownerless&&ownerless.disposition==='review_queue');
  review={finding:'All five values retain source support. Parent attribution combines the current Belloni proposal with the exact earlier role passage already cited by extraction. The prior role is manually checked, not inferred from the comparator.',
    role_evidence_span_id:role.evidence_span_id,role_source_unit_id:role.source_unit_id,audit_role_quotation:prior.quotation,
    retained_issues:['The first $131.50 discussion remains structurally incomplete with no position owner. No owner is inferred.', 'Parent would consider accepting $131.50 is not acceptance. The 2019 proposal binding description is not transferred.']};
}else{
  const bid=snapshot.candidates.find(c=>c.concept_id==='bid.proposal');
  const calculations=snapshot.candidates.filter(c=>c.concept_id==='process.consideration_calculation');assert.equal(calculations.length,2);
  for(const c of calculations){assert.equal(c.value.related_event_references.length,1);const ref=c.value.related_event_references[0];
    assert.equal(ref.kind,'SOURCE_ANCHOR');assert.equal(ref.concept_id,'bid.proposal');assert.equal(ref.source_unit_id,bid.source_unit_id);assert.equal(ref.evidence_span_id,bid.evidence.evidence_span_id);
    const finding=raw.findings.find(f=>f.candidate_id===c.candidate_id);assert(finding.field_support.some(s=>s.json_pointer.startsWith('/related_event_references/0')));
  }
  review={finding:'Both source-reported 19% premiums retain distinct comparisons, qualifiers and exact source references to the same Blackstone bid. These references are not promoted to selected event ownership. No arithmetic verification or inferred VWAP amount.',
    retained_issues:['market.closing_price remains an open-world concept. Source support does not settle its classification.']};
}
saveExclusive(path.join(directory,'source-review.json'),{schema:'independent-prompt14-source-review/1',
  input_hashes:Object.fromEntries(['prepared.json','response.json','checked.json','snapshot.json','field-origin-comparison.json'].map(n=>[n,createHash('sha256').update(fs.readFileSync(path.join(directory,n))).digest('hex')])),
  ...review,comparator_scope:'Zero mismatches means no covered CURRENT_EVIDENCE versus OTHER_UNIT_CONTEXT or MULTI_UNIT_COMPOSITION disagreement. It does not verify every origin.',
  original_records_changed:false,selected_records:0,acceptance:false,publication:false});
console.log(directory);
