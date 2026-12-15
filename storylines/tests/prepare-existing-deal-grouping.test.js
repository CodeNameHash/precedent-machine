'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {prepareExistingDealGrouping}=require('../scripts/experiments/prepare-existing-deal-grouping.cjs');
const product=path.resolve(__dirname,'../.extract-runs/taleo-reconciliation-only-20261019');
const outline=path.resolve(__dirname,'../.extract-runs/taleo-source-outline-20261019-v2');
const snapshotFile=path.resolve(__dirname,'../.extract-runs/taleo-candidate-review-20261019-v3/snapshot.json');
const kcsSnapshot=path.resolve(__dirname,'../.extract-runs/kcs-candidate-source-review-attempt2-20261019/snapshot.json');

test('Inphi grouping retains selected negative audit holds without changing extracted values',
  {skip:!fs.existsSync(path.resolve(__dirname,'../.extract-runs/inphi-grouping-config-20261019.json'))},async()=>{
    const config=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../.extract-runs/inphi-grouping-config-20261019.json')));
    const options={productDirectory:config.product_directory,input:JSON.parse(fs.readFileSync(config.input_file)),
      outlineDirectory:config.outline_directory,savedReadScope:config.saved_read_scope};
    const original=await prepareExistingDealGrouping(options);
    const checked=await prepareExistingDealGrouping({...options,selectedAudit:config.selected_audit});
    assert.equal(checked.basis.fact_account.records.length,342);
    assert.equal(checked.basis.source_audit_holds.model_assessments.length,28);
    assert.equal(checked.plan.coverage.held_record_count,28);
    assert.deepEqual(checked.basis.fact_account.records.map(r=>[r.record_ref,r.record.value]),
      original.basis.fact_account.records.map(r=>[r.record_ref,r.record.value]));
    assert(checked.basis.fact_account.records.every(r=>r.checks.human.state==='NOT_REVIEWED'));
    assert(!checked.basis.fact_account.records.some(r=>r.checks.model.state==='SUPPORTED'));
    await assert.rejects(prepareExistingDealGrouping({...options,selectedAudit:{...config.selected_audit,receipt_sha256:'0'.repeat(64)}}));
  });

test('KCS cross-page proposal retains the complete later record and exact proposed clarification without a fabricated merge',
  {skip:!fs.existsSync(kcsSnapshot)},()=>{
    const bytes=fs.readFileSync(kcsSnapshot),snapshot=JSON.parse(bytes);
    const first=snapshot.candidates.find(c=>c.candidate_id==='candidate:8b8522ebffce87e1f74f8ad40241c481caaaa944907510ff5a35acf76a54ca02');
    const later=snapshot.candidates.find(c=>c.candidate_id==='candidate:cf24ee22b95d707876b2ac1e8a7df49399e9a3ff1c21e704a5884fd592c86797');
    const revision=snapshot.revisions.find(r=>r.revision_id==='revision:dfa54f34cb4b569d134211a982c1196c666579650d39656ddbcdd1d58c3ad44b');
    assert.equal(first.value.consideration,null);
    assert.equal(revision.candidate_id,first.candidate_id);
    assert.equal(revision.disposition_reason,'LATER_CONTEXT_CLARIFICATION_PROPOSED');
    assert.equal(revision.review_state,'PROPOSED');
    assert.equal(revision.proposed_value.consideration,later.value.consideration);
    assert.deepEqual(Object.keys(first.value).filter(k=>JSON.stringify(first.value[k])!==JSON.stringify(revision.proposed_value[k])),['consideration']);
    for(const key of ['bidder','target','proposal_date','source_binding_characterisation'])assert.deepEqual(first.value[key],later.value[key]);
    assert.equal(first.value.proposal_date,'2021-03-03');
    assert.equal(first.value.bidder,'CPRL');
    assert(later.supporting_evidence_span_ids.includes(first.evidence.evidence_span_id));
    assert(revision.evidence_span_ids.includes(first.evidence.evidence_span_id));
    assert(revision.evidence_span_ids.includes(later.evidence.evidence_span_id));
    const firstIndex=snapshot.source_units.findIndex(u=>u.source_unit_id===first.source_unit_id);
    assert.equal(snapshot.source_units[firstIndex+1].source_unit_id,later.source_unit_id);
    for(const c of [first,later]) {
      const unit=snapshot.source_units.find(u=>u.source_unit_id===c.source_unit_id),e=c.evidence;
      assert.equal(Buffer.from(unit.text).subarray(e.start_byte-unit.start_byte,e.end_byte-unit.start_byte).toString(),e.quotation);
    }
    assert.equal(later.evidence.quotation,'CPRL’s proposal contemplated a purchase price of '+later.value.consideration.replace(', equal to approximately',' (equal to approximately')+').');
    assert(!snapshot.links.some(link=>JSON.stringify(link).includes(first.candidate_id)&&JSON.stringify(link).includes(later.candidate_id)));
    assert.deepEqual(fs.readFileSync(kcsSnapshot),bytes);
  });

test('explicit saved grouping scope refuses incomplete or extra identities before loading product state',async()=>{
  for(const savedReadScope of [{analysis_run_id:'one'},
    {analysis_run_id:'one',analysis_snapshot_id:'two',selections:[]}]) {
    await assert.rejects(prepareExistingDealGrouping({productDirectory:product,input:{},
      outlineDirectory:outline,savedReadScope}));
  }
});

test('Taleo outline feeds preparation without forged import files, corrections or accepted facts',
  {skip:!fs.existsSync(path.join(outline,'source-outline.result.json'))||!fs.existsSync(snapshotFile)},async()=>{
    const bytes=fs.readFileSync(snapshotFile),snapshot=JSON.parse(bytes);
    const input=JSON.parse(fs.readFileSync(path.join(outline,'inputs.json')));
    const options={productDirectory:product,input,outlineDirectory:outline,savedReadScope:{
      analysis_run_id:snapshot.analysis_run_id,analysis_snapshot_id:snapshot.analysis_snapshot_id}};
    const {basis,plan}=await prepareExistingDealGrouping(options);
    assert.equal(basis.fact_account.records.length,153);
    assert.equal(basis.fact_account.held_records.length,1);
    assert.equal(plan.coverage.selected_record_count,154);
    assert.equal(plan.coverage.source_unit_count,40);
    assert.ok(basis.structural_groups.length>0);
    assert.equal(basis.snapshot.analysis_snapshot_id,snapshot.analysis_snapshot_id);
    assert.ok(basis.fact_account.records.every(r=>r.checks.human.state==='NOT_REVIEWED'
      &&r.checks.model.state==='NOT_CHECKED'));
    assert.ok(plan.packets.every(p=>p.state==='PREPARED_NOT_AUTHORISED'));
    const alteredOutline=structuredClone(basis.source_outline);
    for(const event of alteredOutline.events){event.summary='UNSUPPORTED GENERATED HINT';event.date_label='Invented date';event.kind='OTHER';}
    const rebuilt=require('../lib/server/combined-event-grouping-plan').prepareCombinedGroupingPlan({
      ...basis,source_outline:alteredOutline,unresolved_references:basis.snapshot.unresolved_references});
    assert.deepEqual(rebuilt,plan);
    assert.equal(fs.existsSync(path.join(product,'recorded-import.json')),false);
    assert.equal(fs.existsSync(path.join(product,'automated-source-correction-selection.json')),false);
    const changed=structuredClone(input);changed.source_units[0].text+=' foreign';
    await assert.rejects(prepareExistingDealGrouping({...options,input:changed}));
    await assert.rejects(prepareExistingDealGrouping({...options,savedReadScope:{
      ...options.savedReadScope,analysis_snapshot_id:'analysis-snapshot:'+'0'.repeat(64)}}));
    assert.deepEqual(fs.readFileSync(snapshotFile),bytes);
  });
