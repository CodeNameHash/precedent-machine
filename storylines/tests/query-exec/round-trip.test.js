// WP-V5-015 ⊕ — round-trip fidelity (the invariant suite begins here, per the
// packet: "⊕ round-trip fidelity test begins here").
//
// IV.5 rule 4: every value a result exposes must be reachable, bit-identical,
// through the public path — no result-only values, no unresolvable citations,
// no basis_ref that points nowhere.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute, isTypedNumber, citationResolvable } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

const ROW_KEYED = {
  actions: 'id',
  positions: 'id',
  postures: 'id',
  tracks: 'id',
  agg_stats: 'id',
  phrase_index: 'action_id',
  deals_local: 'deal_id',
};

function collectTyped(node, out = []) {
  if (isTypedNumber(node)) { out.push(node); return out; }
  if (Array.isArray(node)) { node.forEach((v) => collectTyped(v, out)); return out; }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'compiled_query' || k === 'drill_query') continue;
      collectTyped(v, out);
    }
  }
  return out;
}

function collectRows(res) {
  const rows = res.rows.filter((r) => 'citation' in r);
  for (const r of res.rows) if (Array.isArray(r.steps)) rows.push(...r.steps);
  return rows;
}

const QUERIES = {
  PHRASEBOOK: { kind: 'PHRASEBOOK', concept_ref: 'exclusivity_declined', limit_contract: { page_size: 25, per_deal_cap: 3 } },
  SEQUENCE: {
    kind: 'SEQUENCE',
    sequence: {
      steps: [
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_paused' }] },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
      ],
      gaps: [{ between: [0, 1], min_days: 60 }],
    },
  },
  FILTER_LIST: {
    kind: 'FILTER_LIST',
    select: { union: [{ source: 'positions', where: [{ field: 'term_key', op: 'eq', value: 'exclusivity' }] }] },
  },
  AGGREGATE: { kind: 'AGGREGATE', aggregate: { stat_key: 'exclusivity_grant_rate', cohort: [{ field: 'structure', op: 'eq', value: 'one_step_merger' }] } },
  DEAL_VIEW: { kind: 'DEAL_VIEW', deal_id: 'D-EX' },
  TEXT_SEARCH: { kind: 'TEXT_SEARCH', text: 'declined exclusivity' },
};

for (const [name, ir] of Object.entries(QUERIES)) {
  test(`${name}: every cited span resolves bit-identically to its stored action row`, async () => {
    const tables = build();
    const res = await execute(ir, { client: new FakeRest(tables), release_id: RELEASE_ID });
    let checked = 0;
    for (const row of collectRows(res)) {
      const c = row.citation;
      assert.ok(c, `${name} row ${row.id} has a citation object`);
      if (!citationResolvable(c)) {
        // A derived row may have no span — but it must SAY why.
        assert.ok(c.unresolved_reason, `${name} row ${row.id} must name why it has no span`);
        continue;
      }
      const stored = tables.actions.find((a) => a.id === c.citation_action_id);
      assert.ok(stored, `${name}: citation_action_id ${c.citation_action_id} resolves to a stored action`);
      assert.equal(c.filing_version_id, stored.filing_version_id);
      assert.equal(c.char_start, stored.char_start);
      assert.equal(c.char_end, stored.char_end);
      assert.equal(c.context_start, stored.context_start);
      assert.equal(c.context_end, stored.context_end);
      assert.equal(c.verbatim_span, stored.verbatim_span, 'the quote is bit-identical to the stored span');
      assert.ok(c.context_start <= c.char_start && c.context_end >= c.char_end, 'the context window contains the span');
      checked += 1;
    }
    if (['PHRASEBOOK', 'SEQUENCE', 'FILTER_LIST', 'TEXT_SEARCH'].includes(name)) {
      assert.ok(checked > 0, `${name} produced at least one resolvable citation`);
    }
  });

  test(`${name}: every typed number's basis_ref resolves to a real row`, async () => {
    const tables = build();
    const res = await execute(ir, { client: new FakeRest(tables), release_id: RELEASE_ID });
    for (const num of collectTyped(res)) {
      const { table, id } = num.basis_ref;
      if (id === null) continue; // release-scoped aggregate, not a row
      const key = ROW_KEYED[table];
      assert.ok(key, `${name}: basis_ref names a row-keyed table, got ${table}`);
      const found = (tables[table] || []).some((r) => String(r[key]) === String(id));
      assert.ok(found, `${name}: basis_ref ${table}:${id} resolves to a stored row`);
    }
  });

  test(`${name}: the result is re-derivable — the same IR at the same release is identical`, async () => {
    const a = await execute(ir, { client: new FakeRest(build()), release_id: RELEASE_ID });
    const b = await execute(ir, { client: new FakeRest(build()), release_id: RELEASE_ID });
    assert.deepEqual(a, b, 'executors are deterministic at a pinned release');
  });
}

test('a phrasebook quote round-trips to the same span the ledger stores', async () => {
  const tables = build();
  const res = await execute(QUERIES.PHRASEBOOK, { client: new FakeRest(tables), release_id: RELEASE_ID });
  const row = res.rows.find((r) => r.id === 'A-EX-DECL');
  const stored = tables.actions.find((a) => a.id === 'A-EX-DECL');
  assert.equal(row.citation.verbatim_span, stored.verbatim_span);
  // the span_hash the serving layer computed is over exactly that text
  const crypto = require('node:crypto');
  assert.equal(row.citation.span_hash, crypto.createHash('sha256').update(stored.verbatim_span).digest('hex'));
});

test('a sequence witness round-trips: both steps name real rows and real dates', async () => {
  const tables = build();
  const res = await execute(QUERIES.SEQUENCE, { client: new FakeRest(tables), release_id: RELEASE_ID });
  const top = res.rows.find((r) => r.deal_id === 'D-TOP');
  const [s0, s1] = top.steps;
  assert.equal(s0.date.lo, tables.actions.find((a) => a.id === s0.citation.citation_action_id).date_lo);
  assert.equal(s1.date.lo, tables.actions.find((a) => a.id === s1.citation.citation_action_id).date_lo);
});

test('an as-of citation round-trips to the REVISION row, not the live row', async () => {
  const tables = build();
  const ir = {
    kind: 'FILTER_LIST',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'bid_revised' }] }] },
    limit_contract: { page_size: 50 },
  };
  const res = await execute(ir, { client: new FakeRest(tables), release_id: RELEASE_ID });
  const row = res.rows.find((r) => r.id === 'A-WM-DRIFT');
  const revision = tables.l2_revisions.filter((r) => r.row_id === 'A-WM-DRIFT' && r.id <= 100).pop();
  assert.equal(row.citation.verbatim_span, revision.row.verbatim_span);
  const live = tables.actions.find((a) => a.id === 'A-WM-DRIFT');
  assert.notEqual(row.citation.verbatim_span, live.verbatim_span);
});
