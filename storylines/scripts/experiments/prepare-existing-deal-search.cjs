'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedSearchIndex}=require('../../lib/server/combined-search');
const {savePreparation}=require('./prepare-metsera-combined-search.cjs');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function prepareExistingDealSearch({basis,snapshot,canonical_bytes,grouping_coverage=null}){
  if(basis.undated_price_correction)require('../../lib/server/cougar-undated-price-correction').verifyAppliedCorrection(basis,grouping_coverage);
  if(basis.reviewed_grouping_binding&&!grouping_coverage)throw Error('GROUPING_SEARCH_COVERAGE_REQUIRED');
  const index=createCombinedSearchIndex({...basis,grouping_coverage,background_source:{snapshot,canonical_bytes}});
  const semantic_review=basis.semantic_review||null;
  const sourceCollection=basis.fact_account.source_binding.source_collection;
  if(sourceCollection)require('../../lib/server/combined-source-collection').readSourceSnapshots({
    binding:basis.fact_account.source_binding,snapshot,canonical_bytes});
  const body={schema:'combined-search-preparation/1',basis:{source_account_id:index.source_account_id,
    fact_account_id:index.fact_account_id,event_account_id:index.event_account_id,
    analysis_snapshot_id:basis.fact_account.source_binding.analysis_snapshot_id,
    canonical_sha256:sourceCollection?basis.fact_account.source_binding.canonical_sha256
      :createHash('sha256').update(canonical_bytes).digest('hex'),
    ...(sourceCollection?{source_collection:sourceCollection.sources.map(row=>({document_id:row.document_id,
      analysis_snapshot_id:row.analysis_snapshot_id,canonical_sha256:row.canonical_sha256}))}:{})},
    semantic_review_id:semantic_review?.review_id||null,
    reference_limitations_id:index.reference_limitations_id||null,index_id:index.index_id,
    files:{'semantic-review.json':hash(semantic_review),'search-index.json':hash(index)},
    raw_background_search:{state:'AVAILABLE',passage_count:index.background_passages.length},
    provider_calls:0,human_review_state:'NOT_REVIEWED',fact_acceptance:false};
  return {preparation:{...body,preparation_id:contentId('combined-search-preparation',body)},semantic_review,index};
}
async function main(){
  const [basisFile,sourceDirectory,outputDirectory,...extra]=process.argv.slice(2);
  const options={};
  if(extra.length%2)throw Error('EXPECTED_PAIRED_SEARCH_OPTIONS');
  for(let i=0;i<extra.length;i+=2){
    if(!['--snapshot','--coverage','--joined-config'].includes(extra[i])||options[extra[i]]||!extra[i+1]||extra[i+1].startsWith('--'))throw Error('INVALID_SEARCH_OPTION');
    options[extra[i]]=extra[i+1];
  }
  if(!basisFile||!sourceDirectory||!outputDirectory)throw Error('EXPECTED_BASIS_SOURCE_OUTPUT_OPTIONAL_SNAPSHOT_COVERAGE');
  const basis=JSON.parse(fs.readFileSync(path.resolve(basisFile))),directory=path.resolve(sourceDirectory);
  if(options['--snapshot']&&options['--joined-config'])throw Error('CONFLICTING_SOURCE_SELECTION');
  const joined=options['--joined-config']?await require('./prepare-existing-deal-reading.cjs').loadGroupingInputs(
    JSON.parse(fs.readFileSync(path.resolve(options['--joined-config'])))):null;
  if(joined&&JSON.stringify(joined.loaded.basis.fact_account)!==JSON.stringify(basis.fact_account))throw Error('JOINED_SEARCH_FACTS_CHANGED');
  const snapshot=joined?.loaded.basis.snapshot||(options['--snapshot']?JSON.parse(fs.readFileSync(path.resolve(options['--snapshot']),'utf8'))
    :require('../../lib/storylines/phase1a-store').createFilePhase1AStore({directory:path.join(directory,'analysis'),readOnly:true})
    .getSnapshot(basis.fact_account.source_binding.analysis_snapshot_id));
  const canonical_bytes=joined?.canonical_bytes||require('../../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory}).readCanonicalBytes();
  const checked=await require('./load-reviewed-correction-context.cjs').loadReviewedCorrectionContext(basis);
  const grouping_coverage=options['--coverage']?JSON.parse(fs.readFileSync(path.resolve(options['--coverage']))):null;
  const prepared=prepareExistingDealSearch({basis:checked.basis,snapshot,canonical_bytes,grouping_coverage});
  checked.verify();
  console.log(JSON.stringify({saved:savePreparation(prepared,path.resolve(outputDirectory)),
    index_id:prepared.index.index_id,events:prepared.index.events.length,records:prepared.index.records.length,
    passages:prepared.index.background_passages.length,provider_calls:0}));
}
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={prepareExistingDealSearch};
