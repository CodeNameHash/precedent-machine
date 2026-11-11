'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {verify,SETTINGS}=require('./run-grouping-evidence-correction.cjs');
const {buildArgs,saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {deferHeldEvidence,verifyHoldReview}=require('../../lib/server/combined-grouping-evidence-hold');
const ROOT=path.resolve(__dirname,'../..'),LOCAL=path.join(ROOT,'.extract-runs');
const read=(d,n)=>JSON.parse(fs.readFileSync(path.join(d,n))),hash=b=>createHash('sha256').update(b).digest('hex');
const FILES=['frozen.json','request.json','model-request.json','reservation.json','invocation.json','transport.json','final.txt','parsed.json','failure.json','held-result.json','hold-review.json'];
function files(d){return Object.fromEntries(FILES.map(n=>[path.relative(ROOT,path.join(d,n)),hash(fs.readFileSync(path.join(d,n)))]));}
function replayHeld(directory){
  directory=path.resolve(ROOT,directory);assert(directory.startsWith(LOCAL+path.sep));
  const checked=verify(directory),reservation=read(directory,'reservation.json'),invocation=read(directory,'invocation.json'),transport=read(directory,'transport.json');
  assert.deepEqual(invocation.settings,SETTINGS);
  const work=invocation.args[invocation.args.indexOf('-C')+1],final=invocation.args[invocation.args.indexOf('--output-last-message')+1];
  assert.deepEqual(invocation.args,buildArgs(work,final,SETTINGS));
  assert.equal(reservation.correction_request_id,checked.correction_request.correction_request_id);
  assert.equal(reservation.frozen_sha256,hash(fs.readFileSync(path.join(directory,'frozen.json'))));
  assert.equal(reservation.authorised_calls,1);assert.equal(reservation.request_retries,0);assert.equal(reservation.stream_retries,0);
  assert.equal(transport.exitCode,0);assert(!transport.stdout.split(/\r?\n/).filter(Boolean).some(line=>JSON.parse(line).type==='error'));
  const parsed=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:fs.readFileSync(path.join(directory,'final.txt'),'utf8'),nativeFinalRequired:true});
  assert.deepEqual(parsed,read(directory,'parsed.json'));
  assert(read(directory,'failure.json').error_message.includes('GROUPING_EVIDENCE_CORRECTION_SOURCE_HOLD'));
  const result=deferHeldEvidence({request:checked.request,output:checked.decoded,correction_request:checked.correction_request,correction_output:parsed.output});
  return {checked,result};
}
function select({directory,reviewFile}){
  directory=path.resolve(ROOT,directory);const {checked,result}=replayHeld(directory),review=JSON.parse(fs.readFileSync(reviewFile));verifyHoldReview(result,review);
  for(const name of ['evidence-correction-selection.json','evidence-deferral-selection.json','converted-output.json','source-review.json','reviewed-preparation.json'])
    assert(!fs.existsSync(path.join(checked.packet_directory,name)),'EVIDENCE_HOLD_ALREADY_SELECTED');
  saveExclusive(path.join(directory,'held-result.json'),result);saveExclusive(path.join(directory,'hold-review.json'),review);
  saveExclusive(path.join(checked.packet_directory,'evidence-deferral-selection.json'),{schema:'grouping-evidence-deferral-selection/1',
    directory:path.relative(ROOT,directory),hold_id:result.receipt.hold_id,files:files(directory),human_review:'NOT_REVIEWED',fact_acceptance:false});
  return {hold_id:result.receipt.hold_id,provider_calls:0,fact_acceptance:false};
}
function replaySelectedDeferral(packet,verified){
  packet=path.resolve(ROOT,packet);const selection=read(packet,'evidence-deferral-selection.json');
  assert.equal(selection.schema,'grouping-evidence-deferral-selection/1');assert.equal(selection.human_review,'NOT_REVIEWED');assert.equal(selection.fact_acceptance,false);
  const directory=path.resolve(ROOT,selection.directory);assert.deepEqual(files(directory),selection.files);
  const {checked,result}=replayHeld(directory);assert.equal(checked.packet_directory,packet);
  if(verified)assert.deepEqual(checked.request,verified.request);
  assert.deepEqual(result,read(directory,'held-result.json'));assert.equal(selection.hold_id,result.receipt.hold_id);
  verifyHoldReview(result,read(directory,'hold-review.json'));return result;
}
function selectedDeferralFiles(packet){const file=path.join(packet,'evidence-deferral-selection.json');if(!fs.existsSync(file))return [];
  replaySelectedDeferral(packet);return [file,...Object.keys(read(packet,'evidence-deferral-selection.json').files).map(n=>path.resolve(ROOT,n))];}
module.exports={replayHeld,select,replaySelectedDeferral,selectedDeferralFiles};
if(require.main===module){const[action,directory,reviewFile]=process.argv.slice(2);assert(['prepare','select'].includes(action));
  console.log(JSON.stringify(action==='prepare'?replayHeld(directory).result:select({directory,reviewFile})));}
