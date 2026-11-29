'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function loadReviewedCorrectionContext(basis){
  if(!basis.correction_selection_directory)return {basis,input_hashes:{},verify:()=>{}};
  const directory=path.resolve(basis.correction_selection_directory);
  assert(fs.realpathSync(directory).startsWith(fs.realpathSync(path.resolve(__dirname,'../../.extract-runs'))+path.sep));
  const hashes={};
  const read=name=>{const file=path.join(directory,name),bytes=fs.readFileSync(file);hashes[file]=sha(bytes);return JSON.parse(bytes);};
  const config=read('config.json');
  const storage=basis.correction_selection_storage_sha256
    ?require('../../lib/server/draft-correction-private-store').readDraftCorrectionPrivateStore({directory,expected_manifest_sha256:basis.correction_selection_storage_sha256}):null;
  assert(storage||!fs.existsSync(path.join(directory,'storage.json')),'CORRECTION_STORAGE_PIN_REQUIRED');
  const selections=storage?storage.selections:read('selections.json'),application=storage?storage.application:read('application.json');
  if(storage)Object.assign(hashes,storage.input_hashes);
  const pins=read('input-hashes.json');
  for(const [file,hash]of Object.entries(pins)){
    if(hashes[file])assert.equal(hashes[file],hash);
    hashes[file]=hash;
  }
  const verify=()=>{if(storage)storage.verify();for(const [file,hash]of Object.entries(hashes))assert.equal(sha(fs.readFileSync(file)),hash);};
  verify();
  const prepared=await require('./prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({
    product_directory:config.product_directory,selected_audit:config.selected_audit,selections,
    source_review_ids:selections.map(row=>row.source_review_id)});
  assert.deepEqual(prepared.application,application);
  assert.deepEqual(application.fact_account,basis.fact_account);
  assert.deepEqual(application.source_account,basis.source_account);
  const draft_correction_input=require('../../lib/server/draft-correction-selection').createDraftCorrectionContext({
    base_input:prepared.base_input,selections,source_review_ids:selections.map(row=>row.source_review_id)});
  verify();return {basis:{...basis,draft_correction_input},input_hashes:hashes,verify};
}
module.exports={loadReviewedCorrectionContext};
