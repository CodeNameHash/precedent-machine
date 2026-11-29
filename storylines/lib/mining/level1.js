// WP5 Level 1 — feature outliers via MAD, stratified by cohort.
// Pure compute over prepared deal rows; persistence lives in persist.js.
//
// Gate 6 (PLAN.md MVP): every stratum either has n >= MIN_STRATUM_N deals or
// its rows are labeled insufficient_data (sufficient=false). We never pool
// small strata. The corpus-wide 'all' pseudo-dimension additionally emits
// *advisory* outliers when the whole corpus is still below MIN_STRATUM_N —
// labeled sufficient=false + detail.advisory=true, so the seed corpus yields
// real findings without fudging the gate.

const { summarize, robustZ } = require('./stats');
const { FEATURE_NAMES } = require('./features');
const { DIMENSIONS } = require('./cohorts');

const MIN_STRATUM_N = 20;
const Z_THRESHOLD = 3.5;

/**
 * @param {Array<{deal_id: string, target: string, features: Object, citations: Object, cohorts: Object}>} deals
 * @returns {{strata: Array<Object>, outliers: Array<Object>}} finding rows ready to persist.
 */
function computeLevel1(deals, opts = {}) {
  const minN = opts.minN ?? MIN_STRATUM_N;
  const zThreshold = opts.zThreshold ?? Z_THRESHOLD;
  const advisoryAll = opts.advisoryAll ?? true;

  const strata = [];
  const outliers = [];

  for (const dimension of ['all', ...DIMENSIONS]) {
    const groups = new Map();
    for (const deal of deals) {
      const key = dimension === 'all' ? 'all' : String(deal.cohorts[dimension]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(deal);
    }

    for (const [stratum, members] of groups) {
      const n = members.length;
      const sufficient = n >= minN;
      const advisory = !sufficient && dimension === 'all' && advisoryAll;
      const featureStats = {};

      for (const feature of FEATURE_NAMES) {
        const rows = members
          .map((deal) => ({ deal, value: deal.features[feature] }))
          .filter((r) => r.value != null && Number.isFinite(Number(r.value)))
          .map((r) => ({ deal: r.deal, value: Number(r.value) }));
        const stats = summarize(rows.map((r) => r.value));
        featureStats[feature] = { n_values: stats.n, median: stats.median, mad: stats.mad };

        if (!sufficient && !advisory) continue; // insufficient_data: no outlier computation
        for (const { deal, value } of rows) {
          const z = robustZ(value, stats.median, stats.mad, stats.meanAd);
          if (z != null && z > zThreshold) {
            outliers.push({
              finding_type: 'feature_outlier',
              deal_id: deal.deal_id,
              cohort_dimension: dimension,
              cohort_value: stratum,
              cohort_n: n,
              sufficient,
              feature,
              value,
              cohort_median: stats.median,
              cohort_mad: stats.mad,
              robust_z: Number(z.toFixed(3)),
              detail: {
                target: deal.target,
                advisory,
                threshold: zThreshold,
                n_feature_values: stats.n,
                citations: (deal.citations[feature] || []).map((event_id) => ({ event_id })),
              },
            });
          }
        }
      }

      strata.push({
        finding_type: 'stratum_summary',
        cohort_dimension: dimension,
        cohort_value: stratum,
        cohort_n: n,
        sufficient,
        detail: {
          status: sufficient ? 'ok' : 'insufficient_data',
          advisory_outliers_computed: advisory,
          min_n: minN,
          deals: members.map((d) => d.target),
          feature_stats: featureStats,
        },
      });
    }
  }

  return { strata, outliers };
}

module.exports = { computeLevel1, MIN_STRATUM_N, Z_THRESHOLD };
