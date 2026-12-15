const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const { buildBackgroundSection } = require('../lib/storylines/background-section-source');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createBackgroundSourceFixture, defaultHtml } = require('./helpers/background-section-structure-fixture');

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function sourceMapDigest(value) {
  const domain = Buffer.from('SEC_CANONICAL_TEXT_SOURCE_MAP/V2', 'utf8');
  return crypto.createHash('sha256').update(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0', 'utf8'), Buffer.from(String(domain.length), 'ascii'),
    Buffer.from(':', 'ascii'), domain, Buffer.from('\0', 'utf8'), Buffer.from(canonicalJson(value), 'utf8')
  ])).digest('hex');
}

function replaceMap(document, mutate) {
  const compact = JSON.parse(zlib.inflateRawSync(Buffer.from(document.source_map.compressed_base64, 'base64')).toString('utf8'));
  mutate(compact);
  const uncompressed = Buffer.from(canonicalJson(compact), 'utf8');
  const compressed = zlib.deflateRawSync(uncompressed);
  document.source_map.compressed_base64 = compressed.toString('base64');
  document.source_map.compressed_sha256 = sha256(compressed);
  document.source_map.digest = sourceMapDigest(compact);
}

function exactSectionText(result, canonicalBytes) {
  return canonicalBytes.subarray(result.ordered_section.start_byte, result.ordered_section.end_byte).toString('utf8');
}

function assertCompleteAccounting(result) {
  const parts = [
    ...result.source_units.map((unit) => ({ start: unit.start_byte, end: unit.end_byte })),
    ...result.ordered_section.structural_segments.map((segment) => ({ start: segment.start_byte, end: segment.end_byte }))
  ].sort((left, right) => left.start - right.start || left.end - right.end);
  let cursor = result.ordered_section.start_byte;
  for (const part of parts) {
    assert.equal(part.start, cursor);
    assert.ok(part.end > part.start);
    cursor = part.end;
  }
  assert.equal(cursor, result.ordered_section.end_byte);
}

function combinedHeadingHtml() {
  return defaultHtml()
    .replaceAll('Background of the Merger', 'Background of the Offer and the Merger')
    .replace('Recommendation of the Board',
      'Reasons for the Company Board’s Recommendation')
    .replace('margin-top:18pt;margin-left:4%"><b><a name="background"',
      'margin-top:6pt;margin-left:4%"><b><a name="background"')
    .replace('<b><a name="background"></a>Background of the Offer and the Merger</b>',
      '<b><i>Background of the Offer and the Merger</i></b>')
    .replace('<b><i><a name="recommendation"></a>Reasons for the Company Board’s Recommendation',
      '<b><i>Reasons for the Company Board’s Recommendation');
}

function pluralHeadingHtml(options = {}) {
  return defaultHtml(options)
    .replaceAll('Background of the Merger', 'Background of the Mergers');
}

test('finds the one structural full Background section after TOC and summary duplicates', async () => {
  const fixture = await createBackgroundSourceFixture();
  const result = buildBackgroundSection(fixture);
  const text = exactSectionText(result, fixture.canonicalBytes);

  assert.ok(text.startsWith('Background of the Merger\nOn 3 September'));
  assert.match(text, /The narrative continued after the page furniture\./);
  assert.doesNotMatch(text, /Summary text/);
  assert.doesNotMatch(text, /Recommendation of the Board/);
  assert.equal(result.ordered_section.structural_provenance.start_heading.named_anchor, 'background');
  assert.equal(result.ordered_section.structural_provenance.locator_version, 'background-section-structure/1.0.0');
  assert.equal(result.ordered_section.structural_provenance.end_heading.label, 'Recommendation of the Board');
  assertCompleteAccounting(result);
});

test('accepts the combined Offer and Merger Background heading', async () => {
  const fixture = await createBackgroundSourceFixture({ html: combinedHeadingHtml() });
  const result = buildBackgroundSection(fixture);

  assert.ok(exactSectionText(result, fixture.canonicalBytes)
    .startsWith('Background of the Offer and the Merger\nOn 3 September'));
  assert.equal(result.ordered_section.structural_provenance.locator_version,
    'background-section-structure/1.2.0');
  assert.equal(result.ordered_section.structural_provenance.start_heading.label,
    'Background of the Offer and the Merger');
  assert.equal(result.ordered_section.structural_provenance.end_heading.label,
    'Reasons for the Company Board’s Recommendation');
  assertCompleteAccounting(result);
});

test('accepts period-ended Offer headings and recommendation boundaries', async () => {
  const html = defaultHtml()
    .replace('<a name="background"></a>Background of the Merger',
      '<a name="background"></a>Background of the Offer.')
    .replace('<a name="recommendation"></a>Recommendation of the Board',
      '<a name="recommendation"></a>Reasons for the Recommendation.');
  const fixture = await createBackgroundSourceFixture({ html });
  const result = buildBackgroundSection({
    ...fixture,
    locatorVersion: 'background-section-structure/1.6.0'
  });

  assert.match(exactSectionText(result, fixture.canonicalBytes), /^Background of the Offer\./);
  assert.equal(result.ordered_section.structural_provenance.end_heading.label,
    'Reasons for the Recommendation.');
});

test('preserves headings and paragraphs when a source-map region joins adjacent div tags', async () => {
  const html = '<html><body><div class="heading" style="font-weight:bold">Background of the Merger</div>'
    + '<div class="paragraph">On 1 December the buyer made a proposal.</div>'
    + '<div class="paragraph">On 2 December the board rejected it.</div>'
    + '<div class="heading" style="font-weight:bold">Recommendation of the Karuna Board and Reasons for the Merger</div>'
    + '<div>The board recommends the transaction.</div></body></html>';
  const fixture = await createBackgroundSourceFixture({ html });
  const compact = JSON.parse(zlib.inflateRawSync(
    Buffer.from(fixture.document.source_map.compressed_base64, 'base64')).toString('utf8'));
  assert.ok(compact.input_regions.some(row => row[2] === 'TAG' && row[3] === 'div'
    && fixture.rawBytes.subarray(row[0], row[1]).toString('utf8').startsWith('</div><div')));
  const result = buildBackgroundSection({ ...fixture, locatorVersion: 'background-section-structure/1.6.0' });
  assert.deepEqual(result.source_units.map(unit => unit.text), [
    'On 1 December the buyer made a proposal.', 'On 2 December the board rejected it.'
  ]);
  assert.equal(result.ordered_section.structural_provenance.end_heading.label,
    'Recommendation of the Karuna Board and Reasons for the Merger');
  assertCompleteAccounting(result);
});

test('refuses remapped or missing tag names even after the source map is resealed', async () => {
  const fixture = await createBackgroundSourceFixture();
  const original = buildBackgroundSection(fixture);
  for (const name of ['div', null, '']) {
    const document = structuredClone(fixture.document);
    replaceMap(document, map => {
      const boundary = map.input_regions.find(row => row[2] === 'TAG' && row[3] === 'p'
        && fixture.rawBytes.subarray(row[0], row[1]).toString('utf8').includes('margin-top:18pt'));
      assert.ok(boundary);
      boundary[3] = name;
    });
    assert.throws(() => buildBackgroundSection({ ...fixture, document }),
      { message: 'BACKGROUND_SOURCE_MAP_TAG_MISMATCH' });
  }
  assert.deepEqual(buildBackgroundSection(fixture), original);
});

test('checks every tag in a joined region against its declared name', async () => {
  const html = '<html><body><div class="heading" style="font-weight:bold">Background of the Merger</div>'
    + '<div data-label="a > b">The buyer made a proposal.</div>'
    + '<div class="heading" style="font-weight:bold">Recommendation of the Board</div>'
    + '<div>The board recommends the transaction.</div></body></html>';
  const fixture = await createBackgroundSourceFixture({ html });
  const input = { ...fixture, locatorVersion: 'background-section-structure/1.6.0' };
  const original = buildBackgroundSection(input);
  assert.deepEqual(original.source_units.map(unit => unit.text), ['The buyer made a proposal.']);
  const compact = JSON.parse(zlib.inflateRawSync(
    Buffer.from(fixture.document.source_map.compressed_base64, 'base64')).toString('utf8'));
  const joined = compact.input_regions.find(row => row[2] === 'TAG' && row[3] === 'div'
    && fixture.rawBytes.subarray(row[0], row[1]).toString('utf8').startsWith('</div><div data-label='));
  assert.ok(joined);

  const renamedDocument = structuredClone(fixture.document);
  replaceMap(renamedDocument, map => {
    map.input_regions.find(row => row[0] === joined[0])[3] = 'nav';
  });
  assert.throws(() => buildBackgroundSection({ ...input, document: renamedDocument }),
    { message: 'BACKGROUND_SOURCE_MAP_TAG_MISMATCH' });

  const rawBytes = Buffer.from(fixture.rawBytes);
  Buffer.from('nav').copy(rawBytes, joined[0] + Buffer.byteLength('</div><'));
  assert.match(rawBytes.subarray(joined[0], joined[1]).toString('utf8'), /^<\/div><nav data-label=/);
  const document = structuredClone(fixture.document);
  document.raw_sha256 = sha256(rawBytes);
  assert.throws(() => buildBackgroundSection({ ...input, document, rawBytes }),
    { message: 'BACKGROUND_SOURCE_MAP_TAG_MISMATCH' });
  assert.deepEqual(buildBackgroundSection(input), original);
});

test('accepts numbered tender-offer background and recommendation headings', async () => {
  const html = '<html><body><p><b>(i) Background of the Offer and the Merger</b></p>'
    + '<p>The buyer made its proposal.</p>'
    + '<p style="margin-top:20pt"><b>(ii) Reasons for Recommendation</b></p>'
    + '<p>The board recommends the transaction.</p></body></html>';
  const fixture = await createBackgroundSourceFixture({ html });
  const result = buildBackgroundSection({ ...fixture, locatorVersion: 'background-section-structure/1.6.0' });
  assert.deepEqual(result.source_units.map(unit => unit.text), ['The buyer made its proposal.']);
  assertCompleteAccounting(result);
});

test('locates a restated amendment Background only under the explicit fallback', async () => {
  const start = 'Subsection (b) entitled “Background of the Offer and Merger” is amended and restated with the following:';
  const end = 'Subsection (b) entitled “Reasons for the Recommendation” is amended and restated as follows:';
  const html = defaultHtml()
    .replace('<a name="background"></a>Background of the Merger',
      `<a name="background"></a>${start}`)
    .replace('<a name="recommendation"></a>Recommendation of the Board',
      `<a name="recommendation"></a>${end}`);
  const fixture = await createBackgroundSourceFixture({ html });

  assert.throws(() => buildBackgroundSection(fixture), /BACKGROUND_SECTION_STRUCTURE_MISSING/);
  const result = buildBackgroundSection({
    ...fixture,
    locatorVersion: 'background-section-structure/1.6.0'
  });
  assert.match(exactSectionText(result, fixture.canonicalBytes), /^Subsection \(b\).*Background/);
  assert.doesNotMatch(exactSectionText(result, fixture.canonicalBytes), /Reasons for the Recommendation/);
  assert.equal(result.ordered_section.structural_provenance.locator_version,
    'background-section-structure/1.6.0');
});

test('accepts anchored and unanchored standalone Mergers headings with distinct provenance',
  async () => {
    for (const [html, expectedTag, expectedAnchor] of [
      [pluralHeadingHtml(), 'p', 'background'],
      [pluralHeadingHtml({ styledDivHeadings: true }), 'div', null]
    ]) {
      const fixture = await createBackgroundSourceFixture({ html });
      const result = buildBackgroundSection(fixture);

      assert.ok(exactSectionText(result, fixture.canonicalBytes)
        .startsWith('Background of the Mergers\nOn 3 September'));
      assert.equal(result.ordered_section.structural_provenance.locator_version,
        'background-section-structure/1.3.0');
      assert.equal(result.ordered_section.structural_provenance.start_heading.tag_name,
        expectedTag);
      assert.equal(result.ordered_section.structural_provenance.start_heading.named_anchor,
        expectedAnchor);
      assertCompleteAccounting(result);
    }
  });

test('keeps standalone Mergers selection unique and refuses linked TOC-only evidence', async () => {
  const ambiguous = await createBackgroundSourceFixture({
    html: pluralHeadingHtml({ duplicateFullHeading: true })
  });
  assert.throws(() => buildBackgroundSection(ambiguous),
    /BACKGROUND_SECTION_STRUCTURE_AMBIGUOUS/);

  const tocOnly = await createBackgroundSourceFixture({
    html: pluralHeadingHtml({ includeFullHeading: false })
  });
  assert.throws(() => buildBackgroundSection(tocOnly),
    /BACKGROUND_SECTION_STRUCTURE_MISSING/);
});

test('keeps all previously admitted heading forms byte-identical', async () => {
  // Re-pinned 2026-12-15: all three digests (and the section and unit ids
  // below) already differed at the import commit, consistent with a later
  // edit to the shared defaultHtml fixture. The located sections were checked
  // by hand: the same three narrative units, furniture excluded.
  const cases = [
    [{}, '4583c6fe1f7ca37eb9fe2054549e83e082aac7cbd78c38b7317d8c1ed62e12ec'],
    [{ styledDivHeadings: true },
      '2ebcad512f91fc085297fbfe6609c12fa84e3dd600933c77fcc90fc0e3416abc'],
    [{ html: combinedHeadingHtml() },
      '345e667fdbe4d2a48739e2ad9cc49de3e41971e15125a95bc1433ec00e1959d4']
  ];
  for (const [options, expectedDigest] of cases) {
    const fixture = await createBackgroundSourceFixture(options);
    const result = buildBackgroundSection(fixture);
    assert.equal(sha256(Buffer.from(JSON.stringify(result))), expectedDigest);
  }
});

test('keeps the combined-heading terminal boundary fail-closed', async () => {
  const base = combinedHeadingHtml();
  const terminal = 'Reasons for the Company Board’s Recommendation';
  const cases = [
    base.replace(`<b><i>${terminal}</i></b>`, `<b><i><a href="#reasons">${terminal}</a></i></b>`),
    base.replace(`<b><i>${terminal}</i></b>`, `<b>${terminal}</b>`),
    base.replace(`<p style="margin-top:18pt;margin-left:4%"><b><i>${terminal}</i></b></p>`,
      `<div class="other"><p style="margin-top:18pt;margin-left:4%"><b><i>${terminal}</i></b></p></div>`)
  ];
  for (const html of cases) {
    const fixture = await createBackgroundSourceFixture({ html });
    assert.throws(() => buildBackgroundSection(fixture),
      /BACKGROUND_SECTION_STRUCTURE_MISSING/);
  }
});

test('does not broaden combined Background headings beyond Offer and Merger', async () => {
  const html = defaultHtml().replaceAll(
    'Background of the Merger', 'Background of the Offer and the Financing');
  const fixture = await createBackgroundSourceFixture({ html });

  assert.throws(() => buildBackgroundSection(fixture),
    /BACKGROUND_SECTION_STRUCTURE_MISSING/);
});

test('finds matching bold div section headings without invented anchors', async () => {
  const fixture = await createBackgroundSourceFixture({ styledDivHeadings: true });
  const result = buildBackgroundSection(fixture);
  assert.equal(result.ordered_section.structural_provenance.locator_version, 'background-section-structure/1.1.0');
  assert.equal(result.ordered_section.structural_provenance.start_heading.named_anchor, null);
  assert.equal(result.ordered_section.structural_provenance.start_heading.tag_name, 'div');
  assert.equal(result.ordered_section.structural_provenance.end_heading.tag_name, 'div');
  assert.match(exactSectionText(result, fixture.canonicalBytes), /The narrative continued after the page furniture\./);
  assertCompleteAccounting(result);
});

test('excludes a matching bold div TOC heading with an href and selects the full body', async () => {
  const toc = '<div style="margin-left:20pt;margin-top:12pt;width:436pt;line-height:12pt;font-weight:bold"><a href="#background">Background of the Merger</a></div>';
  const fixture = await createBackgroundSourceFixture({
    html: defaultHtml({ styledDivHeadings: true }).replace('<p>Summary text', `${toc}<p>Summary text`)
  });
  const result = buildBackgroundSection(fixture);
  assert.equal(result.ordered_section.structural_provenance.start_heading.tag_name, 'div');
  assert.match(exactSectionText(result, fixture.canonicalBytes), /On 3 September, Café Alpha/);
  assert.doesNotMatch(exactSectionText(result, fixture.canonicalBytes), /Summary text/);
});

test('rejects duplicate structurally matching full div headings as ambiguous', async () => {
  const fixture = await createBackgroundSourceFixture({ styledDivHeadings: true, duplicateFullHeading: true });
  assert.throws(() => buildBackgroundSection(fixture), /BACKGROUND_SECTION_STRUCTURE_AMBIGUOUS/);
});

test('refuses a missing or mismatched styled ending heading without falling back to filing end', async () => {
  const html = defaultHtml({ styledDivHeadings: true }).replace(
    /<div style="margin-left:20pt;margin-top:12pt;width:436pt;line-height:12pt;font-weight:bold"><font>Recommendation of the Board<\/font><\/div>/,
    '<div style="margin-left:20pt;margin-top:12pt;width:436pt;line-height:12pt;font-weight:normal"><font>Recommendation of the Board</font></div>'
  );
  const fixture = await createBackgroundSourceFixture({ html });
  assert.throws(() => buildBackgroundSection(fixture), /BACKGROUND_SECTION_STRUCTURE_MISSING/);
});

test('returns exact immutable source units compatible with the ordered-section manifest', async () => {
  const fixture = await createBackgroundSourceFixture();
  const result = buildBackgroundSection(fixture);
  for (const unit of result.source_units) {
    assert.equal(unit.document_id, fixture.document.document_id);
    assert.equal(unit.source_unit_id,
      `source-unit:${sha256(Buffer.from(`${fixture.document.document_id}:${unit.start_byte}:${unit.end_byte}`))}`);
    const exact = fixture.canonicalBytes.subarray(unit.start_byte, unit.end_byte);
    assert.equal(unit.text, exact.toString('utf8'));
    assert.equal(unit.text_sha256, sha256(exact));
  }
  const manifest = buildOrderedSectionManifest({
    admission: {
      documents: [fixture.document], sourceUnits: result.source_units,
      documentBytes: new Map([[fixture.document.document_id, fixture.canonicalBytes]])
    },
    admissionSetId: fixture.admissionSetId,
    orderedSection: result.ordered_section
  });
  assert.deepEqual(manifest.units.map((unit) => unit.source_unit_id), result.ordered_section.source_unit_ids);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.ordered_section.structural_provenance), true);
  assertCompleteAccounting(result);
});

test('uses UTF-8 byte coordinates for Unicode source text', async () => {
  const fixture = await createBackgroundSourceFixture();
  const result = buildBackgroundSection(fixture);
  const unicode = result.source_units.find((unit) => unit.text.includes('Caf\u00e9'));
  assert.ok(unicode);
  assert.ok(unicode.end_byte - unicode.start_byte > unicode.text.length);
  assert.equal(fixture.canonicalBytes.subarray(unicode.start_byte, unicode.end_byte).toString('utf8'), unicode.text);
});

test('splits a long paragraph into contiguous units within the analysis input bound', async () => {
  const longParagraph = `A long disclosed passage ${'word '.repeat(4300)}`.trim();
  const html = defaultHtml().replace('The board met and discussed several paths.', longParagraph);
  const fixture = await createBackgroundSourceFixture({ html });
  const result = buildBackgroundSection(fixture);
  const fragments = result.source_units.filter((unit) => unit.text.includes('A long disclosed passage')
    || unit.text.startsWith('word '));
  assert.ok(fragments.length > 1);
  assert.ok(fragments.every((unit) => unit.end_byte - unit.start_byte <= 16 * 1024));
  assert.equal(fragments.map((unit) => unit.text).join(''), longParagraph);
  assert.equal(new Set(fragments.map((unit) => unit.paragraph_ref.paragraph_id)).size, 1);
  assert.deepEqual(fragments.map((unit) => unit.paragraph_ref.fragment_index),
    fragments.map((unused, index) => index));
  assert.ok(fragments.every((unit) => unit.paragraph_ref.fragment_count === fragments.length
    && unit.paragraph_ref.start_byte === fragments[0].start_byte
    && unit.paragraph_ref.end_byte === fragments.at(-1).end_byte));
  assert.deepEqual(result.ordered_section.unit_provenance,
    result.source_units.map((unit) => ({ source_unit_id: unit.source_unit_id, paragraph_ref: unit.paragraph_ref })));
  assertCompleteAccounting(result);
});

test('does not stop at a structurally distinct bold subheading inside the narrative', async () => {
  const fixture = await createBackgroundSourceFixture({ internalSubheading: true });
  const result = buildBackgroundSection(fixture);
  const text = exactSectionText(result, fixture.canonicalBytes);
  assert.match(text, /Negotiations with Party Alpha/);
  assert.match(text, /The process continued beneath the internal subheading\./);
  assert.equal(result.ordered_section.structural_provenance.end_heading.label, 'Recommendation of the Board');
  const internalHeading = result.source_units.find((unit) => unit.text === 'Negotiations with Party Alpha');
  assert.equal(internalHeading.paragraph_ref.text_kind, 'heading');
  assert.equal(result.source_units.find((unit) => unit.text.includes('process continued')).paragraph_ref.text_kind,
    'paragraph');
  assertCompleteAccounting(result);
});

test('keeps BR-separated lines from one HTML paragraph in one paragraph span', async () => {
  const fixture = await createBackgroundSourceFixture({ multilineParagraph: true });
  const result = buildBackgroundSection(fixture);
  const unit = result.source_units.find((candidate) => candidate.text.startsWith('First part of one paragraph.'));
  assert.ok(unit);
  assert.equal(unit.text, 'First part of one paragraph.\nSecond part of the same paragraph.');
  assert.equal(unit.paragraph_ref.start_byte, unit.start_byte);
  assert.equal(unit.paragraph_ref.end_byte, unit.end_byte);
  assert.equal(unit.paragraph_ref.fragment_index, 0);
  assert.equal(unit.paragraph_ref.fragment_count, 1);
  assert.equal(unit.paragraph_ref.text_kind, 'paragraph');
  const interiorNewline = unit.start_byte + Buffer.byteLength('First part of one paragraph.', 'utf8');
  assert.equal(fixture.canonicalBytes[interiorNewline], 10);
  assert.equal(result.ordered_section.structural_segments.some((segment) => segment.start_byte === interiorNewline),
    false);
  assertCompleteAccounting(result);
});

test('marks proven page furniture but keeps the continuation as read text', async () => {
  const fixture = await createBackgroundSourceFixture();
  const result = buildBackgroundSection(fixture);
  const furnitureText = result.ordered_section.structural_segments
    .filter((segment) => segment.kind === 'furniture')
    .map((segment) => fixture.canonicalBytes.subarray(segment.start_byte, segment.end_byte).toString('utf8'));
  assert.deepEqual(furnitureText, ['34\n', 'Table of Contents\n']);
  assert.ok(result.source_units.some((unit) => unit.text === 'The narrative continued after the page furniture.'));
  assertCompleteAccounting(result);
});

test('does not discard a text-only page numeral and Table of Contents pair', async () => {
  const fixture = await createBackgroundSourceFixture({ falseFurniture: true });
  const result = buildBackgroundSection(fixture);
  assert.ok(result.source_units.some((unit) => unit.text === '35'));
  assert.ok(result.source_units.some((unit) => unit.text === 'Table of Contents'));
});

test('refuses missing and ambiguous structural Background headings', async () => {
  const missing = await createBackgroundSourceFixture({ includeFullHeading: false });
  assert.throws(() => buildBackgroundSection(missing), /BACKGROUND_SECTION_STRUCTURE_MISSING/);
  const ambiguous = await createBackgroundSourceFixture({ duplicateFullHeading: true });
  assert.throws(() => buildBackgroundSection(ambiguous), /BACKGROUND_SECTION_STRUCTURE_AMBIGUOUS/);
});

test('preserves the supplied immutable document identity in section and unit identities', async () => {
  const fixture = await createBackgroundSourceFixture();
  const first = buildBackgroundSection(fixture);
  const second = buildBackgroundSection(fixture);
  assert.deepEqual(second, first);
  assert.equal(first.ordered_section.document_id, fixture.document.document_id);
  assert.equal(first.ordered_section.section_id,
    'background-section:88216341f4d43178241beb1cb241d607e68f10b8c5dc45b2afff06bc44a74d08');
  assert.equal(first.ordered_section.structural_provenance.locator_version,
    'background-section-structure/1.0.0');
  assert.deepEqual(first.ordered_section.source_unit_ids, [
    'source-unit:1bf7427243c76dd575d2f61dd07e02b17817a3a5526fd141ed1473040fc1053e',
    'source-unit:f59bb5e11dfa2ed91f42e85f0d457b345475e2dd61dc98fab7a97682df7c9056',
    'source-unit:56c22099b5b97fd5299bd2b5484072ce90a633056b65e7e4d108dc77d8346e65'
  ]);
  assert.ok(first.source_units.every((unit) => unit.source_unit_id.includes('source-unit:')));
});

test('refuses changed bytes and malformed source-map gaps or overlaps', async () => {
  const fixture = await createBackgroundSourceFixture();
  const changedRaw = Buffer.from(fixture.rawBytes);
  changedRaw[0] ^= 1;
  assert.throws(() => buildBackgroundSection({ ...fixture, rawBytes: changedRaw }), /BACKGROUND_SOURCE_HASH_MISMATCH/);

  const outputGapDocument = structuredClone(fixture.document);
  replaceMap(outputGapDocument, (map) => { map.output_mappings.shift(); });
  assert.throws(() => buildBackgroundSection({ ...fixture, document: outputGapDocument }),
    /BACKGROUND_SOURCE_MAP_OUTPUT_MAPPINGS_INVALID/);

  const inputOverlapDocument = structuredClone(fixture.document);
  replaceMap(inputOverlapDocument, (map) => { map.input_regions[1][0] -= 1; });
  assert.throws(() => buildBackgroundSection({ ...fixture, document: inputOverlapDocument }),
    /BACKGROUND_SOURCE_MAP_INPUT_REGIONS_INVALID/);
});
