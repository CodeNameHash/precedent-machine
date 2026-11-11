'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {loadLocalSourceBundle,saveLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createStructuralRangeProjector}=require('../../lib/storylines/background-section-source');
const {buildOrderedStructuralRangeCollection}=require('../../lib/storylines/ordered-structural-range-source');
const {STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,STRUCTURAL_RANGE_COLLECTION_VERSION_V2}
  =require('../../lib/storylines/process-structural-range-profiles');
const {buildOrderedSectionManifest}=require('../../lib/storylines/phase1a-section-context');
const {createMemoryPhase1AStore,createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {importRecordedGroupAnalysis}=require('../../lib/storylines/recorded-group-analysis');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {readRecordedCall}=require('./read-existing-deal-extraction.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function prepareExistingDealImport({input,sourceDirectory,calls,store=createMemoryPhase1AStore()}) {
  const loaded=loadLocalSourceBundle({directory:sourceDirectory});
  assert.equal(input.source_bundle_id,loaded.bundle.bundle_id);
  assert.equal(input.transaction_id,loaded.bundle.transaction_id);
  assert.deepEqual(input.windows.map(row=>row.id),calls.map(row=>row.role));
  const canonical=loaded.readCanonicalBytes(),raw=loaded.readRawBytes(),document=loaded.document;
  const original=loaded.bundle.ordered_section;
  const range=original.collection_version==null?original:
    original.ranges.find(row=>row.range_key==='BACKGROUND'&&row.scope_role==='BACKGROUND');
  assert(range,'Background range required');
  const projector=createStructuralRangeProjector({document,canonicalBytes:canonical,rawBytes:raw});
  const body={schema:STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,
    profile_id:'recorded-existing-background-only',version:'1.0.0',document_id:document.document_id,
    ranges:[{range_key:'BACKGROUND',scope_role:'BACKGROUND',start_byte:range.start_byte,end_byte:range.end_byte,
      text_sha256:hash(canonical.subarray(range.start_byte,range.end_byte)),
      start_boundary:projector.rangeBoundaryAt(range.start_byte),end_boundary:projector.rangeBoundaryAt(range.end_byte)}],exclusions:[]};
  const allowBackgroundProseStart=original.structural_provenance?.locator_version==='background-section-structure/1.6.0';
  const collection=buildOrderedStructuralRangeCollection({document,canonicalBytes:canonical,rawBytes:raw,
    selectionProfile:{...body,profile_digest:contentId('structural-range-selection-profile',body)},
    collectionVersion:STRUCTURAL_RANGE_COLLECTION_VERSION_V2,allowBackgroundProseStart});
  assert.deepEqual(collection.source_units.map(unit=>unit.source_unit_id),input.source_units.map(unit=>unit.source_unit_id));
  assert.deepEqual(collection.source_units.map(unit=>unit.text),input.source_units.map(unit=>unit.text));
  const section_manifest=buildOrderedSectionManifest({admission:{documents:[document],sourceUnits:collection.source_units,
    sourceGaps:[],documentBytes:new Map([[document.document_id,canonical]])},admissionSetId:loaded.bundle.admission_set_id,
    orderedSection:collection.ordered_section});
  const recorded_calls=calls.map(call=>{
    const checked=readRecordedCall({...call,input});
    const window=input.windows.find(row=>row.id===call.role);
    const bytes=suffix=>fs.readFileSync(path.join(call.directory,call.role+suffix));
    const read=suffix=>JSON.parse(bytes(suffix));
    const reservation=read('.reservation.json'),transport=read('.transport.json'),invocation=read('.invocation.json');
    const parsed=checked.recovered_parsed||read('.parsed.json');
    const group_contexts=checked.request.groups.map((group,index)=>({group,index}))
      .filter(({group})=>group.extraction_role==='OWNED').map(({group,index})=>({
        structural_group_id:group.structural_group.structural_group_id,
        prior_context:groupRequest(input,call.role,index,checked.expanded.group_outputs.slice(0,index).map(row=>row.output)).prior_context}));
    const started_at_ms=Date.parse(reservation.started_at);
    assert(Number.isFinite(started_at_ms)&&Number.isFinite(transport.elapsed_ms));
    return {diagnostic_id:contentId('recorded-diagnostic-call',{request_sha256:reservation.request_sha256,
      final_sha256:hash(bytes('.final.txt'))}),request:checked.request,
      response:{provider:'codex-cli',model:invocation.settings.model,
        parameters:{reasoning_effort:invocation.settings.reasoning,recorded_import:true,
          requested_model:invocation.settings.model,actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',
          original_request_sha256:reservation.request_sha256,original_final_sha256:hash(bytes('.final.txt')),
          original_result_sha256:checked.result_sha256,
          ...(checked.syntax_recovery?{syntax_recovery_receipt_sha256:checked.syntax_recovery.receipt_sha256,
            syntax_recovered_final_sha256:checked.syntax_recovery.repaired_sha256}:{}),
          ...(checked.quotation_recovery?{quotation_recovery_receipt_sha256:hash(bytes('.quotation-recovery.json')),
            quotation_recovered_output_sha256:checked.quotation_recovery.repaired_sha256}:{}),
          ...(checked.link_recovery?{link_recovery_receipt_sha256:hash(bytes('.link-recovery.json')),
            link_recovered_output_sha256:checked.link_recovery.repaired_sha256}:{}),
          ...(checked.format_recovery?{format_recovery_receipt_sha256:hash(bytes('.format-recovery.json')),
            format_recovered_output_sha256:checked.format_recovery.repaired_sha256}:{})},
        output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
      normalisation_manifest:window.section_manifest,normalisation_input:checked.expanded,
      owned_source_unit_ids:window.owned_indices.map(index=>input.source_units[index].source_unit_id),group_contexts,
      started_at_ms,completed_at_ms:started_at_ms+transport.elapsed_ms};
  });
  return {store,idempotency_key:'combined-background-source-'+hash(JSON.stringify(input)),
    extraction_profile:input.extraction_profile,source_bundle:loaded.bundle,source_document:document,
    canonical_bytes:canonical,section_manifest,recorded_calls};
}
function saveExistingDealImport(prepared,directory) {
  const root=path.resolve('.extract-runs'),destination=path.resolve(directory);
  assert(destination.startsWith(root+path.sep)&&!fs.existsSync(destination),'New local extraction directory required');
  for(let parent=path.dirname(destination);parent!==root;parent=path.dirname(parent))
    assert(!fs.existsSync(parent)||!fs.lstatSync(parent).isSymbolicLink(),'Symlink destination refused');
  const expected=importRecordedGroupAnalysis({...prepared,store:createMemoryPhase1AStore()});
  saveLocalSourceBundle({directory:destination,bundle:prepared.source_bundle});
  const result=importRecordedGroupAnalysis({...prepared,
    store:createFilePhase1AStore({directory:path.join(destination,'analysis')})});
  assert.deepEqual(result,expected);
  const receipt={...result,source_bundle_id:prepared.source_bundle.bundle_id,
    source_calls:prepared.recorded_calls.map(call=>({diagnostic_id:call.diagnostic_id,
      request_sha256:call.response.parameters.original_request_sha256,
      final_sha256:call.response.parameters.original_final_sha256,
      result_sha256:call.response.parameters.original_result_sha256})),
    provider_calls:0,database_writes:0,fact_acceptance:false,selected_for_product:false};
  saveExclusive(path.join(destination,'recorded-import.json'),receipt);
  return receipt;
}
module.exports={prepareExistingDealImport,saveExistingDealImport};
if(require.main===module) {
  const config=JSON.parse(fs.readFileSync(process.argv[2]));
  const input=JSON.parse(fs.readFileSync(config.input_file));
  const prepared=prepareExistingDealImport({input,sourceDirectory:config.sourceDirectory,calls:config.calls});
  if(process.argv.length>5||(process.argv[3]&&process.argv[3]!=='--save'))throw Error('Use config [--save new-directory]');
  const result=process.argv[3]==='--save'?saveExistingDealImport(prepared,process.argv[4]):importRecordedGroupAnalysis(prepared);
  console.log(JSON.stringify({analysis_run_id:result.analysis_run_id,analysis_snapshot_id:result.analysis_snapshot_id,
    recorded_calls:result.diagnostic_model_run_map.length,provider_calls:0,database_writes:0,saved:process.argv[3]==='--save'}));
}
