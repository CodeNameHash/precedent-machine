// WP-V5-015 (step 13) — DEAL_VIEW executor.
//
// III.0: "deal_id → deal_summaries." II.7 (binding, enumerated envelope):
// "every numeric in the payload is {value, unit, basis_ref: {table, id}} where
// basis_ref points into consideration_packages / actions / positions;
// _basis.inputs MUST be position row ids (or action ids), never bare numbers —
// a _basis whose inputs don't resolve fails the walk-back invariant."
//
// So this executor does two things beyond the lookup: it ASSERTS the envelope
// (typed numbers, IV.5 rule 1) and it RESOLVES every basis_ref against the
// tables they name (the walk-back guarantee, II.8) — bounded to one request
// per referenced table.

'use strict';

const { releaseFilter } = require('../asof');
const { encodeInList } = require('../rest');
const { envelope, coverageBlock, citation, typedCount, assertTypedNumbers, isTypedNumber } = require('../typed');
const { releaseStamp } = require('./phrasebook');
const { lowRecallBanner, subjectsFromIr } = require('../banner');

/** Collect every basis_ref in a payload, plus every _basis.inputs row id. */
function collectBasisRefs(node, out = { refs: [], inputs: [], untyped: [] }, path = '') {
  if (isTypedNumber(node)) {
    if (node.basis_ref && node.basis_ref.table && node.basis_ref.id) {
      out.refs.push({ ...node.basis_ref, path });
    } else {
      out.untyped.push({ path, reason: 'basis_ref_incomplete' });
    }
    if (node._basis && Array.isArray(node._basis.inputs)) {
      for (const id of node._basis.inputs) {
        if (typeof id !== 'string') out.untyped.push({ path, reason: 'basis_inputs_not_row_ids' });
        else out.inputs.push({ id, path });
      }
    }
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((v, i) => collectBasisRefs(v, out, `${path}[${i}]`));
    return out;
  }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) collectBasisRefs(v, out, `${path}/${k}`);
  }
  return out;
}

const ID_COLUMN = {
  deals_local: 'deal_id',
  deal_facts: 'deal_id',
};

/** One request per referenced table; unresolved refs are reported, never dropped. */
async function verifyBasisRefs(client, refs) {
  const byTable = new Map();
  for (const r of refs) {
    if (!byTable.has(r.table)) byTable.set(r.table, new Set());
    byTable.get(r.table).add(String(r.id));
  }
  const unresolved = [];
  let checked = 0;
  for (const [table, ids] of byTable) {
    const col = ID_COLUMN[table] || 'id';
    const idList = [...ids];
    const rows = await client.selectAll(table, `${col}=${encodeInList(idList)}&select=${col}`);
    const found = new Set(rows.map((r) => String(r[col])));
    checked += idList.length;
    for (const id of idList) if (!found.has(id)) unresolved.push({ table, id });
  }
  return { checked, unresolved };
}

async function executeDealView(ir, ctx) {
  const { client, release, options } = ctx;
  const bannerFor = (rowCount) =>
    lowRecallBanner({ ledger: options.recallLedger, subjects: subjectsFromIr(ir), rowCount });
  const dealId = ir.deal_id;
  const rf = releaseFilter(release);
  const params = [`deal_id=eq.${encodeURIComponent(dealId)}`, 'select=deal_id,release_id,payload,produced_by_run_id'];
  if (rf) params.push(rf);
  const rows = await client.selectAll('deal_summaries', params.join('&'));

  if (!rows.length) {
    return envelope({
      kind: 'DEAL_VIEW',
      level: ir.level || 'deal',
      compiledQuery: ir,
      release: releaseStamp(release),
      rows: [],
      coverage: coverageBlock({
        basisRef: { table: 'deal_summaries', id: null },
        exclusions: [{ reason: 'deal_summary_not_published', count: 1, stage: 'publish', deal_ids: [dealId] }],
      }),
      page: { page_size: 1, per_deal_cap: null },
      banner: await bannerFor(0),
      extra: { deal_id: dealId, published: false },
    });
  }

  const summary = rows[0];
  const payload = summary.payload || {};

  // IV.5 rule 1 over real serving output.
  const envelopeErrors = [];
  try {
    assertTypedNumbers(payload, '/payload');
  } catch (e) {
    envelopeErrors.push(e.message);
  }

  const collected = collectBasisRefs(payload);
  const verification = await verifyBasisRefs(client, collected.refs);

  const row = {
    source: 'deal_summaries',
    id: `${summary.deal_id}:${summary.release_id}`,
    deal_id: summary.deal_id,
    label: { dimension: 'deal', key: summary.deal_id },
    payload,
    produced_by_run_id: summary.produced_by_run_id ?? null,
    citation: { ...citation(null), unresolved_reason: 'deal_summary_cites_payload_basis_refs' },
    basis_refs: collected.refs,
  };

  return envelope({
    kind: 'DEAL_VIEW',
    level: ir.level || 'deal',
    compiledQuery: ir,
    release: releaseStamp(release),
    rows: [row],
    coverage: coverageBlock({
      matched: 1,
      basisRef: { table: 'deal_summaries', id: null },
      exclusions: verification.unresolved.length
        ? [{ reason: 'basis_ref_unresolved', count: verification.unresolved.length, stage: 'walk_back' }]
        : [],
    }),
    page: { page_size: 1, per_deal_cap: null },
    banner: await bannerFor(1),
    extra: {
      deal_id: dealId,
      published: true,
      envelope_valid: envelopeErrors.length === 0 && collected.untyped.length === 0,
      envelope_errors: envelopeErrors.concat(collected.untyped.map((u) => `${u.path}: ${u.reason}`)),
      basis_refs_checked: typedCount(verification.checked, { table: 'deal_summaries', id: null }),
      basis_refs_unresolved: verification.unresolved,
      basis_inputs: collected.inputs,
    },
  });
}

module.exports = { collectBasisRefs, verifyBasisRefs, executeDealView };
