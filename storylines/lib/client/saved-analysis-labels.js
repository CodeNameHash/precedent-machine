'use strict';

const LABELS = Object.freeze([
  Object.freeze({ job_id: 'ordinary-analysis-job:db2102f292ac8d710881d67cec39d87c6dca35ad17287b87a724a11b4be1d6e3',
    selection_key: 'kcs-cp-2021-evaluation-first-pass-v1',
    label: 'Kansas City Southern / Canadian Pacific (2021)' }),
  Object.freeze({ job_id: 'ordinary-analysis-job:fdc749d1aff9a5a517edb89d8eabf6bd9ea08d1019a9d56ce9b9d7c298c22bdf',
    selection_key: 'qts-blackstone-2021-proxy-evaluation-first-pass-v1',
    label: 'QTS / Blackstone (2021), proxy only' }),
  Object.freeze({ job_id: 'ordinary-analysis-job:509224edcea6bf3b02b6b537c0a772a72a2d05bc080f6b9de0f7e1bc0fef06c1',
    selection_key: 'inphi-marvell-2020-evaluation-first-pass-v1',
    label: 'Inphi / Marvell (2020)' })
]);

function savedAnalysisLabel(job) {
  return LABELS.find(row => row.job_id === job?.ordinary_analysis_job_id
    && row.selection_key === job?.selection_key)?.label || null;
}

module.exports = { savedAnalysisLabel };
