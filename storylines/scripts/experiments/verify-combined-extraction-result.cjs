'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {combinedRequest,validateCombinedOutput}=require('./metsera-combined-extraction.cjs');
const {batchRequest,validateBatchOutput}=require('./run-metsera-batch-diagnostic.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function verifyCombinedExtractionResult({experiment,windowId,inputBytes,reservation,request,final,result}) {
  const rebuilt=combinedRequest(experiment,windowId,batchRequest);
  if(!isDeepStrictEqual(JSON.parse(inputBytes),experiment)
    ||reservation.source_inputs_sha256!==hash(inputBytes)
    ||reservation.request_sha256!==hash(JSON.stringify(rebuilt))
    ||!isDeepStrictEqual(request,rebuilt))throw Error('COMBINED_SAVED_REQUEST_MISMATCH');
  if(!isDeepStrictEqual(JSON.parse(final),result.output)||result.fact_acceptance!==false) {
    throw Error('COMBINED_SAVED_OUTPUT_MISMATCH');
  }
  const normalized=validateCombinedOutput(experiment,windowId,result.output,batchRequest,validateBatchOutput);
  if(!isDeepStrictEqual(normalized,result.normalized))throw Error('COMBINED_SAVED_NORMALISATION_MISMATCH');
  return {normalized,fact_acceptance:false};
}

function readCombinedExtractionResult({directory,windowId,expectedSha256=null}) {
  const read=suffix=>fs.readFileSync(path.join(directory,windowId+suffix),'utf8');
  const inputBytes=fs.readFileSync(path.join(directory,'inputs.json'));
  const bytes=read('.result.json');
  if(expectedSha256!==null&&hash(bytes)!==expectedSha256)throw Error('COMBINED_SAVED_RESULT_CHANGED');
  const input={experiment:JSON.parse(inputBytes),windowId,inputBytes,
    reservation:JSON.parse(read('.reservation.json')),request:JSON.parse(read('.request.json')),
    final:read('.final.txt'),result:JSON.parse(bytes)};
  return {...verifyCombinedExtractionResult(input),sha256:hash(bytes)};
}
module.exports={verifyCombinedExtractionResult,readCombinedExtractionResult};
