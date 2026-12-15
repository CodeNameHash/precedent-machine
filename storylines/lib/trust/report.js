// WP-V5-014 (step 12) — the trust report (II.8).
//
// "Trust report endpoint (/api/trust/report?deal_id=, PM pattern adapted — not
// blindly imported): pure read, no LLM. Per deal: % quotes verified (+ failing
// list with stale-source-vs-hallucination triage); coverage with a DS-native
// denominator …; schema conformance counts; open-world + flagged +
// chain-exception counts (surfaced never buried); the untyped remainder."
//
// This module is a FUNCTION, not a server: buildTrustReport(client, opts) does
// the whole assembly from live lineage tables. WP-V5-018c wires it to a route;
// scripts/trust-report.js prints it as JSON. Nothing here reads process.env and
// nothing here writes.
//
// COVERAGE DENOMINATOR, stated honestly. II.8 asks for "merged action/mention
// spans ÷ chars of event_paragraph + context paragraphs". The paragraph
// substrate does not exist as a table in this database, and actions carry no
// context window (context_start/context_end are null corpus-wide). Rather than
// invent a denominator, the report publishes TWO honest ones and names both:
//   examined_pct — merged action spans ÷ the span of the narrated region the
//     extractor actually worked over (min char_start .. max char_end per
//     filing_version), i.e. "of what we examined, how much did we capture"
//   raw_pct      — merged action spans ÷ filing_versions.char_count, i.e. "of
//     the whole filing" (the PM rawPct analogue; low by construction because a
//     Background section is a small part of a proxy)
// The paragraph-level denominator is reported as unavailable with a typed
// reason, never approximated silently.

'use strict';

const TRUST_REPORT_VERSION = 'trust-report-v1.0.0';

// II.8 write-time quote discipline: quotes < 12 chars are marked unjudgeable,
// not counted verified.
const UNJUDGEABLE_QUOTE_CHARS = 12;

// The lineage tables that carry produced_by_run_id and a revision history.
const LINEAGE_TABLES = ['actions', 'positions', 'postures', 'action_links', 'tracks'];

/** Merge [start, end) intervals and total their length. */
function mergedLength(spans) {
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let curStart = null;
  let curEnd = null;
  for (const [s, e] of sorted) {
    if (curEnd === null || s > curEnd) {
      if (curEnd !== null) total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    } else if (e > curEnd) {
      curEnd = e;
    }
  }
  if (curEnd !== null) total += curEnd - curStart;
  return total;
}

function pct(num, den) {
  if (!den) return null;
  return Math.round((num / den) * 1e6) / 1e6;
}

/**
 * Assemble the trust report.
 *
 * @param {object} client SupabaseRest-like ({selectAll, count})
 * @param {{deal_id?: string|null}} [opts]
 * @returns {Promise<object>} the report (pure data; JSON-serializable)
 */
async function buildTrustReport(client, opts = {}) {
  const dealFilter = opts.deal_id ? `&deal_id=eq.${encodeURIComponent(opts.deal_id)}` : '';

  /* ------------------------------ the read set ---------------------------- */
  const deals = await client.selectAll(
    'deals_local',
    `select=deal_id,pm_target,pm_acquirer${opts.deal_id ? `&deal_id=eq.${encodeURIComponent(opts.deal_id)}` : ''}&order=deal_id`
  );
  const dealIdSet = new Set(deals.map((d) => d.deal_id));

  const actions = await client.selectAll(
    'actions',
    `superseded_by_id=is.null&superseded_at=is.null${dealFilter}` +
      `&select=id,deal_id,action_type,filing_version_id,char_start,char_end,verbatim_span,guard_passed,` +
      `unverified_reason,extractor_version,row_version,produced_by_run_id,date_kind&order=id`
  );
  const events = await client.selectAll(
    'events',
    `select=id,deal_id,produced_by_run_id,chain_exception${dealFilter}&order=id`
  );
  const runs = await client.selectAll(
    'pipeline_runs',
    'select=run_id,stage,deal_id,status,code_version,git_ref,started_at,finished_at,notes,output_counts&order=started_at'
  );
  const revisions = await client.selectAll(
    'l2_revisions',
    'select=id,table_name,row_id,row_version,produced_by_run_id,cause,deal_id:row->>deal_id,' +
      'action_id:row->>action_id,from_action_id:row->>from_action_id&order=id'
  );
  const filingVersions = await client.selectAll(
    'filing_versions',
    'select=id,content_hash,char_count,normalized_text_hash,normalizer_version&order=id'
  );
  const releases = await client.selectAll(
    'releases',
    'select=release_id,created_at,publish_run_ids,vocab_version_id,extractor_versions,deal_watermarks&order=created_at.desc'
  );
  const comparability = await client.selectAll('comparability', `select=deal_id,stat_family,status,reason${dealFilter}&order=deal_id`);
  const openWorld = await client.selectAll('open_world_candidates', 'select=action_id,triage&order=action_id');

  const runById = new Map(runs.map((r) => [String(r.run_id), r]));
  const fvById = new Map(filingVersions.map((f) => [String(f.id), f]));

  // action_participants / action_links revisions carry no deal_id of their
  // own; they resolve through their action. Without this, over half the
  // revision ledger reads as unattributed and every watermark comparison lies.
  const dealOfAction = new Map(actions.map((a) => [String(a.id), a.deal_id]));
  for (const r of revisions) {
    if (r.deal_id || r.table_name === 'deals_local') continue;
    const ref = r.action_id || r.from_action_id;
    if (ref && dealOfAction.has(String(ref))) r.deal_id = dealOfAction.get(String(ref));
  }

  /* ------------------------- receipts / the run DAG ----------------------- */
  const byStage = {};
  for (const r of runs) {
    const s = (byStage[r.stage] = byStage[r.stage] || { total: 0, ok: 0, begun: 0, failed: 0, partial: 0, backfilled: 0 });
    s.total += 1;
    s[r.status] = (s[r.status] || 0) + 1;
    if (r.notes === 'backfilled-lineage') s.backfilled += 1;
  }
  const openReceipts = runs
    .filter((r) => r.status !== 'ok')
    .map((r) => ({ run_id: r.run_id, stage: r.stage, status: r.status, started_at: r.started_at, notes: r.notes }));

  /* ---------------------------- orphan checks ----------------------------- */
  const orphans = {
    actions_without_run: actions.filter((a) => !a.produced_by_run_id).map((a) => String(a.id)),
    actions_with_dangling_run: actions
      .filter((a) => a.produced_by_run_id && !runById.has(String(a.produced_by_run_id)))
      .map((a) => String(a.id)),
    actions_with_unfinished_run: actions
      .filter((a) => {
        const r = runById.get(String(a.produced_by_run_id));
        return r && r.status !== 'ok';
      })
      .map((a) => String(a.id)),
    actions_without_filing_version: actions.filter((a) => !a.filing_version_id).map((a) => String(a.id)),
    actions_with_unknown_filing_version: actions
      .filter((a) => a.filing_version_id && !fvById.has(String(a.filing_version_id)))
      .map((a) => String(a.id)),
    revisions_with_dangling_run: revisions
      .filter((r) => !runById.has(String(r.produced_by_run_id)))
      .map((r) => Number(r.id)),
    mentions_without_run: events.filter((e) => !e.produced_by_run_id && !e.chain_exception).map((e) => String(e.id)),
  };
  const orphanCounts = Object.fromEntries(Object.entries(orphans).map(([k, v]) => [k, v.length]));
  const chainIntact = Object.values(orphanCounts).every((n) => n === 0);

  /* ---------------- revision law: one revision per row_version ------------ */
  const revsByRow = new Map();
  for (const r of revisions) {
    const k = `${r.table_name}:${r.row_id}`;
    if (!revsByRow.has(k)) revsByRow.set(k, []);
    revsByRow.get(k).push(r);
  }
  const revisionLaw = { checked: 0, ok: 0, mismatches: [], duplicate_versions: [] };
  for (const a of actions) {
    const k = `actions:${a.id}`;
    const revs = revsByRow.get(k) || [];
    revisionLaw.checked += 1;
    const versions = revs.map((r) => r.row_version).sort((x, y) => x - y);
    const uniq = new Set(versions);
    if (uniq.size !== versions.length) {
      revisionLaw.duplicate_versions.push({ table: 'actions', row_id: String(a.id), versions });
      continue;
    }
    // Every row_version bump has EXACTLY one explaining revision (II.2):
    // versions must be 1..row_version with no gaps.
    const expected = Array.from({ length: a.row_version }, (_, i) => i + 1);
    if (versions.length === expected.length && versions.every((v, i) => v === expected[i])) revisionLaw.ok += 1;
    else revisionLaw.mismatches.push({ table: 'actions', row_id: String(a.id), row_version: a.row_version, revisions: versions });
  }
  const revisionsByTable = {};
  for (const r of revisions) revisionsByTable[r.table_name] = (revisionsByTable[r.table_name] || 0) + 1;
  const revisionsByCause = {};
  for (const r of revisions) revisionsByCause[r.cause] = (revisionsByCause[r.cause] || 0) + 1;

  /* --------------------------- guard-flag census -------------------------- */
  const guardCensus = {
    actions: actions.length,
    guard_passed: actions.filter((a) => a.guard_passed).length,
    guard_failed: actions.filter((a) => a.guard_passed === false).length,
    unjudgeable_short_quotes: actions.filter((a) => String(a.verbatim_span || '').length < UNJUDGEABLE_QUOTE_CHARS).length,
    open_world_actions: actions.filter((a) => a.action_type === 'open_world').length,
    open_world_candidates_by_triage: {},
    date_unresolved: actions.filter((a) => a.date_kind === 'unresolved').length,
    date_interval: actions.filter((a) => a.date_kind === 'interval').length,
    failing_reasons: {},
  };
  for (const c of openWorld) {
    guardCensus.open_world_candidates_by_triage[c.triage] = (guardCensus.open_world_candidates_by_triage[c.triage] || 0) + 1;
  }
  for (const a of actions) {
    if (a.guard_passed === false) {
      const r = a.unverified_reason || 'unstated';
      guardCensus.failing_reasons[r] = (guardCensus.failing_reasons[r] || 0) + 1;
    }
  }
  // Stale-source vs hallucination triage (II.8): a failing quote whose span is
  // still inside the filing's char range is a STALE SOURCE candidate (offsets
  // drifted); one whose offsets fall outside the stored text cannot be located
  // at all and is graded unlocatable — the two are never merged.
  const failingList = actions
    .filter((a) => a.guard_passed === false)
    .map((a) => {
      const fv = fvById.get(String(a.filing_version_id));
      const withinText = fv && fv.char_count !== null ? a.char_end <= fv.char_count : null;
      return {
        action_id: String(a.id),
        deal_id: a.deal_id,
        action_type: a.action_type,
        unverified_reason: a.unverified_reason || null,
        span_chars: String(a.verbatim_span || '').length,
        triage:
          withinText === null
            ? 'unknown_filing_extent'
            : withinText
              ? 'stale_source_candidate'
              : 'unlocatable_offsets',
      };
    });

  /* ------------------------------- coverage ------------------------------- */
  const byFv = new Map();
  for (const a of actions) {
    const k = String(a.filing_version_id);
    if (!byFv.has(k)) byFv.set(k, []);
    byFv.get(k).push(a);
  }
  const coverageByDeal = new Map();
  for (const [fvId, acts] of byFv) {
    const fv = fvById.get(fvId);
    const spans = acts.map((a) => [a.char_start, a.char_end]);
    const covered = mergedLength(spans);
    const examinedLo = Math.min(...spans.map((s) => s[0]));
    const examinedHi = Math.max(...spans.map((s) => s[1]));
    const examined = examinedHi - examinedLo;
    const raw = fv && fv.char_count ? Number(fv.char_count) : null;
    for (const dealId of new Set(acts.map((a) => a.deal_id))) {
      const e = coverageByDeal.get(dealId) || { covered_chars: 0, examined_chars: 0, filing_chars: 0, filing_versions: 0 };
      e.covered_chars += covered;
      e.examined_chars += examined;
      e.filing_chars += raw || 0;
      e.filing_versions += 1;
      coverageByDeal.set(dealId, e);
    }
  }

  /* --------------------------- release watermarks ------------------------- */
  const maxRevByDeal = new Map();
  for (const r of revisions) {
    const dealId = r.table_name === 'deals_local' ? r.row_id : r.deal_id;
    if (!dealId) continue;
    const id = Number(r.id);
    if (!maxRevByDeal.has(dealId) || id > maxRevByDeal.get(dealId)) maxRevByDeal.set(dealId, id);
  }
  const activeRelease = releases[0] || null;
  const releaseBlock = {
    releases: releases.length,
    active: activeRelease
      ? {
          release_id: activeRelease.release_id,
          created_at: activeRelease.created_at,
          publish_run_ids: activeRelease.publish_run_ids,
          vocab_version_id: activeRelease.vocab_version_id ?? null,
          extractor_versions: activeRelease.extractor_versions || [],
          deals_watermarked: Object.keys(activeRelease.deal_watermarks || {}).length,
        }
      : null,
    watermarks: activeRelease
      ? Object.entries(activeRelease.deal_watermarks || {})
          .sort()
          .map(([dealId, wm]) => ({
            deal_id: dealId,
            watermark: Number(wm),
            max_live_revision: maxRevByDeal.get(dealId) ?? 0,
            // Drift = the resolver moved after publish. Visible, not fatal:
            // II.8 says such changes are invisible until the next release.
            revisions_above_watermark: Math.max(0, (maxRevByDeal.get(dealId) ?? 0) - Number(wm)) > 0,
          }))
      : [],
    deals_missing_watermark: activeRelease
      ? deals.map((d) => d.deal_id).filter((d) => !(d in (activeRelease.deal_watermarks || {})))
      : deals.map((d) => d.deal_id),
  };

  /* ------------------------------- per deal ------------------------------- */
  const compByDeal = new Map();
  for (const c of comparability) {
    if (!compByDeal.has(c.deal_id)) compByDeal.set(c.deal_id, []);
    compByDeal.get(c.deal_id).push(c);
  }
  const perDeal = deals.map((d) => {
    const acts = actions.filter((a) => a.deal_id === d.deal_id);
    const judgeable = acts.filter((a) => String(a.verbatim_span || '').length >= UNJUDGEABLE_QUOTE_CHARS);
    const cov = coverageByDeal.get(d.deal_id) || { covered_chars: 0, examined_chars: 0, filing_chars: 0, filing_versions: 0 };
    const comp = compByDeal.get(d.deal_id) || [];
    const evs = events.filter((e) => e.deal_id === d.deal_id);
    return {
      deal_id: d.deal_id,
      target: d.pm_target ?? null,
      acquirer: d.pm_acquirer ?? null,
      actions: acts.length,
      mentions: evs.length,
      quotes: {
        judgeable: judgeable.length,
        unjudgeable_short: acts.length - judgeable.length,
        verified: judgeable.filter((a) => a.guard_passed).length,
        verified_pct: pct(judgeable.filter((a) => a.guard_passed).length, judgeable.length),
        failing: acts.filter((a) => a.guard_passed === false).length,
      },
      coverage: {
        covered_chars: cov.covered_chars,
        examined_chars: cov.examined_chars,
        filing_chars: cov.filing_chars,
        examined_pct: pct(cov.covered_chars, cov.examined_chars),
        raw_pct: pct(cov.covered_chars, cov.filing_chars),
        paragraph_denominator: {
          available: false,
          reason: 'no_paragraph_substrate_in_database',
          note: 'II.8 names event_paragraph + context paragraphs; neither a paragraphs table nor action context windows exist in this corpus, so no paragraph-level denominator is reported.',
        },
      },
      flags: {
        open_world: acts.filter((a) => a.action_type === 'open_world').length,
        guard_failed: acts.filter((a) => a.guard_passed === false).length,
        chain_exceptions: evs.filter((e) => e.chain_exception).length,
        date_unresolved: acts.filter((a) => a.date_kind === 'unresolved').length,
        date_interval: acts.filter((a) => a.date_kind === 'interval').length,
      },
      comparability: {
        families: comp.length,
        comparable: comp.filter((c) => c.status === 'comparable').length,
        non_comparable: comp
          .filter((c) => c.status !== 'comparable')
          .map((c) => ({ stat_family: c.stat_family, status: c.status, reason: c.reason })),
      },
      extractor_versions: [...new Set(acts.map((a) => a.extractor_version))].sort(),
      watermark: activeRelease ? (activeRelease.deal_watermarks || {})[d.deal_id] ?? null : null,
    };
  });

  /* ------------------------------- the report ----------------------------- */
  const judgeableAll = actions.filter((a) => String(a.verbatim_span || '').length >= UNJUDGEABLE_QUOTE_CHARS);
  const chainExceptions = events.filter((e) => e.chain_exception);

  return {
    report_version: TRUST_REPORT_VERSION,
    scope: opts.deal_id ? { deal_id: opts.deal_id } : { deal_id: null, corpus: true },
    headline: {
      deals: deals.length,
      actions: actions.length,
      mentions: events.length,
      quotes_verified_pct: pct(judgeableAll.filter((a) => a.guard_passed).length, judgeableAll.length),
      quotes_unjudgeable: actions.length - judgeableAll.length,
      chain_intact: chainIntact,
      chain_exceptions: chainExceptions.length,
      open_receipts: openReceipts.length,
      revision_law_ok: revisionLaw.mismatches.length === 0 && revisionLaw.duplicate_versions.length === 0,
      active_release_id: activeRelease ? activeRelease.release_id : null,
    },
    receipts: {
      runs: runs.length,
      by_stage: byStage,
      open: openReceipts,
      code_versions: [...new Set(runs.map((r) => r.code_version).filter(Boolean))].sort(),
      git_refs: [...new Set(runs.map((r) => r.git_ref).filter(Boolean))].sort(),
    },
    revisions: {
      total: revisions.length,
      by_table: revisionsByTable,
      by_cause: revisionsByCause,
      law: {
        rule: 'every row_version bump has exactly one explaining revision (II.2)',
        checked: revisionLaw.checked,
        ok: revisionLaw.ok,
        mismatches: revisionLaw.mismatches.slice(0, 50),
        mismatch_count: revisionLaw.mismatches.length,
        duplicate_versions: revisionLaw.duplicate_versions.slice(0, 50),
      },
    },
    orphans: { counts: orphanCounts, intact: chainIntact, samples: Object.fromEntries(Object.entries(orphans).map(([k, v]) => [k, v.slice(0, 10)])) },
    guard_census: guardCensus,
    failing_quotes: failingList,
    chain_exceptions: {
      mentions: chainExceptions.length,
      by_grade: chainExceptions.reduce((o, e) => {
        o[e.chain_exception] = (o[e.chain_exception] || 0) + 1;
        return o;
      }, {}),
    },
    filing_versions: {
      total: filingVersions.length,
      with_content_hash: filingVersions.filter((f) => f.content_hash).length,
      with_normalized_text_hash: filingVersions.filter((f) => f.normalized_text_hash).length,
      with_normalizer_version: filingVersions.filter((f) => f.normalizer_version).length,
    },
    release: releaseBlock,
    per_deal: perDeal,
    untyped_remainder: {
      note: 'Values present in the ledger that no signed registry entry types.',
      comparability_untyped_reasons: [...new Set(comparability.filter((c) => c.status !== 'comparable' && !c.reason).map((c) => c.stat_family))],
      actions_open_world: actions.filter((a) => a.action_type === 'open_world').length,
    },
  };
}

module.exports = { TRUST_REPORT_VERSION, UNJUDGEABLE_QUOTE_CHARS, LINEAGE_TABLES, mergedLength, pct, buildTrustReport };
