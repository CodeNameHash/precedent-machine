'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const audit=require('../../lib/storylines/phase1c-candidate-source-audit');
const format=require('../../lib/storylines/phase1c-candidate-source-audit-format');
const {renderCandidateSourceAuditPrompt}=require('../../lib/storylines/candidate-source-audit-prompt');
const {sourceAuditValueGuidanceForProcessProfile}=require('../../lib/storylines/phase1c-candidate-source-audit-runner');
const {getProcessProfileDefinition}=require('../../lib/storylines/process-profile-runtime');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const VERSION='audit-prose-support-diagnostic/1';
const RULE='For every non-null prose field, assess each factual assertion, not only the main event. Every assertion must be supported by the cited supplied source. A statement about extraction, the supplied input, a page or quotation ending, or missing continuation is processing commentary, not a transaction fact merely because the input has that property. If such unsupported commentary is mixed with supported facts, mark the whole field UNSUPPORTED. A supported concept does not rescue an unsupported phrase. Preserve uncertainty, qualifications, non-disclosure and incompleteness when the source itself states them as facts about the transaction or participants. Do not delete words by pattern, complete missing source text, or infer a missing fact. Any proposed value must contain only source-supported factual assertions and remains a proposal.';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function expectedBaseline(request,processProfile){
  assert.equal(request.purpose,'candidate-source-audit','AUDIT_REQUEST_REQUIRED');
  assert.equal(request.contract_version,audit.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_CONTRACT_VERSION,'AUDIT_CONTRACT_UNSUPPORTED');
  assert.equal(request.request_digest,modelRequestDigest(request),'REQUEST_ID_CHANGED');
  audit.assertCandidateSourceAuditProfile(request.source_audit_profile);
  assert.equal(request.source_audit_profile.contract_version,request.contract_version,'AUDIT_PROFILE_MISMATCH');
  audit.assertPhase2BatchBinding(request.target_process_profile_binding);
  const profile=getProcessProfileDefinition(processProfile);
  assert.equal(profile.process_contract_version,request.target_process_profile_binding.process_contract_version,'PROCESS_PROFILE_MISMATCH');
  return renderCandidateSourceAuditPrompt({request,
    output_contract_version:format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT_VERSION,
    output_contract:format.PHASE2_CONCEPT_FIT_SOURCE_AUDIT_OUTPUT_CONTRACT,
    source_audit_mode:'PHASE2_CONCEPT_FIT',
    field_support_json_pointers:format.fieldSupportPointerGuidance(request.candidates),
    target_value_schemas:format.targetValueSchemaGuidance(request.candidates,profile),
    target_concept_semantics:format.targetConceptSemanticsGuidance(request.candidates,profile),
    value_schema_guidance:sourceAuditValueGuidanceForProcessProfile(profile)});
}
function prepareDiagnostic({requestBytes,baselineBytes,processProfile,requestSha256,baselineSha256,
  version,baselineProvenance}){
  assert.equal(version,VERSION,'DIAGNOSTIC_VERSION_UNSUPPORTED');
  assert(['SAVED_PROMPT','RECONSTRUCTED_FROM_FROZEN_RENDERER'].includes(baselineProvenance),'BASELINE_PROVENANCE_REQUIRED');
  assert(Buffer.isBuffer(requestBytes)&&Buffer.isBuffer(baselineBytes),'EXACT_BYTES_REQUIRED');
  assert.equal(sha(requestBytes),requestSha256,'REQUEST_BYTES_CHANGED');
  assert.equal(sha(baselineBytes),baselineSha256,'BASELINE_BYTES_CHANGED');
  const request=JSON.parse(requestBytes.toString('utf8')),baseline=baselineBytes.toString('utf8');
  assert(Buffer.from(baseline).equals(baselineBytes),'BASELINE_UTF8_INVALID');
  const lines=baseline.split('\n').filter(line=>line.startsWith('REQUEST_JSON:'));
  assert.equal(lines.length,1,'SOLE_REQUEST_PAYLOAD_REQUIRED');
  assert.equal(lines[0],'REQUEST_JSON:'+JSON.stringify(request),'REQUEST_PAYLOAD_CHANGED');
  assert.equal(baseline,expectedBaseline(request,processProfile),'COMPLETE_BASELINE_MISMATCH');
  const prefix=`ISOLATED_DIAGNOSTIC_RULE:${VERSION}\n${RULE}\n`;
  const variant=Buffer.concat([Buffer.from(prefix),baselineBytes]);
  return {baseline:Buffer.from(baselineBytes),variant,request:Buffer.from(requestBytes),
    receipt:{schema:VERSION,baseline_provenance:baselineProvenance,
      baseline_provenance_basis:'CALLER_DECLARED_NOT_NATIVE_DISPATCH_PROOF',
      request_sha256:requestSha256,request_id:request.request_digest,
      baseline_sha256:baselineSha256,variant_sha256:sha(variant),rule_sha256:sha(Buffer.from(RULE)),
      transformation:'EXACT_PREFIX_PLUS_UNCHANGED_BASELINE',provider_calls:0,
      normal_audit_store_changes:false,fact_acceptance:false,improvement_established:false,
      qualification:'PREPARATION_ONLY_NOT_SEMANTIC_VALIDATION'}};
}
function pinnedInput(root,descriptor){
  assert.deepEqual(Object.keys(descriptor||{}).sort(),['path','sha256']);
  assert(typeof descriptor.path==='string'&&!path.isAbsolute(descriptor.path)&&!descriptor.path.includes('\\')
    &&descriptor.path.split('/').every(part=>part&&part!=='.'&&part!=='..'),'INPUT_PATH_INVALID');
  assert(/^[a-f0-9]{64}$/.test(descriptor.sha256),'INPUT_HASH_INVALID');
  const file=path.join(root,descriptor.path);
  assert.equal(fs.realpathSync(file),file,'INPUT_SYMLINK_REFUSED');
  const before=fs.lstatSync(file);assert(before.isFile()&&!before.isSymbolicLink()&&before.size<=16*1024*1024,'INPUT_FILE_INVALID');
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  let bytes;try{bytes=fs.readFileSync(fd);assert.equal(fs.fstatSync(fd).size,bytes.length);}finally{fs.closeSync(fd);}
  assert.equal(sha(bytes),descriptor.sha256,'INPUT_CHANGED');
  return bytes;
}
function save(file,bytes){
  const fd=fs.openSync(file,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const parent=fs.openSync(path.dirname(file),fs.constants.O_RDONLY);
  try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
}
function prepareFiles(input){
  assert.deepEqual(Object.keys(input).sort(),['baseline','baselineProvenance','inputDirectory','outputDirectory','processProfile','request','version'].sort());
  const {inputDirectory:root,outputDirectory:output}=input;
  assert(path.isAbsolute(root)&&path.resolve(root)===root&&fs.realpathSync(root)===root,'INPUT_ROOT_INVALID');
  assert(path.isAbsolute(output)&&path.resolve(output)===output&&path.dirname(output)===path.dirname(root)
    &&output!==root,'NEW_SIBLING_REQUIRED');
  assert.equal(fs.realpathSync(path.dirname(output)),path.dirname(output),'OUTPUT_PARENT_SYMLINK_REFUSED');
  assert(!fs.existsSync(output),'OUTPUT_EXISTS');
  const read=()=>({requestBytes:pinnedInput(root,input.request),baselineBytes:pinnedInput(root,input.baseline),
    processProfile:JSON.parse(pinnedInput(root,input.processProfile))});
  const values=read(),prepared=prepareDiagnostic({...values,version:input.version,
    baselineProvenance:input.baselineProvenance,requestSha256:input.request.sha256,baselineSha256:input.baseline.sha256});
  const utilityHash=sha(fs.readFileSync(__filename));
  assert.deepEqual(read(),values,'INPUT_CHANGED');
  fs.mkdirSync(output,{mode:0o700});
  save(path.join(output,'baseline.txt'),prepared.baseline);
  save(path.join(output,'variant.txt'),prepared.variant);
  save(path.join(output,'request.json'),prepared.request);
  assert.deepEqual(read(),values,'INPUT_CHANGED');
  const receipt={...prepared.receipt,input_files:{request:input.request,baseline:input.baseline,process_profile:input.processProfile},
    utility_sha256:utilityHash,files:{'baseline.txt':sha(prepared.baseline),'variant.txt':sha(prepared.variant),
      'request.json':sha(prepared.request)}};
  save(path.join(output,'receipt.json'),Buffer.from(JSON.stringify(receipt)+'\n'));
  return receipt;
}
module.exports={VERSION,RULE,expectedBaseline,prepareDiagnostic,prepareFiles};
if(require.main===module){
  try{assert.equal(process.argv.length,3,'CONFIG_FILE_REQUIRED');
    process.stdout.write(JSON.stringify(prepareFiles(JSON.parse(fs.readFileSync(process.argv[2]))))+'\n');
  }catch(error){process.stderr.write(error.stack+'\n');process.exitCode=1;}
}
