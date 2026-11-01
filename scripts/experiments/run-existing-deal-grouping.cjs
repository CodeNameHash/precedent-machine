'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {prepareExistingDealGrouping}=require('./prepare-existing-deal-grouping.cjs');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const {freeze,run}=require('./run-metsera-grouping-packet.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f));
const dependencies=[__filename,require.resolve('./prepare-existing-deal-grouping.cjs'),
  require.resolve('./read-existing-deal-extraction.cjs'),require.resolve('../../lib/storylines/local-source-bundle'),
  require.resolve('../../lib/server/ordered-background-record-scope'),
  require.resolve('../../lib/server/combined-fact-account'),require.resolve('../../lib/server/storyline-read-scope')];
const codeHashes=()=>Object.fromEntries(dependencies.map(f=>[path.relative(root,f),sha(fs.readFileSync(f))]));
function scope(file) {
  const value=path.resolve(file),base=path.join(root,'.extract-runs');
  assert(value.startsWith(base+path.sep),'Outside local extraction directory');
  const realBase=fs.realpathSync(base),parent=fs.realpathSync(path.dirname(value));
  assert(parent===realBase||parent.startsWith(realBase+path.sep),'Unsafe parent');
  if(fs.existsSync(value))assert(fs.realpathSync(value).startsWith(realBase+path.sep),'Unsafe target');
  return value;
}
async function freezeExisting({config,packet_index,prior_grouping_file=null}) {
  const policies=require('../../lib/storylines/meeting-reference-policy');
  const meeting_reference_policy=config.meeting_reference_policy===undefined?policies.MEETING_REFERENCE_POLICY:config.meeting_reference_policy;
  assert([policies.MEETING_REFERENCE_POLICY,policies.VERIFIED_MEETING_REFERENCE_POLICY].includes(meeting_reference_policy),'Invalid meeting policy');
  const product=scope(config.product_directory),destination=scope(config.output_directory);
  const {basis}=await prepareExistingDealGrouping({productDirectory:product,input:read(config.input_file),
    outlineDirectory:config.outline_directory,savedReadScope:config.saved_read_scope||null,selectedAudit:config.selected_audit||null,
    groupingLimits:config.grouping_limits||null,
    approvedOversizeSourceComponents:config.approved_oversize_source_components||null});
  assert.deepEqual(basis,read(path.join(destination,'basis.json')),'Saved grouping basis changed');
  const receipt=config.saved_read_scope||read(path.join(product,'recorded-import.json'));
  const selection=config.saved_read_scope?{snapshot_id:receipt.analysis_snapshot_id,selections:[]}
    :read(path.join(product,'automated-source-correction-selection.json'));
  const store=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true});
  const base=store.getSnapshot(receipt.analysis_snapshot_id);
  const proofDirectory=path.join(destination,'selection-proof');
  if(!fs.existsSync(proofDirectory))fs.mkdirSync(proofDirectory,{mode:0o700});
  const values=config.saved_read_scope?{original_snapshot:base}
    :{parent_selection:{snapshot_id:base.analysis_snapshot_id,selections:[]},
      parent_snapshot:base,snapshot:basis.snapshot,selections:selection.selections};
  const successor_selection={};
  for(const [key,value] of Object.entries(values)) {
    const file=path.join(proofDirectory,key+'.json');
    if(fs.existsSync(file))assert.deepEqual(read(file),value,'Selection proof changed');
    else saveExclusive(file,value);
    successor_selection[key]={file:path.relative(root,file),sha256:sha(fs.readFileSync(file))};
  }
  const result=await freeze({packet_index,prior_grouping_file,root,
    provider_profile:config.provider_profile??null,
    ...(config.saved_read_scope?{original_read_scope:successor_selection.original_snapshot}:{successor_selection}),
    base_directory:path.join(destination,'packets'),activity_scope:'OCCURRENCES_AND_ONGOING_ACTIVITY',
    meeting_reference_policy,
    ...((config.grouping_limits||config.approved_oversize_source_components)?{planBuilder:input=>{
      const module=require('../../lib/server/combined-event-grouping-plan');
      let plan=module.prepareCombinedGroupingPlan({...input,...(config.grouping_limits?{limits:config.grouping_limits}:{})});
      if(config.approved_oversize_source_components)plan=module.approveOversizeSourceComponents(plan,config.approved_oversize_source_components);
      return plan;
    }}:{}),
    loadInputs:async()=>({...basis,canonical_bytes:loadLocalSourceBundle({directory:product}).readCanonicalBytes()})});
  saveExclusive(path.join(result.directory,'existing-deal-binding.json'),{
    basis_sha256:sha(fs.readFileSync(path.join(destination,'basis.json'))),
    fact_account_id:basis.fact_account.account_id,analysis_snapshot_id:basis.snapshot.analysis_snapshot_id,
    dependency_hashes:codeHashes(),provider_calls:0,fact_acceptance:false});
  return result;
}
async function runExisting({directory,...options}) {
  directory=scope(directory);
  const binding=read(path.join(directory,'existing-deal-binding.json'));
  assert.deepEqual(binding.dependency_hashes,codeHashes(),'Grouping adapter code changed');
  const facts=read(path.join(directory,'fact-account.json'));
  assert.equal(facts.account_id,binding.fact_account_id);
  assert.equal(facts.source_binding.analysis_snapshot_id,binding.analysis_snapshot_id);
  return run({directory,...options});
}
module.exports={freezeExisting,runExisting};
if(require.main===module) {
  const [command,file,index,prior]=process.argv.slice(2);
  assert(['freeze','run'].includes(command));
  const operation=command==='freeze'?freezeExisting({config:read(file),packet_index:Number(index),prior_grouping_file:prior||null})
    :runExisting({directory:path.resolve(file)});
  operation.then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e.stack);process.exitCode=1;});
}
