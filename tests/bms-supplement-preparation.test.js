'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{gunzipSync}=require('node:zlib');
const {MIRATI_BACKGROUND_SUPPLEMENT_STRUCTURAL_RANGE_PROFILE:profile}=require('../lib/storylines/process-structural-range-profiles');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareSupplement}=require('../scripts/experiments/prepare-bms-supplement.cjs');
const {loadLocalSourceBundle,saveLocalSourceBundle}=require('../lib/storylines/local-source-bundle');
const {prepareExistingDeal}=require('../scripts/experiments/prepare-existing-deal-extraction.cjs');
const {buildOrderedSectionManifest}=require('../lib/storylines/phase1a-section-context');
const {createMemoryPhase1AStore}=require('../lib/storylines/phase1a-store');
const {importRecordedGroupAnalysis,importRecordedSupplementGroupAnalysis}=require('../lib/storylines/recorded-group-analysis');
const {groupRequest}=require('../scripts/experiments/prepare-metsera-extraction-diagnostic.cjs');
const {requestFor,validateResult}=require('../scripts/experiments/run-metsera-full-background.cjs');
const {projectDocument}=require('../lib/storylines/released-shared-source-core');
const {DISCLOSURE_PROCESS_PROFILE}=require('../lib/storylines/phase2-disclosure-profile');
const {REVISION,RULES}=require('../scripts/experiments/metsera-combined-extraction.cjs');
const baseline={request_revision:REVISION,origin_rules:RULES,extraction_profile:DISCLOSURE_PROCESS_PROFILE,
  instructions:'EXACT JSON SERIALISATION REQUIREMENTS\nSynthetic test with no extracted claims.',output_contract:{version:'test'},output_contract_digest:'test'};
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bms-supplement-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const packages=require('../server-data/acquisition-source-packages.json').packages;
  const bundle=key=>JSON.parse(gunzipSync(fs.readFileSync(packages.find(row=>row.key===key).path)));
  const base=bundle('mirati'),supplement=bundle('mirati-supplement');
  const baseDirectory=path.join(root,'base'),sourceDirectory=path.join(root,'supplement');
  saveLocalSourceBundle({directory:baseDirectory,bundle:base});saveLocalSourceBundle({directory:sourceDirectory,bundle:supplement});
  return {baseDirectory,sourceDirectory,admission:{transactionId:supplement.transaction_id,admissionSetId:supplement.admission_set_id,
    packageDocument:supplement.package_document,document:projectDocument(supplement.package_document)}};
}

test('Mirati profile binds only the three amended Background paragraphs and their context',()=>{
  const {profile_digest,...body}=profile;
  assert.equal(profile_digest,contentId('structural-range-selection-profile',body));
  assert(Object.isFrozen(profile.ranges));assert.equal(profile.ranges.length,1);
  assert.equal(profile.ranges[0].scope_role,'SUPPLEMENT_UPDATE');
  assert.equal(profile.ranges[0].start_byte,14515);assert.equal(profile.ranges[0].end_byte,19013);
  assert.match(profile.ranges[0].end_boundary.label,/Opinion of Mirati/);
});

test('exact Mirati supplement is a seven-unit source without modifying the admitted base',t=>{
  const {baseDirectory,sourceDirectory,admission}=fixture(t);
  const baseBefore=fs.readFileSync(path.join(baseDirectory,'local-source-bundle.json'));
  const prepared=prepareSupplement({admission,baseDirectory,baseline});
  const loaded=loadLocalSourceBundle({directory:sourceDirectory});assert.deepEqual(loaded.bundle,prepared.bundle);
  assert.equal(loaded.bundle.source_units.length,7);
  assert.deepEqual(fs.readFileSync(path.join(baseDirectory,'local-source-bundle.json')),baseBefore);
  const text=loaded.bundle.source_units.map(row=>row.text).join('\n');
  assert.match(text,/Neither the March 23, 2022 Proposal/);
  assert.match(text,/Faheem Hasnain, David Meek and Aaron Davis/);
  assert.doesNotMatch(text,/38% probability|Analysis of Consideration|Legal Proceedings/);
  const changed=structuredClone(admission);changed.packageDocument.canonical_sha256='a'.repeat(64);
  assert.throws(()=>prepareSupplement({admission:changed,baseDirectory,baseline}));
});

test('supplement importer retains SUPPLEMENT_UPDATE scope and does not accept it as ordinary Background',t=>{
  const {sourceDirectory}=fixture(t);
  const loaded=loadLocalSourceBundle({directory:sourceDirectory});
  const {input}=prepareExistingDeal({sourceDirectory,baseline});
  assert.equal(input.windows.length,1);const window=input.windows[0],request=requestFor(input,window.id);
  const output={group_outputs:request.groups.map(group=>({structural_group_id:group.structural_group.structural_group_id,
    output:{evidence_definitions:{},candidates:[],unresolved_references:[],member_coverage:group.structural_group.members.map(member=>({
      source_unit_id:member.source_unit_id,state:'COMPLETE',concept_ids:[]}))}}))};
  const checked=validateResult(input,window.id,output,request);
  const section_manifest=buildOrderedSectionManifest({admission:{documents:[loaded.document],sourceUnits:loaded.bundle.source_units,sourceGaps:[],
    documentBytes:new Map([[loaded.document.document_id,loaded.readCanonicalBytes()]])},admissionSetId:loaded.bundle.admission_set_id,
    orderedSection:loaded.bundle.ordered_section});
  const recorded_calls=[{diagnostic_id:'diagnostic-output:'+'1'.repeat(64),request,
    response:{provider:'test',model:'test',parameters:{synthetic_no_claims:true},output,usage:{input_tokens:0,output_tokens:0,cost_usd:null,cost_basis:'NOT_REPORTED_BY_CLI'}},
    normalisation_manifest:window.section_manifest,normalisation_input:checked.expanded,
    owned_source_unit_ids:window.owned_indices.map(index=>input.source_units[index].source_unit_id),
    group_contexts:request.groups.map((group,index)=>({structural_group_id:group.structural_group.structural_group_id,
      prior_context:groupRequest(input,window.id,index,checked.expanded.group_outputs.slice(0,index).map(row=>row.output)).prior_context})),
    started_at_ms:1000,completed_at_ms:1001}];
  const prepared={store:createMemoryPhase1AStore(),idempotency_key:'synthetic-supplement-import',extraction_profile:input.extraction_profile,
    source_bundle:loaded.bundle,source_document:loaded.document,canonical_bytes:loaded.readCanonicalBytes(),section_manifest,recorded_calls};
  assert.throws(()=>importRecordedGroupAnalysis(prepared),/BACKGROUND_SELECTION_INVALID/);
  const result=importRecordedSupplementGroupAnalysis(prepared),snapshot=prepared.store.getSnapshot(result.analysis_snapshot_id);
  assert.equal(snapshot.source_units.length,7);assert.equal(snapshot.candidates.length,0);
  assert.equal(snapshot.source_scope.selected_ranges[0].scope_role,'SUPPLEMENT_UPDATE');
  assert.equal(snapshot.source_scope.whole_filing_complete,false);
  assert.equal(snapshot.recorded_group_import.selected_background_range_id,undefined);
  assert.equal(snapshot.recorded_group_import.selected_supplement_range_id,section_manifest.ranges[0].range_id);
  assert.deepEqual(importRecordedSupplementGroupAnalysis(prepared),result);
});
