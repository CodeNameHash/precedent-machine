'use strict';

const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const reviewed=require('./prepare-reviewed-grouping-reading.cjs');
const {audit}=require('./audit-metsera-grouping-coverage.cjs');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const generation=require('./run-combined-reading-generation.cjs');
const {saveExclusive,SETTINGS}=require('./run-metsera-output-pilot.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {decodeCombinedModelReferences,encodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const {validateCombinedReadingGeneration}=require('../../lib/server/combined-reading-generation');
const {createCombinedGeneratedReading}=require('../../lib/server/combined-generated-reading-adapter');
const ROOT=path.resolve(__dirname,'../..');
const BASE=path.join(ROOT,'.extract-runs/metsera-grouping-packets-20260913');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=(directory,name)=>JSON.parse(fs.readFileSync(path.join(directory,name),'utf8'));
const fail=code=>{throw Error('REVIEWED_GROUPING_READING_'+code);};

function preparationPath({preparation_file,request_id}={}){
  if(Boolean(preparation_file)===Boolean(request_id))fail('EXPLICIT_PREPARATION_REQUIRED');
  if(request_id&&!/^combined-event-grouping-request:[a-f0-9]{64}$/.test(request_id))fail('REQUEST_INVALID');
  const file=request_id?path.join(BASE,request_id,'reviewed-preparation.json'):path.resolve(ROOT,preparation_file);
  const relative=path.relative(BASE,file).split(path.sep);
  if(relative.length!==2||!/^combined-event-grouping-request:[a-f0-9]{64}$/.test(relative[0])
    ||relative[1]!=='reviewed-preparation.json')fail('PREPARATION_PATH_INVALID');
  return {file,request_id:relative[0]};
}

function assertPreparedBasis({preparation,coverage,prepared}){
  if(coverage.disposition_coverage!=='COMPLETE'||coverage.counts.PENDING!==0
    ||coverage.supersession_history?.length!==9||!coverage.packet_steps.some(row=>row.packet_index===27)
    ||coverage.packet_steps.at(-1)?.packet_index!==0||coverage.recorded_output_and_source_review_replay!=='PASS')fail('GROUPING_NOT_COMPLETE');
  if(coverage.preparation_id!==preparation.preparation_id||prepared.grouping_preparation_id!==preparation.preparation_id
    ||coverage.event_account_id!==preparation.event_account.event_account_id
    ||prepared.batches.event_account_id!==coverage.event_account_id
    ||prepared.batches.fact_account_id!==coverage.fact_account_id
    ||prepared.batches.source_account_id!==coverage.source_account_id)fail('ACCOUNT_CHANGED');
  if(prepared.batches.blocked.length||!prepared.batches.requests.length)fail('READING_BATCH_BLOCKED');
  const ids=prepared.batches.requests.flatMap(request=>request.event_ids),expected=preparation.event_account.events.map(event=>event.event_id);
  if(new Set(ids).size!==ids.length||!equal([...ids].sort(),[...expected].sort()))fail('EVENT_COVERAGE_CHANGED');
  for(const request of prepared.batches.requests)if(request.binding.event_account_id!==coverage.event_account_id
    ||request.binding.fact_account_id!==coverage.fact_account_id||request.binding.source_account_id!==coverage.source_account_id)fail('REQUEST_ACCOUNT_CHANGED');
}

async function prepare(options={},dependencies={}){
  const {file,request_id}=preparationPath(options);
  const readBasis=dependencies.readBasis||(()=>{
    if(fs.realpathSync(file)!==file||!fs.lstatSync(file).isFile())fail('PREPARATION_PATH_INVALID');
    const bytes=fs.readFileSync(file),verified=verifyFreeze(path.dirname(file),{require_current_code:false});
    return {preparation:JSON.parse(bytes),sha256:hash(bytes),packet_input:verified.packet_input};
  });
  const basis=readBasis(),coverage=await (dependencies.audit||audit)({preparation_file:file});
  const prepared=(dependencies.prepareReviewed||reviewed.prepare)({request_id,limits:options.limits||{}});
  assertPreparedBasis({preparation:basis.preparation,coverage,prepared});
  if(!equal(readBasis(),basis))fail('PREPARATION_CHANGED');
  const body={schema:'reviewed-grouping-reading-basis/1',preparation_file:path.relative(ROOT,file),
    preparation_sha256:basis.sha256,grouping_request_id:request_id,grouping_preparation_id:basis.preparation.preparation_id,
    event_account_id:coverage.event_account_id,fact_account_id:coverage.fact_account_id,source_account_id:coverage.source_account_id,
    batch_plan_id:prepared.batches.batch_plan_id,coverage_audit_id:contentId('metsera-cumulative-grouping-coverage',coverage),
    limits:options.limits||{},human_review:'NOT_REVIEWED',fact_acceptance:false};
  return {state:'PREPARED_NO_CALL',binding:{...body,binding_id:contentId('reviewed-grouping-reading-basis',body)},
    requests:prepared.batches.requests,coverage,preparation:basis.preparation,packet_input:basis.packet_input,provider_calls:0};
}

async function freeze({directory,batch_index,...options}){
  const prepared=await prepare(options);
  if(!directory||!Number.isSafeInteger(batch_index)||batch_index<0||batch_index>=prepared.requests.length)fail('BATCH_INVALID');
  const request=prepared.requests[batch_index],binding={...prepared.binding,batch_index,batch_request_id:request.request_id};
  const result=generation.freezeRequest({directory:path.resolve(ROOT,directory),request,selection:binding,pack_references:true});
  saveExclusive(path.join(path.resolve(ROOT,directory),'reviewed-grouping-binding.json'),binding);
  return {...result,directory:path.resolve(ROOT,directory),reviewed_grouping_binding:binding,provider_calls:0};
}

function verifyBatch(directory,prepared){
  const binding=read(directory,'reviewed-grouping-binding.json'),request=read(directory,'request.json'),frozen=read(directory,'frozen.json');
  const {batch_index,batch_request_id,...basis}=binding;
  if(!equal(basis,prepared.binding)||!Number.isSafeInteger(batch_index)||!equal(request,prepared.requests[batch_index])
    ||request.request_id!==batch_request_id||!equal(frozen.selection,binding)||frozen.request_id!==request.request_id
    ||frozen.schema!=='combined-reading-generation-experiment/1'||frozen.authorised_calls!==1
    ||frozen.fact_acceptance!==false||frozen.human_review_state!=='NOT_REVIEWED'
    ||!equal(frozen.settings,generation.providerSettings(frozen.provider_profile??null))
    ||(basis.existing_deal_inputs?.config&&((basis.existing_deal_inputs.config.provider_profile??null)!==(frozen.provider_profile??null)))
    ||!equal(frozen.source_binding,request.binding.source_binding)
    ||hash(fs.readFileSync(path.join(directory,'request.json')))!==frozen.request_sha256)fail('BATCH_BINDING_CHANGED');
  return {binding,request,frozen};
}

async function run({directory}){
  if(!directory)fail('DIRECTORY_REQUIRED');
  directory=path.resolve(ROOT,directory);
  const binding=read(directory,'reviewed-grouping-binding.json');
  const prepared=await prepare({preparation_file:binding.preparation_file,limits:binding.limits});
  verifyBatch(directory,prepared);
  return generation.run({directory});
}

function recordedGeneration(directory,prepared){
  const {binding,request,frozen}=verifyBatch(directory,prepared),reservation=read(directory,'generation.reservation.json');
  if(reservation.generation_id!==frozen.generation_id||reservation.request_id!==request.request_id
    ||reservation.request_sha256!==frozen.request_sha256||reservation.prompt_sha256!==frozen.prompt_sha256
    ||!equal(reservation.invocation?.settings,frozen.settings)
    ||reservation.frozen_sha256!==hash(fs.readFileSync(path.join(directory,'frozen.json'))))fail('RECORDED_CALL_CHANGED');
  const encoded=encodeCombinedModelReferences(request);
  if(!equal(encoded.model_request,read(directory,'model-request.json'))
    ||!equal(encoded.reference_binding,read(directory,'model-reference-binding.json'))
    ||frozen.reference_encoding?.model_request_sha256!==hash(JSON.stringify(encoded.model_request))
    ||frozen.reference_encoding?.reference_binding_sha256!==hash(JSON.stringify(encoded.reference_binding))
    ||!equal(read(directory,'model-validation-findings.json'),[]))fail('RECORDED_ENCODING_CHANGED');
  const prompt=fs.readFileSync(path.join(directory,'generation.prompt.txt'),'utf8');
  if(prompt!==generation.promptFor(encoded.model_request)||hash(prompt)!==frozen.prompt_sha256)fail('RECORDED_PROMPT_CHANGED');
  const transport=read(directory,'generation.transport.json');
  if(transport.exitCode!==0||transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'))fail('RECORDED_TRANSPORT_FAILED');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,
    nativeFinalResponse:fs.readFileSync(path.join(directory,'generation.final.txt'),'utf8')});
  if(!equal(parsed,read(directory,'generation.parsed.json')))fail('RECORDED_PARSE_CHANGED');
  const output=decodeCombinedModelReferences(parsed.output,{request,...encoded}),result=read(directory,'generation.result.json');
  const decoded=read(directory,'generation.decoded.json');
  if(!equal(decoded,{output,raw_output_sha256:hash(JSON.stringify(parsed.output)),
    reference_binding_sha256:frozen.reference_encoding.reference_binding_sha256,request_sha256:frozen.request_sha256})
    ||!equal(result.output,output)||!equal(result.usage,parsed.usage)||result.generation_id!==frozen.generation_id
    ||result.request_sha256!==frozen.request_sha256)fail('RECORDED_OUTPUT_CHANGED');
  const validated=validateCombinedReadingGeneration(output,request);
  if(!equal(result.validated,validated))fail('RECORDED_VALIDATION_CHANGED');
  return {request,output,batch_index:binding.batch_index,recorded_run:{directory:path.relative(ROOT,directory),
    generation_id:frozen.generation_id,request_sha256:frozen.request_sha256,
    result_sha256:hash(fs.readFileSync(path.join(directory,'generation.result.json'))),
    native_final_sha256:hash(fs.readFileSync(path.join(directory,'generation.final.txt')))}};
}

function assemblePrepared({prepared,generations},assembleReading=createCombinedGeneratedReading){
  if(!Array.isArray(generations)||generations.length!==prepared.requests.length
    ||new Set(generations.map(row=>row.batch_index)).size!==prepared.requests.length)fail('OUTPUT_COVERAGE_INCOMPLETE');
  for(const row of generations)if(!equal(row.request,prepared.requests[row.batch_index]))fail('OUTPUT_REQUEST_CHANGED');
  const {packet_input:input,preparation}=prepared;
  if(input.fact_account.account_id!==prepared.binding.fact_account_id
    ||preparation.event_account.event_account_id!==prepared.binding.event_account_id)fail('ASSEMBLY_ACCOUNT_CHANGED');
  const reading=assembleReading({fact_account:input.fact_account,source_account:input.source_account,
    event_account:preparation.event_account,meeting_anchors:preparation.meeting_anchors,
    reference_limitations:input.reference_limitations,semantic_review:input.semantic_review||null,
    generations:generations.map(({request,output})=>({request,output}))});
  const repaired=generations.filter(row=>row.summary_repairs?.length);
  if(repaired.length) {
    for(const row of repaired) {
      const matches=reading.generation_lineage?.filter(line=>line.request_id===row.request.request_id);
      if(matches?.length!==1||matches[0].output_sha256!==hash(JSON.stringify(row.output))
        ||row.recorded_run?.selected_output_sha256!==matches[0].output_sha256
        ||!equal(row.recorded_run.summary_repairs,row.summary_repairs))fail('REPAIR_LINEAGE_CHANGED');
      matches[0].original_output_sha256=row.recorded_run.original_output_sha256;
      matches[0].summary_repairs=structuredClone(row.summary_repairs);
    }
  }
  return {reading,basis:{fact_account:input.fact_account,source_account:input.source_account,
    event_account:reading.event_account,source_index:reading.source_index,layout:reading.layout,
    semantic_review:input.semantic_review||null,reference_limitations:input.reference_limitations,
    ...(input.reviewed_bid_binding_correction?{reviewed_bid_binding_correction:input.reviewed_bid_binding_correction}:{}),
    reviewed_grouping_binding:prepared.binding,generation_runs:generations.map(row=>row.recorded_run).filter(Boolean)},
    source_units:input.source_units,coverage:prepared.coverage,
    source_semantic_review:'NOT_PERFORMED_BY_ASSEMBLY',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
}

async function assemble({directories,output_directory,summary_repair_directories=[],...options}){
  if(!Array.isArray(directories)||!directories.length)fail('OUTPUT_DIRECTORIES_REQUIRED');
  if(!Array.isArray(summary_repair_directories))fail('REPAIR_DIRECTORIES_INVALID');
  const prepared=await prepare(options),originals=directories.map(directory=>recordedGeneration(path.resolve(ROOT,directory),prepared));
  const generations=summary_repair_directories.length?require('./replay-recorded-reading-summary-repair.cjs')
    .applyRecordedReadingSummaryRepairs({generations:originals,directories:summary_repair_directories}):originals;
  const result=assemblePrepared({prepared,generations});
  if(output_directory){
    const directory=path.resolve(ROOT,output_directory);fs.mkdirSync(directory,{recursive:false,mode:0o700});
    saveExclusive(path.join(directory,'reading.json'),result.reading);saveExclusive(path.join(directory,'basis.json'),result.basis);
    saveExclusive(path.join(directory,'coverage.json'),result.coverage);
    saveExclusive(path.join(directory,'source-units.json'),result.source_units);
  }
  return result;
}

module.exports={prepare,freeze,run,assemble,preparationPath,assertPreparedBasis,verifyBatch,recordedGeneration,assemblePrepared};
if(require.main===module){
  const args=process.argv.slice(2),budgetFlag=args.indexOf('--account-budget');
  const budgetOptions=budgetFlag<0?{}:{limits:{whole_account_budget:'LAWYER_READING_2400_15000_V1'}};
  if(budgetFlag>=0)args.splice(budgetFlag,1);
  const [action,first,second,...rest]=args;
  let operation;
  if(action==='prepare'&&first&&!second)operation=prepare({preparation_file:first,...budgetOptions}).then(({binding,requests,coverage})=>({binding,
    batches:requests.map((row,index)=>({index,request_id:row.request_id,event_ids:row.event_ids,bytes:Buffer.byteLength(JSON.stringify(row)),
      ...(row.reading_budget?{word_budget:row.reading_budget.batch}:{})})),
    counts:coverage.counts,provider_calls:0}));
  else if(action==='freeze'&&first&&second&&rest.length===1)operation=freeze({preparation_file:first,batch_index:Number(second),directory:rest[0],...budgetOptions});
  else if(action==='run'&&first&&!second)operation=run({directory:first});
  else if(action==='assemble'&&first&&second&&rest.length)operation=assemble({preparation_file:first,output_directory:second,directories:rest,...budgetOptions})
    .then(result=>({output_directory:second,event_account_id:result.reading.event_account.event_account_id,
      source_semantic_review:result.source_semantic_review,human_review:result.human_review,fact_acceptance:false,provider_calls:0}));
  else throw Error('Use prepare PREPARATION, freeze PREPARATION BATCH_INDEX NEW_DIRECTORY, run DIRECTORY, or assemble PREPARATION NEW_OUTPUT_DIRECTORY BATCH_DIRECTORY...');
  operation.then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{console.error(error);process.exitCode=1;});
}
