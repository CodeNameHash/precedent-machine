'use strict';
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {verifyQuotation}=require('./phase1a-analysis');
const {modelRequestDigest}=require('./phase1a-model-provider');
const {parseCodexJsonLines}=require('./codex-cli-model-provider');
const {getProcessProfileDefinition,resolveProcessValuesForProfile}=require('./process-profile-runtime');
const {SAME_UNIT_SOURCE_ANCHOR_VERSION,normaliseSameUnitSourceAnchors}=require('./process-same-unit-source-anchor');
const REPLAY_VERSION='recorded-same-unit-anchor-replay/1.1';
const sha=value=>createHash('sha256').update(value).digest('hex');
const HASH_FIELDS={requestBytes:'request_sha256',responseBytes:'response_sha256',sourceReviewBytes:'source_review_sha256',
  authorityBytes:'authority_sha256',invocationBytes:'invocation_sha256',journalBytes:'journal_sha256'};

function replayRecordedSameUnitAnchors({version,caseId,requestBytes,responseBytes,sourceReviewBytes,
  authorityBytes,invocationBytes,journalBytes},binding){
  if(version!==REPLAY_VERSION)throw Error('ANCHOR_REPLAY_VERSION_REQUIRED');
  for(const [key,value] of Object.entries({requestBytes,responseBytes,sourceReviewBytes,authorityBytes,invocationBytes,journalBytes})){
    if(!Buffer.isBuffer(value)&&typeof value!=='string')throw Error('ANCHOR_REPLAY_BYTES_REQUIRED');
    if(sha(value)!==binding[HASH_FIELDS[key]])throw Error('ANCHOR_REPLAY_'+HASH_FIELDS[key].replace('_sha256','').toUpperCase()+'_BINDING_INVALID');
  }
  const request=JSON.parse(requestBytes),response=JSON.parse(responseBytes),review=JSON.parse(sourceReviewBytes);
  const authority=JSON.parse(authorityBytes),invocation=JSON.parse(invocationBytes),journal=JSON.parse(journalBytes);
  if(request.request_digest!==binding.request_digest||request.request_digest!==modelRequestDigest(request))
    throw Error('ANCHOR_REPLAY_REQUEST_BINDING_INVALID');
  if(authority.case_id!==caseId||authority.request_sha256!==binding.request_sha256
    ||authority.frozen_sha256!==binding.frozen_packet_sha256||review.frozen_packet_sha256!==binding.frozen_packet_sha256
    ||authority.max_calls!==1||authority.request_retries!==0||authority.stream_retries!==0
    ||invocation.stdin_sha256!==binding.provider_prompt_sha256||journal.request_digest!==binding.provider_prompt_sha256
    ||journal.state!=='RECEIVED'||journal.provider_invocation?.requested_model!==response.model
    ||journal.provider_invocation?.reasoning_effort!==response.parameters?.reasoning_effort)
    throw Error('ANCHOR_REPLAY_INVOCATION_CROSSLINK_INVALID');
  const parsed=parseCodexJsonLines(journal.response?.stdout,{nativeFinalState:journal.response?.final_response_state,
    nativeFinalResponse:journal.response?.final_response,nativeFinalRequired:true});
  if(!isDeepStrictEqual(parsed.output,response.output)||!isDeepStrictEqual(parsed.usage,response.usage))
    throw Error('ANCHOR_REPLAY_RESPONSE_CROSSLINK_INVALID');
  const sourceCase=review.cases?.filter(row=>row.case_id===caseId);
  if(sourceCase?.length!==1||sourceCase[0].response_sha256!==sha(responseBytes))throw Error('ANCHOR_REPLAY_REVIEW_MISMATCH');
  getProcessProfileDefinition(request.extraction_profile);
  if(Object.hasOwn(request.extraction_profile,'same_unit_source_anchor_version'))throw Error('ANCHOR_REPLAY_ALREADY_ENABLED');
  if(sha(request.source_unit.text)!==request.source_unit.text_sha256)throw Error('ANCHOR_REPLAY_SOURCE_MISMATCH');
  if(sourceCase[0].source_unit_id!==request.source_unit.source_unit_id
    ||sourceCase[0].source_sha256!==request.source_unit.text_sha256)throw Error('ANCHOR_REPLAY_REVIEW_SOURCE_MISMATCH');
  const proposals=response.output?.candidates;
  if(!Array.isArray(proposals)||!proposals.length||proposals.some(row=>verifyQuotation(request.source_unit,row.quotation).verification_state!=='EXACT_UNIQUE_MATCH'))throw Error('ANCHOR_REPLAY_QUOTATION_INVALID');
  const args={profile:request.extraction_profile,unit:request.source_unit,contextPacket:request.section_context,verifyQuotation};
  const before=resolveProcessValuesForProfile({...args,proposals});
  const normalised=normaliseSameUnitSourceAnchors({...args,proposals,
    profile:{...request.extraction_profile,same_unit_source_anchor_version:SAME_UNIT_SOURCE_ANCHOR_VERSION}});
  if(normalised.issues.length)throw Error('ANCHOR_REPLAY_UNRESOLVED:'+normalised.issues.map(row=>row.reason).join(','));
  const after=resolveProcessValuesForProfile({...args,proposals:normalised.proposals});
  const changes=normalised.derivations.filter(row=>row.original_anchor.quotation!==row.target_primary_evidence.quotation);
  return {schema:REPLAY_VERSION,case_id:caseId,policy_version:SAME_UNIT_SOURCE_ANCHOR_VERSION,
    original_request_sha256:sha(requestBytes),original_response_sha256:sha(responseBytes),
    original_profile_sha256:sha(JSON.stringify(request.extraction_profile)),original_profile:request.extraction_profile,
    original_source_review_sha256:sha(sourceReviewBytes),source_review:sourceCase[0].source_review,
    original_authority_sha256:sha(authorityBytes),original_invocation_sha256:sha(invocationBytes),
    original_journal_sha256:sha(journalBytes),provider_prompt_sha256:binding.provider_prompt_sha256,
    source_review_findings:sourceCase[0].findings,original_overall_result:review.overall_result,
    request_digest:request.request_digest,changes,
    original_unresolved_owner_indices:before.unresolved_owner_indexes,
    derived_unresolved_owner_indices:after.unresolved_owner_indexes,
    derived_proposals:normalised.proposals,derived_values:after.values,
    model_calls:0,model_repair_proved:false,fact_acceptance:false,publication:false};
}
function createRecordedSameUnitAnchorReplayer({trustedBindings}={}){
  if(!trustedBindings||typeof trustedBindings!=='object'||Array.isArray(trustedBindings)
    ||Object.keys(trustedBindings).length===0)throw Error('ANCHOR_REPLAY_TRUSTED_BINDINGS_REQUIRED');
  const bindings=structuredClone(trustedBindings);
  for(const binding of Object.values(bindings)){
    if(!binding||[...Object.values(HASH_FIELDS),'provider_prompt_sha256','frozen_packet_sha256']
      .some(key=>typeof binding[key]!=='string'||!/^[a-f0-9]{64}$/.test(binding[key]))
      ||!/^model-request:[a-f0-9]{64}$/.test(binding.request_digest))throw Error('ANCHOR_REPLAY_TRUSTED_BINDING_INVALID');
  }
  return args=>{
    if(!args||!Object.hasOwn(bindings,args.caseId))throw Error('ANCHOR_REPLAY_RECORDING_NOT_TRUSTED');
    return replayRecordedSameUnitAnchors(args,bindings[args.caseId]);
  };
}
module.exports={REPLAY_VERSION,createRecordedSameUnitAnchorReplayer};
