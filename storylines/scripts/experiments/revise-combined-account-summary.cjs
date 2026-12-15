'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {prepare}=require('./run-combined-account-summary.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {decodeCombinedModelReferences}=require('../../lib/server/combined-model-reference-codec');
const summary=require('../../lib/server/combined-reading-account-summary');
const {reviseCombinedReadingSummary}=require('../../lib/server/combined-reading-summary-revision');
const root=path.resolve(__dirname,'../..'),hash=x=>createHash('sha256').update(x).digest('hex');
const fail=message=>{throw Error('REVIEWED_SUMMARY_'+message);};
const local=p=>{const resolved=path.resolve(root,p);if(!resolved.startsWith(path.join(root,'.extract-runs')+path.sep))fail('PATH_INVALID');return resolved;};
async function revise({directory,revision_file,output_directory}){
  directory=local(directory);output_directory=local(output_directory);revision_file=local(revision_file);
  if(fs.existsSync(output_directory))fail('OUTPUT_EXISTS');
  const bytes=name=>fs.readFileSync(path.join(directory,name)),read=name=>JSON.parse(bytes(name));
  const frozen=read('frozen.json'),request=read('request.json'),revision=JSON.parse(fs.readFileSync(revision_file));
  const prepared=await prepare(frozen.input_options);
  if(!equal(prepared.request,request)||!equal(prepared.input.input_files,frozen.input_files)
    ||hash(bytes('request.json'))!==frozen.request_sha256)fail('INPUT_CHANGED');
  for(const [name,key,value] of [['model-input.json','model_input_sha256',prepared.model_input],
    ['model-request.json','model_request_sha256',prepared.encoded.model_request],
    ['model-reference-binding.json','reference_binding_sha256',prepared.encoded.reference_binding]]){
    if(hash(bytes(name))!==frozen[key]||!equal(read(name),value))fail('MODEL_INPUT_CHANGED');
  }
  if(bytes('generation.prompt.txt').toString('utf8')!==prepared.prompt||hash(prepared.prompt)!==frozen.prompt_sha256)fail('PROMPT_CHANGED');
  const reservation=read('generation.reservation.json');
  if(reservation.frozen_sha256!==hash(bytes('frozen.json'))||reservation.request_id!==request.request_id
    ||reservation.generation_id!==frozen.generation_id||reservation.authorised_calls!==1)fail('RESERVATION_CHANGED');
  const transport=read('generation.transport.json');
  if(transport.exitCode!==0)fail('TRANSPORT_FAILED');
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalRequired:true,
    nativeFinalResponse:bytes('generation.final.txt').toString('utf8')});
  if(!equal(parsed,read('generation.parsed.json')))fail('PARSED_CHANGED');
  const original=decodeCombinedModelReferences(parsed.output,{request:prepared.model_input,...prepared.encoded});
  if(!equal(read('generation.decoded.json'),{output:original,request_sha256:frozen.request_sha256,
    reference_binding_sha256:frozen.reference_binding_sha256,model_input_sha256:frozen.model_input_sha256,
    raw_output_sha256:hash(JSON.stringify(parsed.output))}))fail('DECODED_CHANGED');
  let editable=original;
  if(prepared.scope){
    summary.validateCombinedReadingAccountSummaryScopeOutput(original,request,prepared.scope);
    const rows=new Map(original.events.map(row=>[row.event_id,row]));
    editable={schema:summary.EDIT_OUTPUT_SCHEMA,request_id:request.request_id,
      events:request.events.map(event=>rows.get(event.event_id)||{event_id:event.event_id,outcome:'KEEP'})};
    if(revision.edits.some(edit=>!prepared.scope.event_ids.includes(edit.event_id)))fail('EDIT_OUTSIDE_NATIVE_SCOPE');
  }
  const revised=reviseCombinedReadingSummary({request,original:editable,revision});
  const applied=summary.applyCombinedReadingAccountSummary({...prepared.input,request,output:revised.output});
  summary.validateAppliedCombinedReadingAccountSummary({basis:applied.basis,application:applied.receipt,request,output:revised.output});
  const provenance={...revised.receipt,native_directory:path.relative(root,directory),
    native_final_sha256:hash(bytes('generation.final.txt')),frozen_sha256:hash(bytes('frozen.json')),
    generation_id:frozen.generation_id,provider_calls:0,preview_selected:false,
    ...(prepared.scope?{native_scope:prepared.scope,native_output_sha256:hash(JSON.stringify(original)),expansion:'NON_SCOPED_EVENTS_EXACT_KEEP'}:{})};
  applied.basis.account_summary_text_revisions=[...(applied.basis.account_summary_text_revisions||[]),provenance];
  fs.mkdirSync(output_directory,{recursive:false,mode:0o700});
  for(const [name,value]of Object.entries({'request.json':request,'original-output.json':original,...(prepared.scope?{'expanded-original-output.json':editable}:{}),
    'reviewed-output.json':revised.output,'revision-receipt.json':provenance,'reading.json':applied.reading,
    'basis.json':applied.basis,'application-receipt.json':applied.receipt,'source-units.json':prepared.input.source_units}))
    saveExclusive(path.join(output_directory,name),value);
  return {revision:applied.reading.revision,rendered_card_words:applied.validation.rendered_card_words,
    retained_detail_words:applied.validation.retained_detail_words,provider_calls:0,preview_selected:false};
}
if(require.main===module){const [directory,revision_file,output_directory]=process.argv.slice(2);
  revise({directory,revision_file,output_directory}).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e);process.exitCode=1;});}
module.exports={revise};
