const test = require('node:test');
const assert = require('node:assert');
const { parseLlmObject, guardParsedItems } = require('../lib/draft/parse');
const { lineMap, splitChronology } = require('../lib/draft/chronology');

test('parseLlmObject strips fences and falls back to outer braces', () => {
  assert.ok(parseLlmObject('```json\n{"items":[]}\n```', 'items'));
  assert.ok(parseLlmObject('noise {"items":[{"line_no":1}]} trailing', 'items'));
  assert.strictEqual(parseLlmObject('not json', 'items'), null);
  assert.strictEqual(parseLlmObject('{"other": []}', 'items'), null);
});

const LINES = splitChronology(
  '- September 10, 2015 — Shire called Dyax with a $33.50 per share proposal.\n' +
    '- October 9, 2015 — Dyax and Shire entered into a confidentiality agreement.'
);
const BY_LINE = lineMap(LINES);

test('guard keeps a well-grounded item', () => {
  const { items, rejected } = guardParsedItems(
    [
      {
        line_no: 1,
        date_start: '2015-09-10',
        date_end: '2015-09-10',
        date_expression: 'September 10, 2015',
        actors: ['Shire', 'Dyax'],
        description: 'Shire made an unsolicited proposal.',
        event_type: 'outreach_by_bidder',
        background_relevant: true,
      },
    ],
    BY_LINE
  );
  assert.strictEqual(rejected.length, 0);
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].date_start, '2015-09-10');
  assert.deepStrictEqual(items[0].actors, ['Shire', 'Dyax']);
});

test('guard rejects items citing nonexistent lines', () => {
  const { items, rejected } = guardParsedItems(
    [{ line_no: 99, description: 'ghost', actors: [] }],
    BY_LINE
  );
  assert.strictEqual(items.length, 0);
  assert.strictEqual(rejected.length, 1);
  assert.match(rejected[0].reason, /line 99/);
});

test('guard drops dates not traceable to the cited line', () => {
  const { items } = guardParsedItems(
    [
      {
        line_no: 2,
        date_start: '2015-12-25',
        date_expression: 'December 25, 2015',
        actors: [],
        description: 'NDA signed.',
        event_type: 'nda_signed',
      },
    ],
    BY_LINE
  );
  assert.strictEqual(items[0].date_start, null);
  assert.strictEqual(items[0].date_expression, null);
  assert.ok(items[0].guard_notes.length >= 1);
});

test('guard drops actors absent from the line and invalid event types', () => {
  const { items } = guardParsedItems(
    [
      {
        line_no: 1,
        actors: ['Shire', 'Goldman Sachs'],
        description: 'Proposal call.',
        event_type: 'made_up_type',
      },
    ],
    BY_LINE
  );
  assert.deepStrictEqual(items[0].actors, ['Shire']);
  assert.strictEqual(items[0].event_type, null);
});
