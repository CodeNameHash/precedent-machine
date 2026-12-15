'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {createSavedStorylineReadScopeReader}=require('../../lib/server/storyline-read-scope');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {projectOrdinaryChronologicalAccount}=require('../../lib/client/ordinary-chronological-account');
const {createCombinedFactAccount}=require('../../lib/server/combined-fact-account');
const {prepareSavedSourceAuditHolds}=require('../../lib/server/combined-source-audit-holds');
const {applyDraftCorrectionSelections,prepareDraftCorrectionSelection}=require('../../lib/server/draft-correction-selection');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function prepareDraftCorrectionSource({product_directory,selections,source_review_ids,selected_audit}){
  assert(selected_audit&&selected_audit.schema==='packaged-source-audit-selection/1');
  const directory=path.resolve(product_directory),descriptor=JSON.parse(fs.readFileSync(path.join(directory,'source-audit-selection.json')));
  assert.equal(sha(fs.readFileSync(path.join(directory,'source-audit-selection.json'))),selected_audit.receipt_sha256);
  const scope={analysis_run_id:descriptor.analysis_run_id};
  const store=createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true});
  const snapshot=store.getSnapshot(descriptor.analysis_snapshot_id);
  assert.equal(store.getRun(scope.analysis_run_id).analysis_snapshot_id,snapshot.analysis_snapshot_id);
  const reader=createSavedStorylineReadScopeReader({directory,reviewStore:{readByStorylineReleaseId:async()=>null},
    pinnedSnapshot:{...scope,analysis_snapshot_id:snapshot.analysis_snapshot_id}});
  const bundle=loadLocalSourceBundle({directory});
  assert.equal(bundle.bundle.bundle_id,descriptor.source_bundle_id);
  const base_input={snapshot,read_scope:await reader.read(scope),canonical_bytes:bundle.readCanonicalBytes(),
    ordered_background_directory:directory,evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0})};
  const source=projectOrdinaryChronologicalAccount(base_input.read_scope),facts=createCombinedFactAccount(base_input);
  const source_audit_holds=prepareSavedSourceAuditHolds({snapshot,directory,selectedAudit:selected_audit,source_account:source,fact_account:facts});
  assert.equal(source_audit_holds.candidate_source_audit_id,descriptor.candidate_source_audit_id);
  base_input.model_assessments=source_audit_holds.model_assessments;
  const application=applyDraftCorrectionSelections({base_input,selections,source_review_ids});
  const replaced=new Set(application.lineage.map(row=>row.original_record_ref.record_id));
  const retained=source_audit_holds.model_assessments.filter(row=>!replaced.has(row.record_ref.record_id));
  for(const hold of retained){
    const row=application.fact_account.records.find(row=>row.record_ref.record_id===hold.record_ref.record_id);
    assert(row);assert.equal(row.checks.model.state,hold.state);assert.equal(row.checks.model.assessment_id,hold.assessment_id);
  }
  const receipt={schema:'draft-correction-source-preparation/1',analysis_snapshot_id:snapshot.analysis_snapshot_id,
    source_bundle_id:bundle.bundle.bundle_id,candidate_source_audit_id:descriptor.candidate_source_audit_id,
    original_fact_account_id:application.original_fact_account_id,fact_account_id:application.fact_account.account_id,
    selection_ids:selections.map(row=>row.selection_id),source_review_ids,
    original_negative_hold_count:source_audit_holds.model_assessments.length,retained_negative_hold_count:retained.length,
    corrected_original_hold_count:source_audit_holds.model_assessments.length-retained.length,
    state:'DRAFT',provider_calls:0,human_acceptance:false,fact_acceptance:false,publication:false};
  return {base_input,bundle,application,source_audit_holds,receipt:{...receipt,receipt_id:contentId('draft-correction-source-preparation',receipt)}};
}
async function saveDraftCorrectionSource(config){
  const root=path.resolve(__dirname,'../..'),destination=path.resolve(config.output_directory);
  assert(destination.startsWith(path.join(root,'.extract-runs')+path.sep)&&!fs.existsSync(destination));
  const inputFiles=(config.correction_file?[config.correction_file,config.source_review_file]:config.selections.map(row=>row.file)).map(file=>path.resolve(file));
  const originals=[...inputFiles,...['local-source-bundle.json','source-audit-selection.json','analysis/phase1a-analysis.json','analysis/candidate-source-audit.json']
    .map(file=>path.join(path.resolve(config.product_directory),file))];
  const hashes=Object.fromEntries(originals.map(file=>[file,sha(fs.readFileSync(file))]));
  const verify=()=>{for(const [file,hash]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(file)),hash);};
  let files,selections,source_review_ids;
  if(config.correction_file){
    assert(!config.selections);
    files=[config.correction_file,config.source_review_file].map(file=>path.resolve(file));
    const descriptor=JSON.parse(fs.readFileSync(path.join(config.product_directory,'source-audit-selection.json')));
    const snapshot=createFilePhase1AStore({directory:path.join(config.product_directory,'analysis'),readOnly:true}).getSnapshot(descriptor.analysis_snapshot_id);
    selections=[prepareDraftCorrectionSelection({snapshot,correction:JSON.parse(fs.readFileSync(files[0])),
      source_review:JSON.parse(fs.readFileSync(files[1])),expected_review_id:config.expected_review_id})];
    source_review_ids=[config.expected_review_id];
  }else{
    files=config.selections.map(row=>path.resolve(row.file));
    selections=files.map(file=>JSON.parse(fs.readFileSync(file)));
    source_review_ids=config.selections.map(row=>row.source_review_id);
  }
  const prepared=await prepareDraftCorrectionSource({product_directory:config.product_directory,selections,
    source_review_ids,selected_audit:config.selected_audit});
  verify();
  fs.mkdirSync(destination,{mode:0o700});
  for(const [name,value]of Object.entries({config,selections,application:prepared.application,'source-audit-holds':prepared.source_audit_holds,
    receipt:prepared.receipt,'input-hashes':hashes}))saveExclusive(path.join(destination,name+'.json'),value);
  verify();
  return prepared;
}
module.exports={prepareDraftCorrectionSource,saveDraftCorrectionSource};
if(require.main===module)saveDraftCorrectionSource(JSON.parse(fs.readFileSync(process.argv[2])))
  .then(result=>console.log(JSON.stringify(result.receipt))).catch(error=>{console.error(error.stack);process.exitCode=1;});
