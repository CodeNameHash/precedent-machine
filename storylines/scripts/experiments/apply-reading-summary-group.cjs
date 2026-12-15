'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {applyReadingSummaryGroup}=require('../../lib/server/combined-reading-summary-group');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function run({basis_file,review_file,expected_review_id,destination}){
  const root=path.resolve(__dirname,'../../.extract-runs')+path.sep;
  for(const file of [basis_file,review_file,destination])assert(path.resolve(file).startsWith(root));
  assert(!fs.existsSync(destination));
  const basisBytes=fs.readFileSync(basis_file),reviewBytes=fs.readFileSync(review_file);
  const basis=JSON.parse(basisBytes),selectionHashes={};
  if(basis.correction_selection_directory){
    const directory=path.resolve(basis.correction_selection_directory);
    assert(directory.startsWith(root));
    const read=name=>{
      const file=path.join(directory,name),bytes=fs.readFileSync(file);
      selectionHashes[file]=createHash('sha256').update(bytes).digest('hex');
      return JSON.parse(bytes);
    };
    const config=read('config.json'),selections=read('selections.json'),application=read('application.json');
    Object.assign(selectionHashes,read('input-hashes.json'));
    for(const [file,hash]of Object.entries(selectionHashes))assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash);
    const prepared=await require('./prepare-draft-correction-source.cjs').prepareDraftCorrectionSource({
      product_directory:config.product_directory,selected_audit:config.selected_audit,selections,
      source_review_ids:selections.map(row=>row.source_review_id)});
    assert.deepEqual(prepared.application,application);
    assert.deepEqual(prepared.application.fact_account,basis.fact_account);
    assert.deepEqual(prepared.application.source_account,basis.source_account);
    basis.draft_correction_input=require('../../lib/server/draft-correction-selection').createDraftCorrectionContext({
      base_input:prepared.base_input,selections,source_review_ids:selections.map(row=>row.source_review_id)});
  }
  const result=applyReadingSummaryGroup({basis,review:JSON.parse(reviewBytes),expected_review_id});
  assert(fs.readFileSync(basis_file).equals(basisBytes));assert(fs.readFileSync(review_file).equals(reviewBytes));
  const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
  for(const [file,hash]of Object.entries(selectionHashes))assert.equal(sha(fs.readFileSync(file)),hash);
  fs.mkdirSync(destination,{mode:0o700});
  const savedBasis={...result.basis};delete savedBasis.draft_correction_input;
  saveExclusive(path.join(destination,'basis.json'),savedBasis);
  saveExclusive(path.join(destination,'reading.json'),result.reading);
  saveExclusive(path.join(destination,'receipt.json'),{...result.receipt,basis_file,review_file,
    input_basis_sha256:sha(basisBytes),input_review_sha256:sha(reviewBytes),selection_hashes:selectionHashes,publication:false});
  return result.receipt;
}
module.exports={run};
if(require.main===module)run(JSON.parse(fs.readFileSync(process.argv[2]))).then(result=>console.log(JSON.stringify(result)))
  .catch(error=>{console.error(error.stack);process.exitCode=1;});
