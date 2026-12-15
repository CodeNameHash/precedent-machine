const test = require('node:test');
const assert = require('node:assert');
const {
  splitSectionParagraphs,
  classifyParagraphs,
  classifyOne,
  EXTRACTABLE_CLASSES,
} = require('../lib/classify-paragraphs');
const { normalizeHtml } = require('../lib/normalize');
const { locateSections } = require('../lib/locate-sections');

// Verbatim spans from docs/spec/wp/APPENDIX-fixtures.md (test data only).
const FIXTURE_SPANS = {
  redfin_disclosure_letter:
    'On February 19, 2025, representatives of Goldman Sachs sent Redfin a customary disclosure letter regarding its relationships with Rocket and other relevant parties.',
  dyax_centerview_conflict_cleared:
    'A representative of Centerview confirmed for the board of directors that it had done no prior work for Shire and was not engaged on any current assignment for Shire.',
  covance_exclusivity:
    'LabCorp also requested a 45-day exclusivity period.',
};

test('date + actor anchored process paragraph classifies as event_paragraph', () => {
  const p =
    'On January 14, 2025, representatives of Parent contacted the chief executive officer of the company to express interest in a potential acquisition.';
  assert.strictEqual(classifyOne(p), 'event_paragraph');
});

test('disclosure-letter fixture classifies as related_party_paragraph (goes to extractor)', () => {
  assert.strictEqual(classifyOne(FIXTURE_SPANS.redfin_disclosure_letter), 'related_party_paragraph');
  assert.ok(EXTRACTABLE_CLASSES.has('related_party_paragraph'));
});

test('advisor clearance fixture classifies as related_party_paragraph', () => {
  assert.strictEqual(classifyOne(FIXTURE_SPANS.dyax_centerview_conflict_cleared), 'related_party_paragraph');
});

test('forward-looking boilerplate classifies as boilerplate_paragraph', () => {
  const p =
    'This proxy statement contains forward-looking statements that involve risks and uncertainties, and actual results may differ materially from those projected.';
  assert.strictEqual(classifyOne(p), 'boilerplate_paragraph');
});

test('interests summary classifies as interests_paragraph', () => {
  const p =
    'The directors and executive officers of the company may be deemed to have interests in the merger that are different from the interests of stockholders generally, including the treatment of equity awards.';
  assert.strictEqual(classifyOne(p), 'interests_paragraph');
});

test('undated market color classifies as context_paragraph', () => {
  const p =
    'The industry has experienced significant consolidation as scale has become increasingly important to compete effectively for large enterprise customers.';
  assert.strictEqual(classifyOne(p), 'context_paragraph');
});

test('splitSectionParagraphs: offsets are absolute and slice back to the text', () => {
  const html =
    '<div style="font-weight:bold">Background of the Merger</div>' +
    '<p>On January 14, 2025, representatives of Parent contacted the chief executive officer of the company to express interest in a potential acquisition of the company and to request a meeting to discuss a possible transaction.</p>' +
    '<p>On February 3, 2025, the board of directors held a special meeting with representatives of its outside legal counsel and financial advisor in attendance to discuss the indication of interest received from Parent and next steps.</p>';
  const { text, headings } = normalizeHtml(html);
  const { section_map } = locateSections(text, 'DEFM14A', headings);
  assert.ok(Array.isArray(section_map.background));
  const paragraphs = splitSectionParagraphs(text, section_map.background);
  assert.strictEqual(paragraphs.length, 2);
  for (const p of paragraphs) {
    assert.strictEqual(text.slice(p.char_start, p.char_end), p.text);
    assert.ok(!p.text.includes('<h_synth'), 'heading markers are not paragraphs');
  }
});

test('classifyParagraphs attaches classification + version; backend is pluggable', async () => {
  const paragraphs = [
    { char_start: 0, char_end: 10, text: FIXTURE_SPANS.covance_exclusivity },
  ];
  const rows = await classifyParagraphs(paragraphs);
  assert.strictEqual(rows.length, 1);
  assert.ok(rows[0].classification);
  assert.strictEqual(rows[0].classifier_version, 'heuristic-v1');

  const custom = await classifyParagraphs(paragraphs, {
    backend: (ps) => ps.map(() => 'context_paragraph'),
    version: 'llm-test-v0',
  });
  assert.strictEqual(custom[0].classification, 'context_paragraph');
  assert.strictEqual(custom[0].classifier_version, 'llm-test-v0');

  await assert.rejects(
    classifyParagraphs(paragraphs, { backend: () => [] }),
    /one class per paragraph/
  );
});
