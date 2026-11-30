'use strict';

function hydrateReviewSave(workspace, result) {
  if (result.schema_version === 'PRODUCT_REVIEW_WORKSPACE/V1' && result.analysis) return result;
  const state = result.review?.state;
  if (result.schema_version !== 'PRODUCT_REVIEW_UPDATE/V1'
    || !workspace.analysis?.draft_analysis_id
    || state?.draft_analysis_id !== workspace.analysis.draft_analysis_id
    || state.analysis_run_id !== workspace.analysis.analysis_run_id) {
    throw new Error('The review response could not be matched to the loaded agreement');
  }
  return { ...workspace, review: result.review, reference_sources: result.reference_sources };
}

function latestReviewWorkspace(current, incoming) {
  if (current && current.analysis.analysis_run_id === incoming.analysis.analysis_run_id
    && current.review.version > incoming.review.version) return current;
  return incoming;
}

module.exports = { hydrateReviewSave, latestReviewWorkspace };
