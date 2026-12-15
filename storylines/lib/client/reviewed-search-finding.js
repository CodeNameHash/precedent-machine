'use strict';
const {loadOrdinaryReviewedRelease}=require('./ordinary-analysis-client');
const {projectScopedDealOverview}=require('../storylines/scoped-deal-overview');
// dealsBase: the research release links to /research/storylines/deals.
async function loadReviewedSearchFinding({scope,fetcher,dealsBase='/storylines/deals'}){
  const locator=scope?.result_locator;
  if(scope?.lane!=='REVIEWED'||!locator||typeof locator.transaction_id!=='string')throw Error('REVIEWED_SEARCH_SCOPE_INVALID');
  const body=await loadOrdinaryReviewedRelease({jobId:locator.ordinary_analysis_job_id,storylineReleaseId:locator.storyline_release_id,fetcher});
  if(body.result.transaction_id!==locator.transaction_id)throw Error('REVIEWED_SEARCH_SCOPE_CHANGED');
  const overview=projectScopedDealOverview(body.result);
  const findings=(overview.negative_disclosures||[]).filter(row=>row.claim.claim_id==='exclusivity.arrangement_disclosed_in_background');
  if(findings.length>1)throw Error('REVIEWED_SEARCH_FINDING_AMBIGUOUS');
  return {state:findings.length?'SAVED_FINDING':'NO_SAVED_FINDING',finding:findings[0]||null,
    scope_key:scope.scope_key,transaction_id:overview.transaction_id,storyline_release_id:overview.storyline_release_id,
    href:dealsBase+'/'+encodeURIComponent(overview.transaction_id)+'?'+new URLSearchParams({
      job_id:locator.ordinary_analysis_job_id,storyline_release_id:overview.storyline_release_id})};
}
module.exports={loadReviewedSearchFinding};
