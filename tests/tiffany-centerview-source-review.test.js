'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../.extract-runs'),file=path.join(root,'tiffany-centerview-selected-20261019/application.json');
test('Tiffany Centerview review preserves the whole opinion value and all 408 other records',{skip:!fs.existsSync(file)},()=>{
 const read=f=>JSON.parse(fs.readFileSync(f)),before=read(path.join(root,'tiffany-negotiation-reference-selected-20261019-v2/source/application.json')).fact_account,after=read(file).fact_account;
 const id='candidate:685a26c4816b9c3afaf499ada53232ead20df307e9f9c3a81a163c90c7678bf7',old=before.records.find(r=>r.record_ref.record_id===id),replacement=after.records.find(r=>r.draft_correction_lineage?.original_record_ref.record_id===id);assert(old&&replacement);
 assert.equal(after.records.length,409);assert.deepEqual(replacement.record.value,old.record.value);assert.deepEqual(replacement.draft_correction_lineage.original_value,old.record.value);
 assert.equal(replacement.record.value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');assert.equal(replacement.record.value.written_opinion_date,'October 28, 2020');assert(replacement.record.value.qualifications.includes('Other than excluded shares'));
 assert(old.selected_evidence_span_ids.every(e=>replacement.selected_evidence_span_ids.includes(e)));
 for(const row of before.records)if(row!==old){const next=structuredClone(after.records.find(r=>r.record_ref.record_id===row.record_ref.record_id));assert(next);next.history_reference.source_account_id=row.history_reference.source_account_id;assert.deepEqual(next,row);}
 const review=read(path.join(root,'tiffany-centerview-bounded-review-20261019/review.json'));assert.equal(review.validation.findings[0].field_support.length,11);assert.equal(review.validation.findings[0].evidence_state,'SUPPORTED');assert.deepEqual(review.validation.findings[0].validation_errors,[]);assert.deepEqual(review.validation.audit_proposals,[]);
 const response=read(path.join(root,'tiffany-centerview-bounded-review-20261019/response.json'));const q=response.output.findings[0].field_support.find(r=>r.json_pointer==='/qualifications/0');assert(q.citations[0].quotation.startsWith('Centerview rendered its oral opinion'));
});
