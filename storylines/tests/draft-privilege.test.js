const test = require('node:test');
const assert = require('node:assert');
const { scanChronologyLines, scanText } = require('../lib/draft/privilege');

function lines(...texts) {
  return texts.map((t, i) => ({ line_no: i + 1, text: t }));
}

test('flags explicit privilege markers and counsel advice', () => {
  const { flagged, clean } = scanChronologyLines(
    lines(
      'March 1, 2026 — Board met to consider the proposal.',
      'Counsel advised the board to reject the offer. [PRIVILEGED]',
      'On the advice of counsel, the company stalled.',
      'Sullivan & Cromwell sent a draft merger agreement to Ropes & Gray.'
    )
  );
  assert.deepStrictEqual(flagged.map((f) => f.line_no), [2, 3]);
  assert.deepStrictEqual(clean.map((c) => c.line_no), [1, 4]);
  assert.ok(flagged[0].matches.length >= 1);
});

test('flags work product and strategy content', () => {
  const { flagged } = scanChronologyLines(
    lines('Memo circulated as attorney work product.', 'The walk-away price was set at $40.')
  );
  assert.strictEqual(flagged.length, 2);
});

test('does not flag ordinary counsel activity', () => {
  const { flagged } = scanChronologyLines(
    lines(
      'Dyax engaged Sullivan & Cromwell LLP as external M&A counsel.',
      'The parties negotiated the merger agreement.'
    )
  );
  assert.strictEqual(flagged.length, 0);
});

test('scanText catches privileged phrasing in generated output', () => {
  assert.ok(scanText('The board acted on the advice of counsel.').length >= 1);
  assert.strictEqual(scanText('The board approved the merger agreement.').length, 0);
});
