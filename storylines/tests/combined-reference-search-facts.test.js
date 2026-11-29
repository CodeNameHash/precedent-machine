'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,seal,hash}=require('./helpers/combined-semantic-review-fixture');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {buildCombinedReferenceLimitations}=require('../lib/server/combined-reference-limitations');
const {projectReferenceSearchFacts}=require('../lib/server/combined-reference-search-facts');
const fs=require('node:fs'),path=require('node:path');
const savedBasis=path.resolve(__dirname,'../.extract-runs/taleo-reading-61-grouped-20261019/basis.json');
test('corrected Taleo search requires rechecked selection and retains all 61 events and 40 passages',
 {skip:!fs.existsSync(savedBasis)},async()=>{
  const basis=JSON.parse(fs.readFileSync(savedBasis)),before=JSON.stringify(basis);
  const checked=await require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
  const directory=path.resolve(__dirname,'../.extract-runs/taleo-selected-audit-source-package-20261019');
  const snapshot=require('../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true})
    .getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
  const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory}).readCanonicalBytes();
  const prepare=require('../scripts/experiments/prepare-existing-deal-search.cjs').prepareExistingDealSearch;
  assert.throws(()=>prepare({basis,snapshot,canonical_bytes}),/RECORD_BINDING_INVALID/);
  const result=prepare({basis:checked.basis,snapshot,canonical_bytes});checked.verify();
  assert.equal(result.index.events.length,61);assert.equal(result.index.records.length,153);
  assert.equal(result.index.background_passages.length,40);
  assert.equal(result.index.index_id,'combined-search-index:968d1f5b2a141b95f3361c494f89eb3f2bf0e27917f1bf13d3985bd45f2e5c4f');
  const legacy=structuredClone(result.index);delete legacy.index_id;
  for(const row of legacy.records.filter(row=>row.record_ref.concept_id==='process.aggregate_activity')){
    const names=row.value.known_participants||[];
    if(names.length){
      assert.deepEqual(row.party_values.slice(-names.length),names);
      row.party_values=row.party_values.slice(0,-names.length);
    }
  }
  assert.equal(contentId('combined-search-index',legacy),'combined-search-index:52e7110a9df70cb1e7739a049757b9a698f6f6b21503d44e6bacc82367aecd91');
  const search=query=>require('../lib/server/combined-search').searchCombinedAccount({index:result.index,
    expected_index_id:result.index.index_id,query:{text:null,concept_id:null,party:null,date_from:'2012-01-13',date_to:'2012-01-13',limit:50,cursor:null,...query}});
  assert.equal(search({text:'status'}).results.length,1);
  assert.equal(search({concept_id:'adviser.advice'}).results.length,0);
  assert.equal(JSON.stringify(basis),before);
  assert(!JSON.stringify(result).includes('draft_correction_input'));
  assert.throws(()=>prepare({basis:{...basis,draft_correction_input:{}},snapshot,canonical_bytes}));
  const changed=structuredClone(basis);changed.fact_account.records[0].record.value.subject='Changed';
  await assert.rejects(require('../scripts/experiments/load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(changed));
 });
function input(field){
  const data=fixture(),unit=data.snapshot.source_units[1],record=data.fact_account.records[1];
  const quotation=data.canonical_bytes.subarray(unit.start_byte,unit.end_byte).toString('utf8');
  const evidence=seal('evidence-span',{...unit,quotation,quotation_sha256:hash(Buffer.from(quotation)),verification_state:'EXACT_UNIQUE_MATCH'},'evidence_span_id');
  const issue={document_id:unit.document_id,source_unit_id:unit.source_unit_id,evidence_span_id:evidence.evidence_span_id,
    related_candidate_id:record.record_ref.record_id,reference_text:'This reference needs checking.',
    ...(field?{source_anchor_issue:{field,reference_index:null}}:{})};
  data.snapshot.documents=[{document_id:unit.document_id,canonical_sha256:hash(data.canonical_bytes),
    canonical_byte_derivation:{canonical_byte_length:data.canonical_bytes.length}}];
  data.snapshot.unresolved_references=[{...issue,unresolved_reference_id:contentId('unresolved-reference',issue),evidence,state:'UNRESOLVED'}];
  data.snapshot=seal('analysis-snapshot',data.snapshot,'analysis_snapshot_id');
  data.source_account.analysis_snapshot_id=data.snapshot.analysis_snapshot_id;
  data.fact_account.source_account_id=contentId('ordinary-chronological-account',data.source_account);
  data.fact_account.source_binding.analysis_snapshot_id=data.snapshot.analysis_snapshot_id;
  record.selected_evidence_span_ids=[evidence.evidence_span_id];record.record.evidence_span_ids=[evidence.evidence_span_id];
  data.fact_account=seal('combined-fact-account',data.fact_account,'account_id');
  const source_units=data.snapshot.source_units.map((u,index)=>({...u,index,text:data.canonical_bytes.subarray(u.start_byte,u.end_byte).toString('utf8')}));
  return {...data,reference_limitations:buildCombinedReferenceLimitations({...data,source_units}),
    background_source:{snapshot:data.snapshot,canonical_bytes:data.canonical_bytes}};
}
test('a recorded field warning withholds only that field and preserves source and owner',()=>{
  for(const field of ['engagement_date','adviser']){
    const data=input(field),before=JSON.stringify(data),result=projectReferenceSearchFacts(data),row=result.records[1];
    assert.equal(row.safe_value[field],null);assert.equal(row.held_fields.length,1);assert.equal(row.held_fields[0].field,field);
    assert.equal(row.safe_value[field==='adviser'?'engagement_date':'adviser'],field==='adviser'?'2025-09-21':'BofA');
    assert.deepEqual(row.reference_limitations[0].related_record_ref,row.record_ref);
    assert.equal(row.reference_limitations[0].current_selected_evidence,true);assert.equal(JSON.stringify(data),before);
  }
});
test('concept holds exclude the record, but an unscoped reference warning does not',()=>{
  const held=projectReferenceSearchFacts(input('concept_id'));assert.equal(held.excluded_records.length,1);
  assert.equal(held.excluded_records[0].record_ref.concept_id,'adviser.engagement');
  const unscoped=projectReferenceSearchFacts(input(null));assert.equal(unscoped.excluded_records.length,0);
  assert.equal(unscoped.records[1].safe_value.adviser,'BofA');assert.deepEqual(unscoped.records[1].held_fields,[]);
});
