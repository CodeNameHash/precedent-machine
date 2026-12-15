'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const correction=require('../../lib/server/cougar-undated-price-correction');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
function apply(outputDirectory){
  const root=path.resolve(__dirname,'../..'),base=path.join(root,'.extract-runs/jnj-cougar-reading-corrected-sol-20261101');
  const read=name=>JSON.parse(fs.readFileSync(path.join(base,name+'.json')));
  const input={basis:read('basis'),reading:read('reading'),units:read('source-units'),
    coverage:JSON.parse(fs.readFileSync(path.join(root,'.extract-runs/jnj-cougar-reading-assembled-sol-20261101/coverage.json'))),
    canonical_bytes:require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(root,'.extract-runs/jnj-cougar-product-sol-20261101')}).readCanonicalBytes()};
  const result=correction.applyCorrection(input);
  correction.verifyCorrection({parent_basis:input.basis,parent_reading:input.reading,parent_coverage:input.coverage,units:input.units,canonical_bytes:input.canonical_bytes,result});
  correction.verifyAppliedCorrection(result.basis,result.coverage);
  const output=path.resolve(root,outputDirectory);assert(output.startsWith(path.join(root,'.extract-runs')+path.sep));assert(!fs.existsSync(output));
  fs.mkdirSync(output,{mode:0o700});
  for(const [key,value]of Object.entries(result))saveExclusive(path.join(output,(key==='units'?'source-units':key)+'.json'),value);
  return {directory:outputDirectory,revision:result.reading.revision,event_count:result.reading.draft.events.length,
    correction_id:result.receipt.correction_id,provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED'};
}
module.exports={apply};
if(require.main===module)console.log(JSON.stringify(apply(process.argv[2])));
