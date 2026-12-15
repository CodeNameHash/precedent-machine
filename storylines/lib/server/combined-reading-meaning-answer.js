'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../storylines/phase0-analysis');
const {prepareCombinedMeaningAnswer}=require('./combined-search-answer');
const {partitionCombinedSearchMeaning}=require('./combined-search-meaning');
const {applyCombinedMeaningRepair}=require('./combined-search-meaning-repair');
const {loadLocalCombinedSearch}=require('./combined-reading-search');
const {loadLawyerReadingPreview}=require('./lawyer-reading-preview');
const PIN={audit:'a62e8817e4962ee416e71b0afa0c46b63962743aee6cdc7159de668268608f3a',
  old_index_folder:'0a23030e28d72dcc9047877cb3782d542760df49d4e353e88bb75e70baedeea9',
  current_index_id:'combined-search-index:9bd6250f6588be86299d6b7ec0024e7792d433c8c9b8676c335fd9be7d513035',
  preview_revision:'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12'};
function read(file,expected){
  const stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>10000000)throw Error('MEANING_ANSWER_FILE_INVALID');
  const bytes=fs.readFileSync(file),hash=createHash('sha256').update(bytes).digest('hex');
  if(expected&&expected!==hash)throw Error('MEANING_ANSWER_FILE_CHANGED');
  return {value:JSON.parse(bytes),sha256:hash};
}
function loadCheckedMetseraMeaningInputs({root=require('../root').storylinesRoot()}={}){
  const run=path.join(root,'.extract-runs/meaning-search-repair-metsera-20260913');
  const audit=read(path.join(run,'independent-audit.json'),PIN.audit).value;
  read(path.join(root,'.extract-runs/meaning-search-narrowed-metsera-20260913/independent-audit.json'),audit.original_source_audit_sha256);
  const saved=name=>read(path.join(run,name),audit.artifact_sha256[name]).value;
  const meaning_request=read(path.join(run,'meaning-request.json')).value;
  const partition_output=read(path.join(root,'.extract-runs/meaning-search-narrowed-metsera-20260913/decoded-result.json'),audit.original_failed_generation_sha256).value;
  const partition=partitionCombinedSearchMeaning(partition_output,meaning_request,{decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'});
  if(!isDeepStrictEqual(partition,saved('partition.json')))throw Error('MEANING_ANSWER_PARTITION_CHANGED');
  const applied=applyCombinedMeaningRepair({meaning_request,repair_request:saved('request.json'),model_result:saved('decoded-result.json'),output:saved('original-supported-output.json')});
  const stored=saved('result.json');
  if(Object.keys(applied).some(k=>!isDeepStrictEqual(applied[k],stored[k]))||applied.application_id!==audit.application_id
    ||!isDeepStrictEqual(partition.supported_result.output,saved('original-supported-output.json'))
    ||!isDeepStrictEqual(partition.withheld_findings,saved('withheld-findings.json')))throw Error('MEANING_ANSWER_REPAIR_LINEAGE_CHANGED');
  const original_index=read(path.join(root,'.extract-runs/combined-product-metsera-20260913/combined-search-versions',PIN.old_index_folder,'search-index.json')).value;
  return {original_index,meaning_request,checked_result:applied.checked_result,partition_output,
    source_check:{method:'AGENT_SOURCE_CHECK',request_id:meaning_request.request_id,
      output_id:contentId('combined-search-meaning-output',applied.checked_result.output),
      finding_ids:applied.checked_result.output.findings.map(f=>f.id),audit_sha256:[PIN.audit,audit.original_source_audit_sha256],
      repair_application_id:applied.application_id,original_generation_output_id:partition.original_output_id,
      partition_id:partition.partition_id,human_review:false,fact_acceptance:false}};
}
async function prepareLocalCheckedMeaningAnswer({allow_dependency_checked_reuse=false,environment=process.env.NODE_ENV}={}){
  if(environment==='production')throw Error('MEANING_ANSWER_LOCAL_ONLY');
  const input=loadCheckedMetseraMeaningInputs(),current_index=loadLocalCombinedSearch().index;
  const preview=await loadLawyerReadingPreview({source:'shared'});
  if(current_index.index_id!==PIN.current_index_id||preview.revision!==PIN.preview_revision)throw Error('MEANING_ANSWER_CURRENT_SELECTION_CHANGED');
  const reuse=allow_dependency_checked_reuse?{original_index_id:input.original_index.index_id,current_index_id:current_index.index_id,preview_revision:preview.revision}:null;
  return prepareCombinedMeaningAnswer({...input,current_index,preview,reuse});
}
module.exports={PIN,loadCheckedMetseraMeaningInputs,prepareLocalCheckedMeaningAnswer};
