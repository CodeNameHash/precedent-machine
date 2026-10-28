'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedSearchIndex}=require('../../lib/server/combined-search');
const {savePreparation}=require('./prepare-metsera-combined-search.cjs');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function prepareExistingDealSearch({basis,snapshot,canonical_bytes}){
  const index=createCombinedSearchIndex({...basis,background_source:{snapshot,canonical_bytes}});
  const semantic_review=basis.semantic_review||null;
  const body={schema:'combined-search-preparation/1',basis:{source_account_id:index.source_account_id,
    fact_account_id:index.fact_account_id,event_account_id:index.event_account_id,
    analysis_snapshot_id:basis.fact_account.source_binding.analysis_snapshot_id,
    canonical_sha256:createHash('sha256').update(canonical_bytes).digest('hex')},
    semantic_review_id:semantic_review?.review_id||null,
    reference_limitations_id:index.reference_limitations_id||null,index_id:index.index_id,
    files:{'semantic-review.json':hash(semantic_review),'search-index.json':hash(index)},
    raw_background_search:{state:'AVAILABLE',passage_count:index.background_passages.length},
    provider_calls:0,human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {preparation:{...body,preparation_id:contentId('combined-search-preparation',body)},semantic_review,index};
}
async function main(){
  const [basisFile,sourceDirectory,outputDirectory,...extra]=process.argv.slice(2);
  if(!basisFile||!sourceDirectory||!outputDirectory
    ||extra.length!==0&&(extra.length!==2||extra[0]!=='--snapshot'||!extra[1]||extra[1].startsWith('--')))
    throw Error('EXPECTED_BASIS_SOURCE_OUTPUT_OPTIONAL_SNAPSHOT');
  const basis=JSON.parse(fs.readFileSync(path.resolve(basisFile))),directory=path.resolve(sourceDirectory);
  const snapshot=extra.length?JSON.parse(fs.readFileSync(path.resolve(extra[1]),'utf8'))
    :require('../../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true})
    .getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id);
  const canonical_bytes=require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory}).readCanonicalBytes();
  const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
  const prepared=prepareExistingDealSearch({basis:checked.basis,snapshot,canonical_bytes});
  checked.verify();
  console.log(JSON.stringify({saved:savePreparation(prepared,path.resolve(outputDirectory)),
    index_id:prepared.index.index_id,events:prepared.index.events.length,records:prepared.index.records.length,
    passages:prepared.index.background_passages.length,provider_calls:0}));
}
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={prepareExistingDealSearch};
