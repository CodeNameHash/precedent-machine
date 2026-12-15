#!/usr/bin/env node
// WP5 orchestrator: run mining levels over the live corpus and persist
// findings. Levels (docs/spec/wp/WP5-mining.md):
//   1 feature outliers (MAD)   — weekly
//   2 sequence motifs          — monthly
//   3 phrasing anomalies       — on ingest
//   4 LLM concept discovery    — quarterly (hits the WP3 LLM backend)
//
// Usage:
//   node scripts/mining-run.js                  # levels 1,2,3
//   node scripts/mining-run.js --level 1 --report
//   node scripts/mining-run.js --level all      # 1,2,3,4 (4 calls the LLM)
//   node scripts/mining-run.js --dry-run        # compute + print, write nothing

const fs = require('fs');
const path = require('path');
const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { loadCorpus } = require('../lib/mining/load');
const { computeDealFeatures } = require('../lib/mining/features');
const { assignCohorts } = require('../lib/mining/cohorts');
const { computeLevel1, MIN_STRATUM_N, Z_THRESHOLD } = require('../lib/mining/level1');
const { buildSequence, minePatterns, findAbsences, WINDOW_DAYS, MIN_SUPPORT, ABSENCE_SUPPORT } = require('../lib/mining/motifs');
const { scoreCorpus, MODEL_VERSION, ANOMALY_FRACTION } = require('../lib/mining/phrasing');
const { selectSamples, discoverConcepts } = require('../lib/mining/concepts');
const { buildLevel1Report } = require('../lib/mining/report');
const persist = require('../lib/mining/persist');

function parseArgs(argv) {
  const args = argv.slice(2);
  const levelArg = args.includes('--level') ? args[args.indexOf('--level') + 1] : '1,2,3';
  const levels = levelArg === 'all' ? [1, 2, 3, 4] : levelArg.split(',').map(Number);
  return { levels, dryRun: args.includes('--dry-run'), report: args.includes('--report') };
}

function prepareDeals(ctxs) {
  const cohorts = assignCohorts(ctxs);
  return ctxs.map((ctx) => {
    const { features, citations } = computeDealFeatures(ctx);
    return {
      deal_id: ctx.deal.deal_id,
      target: ctx.deal.target,
      features,
      citations,
      cohorts: cohorts.get(ctx.deal.deal_id),
    };
  });
}

async function runLevel1(client, corpus, { dryRun, report }) {
  const deals = prepareDeals(corpus.ctxs);
  const { strata, outliers } = computeLevel1(deals);
  console.log(`level 1: ${strata.length} strata, ${outliers.length} outlier finding(s)`);
  for (const o of outliers) {
    console.log(
      `  ${o.detail.target} · ${o.feature}=${o.value} vs median ${o.cohort_median} (MAD ${o.cohort_mad}) ` +
        `z=${o.robust_z} [${o.cohort_dimension}=${o.cohort_value}, n=${o.cohort_n}` +
        `${o.sufficient ? '' : ', insufficient_data/advisory'}]`
    );
  }
  if (!dryRun) {
    const runId = await persist.createRun(client, {
      level: 1,
      params: { min_n: MIN_STRATUM_N, z_threshold: Z_THRESHOLD },
      corpusDealCount: corpus.ctxs.length,
      extractorVersions: corpus.extractorVersions,
    });
    await persist.insertFindings(client, runId, 1, [...strata, ...outliers]);
    await persist.finishRun(client, runId);
    console.log(`  persisted run ${runId}`);
  }
  if (report) {
    const md = buildLevel1Report({
      strata,
      outliers,
      corpusDealCount: corpus.ctxs.length,
      generatedAt: new Date().toISOString(),
      minN: MIN_STRATUM_N,
      zThreshold: Z_THRESHOLD,
    });
    const dir = path.join(__dirname, '..', 'docs', 'reports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'mining-level1-outliers.md');
    fs.writeFileSync(file, md);
    console.log(`  report written: ${file}`);
  }
}

async function runLevel2(client, corpus, { dryRun }) {
  const deals = corpus.ctxs.map((ctx) => ({
    deal_id: ctx.deal.deal_id,
    target: ctx.deal.target,
    sequence: buildSequence(ctx.events),
  }));
  const patterns = minePatterns(deals);
  const absences = findAbsences(patterns, deals);
  console.log(`level 2: ${patterns.length} motif(s) ≥ ${MIN_SUPPORT} support, ${absences.length} absence(s)`);
  for (const p of patterns.slice(0, 15)) {
    console.log(`  [${(p.support * 100).toFixed(0)}%] ${p.pattern.join(' → ')}`);
  }
  for (const a of absences) {
    console.log(`  absent in ${a.target}: ${a.pattern.join(' → ')} (support ${(a.support * 100).toFixed(0)}%)`);
  }
  if (!dryRun) {
    const runId = await persist.createRun(client, {
      level: 2,
      params: { window_days: WINDOW_DAYS, min_support: MIN_SUPPORT, absence_support: ABSENCE_SUPPORT },
      corpusDealCount: corpus.ctxs.length,
      extractorVersions: corpus.extractorVersions,
    });
    const findings = [
      ...patterns.map((p) => ({
        finding_type: 'motif',
        cohort_dimension: 'all',
        cohort_value: 'all',
        cohort_n: p.total_deals,
        sufficient: p.total_deals >= MIN_STRATUM_N,
        value: p.support,
        detail: { pattern: p.pattern, support_count: p.support_count, deals: p.deals },
      })),
      ...absences.map((a) => ({
        finding_type: 'motif_absence',
        deal_id: a.deal_id,
        cohort_dimension: 'all',
        cohort_value: 'all',
        cohort_n: a.total_deals,
        sufficient: a.total_deals >= MIN_STRATUM_N,
        value: a.support,
        detail: { target: a.target, pattern: a.pattern, support_count: a.support_count },
      })),
    ];
    await persist.insertFindings(client, runId, 2, findings);
    await persist.finishRun(client, runId);
    console.log(`  persisted run ${runId}`);
  }
}

async function runLevel3(client, corpus, { dryRun }) {
  const spans = corpus.allEvents
    .filter((e) => e.verbatim_span)
    .map((e) => ({ id: e.id, text: e.verbatim_span, deal_id: e.deal_id }));
  const { scored, anomalies, model_version } = scoreCorpus(spans);
  const targetById = new Map(corpus.ctxs.map((c) => [c.deal.deal_id, c.deal.target]));
  const dealByEvent = new Map(spans.map((s) => [s.id, s.deal_id]));
  console.log(`level 3: scored ${scored.length} spans (${model_version}), ${anomalies.length} anomaly(ies)`);
  for (const a of [...anomalies].sort((x, y) => y.perplexity - x.perplexity)) {
    const target = targetById.get(dealByEvent.get(a.id)) || '?';
    console.log(`  [ppl ${a.perplexity}] ${target}: "${a.text.replace(/\s+/g, ' ').slice(0, 120)}..."`);
  }
  if (!dryRun) {
    const runId = await persist.createRun(client, {
      level: 3,
      params: { model_version, anomaly_fraction: ANOMALY_FRACTION },
      corpusDealCount: corpus.ctxs.length,
      extractorVersions: corpus.extractorVersions,
    });
    await persist.upsertPhrasingStats(client, runId, model_version, scored);
    const eventById = new Map(corpus.allEvents.map((e) => [e.id, e]));
    await persist.insertFindings(
      client,
      runId,
      3,
      anomalies.map((a) => {
        const e = eventById.get(a.id);
        return {
          finding_type: 'phrasing_anomaly',
          deal_id: e.deal_id,
          cohort_dimension: 'all',
          cohort_value: 'all',
          cohort_n: corpus.ctxs.length,
          sufficient: corpus.ctxs.length >= MIN_STRATUM_N,
          value: a.perplexity,
          detail: {
            target: targetById.get(e.deal_id),
            excerpt: a.text.slice(0, 300),
            token_count: a.token_count,
            citations: [
              {
                event_id: e.id,
                filing_version_id: e.filing_version_id,
                char_start: e.char_start,
                char_end: e.char_end,
              },
            ],
          },
        };
      })
    );
    await persist.finishRun(client, runId);
    console.log(`  persisted run ${runId}`);
  }
}

async function runLevel4(client, corpus, { dryRun }) {
  const { createLlmBackend } = require('../lib/extract/llm');
  const { loadRulePack } = require('../lib/rules/loader');
  const spans = corpus.allEvents
    .filter((e) => e.verbatim_span)
    .map((e) => ({ id: e.id, text: e.verbatim_span }));
  const { scored } = scoreCorpus(spans);
  const samples = selectSamples({
    scoredSpans: scored,
    events: corpus.allEvents,
    storylineEventIds: corpus.storylineEventIds,
  });
  const knownEventTypes = [...new Set(corpus.allEvents.map((e) => e.event_type))].sort();
  const knownRules = loadRulePack().map((r) => r.name);
  const backend = createLlmBackend();
  console.log(`level 4: ${samples.length} samples -> ${backend.name} (${backend.model})`);
  const candidates = await discoverConcepts({ backend, samples, knownEventTypes, knownRules });
  console.log(`level 4: ${candidates.length} concept candidate(s)`);
  for (const c of candidates) {
    console.log(`  [${c.kind}] ${c.name}: ${c.description.slice(0, 100)}`);
  }
  if (!dryRun) {
    const runId = await persist.createRun(client, {
      level: 4,
      params: { backend: backend.name, model: backend.model, sample_count: samples.length },
      corpusDealCount: corpus.ctxs.length,
      extractorVersions: corpus.extractorVersions,
    });
    await persist.insertConceptCandidates(client, runId, candidates);
    await persist.finishRun(client, runId);
    console.log(`  persisted run ${runId} (candidates pending human review)`);
  }
}

async function main() {
  const { levels, dryRun, report } = parseArgs(process.argv);
  const client = await connectPg();
  try {
    const corpus = await loadCorpus(client);
    console.log(
      `corpus: ${corpus.ctxs.length} deals, ${corpus.allEvents.length} events, ` +
        `extractors: ${corpus.extractorVersions.join(', ')}`
    );
    if (levels.includes(1)) await runLevel1(client, corpus, { dryRun, report });
    if (levels.includes(2)) await runLevel2(client, corpus, { dryRun });
    if (levels.includes(3)) await runLevel3(client, corpus, { dryRun });
    if (levels.includes(4)) await runLevel4(client, corpus, { dryRun });
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
