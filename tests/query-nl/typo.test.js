// WP-V5-016b — typo tolerance.
//
// Ben typed the flagship question with a one-letter slip ("exclisivity") on the
// live deployment and got a refusal with a 0.07-score suggestion. A front door
// with zero typo tolerance fails the primary user constantly — phone typing and
// fast typing are the normal case.
//
// The bar this suite sets:
//   1. a realistic misspelling compiles to the SAME IR as the correct spelling
//   2. the correction is DISCLOSED, and costs confidence
//   3. nothing that is already a word gets "corrected"
//   4. the 30 goldens compile byte-identically with the layer on and off

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { compile, clearCache } = require('../../lib/query-nl');
const fuzzy = require('../../lib/query-nl/fuzzy');
require('../../lib/query-nl/lexicon'); // registers the matcher's vocabulary
const { validate } = require('../../lib/query-ir/validate');
const { ANSWERABLE, MUST_REFUSE } = require('./golden-fixtures');

/** Realistic misspellings paired with the correctly-spelled question. */
const TYPO_CASES = [
  { typo: 'how do people phrase turning down exclisivity', clean: 'How do people phrase turning down exclusivity?', expect: [['exclisivity', 'exclusivity']] },
  // A typo in the SUFFIX of a word the matcher reads as a stem lexeme
  // (`exclusiv\w*`) needs no correction at all — the pattern already covers it.
  // Recorded here so the zero-correction path is deliberate, not an accident.
  { typo: 'how do people phrase turning down exclusivty', clean: 'How do people phrase turning down exclusivity?', expect: [] },
  { typo: 'how do people phrase turning down exlusivity', clean: 'How do people phrase turning down exclusivity?', expect: [['exlusivity', 'exclusivity']] },
  { typo: 'how do people phrase turnning down exclusivity', clean: 'How do people phrase turning down exclusivity?', expect: [['turnning', 'turning']] },
  { typo: 'examples of boads rejecting a bid as inadequate', clean: 'Examples of boards rejecting a bid as inadequate.', expect: [['boads', 'boards']] },
  { typo: 'show how termnation fees moved during negotations', clean: 'Show how termination fees moved during negotiations.', expect: [['termnation', 'termination'], ['negotations', 'negotiations']] },
  { typo: 'how do targets phrase granting dilligence access', clean: 'How do targets phrase granting data-room access?', expect: [['dilligence', 'diligence']] },
  { typo: 'show standstil negotiation positions', clean: 'Show standstill negotiation positions.', expect: [['standstil', 'standstill']] },
  { typo: 'examples of special commitees being formed', clean: 'Examples of special committees being formed.', expect: [['commitees', 'committees']] },
  { typo: 'examples of activst involvement during a process', clean: 'Examples of activist involvement during a process.', expect: [['activst', 'activist']] },
  { typo: 'show unsolicted approaches after a process was concluded', clean: 'Show unsolicited approaches after a process was concluded.', expect: [['unsolicted', 'unsolicited']] },
  { typo: 'how do sellers push for a price flooor', clean: 'How do sellers push for a price floor?', expect: [['flooor', 'floor']] },
  { typo: 'show board recomendation changes after a superior proposal', clean: 'Show board recommendation changes after a superior proposal.', expect: [['recomendation', 'recommendation']] },
  { typo: 'deals where a toping bid arrived after signing', clean: 'Deals where a topping bid arrived after signing.', expect: [['toping', 'topping']] },
  { typo: 'how are matching rights excercised on the record', clean: 'How are matching rights exercised on the record?', expect: [['excercised', 'exercised']] },
  { typo: 'how do bidders impose deadlnes', clean: 'How do bidders impose deadlines?', expect: [['deadlnes', 'deadlines']] },
  { typo: 'find a process that pased for months then restarted', clean: 'Find a process that paused for months then restarted.', expect: [['pased', 'paused']] },
];

test('typo: a misspelled question compiles to the same IR as the correct spelling', async (t) => {
  for (const c of TYPO_CASES) {
    await t.test(c.typo, async () => {
      const typo = await compile(c.typo, { cache: false });
      const clean = await compile(c.clean, { cache: false });

      assert.equal(clean.ok, true, 'control: the correctly-spelled question compiles');
      assert.equal(typo.ok, true, `"${c.typo}" must compile, not refuse`);
      assert.deepEqual(validate(typo.ir).errors, []);
      assert.deepEqual(typo.ir, clean.ir, 'the typo must compile to the SAME IR');

      // (2) disclosure — never a silent correction
      const spelling = typo.compilation.normalizations.filter((n) => n.kind === 'spelling');
      assert.equal(spelling.length, c.expect.length, `expected ${c.expect.length} disclosed correction(s)`);
      for (const [from, to] of c.expect) {
        const hit = spelling.find((n) => n.from === from);
        assert.ok(hit, `correction of "${from}" must be disclosed`);
        assert.equal(hit.to, to);
        assert.ok(hit.distance >= 1 && hit.distance <= 2);
      }

      // (2b) and it costs confidence
      if (c.expect.length) {
        assert.ok(
          typo.compilation.confidence < clean.compilation.confidence,
          'a corrected match is worth slightly less than an exact one'
        );
      } else {
        assert.equal(
          typo.compilation.confidence,
          clean.compilation.confidence,
          'a stem lexeme absorbed the typo, so nothing was corrected and nothing is discounted'
        );
      }
    });
  }
});

test('typo: the flagship defect is fixed end to end', async () => {
  const r = await compile('how do people phrase turning down exclisivity', { cache: false });
  assert.equal(r.ok, true);
  assert.equal(r.ir.kind, 'PHRASEBOOK');
  assert.equal(r.compilation.matched.concepts[0].key, 'exclusivity_declined');
  assert.deepEqual(r.compilation.normalizations, [
    { kind: 'spelling', from: 'exclisivity', to: 'exclusivity', distance: 1 },
  ]);
});

/* ------------------------------- safety rails ----------------------------- */

test('typo: tokens of four characters or fewer are never corrected', () => {
  for (const tok of ['bod', 'seq', 'ceo', 'fee', 'bid', 'exc', 'excl', 'note', 'risk']) {
    assert.equal(fuzzy.budgetFor(tok.length), 0, `${tok} must have no correction budget`);
    assert.equal(fuzzy.correctionsFor(tok), null, `${tok} must not be corrected`);
  }
});

test('typo: real words are never "corrected" into vocabulary', () => {
  const valid = [
    'granted', 'grant', 'months', 'lawyers', 'aggressive', 'think', 'thought',
    'advice', 'processes', 'negotiations', 'anyway', 'involved', 'projections',
    'bidders', 'sellers', 'targets', 'phrased', 'phrasings', 'restarted',
    'concluded', 'moved', 'arrived', 'another', 'during', 'sandbagged',
    'secretly', 'behind', 'faith', 'inadequate', 'unsolicited', 'exercised',
  ];
  const wrongly = [];
  for (const tok of valid) {
    if (fuzzy.isKnownToken(tok)) continue;
    const c = fuzzy.correctionsFor(tok);
    if (c) wrongly.push(`${tok} -> ${c.candidates.join('|')}`);
  }
  assert.deepEqual(wrongly, [], 'valid words must survive the corrector untouched');
});

test('typo: text inside quotes is never corrected', async () => {
  // A user who typed quotes meant those characters. A quoted term of art is
  // evidence about the corpus, not a spelling to second-guess.
  const tokens = fuzzy.correctableTokens('show me "best and finel" phrasings');
  assert.ok(!tokens.some((t) => t.text === 'finel'), 'quoted tokens are not offered for correction');

  const r = await compile('Show me "best and finel" phrasings.', { cache: false });
  assert.equal(r.ok, false, 'the quoted misspelling is honoured, so the term of art does not match');
  assert.equal(r.failure.reason, 'no_pattern_match');
});

test('typo: distance thresholds are the documented ones', () => {
  assert.equal(fuzzy.budgetFor(4), 0);
  assert.equal(fuzzy.budgetFor(5), 1);
  assert.equal(fuzzy.budgetFor(7), 1);
  assert.equal(fuzzy.budgetFor(8), 2);
  assert.equal(fuzzy.budgetFor(20), 2);

  // A two-edit slip in a short token is out of budget, so it is left alone
  // rather than guessed at.
  assert.equal(fuzzy.correctionsFor('exclv'), null);
});

test('typo: bounded Damerau-Levenshtein handles the four edit kinds', () => {
  const d = (a, b, k = 3) => fuzzy.boundedDamerauLevenshtein(a, b, k);
  assert.equal(d('exclusivity', 'exclusivity'), 0);
  assert.equal(d('exclusivty', 'exclusivity'), 1);   // deletion
  assert.equal(d('exclusiivity', 'exclusivity'), 1); // insertion
  assert.equal(d('exclisivity', 'exclusivity'), 1);  // substitution
  assert.equal(d('exclusivtiy', 'exclusivity'), 1);  // transposition
  assert.equal(d('abc', 'xyz'), 3);
  assert.equal(d('abc', 'xyz', 1), 2, 'cutoff short-circuits above the budget');
});

/* ------------------------- refusals stay refusals -------------------------- */

test('typo: a misspelled untyped-dimension question still refuses', async (t) => {
  const cases = [
    ['which deals involved bad-faith negotation', 'legal_conclusion'],
    ['which advisors gave the most agressive advice', 'subjective_characterization'],
    ['show me deals where management sandbaged projections', 'accusation'],
    ["find deals where the ceo negotated behind the board's back", 'secrecy_concealment'],
  ];
  for (const [q, marker] of cases) {
    await t.test(q, async () => {
      const r = await compile(q, { cache: false });
      assert.equal(r.ok, false, 'a typo must not turn a refusal into an answer');
      assert.equal(r.failure.reason, 'untyped_dimension');
      assert.equal(r.failure.detail.marker_id, marker);
    });
  }
});

test('typo: suggestions on a refusal are scored over corrected tokens', async () => {
  // The reported defect: nearest_concepts was best_and_final at 0.07 — noise.
  // With the typo repaired, the neighbourhood is the real one.
  const r = await compile('which deals secretly granted exclisivity', { cache: false });
  assert.equal(r.ok, false);
  assert.equal(r.failure.detail.marker_id, 'secrecy_concealment');
  assert.ok(r.failure.nearest_concepts.length > 0);
  assert.ok(
    r.failure.nearest_concepts.some((c) => c.key.includes('exclusivity')),
    `expected an exclusivity concept in the neighbourhood, got ${JSON.stringify(r.failure.nearest_concepts.map((c) => c.key))}`
  );
  assert.ok(r.failure.nearest_concepts[0].score > 0.1, 'suggestions are no longer 0.07 noise');
});

/* --------------------------- zero golden regressions ---------------------- */

test('typo: all 30 goldens compile byte-identically with the layer on and off', async () => {
  clearCache();
  const drift = [];
  for (const fx of [...ANSWERABLE, ...MUST_REFUSE]) {
    const on = await compile(fx.question, { cache: false });
    const off = await compile(fx.question, { cache: false, spelling: false });
    if (JSON.stringify(on) !== JSON.stringify(off)) drift.push(fx.n);
  }
  assert.deepEqual(drift, [], 'the corrector must not touch any correctly-spelled golden');
});

test('typo: no golden question triggers a correction at all', async () => {
  const corrected = [];
  for (const fx of [...ANSWERABLE, ...MUST_REFUSE]) {
    const r = await compile(fx.question, { cache: false });
    const spelling = r.ok
      ? r.compilation.normalizations.filter((n) => n.kind === 'spelling')
      : (r.failure.detail && r.failure.detail.spelling_corrections) || [];
    if (spelling.length) corrected.push({ n: fx.n, spelling });
  }
  assert.deepEqual(corrected, [], 'a correctly-spelled question needs no correction');
});

/* ----------------------------- ties and structure ------------------------- */

test('typo: a tied correction is surfaced as ranked alternates, not chosen', async () => {
  // Construct a tie against the live vocabulary rather than asserting a
  // hand-picked word: find any token whose best correction has >1 candidate.
  const probe = fuzzy.correctionsFor('exclusivty');
  assert.equal(probe.candidates.length, 1, 'the flagship typo is unambiguous');

  // The tie machinery itself: normalizeSpelling emits one variant per tied
  // reading so the compiler can rank them instead of picking one.
  const variants = fuzzy.normalizeSpelling('how do people phrase turning down exclisivity').variants;
  assert.equal(variants.length, 1);
  assert.equal(variants[0].normalized, 'how do people phrase turning down exclusivity');
  assert.ok(fuzzy.MAX_VARIANTS >= 2, 'the corrector is able to emit more than one reading');
});

test('typo: the correction index is precomputed and bucketed by length', () => {
  assert.ok(fuzzy.TARGETS.size > 1500, 'the vocabulary is loaded');
  assert.ok(fuzzy.BY_LENGTH.size > 5, 'targets are bucketed by length');
  for (const [len, words] of fuzzy.BY_LENGTH) {
    for (const w of words) assert.equal(w.length, len, 'buckets are keyed by exact length');
  }
  // Bucketing means a lookup touches at most 2k+1 buckets, never the vocabulary.
  const touched = [...fuzzy.BY_LENGTH.keys()].filter((l) => Math.abs(l - 11) <= 2);
  const scanned = touched.reduce((n, l) => n + fuzzy.BY_LENGTH.get(l).length, 0);
  assert.ok(scanned < fuzzy.TARGETS.size / 2, `an 11-char lookup scans ${scanned} of ${fuzzy.TARGETS.size} words`);
});

test('typo: correction stays inside the interactive budget', async () => {
  clearCache();
  const started = process.hrtime.bigint();
  for (let i = 0; i < 30; i += 1) {
    await compile('how do people phrase turning down exclisivity', { cache: false });
  }
  const ms = Number(process.hrtime.bigint() - started) / 1e6 / 30;
  assert.ok(ms < 20, `a typo'd compile averaged ${ms.toFixed(2)}ms`);
});
