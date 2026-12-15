'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {SETTINGS}=require('./run-metsera-output-pilot.cjs');
const {promptFor,verifyPriorAttempt}=require('./run-combined-reading-generation.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {applyCombinedReadingSummaryRepair,SCHEMA}=require('../../lib/server/combined-reading-summary-repair');
const ROOT=path.resolve(__dirname,'../..');
const hash=value=>createHash('sha256').update(value).digest('hex');
const outputHash=value=>hash(JSON.stringify(value));
const fail=code=>{throw Error('RECORDED_READING_SUMMARY_REPAIR_'+code);};

function replayRecordedReadingSummaryRepair({directory,original}) {
  directory=path.resolve(ROOT,directory);
  if(!directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep)||fs.realpathSync(directory)!==directory
    ||!fs.lstatSync(directory).isDirectory()||!original?.recorded_run)fail('DIRECTORY_OR_ORIGINAL_INVALID');
  const readBytes=new Map();
  function bytes(name) {
    const file=path.join(directory,name);
    if(!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file)fail('UNSAFE_FILE');
    if(!readBytes.has(file))readBytes.set(file,fs.readFileSync(file));
    return readBytes.get(file);
  }
  const read=name=>JSON.parse(bytes(name));
  const request=read('request.json'),frozen=read('frozen.json'),reservation=read('generation.reservation.json');
  if(request.schema!==SCHEMA||!equal(request.generation_request,original.request)||!equal(request.draft,original.output)
    ||frozen.prior_attempt?.directory!==original.recorded_run.directory
    ||(frozen.prior_attempt?.result_filename||'generation.result.json')!=='generation.result.json'
    ||frozen.prior_attempt?.request_sha256!==original.recorded_run.request_sha256
    ||frozen.prior_attempt?.result_sha256!==original.recorded_run.result_sha256)fail('PARENT_CHANGED');
  verifyPriorAttempt({request,prior_attempt:frozen.prior_attempt});
  const parentFinal=path.join(ROOT,original.recorded_run.directory,'generation.final.txt');
  if(fs.realpathSync(parentFinal)!==parentFinal||!fs.lstatSync(parentFinal).isFile()
    ||hash(fs.readFileSync(parentFinal))!==original.recorded_run.native_final_sha256)fail('PARENT_NATIVE_CHANGED');
  if(frozen.schema!=='combined-reading-generation-experiment/1'||frozen.authorised_calls!==1
    ||frozen.fact_acceptance!==false||frozen.human_review_state!=='NOT_REVIEWED'||!equal(frozen.settings,SETTINGS)
    ||frozen.request_id!==request.request_id||frozen.request_sha256!==hash(bytes('request.json'))
    ||!equal(frozen.source_binding,original.request.binding.source_binding)||!equal(frozen.validation_findings,[])
    ||reservation.generation_id!==frozen.generation_id||reservation.request_id!==request.request_id
    ||reservation.request_sha256!==frozen.request_sha256||reservation.prompt_sha256!==frozen.prompt_sha256
    ||reservation.frozen_sha256!==hash(bytes('frozen.json'))||!equal(reservation.invocation?.settings,frozen.settings))fail('FROZEN_CALL_CHANGED');
  const encoded=encodeCombinedModelReferences(request);
  if(!equal(encoded.model_request,read('model-request.json'))||!equal(encoded.reference_binding,read('model-reference-binding.json'))
    ||!equal(read('model-validation-findings.json'),[])
    ||!equal(frozen.reference_encoding,{model_request_sha256:outputHash(encoded.model_request),
      reference_binding_sha256:outputHash(encoded.reference_binding),model_findings_sha256:outputHash([])}))fail('ENCODING_CHANGED');
  const prompt=bytes('generation.prompt.txt').toString('utf8');
  if(prompt!==promptFor(encoded.model_request)||hash(prompt)!==frozen.prompt_sha256)fail('PROMPT_CHANGED');
  const transport=read('generation.transport.json');
  if(transport.exitCode!==0||transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))fail('TRANSPORT_FAILED');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,
    nativeFinalResponse:bytes('generation.final.txt').toString('utf8')});
  if(!equal(parsed,read('generation.parsed.json')))fail('PARSED_CHANGED');
  const output=decodeCombinedModelReferences(parsed.output,{request,...encoded});
  if(!equal(read('generation.decoded.json'),{output,raw_output_sha256:outputHash(parsed.output),
    reference_binding_sha256:frozen.reference_encoding.reference_binding_sha256,request_sha256:frozen.request_sha256}))fail('DECODED_CHANGED');
  const applied=applyCombinedReadingSummaryRepair(output,request),result=read('generation.result.json');
  if(!equal(result.output,output)||!equal(result.usage,parsed.usage)||!equal(result.validated,applied.validated)
    ||result.generation_id!==frozen.generation_id||result.request_sha256!==frozen.request_sha256
    ||!equal(result.reference_encoding,frozen.reference_encoding)||result.raw_output_sha256!==outputHash(parsed.output)
    ||!equal(read('generation.lineage.json'),applied.lineage)
    ||!equal(read('generation.successor.json'),applied.successor))fail('RESULT_OR_SUCCESSOR_CHANGED');
  for(const [file,content]of readBytes)if(hash(fs.readFileSync(file))!==hash(content))fail('FILES_CHANGED_DURING_REPLAY');
  const receipt={directory:path.relative(ROOT,directory),generation_id:frozen.generation_id,request_id:request.request_id,
    request_sha256:hash(bytes('request.json')),result_sha256:hash(bytes('generation.result.json')),
    native_final_sha256:hash(bytes('generation.final.txt')),parent_recorded_run:structuredClone(original.recorded_run),
    file_sha256:Object.fromEntries([...readBytes].map(([file,content])=>[path.basename(file),hash(content)])),
    lineage:applied.lineage,human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {...original,output:applied.successor,summary_repairs:[receipt],recorded_run:{...original.recorded_run,
    original_output_sha256:outputHash(original.output),selected_output_sha256:outputHash(applied.successor),summary_repairs:[receipt]}};
}

function applyRecordedReadingSummaryRepairs({generations,directories=[]}) {
  if(!Array.isArray(directories)||new Set(directories.map(dir=>path.resolve(ROOT,dir))).size!==directories.length)fail('DIRECTORIES_INVALID');
  const result=[...generations],repaired=new Set();
  for(const directory of directories) {
    const file=path.join(path.resolve(ROOT,directory),'request.json');
    if(fs.realpathSync(file)!==file||!fs.lstatSync(file).isFile())fail('UNSAFE_FILE');
    const request=JSON.parse(fs.readFileSync(file)),matches=generations.map((row,index)=>({row,index}))
      .filter(({row})=>row.request.request_id===request.generation_request?.request_id);
    if(matches.length!==1||repaired.has(matches[0].index))fail('PARENT_NOT_UNIQUE');
    const {row,index}=matches[0];
    result[index]=replayRecordedReadingSummaryRepair({directory,original:row});repaired.add(index);
  }
  return result;
}
module.exports={replayRecordedReadingSummaryRepair,applyRecordedReadingSummaryRepairs};
