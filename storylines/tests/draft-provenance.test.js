const test = require('node:test');
const assert = require('node:assert');
const { runCitationGuard, citedLineNumbers, classifyGrounding } = require('../lib/draft/provenance');

const BY_LINE = new Map([
  [1, { text: 'September 10, 2015 — Shire called Dyax with an unsolicited $33.50 per share cash proposal.' }],
  [2, { text: 'October 9, 2015 — Dyax and Shire entered into a confidentiality agreement with a standstill.' }],
  [7, { text: 'Counsel advised the board to reject the offer.' }],
]);
const FLAGGED = new Set([7]);
const FACTS = { target: 'Dyax Corp.', bidder: 'Shire plc', structure: 'one-step merger', announceDate: '2015-11-02' };

function draftOf(...sentences) {
  return { paragraphs: [{ sentences }] };
}

test('cited, grounded sentence passes with HIGH/MEDIUM confidence', () => {
  const g = runCitationGuard({
    draft: draftOf({
      text: 'On September 10, 2015, Shire contacted Dyax with an unsolicited proposal of $33.50 per share in cash.',
      cites: [1],
    }),
    byLine: BY_LINE,
    flaggedSet: FLAGGED,
    dealFacts: FACTS,
  });
  assert.strictEqual(g.sentencesChecked, 1);
  assert.strictEqual(g.sentencesFlagged, 0);
  assert.ok(['HIGH', 'MEDIUM'].includes(g.footnotes[0].confidence));
  assert.ok(['verbatim', 'paraphrase'].includes(g.footnotes[0].basis));
});

test('uncited sentence fails part 1', () => {
  const g = runCitationGuard({
    draft: draftOf({ text: 'The parties signed a merger agreement.', cites: [] }),
    byLine: BY_LINE, flaggedSet: FLAGGED, dealFacts: FACTS,
  });
  assert.strictEqual(g.sentencesFlagged, 1);
  assert.match(g.footnotes[0].guard_reasons.join(' '), /no citation/);
});

test('cite to nonexistent or privilege-flagged line fails', () => {
  const g = runCitationGuard({
    draft: draftOf(
      { text: 'Something happened.', cites: [42] },
      { text: 'The board considered advice.', cites: [7] }
    ),
    byLine: BY_LINE, flaggedSet: FLAGGED, dealFacts: FACTS,
  });
  assert.strictEqual(g.sentencesFlagged, 2);
  assert.match(g.footnotes[0].guard_reasons.join(' '), /does not resolve/);
  assert.match(g.footnotes[1].guard_reasons.join(' '), /privilege-flagged/);
});

test('date not present in cited sources fails part 2', () => {
  const g = runCitationGuard({
    draft: draftOf({ text: 'On March 3, 2016, Shire called Dyax with a proposal.', cites: [1] }),
    byLine: BY_LINE, flaggedSet: FLAGGED, dealFacts: FACTS,
  });
  assert.strictEqual(g.sentencesFlagged, 1);
  assert.match(g.footnotes[0].guard_reasons.join(' '), /March 3, 2016/);
});

test('deal-fact cites resolve and support intro sentences', () => {
  const g = runCitationGuard({
    draft: draftOf({
      text: 'This section describes the background of the merger between Dyax Corp. and Shire plc.',
      cites: ['deal_facts.target', 'deal_facts.bidder'],
    }),
    byLine: BY_LINE, flaggedSet: FLAGGED, dealFacts: FACTS,
  });
  assert.strictEqual(g.sentencesFlagged, 0);
});

test('unrelated content classifies as inferred with LOW confidence', () => {
  const { basis } = classifyGrounding(
    'The special committee retained independent advisors to run a full market check across twelve parties.',
    BY_LINE.get(2).text
  );
  assert.strictEqual(basis, 'inferred');
});

test('citedLineNumbers collects chronology sources only', () => {
  const g = runCitationGuard({
    draft: draftOf({ text: 'On October 9, 2015, Dyax and Shire entered into a confidentiality agreement.', cites: [2, 'deal_facts.target'] }),
    byLine: BY_LINE, flaggedSet: FLAGGED, dealFacts: FACTS,
  });
  assert.deepStrictEqual([...citedLineNumbers(g.footnotes)], [2]);
});
