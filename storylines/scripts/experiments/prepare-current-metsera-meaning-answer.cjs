'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {partitionCombinedSearchMeaning}=require('../../lib/server/combined-search-meaning');
const {applyCombinedMeaningRepair}=require('../../lib/server/combined-search-meaning-repair');
const {prepareCombinedMeaningAnswer}=require('../../lib/server/combined-search-answer');
const {loadLawyerReadingPreview}=require('../../lib/server/lawyer-reading-preview');
const ROOT=path.resolve(__dirname,'../..');
const PARENT='.extract-runs/meaning-search-current-metsera-20260914';
const REPAIR='.extract-runs/meaning-search-current-context-repair-20260914';
const INDEX='.extract-runs/combined-product-metsera-20260913/combined-search-versions/ec7ea164660a56a74cb08821e414b0f93f6c1a72d33b41716f3ab3b09628be12/search-index.json';
const REVISION='5d25b8d9accf133656257968a9f475d0ed4919c12accd10132af637da11261fd';
const sha=b=>createHash('sha256').update(b).digest('hex');
function loadCheckedInputs({directory=ROOT}={}){
  const root=path.resolve(directory);
  const inputs={};
  const read=file=>{const b=fs.readFileSync(path.join(root,file));inputs[file]=sha(b);return b;};
  const json=file=>JSON.parse(read(file));
  const repairAudit=json(REPAIR+'/independent-source-audit.json');
  const originalAudit=json(PARENT+'/source-audit.json');
  for(const [n,h]of Object.entries(repairAudit.artifacts_sha256))assert.equal(sha(read(REPAIR+'/'+n)),h);
  for(const [n,h]of Object.entries(originalAudit.original_file_sha256))assert.equal(sha(read(PARENT+'/'+n)),h);
  const frozen=json(REPAIR+'/frozen.json');
  for(const [n,h]of Object.entries(frozen.original_files_sha256))assert.equal(sha(read(PARENT+'/'+n)),h);
  function native(directory,request){
    const t=json(directory+'/transport.json'),final=read(directory+'/raw-final.txt').toString();
    assert.equal(t.exitCode,0);
    const parsed=parseCodexJsonLines(t.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
    assert.deepEqual(parsed,json(directory+'/parsed.json'));
    const output=decodeCombinedModelReferences(parsed.output,{request,model_request:json(directory+'/coded-request.json'),reference_binding:json(directory+'/reference-binding.json')});
    assert.deepEqual(output,json(directory+'/decoded-result.json'));
    return output;
  }
  const meaning_request=json(PARENT+'/request.json'),partition_output=native(PARENT,meaning_request);
  const partition=partitionCombinedSearchMeaning(partition_output,meaning_request,{decision_anchor_policy:'OWNED_DECISION_OR_ASSESSMENT_V2'});
  assert.deepEqual(partition,json(PARENT+'/partition.json'));
  assert.deepEqual(partition,json(REPAIR+'/partition.json'));
  assert.deepEqual(partition.supported_result.output,json(REPAIR+'/original-supported-output.json'));
  assert.deepEqual(partition.withheld_findings,json(REPAIR+'/withheld-findings.json'));
  const repair_request=json(REPAIR+'/request.json');
  const applied=applyCombinedMeaningRepair({meaning_request,repair_request,model_result:native(REPAIR,repair_request),output:partition.supported_result.output});
  const stored=json(REPAIR+'/result.json');
  for(const [k,v]of Object.entries(applied))assert.deepEqual(stored[k],v);
  assert.equal(applied.application_id,repairAudit.application_id);
  const index=json(INDEX);
  const source_check={method:'AGENT_SOURCE_CHECK',request_id:meaning_request.request_id,
    output_id:contentId('combined-search-meaning-output',applied.checked_result.output),
    finding_ids:applied.checked_result.output.findings.map(f=>f.id),
    audit_sha256:[inputs[PARENT+'/source-audit.json'],inputs[REPAIR+'/independent-source-audit.json']],
    original_generation_output_id:partition.original_output_id,partition_id:partition.partition_id,
    repair_application_id:applied.application_id,human_review:false,fact_acceptance:false};
  for(const [file,h]of Object.entries(inputs))assert.equal(sha(fs.readFileSync(path.join(root,file))),h);
  return {original_index:index,meaning_request,checked_result:applied.checked_result,partition_output,source_check,
    input_files_sha256:inputs,repair_application_id:applied.application_id,partition_id:partition.partition_id};
}
async function prepare(){
  const checked=loadCheckedInputs(),index=checked.original_index,inputs=checked.input_files_sha256;
  const preview=await loadLawyerReadingPreview({source:'shared',revision:REVISION});
  const answer=prepareCombinedMeaningAnswer({...checked,current_index:index,preview,include_full_source_passages:true});
  for(const finding of answer.findings)for(const passage of finding.source_passages)
    assert.deepEqual(passage,index.background_passages.find(p=>p.source_index===passage.source_index));
  for(const [file,h]of Object.entries(inputs))assert.equal(sha(fs.readFileSync(path.join(ROOT,file))),h);
  const receipt={schema:'current-metsera-derived-meaning-answer/1',answer_id:answer.answer_id,
    answer_sha256:sha(JSON.stringify(answer)),reading_revision:REVISION,preview_id:preview.previewId,
    index_id:index.index_id,repair_application_id:checked.repair_application_id,partition_id:checked.partition_id,
    native_origins:[PARENT,REPAIR],input_files_sha256:inputs,full_source_passages_included:true,
    source_check:checked.source_check,model_calls:0,answer_selected:false,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {answer,receipt};
}
if(require.main===module)prepare().then(({answer,receipt})=>{
  if(process.argv[2]==='save'){
    const directory=path.join(ROOT,REPAIR,'derived-answer');fs.mkdirSync(directory,{recursive:false,mode:0o700});
    saveExclusive(path.join(directory,'answer.json'),answer);saveExclusive(path.join(directory,'receipt.json'),receipt);
  }else if(process.argv.length!==2)throw Error('Use no argument or save.');
  console.log(JSON.stringify({answer_id:answer.answer_id,findings:answer.findings.length,withheld:answer.withheld_findings.length,
    bytes:Buffer.byteLength(JSON.stringify(answer)),receipt,answer:undefined}));
}).catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={prepare,loadCheckedInputs};
