'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {audit}=require('./prepare-existing-deal-reading.cjs'),{saveExclusive}=require('./run-metsera-output-pilot.cjs');
const root=path.resolve(__dirname,'../..'),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function prepare({config_file,preparation_file,destination}){
  const config=JSON.parse(fs.readFileSync(config_file)),x=await audit({config,preparation_file});assert(x.bidBindingCorrection);
  const directory=path.resolve(destination);assert(directory.startsWith(path.join(root,'.extract-runs')+path.sep));
  const files={'correction.json':x.bidBindingCorrection,'coverage.json':x.coverage,
    'review.json':JSON.parse(fs.readFileSync(config.bid_binding_correction_review_file))};
  const hashes=Object.fromEntries([...x.files.map(row=>[row.file,row.sha256]),[path.resolve(config_file),sha(fs.readFileSync(config_file))]]);
  if(fs.existsSync(directory)){
    for(const [name,value]of Object.entries(files))assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,name))),value);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'input-hashes.json'))),hashes);
  }else{
    fs.mkdirSync(directory,{mode:0o700});
    for(const [name,value]of Object.entries({...files,'input-hashes.json':hashes}))saveExclusive(path.join(directory,name),value);
  }
  for(const [file,digest]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(file)),digest);
  return {directory,receipt_id:x.bidBindingCorrection.receipt.receipt_id,events:x.preparation.event_account.events.length,
    counts:x.coverage.counts,provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED'};
}
module.exports={prepare};
if(require.main===module){const [config_file,preparation_file,destination]=process.argv.slice(2);
  prepare({config_file,preparation_file,destination}).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});}
