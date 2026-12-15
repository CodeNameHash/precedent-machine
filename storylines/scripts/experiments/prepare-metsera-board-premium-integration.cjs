'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const root=path.resolve(__dirname,'../..'),destination='.extract-runs/metsera-board-premiums-20261018';
const read=file=>JSON.parse(fs.readFileSync(path.join(root,file))),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
function write(file,value){const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value)+'\n'),name=path.join(root,file);
  fs.mkdirSync(path.dirname(name),{recursive:true});try{fs.writeFileSync(name,bytes,{flag:'wx',mode:0o600});}
  catch(error){if(error.code!=='EEXIST'||!fs.readFileSync(name).equals(bytes))throw error;}}
async function prepare(){
  const candidate=require('./prepare-metsera-board-premium-successor.cjs').save();
  const oldBinding=read('server-data/metsera-board-clarity-search-binding.json');
  const searchDirectory=path.join(root,'.extract-runs/combined-product-metsera-20260913/combined-search-versions');
  const S=require('./prepare-metsera-combined-search.cjs');
  const parent=S.loadSavedPreparation({directory:searchDirectory,preparation_id:oldBinding.preparation_id});
  assert.equal(parent.index.index_id,candidate.verification.search_index_id);
  const body={...omit(parent.preparation,['preparation_id']),reading_revision:candidate.reading.revision};
  const prepared={...parent,preparation:{...body,preparation_id:contentId('metsera-combined-search-preparation',body)}};
  S.savePreparation(prepared,searchDirectory);
  const binding={...oldBinding,registration_id:candidate.registration.registration_id,
    reading_revision:candidate.reading.revision,preparation_id:prepared.preparation.preparation_id};
  const answer_input=require('./prepare-current-metsera-meaning-answer.cjs').loadCheckedInputs({directory:root});
  const view=reading=>({sourceMode:'shared',revision:reading.revision,draft:reading.draft,
    factAccountId:parent.index.fact_account_id,sourceAccountId:parent.index.source_account_id,eventAccountId:parent.index.event_account_id});
  const catalogue=read('server-data/metsera-board-clarity-checked-search-questions.json');
  const supplement=read('server-data/metsera-board-clarity-checked-search-supplements.json');
  const reuse=require('../../lib/server/checked-search-review-rebind').prepareCheckedSearchReviewReuse({
    parent_index:parent.index,current_index:prepared.index,
    parent_preview:view(read('.extract-runs/metsera-board-clarity-final-20261018/reading.json')),preview:view(candidate.reading),
    answer_input,catalogue,supplement});
  assert.deepEqual(reuse.catalogue,catalogue);assert.deepEqual(reuse.supplement,supplement);
  const {buildCompiledRegisteredReadingPackage,loadCompiledRegisteredReadingResolver}=require('../../lib/server/compiled-registered-reading');
  const R=require('../../lib/server/registered-combined-reading-runtime');
  const {value,bytes}=await buildCompiledRegisteredReadingPackage({directory:root,registration:candidate.registration,
    sourceDirectory:R.SOURCE_DIRECTORY,previewDirectory:destination+'/previews'});
  const compiled={path:'.extract-runs/compiled-private-readers-20261018/metsera-board-premiums.json',sha256:sha(bytes)};
  write(compiled.path,bytes);
  const resolver=loadCompiledRegisteredReadingResolver({directory:root,registration:candidate.registration,compiled});
  const resolved=await resolver.resolvePreview(R.selectionOf(candidate.registration));
  require('../../lib/server/registered-combined-reading-search').validatePrepared(prepared,resolved.binding,binding);
  const searchPrefix='.extract-runs/combined-product-metsera-20260913/combined-search-versions/'+prepared.preparation.preparation_id.split(':')[1];
  write('server-data/metsera-board-premiums-search-binding.json',binding);
  const files=[compiled.path,...value.inputs.map(row=>row.path),...Object.keys(answer_input.input_files_sha256),
    ...['preparation.json','search-index.json','semantic-review.json'].map(name=>searchPrefix+'/'+name),
    'server-data/metsera-board-premiums-search-binding.json','server-data/metsera-board-clarity-checked-search-questions.json',
    'server-data/metsera-board-clarity-checked-search-supplements.json'];
  const trace=[...new Set(files)].sort().map(file=>({path:file,bytes:fs.statSync(path.join(root,file)).size,
    sha256:sha(fs.readFileSync(path.join(root,file)))}));
  const receipt={schema:'metsera-board-premium-integration/1',registration:candidate.registration,compiled,search_binding:binding,
    checked_review_reuse:reuse.receipt,event_count:value.event_details.length,source_count:value.sources.length,
    provider_calls:0,default_selection_changed:false,deployed:false};
  write(destination+'/integration.json',receipt);write(destination+'/input-trace-allowlist.json',trace);
  return receipt;
}
module.exports={prepare};
if(require.main===module)prepare().then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error);process.exitCode=1;});
