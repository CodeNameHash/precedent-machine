'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepare:original}=require('./run-qts-aggregate-development.cjs');
const {AGGREGATE_PROCESS_PROFILE}=require('../../lib/storylines/phase2-aggregate-process-profile');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCodexCliModelProvider,createCodexCliTransport}=require('../../lib/storylines/codex-cli-model-provider');
const {createFileCodexCliResponseJournal}=require('../../lib/storylines/codex-cli-response-journal');
const {createAggregateProcessReading}=require('../../lib/server/aggregate-process-reading');
const {buildArgs}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),directory='.extract-runs/qts-aggregate-profile-development-20261018';
const sha=value=>createHash('sha256').update(value).digest('hex');
function prepare(){
  const prior=original(),request=structuredClone(prior.parent);
  request.extraction_profile=structuredClone(AGGREGATE_PROCESS_PROFILE);
  const prompt={template_id:request.prompt_template.template_id,version:'1.0.0-aggregate-profile-development.1',
    text:request.prompt_template.text+' Use process.aggregate_activity for a collective process disclosure rather than inventing individual events. Preserve count unit, count qualifier, exact period wording, known named subset and cohort-scoped restrictions. Do not sum cohorts or infer total unique bidders. Preserve information sharing and additional discussions with two others as one collective activity. Do not manufacture individual parties, event dates or prior-only occurrences. All extracted fields require exact current evidence or permitted prior-context field attribution under the original rules.'};
  request.prompt_template={...prompt,digest:contentId('prompt-template',prompt)};
  request.request_digest=modelRequestDigest(request);
  assert.deepEqual(request.source_unit,prior.parent.source_unit);
  assert.deepEqual(request.context,prior.parent.context);
  return {request,parent:prior.parent,expected:{required_counts:[{activity_kind:'NDA',reported_count:3,count_unit:'PARTIES'},
    {activity_kind:'INFORMATION_AND_DISCUSSIONS',reported_count:2,count_unit:'PARTIES'}],
    required:['late 2019 to early 2021 wording','Blackstone named subset','customary standstill restrictions scoped to NDAs','no dont-ask dont-waive scoped to NDAs','two others relationship'],
    prohibited:['total five parties','individual signing/contact events','invented precise dates','prior-only events'],
    acceptance:false,qualification:false}};
}
async function main(){
  assert.equal(process.argv[2],'--run-max-one');
  const prepared=prepare(),dest=path.join(root,directory);fs.mkdirSync(dest,{mode:0o700});
  const write=(name,value)=>fs.writeFileSync(path.join(dest,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  const prior=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/metsera-narrative-support-review-preparation-20261018/execution.json')));
  const settings={...prior.settings,maxInputBytes:262144,binaryPath:prior.provider_identity.provider_invocation.binary_path};
  const config=buildArgs('/ISOLATED_WORK','/ISOLATED_WORK/final.json').find(arg=>arg.startsWith('model_providers.storylines_single_attempt='));
  assert(config.includes('request_max_retries=0,stream_max_retries=0,supports_websockets=false'));
  const files=['scripts/experiments/run-qts-aggregate-profile-development.cjs','lib/storylines/phase2-aggregate-process-profile.js',
    'lib/storylines/process-profile-runtime.js','lib/storylines/codex-cli-model-provider.js','lib/server/aggregate-process-reading.js',
    '.extract-runs/qts-aggregate-development-20261018/response.json'];
  const hashes=Object.fromEntries(files.map(file=>[file,sha(fs.readFileSync(path.join(root,file)))]));
  write('prepared.json',prepared);write('frozen.json',{maximum_calls:1,retries:0,settings,hashes,config,acceptance:false,publication:false});
  const transport=createCodexCliTransport();
  const provider=createCodexCliModelProvider({...settings,journal:createFileCodexCliResponseJournal({directory:path.join(dest,'journal')}),
    transport:async input=>{const args=[...input.args];args.splice(args.indexOf('project_doc_max_bytes=0')-1,0,'-c','model_provider="storylines_single_attempt"','-c',config);
      write('transport.json',{args,prompt_sha256:sha(input.stdin)});return transport({...input,args});}});
  write('invocation.json',provider.describeRequestIdentity(prepared.request));
  const start=Date.now();let result;
  try{const response=await provider.complete(prepared.request);write('response.json',response);
    const reading=createAggregateProcessReading({request:prepared.request,output:response.output});write('reading.json',reading);
    result={structural_review:'PASS_DRAFT_ONLY',summaries:reading.process_summaries.length,events:reading.events.length,usage:response.usage,source_review:'PENDING'};
  }catch(error){result={failure:error.message,source_review:'NOT_PASSED'};}
  assert(provider.liveCallCount<=1);
  for(const [file,hash]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(path.join(root,file))),hash);
  write('result.json',{...result,calls:provider.liveCallCount,retries:0,elapsed_ms:Date.now()-start,acceptance:false,publication:false,qualification:false});
  console.log(JSON.stringify(result));
}
module.exports={prepare};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
