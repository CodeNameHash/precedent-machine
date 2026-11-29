'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {validateResult}=require('./run-metsera-full-background.cjs');
const {readCombinedExtractionResult}=require('./verify-combined-extraction-result.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function verifyFullBackgroundRecordedResult({input_bytes,request_bytes,reservation,transport,final,result,role}) {
  if(reservation.source_inputs_sha256!==hash(input_bytes)
    ||reservation.request_sha256!==hash(request_bytes))throw Error('FULL_BACKGROUND_RECORDED_REQUEST_CHANGED');
  if(transport.exitCode!==0)throw Error('FULL_BACKGROUND_RECORDED_CALL_FAILED');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  if(!isDeepStrictEqual(parsed.output,result.output)||!isDeepStrictEqual(parsed.usage,result.usage)
    ||!isDeepStrictEqual(parsed.diagnostics,result.diagnostics)||result.fact_acceptance!==false) {
    throw Error('FULL_BACKGROUND_RECORDED_RESPONSE_CHANGED');
  }
  const checked=validateResult(JSON.parse(input_bytes),role,parsed.output,JSON.parse(request_bytes));
  if(Object.entries(checked).some(([key,value])=>!isDeepStrictEqual(value,result[key]))) {
    throw Error('FULL_BACKGROUND_RECORDED_FACTS_CHANGED');
  }
  if(result.format_conversion&&(result.format_conversion.original_final_sha256!==hash(final)
    ||result.format_conversion.request_sha256!==reservation.request_sha256
    ||result.format_conversion.provider_calls!==0))throw Error('FULL_BACKGROUND_RECORDED_CONVERSION_CHANGED');
  return {...checked,parsed,request:JSON.parse(request_bytes),request_sha256:hash(request_bytes),
    final_sha256:hash(final),elapsed_ms:transport.elapsed_ms,
    decoder_version:result.decoder_version||null,format_conversion:structuredClone(result.format_conversion||null),
    fact_acceptance:false};
}

function readFullBackgroundDetailedResults({directory,root=path.resolve(__dirname,'../..'),allow_partial=false}) {
  const input_bytes=fs.readFileSync(path.join(directory,'inputs.json'));
  const inputs=JSON.parse(input_bytes),calls=[],missing=[];
  const ownership=inputs.windows.flatMap(row=>row.owned_indices);
  if(inputs.schema!=='metsera-full-background-inputs/1'||ownership.length!==95
    ||ownership.some((unit,index)=>unit!==index))throw Error('FULL_BACKGROUND_RECORDED_OWNERSHIP_INVALID');
  for(const window of inputs.windows) {
    if(window.reuse) {
      const filename=path.resolve(root,window.reuse.relative_path);
      const checked=readCombinedExtractionResult({directory:path.dirname(filename),windowId:window.id,
        expectedSha256:window.reuse.sha256});
      calls.push({role:window.id,owned_indices:window.owned_indices,reused:true,result_sha256:checked.sha256,
        normalized:checked.normalized,fact_acceptance:false});
      continue;
    }
    const file=suffix=>path.join(directory,window.id+suffix);
    const candidates=['.result.json','.format-converted-result.json'].filter(suffix=>fs.existsSync(file(suffix)));
    if(!candidates.length){missing.push(window.id);continue;}
    if(candidates.length!==1)throw Error('FULL_BACKGROUND_RECORDED_SELECTION_AMBIGUOUS');
    const result_bytes=fs.readFileSync(file(candidates[0]));
    const checked=verifyFullBackgroundRecordedResult({input_bytes,role:window.id,
      request_bytes:fs.readFileSync(file('.request.json')),
      reservation:JSON.parse(fs.readFileSync(file('.reservation.json'))),
      transport:JSON.parse(fs.readFileSync(file('.transport.json'))),
      final:fs.readFileSync(file('.final.txt'),'utf8'),result:JSON.parse(result_bytes)});
    calls.push({role:window.id,owned_indices:window.owned_indices,reused:false,
      result_sha256:hash(result_bytes),...checked});
  }
  if(missing.length&&!allow_partial)throw Error('FULL_BACKGROUND_RECORDED_WINDOWS_MISSING: '+missing.join(', '));
  return {schema:'full-background-recorded-results/1',source_inputs_sha256:hash(input_bytes),
    calls,missing_windows:missing,owned_source_unit_indices:calls.flatMap(row=>row.owned_indices),
    state:missing.length?'PARTIAL':'ALL_CALLS_STRUCTURALLY_VALID',source_examination:'NOT_ESTABLISHED',fact_acceptance:false};
}
module.exports={verifyFullBackgroundRecordedResult,readFullBackgroundDetailedResults};
