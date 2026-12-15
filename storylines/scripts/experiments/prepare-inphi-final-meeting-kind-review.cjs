'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {prepareMeetingKindReview}=require('../../lib/server/combined-meeting-kind-review');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');

const EVENT_ID='occurrence:aff368a2c13c82c8d08476ff40d64f07cdd2f1134d193caaa48553e80c632619';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(`INPHI_MEETING_KIND_REVIEW_${code}`);};

function prepare({root,manifest}){
  const preparation=JSON.parse(fs.readFileSync(path.resolve(root,manifest.preparation.file)));
  const event=preparation.event_account.events.find(row=>row.event_id===EVENT_ID);
  if(!event)fail('EVENT_MISSING');
  const evidence=event.anchor.evidence_span_ids.map(evidence_span_id=>{
    const span=preparation.fact_account.evidence_catalog.find(row=>row.evidence_span_id===evidence_span_id);
    if(!span)fail('EVIDENCE_MISSING');
    return {evidence_span_id,source_unit_id:span.source_unit_id,quotation:span.quotation};
  });
  const sourceDirectory=path.resolve(root,manifest.correction.source_directory);
  return prepareMeetingKindReview({fact_account:preparation.fact_account,event_account:preparation.event_account,
    source_units:preparation.source_units,canonical_bytes:loadLocalSourceBundle({directory:sourceDirectory}).readCanonicalBytes(),
    classifications:[{event_id:EVENT_ID,record_ref:event.anchor.record_ref,classification:'NON_BOARD_MEETING',evidence,
      rationale:'The source states that the strategic party met with Inphi management. It does not describe this occurrence as a meeting of the Inphi Board or a board committee.'}]});
}

function saveImmutable({root,manifest_file,output_directory}){
  root=fs.realpathSync(path.resolve(root));
  const manifestFile=path.resolve(root,manifest_file),manifest=JSON.parse(fs.readFileSync(manifestFile));
  const directory=path.resolve(root,output_directory),extractRoot=path.resolve(root,'.extract-runs');
  if(!directory.startsWith(extractRoot+path.sep)||fs.existsSync(directory))fail('OUTPUT_INVALID');
  const parent=path.dirname(directory);
  if(!fs.existsSync(parent)||!fs.lstatSync(parent).isDirectory()||fs.lstatSync(parent).isSymbolicLink())fail('OUTPUT_INVALID');
  const review=prepare({root,manifest}),bytes=Buffer.from(JSON.stringify(review));
  fs.mkdirSync(directory,{mode:0o700});
  try{fs.writeFileSync(path.join(directory,'review.json'),bytes,{flag:'wx',mode:0o600});}
  catch(error){fs.rmdirSync(directory);throw error;}
  return {schema:'inphi-final-meeting-kind-review-preparation/1',file:path.relative(root,path.join(directory,'review.json')),
    sha256:sha(bytes),review_id:review.review_id,event_id:EVENT_ID,provider_calls:0,fact_acceptance:false};
}

module.exports={EVENT_ID,prepare,saveImmutable};
if(require.main===module){
  const [manifest_file,output_directory,...rest]=process.argv.slice(2);
  if(rest.length||!manifest_file||!output_directory)fail('ARGUMENTS_INVALID');
  process.stdout.write(`${JSON.stringify(saveImmutable({root:path.resolve(__dirname,'../..'),manifest_file,output_directory}))}\n`);
}
