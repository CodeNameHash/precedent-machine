'use strict';
const assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util');
const {createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const {createLocalSourceBundle}=require('../storylines/local-source-bundle');
const {REPORTED_OCCURRENCE_PROCESS_PROFILE:legacyProfile}=require('../storylines/phase2-reported-occurrence-profile');
const {RECENT_MEETING_OCCURRENCE_PROCESS_PROFILE:recentProfile}=require('../storylines/phase2-recent-meeting-occurrence-profile');
const {DEDICATED_MEETING_OWNER_PROCESS_PROFILE:ownerProfile}=require('../storylines/phase2-dedicated-meeting-owner-profile');
const {VERSION,RECENT_VERSION,OWNER_CONTEXT_VERSION}=require('./combined-reported-occurrence');
const contexts=new WeakMap();
const sha=value=>createHash('sha256').update(value).digest('hex');
function savedProfile(run) {
 if ([recentProfile,ownerProfile].some(profile=>isDeepStrictEqual(run.extraction_profile,profile))) {
  assert.equal(run.extraction_prompt_version,'1.5.0');
  assert.deepEqual(run.candidate_proof_processing,{version:'reported-occurrence-candidate-disposition/1',mode:'DEVELOPMENT'});
  return isDeepStrictEqual(run.extraction_profile,ownerProfile)?ownerProfile:recentProfile;
 }
 assert.deepEqual(run.extraction_profile,legacyProfile);
 return legacyProfile;
}
function assertSavedResults(run,snapshot,ids){
 const profile=savedProfile(run);
 assert.deepEqual(snapshot.extraction_profile,profile);
 assert.deepEqual(run.completed_source_unit_ids,ids);assert.deepEqual(run.failed_source_unit_ids,[]);
 assert(run.unit_results&&typeof run.unit_results==='object'&&!Array.isArray(run.unit_results),'REGISTERED_REPORTED_OCCURRENCE_RESULTS_REQUIRED');
 assert.deepEqual(Object.keys(run.unit_results).sort(),[...ids].sort());
 const rows=ids.map(id=>run.unit_results[id]);
 const models=new Map(snapshot.model_runs.map(row=>[row.model_run_id,row]));
 assert.equal(models.size,snapshot.model_runs.length);
 for(let index=0;index<rows.length;index++){
  const row=rows[index],sourceId=ids[index],coverage=row.coverage_record;
  assert(Array.isArray(row.candidates)&&Array.isArray(row.unresolved_references));
  assert.equal(coverage?.source_unit_id,sourceId);assert(models.has(coverage.model_run_id));
  const model=models.get(coverage.model_run_id);
  assert.equal(model.purpose,'source-unit-extraction');assert.equal(model.extraction_profile_version,profile.version);
  assert.equal(model.source_unit_digest,snapshot.source_units[index].text_sha256);
  const coverageBody={source_unit_id:sourceId,state:coverage.proposal_state,concept_ids:coverage.proposed_concept_ids,
   producer_model_run_id:coverage.model_run_id,...((row.candidate_exclusions||[]).length?{
    semantic_state:'PARTIAL',candidate_exclusion_ids:row.candidate_exclusions.map(item=>item.candidate_exclusion_id)}:{})};
  assert.equal(coverage.coverage_record_id,contentId('coverage-record',coverageBody));
  for(const candidate of row.candidates){
   assert.equal(candidate.source_unit_id,sourceId);assert.equal(candidate.document_id,run.section_manifest.document_id);
   assert.equal(candidate.extraction_profile_id,profile.profile_id);assert.equal(candidate.extraction_profile_version,profile.version);
   assert.equal(candidate.producer_model_run_id,coverage.model_run_id);
   assert.equal(candidate.route_provenance?.model_run_id,coverage.model_run_id);
   const body=Object.fromEntries(['concept_id','value','document_id','source_unit_id','evidence','producer_model_run_id',
    'extraction_profile_id','extraction_profile_version','field_evidence'].map(key=>[key,candidate[key]]));
   assert.equal(candidate.candidate_id,contentId('candidate',body));
  }
 }
 assert.deepEqual(snapshot.candidates,rows.flatMap(row=>row.candidates));
 assert.equal(new Set(snapshot.candidates.map(row=>row.candidate_id)).size,snapshot.candidates.length);
 assert.deepEqual(snapshot.coverage_records,rows.map(row=>row.coverage_record));
 assert.deepEqual(snapshot.candidate_exclusions||[],rows.flatMap(row=>row.candidate_exclusions||[]));
 const unresolved=rows.flatMap(row=>row.unresolved_references);
 const batches=require('../storylines/phase1a-section-context').buildReconciliationBatches({manifest:run.section_manifest,
  unresolvedReferences:unresolved,overflowRecords:[],limits:{...profile.limits,max_reconciliation_batch_items:Math.min(8,profile.limits.max_reconciliation_batch_items)}});
 assert.deepEqual(run.reconciliation_batches,batches);assert.deepEqual(snapshot.reconciliation_batches,batches);
 assert(run.reconciliation_results&&typeof run.reconciliation_results==='object');
 assert.deepEqual(Object.keys(run.reconciliation_results).sort(),batches.map(row=>row.reconciliation_batch_id).sort());
 const results=Object.values(run.reconciliation_results),resolved=new Set();
 for(const batch of batches){
  const result=run.reconciliation_results[batch.reconciliation_batch_id];
  assert(Array.isArray(result.resolved_reference_ids)&&Array.isArray(result.clarification_revisions));
  assert.equal(new Set(result.resolved_reference_ids).size,result.resolved_reference_ids.length);
  for(const id of result.resolved_reference_ids){assert(batch.items.some(item=>item.unresolved_reference_id===id));resolved.add(id);}
 }
 assert.deepEqual(snapshot.unresolved_references,unresolved.map(row=>({...row,state:resolved.has(row.unresolved_reference_id)?'RESOLVED':'UNRESOLVED'})));
 assert.deepEqual(snapshot.links,results.flatMap(row=>row.links.links));
 assert.deepEqual(snapshot.linkage_errors,results.flatMap(row=>row.links.errors));
 assert.deepEqual(snapshot.reconciliation_issues,results.flatMap(row=>row.reconciliation_issues||[]));
 const clarifications=results.flatMap(row=>row.clarification_revisions);
 const {createOccurrenceId,createRevisionId}=require('../storylines/phase1a-analysis');
 const runtime=require('../storylines/process-profile-runtime'),occurrences=new Map();
 const revisions=snapshot.candidates.map(candidate=>{
  const occurrenceId=createOccurrenceId(candidate,run.occurrence_identity_version,profile);
  const occurrence={occurrence_id:occurrenceId,concept_id:candidate.concept_id,
   ...runtime.processOccurrenceProjectionForProfile(profile,candidate),document_id:candidate.document_id,source_unit_id:candidate.source_unit_id,
   ...(!runtime.isKnownProcessConceptForProfile(profile,candidate.concept_id)||candidate.evidence.verification_state!=='EXACT_UNIQUE_MATCH'
    ?{identity_stability:!runtime.isKnownProcessConceptForProfile(profile,candidate.concept_id)?'UNQUALIFIED_OPEN_WORLD':'UNQUALIFIED_EVIDENCE'}:{}),review_state:'PROPOSED'};
  if(occurrences.has(occurrenceId))assert.deepEqual(occurrences.get(occurrenceId),occurrence);
  else occurrences.set(occurrenceId,occurrence);
  return {revision_id:createRevisionId(candidate,occurrenceId),occurrence_id:occurrenceId,candidate_id:candidate.candidate_id,
   proposed_value:candidate.value,evidence_span_id:candidate.evidence.evidence_span_id,producer_model_run_id:candidate.route_provenance.model_run_id,
   disposition:candidate.disposition,disposition_reason:candidate.disposition_reason,review_state:candidate.review_state};
 });
 assert.deepEqual(snapshot.revisions,[...revisions,...clarifications]);assert.deepEqual(snapshot.occurrences,[...occurrences.values()]);
 for(const key of ['section_manifest','context_checkpoints','reconciliation_delivery'])assert.deepEqual(snapshot[key],run[key]||{});
}
function needsReportedOccurrenceContext(basis){
 return basis?.fact_account?.records?.some(row=>row.record_ref?.concept_id==='process.consideration_calculation'
  &&Object.hasOwn(row.record?.value||{},'reported_result_clause'))===true;
}
function createRegisteredReportedOccurrenceContext({registration,basis,sourceBundle,analysisRun:run,analysisSnapshot:snapshot,analysisModelStore}={}){
 const bundle=sourceBundle?.bundle||sourceBundle;
 assert(bundle&&run&&snapshot,'REGISTERED_REPORTED_OCCURRENCE_ANALYSIS_REQUIRED');
 const profile=savedProfile(run);
 const checked=createLocalSourceBundle({transactionId:bundle.transaction_id,admissionSetId:bundle.admission_set_id,
  packageDocument:bundle.package_document,sourceUnits:bundle.source_units,orderedSection:bundle.ordered_section,
  sourceGaps:bundle.source_gaps,governedSourceDescriptor:bundle.governed_source_descriptor});
 assert.deepEqual(checked,bundle);
 assert.equal(bundle.bundle_id,registration.source_bundle_id);
 assert.equal(bundle.transaction_id,registration.transaction_id);
 const section=bundle.ordered_section,ids=section.source_unit_ids;
 assert(Array.isArray(ids)&&ids.length&&new Set(ids).size===ids.length,'REGISTERED_REPORTED_OCCURRENCE_FULL_BACKGROUND_REQUIRED');
 assert.equal(section.collection_version,undefined,'REGISTERED_REPORTED_OCCURRENCE_FULL_BACKGROUND_REQUIRED');
 const {analysis_snapshot_id,...snapshotBody}=snapshot;
 assert.equal(analysis_snapshot_id,contentId('analysis-snapshot',snapshotBody));
 assert.equal(analysis_snapshot_id,registration.analysis_snapshot_id);
 assert.equal(run.analysis_run_id,registration.analysis_run_id);
 assert.equal(run.analysis_snapshot_id,analysis_snapshot_id);
 assert.equal(snapshot.analysis_run_id,run.analysis_run_id);
 for(const value of [run,snapshot]){
  assert.equal(value.transaction_id,bundle.transaction_id);
  assert.equal(value.admission_set_id,bundle.admission_set_id);
  assert.deepEqual(value.extraction_profile,profile);
 }
 assert.equal(run.status,'ready');assert.equal(snapshot.status,'completed');
 assert.deepEqual(run.ordered_section,section);
 assert.deepEqual(run.completed_source_unit_ids,ids);
 assert.deepEqual(run.failed_source_unit_ids,[]);
 assert.deepEqual(run.section_manifest?.units.map(unit=>unit.source_unit_id),ids);
 const start=run.extraction_prompt_start_input;
 assert(start&&isDeepStrictEqual(start.ordered_section,section),'REGISTERED_REPORTED_OCCURRENCE_NORMAL_RUN_REQUIRED');
 const expectedStart=Object.fromEntries(['transaction_id','admission_set_id','extraction_profile_id','idempotency_key',
  'extraction_prompt_version','source_bundle_id','combined_source_bundle_id','prior_source_evidence','persistent_source_evidence',
  'ordered_section','governed_source_descriptor','candidate_proof_processing'].filter(key=>Object.hasOwn(run,key)).map(key=>[key,run[key]]));
 assert.deepEqual(start,expectedStart,'REGISTERED_REPORTED_OCCURRENCE_START_CHANGED');
 assert.equal(run.extraction_profile_id,profile.profile_id);
 assert.equal(run.occurrence_identity_version,profile.occurrence_identity_version);
 assert((profile===recentProfile||profile===ownerProfile?['1.5.0']:['1.3.0','1.4.0']).includes(run.extraction_prompt_version));
 assert(!run.prior_source_window&&!run.prior_source_evidence&&!run.combined_source_bundle_id,'REGISTERED_REPORTED_OCCURRENCE_FULL_BACKGROUND_REQUIRED');
 assert.equal(run.extraction_prompt_binding,contentId('analysis-extraction-prompt',{analysis_run_id:run.analysis_run_id,version:start.extraction_prompt_version}));
 assert.equal(run.analysis_run_id,contentId('analysis-run',{contract_version:run.contract_version,...start,
  extraction_profile_version:profile.version,extraction_profile_digest:contentId('extraction-profile',profile),
  occurrence_identity_version:run.occurrence_identity_version,section_manifest_id:run.section_manifest.section_manifest_id}));
 const sourceFields=unit=>Object.fromEntries(['source_unit_id','document_id','start_byte','end_byte','text','text_sha256'].map(key=>[key,unit[key]]));
 assert.deepEqual(snapshot.source_units.map(sourceFields),bundle.source_units.map(sourceFields));
 assert.equal(snapshot.execution_coverage?.status,'COMPLETE');
 assert.deepEqual(snapshot.execution_coverage.processed_source_unit_ids,ids);
 assert.deepEqual(snapshot.execution_coverage.failed_source_unit_ids,[]);
 assertSavedResults(run,snapshot,ids);
 const bytes=Buffer.from(bundle.package_document.canonical_utf8_base64,'base64');
 assert.equal(sha(bytes),bundle.package_document.canonical_sha256);
 if(run.candidate_proof_processing!==undefined||snapshot.candidate_proof_processing!==undefined){
  assert(analysisModelStore&&analysisModelStore.model_runs&&Array.isArray(analysisModelStore.model_run_order),'REGISTERED_REPORTED_OCCURRENCE_MODELS_REQUIRED');
  assert.equal(new Set(analysisModelStore.model_run_order).size,analysisModelStore.model_run_order.length);
  assert.deepEqual(Object.keys(analysisModelStore.model_runs).sort(),[...analysisModelStore.model_run_order].sort());
  const models=analysisModelStore.model_run_order.map(id=>{const record=analysisModelStore.model_runs[id];assert.equal(record.model_run_id,id);return record;});
  assert.deepEqual(analysisModelStore.snapshots?.[snapshot.analysis_snapshot_id],snapshot);
  const checked=require('../storylines/candidate-proof-processing-verification').verifyCandidateProofProcessing({run,snapshot,
   modelRuns:models,sourceUnits:bundle.source_units,canonicalBytes:bytes,
   documents:[require('../storylines/ordinary-source-structural-profile').openOrdinarySourceStructuralDocument(bundle.package_document).document],
   sourceGaps:bundle.source_gaps});
  for(const hold of checked.holds)assert(!basis.fact_account.records.some(row=>row.record_ref.record_id===hold.candidate_id),'REGISTERED_REPORTED_OCCURRENCE_HELD_RECORD_SELECTED');
 }else assert.equal(analysisModelStore,undefined);
 assert.deepEqual(run.section_manifest,require('../storylines/phase1a-section-context').buildOrderedSectionManifest({
  admission:{documents:[{document_id:section.document_id}],sourceUnits:bundle.source_units,documentBytes:new Map([[section.document_id,bytes]])},
  admissionSetId:bundle.admission_set_id,orderedSection:section}),'REGISTERED_REPORTED_OCCURRENCE_MANIFEST_CHANGED');
 const binding=basis.fact_account.source_binding;
 assert.equal(binding.analysis_snapshot_id,analysis_snapshot_id);
 assert.deepEqual(binding.read_scope,{analysis_run_id:run.analysis_run_id});
 assert.equal(binding.document_id,section.document_id);
 assert.equal(binding.canonical_sha256,sha(bytes));
 assert.deepEqual(binding.background_range.source_unit_ids,ids);
 for(const key of ['start_byte','end_byte'])assert.equal(binding.background_range[key],section[key]);
 assert.equal(binding.background_range.text_sha256,sha(bytes.subarray(section.start_byte,section.end_byte)));
 const proofUnits=snapshot.source_units.map(({source_unit_id,start_byte,end_byte,text_sha256})=>({source_unit_id,start_byte,end_byte,text_sha256}));
 const context={version:profile===ownerProfile?OWNER_CONTEXT_VERSION:profile===recentProfile?RECENT_VERSION:VERSION,analysis_snapshot:structuredClone(snapshot),source_units:structuredClone(snapshot.source_units),canonical_bytes:bytes,
  reported_result_background:{start_byte:Math.min(...proofUnits.map(u=>u.start_byte)),end_byte:Math.max(...proofUnits.map(u=>u.end_byte)),units:proofUnits}};
 for(const record of basis.fact_account.records){
  if(record.record_ref.concept_id!=='process.consideration_calculation')continue;
  const candidate=snapshot.candidates.find(row=>row.candidate_id===record.record_ref.record_id);
  assert(candidate,'REGISTERED_REPORTED_OCCURRENCE_CANDIDATE_MISSING');
  assert.deepEqual(record.record.value,candidate.value);
  if(candidate.value.result_origin==='SOURCE_REPORTED'&&candidate.value.calculation_kind==='PREMIUM'&&candidate.value.result_unit==='PERCENT'){
   require('./combined-reported-occurrence').verifyCombinedReportedOccurrence({fact_account:basis.fact_account,record,context});
  }
 }
 const token=Object.freeze({version:'registered-reported-occurrence-context/1'});
 contexts.set(token,{fact_account_id:basis.fact_account.account_id,source_account_id:basis.fact_account.source_account_id,
  context});
 return token;
}
function reportedOccurrenceSourceForBasis(token,basis){
 const selected=contexts.get(token);
 assert(selected&&selected.fact_account_id===basis.fact_account.account_id
  &&selected.source_account_id===basis.fact_account.source_account_id,'REGISTERED_REPORTED_OCCURRENCE_CONTEXT_CHANGED');
 return {...structuredClone(selected.context),canonical_bytes:Buffer.from(selected.context.canonical_bytes)};
}
module.exports={needsReportedOccurrenceContext,createRegisteredReportedOccurrenceContext,reportedOccurrenceSourceForBasis,
 assertRegisteredSavedResults:assertSavedResults};
