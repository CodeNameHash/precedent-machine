const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeHtml, parseHeadings, NORMALIZER_VERSION } = require('../lib/normalize');

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');
}

test('deterministic: same input bytes produce identical text and offsets', () => {
  const html = fixture('defm14a-modern.html');
  const a = normalizeHtml(html);
  const b = normalizeHtml(html);
  assert.strictEqual(a.text, b.text);
  assert.deepStrictEqual(a.headings, b.headings);
  assert.strictEqual(NORMALIZER_VERSION, 'normalize-v2');
});

test('explicit h tags map to their level', () => {
  const { headings } = normalizeHtml('<h2>Section One</h2><p>Body text here.</p>');
  assert.strictEqual(headings.length, 1);
  assert.strictEqual(headings[0].level, 2);
  assert.strictEqual(headings[0].text, 'Section One');
});

test('bold short line without sentence punctuation becomes level 4', () => {
  const { headings, text } = normalizeHtml(
    '<div style="font-weight:bold">Background of the Merger</div><p>The parties met and discussed the transaction at length.</p>'
  );
  assert.strictEqual(headings.length, 1);
  assert.strictEqual(headings[0].level, 4);
  assert.ok(text.includes('<h_synth level=4>Background of the Merger</h_synth>'));
});

test('bold line ending in sentence punctuation stays body text', () => {
  const { headings } = normalizeHtml('<p><b>The merger was approved.</b></p>');
  assert.strictEqual(headings.length, 0);
});

test('Item headings keep heading status despite trailing period', () => {
  const { headings } = normalizeHtml('<div style="font-weight:bold">Item 4. The Solicitation or Recommendation.</div><p>Body.</p>');
  assert.strictEqual(headings.length, 1);
});

test('uppercase-styled short line becomes level 3', () => {
  const { headings } = normalizeHtml(
    '<div style="text-transform: uppercase">Background of the offer</div><p>Enough body text follows this heading to be a paragraph.</p>'
  );
  assert.strictEqual(headings[0].level, 3);
});

test('old-school <b> ALL CAPS heading (2014-2018 plain HTML) becomes level 3', () => {
  const { headings } = normalizeHtml('<P ALIGN="CENTER"><B>BACKGROUND OF THE MERGER</B></P><P>Body follows.</P>');
  assert.strictEqual(headings.length, 1);
  assert.strictEqual(headings[0].level, 3);
  assert.strictEqual(headings[0].text, 'BACKGROUND OF THE MERGER');
});

test('bare ALL-CAPS standalone line falls back to level 4', () => {
  const { headings } = normalizeHtml('<p>TABLE OF CONTENTS</p><p>Regular body text sentence follows here.</p>');
  assert.strictEqual(headings.length, 1);
  assert.strictEqual(headings[0].level, 4);
});

test('bold standalone table cell becomes level 5', () => {
  const html = '<table><tr><td><b>Background of the Merger</b></td><td></td></tr><tr><td>Some ordinary row content in a cell</td><td>and a second cell</td></tr></table>';
  const { headings } = normalizeHtml(html);
  assert.strictEqual(headings.length, 1);
  assert.strictEqual(headings[0].level, 5);
});

test('large bold font becomes level 2', () => {
  const { headings } = normalizeHtml('<div style="font-size:18pt;font-weight:bold">Proxy Statement</div><p>Body.</p>');
  assert.strictEqual(headings[0].level, 2);
});

test('script/style content is dropped; entities and nbsp normalize to plain text', () => {
  const { text } = normalizeHtml(
    '<style>.a{}</style><script>var x=1;</script><p>Gamma &amp; Co.&nbsp;&nbsp;rendered its opinion.</p>'
  );
  assert.strictEqual(text, 'Gamma & Co. rendered its opinion.');
});

test('parseHeadings round-trips emitted markers with identical offsets', () => {
  const { text, headings } = normalizeHtml(fixture('defm14a-modern.html'));
  const reparsed = parseHeadings(text);
  assert.deepStrictEqual(
    reparsed.map((h) => [h.level, h.text, h.start, h.end]),
    headings.map((h) => [h.level, h.text, h.start, h.end])
  );
  for (const h of reparsed) {
    assert.ok(text.slice(h.start, h.end).startsWith(`<h_synth level=${h.level}>`));
  }
});

test('heading text slice matches offsets in normalized text', () => {
  const { text, headings } = normalizeHtml(fixture('defm14a-old.html'));
  const bg = headings.find((h) => h.text === 'BACKGROUND OF THE MERGER');
  assert.ok(bg);
  assert.strictEqual(text.slice(bg.start, bg.end), `<h_synth level=${bg.level}>BACKGROUND OF THE MERGER</h_synth>`);
});

test('italic enumerated sub-item becomes level 5; italic body emphasis does not', () => {
  const { headings } = normalizeHtml(
    '<p style="font-weight:bold">Item 4. The Solicitation or Recommendation.</p>'
    + '<p><i>a. Background of the Offer and the Merger </i></p><p>The Board met many times.</p>'
    + '<p><i>b. Tender Offer. </i></p><p>Body.</p>'
    + '<p><span style="font-style:italic">Related Agreements</span></p>'
    + '<p>See <i>a. Background</i> above for the full account of the process.</p>'
  );
  assert.deepStrictEqual(
    headings.map((h) => [h.level, h.text]),
    [[4, 'Item 4. The Solicitation or Recommendation.'], [5, 'a. Background of the Offer and the Merger'], [5, 'b. Tender Offer.']]
  );
});
