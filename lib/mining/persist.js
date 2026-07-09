// WP5 persistence: mining_runs / mining_findings / phrasing_stats /
// concept_candidates. Findings are append-only per run; readers use
// latestRunId(level) — WP8/9/10 should query through these helpers.

async function createRun(client, { level, params, corpusDealCount, extractorVersions }) {
  const res = await client.query(
    `insert into mining_runs (level, params, corpus_deal_count, extractor_versions)
     values ($1, $2, $3, $4) returning id`,
    [level, JSON.stringify(params || {}), corpusDealCount, extractorVersions || null]
  );
  return res.rows[0].id;
}

async function finishRun(client, runId) {
  await client.query(`update mining_runs set finished_at = now() where id = $1`, [runId]);
}

async function latestRunId(client, level) {
  const res = await client.query(
    `select id from mining_runs where level = $1 and finished_at is not null
     order by finished_at desc limit 1`,
    [level]
  );
  return res.rows.length ? res.rows[0].id : null;
}

async function insertFindings(client, runId, level, findings) {
  for (const f of findings) {
    await client.query(
      `insert into mining_findings
         (run_id, level, finding_type, deal_id, cohort_dimension, cohort_value,
          cohort_n, sufficient, feature, value, cohort_median, cohort_mad, robust_z, detail)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        runId,
        level,
        f.finding_type,
        f.deal_id || null,
        f.cohort_dimension || null,
        f.cohort_value != null ? String(f.cohort_value) : null,
        f.cohort_n ?? null,
        Boolean(f.sufficient),
        f.feature || null,
        f.value ?? null,
        f.cohort_median ?? null,
        f.cohort_mad ?? null,
        f.robust_z ?? null,
        JSON.stringify(f.detail || {}),
      ]
    );
  }
}

async function upsertPhrasingStats(client, runId, modelVersion, scored) {
  for (const s of scored) {
    await client.query(
      `insert into phrasing_stats (event_id, run_id, model_version, token_count,
         logprob_per_token, perplexity, is_anomaly, updated_at)
       values ($1,$2,$3,$4,$5,$6,$7, now())
       on conflict (event_id) do update set
         run_id = excluded.run_id, model_version = excluded.model_version,
         token_count = excluded.token_count, logprob_per_token = excluded.logprob_per_token,
         perplexity = excluded.perplexity, is_anomaly = excluded.is_anomaly,
         updated_at = now()`,
      [s.id, runId, modelVersion, s.token_count, s.logprob_per_token, s.perplexity, s.is_anomaly]
    );
  }
}

async function insertConceptCandidates(client, runId, candidates) {
  for (const c of candidates) {
    await client.query(
      `insert into concept_candidates (run_id, source, kind, name, description, sample_event_ids, raw)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [runId, c.source, c.kind, c.name, c.description || null, c.sample_event_ids || [], JSON.stringify(c.raw || {})]
    );
  }
}

module.exports = {
  createRun,
  finishRun,
  latestRunId,
  insertFindings,
  upsertPhrasingStats,
  insertConceptCandidates,
};
