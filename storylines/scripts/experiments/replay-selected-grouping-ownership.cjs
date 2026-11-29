'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {verifyFreeze}=require('./run-metsera-grouping-packet.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {replaySelectedOwnership}=require('../../lib/server/selected-ownership-replay');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));
function prepare(completionFile,destination){
  const root=path.resolve(__dirname,'../..'),extract=path.join(root,'.extract-runs')+path.sep;
  completionFile=path.resolve(completionFile);destination=path.resolve(destination);
  assert(completionFile.startsWith(extract)&&destination.startsWith(extract));
  assert(!fs.existsSync(destination));
  const completion=read(completionFile),inputs={[completionFile]:sha(completionFile)};
  const packets=completion.packets.map(row=>{
    const directory=path.resolve(root,row.directory);assert(directory.startsWith(extract));
    const verified=verifyFreeze(directory,{require_current_code:false});
    for(const name of fs.readdirSync(directory)){
      const file=path.join(directory,name);if(fs.statSync(file).isFile())inputs[file]=sha(file);
    }
    return {packet_input:verified.packet_input,request:verified.request,
      validation:read(path.join(directory,fs.existsSync(path.join(directory,'converted-validation.json'))?'converted-validation.json':'validation.json')),
      source_review:read(path.join(directory,'source-review.json'))};
  });
  const runtime=Object.fromEntries(Object.keys(require.cache).map(file=>[file,sha(file)]));
  const replay=replaySelectedOwnership({packets});
  for(const [file,hash]of Object.entries({...inputs,...runtime}))assert.equal(sha(file),hash,file);
  fs.mkdirSync(destination,{mode:0o700});
  saveExclusive(path.join(destination,'replay.json'),replay);
  const receipt={schema:'selected-ownership-replay-receipt/1',replay_id:replay.replay_id,
    replay_sha256:sha(path.join(destination,'replay.json')),input_hashes:inputs,runtime_hashes:runtime,
    attachments:replay.attachments,unresolved:replay.unresolved,held_record_refs:replay.held_record_refs,
    event_count:replay.event_account.events.length,provider_calls:0,
    source_review:'EXACT_REFERENCE_BINDINGS_ONLY_NOT_NEW_SEMANTIC_REVIEW',
    changed_membership_state:'NOT_CHECKED',fact_acceptance:false,human_review:'NOT_REVIEWED',publication:false,
    qualification:'NOT_ESTABLISHED. Selected source-audit assessments still require an explicit handoff.'};
  saveExclusive(path.join(destination,'receipt.json'),receipt);
  return {directory:destination,replay_id:replay.replay_id,attachments:replay.attachments.length,
    unresolved:replay.unresolved.length,held:replay.held_record_refs.length,provider_calls:0};
}
module.exports={prepare};
if(require.main===module){
  assert.equal(process.argv.length,4);
  console.log(JSON.stringify(prepare(process.argv[2],process.argv[3])));
}
