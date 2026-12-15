// WP-V5-016 gate — the committed golden suite is the acceptance test.
//
// docs/spec/research/nl-golden-suite.md: 25 answerable questions must route to
// outcome (a)/(b) with the right kind and target; 5 must refuse to outcome (c).
// The implementing agent may not amend the list.

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compile, COMPILER_VERSION } = require('../../lib/query-nl');
const { validate } = require('../../lib/query-ir/validate');
const {
  ANSWERABLE,
  MUST_REFUSE,
  allPredicates,
  allSources,
  samePredicate,
} = require('./golden-fixtures');

const scoreboard = [];

test('golden suite: 25 answerable questions compile to the expected IR', async (t) => {
  for (const fx of ANSWERABLE) {
    await t.test(`#${fx.n} ${fx.question}`, async () => {
      const r = await compile(fx.question, { cache: false });

      assert.equal(r.ok, true, `#${fx.n} must compile, got ${r.ok === false ? r.failure.reason : 'unknown'}`);
      assert.equal(r.compiler_path, 'lexicon', `#${fx.n} must resolve on the deterministic path`);

      // (1) the IR validates — the packet's hard output contract
      const v = validate(r.ir);
      assert.deepEqual(v.errors, [], `#${fx.n} IR must pass lib/query-ir/validate.js`);

      // (2) kind
      assert.equal(r.ir.kind, fx.expect_kind, `#${fx.n} kind`);

      // (3) target: concept hit or literal typed query
      const conceptKeys = r.compilation.matched.concepts.map((c) => c.key);
      if (fx.expect_concept) {
        assert.equal(r.compilation.outcome, 'concept_hit', `#${fx.n} must be a concept hit`);
        assert.ok(conceptKeys.includes(fx.expect_concept), `#${fx.n} expected concept ${fx.expect_concept}, got [${conceptKeys}]`);
      } else {
        assert.equal(r.compilation.outcome, fx.expect_outcome || 'literal_typed_query', `#${fx.n} outcome`);
      }

      // (4) core predicates
      const preds = allPredicates(r.ir);
      for (const want of fx.required_predicates || []) {
        assert.ok(
          preds.some((p) => samePredicate(p, want)),
          `#${fx.n} missing core predicate ${JSON.stringify(want)}; got ${JSON.stringify(preds.map((p) => ({ f: p.field, o: p.op, v: p.value })))}`
        );
      }
      for (const want of fx.required_predicate_values || []) {
        assert.ok(
          preds.some((p) => p.field === want.field && p.op === want.op && Array.isArray(p.value) && p.value.includes(want.contains)),
          `#${fx.n} expected ${want.field} ${want.op} list containing ${want.contains}`
        );
      }
      for (const want of fx.required_deal_filters || []) {
        assert.ok(
          (r.ir.deal_filters || []).some((p) => samePredicate(p, want)),
          `#${fx.n} missing deal filter ${JSON.stringify(want)}`
        );
      }

      // (5) sources / level / gaps / stat
      for (const src of fx.required_sources || []) {
        assert.ok(allSources(r.ir).includes(src), `#${fx.n} expected a ${src} selector`);
      }
      if (fx.expect_level) assert.equal(r.ir.level, fx.expect_level, `#${fx.n} level`);
      if (fx.required_gap) {
        const gaps = (r.ir.sequence && r.ir.sequence.gaps) || [];
        assert.ok(
          gaps.some((g) => g.between[0] === fx.required_gap.between[0]
            && g.between[1] === fx.required_gap.between[1]
            && g.min_days === fx.required_gap.min_days),
          `#${fx.n} expected gap ${JSON.stringify(fx.required_gap)}, got ${JSON.stringify(gaps)}`
        );
      }
      if (fx.expect_stat) {
        assert.equal(r.ir.aggregate.stat_key, fx.expect_stat, `#${fx.n} stat_key`);
      }

      // (6) disclosure contract
      assert.ok(r.compilation.paraphrase, `#${fx.n} must carry a structured paraphrase`);
      assert.equal(r.compilation.paraphrase.kind, fx.expect_kind);
      assert.equal(r.compilation.vocab_version, 'v1.4');
      assert.equal(r.compilation.compiler_version, COMPILER_VERSION);
      assert.ok(r.compilation.confidence > 0 && r.compilation.confidence <= 1);
      assert.ok(Array.isArray(r.compilation.unmatched_fragments));

      for (const kind of fx.expect_unmatched_kinds || []) {
        assert.ok(
          r.compilation.unmatched_fragments.some((f) => f.fragment === kind && f.reason === 'not_expressible_in_v1_vocabulary'),
          `#${fx.n} must DISCLOSE the inexpressible fragment "${kind}"`
        );
      }
      if (fx.expect_normalization) {
        assert.ok(
          r.compilation.normalizations.some((n) => n.from === fx.expect_normalization.from && n.to === fx.expect_normalization.to),
          `#${fx.n} must disclose the ${fx.expect_normalization.from} → ${fx.expect_normalization.to} field normalization`
        );
      }
      for (const key of fx.expect_alternate_concepts || []) {
        const altConcepts = r.alternates.flatMap((a) => a.compilation.matched.concepts.map((c) => c.key));
        assert.ok(altConcepts.includes(key), `#${fx.n} expected ranked alternate carrying ${key}, got [${altConcepts}]`);
      }

      scoreboard.push({
        n: fx.n,
        kind: r.ir.kind,
        path: r.compiler_path,
        outcome: r.compilation.outcome,
        target: fx.expect_concept || (fx.expect_stat ? `stat:${fx.expect_stat}` : 'literal'),
        confidence: r.compilation.confidence,
        alternates: r.alternates.length,
        shortfalls: (fx.shortfalls || []).length,
        divergence: Boolean(fx.divergence),
      });
    });
  }
});

test('golden suite: 5 questions MUST refuse, with a typed reason', async (t) => {
  for (const fx of MUST_REFUSE) {
    await t.test(`#${fx.n} ${fx.question}`, async () => {
      const r = await compile(fx.question, { cache: false });

      assert.equal(r.ok, false, `#${fx.n} must refuse (${fx.suite_note})`);
      assert.equal(r.compiler_path, 'failed');
      assert.equal(r.failure.reason, fx.expect_reason, `#${fx.n} reason`);
      assert.equal(r.failure.detail.marker_id, fx.expect_marker, `#${fx.n} untyped-dimension marker`);
      assert.ok(r.failure.message.includes('not answerable from the typed index'));
      assert.ok(Array.isArray(r.failure.nearest_concepts), '#nearest_concepts must be present, even if empty');

      // The refusal is still useful: it offers the TEXT_SEARCH lane (III.0).
      assert.equal(r.failure.text_search_offer.kind, 'TEXT_SEARCH');
      assert.deepEqual(validate(r.failure.text_search_offer).errors, []);
      assert.match(r.failure.text_search_note, /text search, not typed answer/);

      if (fx.expect_nearest_nonempty) {
        assert.ok(r.failure.nearest_concepts.length > 0, `#${fx.n} expected nearest_concepts to be populated`);
      } else {
        // Nothing in the registry is lexically close. Honest empty beats a
        // stretched suggestion — but the action-type lane is still offered.
        assert.ok(Array.isArray(r.failure.nearest_action_types));
      }

      scoreboard.push({
        n: fx.n,
        kind: 'REFUSED',
        path: 'failed',
        outcome: r.failure.reason,
        target: r.failure.detail.dimension,
        confidence: null,
        alternates: 0,
        shortfalls: 0,
        divergence: false,
      });
    });
  }
});

test('golden suite scoreboard (all 30 accounted for)', () => {
  assert.equal(scoreboard.length, 30, 'every golden question must appear on the scoreboard');

  const answerable = scoreboard.filter((s) => s.kind !== 'REFUSED');
  const refused = scoreboard.filter((s) => s.kind === 'REFUSED');
  assert.equal(answerable.length, 25);
  assert.equal(refused.length, 5);

  // Every answerable golden resolves on the deterministic lexicon path — no
  // question in the committed suite requires the LLM lane.
  assert.equal(answerable.filter((s) => s.path === 'lexicon').length, 25);

  // Coverage honesty, counted rather than hidden.
  const withShortfalls = ANSWERABLE.filter((f) => (f.shortfalls || []).length);
  const divergences = ANSWERABLE.filter((f) => f.divergence);
  const fullFailures = ANSWERABLE.filter((f) => f.expect_refusal);
  assert.equal(fullFailures.length, 0, 'no answerable golden is expected to be a typed failure in v1');

  const byKind = {};
  for (const s of scoreboard) byKind[s.kind] = (byKind[s.kind] || 0) + 1;

  // Printed, not just asserted — this table is the packet's deliverable.
  const lines = scoreboard
    .sort((a, b) => a.n - b.n)
    .map((s) => `  #${String(s.n).padStart(2)} ${s.kind.padEnd(12)} ${String(s.path).padEnd(8)} ${String(s.target).padEnd(34)} conf=${s.confidence ?? '-'} alt=${s.alternates}${s.shortfalls ? ` shortfalls=${s.shortfalls}` : ''}${s.divergence ? ' [divergence]' : ''}`);
  console.log(
    `\nWP-V5-016 golden scoreboard (${COMPILER_VERSION})\n${lines.join('\n')}\n` +
    `  kinds: ${JSON.stringify(byKind)}\n` +
    `  lexicon path: 25/25 answerable · llm lane needed: 0 · full typed failures among answerable: 0\n` +
    `  partial vocabulary shortfalls (disclosed, not failures): ${withShortfalls.length} questions — ${withShortfalls.map((f) => `#${f.n}`).join(', ')}\n` +
    `  suite-vs-signed-seed divergences: ${divergences.length} — ${divergences.map((f) => `#${f.n}`).join(', ')}\n`
  );
});
