'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..');
function exportSnapshot(config){
  const product=path.resolve(ROOT,config.product_directory),output=path.resolve(ROOT,config.output_file);
  assert(product.startsWith(path.join(ROOT,'.extract-runs')+path.sep));
  assert(output.startsWith(path.join(ROOT,'.extract-runs')+path.sep)&&!fs.existsSync(output));
  const store=createFilePhase1AStore({directory:path.join(product,'analysis'),readOnly:true});
  const receipt=JSON.parse(fs.readFileSync(path.join(product,'recorded-import.json')));
  const snapshot=store.getSnapshot(receipt.analysis_snapshot_id);saveExclusive(output,snapshot);
  return {analysis_snapshot_id:snapshot.analysis_snapshot_id,output_file:path.relative(ROOT,output)};
}
module.exports={exportSnapshot};
if(require.main===module)console.log(JSON.stringify(exportSnapshot(JSON.parse(fs.readFileSync(process.argv[2])))));
