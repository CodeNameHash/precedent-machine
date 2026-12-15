// WP5 Level 1 outlier report (MVP gate 6). Pure markdown builder — the
// runner writes it to docs/reports/. Every outlier row cites its cohort and
// the median/MAD it deviated from; every stratum shows n and its
// sufficient / insufficient_data label.

function fmt(v) {
  if (v == null) return '—';
  const n = Number(v);
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function buildLevel1Report({ strata, outliers, corpusDealCount, generatedAt, minN, zThreshold }) {
  const lines = [];
  lines.push('# Mining Level 1 — feature outlier report');
  lines.push('');
  lines.push(`Generated: ${generatedAt} · corpus: ${corpusDealCount} deals · ` +
    `outlier rule: |value − median| / MAD > ${zThreshold} within cohort · ` +
    `stratum gate: n ≥ ${minN} else \`insufficient_data\` (never pooled).`);
  lines.push('');

  lines.push('## Cohort strata');
  lines.push('');
  lines.push('| Dimension | Stratum | n | Status |');
  lines.push('|---|---|---:|---|');
  const ordered = [...strata].sort(
    (a, b) =>
      a.cohort_dimension.localeCompare(b.cohort_dimension) ||
      String(a.cohort_value).localeCompare(String(b.cohort_value))
  );
  for (const s of ordered) {
    const status = s.sufficient
      ? 'ok'
      : s.detail && s.detail.advisory_outliers_computed
        ? '`insufficient_data` (advisory outliers computed, corpus-wide)'
        : '`insufficient_data`';
    lines.push(`| ${s.cohort_dimension} | ${s.cohort_value} | ${s.cohort_n} | ${status} |`);
  }
  lines.push('');

  lines.push('## Outliers');
  lines.push('');
  if (!outliers.length) {
    lines.push('No outliers under the gate. All strata below minimum n produce no findings.');
  } else {
    lines.push('| Deal | Feature | Value | Cohort (dimension=stratum, n) | Median | MAD | robust z | Label |');
    lines.push('|---|---|---:|---|---:|---:|---:|---|');
    for (const o of [...outliers].sort((a, b) => b.robust_z - a.robust_z)) {
      const label = o.sufficient ? 'outlier' : 'advisory (insufficient_data, n < 20)';
      lines.push(
        `| ${o.detail.target} | ${o.feature} | ${fmt(o.value)} | ` +
          `${o.cohort_dimension}=${o.cohort_value}, n=${o.cohort_n} | ${fmt(o.cohort_median)} | ` +
          `${fmt(o.cohort_mad)} | ${fmt(o.robust_z)} | ${label} |`
      );
    }
    lines.push('');
    lines.push('### Citations');
    lines.push('');
    for (const o of [...outliers].sort((a, b) => b.robust_z - a.robust_z)) {
      const cites = (o.detail.citations || []).map((c) => c.event_id).join(', ') || 'none recorded';
      lines.push(`- ${o.detail.target} · ${o.feature}: event(s) ${cites}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = { buildLevel1Report };
