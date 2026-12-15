// WP-V5-013 / 013c (steps 9–10) — REST appliers for the economics,
// deal-facts and comparability projections.
//
// There are no transactions over PostgREST, so idempotency is carried by
// (a) deterministic ids / II.2 lineage keys and (b) read-then-reconcile on
// every table: a second pass inserts nothing, patches nothing and deletes
// nothing (proved by --twice).
//
// LINEAGE NOTES (II.2/II.8):
//   consideration_packages — a DERIVED PROJECTION. It carries lineage_key +
//     supersede columns (migration 202607241005 F5) so history is walkable,
//     but it is NOT in the l2_revisions table_name check list: revisions
//     explain L2 substrate edits, and a projection's history is its
//     supersede chain. produced_by_run_id is written on every row.
//   deal_facts / comparability — derived, pk-keyed, no supersede columns:
//     reconciled by primary key (insert/patch/delete-extras), each row
//     stamped with produced_by_run_id. deal_facts rows whose basis is LOCKED
//     (PM-sourced, II.9 provenance-lock) are never overwritten by a rebuild.
//   stat_families / stat_registry — the SIGNED registry seed, loaded as-is.
//     Nothing here computes or amends a stat spec (Principle 7 for stats).
'use strict';

const CURRENT = 'superseded_by_id=is.null&superseded_at=is.null';

const PACKAGE_CONTENT_FIELDS = [
  'components', 'headline_per_share', 'headline_basis', 'value_basis',
  'valid_until', 'conditions', '_basis',
];

function packageDbRow(p, runId) {
  return {
    id: p.id,
    deal_id: p.deal_id,
    proposal_group_id: p.proposal_group_id,
    as_of_action_id: p.as_of_action_id,
    components: p.components,
    headline_per_share: p.headline_per_share,
    headline_basis: p.headline_basis,
    value_basis: p.value_basis,
    valid_until: p.valid_until,
    conditions: p.conditions,
    _basis: p._basis,
    lineage_key: p.lineage_key,
    produced_by_run_id: runId,
  };
}

/**
 * Canonical JSON for change detection. Two normalizations matter, and both
 * are load-bearing for the idempotency proof:
 *   - Postgres `jsonb` does not preserve key order, so a plain
 *     JSON.stringify comparison against a row read back reports differences
 *     that do not exist and every replay rewrites every row.
 *   - PostgREST renders `numeric` columns as strings; 62.2 and "62.20" are
 *     the same headline.
 */
function canonical(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string' && v !== '' && Number.isFinite(Number(v))) return String(Number(v));
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

function contentEqual(existing, planned, fields) {
  for (const f of fields) {
    const a = existing[f] === undefined ? null : existing[f];
    const b = planned[f] === undefined ? null : planned[f];
    if (canonical(a) !== canonical(b)) return false;
  }
  return true;
}

/** Apply one deal's consideration_packages projection. */
async function applyPackagesRest(rest, { dealId, packages, runId }) {
  const counts = { packages_inserted: 0, packages_updated: 0, packages_superseded: 0 };
  const existing = await rest.selectAll('consideration_packages', `deal_id=eq.${dealId}&${CURRENT}&select=*`);
  const byLineage = new Map(existing.map((r) => [r.lineage_key, r]));

  for (const p of packages) {
    const row = packageDbRow(p, runId);
    const cur = byLineage.get(p.lineage_key);
    if (!cur) {
      await rest.insert('consideration_packages', [row], { returning: false });
      counts.packages_inserted += 1;
      continue;
    }
    if (!contentEqual(cur, row, PACKAGE_CONTENT_FIELDS)) {
      const { id: _i, lineage_key: _l, deal_id: _d, ...patchable } = row;
      await rest.patch('consideration_packages', `id=eq.${cur.id}`, patchable, { returning: false });
      counts.packages_updated += 1;
    }
  }

  const planned = new Set(packages.map((p) => p.lineage_key));
  for (const old of existing) {
    if (planned.has(old.lineage_key)) continue;
    // supersede-never-delete: the projection keeps its history chain
    await rest.patch('consideration_packages', `id=eq.${old.id}`, {
      superseded_at: new Date().toISOString(),
      produced_by_run_id: runId,
    }, { returning: false });
    counts.packages_superseded += 1;
  }
  return counts;
}

/** Apply one deal's deal_facts rows (locked facts are never overwritten). */
async function applyDealFactsRest(rest, { dealId, facts, runId }) {
  const counts = { deal_facts_inserted: 0, deal_facts_updated: 0, deal_facts_deleted: 0, deal_facts_locked_skipped: 0 };
  const existing = await rest.selectAll('deal_facts', `deal_id=eq.${dealId}&select=*`);
  const byDim = new Map(existing.map((r) => [r.dim, r]));

  for (const f of facts) {
    const row = { deal_id: f.deal_id, dim: f.dim, value: f.value, basis: f.basis, produced_by_run_id: runId };
    const cur = byDim.get(f.dim);
    if (!cur) {
      await rest.insert('deal_facts', [row], { returning: false });
      counts.deal_facts_inserted += 1;
      continue;
    }
    if (cur.basis && cur.basis.locked === true) {
      counts.deal_facts_locked_skipped += 1;
      continue;
    }
    if (!contentEqual(cur, row, ['value', 'basis'])) {
      await rest.patch('deal_facts', `deal_id=eq.${dealId}&dim=eq.${f.dim}`, {
        value: row.value, basis: row.basis, produced_by_run_id: runId,
      }, { returning: false });
      counts.deal_facts_updated += 1;
    }
  }

  const planned = new Set(facts.map((f) => f.dim));
  for (const old of existing) {
    if (planned.has(old.dim)) continue;
    if (old.basis && old.basis.locked === true) { counts.deal_facts_locked_skipped += 1; continue; }
    await rest.delete('deal_facts', `deal_id=eq.${dealId}&dim=eq.${old.dim}`);
    counts.deal_facts_deleted += 1;
  }
  return counts;
}

/** Apply one deal's comparability rows. */
async function applyComparabilityRest(rest, { dealId, rows, runId }) {
  const counts = { comparability_inserted: 0, comparability_updated: 0, comparability_deleted: 0 };
  const existing = await rest.selectAll('comparability', `deal_id=eq.${dealId}&select=*`);
  const byFamily = new Map(existing.map((r) => [r.stat_family, r]));

  for (const r of rows) {
    const row = { deal_id: r.deal_id, stat_family: r.stat_family, status: r.status, reason: r.reason, produced_by_run_id: runId };
    const cur = byFamily.get(r.stat_family);
    if (!cur) {
      await rest.insert('comparability', [row], { returning: false });
      counts.comparability_inserted += 1;
      continue;
    }
    if (!contentEqual(cur, row, ['status', 'reason'])) {
      await rest.patch('comparability', `deal_id=eq.${dealId}&stat_family=eq.${r.stat_family}`, {
        status: row.status, reason: row.reason, produced_by_run_id: runId,
      }, { returning: false });
      counts.comparability_updated += 1;
    }
  }

  const planned = new Set(rows.map((r) => r.stat_family));
  for (const old of existing) {
    if (planned.has(old.stat_family)) continue;
    await rest.delete('comparability', `deal_id=eq.${dealId}&stat_family=eq.${old.stat_family}`);
    counts.comparability_deleted += 1;
  }
  return counts;
}

/**
 * Load the SIGNED stat registry seed (stat_families + stat_registry).
 * comparability.stat_family and agg_stats.stat_key are FKs into these tables,
 * so they must exist before any comparability row is written. Values are
 * copied verbatim from db/seeds/vocab/stat-registry.json — this function
 * never authors or amends a spec.
 */
async function applyStatRegistryRest(rest, registry) {
  const counts = { stat_families_inserted: 0, stat_registry_inserted: 0, stat_registry_updated: 0 };

  const famExisting = await rest.selectAll('stat_families', 'select=key');
  const haveFam = new Set(famExisting.map((r) => r.key));
  const famRows = (registry.stat_families || [])
    .filter((f) => !haveFam.has(f.key))
    .map((f) => ({ key: f.key, definition: f.definition }));
  if (famRows.length) {
    await rest.insert('stat_families', famRows, { returning: false });
    counts.stat_families_inserted = famRows.length;
  }

  const statExisting = await rest.selectAll('stat_registry', 'select=*');
  const byKey = new Map(statExisting.map((r) => [r.stat_key, r]));
  const fields = ['stat_family', 'eligibility_rule', 'applicability_rule', 'examined_rule',
    'denominator_semantics', 'normalization', 'value_basis_policy', 'status', 'approved_by'];
  const inserts = [];
  for (const s of registry.stats || []) {
    const row = { stat_key: s.stat_key };
    for (const f of fields) row[f] = s[f] === undefined ? null : s[f];
    const cur = byKey.get(s.stat_key);
    if (!cur) { inserts.push(row); continue; }
    if (!contentEqual(cur, row, fields)) {
      const { stat_key: _k, ...patchable } = row;
      await rest.patch('stat_registry', `stat_key=eq.${s.stat_key}`, patchable, { returning: false });
      counts.stat_registry_updated += 1;
    }
  }
  if (inserts.length) {
    await rest.insert('stat_registry', inserts, { returning: false });
    counts.stat_registry_inserted = inserts.length;
  }
  return counts;
}

module.exports = {
  canonical,
  applyPackagesRest,
  applyDealFactsRest,
  applyComparabilityRest,
  applyStatRegistryRest,
};
