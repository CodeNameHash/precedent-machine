// WP-V5-015 — IV.5 rule 1 over real executor output: every number travels as
// {value, unit, basis_ref}; no preformatted strings anywhere in a payload.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { execute, assertTypedNumbers, typedNumber, typedCount } = require('../../lib/query-exec');
const { FakeRest } = require('./fake-client');
const { build, RELEASE_ID } = require('./fixtures');

function client() {
  return new FakeRest(build());
}

const KINDS = {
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

for (const [name, ir] of Object.entries(KINDS)) {
  test(`${name}: no bare numerics anywhere in the payload`, async () => {
    const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
    assertTypedNumbers(res, `/${name}`);
  });

  test(`${name}: no preformatted numeric strings in the payload`, async () => {
    const res = await execute(ir, { client: client(), release_id: RELEASE_ID });
    const offenders = [];
    const walk = (node, path) => {
      if (typeof node === 'string') {
        // A formatted number outside a verbatim span is the fmtPrice-class bug.
        if (/^\$?[\d,]+\.\d{2}$/.test(node) || /^\d{1,3}(,\d{3})+$/.test(node)) offenders.push(`${path}: ${node}`);
        return;
      }
      if (Array.isArray(node)) return node.forEach((v, i) => walk(v, `${path}[${i}]`));
      if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          if (k === 'verbatim_span' || k === 'value_text' || k === 'span_text' || k === 'description') continue;
          walk(v, `${path}/${k}`);
        }
      }
    };
    walk(res, `/${name}`);
    assert.deepEqual(offenders, []);
  });
}

test('a position row carries value_numeric typed with its stored unit', async () => {
  const res = await execute(KINDS.FILTER_LIST, { client: client(), release_id: RELEASE_ID });
  const p = res.rows.find((r) => r.id === 'P-EX-1');
  assert.deepEqual(p.record.value_numeric, {
    value: 0,
    unit: 'days',
    basis_ref: { table: 'positions', id: 'P-EX-1' },
  });
});

test('a null numeric is typed with a reason, never coerced to zero (II.9)', async () => {
  const res = await execute(KINDS.FILTER_LIST, { client: client(), release_id: RELEASE_ID });
  const p = res.rows.find((r) => r.id === 'P-EX-ORPHAN');
  assert.equal(p.record.value_numeric.value, null);
  assert.equal(p.record.value_numeric.reason, 'not_stated');
});

test('an action confidence travels typed', async () => {
  const res = await execute(KINDS.PHRASEBOOK, { client: client(), release_id: RELEASE_ID });
  const a = res.rows.find((r) => r.source === 'actions');
  assert.equal(a.record.confidence.unit, 'confidence_score');
  assert.equal(a.record.confidence.basis_ref.table, 'actions');
});

test('typedNumber refuses a preformatted string and an untyped basis_ref', () => {
  assert.throws(() => typedNumber('40.50', 'usd', { table: 'positions', id: 'P-1' }), /preformatted/);
  assert.throws(() => typedNumber(1, 'usd', { id: 'P-1' }), /basis_ref.table/);
  assert.throws(() => typedNumber(1, 'usd', { table: 'positions' }), /basis_ref.id/);
  assert.throws(() => typedCount(1, null), /basis_ref must be an object/);
});

test('assertTypedNumbers catches a bare numeric and names its path', () => {
  assert.throws(
    () => assertTypedNumbers({ header: { premium: 32.1 } }, '/x'),
    /bare numeric at \/x\/header\/premium/
  );
});

test('_basis.inputs must be row ids, never bare numbers (II.7)', () => {
  assert.throws(
    () => typedNumber(1, 'usd', { table: 'positions', id: 'P-1' }, { inputs: [42] }),
    /row ids/
  );
});

test('no executor payload builder calls toFixed or toLocaleString (IV.5 rule 1 lint)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, '..', '..', 'lib', 'query-exec');
  const files = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.js')) files.push(p);
    }
  };
  walk(dir);
  assert.ok(files.length >= 10);
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/\.toFixed\(/.test(src), `${f} must not format numbers`);
    assert.ok(!/\.toLocaleString\(/.test(src), `${f} must not format numbers`);
  }
});
