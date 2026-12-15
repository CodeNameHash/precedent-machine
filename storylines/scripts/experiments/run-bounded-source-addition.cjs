'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {saveExclusive,buildArgs}=require('./run-metsera-output-pilot.cjs');
const {EXTRACTION_SETTINGS}=require('./run-existing-deal-extraction.cjs');
const {readRecordedCall}=require('./read-existing-deal-extraction.cjs');
const {groupRequest}=require('./prepare-metsera-extraction-diagnostic.cjs');
const {createCodexCliTransport,parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {validateBoundedAddition:validateAddition}=require('../../lib/storylines/bounded-source-addition');
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));

function prepareAddition(config){
  const input=read(config.input_file),original=readRecordedCall({...config.original_call,input});
  assert.equal(original.result_sha256,config.original_result_sha256,'ADDITION_ORIGINAL_CHANGED');
  assert(Array.isArray(config.source_indices)&&config.source_indices.length>0);
  const targets=config.source_indices.map(index=>input.source_units[index]);
  assert(targets.every(Boolean));
  const ids=new Set(targets.map(unit=>unit.source_unit_id));
  assert.equal(ids.size,targets.length);
  const selected=original.request.groups.map((group,index)=>({group,index})).filter(({group})=>
    group.source_units.some(unit=>ids.has(unit.source_unit_id)));
  assert.equal(selected.length,targets.length,'ADDITION_ONE_TARGET_PER_GROUP');
  for(const {group,index} of selected){
    assert.equal(group.extraction_role,'OWNED');
    assert.equal(group.source_units.filter(unit=>ids.has(unit.source_unit_id)).length,1);
    assert(!original.expanded.group_outputs[index].output.candidates.some(candidate=>ids.has(candidate.source_unit_id)),
      'ADDITION_TARGET_ALREADY_HAS_CANDIDATES');
  }
  const request={...structuredClone(original.request),
    purpose:'bounded-source-addition',
    instructions:original.request.instructions+'\nBOUNDED ADDITION ONLY\n'+config.scope_instruction+
      '\nReturn one negotiation.event candidate for each allowed source unit, and no other candidates. Do not repeat the price proposal or calculations. Keep related_event_references empty; later grouping links existing proposals. All member_coverage entries must be PARTIAL, because this is only a narrow addition, not a full extraction. Keep all supplied groups in order. Return no unresolved_references. Preserve conditional qualifiers. Do not assume an approval was obtained merely because it was required.',
    groups:selected.map(({group})=>structuredClone(group)),
    addition_scope:{version:'bounded-source-addition/1',original_result_sha256:original.result_sha256,
      allowed_source_unit_ids:[...ids],allowed_concept_id:'negotiation.event',fact_acceptance:false}};
  const window=input.windows.find(row=>row.id===config.original_call.role);
  const contexts=selected.map(({group,index})=>({structural_group_id:group.structural_group.structural_group_id,
    prior_context:groupRequest(input,window.id,index,original.expanded.group_outputs.slice(0,index).map(row=>row.output)).prior_context}));
  return {request,section_manifest:window.section_manifest,contexts};
}

async function run(config){
  const prepared=prepareAddition(config),directory=path.resolve(config.output_directory);
  assert(directory.startsWith(path.resolve('.extract-runs')+path.sep));
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const prompt=JSON.stringify(prepared.request);assert(Buffer.byteLength(prompt)<EXTRACTION_SETTINGS.max_input_bytes);
  const started=Date.now();
  saveExclusive(path.join(directory,'prepared.json'),prepared);
  saveExclusive(path.join(directory,'reservation.json'),{request_sha256:hash(prompt),started_at_ms:started,
    settings:EXTRACTION_SETTINGS,fact_acceptance:false});
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'bounded-source-addition-')),finalFile=path.join(work,'final.json');
  const command=path.resolve('.extract-runs/codex-cli/node_modules/.bin/codex');
  const args=buildArgs(work,finalFile,EXTRACTION_SETTINGS);
  const env=Object.fromEntries(['HOME','CODEX_HOME','PATH','TMPDIR','TMP','TEMP','LANG','LC_ALL','LC_CTYPE','USER','LOGNAME','SHELL','TERM','SSL_CERT_FILE','SSL_CERT_DIR','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_CACHE_HOME'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]));
  env.NO_COLOR='1';saveExclusive(path.join(directory,'invocation.json'),{command,args,settings:EXTRACTION_SETTINGS});
  console.log(JSON.stringify({state:'STARTED',input_bytes:Buffer.byteLength(prompt),targets:config.source_indices}));
  const transport=await createCodexCliTransport()({command,args,cwd:work,env,stdin:prompt,
    timeoutMs:EXTRACTION_SETTINGS.timeout_ms,maxStdoutBytes:EXTRACTION_SETTINGS.max_output_bytes,maxStderrBytes:EXTRACTION_SETTINGS.max_stderr_bytes});
  saveExclusive(path.join(directory,'transport.json'),{...transport,elapsed_ms:Date.now()-started});
  assert.equal(transport.exitCode,0);
  const final=fs.readFileSync(finalFile,'utf8');saveExclusive(path.join(directory,'final.txt'),final);
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:final,nativeFinalRequired:true});
  saveExclusive(path.join(directory,'parsed.json'),parsed);
  const validated=validateAddition(prepared,parsed.output);
  saveExclusive(path.join(directory,'result.json'),{...parsed,...validated,fact_acceptance:false});
  console.log(JSON.stringify({state:'VALID_NOT_ACCEPTED',candidates:validated.normalised.length,usage:parsed.usage}));
}
module.exports={prepareAddition,validateAddition};
if(require.main===module)run(read(process.argv[2])).catch(error=>{console.error(error.stack);process.exitCode=1;});
