'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {createCodexCliModelProvider}=require('../../lib/storylines/codex-cli-model-provider');
const {buildArgs}=require('./run-metsera-output-pilot.cjs');
const {verify}=require('./run-inphi-narrow-audit-development.cjs');
const root=path.resolve(__dirname,'../..'),prior='.extract-runs/inphi-narrow-audit-development-20261018';
const destination='.extract-runs/inphi-narrow-audit-development-20261018-v3';
const sha=b=>createHash('sha256').update(b).digest('hex');
function prepare(){
  const request=verify(),prepared=JSON.parse(fs.readFileSync(path.join(root,prior,'prepared.json')));
  const previous=JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/metsera-narrative-support-review-preparation-20261018/execution.json')));
  const settings={...previous.settings,maxInputBytes:131072,binaryPath:previous.provider_identity.provider_invocation.binary_path};
  const config=buildArgs('/ISOLATED_WORK','/ISOLATED_WORK/final.json').find(arg=>arg.startsWith('model_providers.storylines_single_attempt='));
  assert(config.includes('request_max_retries=0,stream_max_retries=0,supports_websockets=false'));
  const provider=createCodexCliModelProvider({...settings,transport:async()=>{throw Error('PREPARATION_HAS_NO_TRANSPORT');}});
  const execution={settings,provider_identity:provider.describeRequestIdentity(request),transport_configuration:config,
    provider_calls:0,maximum_calls:1,retries:0,held_run_resume:false};
  const expected={...prepared.expected,review_scope:'INDEPENDENT_SOURCE_REVIEW_OF_EIGHT_ORIGINAL_FACTS',
    case_checks:[
      {candidate_indices:[0],required:'Recurring undated discussions from time to time by Tamer with executives including Murphy, not a single September 2017 meeting.'},
      {candidate_indices:[1,6,7],required:'First Tamer/Murphy meeting in September 2017, source anchor4bc800. Do not attach Gary Ignatin to this meeting or invent an exact day.'},
      {candidate_indices:[2,3,4,5],required:'Second Tamer/Ignatin meeting shortly thereafter, source anchor83b908. Do not attach Murphy or assume the second meeting occurred in September 2017.'},
      {candidate_indices:[3,4],required:'Expanded Shortly after the September 2017 meeting wording requires the earlier sentence in the same full source unit4272e14 as well as the second-meeting quotation. Use exact BATCH_SOURCE_UNIT support for the antecedent, not the second quote alone.'},
      {candidate_indices:[2,5,7],required:'Gary is expressly SVP Corporate Development of Marvell. Selected Tamer/Murphy attendance roles are null; do not fabricate or require new role fields.'},
      {candidate_indices:[1,3,4,6],required:'Only possibility of a potential strategic transaction. No offer, agreed deal, exclusivity or commitment.'},
      {candidate_indices:[0,1,2,3,4,5,6,7],required:'Do not import March 2018 or post-Cavium acquisition/integration timing from context passages4/5 into these earlier facts.'}],
    source_review_by:'fresh_event_concept_2, all five complete passages and eleven main/support quotations checked against original canonical bytes',
    expected_not_sent_to_model:true};
  return {request,prepared,execution,expected};
}
function save(){
  const data=prepare(),dest=path.join(root,destination);fs.mkdirSync(dest,{mode:0o700});
  const write=(name,value)=>fs.writeFileSync(path.join(dest,name),JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
  write('request.json',data.request);write('prepared.json',data.prepared);write('execution.json',data.execution);write('expected.json',data.expected);
  require('./run-inphi-narrow-audit-development-v2.cjs');
  const dependencies=[...new Set([...Object.keys(require.cache).filter(file=>file.startsWith(root+'/lib/')||file.startsWith(root+'/scripts/')),
    path.join(root,'lib/storylines/codex-cli-response-journal.js')])].sort();
  const priorFiles=['prepared.json','request.json','expected.json','frozen.json'].map(name=>path.join(root,prior,name));
  const files=[...dependencies,...priorFiles,path.join(root,'.extract-runs/inphi-marvell-2020-source-evaluation-yxLSxI/local-source-bundle.json')];
  const priorHashes=JSON.parse(fs.readFileSync(path.join(root,prior,'frozen.json'))).files;
  const currentHashes=Object.fromEntries(files.map(file=>[path.relative(root,file),sha(fs.readFileSync(file))]));
  for(const[file,hash]of Object.entries(priorHashes)){
    assert.equal(sha(fs.readFileSync(path.join(root,file))),hash,'Original held input changed: '+file);
    if(currentHashes[file])assert.equal(currentHashes[file],hash);
  }
  write('frozen.json',{schema:'inphi-narrow-audit-development/2',files:{...priorHashes,...currentHashes},
    packet_files:Object.fromEntries(['request.json','prepared.json','execution.json','expected.json'].map(name=>[name,sha(fs.readFileSync(path.join(dest,name)))])),
    maximum_calls:1,retries:0,provider_calls:0,state:'PREPARED_NOT_EXECUTED',acceptance:false,publication:false,qualification:false});
  console.log(JSON.stringify({...data.prepared.preparation,frozen_dependencies:dependencies.length,provider_calls:0}));
}
module.exports={prepare,destination};
if(require.main===module){assert.equal(process.argv[2],'--prepare');save();}
