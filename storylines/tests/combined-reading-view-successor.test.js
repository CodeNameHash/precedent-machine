'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),directory=path.join(root,'.extract-runs/combined-reading-view-reviews-20260914');
const present=fs.existsSync(path.join(directory,'successor-binding-v1.json'));
test('source-checked adviser and document views bind the full119 successor without changing original facts or claims',{skip:!present},()=>{
  const read=name=>JSON.parse(fs.readFileSync(name));
  const baseline=path.join(root,'.extract-runs/combined-account-summary-successor-baseline-20260914');
  const basis=read(path.join(baseline,'basis.json')),reading=read(path.join(baseline,'reading.json'));
  const identity=read(path.join(directory,'adviser-identity-links-successor-v1.json')),
    review=read(path.join(directory,'document-history-review-successor-v1.json')),binding=read(path.join(directory,'successor-binding-v1.json'));
  assert.equal(identity.fact_account_id,basis.fact_account.account_id);assert.equal(review.fact_account_id,basis.fact_account.account_id);
  assert.equal(binding.current_fact_account_id,basis.fact_account.account_id);
  assert.equal(binding.recorded_generation_reuse_receipt_id,basis.generation_reuse_receipt.receipt_id);
  assert.equal(binding.unchanged_selected_record_ids.length,40);assert.equal(binding.claim_bindings.length,14);
  const {deriveCombinedReadingViews}=require('../lib/server/combined-reading-views');
  const derived=deriveCombinedReadingViews({basis,adviser_identity_links:identity});
  const input={basis:{...basis,layout:derived.layout,adviser_identity_links:identity},reading:{...reading,...derived.reading,layout:derived.layout},review};
  const result=require('../lib/server/combined-reading-classifications').applyReviewedDocumentHistory(input);
  assert.equal(result.reading.draft.events.length,119);assert.equal(result.reading.viewSelections.documents.length,15);
  assert.deepEqual(result.basis.fact_account,basis.fact_account);assert.deepEqual(result.basis.event_account,basis.event_account);
  assert.deepEqual(result.reading.generation_lineage,reading.generation_lineage);
  const letters=result.reading.viewSelections.documents.find(row=>row.identity_labels?.length===2);
  assert.ok(letters);assert.deepEqual(letters.identity_labels.map(row=>row.label),['Goldman Sachs','Guggenheim Securities']);
  assert.equal(letters.record_ids.length,2);assert.notEqual(...letters.record_ids);
  assert.equal(result.reading.viewSelections.advisers.filter(row=>row.kind==='ATTENDANCE_ONLY').length,0);
  assert.equal(result.reading.viewSelections.advisers.reduce((sum,row)=>sum+row.attendance_items.length,0),19);
  assert.deepEqual(require('../lib/storylines/lawyer-reading-selections').inspectViewSelections(result.reading.viewSelections,result.reading.draft,result.reading.revision),[]);
  const draft=result.reading.draft,rows=new Map(draft.events.flatMap(event=>Object.values(event.detail).flat().map(row=>[row.id,row])));
  for(const id of letters.record_ids){assert.match(rows.get(id).text,/separate engagement letter on September 21, 2025/);assert.deepEqual(rows.get(id).source_units,[7]);}
  const wrong=structuredClone(result.reading.viewSelections);wrong.documents.find(row=>row.identity_labels?.length===2).identity_labels[0].record_id='foreign';
  assert.ok(require('../lib/storylines/lawyer-reading-selections').inspectViewSelections(wrong,draft,result.reading.revision).length);
});
