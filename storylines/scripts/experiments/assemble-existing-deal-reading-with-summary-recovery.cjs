'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {prepare}=require('./prepare-existing-deal-reading.cjs');
const reviewed=require('./run-reviewed-grouping-reading.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {encodeCombinedModelReferences,decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {validateCombinedReadingGeneration,readingOutputWords}=require('../../lib/server/combined-reading-generation');
const {assertRecoverableLimit}=require('./recover-reading-summary-limit.cjs');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name)));
function recoveredGeneration(directory,prepared){
  directory=path.resolve(ROOT,directory);
  const {binding,request,frozen}=reviewed.verifyBatch(directory,prepared);
  const reservation=read(directory,'generation.reservation.json');
  assert.equal(reservation.generation_id,frozen.generation_id);assert.equal(reservation.request_id,request.request_id);
  assert.equal(reservation.request_sha256,frozen.request_sha256);assert.equal(reservation.prompt_sha256,frozen.prompt_sha256);
  assert.equal(reservation.frozen_sha256,sha(fs.readFileSync(path.join(directory,'frozen.json'))));
  assert.deepEqual(reservation.invocation.settings,frozen.settings);
  const encoded=encodeCombinedModelReferences(request),transport=read(directory,'generation.transport.json');
  assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
  assert.deepEqual(encoded.model_request,read(directory,'model-request.json'));
  assert.deepEqual(encoded.reference_binding,read(directory,'model-reference-binding.json'));
  assert.deepEqual(read(directory,'model-validation-findings.json'),[]);
  const prompt=fs.readFileSync(path.join(directory,'generation.prompt.txt'),'utf8');
  assert.equal(prompt,require('./run-combined-reading-generation.cjs').promptFor(encoded.model_request));
  assert.equal(sha(Buffer.from(prompt)),frozen.prompt_sha256);
  const parsed=parseCodexJsonLines(transport.stdout,
    {nativeFinalState:'PRESENT',nativeFinalRequired:true,nativeFinalResponse:fs.readFileSync(path.join(directory,'generation.final.txt'),'utf8')});
  assert(equal(parsed,read(directory,'generation.parsed.json')));
  const raw=decodeCombinedModelReferences(parsed.output,{request,...encoded}),decoded=read(directory,'generation.decoded.json');
  assert(equal(decoded.output,raw));
  const titleRecovery=fs.existsSync(path.join(directory,'generation.title-word-recovery.json'));
  const titleSetRecovery=fs.existsSync(path.join(directory,'generation.title-set-recovery.json'));
  const textSetRecovery=fs.existsSync(path.join(directory,'generation.text-set-recovery.json'));
  assert.equal([titleRecovery,titleSetRecovery,textSetRecovery,fs.existsSync(path.join(directory,'generation.summary-limit-recovery.json'))].filter(Boolean).length,1,'Ambiguous recovery');
  const receiptName=titleRecovery?'generation.title-word-recovery.json':titleSetRecovery?'generation.title-set-recovery.json':textSetRecovery?'generation.text-set-recovery.json':'generation.summary-limit-recovery.json';
  const failure=read(directory,'generation.failure.json'),receipt=read(directory,receiptName);
  assert.equal(failure.generation_id,frozen.generation_id);
  const output=read(directory,'generation.successor.json');
  if(textSetRecovery){
    assert.equal(receipt.generation_id,frozen.generation_id);assert(['COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED','COMBINED_READING_GENERATION_SUMMARY_LIMIT'].includes(failure.error));
    require('./recover-reading-text-set.cjs').verifyTextSet(raw,output,request,receipt);
    return {request,output,batch_index:binding.batch_index,recorded_run:{directory:path.relative(ROOT,directory),
      generation_id:frozen.generation_id,request_sha256:frozen.request_sha256,
      result_sha256:sha(fs.readFileSync(path.join(directory,receiptName))),
      native_final_sha256:sha(fs.readFileSync(path.join(directory,'generation.final.txt'))),text_set_recovery:receipt}};
  }
  if(titleSetRecovery){
    assert.equal(receipt.generation_id,frozen.generation_id);assert.equal(failure.error,'COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED');
    require('./recover-reading-title-set.cjs').verifyTitleSet(raw,output,request,receipt);
    return {request,output,batch_index:binding.batch_index,recorded_run:{directory:path.relative(ROOT,directory),
      generation_id:frozen.generation_id,request_sha256:frozen.request_sha256,
      result_sha256:sha(fs.readFileSync(path.join(directory,receiptName))),
      native_final_sha256:sha(fs.readFileSync(path.join(directory,'generation.final.txt'))),title_set_recovery:receipt}};
  }
  if(titleRecovery){
    assert.equal(receipt.generation_id,frozen.generation_id);assert.equal(receipt.validation_error,failure.error);
    require('./recover-reading-title-word.cjs').verifyTitleRepair(raw,output,request,receipt);
    return {request,output,batch_index:binding.batch_index,recorded_run:{directory:path.relative(ROOT,directory),
      generation_id:frozen.generation_id,request_sha256:frozen.request_sha256,
      result_sha256:sha(fs.readFileSync(path.join(directory,receiptName))),
      native_final_sha256:sha(fs.readFileSync(path.join(directory,'generation.final.txt'))),title_word_recovery:receipt}};
  }
  assertRecoverableLimit(raw,request,failure.error);
  if(failure.error==='COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED'
    &&readingOutputWords(raw,request).summary_words<=request.reading_budget.batch.summary_words)
    require('./recover-reading-summary-limit.cjs').assertExactCardRecovery(raw,output,request);
  const {recovery_id,...receiptBody}=receipt;assert.equal(recovery_id,contentId('combined-reading-summary-limit-recovery',receiptBody));
  assert.equal(receipt.schema,'combined-reading-summary-limit-recovery/1');
  assert.equal(receipt.human_review,'NOT_REVIEWED');assert.equal(receipt.provider_calls,0);
  require('./approved-summary-recoveries.cjs').verifyApprovedSummaryRecovery(raw,output,request,receipt);
  if(failure.error==='COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED'){
    assert.equal(receipt.validation_error,failure.error);
    assert.deepEqual(receipt.word_counts,{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch});
  }
  assert.equal(receipt.request_id,request.request_id);assert.equal(receipt.generation_id,frozen.generation_id);
  assert.equal(receipt.parent_output_sha256,sha(Buffer.from(JSON.stringify(raw))));
  assert.equal(receipt.successor_output_sha256,sha(Buffer.from(JSON.stringify(output))));
  assert.equal(receipt.source_semantics,'AGENT_SOURCE_REVIEWED');assert.equal(receipt.fact_acceptance,false);
  const expected=structuredClone(raw),event=expected.proposed_claims.find(row=>row.event_id===receipt.event_id);
  assert(event&&equal(event.summary[receipt.summary_index],receipt.before));event.summary[receipt.summary_index]=receipt.after;
  assert(equal(expected,output));validateCombinedReadingGeneration(output,request);
  const before={...receipt.before},after={...receipt.after};delete before.text;delete after.text;
  assert.deepEqual(after,before,'Recovery changed source binding or placement');
  return {request,output,batch_index:binding.batch_index,recorded_run:{directory:path.relative(ROOT,directory),
    generation_id:frozen.generation_id,request_sha256:frozen.request_sha256,
    result_sha256:sha(fs.readFileSync(path.join(directory,'generation.summary-limit-recovery.json'))),
    native_final_sha256:sha(fs.readFileSync(path.join(directory,'generation.final.txt')),),summary_limit_recovery:receipt}};
}
async function assemble(config){
  const prepared=await prepare({config:JSON.parse(fs.readFileSync(config.grouping_config)),preparation_file:config.preparation_file});
  const frozenBinding=read(path.resolve(ROOT,config.batch_directories[0]),'reviewed-grouping-binding.json');
  const {batch_index:ignoredIndex,batch_request_id:ignoredRequest,...historicalBasis}=frozenBinding;
  assert.equal(historicalBasis.preparation_file,prepared.binding.preparation_file);
  assert.equal(historicalBasis.preparation_sha256,prepared.binding.preparation_sha256);
  assert.equal(historicalBasis.batch_plan_id,prepared.binding.batch_plan_id);
  prepared.binding=historicalBasis;
  const generations=config.batch_directories.map((directory,index)=>index===config.recovery_batch_index
    ?recoveredGeneration(directory,prepared):reviewed.recordedGeneration(path.resolve(ROOT,directory),prepared));
  const result=reviewed.assemblePrepared({prepared,generations}),output=path.resolve(ROOT,config.output_directory);
  assert(output.startsWith(path.join(ROOT,'.extract-runs')+path.sep)&&!fs.existsSync(output));fs.mkdirSync(output,{mode:0o700});
  for(const [name,value] of Object.entries({reading:result.reading,basis:result.basis,coverage:result.coverage,
    'source-units':result.source_units}))saveExclusive(path.join(output,name+'.json'),value);
  return {output_directory:config.output_directory,event_account_id:result.reading.event_account.event_account_id};
}
module.exports={assemble,recoveredGeneration};
if(require.main===module)assemble(JSON.parse(fs.readFileSync(process.argv[2]))).then(value=>console.log(JSON.stringify(value)))
  .catch(error=>{console.error(error.stack);process.exitCode=1;});
