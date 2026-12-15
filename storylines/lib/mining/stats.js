// WP5 Level 1 statistics. Spec formula (docs/spec/wp/WP5-mining.md):
// outlier iff |value - median| / MAD > 3.5, median/MAD computed within the
// deal's cohort. When MAD is 0 (common on small strata where >half the
// values tie) we fall back to the scaled mean absolute deviation
// (1.253314 * meanAD), the standard modified-z-score fallback; if that is
// also 0 every value equals the median and nothing is an outlier.

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function mad(values, med = median(values)) {
  if (!values.length) return null;
  return median(values.map((v) => Math.abs(v - med)));
}

function meanAbsDeviation(values, med = median(values)) {
  if (!values.length) return null;
  return values.reduce((acc, v) => acc + Math.abs(v - med), 0) / values.length;
}

/**
 * Robust z per the spec formula. Returns null when the stratum has no
 * dispersion at all (every value identical) — the caller records the row
 * without flagging it.
 */
function robustZ(value, med, madValue, meanAd) {
  const scale = madValue > 0 ? madValue : meanAd > 0 ? 1.253314 * meanAd : 0;
  if (scale === 0) return null;
  return Math.abs(value - med) / scale;
}

/** Summarise one feature within one cohort stratum. */
function summarize(values) {
  const med = median(values);
  const madValue = mad(values, med);
  const meanAd = meanAbsDeviation(values, med);
  return { n: values.length, median: med, mad: madValue, meanAd };
}

/** Tercile cut points (33.3 / 66.7 percentiles, nearest-rank). */
function tercileCuts(values) {
  if (values.length < 3) return null;
  const s = [...values].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
  return { t1: at(1 / 3), t2: at(2 / 3) };
}

function assignTercile(value, cuts) {
  if (value == null || !cuts) return 'unknown';
  if (value <= cuts.t1) return 'bottom';
  if (value <= cuts.t2) return 'middle';
  return 'top';
}

module.exports = { median, mad, meanAbsDeviation, robustZ, summarize, tercileCuts, assignTercile };
