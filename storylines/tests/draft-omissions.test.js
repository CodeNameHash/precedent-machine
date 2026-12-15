const test = require('node:test');
const assert = require('node:assert');
const { buildOmissionsLog } = require('../lib/draft/omissions');

const ITEMS = [
  { line_no: 1, source_text: 'Board met.', background_relevant: true, omit_reason: null },
  { line_no: 2, source_text: 'CEO discussed his retention package with the acquirer.', background_relevant: false, omit_reason: 'belongs in Interests of Directors and Officers' },
  { line_no: 3, source_text: 'CFO negotiated severance terms.', background_relevant: true, omit_reason: null },
  { line_no: 4, source_text: 'Something uncategorized happened.', background_relevant: true, omit_reason: null },
];

test('cited lines are excluded; omissions carry rationales by precedence', () => {
  const omissions = buildOmissionsLog({
    items: ITEMS,
    citedSet: new Set([1]),
    drafterOmissions: [{ line_no: 3, reason: 'compensation matter, not Background' }],
    flaggedLines: [],
  });
  assert.deepStrictEqual(omissions.map((o) => o.line_no), [2, 3, 4]);
  const byLine = Object.fromEntries(omissions.map((o) => [o.line_no, o]));
  assert.match(byLine[2].reason, /Interests of Directors/);
  assert.strictEqual(byLine[2].needs_review, false);
  assert.strictEqual(byLine[3].source, 'drafter');
  assert.strictEqual(byLine[4].reason, null);
  assert.strictEqual(byLine[4].needs_review, true, 'unaccounted omissions are never silent');
});

test('canned rationale fires on retention content without any other reason', () => {
  const omissions = buildOmissionsLog({
    items: [{ line_no: 5, source_text: 'Executive equity rollover discussed.', background_relevant: true, omit_reason: null }],
    citedSet: new Set(),
    drafterOmissions: [],
    flaggedLines: [],
  });
  assert.match(omissions[0].reason, /Interests of Directors/);
});

test('privilege-flagged lines appear in the log pointing at the review box', () => {
  const omissions = buildOmissionsLog({
    items: [],
    citedSet: new Set(),
    drafterOmissions: [],
    flaggedLines: [{ line_no: 9, text: 'Counsel advised rejection.', matches: ['attorney advice content'] }],
  });
  assert.strictEqual(omissions[0].source, 'privilege');
  assert.match(omissions[0].reason, /privilege scanner/);
});
