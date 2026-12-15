'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {loadLocalSourceBundle,saveLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {buildOrderedSectionManifest}=require('../../lib/storylines/phase1a-section-context');
const {createMemoryPhase1AStore,createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {importRecordedSupplementGroupAnalysis}=require('../../lib/storylines/recorded-group-analysis');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {readRecordedCall}=require('./read-existing-deal-extraction.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function prepareSupplementImport({input,sourceDirectory,baseDirectory,calls,store=createMemoryPhase1AStore()}){
  const loaded=loadLocalSourceBundle({directory:sourceDirectory}),base=loadLocalSourceBundle({directory:baseDirectory});
  assert.equal(input.source_bundle_id,loaded.bundle.bundle_id);
  assert.equal(input.transaction_id,loaded.bundle.transaction_id);
  assert.equal(base.bundle.transaction_id,loaded.bundle.transaction_id,'SUPPLEMENT_TRANSACTION_MISMATCH');
  assert.equal(loaded.bundle.package_document.sec_identity.source_role,'PROXY_SUPPLEMENT');
  const section=loaded.bundle.ordered_section;
  assert.equal(section.ranges.length,1);
  assert.equal(section.ranges[0].scope_role,'SUPPLEMENT_UPDATE');
  assert.deepEqual(input.windows.map(row=>row.id),calls.map(row=>row.role));
  assert.deepEqual(loaded.bundle.source_units,input.source_units.map(({index,...unit})=>unit));
  const canonical=loaded.readCanonicalBytes(),document=loaded.document;
  const section_manifest=buildOrderedSectionManifest({admission:{documents:[document],sourceUnits:loaded.bundle.source_units,
    sourceGaps:[],documentBytes:new Map([[document.document_id,canonical]])},admissionSetId:loaded.bundle.admission_set_id,orderedSection:section});
  const recorded_calls=calls.map(call=>{
    const checked=readRecordedCall({...call,input}),window=input.windows.find(row=>row.id===call.role);
    const bytes=suffix=>fs.readFileSync(path.join(call.directory,call.role+suffix)),read=suffix=>JSON.parse(bytes(suffix));
    const reservation=read('.reservation.json'),transport=read('.transport.json'),invocation=read('.invocation.json');
    const parsed=checked.recovered_parsed||read('.parsed.json');
    const group_contexts=checked.request.groups.map((group,index)=>({group,index})).filter(({group})=>group.extraction_role==='OWNED')
      .map(({group,index})=>({structural_group_id:group.structural_group.structural_group_id,
        prior_context:groupRequest(input,call.role,index,checked.expanded.group_outputs.slice(0,index).map(row=>row.output)).prior_context}));
    const started_at_ms=Date.parse(reservation.started_at);
    assert(Number.isFinite(started_at_ms)&&Number.isFinite(transport.elapsed_ms));
    return {diagnostic_id:contentId('recorded-diagnostic-call',{request_sha256:reservation.request_sha256,final_sha256:hash(bytes('.final.txt'))}),
      request:checked.request,response:{provider:'codex-cli',model:invocation.settings.model,
        parameters:{reasoning_effort:invocation.settings.reasoning,recorded_import:true,requested_model:invocation.settings.model,
          actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',original_request_sha256:reservation.request_sha256,
          original_final_sha256:hash(bytes('.final.txt')),original_result_sha256:checked.result_sha256,
          ...(checked.syntax_recovery?{syntax_recovery_receipt_sha256:checked.syntax_recovery.receipt_sha256,
            syntax_recovered_final_sha256:checked.syntax_recovery.repaired_sha256}:{}),
          ...(checked.quotation_recovery?{quotation_recovery_receipt_sha256:hash(bytes('.quotation-recovery.json')),
            quotation_recovered_output_sha256:checked.quotation_recovery.repaired_sha256}:{}),
          ...(checked.link_recovery?{link_recovery_receipt_sha256:hash(bytes('.link-recovery.json')),
            link_recovered_output_sha256:checked.link_recovery.repaired_sha256}:{})},
        output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
      normalisation_manifest:window.section_manifest,normalisation_input:checked.expanded,
      owned_source_unit_ids:window.owned_indices.map(index=>input.source_units[index].source_unit_id),group_contexts,
      started_at_ms,completed_at_ms:started_at_ms+transport.elapsed_ms};
  });
  return {importInput:{store,idempotency_key:'bms-supplement-source-'+hash(JSON.stringify(input)),extraction_profile:input.extraction_profile,
    source_bundle:loaded.bundle,source_document:document,canonical_bytes:canonical,section_manifest,recorded_calls},
    sourceBinding:{schema:'bms-supplement-import-binding/1',primary_source_bundle_id:loaded.bundle.bundle_id,
      primary_document_id:document.document_id,primary_scope:'SUPPLEMENT_UPDATE',
      prior_base_source_bundle_id:base.bundle.bundle_id,prior_base_document_id:base.document.document_id,
      transaction_id:loaded.bundle.transaction_id,base_reextracted:false,base_model_outputs_changed:false,
      supplement_is_full_transaction:false,fact_acceptance:false}};
}

function saveSupplementImport(prepared,directory){
  const root=path.resolve('.extract-runs'),destination=path.resolve(directory);
  assert(destination.startsWith(root+path.sep)&&!fs.existsSync(destination),'NEW_SUPPLEMENT_IMPORT_DIRECTORY_REQUIRED');
  for(let parent=path.dirname(destination);parent!==root;parent=path.dirname(parent))
    assert(!fs.existsSync(parent)||!fs.lstatSync(parent).isSymbolicLink(),'SUPPLEMENT_SYMLINK_REFUSED');
  const expected=importRecordedSupplementGroupAnalysis({...prepared.importInput,store:createMemoryPhase1AStore()});
  saveLocalSourceBundle({directory:destination,bundle:prepared.importInput.source_bundle});
  const result=importRecordedSupplementGroupAnalysis({...prepared.importInput,
    store:createFilePhase1AStore({directory:path.join(destination,'analysis')})});
  assert.deepEqual(result,expected);
  const receipt={...result,...prepared.sourceBinding,source_calls:prepared.importInput.recorded_calls.map(call=>({
    diagnostic_id:call.diagnostic_id,request_sha256:call.response.parameters.original_request_sha256,
    final_sha256:call.response.parameters.original_final_sha256,result_sha256:call.response.parameters.original_result_sha256})),
    provider_calls:0,database_writes:0,selected_for_product:false};
  saveExclusive(path.join(destination,'recorded-import.json'),receipt);return receipt;
}
module.exports={prepareSupplementImport,saveSupplementImport};
if(require.main===module){
  const config=JSON.parse(fs.readFileSync(process.argv[2]));
  const prepared=prepareSupplementImport({...config,input:JSON.parse(fs.readFileSync(config.input_file))});
  console.log(JSON.stringify(process.argv[3]==='--save'?saveSupplementImport(prepared,process.argv[4]):
    importRecordedSupplementGroupAnalysis(prepared.importInput)));
}
