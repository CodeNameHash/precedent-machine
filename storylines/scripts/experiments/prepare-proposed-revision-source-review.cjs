'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {prepareProposedRevisionSourceReview}=require('../../lib/storylines/proposed-revision-source-review');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const {localPath}=require('./run-separated-deal-reading.cjs');
function prepare(configFile,destination){
  const configPath=localPath(configFile),configBytes=fs.readFileSync(configPath),config=JSON.parse(configBytes);
  const snapshotPath=localPath(config.snapshot_file),bytes=fs.readFileSync(snapshotPath),snapshot=JSON.parse(bytes);
  const request=prepareProposedRevisionSourceReview({snapshot,selections:config.selections});
  const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
  const hashes={[configPath]:hash(configBytes),[snapshotPath]:hash(bytes)};
  const directory=localPath(destination,{newDirectory:true});assert(!fs.existsSync(directory));
  for(const [file,digest]of Object.entries(hashes))assert.equal(hash(fs.readFileSync(file)),digest);
  fs.mkdirSync(directory,{mode:0o700});saveExclusive(path.join(directory,'request.json'),request);
  saveExclusive(path.join(directory,'preparation.json'),{schema:'proposed-revision-source-review-preparation/1',input_hashes:hashes,
    request_digest:request.request_digest,provider_calls:0,selection_applied:false,fact_acceptance:false,publication:false});
  return{request_digest:request.request_digest,targets:request.targets.length,provider_calls:0};
}
module.exports={prepare};
if(require.main===module)console.log(JSON.stringify(prepare(process.argv[2],process.argv[3])));
