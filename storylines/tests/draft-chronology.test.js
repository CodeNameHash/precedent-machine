const test = require('node:test');
const assert = require('node:assert');
const { splitChronology, lineMap } = require('../lib/draft/chronology');

test('splitChronology numbers by original line position and strips bullets', () => {
  const text = '- March 1, 2026 — first contact\n\n2. Board met on March 5, 2026\n   * NDA signed\n';
  const lines = splitChronology(text);
  assert.deepStrictEqual(
    lines.map((l) => l.line_no),
    [1, 3, 4]
  );
  assert.strictEqual(lines[0].text, 'March 1, 2026 — first contact');
  assert.strictEqual(lines[1].text, 'Board met on March 5, 2026');
  assert.strictEqual(lines[2].text, 'NDA signed');
});

test('splitChronology handles CRLF and blank-only input', () => {
  assert.strictEqual(splitChronology('a\r\nb').length, 2);
  assert.strictEqual(splitChronology('\n\n  \n').length, 0);
});

test('lineMap resolves by line_no', () => {
  const lines = splitChronology('x\ny');
  assert.strictEqual(lineMap(lines).get(2).text, 'y');
});
