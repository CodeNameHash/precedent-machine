// Three-part hallucination guard unit tests (PLAN.md non-negotiable #5).
// Verbatim spans come from docs/spec/wp/APPENDIX-fixtures.md (test-only data).

const test = require('node:test');
const assert = require('node:assert');

const { runGuard, locateSpan, actorMatchesSpan, normalizeForMatch } = require('../lib/extract/guard');
const { parseDateExpression, renderDateStrings } = require('../lib/extract/dates');

const DYAX_CENTERVIEW_SPAN = 'A representative of Centerview confirmed for the board of directors that it had done no prior work for Shire and was not engaged on any current assignment for Shire. In addition, a representative of Centerview reviewed its prior relationships and work for the other parties who had been identified as potentially interested parties in a transaction with Dyax, and confirmed that neither Centerview nor any of the members of the Centerview team working with Dyax owned any securities in Dyax, Shire';

const REDFIN_LETTER_SPAN = 'On February 19, 2025, representatives of Goldman Sachs sent Redfin a customary disclosure letter regarding its relationships with Rocket and other relevant parties.';

test('guard passes fixture: dyax_centerview_conflict_cleared (undated, actor in span)', () => {
  const { passed, reasons } = runGuard({
    event_type: 'financial_advisor_conflict_cleared',
    date_start: null,
    date_end: null,
    date_expression: null,
    verbatim_span: DYAX_CENTERVIEW_SPAN,
    actors: [{ name: 'Centerview', role: 'target_financial_advisor' }],
  });
  assert.equal(passed, true, reasons.join(';'));
});

test('guard passes fixture: redfin_disclosure_letter (date + actors in span)', () => {
  const { passed, reasons } = runGuard({
    date_start: '2025-02-19',
    date_end: '2025-02-19',
    date_expression: 'February 19, 2025',
    verbatim_span: REDFIN_LETTER_SPAN,
    actors: [
      { name: 'Goldman Sachs', role: 'target_financial_advisor' },
      { name: 'Redfin', role: 'target' },
      { name: 'Rocket', role: 'bidder' },
    ],
  });
  assert.equal(passed, true, reasons.join(';'));
});

test('guard fails when the date is not in the span', () => {
  const { passed, reasons } = runGuard({
    date_start: '2025-03-04',
    date_expression: null,
    verbatim_span: REDFIN_LETTER_SPAN,
    actors: [{ name: 'Goldman Sachs' }],
  });
  assert.equal(passed, false);
  assert.ok(reasons.includes('date_not_in_span'));
});

test('guard fails when no actor is in the span', () => {
  const { passed, reasons } = runGuard({
    date_start: null,
    date_expression: null,
    verbatim_span: 'the parties discussed timing and next steps at length.',
    actors: [{ name: 'Centerview' }],
  });
  assert.equal(passed, false);
  assert.ok(reasons.includes('actor_not_in_span'));
});

test('guard fails an event with zero actors', () => {
  const { passed, reasons } = runGuard({
    verbatim_span: REDFIN_LETTER_SPAN,
    date_expression: 'February 19, 2025',
    actors: [],
  });
  assert.equal(passed, false);
  assert.ok(reasons.includes('actor_not_in_span'));
});

test('guard fails spans over 800 chars', () => {
  const { passed, reasons } = runGuard({
    verbatim_span: `On January 5, 2025, Acme ${'x'.repeat(800)}`,
    date_expression: 'January 5, 2025',
    actors: [{ name: 'Acme' }],
  });
  assert.equal(passed, false);
  assert.ok(reasons.includes('span_exceeds_800_chars'));
});

test('guard: date_expression alone satisfies the date check', () => {
  const { passed } = runGuard({
    date_expression: 'early April 2015',
    verbatim_span: 'In early April 2015, representatives of Centerview contacted the board.',
    actors: [{ name: 'Centerview' }],
  });
  assert.equal(passed, true);
});

test('guard: multiple failures produce multiple reasons', () => {
  const { passed, reasons } = runGuard({
    date_start: '2020-01-01',
    verbatim_span: 'b'.repeat(801),
    actors: [{ name: 'Acme' }],
  });
  assert.equal(passed, false);
  assert.deepEqual(
    reasons.sort(),
    ['actor_not_in_span', 'date_not_in_span', 'span_exceeds_800_chars'].sort()
  );
});

test('actorMatchesSpan handles collective pseudonyms and leading tokens', () => {
  const span = normalizeForMatch(
    'the board of directors confirmed again that there were no conflicts of interest among the directors that would prevent any director from complying with his or her fiduciary duties.'
  );
  assert.equal(actorMatchesSpan('Board (Dyax)', span), true);
  const gs = normalizeForMatch('representatives of Goldman Sachs sent a letter');
  assert.equal(actorMatchesSpan('Goldman Sachs & Co. LLC', gs), true);
  assert.equal(actorMatchesSpan('Party A', gs), false);
});

test('actorMatchesSpan: pseudonym must appear whole', () => {
  const span = normalizeForMatch('a potential joint venture partner that we refer to as "Party D" requested that the Company enter into an exclusivity agreement with Party D');
  assert.equal(actorMatchesSpan('Party D', span), true);
  assert.equal(actorMatchesSpan('Party B', span), false);
});

test('locateSpan finds exact offsets and tolerates whitespace drift', () => {
  const source = `preamble text here. ${REDFIN_LETTER_SPAN} trailing text.`;
  const loc = locateSpan(source, 1000, REDFIN_LETTER_SPAN);
  assert.ok(loc);
  assert.equal(loc.exact, true);
  assert.equal(loc.char_start, 1000 + source.indexOf('On February'));
  assert.equal(source.slice(loc.char_start - 1000, loc.char_end - 1000), REDFIN_LETTER_SPAN);

  const drifted = REDFIN_LETTER_SPAN.replace('Goldman Sachs sent', 'Goldman  Sachs\nsent');
  const loc2 = locateSpan(`abc ${drifted}`, 0, REDFIN_LETTER_SPAN);
  assert.ok(loc2);
  assert.equal(loc2.exact, false);
});

test('locateSpan returns null for text not in source', () => {
  assert.equal(locateSpan('some source text', 0, 'entirely fabricated quote'), null);
});

test('parseDateExpression normalizes common forms', () => {
  assert.deepEqual(parseDateExpression('February 19, 2025'), { start: '2025-02-19', end: '2025-02-19' });
  assert.deepEqual(parseDateExpression('December 21, 2025'), { start: '2025-12-21', end: '2025-12-21' });
  assert.deepEqual(parseDateExpression('April 2015'), { start: '2015-04-01', end: '2015-04-30' });
  assert.deepEqual(parseDateExpression('early April 2015'), { start: '2015-04-01', end: '2015-04-10' });
  assert.deepEqual(parseDateExpression('late February 2024'), { start: '2024-02-21', end: '2024-02-29' });
  assert.deepEqual(parseDateExpression('throughout 2023'), { start: '2023-01-01', end: '2023-12-31' });
  assert.equal(parseDateExpression('shortly thereafter'), null);
});

test('renderDateStrings covers filing-style date renderings', () => {
  const r = renderDateStrings('2025-02-19');
  assert.ok(r.includes('February 19, 2025'));
  assert.ok(r.includes('February 19'));
  assert.ok(r.includes('19 February 2025'));
});

test('actorMatchesSpan: surname fallback verifies honorific-cited individuals', () => {
  const span = normalizeForMatch('On August 25, 2020, Mr. Hughes had a conversation with Mr. Kramer and Mr. Wells.');
  assert.equal(actorMatchesSpan('Bradley Hughes', span), true);
  assert.equal(actorMatchesSpan('Richard Kramer', span), true);
  assert.equal(actorMatchesSpan('Jonathan Smith', span), false);
  const messrs = normalizeForMatch('Messrs. Zamansky and Phillips subsequently had a call on November 30, 2020');
  assert.equal(actorMatchesSpan('Mr. Phillips', messrs), true);
  // Generic tokens never match on their own.
  assert.equal(actorMatchesSpan('The Special Committee', normalizeForMatch('the committee met')), false);
});

test('locateSpan: curly-vs-straight punctuation folds without shifting offsets', () => {
  const source = 'On March 2, 2015, the Company’s counsel reviewed Brookfield’s request — including the “no-shop” provision.';
  // Model transcribed with straight quotes and a plain dash.
  const span = "the Company's counsel reviewed Brookfield's request - including the \"no-shop\" provision.";
  const loc = locateSpan(source, 5000, span);
  assert.ok(loc, 'folded match should locate');
  assert.equal(loc.exact, false);
  assert.equal(loc.char_start, 5000 + source.indexOf('the Company'));
  assert.equal(loc.char_end - loc.char_start, span.length);
  // Verbatim citation still required: paraphrase must NOT match.
  assert.equal(locateSpan(source, 0, 'counsel examined the no-shop clause'), null);
});
