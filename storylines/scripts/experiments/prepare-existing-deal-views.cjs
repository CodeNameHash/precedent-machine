'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {deriveCombinedReadingViews}=require('../../lib/server/combined-reading-views');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function prepare({basis_file,identity_links_file=null,destination,requested_views=null}){
  const root=fs.realpathSync(path.resolve(__dirname,'../../.extract-runs'))+path.sep;
  for(const file of [basis_file,identity_links_file].filter(Boolean))assert(fs.realpathSync(file).startsWith(root));
  assert(path.resolve(destination).startsWith(root));assert(!fs.existsSync(destination));
  assert((fs.realpathSync(path.dirname(path.resolve(destination)))+path.sep).startsWith(root));
  const files=[basis_file,...(identity_links_file?[identity_links_file]:[])],bytes=files.map(file=>fs.readFileSync(file));
  const original=JSON.parse(bytes[0]);
  const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(original);
  const basis={...checked.basis,...(identity_links_file?{adviser_identity_links:JSON.parse(bytes[1])}:{})};
  const result=deriveCombinedReadingViews({basis,requested_views});
  const saved={...basis,layout:result.layout,view_derivation:result};delete saved.draft_correction_input;
  assert.deepEqual(saved.fact_account,original.fact_account);assert.deepEqual(saved.event_account,original.event_account);
  checked.verify();files.forEach((file,i)=>assert(fs.readFileSync(file).equals(bytes[i])));
  fs.mkdirSync(destination,{mode:0o700});
  saveExclusive(path.join(destination,'basis.json'),saved);
  saveExclusive(path.join(destination,'reading.json'),result.reading);
  saveExclusive(path.join(destination,'receipt.json'),{derivation_id:result.derivation_id,parent_revision:result.parent_revision,
    revision:result.reading.revision,provider_calls:0,publication:false,fact_acceptance:false,
    input_hashes:Object.fromEntries(files.map((file,i)=>[file,createHash('sha256').update(bytes[i]).digest('hex')])),
    correction_input_hashes:checked.input_hashes,unsupported_candidates:result.unsupported_candidates});
  return result;
}
module.exports={prepare};
if(require.main===module)prepare(JSON.parse(fs.readFileSync(process.argv[2]))).then(r=>console.log(JSON.stringify({
  revision:r.reading.revision,views:Object.fromEntries(['process','documents','advisers'].map(key=>[key,r.layout.views[key].length])),
  unsupported:r.unsupported_candidates.length}))).catch(error=>{console.error(error.stack);process.exitCode=1;});
