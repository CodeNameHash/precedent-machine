// WP-V5-009: Query IR validator suite. Zero dependencies (node:test only).
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { validate } = require('../../lib/query-ir/validate.js');

const IR_DIR = path.join(__dirname, '..', '..', 'lib', 'query-ir');
const EXAMPLES_DIR = path.join(IR_DIR, 'examples');

function loadExample(name) {
  return JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, name), 'utf8'));
}

function expectErrorAt(result, pathFragment, messageFragment) {
  assert.equal(result.ok, false, 'expected validation to fail');
  const hit = result.errors.find(
    (e) => e.path.includes(pathFragment) && (!messageFragment || e.message.includes(messageFragment))
  );
  assert.ok(
    hit,
    `expected an error at path containing "${pathFragment}"` +
      (messageFragment ? ` with message containing "${messageFragment}"` : '') +
      `; got: ${JSON.stringify(result.errors)}`
  );
}

test('schema.json parses and matches the validator vocabulary', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(IR_DIR, 'schema.json'), 'utf8'));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.deepEqual(schema.$defs.query.properties.kind.enum, [
    'PHRASEBOOK', 'SEQUENCE', 'FILTER_LIST', 'AGGREGATE', 'DEAL_VIEW', 'TEXT_SEARCH',
  ]);
  assert.deepEqual(schema.$defs.predicate.properties.op.enum, [
    'eq', 'in', 'gte', 'lte', 'contains', 'exists', 'absent',
  ]);
  assert.deepEqual(schema.$defs.source.enum, ['actions', 'positions', 'postures', 'track_phases', 'deal_phases']);
  assert.match(schema.$defs.requiresPrior.$comment, /DIRECT link only/,
    'requires_prior $comment must pin triggered_by as direct-link only (not transitive thread closure)');
});

test('deal_phases is a valid selector source (phase + date bounds like track_phases)', () => {
  // FILTER_LIST selector over the deal-level overlay.
  const filter = {
    kind: 'FILTER_LIST',
    select: {
      union: [{
        source: 'deal_phases',
        where: [
          { field: 'phase', op: 'in', value: ['concluded_standalone', 'terminated'] },
          { field: 'start_lo', op: 'gte', value: '2020-01-01' },
        ],
      }],
    },
  };
  assert.deepEqual(validate(filter), { ok: true, errors: [] });
  // SEQUENCE step with anchor — deal_phases carries the same lo/hi boundary
  // pairs as track_phases, so anchor picks the interval for gap arithmetic.
  const seq = {
    kind: 'SEQUENCE',
    sequence: {
      steps: [
        { source: 'deal_phases', where: [{ field: 'phase', op: 'eq', value: 'concluded_standalone' }], anchor: 'start' },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'approach_made' }] },
      ],
      gaps: [{ between: [0, 1], min_days: 0 }],
    },
  };
  assert.deepEqual(validate(seq), { ok: true, errors: [] });
});

test('requires_prior triggered_by is direct-link only: thread closure rejected, direct allowed', () => {
  const base = (rp) => ({ kind: 'PHRASEBOOK', select: { union: [{ source: 'actions', requires_prior: rp }] } });
  const inner = { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'media_report_published' }] };
  assert.equal(validate(base({ link_type: 'triggered_by', selector: inner })).ok, true);
  assert.equal(validate(base({ link_type: 'triggered_by', selector: inner, closure: 'direct' })).ok, true);
  expectErrorAt(
    validate(base({ link_type: 'triggered_by', selector: inner, closure: 'thread' })),
    '/requires_prior/closure', 'direct-link only'
  );
  expectErrorAt(
    validate(base({ link_type: 'responds_to', selector: inner, closure: 'sideways' })),
    '/requires_prior/closure', '"direct" or "thread"'
  );
  // other link types may take thread closure explicitly
  assert.equal(validate(base({ link_type: 'responds_to', selector: inner, closure: 'thread' })).ok, true);
});

test('all shipped examples validate clean', () => {
  const files = fs.readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 5, 'expected exactly 5 worked examples');
  for (const f of files) {
    const result = validate(loadExample(f));
    assert.deepEqual(result, { ok: true, errors: [] }, `${f} failed: ${JSON.stringify(result.errors)}`);
  }
});

test('DEAL_VIEW and TEXT_SEARCH minimal forms validate', () => {
  assert.equal(validate({ kind: 'DEAL_VIEW', deal_id: 'ds-000123' }).ok, true);
  assert.equal(validate({ kind: 'TEXT_SEARCH', text: 'no-shop covenant', limit_contract: { page_size: 10 } }).ok, true);
});

// ---- malformed cases ----

test('missing kind fails at /kind', () => {
  expectErrorAt(validate({ level: 'deal' }), '/kind', 'required');
});

test('unknown op fails at the predicate op path', () => {
  const q = {
    kind: 'FILTER_LIST',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'like', value: 'x' }] }] },
  };
  expectErrorAt(validate(q), '/select/union/0/where/0/op', 'op must be one of');
});

test('empty union fails at /select/union', () => {
  expectErrorAt(validate({ kind: 'PHRASEBOOK', select: { union: [] } }), '/select/union', 'non-empty');
});

test('both select and concept_ref present fails', () => {
  const q = {
    kind: 'PHRASEBOOK',
    concept_ref: 'exclusivity_declined',
    select: { union: [{ source: 'actions' }] },
  };
  expectErrorAt(validate(q), '/concept_ref', 'mutually exclusive');
});

test('extra property at the root fails as unknown', () => {
  expectErrorAt(validate({ kind: 'DEAL_VIEW', deal_id: 'ds-1', sort_by: 'date' }), '/sort_by', 'unknown property');
});

test('extra property inside a selector fails as unknown', () => {
  const q = { kind: 'PHRASEBOOK', select: { union: [{ source: 'actions', join: 'positions' }] } };
  expectErrorAt(validate(q), '/select/union/0/join', 'unknown property');
});

test('sequence gap referencing a nonexistent step index fails', () => {
  const q = {
    kind: 'SEQUENCE',
    sequence: {
      steps: [
        { source: 'track_phases', where: [{ field: 'phase', op: 'eq', value: 'dormant' }] },
        { source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'discussions_resumed' }] },
      ],
      gaps: [{ between: [0, 2], min_days: 60 }],
    },
  };
  expectErrorAt(validate(q), '/sequence/gaps/0/between/1', 'out of range');
});

test('sequence gap with i >= j fails', () => {
  const q = {
    kind: 'SEQUENCE',
    sequence: {
      steps: [{ source: 'actions' }, { source: 'actions' }],
      gaps: [{ between: [1, 0], max_days: 30 }],
    },
  };
  expectErrorAt(validate(q), '/sequence/gaps/0/between', 'i < j');
});

test('gap with neither min_days nor max_days fails', () => {
  const q = {
    kind: 'SEQUENCE',
    sequence: { steps: [{ source: 'actions' }, { source: 'actions' }], gaps: [{ between: [0, 1] }] },
  };
  expectErrorAt(validate(q), '/sequence/gaps/0', 'min_days and/or max_days');
});

test('SEQUENCE without a sequence clause fails; sequence on wrong kind fails', () => {
  expectErrorAt(validate({ kind: 'SEQUENCE' }), '/sequence', 'requires');
  const q = {
    kind: 'PHRASEBOOK',
    concept_ref: 'x',
    sequence: { steps: [{ source: 'actions' }, { source: 'actions' }] },
  };
  expectErrorAt(validate(q), '/sequence', 'only allowed when kind is SEQUENCE');
});

test('valueless op with a value, and "in" with a scalar, fail on /value', () => {
  const base = (pred) => ({ kind: 'FILTER_LIST', select: { union: [{ source: 'positions', where: [pred] }] } });
  expectErrorAt(validate(base({ field: 'cvr', op: 'exists', value: true })), '/where/0/value', 'forbidden');
  expectErrorAt(validate(base({ field: 'valence', op: 'in', value: 'reject' })), '/where/0/value', 'non-empty array');
  expectErrorAt(validate(base({ field: 'valence', op: 'eq' })), '/where/0/value', 'required');
});

test('bad limit_contract fails with precise paths', () => {
  const q = { kind: 'TEXT_SEARCH', text: 'x', limit_contract: { page_size: 0, per_deal_cap: -1 } };
  const result = validate(q);
  expectErrorAt(result, '/limit_contract/page_size', '>= 1');
  expectErrorAt(result, '/limit_contract/per_deal_cap', '>= 1');
});

test('nested drill may not itself carry a drill', () => {
  const inner = { kind: 'AGGREGATE', aggregate: { stat_key: 's2', drill: { kind: 'DEAL_VIEW', deal_id: 'd' } } };
  const q = { kind: 'AGGREGATE', aggregate: { stat_key: 's1', drill: inner } };
  expectErrorAt(validate(q), '/aggregate/drill/aggregate/drill', 'may not nest');
});

test('requires_prior may not chain and needs link_type + selector', () => {
  const q = {
    kind: 'PHRASEBOOK',
    select: {
      union: [{
        source: 'positions',
        requires_prior: {
          link_type: 'responds_to',
          selector: { source: 'actions', requires_prior: { link_type: 'x', selector: { source: 'actions' } } },
        },
      }],
    },
  };
  expectErrorAt(validate(q), '/requires_prior/selector/requires_prior', 'unknown property');
  const q2 = { kind: 'PHRASEBOOK', select: { union: [{ source: 'positions', requires_prior: { link_type: 'responds_to' } }] } };
  expectErrorAt(validate(q2), '/requires_prior/selector', 'required');
});
