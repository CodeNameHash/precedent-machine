'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{gunzipSync}=require('node:zlib');
const {saveLocalSourceBundle,loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {prepareExistingDeal}=require('../../scripts/experiments/prepare-existing-deal-extraction.cjs');
const {requestFor,validateResult}=require('../../scripts/experiments/run-metsera-full-background.cjs');
const {groupRequest}=require('../../scripts/experiments/prepare-metsera-extraction-diagnostic.cjs');
const {buildOrderedSectionManifest}=require('../../lib/storylines/phase1a-section-context');
const {createStructuralRangeProjector}=require('../../lib/storylines/background-section-source');
const {buildOrderedStructuralRangeCollection}=require('../../lib/storylines/ordered-structural-range-source');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createHash}=require('node:crypto');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {importRecordedGroupAnalysis,importRecordedSupplementGroupAnalysis}=require('../../lib/storylines/recorded-group-analysis');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {createCombinedFactAccount,createSupplementFactAccount}=require('../../lib/server/combined-fact-account');
const {classifyOrdinaryBackgroundRecordScope,classifyOrdinarySupplementRecordScope}=require('../../lib/storylines/ordinary-background-record-scope');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {DISCLOSURE_PROCESS_PROFILE}=require('../../lib/storylines/phase2-disclosure-profile');
const {REVISION,RULES}=require('../../scripts/experiments/metsera-combined-extraction.cjs');
const baseline={request_revision:REVISION,origin_rules:RULES,extraction_profile:DISCLOSURE_PROCESS_PROFILE,
  instructions:'EXACT JSON SERIALISATION REQUIREMENTS\nSynthetic source-bound test.',output_contract:{version:'test'},output_contract_digest:'test'};

async function component(t,key){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'joined-source-test-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const packages=require('../../server-data/acquisition-source-packages.json').packages;
  const bundle=JSON.parse(gunzipSync(fs.readFileSync(packages.find(row=>row.key===key).path)));
  saveLocalSourceBundle({directory,bundle});const loaded=loadLocalSourceBundle({directory});
  const {input}=prepareExistingDeal({sourceDirectory:directory,baseline});
  const bidUnit=input.source_units.find(unit=>unit.text.includes('$125.00'));
  const calls=input.windows.map((window,windowIndex)=>{
    const request=requestFor(input,window.id),owned=new Set(window.owned_indices.map(index=>input.source_units[index].source_unit_id));
    const output={group_outputs:request.groups.map(group=>{
      const capture=owned.has(bidUnit.source_unit_id)&&group.source_units.some(unit=>unit.source_unit_id===bidUnit.source_unit_id);
      const value={bidder:'BMS',target:'Mirati',proposal_date:'March 23, 2022',consideration:'$125.00 per share in cash',
        proposal_label:'March 23, 2022 Proposal',source_binding_characterisation:'preliminary non-binding proposal'};
      return {structural_group_id:group.structural_group.structural_group_id,output:{
        candidates:capture?[{candidate_ref:'test-bid',source_unit_id:bidUnit.source_unit_id,concept_id:'bid.proposal',value,
          quotation:bidUnit.text,field_evidence:Object.fromEntries(Object.keys(value).map(key=>[key,['q1']]))}]:[],
        evidence_definitions:capture?{q1:{origin:'CURRENT_UNIT',citations:[{source_unit_id:bidUnit.source_unit_id,quotation:bidUnit.text}]}}:{},
        unresolved_references:[],member_coverage:group.structural_group.members.map(member=>({source_unit_id:member.source_unit_id,
          state:group.extraction_role==='OWNED'?'COMPLETE':'PARTIAL',concept_ids:capture&&member.source_unit_id===bidUnit.source_unit_id?['bid.proposal']:[]}))}};
    })};
    const checked=validateResult(input,window.id,output,request);
    return {diagnostic_id:'diagnostic-output:'+String(windowIndex+1).padStart(64,'0'),request,
      response:{provider:'test',model:'test',parameters:{synthetic_source_bound:true},output,
        usage:{input_tokens:0,output_tokens:0,cost_usd:null,cost_basis:'NOT_REPORTED_BY_CLI'}},
      normalisation_manifest:window.section_manifest,normalisation_input:checked.expanded,
      owned_source_unit_ids:window.owned_indices.map(index=>input.source_units[index].source_unit_id),
      group_contexts:request.groups.map((group,index)=>({group,index})).filter(({group})=>group.extraction_role==='OWNED')
        .map(({group,index})=>({structural_group_id:group.structural_group.structural_group_id,
        prior_context:groupRequest(input,window.id,index,checked.expanded.group_outputs.slice(0,index).map(row=>row.output)).prior_context})),
      started_at_ms:1000+windowIndex,completed_at_ms:1001+windowIndex};
  });
  const store=createFilePhase1AStore({directory:path.join(directory,'analysis')});
  const canonical_bytes=loaded.readCanonicalBytes();
  const supplement=key==='mirati-supplement';
  let section=bundle.ordered_section;
  if(!supplement){
    const projector=createStructuralRangeProjector({document:loaded.document,canonicalBytes:canonical_bytes,rawBytes:loaded.readRawBytes()});
    const body={schema:require('../../lib/storylines/process-structural-range-profiles').STRUCTURAL_RANGE_SELECTION_PROFILE_VERSION,profile_id:'recorded-existing-background-only',version:'1.0.0',
      document_id:loaded.document.document_id,ranges:[{range_key:'BACKGROUND',scope_role:'BACKGROUND',start_byte:section.start_byte,end_byte:section.end_byte,
        text_sha256:createHash('sha256').update(canonical_bytes.subarray(section.start_byte,section.end_byte)).digest('hex'),
        start_boundary:projector.rangeBoundaryAt(section.start_byte),end_boundary:projector.rangeBoundaryAt(section.end_byte)}],exclusions:[]};
    section=buildOrderedStructuralRangeCollection({document:loaded.document,canonicalBytes:canonical_bytes,rawBytes:loaded.readRawBytes(),
      selectionProfile:{...body,profile_digest:contentId('structural-range-selection-profile',body)},
      collectionVersion:'storylines-ordered-structural-range-collection/2.0.0'}).ordered_section;
  }
  const section_manifest=buildOrderedSectionManifest({admission:{documents:[loaded.document],sourceUnits:bundle.source_units,sourceGaps:[],
    documentBytes:new Map([[loaded.document.document_id,canonical_bytes]])},admissionSetId:bundle.admission_set_id,orderedSection:section});
  const imported=(supplement?importRecordedSupplementGroupAnalysis:importRecordedGroupAnalysis)({store,idempotency_key:'test-'+key,
    extraction_profile:input.extraction_profile,source_bundle:bundle,source_document:loaded.document,canonical_bytes,section_manifest,recorded_calls:calls});
  const reader=createSavedStorylineReadScopeReader({directory,reviewStore:{readByStorylineReleaseId:async()=>null}});
  const scope={analysis_run_id:imported.analysis_run_id},read_scope=await reader.read(scope),snapshot=store.getSnapshot(imported.analysis_snapshot_id);
  const fact_account=(supplement?createSupplementFactAccount:createCombinedFactAccount)({snapshot,read_scope,canonical_bytes,
    background_scope:(supplement?classifyOrdinarySupplementRecordScope:classifyOrdinaryBackgroundRecordScope)({analysis_snapshot:snapshot}),
    evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0})});
  return {fact_account,source_account:projectOrdinaryChronologicalAccount(read_scope),snapshot,canonical_bytes,bundle,directory};
}
module.exports={fixture:async t=>Promise.all([component(t,'mirati'),component(t,'mirati-supplement')])};
