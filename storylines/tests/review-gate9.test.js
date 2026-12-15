// WP10 / PLAN.md MVP gate 9: a draft chronology with three intentionally
// planted issues — a date inversion, an undefined party, a privileged
// quote — must be flagged, each in the CORRECT review section.
//
// Runs entirely from checked-in fixtures (public EDGAR-derived data): no
// DB, no LLM. The draft is a structured export, so parsing — and therefore
// the whole review — is deterministic. Fixtures regenerate via
// scripts/export-review-fixtures.js, which self-verifies before writing.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { reviewChronology, renderMarkdown } = require('../lib/review/review');
const { loadRulePack } = require('../lib/rules/loader');

const FIXTURES = path.join(__dirname, 'fixtures', 'review');
const snapshot = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'corpus-snapshot.json'), 'utf8'));
const draftFixture = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'covance-draft.json'), 'utf8'));

async function runReview() {
  return reviewChronology({
    draft: draftFixture.items,
    dealFacts: draftFixture.dealFacts,
    corpusCtxs: snapshot.ctxs,
    rules: loadRulePack(),
    corpusFires: snapshot.corpusFires,
  });
}

test('gate 9: all three planted issues flagged, each in the correct section', async () => {
  const review = await runReview();
  const planted = draftFixture._planted;
  const { sequence, ambiguity, privilege } = review.sections;

  // 1. Date inversion -> Section 2 (sequence issues), deterministic code.
  const inversions = sequence.issues.filter((i) => i.type === 'date_inversion');
  assert.strictEqual(inversions.length, 1, 'exactly one planted date inversion');
  assert.strictEqual(inversions[0].line, planted.date_inversion.line);
  assert.strictEqual(inversions[0].prior_line, planted.date_inversion.prior_line);

  // 2. Undefined party -> Section 3 (ambiguity flags).
  const undef = ambiguity.flags.filter((f) => f.type === 'undefined_party');
  assert.strictEqual(undef.length, 1, 'exactly one undefined party');
  assert.strictEqual(undef[0].party, planted.undefined_party.party);
  assert.strictEqual(undef[0].line, planted.undefined_party.line);

  // 3. Privileged quote -> Section 4 (privilege risk), RED with a rewrite.
  const reds = privilege.lines.filter((l) => l.level === 'RED');
  assert.strictEqual(reds.length, 1, 'exactly one RED line');
  assert.strictEqual(reds[0].line, planted.privileged_quote.line);
  assert.ok(reds[0].rewrite, 'RED line carries a rewrite suggestion');
});

test('gate 9: planted issues do not leak into the wrong sections', async () => {
  const review = await runReview();
  const planted = draftFixture._planted;
  const { sequence, ambiguity, privilege } = review.sections;

  // The privileged line is not a sequence issue; the inverted line is not RED;
  // the undefined party is not a privilege flag.
  assert.ok(!sequence.issues.some((i) => i.line === planted.privileged_quote.line));
  const invertedPriv = privilege.lines.find((l) => l.line === planted.date_inversion.line);
  assert.notStrictEqual(invertedPriv.level, 'RED');
  const partyPriv = privilege.lines.find((l) => l.line === planted.undefined_party.line);
  assert.notStrictEqual(partyPriv.level, 'RED');
  assert.ok(!ambiguity.flags.some((f) => f.type === 'undefined_party' && f.line === planted.privileged_quote.line));
});

test('gate 9: review is deterministic (two runs, identical output)', async () => {
  const [a, b] = [await runReview(), await runReview()];
  assert.deepStrictEqual(a, b);
});

test('all six review dimensions produce output for the Covance draft', async () => {
  const review = await runReview();
  const s = review.sections;

  assert.ok(s.coverage.rows.length >= 5, 'coverage matrix has canonical rows');
  assert.ok(s.coverage.rows.every((r) => ['yes', 'partial', 'no'].includes(r.in_draft)));
  assert.ok(s.sequence.issues.length >= 1);
  assert.ok(s.ambiguity.flags.length >= 1);
  assert.ok(s.privilege.counts.GREEN > 0 && s.privilege.counts.RED === 1);
  assert.ok(Array.isArray(s.storylines.fires));
  assert.ok(s.comparators.byType.length >= 3, 'comparators cover the draft event types');

  // Evidence-quality gate: every available comparator carries a citation.
  for (const t of s.comparators.byType) {
    if (!t.available) {
      assert.match(t.note, /No corpus comparator available/);
      continue;
    }
    for (const c of t.comparators) {
      assert.ok(c.verbatim_span, `comparator span for ${t.event_type}`);
      assert.ok(c.filing_version_id, `comparator filing_version for ${t.event_type}`);
      assert.notStrictEqual(c.deal_id, draftFixture.dealFacts.deal_id, 'never compares the deal to itself');
    }
  }
});

test('markdown review document renders all six sections + watermark', async () => {
  const review = await runReview();
  const md = renderMarkdown(review);
  assert.match(md, /ATTORNEY WORK PRODUCT/);
  for (const heading of [
    '## 1. Coverage matrix',
    '## 2. Sequence issues',
    '## 3. Ambiguity flags',
    '## 4. Privilege risk',
    '## 5. Storyline preview',
    '## 6. Corpus comparators',
  ]) {
    assert.ok(md.includes(heading), heading);
  }
  assert.match(md, /date inversion/);
  assert.match(md, /Party C/);
  assert.match(md, /\*\*RED\*\*/);
});

test('revised draft removes the RED line and marks the inverted date', async () => {
  const review = await runReview();
  const planted = draftFixture._planted;
  const revised = review.revised_draft;
  assert.strictEqual(revised.length, review.items.length);
  assert.match(revised[planted.privileged_quote.line - 1], /REMOVED — privilege RED/);
  assert.match(revised[planted.date_inversion.line - 1], /CHECK DATE/);
});
