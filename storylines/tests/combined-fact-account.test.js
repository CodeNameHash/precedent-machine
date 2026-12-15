'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createOrdinaryAnalysisResultFixture}=require('./helpers/ordinary-analysis-result-fixture');
const {createFilePhase1AStore}=require('../lib/storylines/phase1a-store');
const {createSavedStorylineReadScopeReader}=require('../lib/server/storyline-read-scope');
const {loadLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {classifyOrdinaryBackgroundRecordScope}=require('../lib/storylines/ordinary-background-record-scope');
const {createCombinedFactAccount,resolveCombinedFact}=require('../lib/server/combined-fact-account');

async function fixture(t) {
  const saved=await createOrdinaryAnalysisResultFixture(t);
  const reader=createSavedStorylineReadScopeReader({directory:saved.sourceDirectory,
    reviewStore:{readByStorylineReleaseId:async()=>null}});
  const scope={analysis_run_id:saved.job.outcome.analysis_run_id};
  const snapshot=createFilePhase1AStore({directory:path.join(saved.sourceDirectory,'analysis'),readOnly:true})
    .getSnapshot(saved.job.outcome.analysis_snapshot_id);
  const bundle=loadLocalSourceBundle({directory:saved.sourceDirectory});
  const canonical_bytes=bundle.readCanonicalBytes();
  const units=snapshot.section_manifest.units;
  const range={range_id:'range:test-background',range_key:'BACKGROUND',scope_role:'BACKGROUND',
    start_byte:units[0].start_byte,end_byte:units.at(-1).end_byte,
    text_sha256:createHash('sha256').update(canonical_bytes.subarray(units[0].start_byte,units.at(-1).end_byte)).digest('hex')};
  snapshot.source_scope={state:'PARTIAL',basis:'SELECTED_STRUCTURAL_RANGES',whole_filing_complete:false,
    document_id:snapshot.section_manifest.document_id,selected_source_unit_ids:units.map(row=>row.source_unit_id),selected_ranges:[range]};
  snapshot.section_manifest.ranges=[range];
  snapshot.section_manifest.source_scope={state:'SELECTED_RANGES_ONLY',whole_document_complete:false,selected_range_ids:[range.range_id]};
  snapshot.section_manifest.unit_provenance=units.map(row=>({source_unit_id:row.source_unit_id,
    range_ref:{range_id:range.range_id,range_key:range.range_key,scope_role:range.scope_role}}));
  delete snapshot.section_manifest.section_manifest_id;
  snapshot.section_manifest.section_manifest_id=contentId('ordered-section-manifest',snapshot.section_manifest);
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id=contentId('analysis-snapshot',snapshot);
  const read_scope=await reader.read(scope);
  read_scope.analysis_snapshot_id=snapshot.analysis_snapshot_id;
  return {read_scope,snapshot,
    background_scope:classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot}),
    canonical_bytes,evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0})};
}

test('substituting another real quotation cannot preserve an evidence identity',async t=>{
  const input=await fixture(t),base=createCombinedFactAccount(input);
  const selected=base.records[0].selected_evidence_span_ids[0];
  const other=input.evidence_catalog.find(row=>row.evidence_span_id!==selected);
  const catalog=input.evidence_catalog.map(row=>row.evidence_span_id===selected?{...other,evidence_span_id:selected}:row);
  const output=createCombinedFactAccount({...input,evidence_catalog:catalog});
  assert(output.held_records.some(row=>row.checks.structural.issues.includes('EVIDENCE_IDENTITY_INVALID')));
});

test('canonical bytes and human review cannot be replaced by caller assertions',async t=>{
  const input=await fixture(t),bytes=Buffer.from(input.canonical_bytes);
  bytes[0]^=1;
  assert.throws(()=>createCombinedFactAccount({...input,canonical_bytes:bytes}),/SOURCE_DOCUMENT_MISMATCH/);
  assert.throws(()=>createCombinedFactAccount({...input,read_scope:{...input.read_scope,scope_kind:'STORYLINE_RELEASE'}}),/VERIFIED_REVIEW_ADAPTER_REQUIRED/);
});

test('exact source-backed records preserve original references, and model support is not human review',async t=>{
  const input=await fixture(t),before=JSON.stringify(input);
  const initial=createCombinedFactAccount(input);
  assert(initial.records.length>0);
  const row=initial.records[0];
  const checked=createCombinedFactAccount({...input,model_assessments:[{
    source_account_id:initial.source_account_id,record_ref:row.record_ref,
    state:'SUPPORTED',assessment_id:'recorded-test-assessment'}]});
  assert.equal(checked.records[0].checks.model.state,'SUPPORTED');
  assert.equal(checked.records[0].checks.human.state,'NOT_REVIEWED');
  assert.equal(checked.records[0].checks.structural.state,'PASS');
  assert.deepEqual(checked.records[0].record_ref,row.record_ref);
  assert.equal(JSON.stringify(input),before);
  assert.equal(checked.coverage.source_examination,'NOT_ESTABLISHED');
  assert.notEqual(initial.account_id,checked.account_id);
  assert.deepEqual(resolveCombinedFact(checked,{account_id:checked.account_id,record_ref:row.record_ref}),checked.records[0]);
  assert.throws(()=>resolveCombinedFact(checked,{account_id:initial.account_id,record_ref:row.record_ref}),/ACCOUNT_VERSION_MISMATCH/);
  assert.throws(()=>resolveCombinedFact(checked,{account_id:checked.account_id,
    record_ref:{...row.record_ref,selected_revision_id:'revision:'+'0'.repeat(64)}}),/RECORD_REFERENCE_INVALID/);
});

test('wrong or outside supporting quotation holds affected records without suppressing other records',async t=>{
  const input=await fixture(t),base=createCombinedFactAccount(input);
  const evidenceId=base.records[0].selected_evidence_span_ids[0];
  for(const change of [{quotation:'Not the source text'},
    {end_byte:input.background_scope.background_range.end_byte+1},
    {document_id:'0'.repeat(64)}]) {
    const evidence_catalog=input.evidence_catalog.map(row=>row.evidence_span_id===evidenceId?{...row,...change}:row);
    const output=createCombinedFactAccount({...input,evidence_catalog});
    assert(output.held_records.some(row=>row.record_ref.record_id===base.records[0].record_ref.record_id));
    assert(output.records.length>0);
    assert(output.held_records.every(row=>!Object.hasOwn(row,'record')));
    assert(!output.evidence_catalog.some(row=>row.evidence_span_id===evidenceId));
  }
});

test('a source-wide evidence catalogue or later revision evidence cannot become selected support',async t=>{
  const input=await fixture(t);
  const initial=createCombinedFactAccount(input),first=initial.records[0];
  const changed=structuredClone(input.read_scope);
  const proposal=changed.proposals.find(row=>row.candidate_id===first.record_ref.record_id);
  proposal.evidence_span_ids.push('evidence-span:'+'0'.repeat(64));
  const output=createCombinedFactAccount({...input,read_scope:changed});
  const selected=output.records.find(row=>row.record_ref.record_id===first.record_ref.record_id);
  assert.deepEqual(selected.selected_evidence_span_ids,first.selected_evidence_span_ids);
  assert.deepEqual(selected.record.evidence_span_ids,first.selected_evidence_span_ids);
  assert(!JSON.stringify(output.evidence_catalog).includes('evidence-span:'+'0'.repeat(64)));
  assert.notEqual(output.source_account_id,initial.source_account_id);
});
