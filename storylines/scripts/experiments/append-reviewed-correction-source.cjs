'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
async function prepare(parentConfigFile,correctionDirectory,destination,correctionFile='correction.json'){
  assert(['correction.json','draft-addition.json'].includes(correctionFile));
  assert(!fs.existsSync(destination));const read=f=>JSON.parse(fs.readFileSync(f));
  const parent=read(parentConfigFile),correction=read(path.join(correctionDirectory,correctionFile)),review=read(path.join(correctionDirectory,'source-review.json'));
  const snapshots=Object.values(read(path.join(parent.product_directory,'analysis/phase1a-analysis.json')).snapshots);
  const snapshot=snapshots.find(s=>s.analysis_snapshot_id===correction.base_analysis_snapshot_id);assert(snapshot);
  const id=contentId('draft-correction-source-review',review);
  const selection=require('../../lib/server/draft-correction-selection').prepareDraftCorrectionSelection({snapshot,correction,source_review:review,expected_review_id:id});
  fs.mkdirSync(destination,{mode:0o700});const file=path.join(destination,'selection.json');saveExclusive(file,selection);
  const config={...parent,selections:[...parent.selections,{file,source_review_id:id}],output_directory:path.join(destination,'source')};
  saveExclusive(path.join(destination,'config.json'),config);
  const result=await require('./prepare-draft-correction-source.cjs').saveDraftCorrectionSource(config);return result.receipt;
}
module.exports={prepare};
if(require.main===module)prepare(...process.argv.slice(2)).then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(e.stack);process.exitCode=1;});
