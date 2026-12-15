'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedReferenceLimitations}=require('../lib/server/combined-reference-limitations');
const sha=x=>createHash('sha256').update(x).digest('hex');
test('default reference limitations remain identical and unverified correction input refuses',()=>{
  const f=fixture();assert.deepEqual(buildCombinedReferenceLimitations(f),buildCombinedReferenceLimitations({...f,draft_correction_input:null}));
  assert.throws(()=>buildCombinedReferenceLimitations({...f,draft_correction_input:{}}));
});
function seal(f) {
  delete f.snapshot.analysis_snapshot_id;f.snapshot.analysis_snapshot_id=contentId('analysis-snapshot',f.snapshot);
  f.fact_account.source_binding.analysis_snapshot_id=f.snapshot.analysis_snapshot_id;
  delete f.fact_account.account_id;f.fact_account.account_id=contentId('combined-fact-account',f.fact_account);return f;
}
function fixture() {
  const bytes=Buffer.from('Both offers were considered.'),unit={source_unit_id:'u1',document_id:'d1',start_byte:0,end_byte:bytes.length};
  const evidence={document_id:'d1',source_unit_id:'u1',start_byte:0,end_byte:bytes.length,quotation:bytes.toString(),quotation_sha256:sha(bytes),verification_state:'EXACT_UNIQUE_MATCH'};
  evidence.evidence_span_id=contentId('evidence-span',evidence);
  const body={reference_text:'Other offer belongs to an earlier source.',related_candidate_id:'c1',document_id:'d1',source_unit_id:'u1',evidence_span_id:evidence.evidence_span_id};
  const issue={...body,unresolved_reference_id:contentId('unresolved-reference',body),evidence,state:'UNRESOLVED'};
  return seal({canonical_bytes:bytes,source_units:[{index:0,source_unit_id:'u1',text:bytes.toString()}],snapshot:{documents:[{document_id:'d1',canonical_sha256:sha(bytes),canonical_byte_derivation:{canonical_byte_length:bytes.length}}],
    source_units:[unit],candidates:[{candidate_id:'c1',concept_id:'bid.collective_offer_label'}],unresolved_references:[issue]},fact_account:{source_account_id:'s1',source_binding:{document_id:'d1',canonical_sha256:sha(bytes),background_range:{source_unit_ids:['u1'],start_byte:0,end_byte:bytes.length,text_sha256:sha(bytes)}},records:[{record_ref:{record_id:'c1',concept_id:'bid.collective_offer_label',selected_revision_id:'r1'},selected_evidence_span_ids:[evidence.evidence_span_id]}]}});
}
test('exact original owner binds current selected revision without inferred field or reference completion',()=>{
  const f=fixture(),before=JSON.stringify(f),r=buildCombinedReferenceLimitations(f);
  assert.equal(JSON.stringify(f),before);assert.equal(r.items.length,1);assert.deepEqual(r.items[0].related_record_ref,f.fact_account.records[0].record_ref);
  assert.equal(r.items[0].recorded_field,null);assert.equal(r.items[0].reference_list_complete,false);assert.equal(r.items[0].current_selected_evidence,true);
  assert.equal(r.fact_acceptance,false);const {reference_limitations_id,...body}=r;assert.equal(reference_limitations_id,contentId('combined-reference-limitations',body));
});
test('missing selected owner remains unbound, never attaches by shared source',()=>{
  const f=fixture();f.fact_account.records=[];seal(f);const r=buildCombinedReferenceLimitations(f);
  assert.equal(r.items.length,0);assert.equal(r.unbound_items[0].original_candidate_id,'c1');assert.equal(r.unbound_items[0].related_record_ref,null);
});
test('historical unresolved evidence is retained without claiming current support',()=>{
  const f=fixture();f.fact_account.records[0].selected_evidence_span_ids=['different'];seal(f);
  assert.equal(buildCombinedReferenceLimitations(f).items[0].current_selected_evidence,false);
});
test('saved field metadata is copied only where the original issue recorded it',()=>{
  const f=fixture(),issue=f.snapshot.unresolved_references[0];issue.source_anchor_issue={field:'member_bid_references',reference_index:1};
  const {unresolved_reference_id,evidence,state,...body}=issue;issue.unresolved_reference_id=contentId('unresolved-reference',body);seal(f);
  assert.equal(buildCombinedReferenceLimitations(f).items[0].recorded_field,'member_bid_references');
});
test('snapshot, fact revision, source text and canonical bytes cannot be rebound silently',()=>{
  for(const mutate of [f=>f.snapshot.candidates[0].concept_id='other',f=>f.fact_account.records[0].record_ref.selected_revision_id='other',
    f=>f.source_units[0].text='Other text',f=>f.canonical_bytes[0]=88]) {const f=fixture();mutate(f);assert.throws(()=>buildCombinedReferenceLimitations(f));}
});
test('source evidence bytes and exact original owner are checked even after resealing outer accounts',()=>{
  for(const mutate of [f=>f.snapshot.unresolved_references[0].evidence.start_byte=1,
    f=>f.snapshot.unresolved_references[0].related_candidate_id='unknown']) {
    const f=fixture();mutate(f);const i=f.snapshot.unresolved_references[0],{evidence_span_id,...eb}=i.evidence;
    i.evidence.evidence_span_id=contentId('evidence-span',eb);i.evidence_span_id=i.evidence.evidence_span_id;
    const {unresolved_reference_id,evidence,state,...ib}=i;i.unresolved_reference_id=contentId('unresolved-reference',ib);seal(f);
    assert.throws(()=>buildCombinedReferenceLimitations(f));
  }
});
