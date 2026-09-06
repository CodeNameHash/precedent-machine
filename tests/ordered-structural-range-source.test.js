const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const { buildOrderedStructuralRangeCollection }
  = require('../lib/storylines/ordered-structural-range-source');
const { loadLocalSourceBundle } = require('../lib/storylines/local-source-bundle');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { getProcessStructuralRangeProfile }
  = require('../lib/storylines/process-structural-range-profiles');
const { sha256 } = require('../lib/storylines/utf8-coordinates');

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((key) =>
    `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function sourceMapDigest(value) {
  const domain = Buffer.from('SEC_CANONICAL_TEXT_SOURCE_MAP/V2', 'utf8');
  return crypto.createHash('sha256').update(Buffer.concat([
    Buffer.from('CANONICAL_CONTENT_ID/V1\0', 'utf8'),
    Buffer.from(String(domain.length), 'ascii'), Buffer.from(':', 'ascii'), domain,
    Buffer.from('\0', 'utf8'), Buffer.from(canonicalJson(value), 'utf8')
  ])).digest('hex');
}

function repackSourceMap(document, compact) {
  const bytes = Buffer.from(canonicalJson(compact), 'utf8');
  const compressed = zlib.deflateRawSync(bytes);
  document.source_map.compressed_base64 = compressed.toString('base64');
  document.source_map.compressed_sha256 = sha256(compressed);
  document.source_map.digest = sourceMapDigest(compact);
}

const cases = [
  { name: 'Metsera', directory: '.extract-runs/metsera-phase1c-process', total: 120,
    counts: [95, 13, 6, 5, 1], legacyCount: 95,
    expandedTotal: 229, expandedCounts: [95, 109, 13, 6, 5, 1],
    boardRange: { start: 196515, end: 223368, bytes: 26853,
      hash: '4043557c97290515caea831bdd8808be9435bab485dc41775fc85bce47102aed',
      endHeading: 'Opinion of Goldman Sachs' } },
  { name: 'SecureWorks', directory: '.extract-runs/secureworks-calibration-source', total: 182,
    counts: [121, 13, 19, 16, 13], legacyCount: 121,
    expandedTotal: 312, expandedCounts: [121, 130, 13, 19, 16, 13],
    boardRange: { start: 161346, end: 182329, bytes: 20983,
      hash: '0e349686c01ff48d94527ca6de4df60838772de81764dc486c7adedf1e285ad9',
      endHeading: 'Opinion of Morgan Stanley' } }
];

function available(relative) {
  return fs.existsSync(path.resolve(__dirname, '..', relative, 'local-source-bundle.json'));
}

function loadCase(row) {
  const directory = path.resolve(__dirname, '..', row.directory);
  const legacyBytes = fs.readFileSync(path.join(directory, 'local-source-bundle.json'));
  const loaded = loadLocalSourceBundle({ directory });
  const collection = buildOrderedStructuralRangeCollection({
    document: loaded.document,
    canonicalBytes: loaded.readCanonicalBytes(),
    rawBytes: loaded.readRawBytes(),
    selectionProfile: getProcessStructuralRangeProfile(loaded.document.document_id)
  });
  return { loaded, collection, legacyBytes, directory };
}

for (const row of cases) {
  test(`${row.name} exact saved source builds the pinned ordered structural ranges`,
    { skip: !available(row.directory) }, () => {
      const { loaded, collection, legacyBytes, directory } = loadCase(row);
      assert.equal(collection.source_units.length, row.total);
      assert.deepEqual(collection.ordered_section.ranges.map((range) => range.source_unit_ids.length), row.counts);
      assert.equal(collection.ordered_section.exclusions.length, 3);
      assert.equal(collection.ordered_section.ranges.length, 5);
      assert.equal(collection.ordered_section.ranges[0].scope_role, 'BACKGROUND');
      assert.deepEqual(collection.source_units.slice(0, row.legacyCount), loaded.bundle.source_units);
      assert.equal(fs.readFileSync(path.join(directory, 'local-source-bundle.json')).equals(legacyBytes), true);
      assert.equal(Object.isFrozen(collection), true);
      const admission = { documents: [loaded.document],
        documentBytes: new Map([[loaded.document.document_id, loaded.readCanonicalBytes()]]) };
      const legacyManifest = buildOrderedSectionManifest({
        admission: { ...admission, sourceUnits: loaded.bundle.source_units },
        admissionSetId: loaded.bundle.admission_set_id,
        orderedSection: loaded.bundle.ordered_section
      });
      const collectionManifest = buildOrderedSectionManifest({
        admission: { ...admission, sourceUnits: collection.source_units },
        admissionSetId: loaded.bundle.admission_set_id,
        orderedSection: collection.ordered_section
      });
      assert.notEqual(collectionManifest.section_manifest_id, legacyManifest.section_manifest_id);

      const envelope = [...collection.ordered_section.ranges, ...collection.ordered_section.exclusions]
        .sort((left, right) => left.start_byte - right.start_byte);
      let cursor = collection.ordered_section.start_byte;
      for (const item of envelope) {
        assert.equal(item.start_byte, cursor);
        cursor = item.end_byte;
      }
      assert.equal(cursor, collection.ordered_section.end_byte);
      assert.ok(collection.ordered_section.exclusions
        .every((item) => item.classification === 'SUBSTANTIVE_NOT_SELECTED'));
      assert.equal(collection.ordered_section.unit_provenance
        .filter((item) => item.range_ref.noncontiguous_with_prior_selected_range).length, 3);
      if (row.name === 'SecureWorks') {
        assert.equal(collection.ordered_section.ranges
          .find((range) => range.range_key === 'PROJECTION_INTRODUCTION')
          .structural_provenance.end_boundary.boundary_kind, 'PROSE_BLOCK');
      }
  });

  test(`${row.name} explicit 1.2 profile adds the exact Board-reasons range without changing 1.1`,
    { skip: !available(row.directory) }, () => {
      const directory = path.resolve(__dirname, '..', row.directory);
      const loaded = loadLocalSourceBundle({ directory });
      const legacy = getProcessStructuralRangeProfile(loaded.document.document_id);
      const legacyJson = JSON.stringify(legacy);
      const selected = getProcessStructuralRangeProfile(loaded.document.document_id, '1.2.0');
      const collection = buildOrderedStructuralRangeCollection({ document: loaded.document,
        canonicalBytes: loaded.readCanonicalBytes(), rawBytes: loaded.readRawBytes(),
        selectionProfile: selected });
      assert.equal(selected.version, '1.2.0');
      assert.equal(collection.source_units.length, row.expandedTotal);
      assert.deepEqual(collection.ordered_section.ranges.map(range => range.source_unit_ids.length),
        row.expandedCounts);
      const board = collection.ordered_section.ranges[1];
      assert.equal(board.range_key, 'BOARD_RECOMMENDATION_REASONS');
      assert.equal(board.scope_role, 'BOARD_RECOMMENDATION_REASONS');
      assert.equal(board.start_byte, row.boardRange.start);
      assert.equal(board.end_byte, row.boardRange.end);
      assert.equal(board.end_byte - board.start_byte, row.boardRange.bytes);
      assert.equal(board.text_sha256, row.boardRange.hash);
      assert.equal(board.structural_provenance.end_boundary.label, row.boardRange.endHeading);
      const boardText = collection.source_units
        .filter(unit => board.source_unit_ids.includes(unit.source_unit_id))
        .map(unit => unit.text).join(' ');
      assert.match(boardText, /premium/i);
      assert.equal(JSON.stringify(getProcessStructuralRangeProfile(loaded.document.document_id)), legacyJson);
      assert.throws(() => getProcessStructuralRangeProfile(loaded.document.document_id, '9.9.9'),
        /STRUCTURAL_RANGE_PROFILE_NOT_AVAILABLE/);
    });
}

test('a changed pinned range or exclusion fails before source projection',
  { skip: !available(cases[0].directory) }, () => {
    const directory = path.resolve(__dirname, '..', cases[0].directory);
    const loaded = loadLocalSourceBundle({ directory });
    const profile = structuredClone(getProcessStructuralRangeProfile(loaded.document.document_id));
    profile.exclusions[0].end_byte -= 1;
    const body = Object.fromEntries(Object.entries(profile).filter(([key]) => key !== 'profile_digest'));
    profile.profile_digest = contentId('structural-range-selection-profile', body);
    assert.throws(() => buildOrderedStructuralRangeCollection({
      document: loaded.document,
      canonicalBytes: loaded.readCanonicalBytes(),
      rawBytes: loaded.readRawBytes(),
      selectionProfile: profile
    }), /STRUCTURAL_RANGE_PROFILE_(SEQUENCE|BYTES)_INVALID|STRUCTURAL_RANGE_PROFILE_BYTES_MISMATCH/);
  });

test('changed pinned start and end boundary descriptors fail before projection',
  { skip: !available(cases[0].directory) }, () => {
    const directory = path.resolve(__dirname, '..', cases[0].directory);
    const loaded = loadLocalSourceBundle({ directory });
    for (const mutate of [
      (profile) => { profile.ranges[0].start_boundary.structural_signature += ';changed'; },
      (profile) => { profile.ranges[0].end_boundary.raw_start_byte += 1; },
      (profile) => { profile.ranges[0].end_boundary.structural_signature += ';changed'; }
    ]) {
      const profile = structuredClone(getProcessStructuralRangeProfile(loaded.document.document_id));
      mutate(profile);
      const body = Object.fromEntries(Object.entries(profile).filter(([key]) => key !== 'profile_digest'));
      profile.profile_digest = contentId('structural-range-selection-profile', body);
      assert.throws(() => buildOrderedStructuralRangeCollection({
        document: loaded.document,
        canonicalBytes: loaded.readCanonicalBytes(),
        rawBytes: loaded.readRawBytes(),
        selectionProfile: profile
      }), /STRUCTURAL_RANGE_PROFILE_BOUNDARY_MISMATCH/);
    }
  });

test('changed source start and end boundary styles fail before projection',
  { skip: !available(cases[0].directory) }, () => {
    const directory = path.resolve(__dirname, '..', cases[0].directory);
    const loaded = loadLocalSourceBundle({ directory });
    for (const [start, end] of [[307581, 307751], [384440, 384593]]) {
      const document = structuredClone(loaded.document);
      const rawBytes = Buffer.from(loaded.readRawBytes());
      const block = rawBytes.subarray(start, end).toString('utf8');
      assert.match(block, /margin-top:18pt/);
      const changed = Buffer.from(block.replace('margin-top:18pt', 'margin-top:17pt'), 'utf8');
      assert.equal(changed.length, end - start);
      changed.copy(rawBytes, start);
      document.raw_sha256 = sha256(rawBytes);
      assert.throws(() => buildOrderedStructuralRangeCollection({
        document,
        canonicalBytes: loaded.readCanonicalBytes(),
        rawBytes,
        selectionProfile: getProcessStructuralRangeProfile(document.document_id)
      }), /STRUCTURAL_RANGE_PROFILE_BOUNDARY_MISMATCH/);
    }
  });

test('a linked table-of-contents boundary is refused',
  { skip: !available(cases[0].directory) }, () => {
    const directory = path.resolve(__dirname, '..', cases[0].directory);
    const loaded = loadLocalSourceBundle({ directory });
    const document = structuredClone(loaded.document);
    const rawBytes = Buffer.from(loaded.readRawBytes());
    const block = rawBytes.subarray(307581, 307751).toString('utf8');
    assert.match(block, /<A NAME=/);
    const linked = Buffer.from(block.replace('<A NAME=', '<A HREF='), 'utf8');
    assert.equal(linked.length, 307751 - 307581);
    linked.copy(rawBytes, 307581);
    document.raw_sha256 = sha256(rawBytes);
    assert.throws(() => buildOrderedStructuralRangeCollection({
      document,
      canonicalBytes: loaded.readCanonicalBytes(),
      rawBytes,
      selectionProfile: getProcessStructuralRangeProfile(document.document_id)
    }), /STRUCTURAL_RANGE_LINKED_BOUNDARY_REFUSED/);
  });

test('a source map remapped at a pinned boundary is refused',
  { skip: !available(cases[0].directory) }, () => {
    const directory = path.resolve(__dirname, '..', cases[0].directory);
    const loaded = loadLocalSourceBundle({ directory });
    const document = structuredClone(loaded.document);
    const compact = JSON.parse(zlib.inflateRawSync(
      Buffer.from(document.source_map.compressed_base64, 'base64')).toString('utf8'));
    const openingBlock = compact.input_regions.find((row) => row[0] === 307581 && row[3] === 'p');
    assert.ok(openingBlock);
    openingBlock[3] = 'div';
    repackSourceMap(document, compact);
    assert.throws(() => buildOrderedStructuralRangeCollection({
      document,
      canonicalBytes: loaded.readCanonicalBytes(),
      rawBytes: loaded.readRawBytes(),
      selectionProfile: getProcessStructuralRangeProfile(document.document_id)
    }), /STRUCTURAL_RANGE_PROFILE_BOUNDARY_MISMATCH/);
  });
