'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createDualProofValuationAssociation:create}=require('../lib/server/combined-valuation-association-proof');
test('actual four reported valuations preserve every card, Board ownership, unknown inputs and both proof sources',()=>{
  const result=require('../scripts/experiments/prepare-metsera-board-valuation-successor.cjs').prepare();
  assert.equal(result.verification.event_count,119);assert.equal(result.verification.source_count,95);
  const rows=result.verification.changes.flatMap(row=>row.calculations);
  assert.deepEqual(rows.map(row=>row.result.amount),['51.64','51.73','59.46','59.62']);
  assert(rows.every(row=>row.display_association.calculation_owner_event_id===result.review.proofs[0].valuation.event_id));
  for(const row of rows){assert.equal(row.result.basis,'PER_SHARE');assert.equal(row.result.origin,'SOURCE_REPORTED');
    assert.equal(row.formula,null);assert.equal(row.new_calculation_performed,false);assert.match(row.value.subject,/risk-adjusted net present value/i);
    assert.match(row.value.subject,/Forecasts/);assert.deepEqual(row.value.inputs,[]);}
  assert.equal(result.basis.event_account.event_account_id,result.review.proofs[0].event_account_id);
});
test('earlier same-date Party1 indication cannot replace the adjusted proposal identity witness',()=>{
  const packet=require('../.extract-runs/metsera-sep21-valuation-evidence-20261018.json');
  const basis=JSON.parse(fs.readFileSync(packet.basis_path)),link=structuredClone(packet.links[2]);
  const wrong=basis.event_account.events.find(e=>e.event_id.startsWith('occurrence:d2f09ec7'));
  assert(wrong);const selection=basis.layout.events.find(e=>e.event_id===wrong.event_id);
  const claim=wrong.claims.find(c=>selection.claims.some(p=>p.claim_id===c.claim_id)&&wrong.presentation.displayable_claim_ids.includes(c.claim_id)
    &&c.references.some(r=>r.record_ref.record_id===wrong.anchor.record_ref.record_id));assert(claim);
  link.target_event_id=wrong.event_id;link.target_record_ref=structuredClone(wrong.anchor.record_ref);
  link.identity={event_id:wrong.event_id,claim:structuredClone(claim),references:claim.references.map(ref=>({record_ref:ref.record_ref,
    evidence_span_ids:basis.fact_account.records.find(row=>row.record_ref.record_id===ref.record_ref.record_id).selected_evidence_span_ids}))};
  const source_units=JSON.parse(fs.readFileSync(packet.source_inputs_path)).source_units;
  const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:packet.canonical_bundle_directory}).readCanonicalBytes();
  for(const name of [link.proposal_name,'Proposal','September 20'])assert.throws(()=>create({basis,link:{...link,proposal_name:name},source_units,canonical_bytes}),/IDENTITY_INVALID/);
});
