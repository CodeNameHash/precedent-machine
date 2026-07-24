// WP-V5-016 — the output contract, the speed contract, and the LLM lane.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { compile, clearCache, assertRegistryGrounded, defaultLlmPropose, registrySummary, COMPILER_VERSION } = require('../../lib/query-nl');
const { validate } = require('../../lib/query-ir/validate');
const { RULES } = require('../../lib/query-nl/lexicon');
const { normalizeQuestion } = require('../../lib/query-nl/normalize');
const { ANSWERABLE, MUST_REFUSE } = require('./golden-fixtures');

const FLAGSHIP = 'How do people phrase turning down exclusivity?';

/* -------------------------------- shape ----------------------------------- */

test('contract: a successful compile carries IR + compilation, ranked', async () => {
  const r = await compile(FLAGSHIP, { cache: false });

  assert.equal(r.ok, true);
  assert.ok(['lexicon', 'llm'].includes(r.compiler_path));
  assert.equal(r.question, FLAGSHIP);
  assert.equal(typeof r.normalized_question, 'string');
  assert.ok(r.primary.ir && r.primary.compilation);
  assert.deepEqual(r.ir, r.primary.ir, 'convenience mirror matches the primary');
  assert.ok(Array.isArray(r.alternates));
  assert.equal(r.ambiguous, r.alternates.length > 0);

  const c = r.compilation;
  for (const key of ['outcome', 'compiler_path', 'rule_id', 'confidence', 'vocab_version',
    'compiler_version', 'matched', 'paraphrase', 'unmatched_fragments', 'normalizations', 'emit']) {
    assert.ok(key in c, `compilation.${key} is required`);
  }
  assert.equal(c.compiler_version, COMPILER_VERSION);
  assert.ok(['concept_hit', 'literal_typed_query'].includes(c.outcome));
});

test('contract: the paraphrase is structured fields, never free prose', async () => {
  const r = await compile(FLAGSHIP, { cache: false });
  const p = r.compilation.paraphrase;

  assert.equal(p.kind, 'PHRASEBOOK');
  assert.equal(p.level, 'track');
  assert.ok(Array.isArray(p.searching));
  for (const branch of p.searching) {
    assert.ok(typeof branch.source === 'string');
    assert.ok(Array.isArray(branch.conditions));
    for (const cond of branch.conditions) {
      assert.ok(typeof cond.field === 'string');
      assert.ok(typeof cond.op === 'string');
    }
  }
  assert.equal(p.union_semantics, 'OR across branches');
  assert.ok(p.concept.key === 'exclusivity_declined');
  assert.ok(p.limits.page_size >= 1);

  const seq = await compile('Find a process that paused for months then restarted.', { cache: false });
  const sp = seq.compilation.paraphrase;
  assert.equal(sp.steps.length, 2);
  assert.equal(sp.steps[0].index, 0);
  assert.equal(sp.gaps[0].min_days, 60);
  assert.match(sp.ordering, /three-valued interval algorithm/);
});

test('contract: the compiled IR is frozen (a shared query is not mutable)', async () => {
  const r = await compile(FLAGSHIP, { cache: false });
  assert.ok(Object.isFrozen(r));
  assert.ok(Object.isFrozen(r.ir));
  assert.ok(Object.isFrozen(r.ir.select.union));
  assert.throws(() => { r.ir.kind = 'TEXT_SEARCH'; }, TypeError);
});

test('contract: ambiguity is returned ranked, not flattened', async () => {
  const r = await compile('Cases where "best and final" was followed by another raise anyway.', { cache: false });
  assert.equal(r.ambiguous, true);
  assert.equal(r.ir.kind, 'SEQUENCE');
  assert.equal(r.alternates.length, 1);
  assert.equal(r.alternates[0].ir.kind, 'PHRASEBOOK');
  assert.ok(
    r.compilation.confidence >= r.alternates[0].compilation.confidence,
    'alternates rank below the primary'
  );
  // The demotion that produced the ranking is disclosed, not hidden.
  assert.match(r.alternates[0].compilation.demoted.reason, /SEQUENCE reading/);
});

/* --------------------------- Principle 7 grounding ------------------------ */

test('contract: every golden IR is built only from registry vocabulary', async () => {
  for (const fx of ANSWERABLE) {
    const r = await compile(fx.question, { cache: false });
    assert.equal(r.ok, true);
    assert.deepEqual(
      assertRegistryGrounded(r.ir),
      [],
      `#${fx.n} emitted vocabulary that is not in db/seeds/vocab/`
    );
    for (const alt of r.alternates) {
      assert.deepEqual(assertRegistryGrounded(alt.ir), [], `#${fx.n} alternate emitted ungrounded vocabulary`);
    }
  }
});

test('contract: every rule declares a registry-resolvable target', () => {
  assert.ok(RULES.length >= 23);
  const ids = RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, 'rule ids are unique');
  for (const rule of RULES) {
    assert.ok(rule.target && typeof rule.target.type === 'string', `${rule.id} declares a target`);
    assert.equal(typeof rule.match, 'function');
  }
});

test('contract: assertRegistryGrounded rejects invented vocabulary', () => {
  const invented = {
    kind: 'PHRASEBOOK',
    select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'ceo_lied_to_board' }] }] },
  };
  assert.deepEqual(validate(invented).errors, [], 'structurally valid but semantically invented');
  assert.deepEqual(assertRegistryGrounded(invented), ['action_type:ceo_lied_to_board']);

  const badAttr = {
    kind: 'PHRASEBOOK',
    select: { union: [{ source: 'actions', where: [{ field: 'attrs.mood', op: 'eq', value: 'annoyed' }] }] },
  };
  assert.deepEqual(assertRegistryGrounded(badAttr), ['attrs_dimension:mood']);

  const badStat = { kind: 'AGGREGATE', aggregate: { stat_key: 'vibes_index' } };
  assert.deepEqual(assertRegistryGrounded(badStat), ['stat_key:vibes_index']);
});

/* -------------------------------- the cache ------------------------------- */

test('contract: compile is deterministic and cached on normalized text', async () => {
  clearCache();
  const a = await compile(FLAGSHIP);
  const b = await compile('  How Do People PHRASE turning down exclusivity?  ');
  assert.equal(a.cache_key, b.cache_key, 'normalization is the cache key');
  assert.equal(a, b, 'the replayed compile is the identical object');

  clearCache();
  const c = await compile(FLAGSHIP);
  assert.notEqual(a, c, 'clearCache actually clears');
  assert.deepEqual(a.ir, c.ir, 'but the recompile is byte-identical — replay determinism');
});

test('contract: normalization is stable across quote and dash variants', () => {
  const a = normalizeQuestion('Show me “best and final” phrasings.');
  const b = normalizeQuestion('Show me "best and final" phrasings.');
  assert.equal(a.cache_key, b.cache_key);
  assert.deepEqual(a.quoted, ['best and final']);
});

/* ------------------------------- speed / no I/O --------------------------- */

test('contract: the lexicon path performs no file or network I/O', async () => {
  const realRead = fs.readFileSync;
  const realReadPromise = fs.promises.readFile;
  let reads = 0;
  fs.readFileSync = (...args) => { reads += 1; return realRead(...args); };
  fs.promises.readFile = (...args) => { reads += 1; return realReadPromise(...args); };
  const realFetch = global.fetch;
  global.fetch = () => { throw new Error('query-nl must not perform network I/O at compile time'); };

  try {
    clearCache();
    for (const fx of [...ANSWERABLE, ...MUST_REFUSE]) {
      await compile(fx.question, { cache: false });
    }
    assert.equal(reads, 0, 'registries are loaded once at require time, never per compile');
  } finally {
    fs.readFileSync = realRead;
    fs.promises.readFile = realReadPromise;
    global.fetch = realFetch;
  }
});

test('contract: the whole golden suite compiles well inside an interactive budget', async () => {
  clearCache();
  const started = process.hrtime.bigint();
  for (const fx of [...ANSWERABLE, ...MUST_REFUSE]) {
    await compile(fx.question, { cache: false });
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < 500, `30 uncached compiles took ${ms.toFixed(1)}ms`);
});

/* -------------------------------- the LLM lane ---------------------------- */

test('contract: the default LLM hook is a stub that calls nothing', async () => {
  assert.equal(await defaultLlmPropose('anything', {}, {}), null);
});

test('contract: the LLM lane runs only when the lexicon declines', async () => {
  let calls = 0;
  const hook = async () => { calls += 1; return null; };

  await compile(FLAGSHIP, { cache: false, llmPropose: hook });
  assert.equal(calls, 0, 'a lexicon hit never reaches the model lane');

  const r = await compile('Which deals had an unusual escrow arrangement?', { cache: false, llmPropose: hook });
  assert.equal(calls, 1, 'a lexicon miss consults the hook');
  assert.equal(r.ok, false, 'a declining hook produces a typed failure, not an error');
});

test('contract: the LLM hook is handed the registry, keys only', async () => {
  let seen = null;
  await compile('Which deals had an unusual escrow arrangement?', {
    cache: false,
    llmPropose: async (q, registry) => { seen = registry; return null; },
  });
  assert.ok(seen.concepts.length >= 20);
  assert.ok(seen.action_types.includes('exclusivity_declined'));
  assert.ok(seen.attribute_dimensions.some((d) => d.dimension === 'posture'));
  assert.ok(seen.stats.includes('exclusivity_grant_rate'));
  assert.deepEqual(seen.sources, ['actions', 'positions', 'postures', 'track_phases', 'deal_phases']);
  assert.deepEqual(seen, registrySummary());
});

test('contract: an LLM proposal is accepted only after validation AND grounding', async () => {
  const good = {
    ir: {
      kind: 'PHRASEBOOK',
      select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'fairness_opinion_delivered' }] }] },
      limit_contract: { page_size: 10 },
    },
    matched: { action_types: ['fairness_opinion_delivered'] },
    confidence: 0.55,
  };
  const r = await compile('When did the fairness opinion land?', { cache: false, llmPropose: async () => good });
  assert.equal(r.ok, true);
  assert.equal(r.compiler_path, 'llm');
  assert.equal(r.compilation.compiler_path, 'llm');
  assert.equal(r.compilation.rule_id, 'llm_fallback');
  assert.deepEqual(validate(r.ir).errors, []);
});

test('contract: a hallucinated LLM proposal is refused, never served', async () => {
  const hallucinated = {
    ir: {
      kind: 'PHRASEBOOK',
      select: { union: [{ source: 'actions', where: [{ field: 'action_type', op: 'eq', value: 'ceo_acted_in_bad_faith' }] }] },
    },
  };
  const r = await compile('Which deals had an unusual escrow arrangement?', { cache: false, llmPropose: async () => hallucinated });
  assert.equal(r.ok, false);
  assert.equal(r.failure.reason, 'llm_proposal_invalid');
  assert.deepEqual(r.failure.detail.ungrounded, ['action_type:ceo_acted_in_bad_faith']);
});

test('contract: a structurally invalid LLM proposal is refused', async () => {
  const r = await compile('Which deals had an unusual escrow arrangement?', {
    cache: false,
    llmPropose: async () => ({ ir: { kind: 'SEQUENCE' } }),
  });
  assert.equal(r.ok, false);
  assert.equal(r.failure.reason, 'llm_proposal_invalid');
  assert.ok(r.failure.detail.errors.length > 0);
});

test('contract: a throwing LLM hook degrades to a refusal, not a crash', async () => {
  const r = await compile('Which deals had an unusual escrow arrangement?', {
    cache: false,
    llmPropose: async () => { throw new Error('model timeout'); },
  });
  assert.equal(r.ok, false);
  assert.equal(r.failure.reason, 'no_pattern_match');
});
