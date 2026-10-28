'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function prepare(parentConfigFile,selectionsFile,deal,destination){
  assert(!fs.existsSync(destination));
  const parent=JSON.parse(fs.readFileSync(parentConfigFile)),bundle=JSON.parse(fs.readFileSync(selectionsFile));
  const rows=bundle.selections.filter(row=>row.deal===deal);assert(rows.length>0);
  const product=path.resolve(parent.product_directory);
  for(const row of rows)assert.equal(path.resolve(row.source_file),path.join(product,'analysis/phase1a-analysis.json'));
  fs.mkdirSync(destination,{mode:0o700});
  const selections=[...parent.selections];
  for(const [index,row]of rows.entries()){
    const file=path.join(destination,`selection-${index}.json`);saveExclusive(file,row.selection);
    selections.push({file,source_review_id:row.selection.source_review_id});
  }
  const config={...parent,selections,output_directory:path.join(destination,'source')};
  saveExclusive(path.join(destination,'config.json'),config);
  const result=await require('./prepare-draft-correction-source.cjs').saveDraftCorrectionSource(config);
  return result.receipt;
}
module.exports={prepare};
if(require.main===module)prepare(...process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
