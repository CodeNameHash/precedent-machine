'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function run(config){
  let input=path.resolve(config.input_directory);const pins={};
  const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  for(const row of config.groups){
    const files=[path.join(input,'reading.json'),path.join(input,'basis.json'),path.resolve(row.original_review_file)];
    for(const file of files)pins[file]=hash(file);
    const [prior,basis,original]=files.map(f=>JSON.parse(fs.readFileSync(f)));const {review_id,...body}=original;
    assert.equal(review_id,contentId('combined-reading-summary-group-review',body));
    for(let i=0;i<body.event_ids.length;i++)assert.deepEqual(basis.event_account.events.find(e=>e.event_id===body.event_ids[i]).anchor.record_ref,body.anchor_refs[i]);
    const next={...body,parent_revision:prior.revision};const review={...next,review_id:contentId('combined-reading-summary-group-review',next)};
    saveExclusive(row.review_file,review);
    await require('./apply-reading-summary-group.cjs').run({basis_file:files[1],review_file:row.review_file,expected_review_id:review.review_id,destination:row.destination});
    for(const [file,digest]of Object.entries(pins))assert.equal(hash(file),digest);
    input=path.resolve(row.destination);
  }
  return {directory:input,provider_calls:0};
}
module.exports={run};
if(require.main===module)run(JSON.parse(fs.readFileSync(process.argv[2]))).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
