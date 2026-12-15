'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {loadLocalSourceBundle,saveLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {createStructuralRangeProjector}=require('../../lib/storylines/background-section-source');
const {buildOrderedStructuralRangeCollection}=require('../../lib/storylines/ordered-structural-range-source');
const {STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,STRUCTURAL_RANGE_COLLECTION_VERSION_V2}
  =require('../../lib/storylines/process-structural-range-profiles');
const {buildOrderedSectionManifest}=require('../../lib/storylines/phase1a-section-context');
const {createMemoryPhase1AStore,createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {importRecordedGroupAnalysis}=require('../../lib/storylines/recorded-group-analysis');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {readFullBackgroundDetailedResults}=require('./read-full-background-results.cjs');
const ROOT=path.resolve(__dirname,'../..');
const DIRECTORY=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
const SOURCE=path.join(ROOT,'.extract-runs/ordinary-service-development/execution-registry/intake/be73a737d144d20f8db57d071dd9e161a94ad98caea3070847787dd59acd8521/source');
const DESTINATION=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function prepareBackgroundOnlySource(loaded) {
  const bytes=loaded.readCanonicalBytes(),raw=loaded.readRawBytes(),document=loaded.document;
  const projector=createStructuralRangeProjector({document,canonicalBytes:bytes,rawBytes:raw});
  const original=loaded.bundle.ordered_section.ranges.find(range=>range.range_key==='BACKGROUND'&&range.scope_role==='BACKGROUND');
  if(!original||original.start_byte!==139265||original.end_byte!==196515)throw Error('METSERA_BACKGROUND_CHANGED');
  const body={schema:STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,profile_id:'metsera-combined-background-only',
    version:'1.0.0',document_id:document.document_id,ranges:[{range_key:'BACKGROUND',scope_role:'BACKGROUND',
      start_byte:original.start_byte,end_byte:original.end_byte,text_sha256:original.text_sha256,
      start_boundary:projector.rangeBoundaryAt(original.start_byte),end_boundary:projector.rangeBoundaryAt(original.end_byte)}],exclusions:[]};
  const collection=buildOrderedStructuralRangeCollection({document,canonicalBytes:bytes,rawBytes:raw,
    selectionProfile:{...body,profile_digest:contentId('structural-range-selection-profile',body)},
    collectionVersion:STRUCTURAL_RANGE_COLLECTION_VERSION_V2});
  if(!isDeepStrictEqual(collection.source_units.map(unit=>unit.source_unit_id),original.source_unit_ids)
    ||collection.source_units.length!==95)throw Error('METSERA_BACKGROUND_UNITS_CHANGED');
  const section_manifest=buildOrderedSectionManifest({admission:{documents:[document],sourceUnits:collection.source_units,
    sourceGaps:[],documentBytes:new Map([[document.document_id,bytes]])},admissionSetId:loaded.bundle.admission_set_id,
    orderedSection:collection.ordered_section});
  return {section_manifest,canonical_bytes:bytes};
}

function prepareRecordedFullBackgroundImport({directory=DIRECTORY,source_directory=SOURCE,store=createMemoryPhase1AStore()}={}) {
  const loaded=loadLocalSourceBundle({directory:source_directory});
  const selected=prepareBackgroundOnlySource(loaded);
  const input_bytes=fs.readFileSync(path.join(directory,'inputs.json')),inputs=JSON.parse(input_bytes);
  const saved=readFullBackgroundDetailedResults({directory});
  const recorded_calls=saved.calls.map(call=>{
    const window=inputs.windows.find(row=>row.id===call.role);
    const base=window.reuse?path.dirname(path.resolve(ROOT,window.reuse.relative_path)):directory;
    const read=suffix=>fs.readFileSync(path.join(base,call.role+suffix),'utf8');
    const request=JSON.parse(read('.request.json')),reservation=JSON.parse(read('.reservation.json'));
    const transport=JSON.parse(read('.transport.json')),invocation=JSON.parse(read('.invocation.json'));
    if(transport.exitCode!==0||hash(read('.request.json'))!==reservation.request_sha256)throw Error('METSERA_RECORDED_CALL_CHANGED');
    const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:read('.final.txt'),nativeFinalRequired:true});
    const original=JSON.parse(fs.readFileSync(path.join(base,call.role+(window.reuse||fs.existsSync(path.join(base,call.role+'.result.json'))
      ?'.result.json':'.format-converted-result.json'))));
    if(!isDeepStrictEqual(parsed.output,original.output)||!isDeepStrictEqual(parsed.usage,original.usage))throw Error('METSERA_RECORDED_RESPONSE_CHANGED');
    const expanded=window.reuse?original.output:original.expanded;
    const group_contexts=request.groups.map((group,index)=>({group,index})).filter(({group})=>group.extraction_role==='OWNED')
      .map(({group,index})=>({structural_group_id:group.structural_group.structural_group_id,
        prior_context:groupRequest(inputs,call.role,index,expanded.group_outputs.slice(0,index).map(row=>row.output)).prior_context}));
    const started_at_ms=Date.parse(reservation.started_at);
    if(!Number.isFinite(started_at_ms)||!Number.isFinite(transport.elapsed_ms))throw Error('METSERA_RECORDED_TIMING_INVALID');
    return {diagnostic_id:contentId('recorded-diagnostic-call',{request_sha256:reservation.request_sha256,
      final_sha256:hash(read('.final.txt'))}),request,
      response:{provider:'codex-cli',model:invocation.settings.model,
        parameters:{reasoning_effort:invocation.settings.reasoning,recorded_import:true,
          requested_model:invocation.settings.model,actual_model:null,actual_model_basis:'NOT_REPORTED_BY_CLI',
          original_request_sha256:reservation.request_sha256,original_final_sha256:hash(read('.final.txt')),
          original_result_sha256:call.result_sha256,format_conversion:original.format_conversion||null},
        output:parsed.output,usage:parsed.usage,diagnostics:parsed.diagnostics},
      normalisation_manifest:window.section_manifest,normalisation_input:expanded,
      owned_source_unit_ids:window.owned_indices.map(index=>inputs.source_units[index].source_unit_id),group_contexts,
      started_at_ms,completed_at_ms:started_at_ms+transport.elapsed_ms};
  });
  return {store,idempotency_key:'combined-background-source-'+hash(input_bytes),extraction_profile:inputs.extraction_profile,
    source_bundle:loaded.bundle,source_document:loaded.document,...selected,recorded_calls};
}

if(require.main===module) {
  const input=prepareRecordedFullBackgroundImport();
  let result=importRecordedGroupAnalysis(input);
  if(process.argv[2]==='--save') {
    if(fs.existsSync(DESTINATION))throw Error('METSERA_IMPORT_DESTINATION_EXISTS');
    saveLocalSourceBundle({directory:DESTINATION,bundle:input.source_bundle});
    result=importRecordedGroupAnalysis({...input,store:createFilePhase1AStore({directory:path.join(DESTINATION,'analysis')})});
  } else if(process.argv.length>2)throw Error('METSERA_IMPORT_ARGUMENT_INVALID');
  console.log(JSON.stringify({...result,provider_calls:0,database_writes:0,saved:process.argv[2]==='--save'}));
}
module.exports={prepareBackgroundOnlySource,prepareRecordedFullBackgroundImport};
