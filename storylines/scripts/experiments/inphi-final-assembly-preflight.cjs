'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util');

const MANIFEST_SCHEMA='inphi-final-assembly-preflight-manifest/1';
const REQUIRED_BATCH_FILES=['request.json','frozen.json','generation.prompt.txt','generation.reservation.json',
  'generation.transport.json','generation.final.txt','generation.parsed.json','generation.result.json','source-review.json'];
const HASH=/^[a-f0-9]{64}$/;
const BATCH=/^(?:00[0-9]|01[01])$/;
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(`INPHI_FINAL_ASSEMBLY_PREFLIGHT_${code}`);};
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;

function resolveInput(root,value){
  if(typeof value!=='string'||!value||value.includes('\\'))fail('PATH_INVALID');
  const base=path.resolve(root),file=path.resolve(base,value);
  if(file!==base&&!file.startsWith(base+path.sep))fail('PATH_OUTSIDE_ROOT');
  return file;
}
function readPinned(root,descriptor,{missing=false,parse=true}={}){
  if(!plain(descriptor)||typeof descriptor.file!=='string'||!HASH.test(descriptor.sha256||''))fail('PIN_INVALID');
  const file=resolveInput(root,descriptor.file);
  if(!fs.existsSync(file)){if(missing)return null;fail('PIN_MISSING');}
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||fs.realpathSync(file)!==file)fail('PIN_NOT_REGULAR_FILE');
  const bytes=fs.readFileSync(file),actual=sha(bytes);
  if(actual!==descriptor.sha256)fail('HASH_MISMATCH');
  return {file,bytes,value:parse?JSON.parse(bytes):null,sha256:actual};
}
function readPinnedRunFile(root,directory,name,expected){
  if(!HASH.test(expected||''))return null;
  return readPinned(root,{file:path.join(directory,name),sha256:expected},{missing:true,parse:name.endsWith('.json')});
}
function capturePreservation(root,manifest,options){
  validateManifest(manifest,{requireCorrection:Boolean(options?.correction)});
  const directory=resolveInput(root,'.extract-runs');
  if(!fs.existsSync(directory))fail('PRESERVATION_DIRECTORY_MISSING');
  const stat=fs.lstatSync(directory);
  if(!stat.isDirectory()||stat.isSymbolicLink()||fs.realpathSync(directory)!==directory)fail('PRESERVATION_DIRECTORY_INVALID');
  return {directory:path.relative(root,directory),files:inventory(directory,'',{allowSymlinks:true})};
}
function preservationResult(before,after){
  if(!isDeepStrictEqual(after,before))fail('OUTPUTS_CHANGED_DURING_PREFLIGHT');
  return {state:'BYTE_INVENTORIES_UNCHANGED',scope:before.directory,directory_count:1,
    file_count:Object.keys(before.files).length};
}
function validateManifest(manifest,{requireCorrection=false}={}){
  if(!plain(manifest)||manifest.schema!==MANIFEST_SCHEMA||!plain(manifest.preparation)
    ||!plain(manifest.receipt)||!plain(manifest.meeting_kind_review)
    ||typeof manifest.meeting_kind_review.file!=='string'||!HASH.test(manifest.meeting_kind_review.sha256||'')
    ||!Array.isArray(manifest.batches)||manifest.batches.length!==12)fail('MANIFEST_INVALID');
  const expected=Array.from({length:12},(_,index)=>String(index).padStart(3,'0'));
  if(!isDeepStrictEqual(manifest.batches.map(row=>row?.index),expected))fail('BATCH_SET_INVALID');
  for(const row of manifest.batches){
    if(!plain(row)||!BATCH.test(row.index)||typeof row.directory!=='string'||!plain(row.files))fail('BATCH_DESCRIPTOR_INVALID');
    for(const [name,hash]of Object.entries(row.files))if(!name||path.basename(name)!==name||!HASH.test(hash))fail('BATCH_PIN_INVALID');
  }
  if(requireCorrection&&!plain(manifest.correction))fail('CORRECTION_MANIFEST_REQUIRED');
  return manifest;
}
function recreateMeetingKindReview({preparation,review,canonical_bytes}){
  return require('../../lib/server/combined-meeting-kind-review').prepareMeetingKindReview({
    fact_account:preparation.fact_account,event_account:preparation.event_account,
    classifications:review.classifications,source_units:preparation.source_units,canonical_bytes,
    semantic_review:preparation.semantic_review||null});
}
function validatePinnedMeetingKindReview({root,manifest,preparation}){
  const pin=readPinned(root,manifest.meeting_kind_review),review=pin.value;
  const sourceDirectory=resolveInput(root,manifest.correction.source_directory);
  const canonical_bytes=require('../../lib/storylines/local-source-bundle')
    .loadLocalSourceBundle({directory:sourceDirectory}).readCanonicalBytes();
  const recreated=recreateMeetingKindReview({preparation,review,canonical_bytes});
  if(!isDeepStrictEqual(recreated,review))fail('MEETING_KIND_REVIEW_CHANGED');
  return {review,file:path.relative(root,pin.file),sha256:pin.sha256,review_id:review.review_id,
    classification_count:review.classifications.length};
}
function validateReview({review,request,result,hashes,preparedRequestHash}){
  if(review.schema!=='independent-generated-reading-source-review/1'
    ||review.state!=='SOURCE_SUPPORT_REVIEWED_NOT_ACCEPTED'
    ||review.reviewer_kind!=='INDEPENDENT_AGENT_SOURCE_REVIEW'
    ||review.request_id!==request.request_id
    ||review.request_file_sha256!==hashes['request.json']
    ||review.prepared_request_file_sha256!==preparedRequestHash
    ||review.result_file_sha256!==hashes['generation.result.json']
    ||review.frozen_file_sha256!==hashes['frozen.json']
    ||review.fact_acceptance!==false||review.publication!==false
    ||(review.human_review??review.human_review_state)!=='NOT_REVIEWED'
    ||review.original_result_modified===true||!Array.isArray(review.findings)||review.findings.length
    ||!Array.isArray(review.event_reviews)||review.event_reviews.length!==request.event_ids.length)fail('SOURCE_REVIEW_INVALID');
  const outputIds=result.output.proposed_claims.map(row=>row.event_id),reviewIds=review.event_reviews.map(row=>row.event_id);
  if(new Set(outputIds).size!==request.event_ids.length||new Set(reviewIds).size!==request.event_ids.length
    ||!isDeepStrictEqual([...outputIds].sort(),[...request.event_ids].sort())
    ||!isDeepStrictEqual([...reviewIds].sort(),[...request.event_ids].sort())
    ||review.event_reviews.some(row=>row.verdict!=='NO_MATERIAL_UNSUPPORTED_MEANING_FOUND'))fail('SOURCE_REVIEW_EVENTS_INVALID');
}
function inspectSavedGenerationReviewPairs({root,manifest,validateGeneration=null,parseGeneration=null}={}){
  validateManifest(manifest);
  const before=capturePreservation(root,manifest);
  const preparationPin=readPinned(root,manifest.preparation),receiptPin=readPinned(root,manifest.receipt);
  const preparation=preparationPin.value,receipt=receiptPin.value;
  if(receipt.files?.['preparation.json']!==manifest.preparation.sha256
    ||!Array.isArray(preparation.batches?.requests)||preparation.batches.requests.length!==12)fail('PREPARATION_BINDING_INVALID');
  const validate=validateGeneration||require('../../lib/server/combined-reading-generation').validateCombinedReadingGeneration;
  const completed=[],missing_batches=[];
  for(const descriptor of manifest.batches){
    const index=Number(descriptor.index),requestHash=receipt.files?.[`requests/${descriptor.index}.json`];
    if(!HASH.test(requestHash||''))fail('PREPARED_REQUEST_PIN_MISSING');
    const preparedRequestPin=readPinned(root,{file:path.relative(root,path.join(path.dirname(preparationPin.file),
      'requests',`${descriptor.index}.json`)),sha256:requestHash});
    if(!isDeepStrictEqual(preparedRequestPin.value,preparation.batches.requests[index]))fail('PREPARED_REQUEST_CHANGED');
    const missing=[];
    for(const name of REQUIRED_BATCH_FILES){
      if(!HASH.test(descriptor.files[name]||'')){missing.push({file:name,reason:'MANIFEST_PIN_MISSING'});continue;}
      const file=resolveInput(root,path.join(descriptor.directory,name));
      if(!fs.existsSync(file))missing.push({file:name,reason:'FILE_MISSING'});
    }
    if(missing.length){
      for(const [name,hash]of Object.entries(descriptor.files))if(fs.existsSync(resolveInput(root,path.join(descriptor.directory,name))))
        readPinnedRunFile(root,descriptor.directory,name,hash);
      missing_batches.push({index:descriptor.index,directory:descriptor.directory,missing});continue;
    }
    const files=Object.fromEntries(Object.entries(descriptor.files).map(([name,hash])=>[name,readPinnedRunFile(root,descriptor.directory,name,hash)]));
    if(Object.values(files).some(value=>value===null))fail('BATCH_FILE_DISAPPEARED');
    const request=files['request.json'].value,frozen=files['frozen.json'].value,result=files['generation.result.json'].value;
    const review=files['source-review.json'].value,transport=files['generation.transport.json'].value;
    const reservation=files['generation.reservation.json'].value,parsed=files['generation.parsed.json'].value;
    const replay=(parseGeneration||require('../../lib/storylines/codex-cli-model-provider').parseCodexJsonLines)(transport.stdout,
      {nativeFinalState:'PRESENT',nativeFinalResponse:files['generation.final.txt'].bytes.toString('utf8'),nativeFinalRequired:true});
    if(!isDeepStrictEqual(request,preparation.batches.requests[index])
      ||frozen.request_id!==request.request_id||frozen.request_sha256!==descriptor.files['request.json']
      ||frozen.authorised_calls!==1||frozen.prior_attempt!==null||!isDeepStrictEqual(frozen.validation_findings,[])
      ||frozen.fact_acceptance!==false||transport.exitCode!==0||(transport.exitSignal??null)!==null
      ||frozen.prompt_sha256!==descriptor.files['generation.prompt.txt']
      ||reservation.frozen_sha256!==descriptor.files['frozen.json']
      ||reservation.request_sha256!==descriptor.files['request.json']
      ||reservation.prompt_sha256!==descriptor.files['generation.prompt.txt']
      ||reservation.generation_id!==frozen.generation_id||reservation.request_id!==request.request_id
      ||result.request_sha256!==descriptor.files['request.json']||result.generation_id!==frozen.generation_id
      ||frozen.reference_encoding!==undefined||!isDeepStrictEqual(replay,parsed)
      ||Object.entries(parsed).some(([key,value])=>!isDeepStrictEqual(result[key],value))
      ||result.output?.request_id!==request.request_id||!isDeepStrictEqual(parsed.output,result.output))fail('GENERATION_BINDING_INVALID');
    const validated=validate(result.output,request);
    if(result.validated!==undefined&&!isDeepStrictEqual(validated,result.validated))fail('GENERATION_VALIDATION_CHANGED');
    validateReview({review,request,result,hashes:descriptor.files,preparedRequestHash:requestHash});
    completed.push({index:descriptor.index,request_id:request.request_id,events:request.event_ids.length,
      claims:result.output.proposed_claims.length,review_state:review.state,
      prepared_request_sha256:requestHash,execution_request_sha256:descriptor.files['request.json']});
  }
  const preservation=preservationResult(before,capturePreservation(root,manifest));
  return {schema:'inphi-final-assembly-generation-preflight/1',ready:missing_batches.length===0,
    completed,missing_batches,preparation_sha256:preparationPin.sha256,receipt_sha256:receiptPin.sha256,
    provider_calls:0,writes:0,preservation,assembly:false,registration:false,preparation};
}

function inventory(directory,prefix='',{allowSymlinks=false}={}){
  const result={};
  for(const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    const file=path.join(directory,entry.name),name=prefix+entry.name,stat=fs.lstatSync(file);
    if(stat.isSymbolicLink()){
      if(!allowSymlinks)fail('SOURCE_SYMLINK');
      const target=Buffer.from(fs.readlinkSync(file));result[name]={type:'SYMLINK',target_sha256:sha(target)};
    }
    else if(stat.isDirectory())Object.assign(result,inventory(file,name+'/',{allowSymlinks}));
    else if(stat.isFile())result[name]=sha(fs.readFileSync(file));
    else fail('SOURCE_ENTRY_INVALID');
  }
  return result;
}
function verifyPreparationDirectory(root,descriptor){
  const pin=readPinned(root,descriptor),directory=path.dirname(pin.file),prepared=pin.value;
  if(!plain(prepared.files)||Object.keys(prepared.files).length===0)fail('CORRECTION_PREPARATION_INVALID');
  for(const [name,hash]of Object.entries(prepared.files)){
    if(typeof name!=='string'||!name||path.isAbsolute(name)||path.resolve(directory,name)===directory
      ||!path.resolve(directory,name).startsWith(directory+path.sep))fail('CORRECTION_PREPARATION_FILE_INVALID');
    readPinned(root,{file:path.relative(root,path.join(directory,name)),sha256:hash},{parse:name.endsWith('.json')});
  }
  return {pin,directory,prepared};
}
async function defaultCorrectionReconstruction({root,sourceDirectory,selections,receipt}){
  const req=relative=>require(path.join(root,relative));
  return req('lib/storylines/candidate-proof-verification-session').withCandidateProofVerificationSession(async()=>{
    const store=req('lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(sourceDirectory,'analysis'),readOnly:true});
    const audits=Object.values(JSON.parse(fs.readFileSync(path.join(sourceDirectory,'analysis/candidate-source-audit.json'))).audits);
    if(audits.length!==1)fail('CORRECTION_AUDIT_INVALID');
    const audit=audits[0],snapshot=store.getSnapshot(audit.base_analysis_snapshot_id);
    if(snapshot.analysis_snapshot_id!==receipt.analysis_snapshot_id)fail('CORRECTION_SNAPSHOT_CHANGED');
    const scope={analysis_run_id:snapshot.analysis_run_id};
    const reader=req('lib/server/storyline-read-scope').createSavedStorylineReadScopeReader({directory:sourceDirectory,
      reviewStore:{readByStorylineReleaseId:async()=>null},pinnedSnapshot:{...scope,analysis_snapshot_id:snapshot.analysis_snapshot_id}});
    const projection=await reader.read(scope),source=req('lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:sourceDirectory});
    const base_input={snapshot,read_scope:projection,canonical_bytes:source.readCanonicalBytes(),
      evidence_catalog:await reader.readAllEvidence(scope,{before_bytes:0,after_bytes:0}),
      candidate_proof_context:req('lib/server/saved-candidate-proof-context').loadSavedCandidateProofContext({directory:sourceDirectory,snapshot}),
      ...(snapshot.source_scope?{background_scope:req('lib/storylines/ordinary-background-record-scope')
        .classifyOrdinaryBackgroundRecordScope({analysis_snapshot:snapshot})}:{ordered_background_directory:sourceDirectory})};
    const create=req('lib/server/combined-fact-account').createCombinedFactAccount;
    const original=create(base_input),sourceAccount=req('lib/client/ordinary-chronological-account').projectOrdinaryChronologicalAccount(projection);
    base_input.model_assessments=req('lib/server/combined-source-audit-holds').prepareSavedSourceAuditHolds({snapshot,
      directory:sourceDirectory,source_account:sourceAccount,fact_account:original,sourceAuditProfile:audit.audit_profile}).model_assessments;
    const api=req('lib/server/draft-correction-selection');
    const context=api.createDraftCorrectionContext({base_input,selections,source_review_ids:selections.map(row=>row.source_review_id)});
    return {context,snapshot,verifyApplication:(expected)=>api.verifiedDraftCorrectionApplication(expected.fact_account,context)};
  });
}
async function reconstructSixCorrectionColdLoad({root,manifest,reconstruct=defaultCorrectionReconstruction}={}){
  validateManifest(manifest,{requireCorrection:true});
  const before=capturePreservation(root,manifest,{correction:true});
  const correction=manifest.correction;
  if(!plain(correction)||!plain(correction.receipt)||typeof correction.source_directory!=='string'
    ||!Array.isArray(correction.preparations)||correction.preparations.length!==3
    ||!Array.isArray(correction.selections)||correction.selections.length!==6)fail('CORRECTION_MANIFEST_INVALID');
  const receiptPin=readPinned(root,correction.receipt),receipt=receiptPin.value,derivedDirectory=path.dirname(receiptPin.file);
  const sourceDirectory=resolveInput(root,correction.source_directory);
  if(!fs.existsSync(sourceDirectory)||!fs.lstatSync(sourceDirectory).isDirectory()||fs.realpathSync(sourceDirectory)!==sourceDirectory)
    fail('CORRECTION_SOURCE_DIRECTORY_INVALID');
  if(path.resolve(receipt.original_source_directory)!==sourceDirectory)fail('CORRECTION_SOURCE_DIRECTORY_CHANGED');
  const expectedInventory=receipt.original_files;
  if(!plain(expectedInventory)||!isDeepStrictEqual(inventory(sourceDirectory),expectedInventory))fail('CORRECTION_SOURCE_INVENTORY_CHANGED');
  const preparationRows=correction.preparations.map(row=>verifyPreparationDirectory(root,row));
  if(new Set(preparationRows.map(row=>row.directory)).size!==3)fail('CORRECTION_PREPARATION_DIRECTORIES_DUPLICATE');
  if(new Set(preparationRows.map(row=>row.pin.sha256)).size!==3
    ||new Set(preparationRows.map(row=>sha(JSON.stringify(row.prepared)))).size!==3)fail('CORRECTION_PREPARATION_CONTENT_DUPLICATE');
  if(!Array.isArray(receipt.preparation_pins)||receipt.preparation_pins.length!==3)fail('CORRECTION_PREPARATION_PINS_INVALID');
  if(new Set(receipt.preparation_pins.map(row=>path.resolve(row.directory))).size!==3)fail('CORRECTION_PREPARATION_PINS_INVALID');
  for(const row of preparationRows){
    const expected=receipt.preparation_pins.find(pin=>path.resolve(pin.directory)===row.directory);
    if(!expected||expected.sha256!==row.pin.sha256)fail('CORRECTION_PREPARATION_BINDING_INVALID');
  }
  if(!plain(receipt.files))fail('CORRECTION_RECEIPT_INVALID');
  const derived={};
  for(const [name,hash]of Object.entries(receipt.files))derived[name]=readPinned(root,
    {file:path.relative(root,path.join(derivedDirectory,name)),sha256:hash}).value;
  const selections=correction.selections.map(row=>readPinned(root,row).value);
  if(!isDeepStrictEqual(selections.map(row=>row.selection_id),receipt.selection_ids)
    ||new Set(receipt.selection_ids).size!==6)fail('CORRECTION_SELECTION_BINDING_INVALID');
  const saved=derived['derived-draft.json'];
  if(!saved||saved.fact_account?.account_id!==receipt.derived_fact_account_id
    ||(saved.source_account?.source_account_id||saved.fact_account?.source_account_id)!==receipt.derived_source_account_id)fail('CORRECTION_DERIVED_APPLICATION_INVALID');
  const rebuilt=await reconstruct({root,sourceDirectory,selections,receipt,saved});
  const verified=rebuilt.verifyApplication?rebuilt.verifyApplication(saved):rebuilt.application;
  if(!isDeepStrictEqual(verified,saved))fail('CORRECTION_RECONSTRUCTION_CHANGED');
  if(!isDeepStrictEqual(inventory(sourceDirectory),expectedInventory))fail('CORRECTION_SOURCE_CHANGED_DURING_PREFLIGHT');
  for(const row of correction.selections)readPinned(root,row);
  for(const row of correction.preparations)readPinned(root,row);
  readPinned(root,correction.receipt);
  const preservation=preservationResult(before,capturePreservation(root,manifest,{correction:true}));
  return {schema:'inphi-six-correction-cold-load-preflight/1',context:rebuilt.context,snapshot:rebuilt.snapshot,
    application:saved,selection_ids:[...receipt.selection_ids],source_file_count:Object.keys(expectedInventory).length,
    fact_account_id:saved.fact_account.account_id,source_account_id:receipt.derived_source_account_id,
    provider_calls:0,writes:0,preservation,assembly:false,registration:false};
}
async function preflightFinalInphiAssembly({root,manifest,reconstruct=defaultCorrectionReconstruction}={}){
  const generations=inspectSavedGenerationReviewPairs({root,manifest});
  const correction=await reconstructSixCorrectionColdLoad({root,manifest,reconstruct});
  if(generations.preparation.fact_account.account_id!==correction.fact_account_id
    ||generations.preparation.fact_account.source_account_id!==correction.source_account_id)fail('CORRECTION_PREPARATION_ACCOUNT_MISMATCH');
  const meeting_kind_review=validatePinnedMeetingKindReview({root,manifest,preparation:generations.preparation});
  return {schema:'inphi-final-assembly-preflight/1',ready:generations.ready,generations,correction,meeting_kind_review,
    provider_calls:0,writes:0,assembly:false,registration:false};
}

module.exports={MANIFEST_SCHEMA,REQUIRED_BATCH_FILES,validateManifest,inspectSavedGenerationReviewPairs,
  reconstructSixCorrectionColdLoad,preflightFinalInphiAssembly,defaultCorrectionReconstruction,inventory,
  capturePreservation,validatePinnedMeetingKindReview,recreateMeetingKindReview};
