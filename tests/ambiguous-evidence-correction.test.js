'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {verifyQuotation}=require('../lib/storylines/phase1a-analysis');
const {prepareBoundedSourceReviewCorrection:prepare,reviewedUniquePrimarySpan}=require('../lib/server/bounded-source-review-correction');
const selector=require('../lib/server/draft-correction-selection');
function fixture(){
 const text='Counsel reviewed the terms. The bank valued the terms.';
 const originalUnit={document_id:'document',source_unit_id:'unit',start_byte:0,end_byte:Buffer.byteLength(text),text};
 return {candidate:{source_unit_id:'unit',evidence:verifyQuotation(originalUnit,'the terms.')},originalUnit,
  reviewedSpan:verifyQuotation(originalUnit,'Counsel reviewed the terms.')};
}
test('a repeated quotation needs an exact larger quotation from the same original passage',()=>{
 const input=fixture(),before=structuredClone(input);assert.deepEqual(reviewedUniquePrimarySpan(input),input.reviewedSpan);assert.deepEqual(input,before);
 for(const mutate of [x=>x.reviewedSpan.source_unit_id='foreign',x=>x.reviewedSpan.start_byte++,
  x=>x.reviewedSpan.quotation='the terms.',x=>x.reviewedSpan.quotation='The bank',
  x=>x.candidate.evidence=verifyQuotation(x.originalUnit,'Counsel'),x=>x.originalUnit.text='changed']){
  const input=fixture();mutate(input);assert.throws(()=>reviewedUniquePrimarySpan(input));
 }
});
const directory='.extract-runs/taleo-ambiguous-advice-review-20261019';
const available=fs.existsSync(directory+'/review.json');
function actual(){
 const input=JSON.parse(fs.readFileSync(directory+'/input.json')),request=JSON.parse(fs.readFileSync(directory+'/request.json'));
 const output=JSON.parse(fs.readFileSync(directory+'/response.json')).output;
 const candidate=input.snapshot.candidates.find(c=>c.candidate_id===input.selections[0]);
 const revision=input.snapshot.revisions.find(r=>r.candidate_id===candidate.candidate_id);
 const reviewed=JSON.parse(fs.readFileSync(directory+'/review.json'));
 const proof=reviewed.validation.evidence_spans.find(e=>e.source_unit_id===candidate.source_unit_id);
 return {snapshot:input.snapshot,request,output,candidate_id:candidate.candidate_id,revision_id:revision.revision_id,
  replacement_primary_evidence_span_id:proof.evidence_span_id};
}
test('saved ambiguous advice requires explicit new proof and complete fresh support, leaving original untouched',{skip:!available},async()=>{
 const input=actual(),before=structuredClone(input);assert.throws(()=>prepare({...input,replacement_primary_evidence_span_id:null}));
 const correction=prepare(input);assert.deepEqual(input,before);assert.deepEqual(correction.original_value,correction.proposed_value);
 assert.equal(correction.original_primary_evidence.verification_state,'AMBIGUOUS_MATCH');assert.equal(correction.evidence[0].verification_state,'EXACT_UNIQUE_MATCH');
 const review={version:'ordered-source-repair-review/1',state:'SOURCE_REVIEWED_NOT_ACCEPTED',correction_id:correction.correction_id,
  request_digest:correction.request_digest,response_digest:correction.response_digest,reviewed_operations:[{candidate_id:input.candidate_id,
   field:'bounded_source_review',status:'SOURCE_SUPPORTED',evidence_span_ids:correction.evidence.map(e=>e.evidence_span_id),explanation:'Offline regression, not acceptance.'}],
  reviewer_kind:'INDEPENDENT_AGENT_SOURCE_REVIEW',human_acceptance:false,publication:false};
 const selection=selector.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction,source_review:review,expected_review_id:contentId('draft-correction-source-review',review)});
 assert.equal(selection.records[0].structural_hold_repair,true);assert.equal(selection.records[0].checks.model,'NOT_CHECKED');
 const priorConfig=JSON.parse(fs.readFileSync('.extract-runs/taleo-status-selected-draft-20261019-v2/config.json'));
 const priorCorrection=JSON.parse(fs.readFileSync(priorConfig.correction_file)),priorReview=JSON.parse(fs.readFileSync(priorConfig.source_review_file));
 const prior=selector.prepareDraftCorrectionSelection({snapshot:input.snapshot,correction:priorCorrection,source_review:priorReview,expected_review_id:priorConfig.expected_review_id});
 const {prepareDraftCorrectionSource}=require('../scripts/experiments/prepare-draft-correction-source.cjs');
 const args={product_directory:priorConfig.product_directory,selected_audit:priorConfig.selected_audit};
 const original=await prepareDraftCorrectionSource({...args,selections:[prior],source_review_ids:[prior.source_review_id]});
 const applied=await prepareDraftCorrectionSource({...args,selections:[prior,selection],source_review_ids:[prior.source_review_id,selection.source_review_id]});
 assert.equal(original.application.fact_account.held_records.length,1);assert.equal(applied.application.fact_account.held_records.length,0);
 assert.equal(applied.application.fact_account.records.length,original.application.fact_account.records.length+1);
 const restored=applied.application.fact_account.records.find(r=>r.draft_correction_lineage?.structural_hold_repair);
 assert.deepEqual(restored.record.value,correction.original_value);assert.equal(restored.checks.model.state,'NOT_CHECKED');
 assert.equal(restored.checks.human.state,'NOT_REVIEWED');assert.equal(restored.draft_correction_lineage.original_checks.structural.state,'FAIL');
 for(const row of original.application.fact_account.records){
  const next=structuredClone(applied.application.fact_account.records.find(r=>r.record_ref.record_id===row.record_ref.record_id));
  assert(next);next.history_reference.source_account_id=row.history_reference.source_account_id;assert.deepEqual(next,row);
 }
 const originalCandidate=applied.base_input.snapshot.candidates.find(c=>c.candidate_id===input.candidate_id);
 assert.deepEqual(originalCandidate.evidence,correction.original_primary_evidence);
 const occurrence=[...applied.application.source_account.dated_occurrences,...applied.application.source_account.uncertain_occurrences]
  .filter(row=>row.records.some(r=>r.record_id===restored.record_ref.record_id));
 assert.equal(occurrence.length,1);assert.equal(occurrence[0].occurrence_id,restored.record_ref.occurrence_id);
 for(const mutate of [x=>x.replacement_primary_evidence_span_id='foreign',x=>x.output.findings[0].field_support.pop(),
  x=>x.output.findings[0].concept_fit.state='UNCERTAIN']){const x=actual();mutate(x);assert.throws(()=>prepare(x));}
});
