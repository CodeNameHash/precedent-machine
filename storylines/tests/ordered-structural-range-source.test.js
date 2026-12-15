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
const { createMemoryPhase1AStore, createPhase1AAnalysis }
  = require('../lib/storylines/phase1a-analysis');
const { projectDocument } = require('../lib/storylines/released-shared-source-core');
const { readOrdinaryBackgroundExaminationSource }
  = require('../lib/server/ordinary-background-examination-source');
const { createModelProvider } = require('../lib/storylines/phase1a-model-provider');
const { buildOrderedSectionManifest } = require('../lib/storylines/phase1a-section-context');
const { getProcessStructuralRangeProfile, STRUCTURAL_RANGE_COLLECTION_VERSION,
  STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('../lib/storylines/process-structural-range-profiles');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { createBackgroundSourceFixture, defaultHtml }
  = require('./helpers/background-section-structure-fixture');
const { SECTION_PROFILE } = require('./helpers/phase1c-ordered-section-fixture');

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

async function syntheticCollectionFixture() {
  const html = defaultHtml().replace('The board met and discussed several paths.',
    '<table><tr><td>•</td><td><p>A complete bidder proposal row.</p></td></tr></table>');
  const source = await createBackgroundSourceFixture({ html });
  const { createStructuralRangeProjector } = require('../lib/storylines/background-section-source');
  const projector = createStructuralRangeProjector(source);
  const located = projector.locateBackground();
  const body = {
    schema: 'storylines-structural-range-selection/1.1.0',
    profile_id: 'synthetic-structural-groups',
    version: '1.0.0',
    document_id: source.document.document_id,
    ranges: [{ range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
      start_byte: located.startLine.start, end_byte: located.endLine.start,
      text_sha256: sha256(source.canonicalBytes.subarray(located.startLine.start, located.endLine.start)),
      start_boundary: projector.rangeBoundaryAt(located.startLine.start),
      end_boundary: projector.rangeBoundaryAt(located.endLine.start) }],
    exclusions: []
  };
  const selectionProfile = { ...body,
    profile_digest: contentId('structural-range-selection-profile', body) };
  const input = { document: source.document, canonicalBytes: source.canonicalBytes,
    rawBytes: source.rawBytes, selectionProfile };
  return { source, input };
}

test('a supplement profile can select one exact prose signing-context block', async () => {
  const source = await createBackgroundSourceFixture();
  const { createStructuralRangeProjector } = require('../lib/storylines/background-section-source');
  const projector = createStructuralRangeProjector(source);
  const located = projector.locateBackground();
  const [signingContext, nextBlock] = located.sourceUnits;
  const body = {
    schema: 'storylines-structural-range-selection/1.1.0',
    profile_id: 'synthetic-supplement-signing-context', version: '1.0.0',
    document_id: source.document.document_id,
    ranges: [{ range_key: 'SUPPLEMENT_SIGNING_CONTEXT',
      scope_role: 'SUPPLEMENT_SIGNING_CONTEXT',
      start_byte: signingContext.start_byte, end_byte: nextBlock.start_byte,
      text_sha256: sha256(source.canonicalBytes.subarray(
        signingContext.start_byte, nextBlock.start_byte)),
      start_boundary: projector.rangeBoundaryAt(signingContext.start_byte),
      end_boundary: projector.rangeBoundaryAt(nextBlock.start_byte) }],
    exclusions: []
  };
  assert.equal(body.ranges[0].start_boundary.boundary_kind, 'PROSE_BLOCK');
  const selectionProfile = { ...body,
    profile_digest: contentId('structural-range-selection-profile', body) };
  const collection = buildOrderedStructuralRangeCollection({ document: source.document,
    canonicalBytes: source.canonicalBytes, rawBytes: source.rawBytes, selectionProfile });
  assert.deepEqual(collection.source_units, [signingContext]);
  const ordinary = structuredClone(selectionProfile);
  ordinary.ranges[0].scope_role = 'BACKGROUND';
  const ordinaryBody = Object.fromEntries(Object.entries(ordinary)
    .filter(([key]) => key !== 'profile_digest'));
  ordinary.profile_digest = contentId('structural-range-selection-profile', ordinaryBody);
  assert.throws(() => buildOrderedStructuralRangeCollection({ document: source.document,
    canonicalBytes: source.canonicalBytes, rawBytes: source.rawBytes,
    selectionProfile: ordinary }), /STRUCTURAL_RANGE_PROFILE_BOUNDARY_INVALID/);
  const importedAmendment = buildOrderedStructuralRangeCollection({ document: source.document,
    canonicalBytes: source.canonicalBytes, rawBytes: source.rawBytes,
    selectionProfile: ordinary, allowBackgroundProseStart: true,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2 });
  assert.deepEqual(importedAmendment.source_units, [signingContext]);
  assert.equal(importedAmendment.ordered_section.structural_groups.length, 1);
  assert.doesNotThrow(() => buildOrderedSectionManifest({ admission: {
    documents: [source.document], documentBytes: new Map([[source.document.document_id,
      source.canonicalBytes]]), sourceUnits: importedAmendment.source_units },
  admissionSetId: source.admissionSetId, orderedSection: importedAmendment.ordered_section }));
});

test('V2 adds exact structural groups while the default V1 remains byte-identical', async () => {
  const { input } = await syntheticCollectionFixture();
  const historical = buildOrderedStructuralRangeCollection(input);
  const explicitHistorical = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION });
  assert.deepEqual(explicitHistorical, historical);
  assert.equal(Object.hasOwn(historical.ordered_section, 'structural_groups'), false);

  const grouped = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2 });
  const groupedWithUnusedProsePermission = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2, allowBackgroundProseStart: true });
  assert.deepEqual(groupedWithUnusedProsePermission, grouped);
  assert.equal(grouped.ordered_section.ranges[0].structural_provenance.locator_version,
    'pinned-structural-range/1.1.0');
  assert.deepEqual(grouped.source_units, historical.source_units);
  assert.equal(grouped.ordered_section.collection_version, STRUCTURAL_RANGE_COLLECTION_VERSION_V2);
  assert.ok(grouped.ordered_section.structural_groups.length > 0);
  assert.deepEqual(grouped.ordered_section.ranges[0].structural_group_ids,
    grouped.ordered_section.structural_groups.map(group => group.structural_group_id));
  const members = grouped.ordered_section.structural_groups.flatMap(group => group.members);
  assert.deepEqual(members.map(member => member.source_unit_id),
    grouped.ordered_section.source_unit_ids);
  assert.deepEqual(grouped.ordered_section.unit_provenance.map(row => row.structural_group_ref),
    members.map(member => ({ structural_group_id: grouped.ordered_section.structural_groups
      .find(group => group.members.includes(member)).structural_group_id,
    group_member_index: member.group_member_index, group_member_count: member.group_member_count })));
  assert.notEqual(grouped.ordered_section.section_id, historical.ordered_section.section_id);
  assert.throws(() => buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: 'storylines-ordered-structural-range-collection/9.0.0' }),
  /STRUCTURAL_RANGE_COLLECTION_VERSION_UNSUPPORTED/);
});

test('V2 collection builds one internally consistent manifest', async () => {
  const { source, input } = await syntheticCollectionFixture();
  const grouped = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2 });
  const manifest = buildOrderedSectionManifest({ admission: { documents: [source.document],
    documentBytes: new Map([[source.document.document_id, source.canonicalBytes]]),
    sourceUnits: grouped.source_units }, admissionSetId: source.admissionSetId,
  orderedSection: grouped.ordered_section });
  assert.equal(manifest.collection_version, STRUCTURAL_RANGE_COLLECTION_VERSION_V2);
  assert.deepEqual(manifest.structural_groups, grouped.ordered_section.structural_groups);
  assert.equal(manifest.units.length, grouped.source_units.length);
  assert.ok(/^ordered-section-manifest:/.test(manifest.section_manifest_id));
});

test('V2 manifest rejects altered group structure', async () => {
  const { source, input } = await syntheticCollectionFixture();
  const grouped = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2 });
  const admission = { documents: [source.document],
    documentBytes: new Map([[source.document.document_id, source.canonicalBytes]]),
    sourceUnits: grouped.source_units };
  const build = orderedSection => buildOrderedSectionManifest({ admission,
    admissionSetId: source.admissionSetId, orderedSection });
  const selectedGroup = value => value.structural_groups.find(group => group.members.length > 1);
  const mutations = [
    ['schema', value => { selectedGroup(value).schema = 'storylines-source-unit-structural-group/9.0.0'; }],
    ['kind', value => { selectedGroup(value).group_kind = 'UNKNOWN'; }],
    ['tag', value => { selectedGroup(value).group_tag_name = 'li'; }],
    ['raw bounds', value => { selectedGroup(value).group_raw_end_byte = -1; }],
    ['signature', value => { selectedGroup(value).group_structural_signature += ';changed'; }],
    ['member bounds', value => { selectedGroup(value).members[0].start_byte += 1; }],
    ['member hash', value => { selectedGroup(value).members[0].text_sha256 = '0'.repeat(64); }],
    ['member paragraph', value => { selectedGroup(value).members[0].paragraph_id += ':changed'; }],
    ['member fragment', value => { selectedGroup(value).members[0].paragraph_fragment_index += 1; }],
    ['member count', value => { selectedGroup(value).members[0].group_member_count += 1; }],
    ['member order', value => { selectedGroup(value).members.reverse(); }],
    ['duplicate group', value => { value.structural_groups.push(structuredClone(value.structural_groups[0])); }],
    ['missing group', value => { value.structural_groups.pop(); }],
    ['range group order', value => { value.ranges[0].structural_group_ids.reverse(); }],
    ['unit group reference', value => {
      value.unit_provenance[0].structural_group_ref.group_member_index += 1;
      const body = Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'section_id'));
      value.section_id = contentId('ordered-structural-range-collection', body);
    }]
  ];
  for (const [label, mutate] of mutations) {
    const altered = structuredClone(grouped.ordered_section);
    mutate(altered);
    assert.throws(() => build(altered), /ORDERED_SECTION_(STRUCTURAL_GROUP|SELECTED_RANGE_GROUP)/, label);
  }

  const reordered = structuredClone(grouped.ordered_section);
  reordered.structural_groups.reverse();
  reordered.source_unit_ids = reordered.structural_groups.flatMap(group => group.members
    .map(member => member.source_unit_id));
  reordered.ranges[0].structural_group_ids = reordered.structural_groups
    .map(group => group.structural_group_id);
  const rangeBody = Object.fromEntries(Object.entries(reordered.ranges[0])
    .filter(([key]) => key !== 'range_id'));
  reordered.ranges[0].range_id = contentId('structural-range', rangeBody);
  reordered.unit_provenance.forEach(row => {
    row.range_ref.range_id = reordered.ranges[0].range_id;
  });
  const reorderedBody = Object.fromEntries(Object.entries(reordered)
    .filter(([key]) => key !== 'section_id'));
  reordered.section_id = contentId('ordered-structural-range-collection', reorderedBody);
  assert.throws(() => build(reordered), /ORDERED_SECTION_STRUCTURAL_GROUP_ORDER_INVALID/);
});

test('V2 remains inactive at the full Phase1A entrypoint', async () => {
  const { source, input } = await syntheticCollectionFixture();
  const grouped = buildOrderedStructuralRangeCollection({ ...input,
    collectionVersion: STRUCTURAL_RANGE_COLLECTION_VERSION_V2 });
  let providerCalls = 0;
  const provider = createModelProvider({ provider: 'synthetic-recorded-provider',
    model: 'inactive-v2-test', parameters: { live_call: false },
    complete: async () => { providerCalls += 1; return { candidates: [], unresolved_references: [],
      proposed_coverage: { state: 'COMPLETE', concept_ids: [] } }; },
    usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  const sourceCore = {
    state: 'READY', componentVersion: source.core.componentVersion,
    componentCodeDigest: source.core.componentCodeDigest,
    canonicalisationProfileVersion: source.core.canonicalisationProfileVersion,
    canonicalisationProfileDigest: source.core.canonicalisationProfileDigest,
    canonicalisationConfigDigest: source.core.canonicalisationConfigDigest,
    async getAdmissionSet(id) {
      assert.equal(id, source.admissionSetId);
      return { admission_set_id: id, transaction_id: source.transactionId,
        documents: [structuredClone(source.document)], source_units: structuredClone(grouped.source_units),
        source_gaps: [] };
    },
    async readCanonicalBytes(id) {
      assert.equal(id, source.document.admitted_source_id);
      return Buffer.from(source.canonicalBytes);
    }
  };
  const store = createMemoryPhase1AStore();
  const analysis = createPhase1AAnalysis({ sourceCore, provider, store,
    extractionProfile: structuredClone(SECTION_PROFILE) });
  await assert.rejects(() => analysis.startStorylineAnalysis({ transaction_id: source.transactionId,
    admission_set_id: source.admissionSetId, extraction_profile_id: SECTION_PROFILE.profile_id,
    idempotency_key: 'inactive-v2', ordered_section: grouped.ordered_section }),
  /ORDERED_SECTION_COLLECTION_VERSION_NOT_ACTIVE/);
  assert.equal(providerCalls, 0);
  assert.deepEqual(store.listRuns(), []);
});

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

const supplementSourceFile = path.resolve(__dirname, '..', '.extract-runs',
  'metsera-post-signing-supplement-source', 'preserved-shared-sec-source.json');

test('the exact Metsera supplement profile keeps signing context separate from its update',
  { skip: !fs.existsSync(supplementSourceFile) }, () => {
    const saved = JSON.parse(fs.readFileSync(supplementSourceFile));
    const packageDocument = saved.package_document;
    const canonicalBytes = Buffer.from(packageDocument.canonical_utf8_base64, 'base64');
    const rawBytes = Buffer.from(packageDocument.exact_response_bytes_base64, 'base64');
    const profile = getProcessStructuralRangeProfile(packageDocument.document_id, '1.0.0');
    const collection = buildOrderedStructuralRangeCollection({
      document: projectDocument(packageDocument), canonicalBytes, rawBytes,
      selectionProfile: profile
    });
    assert.deepEqual(collection.ordered_section.ranges.map(range => ({
      range_key: range.range_key, scope_role: range.scope_role,
      start_byte: range.start_byte, end_byte: range.end_byte,
      source_unit_count: range.source_unit_ids.length
    })), [
      { range_key: 'SUPPLEMENT_SIGNING_CONTEXT', scope_role: 'SUPPLEMENT_SIGNING_CONTEXT',
        start_byte: 997, end_byte: 2914, source_unit_count: 1 },
      { range_key: 'SUPPLEMENT_UPDATE', scope_role: 'SUPPLEMENT_UPDATE',
        start_byte: 59704, end_byte: 88855, source_unit_count: 46 }
    ]);
    assert.equal(collection.ordered_section.exclusions.length, 1);
    assert.equal(collection.ordered_section.exclusions[0].classification,
      'SUBSTANTIVE_NOT_SELECTED');
    assert.equal(collection.ordered_section.exclusions[0].start_byte, 2914);
    assert.equal(collection.ordered_section.exclusions[0].end_byte, 59704);
    assert.equal(collection.ordered_section.ranges.some(range =>
      range.scope_role === 'BACKGROUND'), false);
    assert.equal(Object.hasOwn(collection.ordered_section, 'whole_filing_complete'), false);
    assert.equal(collection.source_units[0].source_unit_id,
      'source-unit:f39ea55aee23415374319a5a2f7b78ae23b31798d006ca6ed5f53cedf685d18f');
    assert.equal(collection.source_units[0].start_byte, 997);
    assert.equal(collection.source_units[0].end_byte, 2913);
    assert.deepEqual(collection.ordered_section.ranges[0].structural_segments, [{
      kind: 'separator', start_byte: 2913, end_byte: 2914,
      text_sha256: sha256(canonicalBytes.subarray(2913, 2914))
    }]);
    assert.equal(collection.source_units[1].source_unit_id,
      'source-unit:0900bac485e731105ea4981b6b99a08b07853bc884e740abcfd90e9c43b7d4b3');
    assert.ok(collection.source_units.some(unit => unit.source_unit_id
      === 'source-unit:9ff67a22fe584ac399d7d6050c2fbbb92f080f3b692a988f7e4069e7b825970c'));
    assert.equal(collection.source_units.some(unit => unit.start_byte === 10416), false);

    const projector = require('../lib/storylines/background-section-source')
      .createStructuralRangeProjector({ document: projectDocument(packageDocument),
        canonicalBytes, rawBytes });
    const tocBody = {
      schema: 'storylines-structural-range-selection/1.1.0',
      profile_id: 'metsera-supplement-toc-refused', version: '1.0.0',
      document_id: packageDocument.document_id,
      ranges: [{ range_key: 'SUPPLEMENT_UPDATE', scope_role: 'SUPPLEMENT_UPDATE',
        start_byte: 10416, end_byte: 10454,
        text_sha256: sha256(canonicalBytes.subarray(10416, 10454)),
        start_boundary: projector.rangeBoundaryAt(10416),
        end_boundary: projector.rangeBoundaryAt(10454) }], exclusions: []
    };
    const tocProfile = { ...tocBody,
      profile_digest: contentId('structural-range-selection-profile', tocBody) };
    assert.throws(() => buildOrderedStructuralRangeCollection({
      document: projectDocument(packageDocument), canonicalBytes, rawBytes,
      selectionProfile: tocProfile
    }), /STRUCTURAL_RANGE_PROFILE_BOUNDARY_INVALID/);
  });

test('the exact Metsera supplement bundle starts one ordered analysis without a model call',
  { skip: !fs.existsSync(path.resolve(path.dirname(supplementSourceFile),
    'local-source-bundle.json')) }, async () => {
    const directory = path.dirname(supplementSourceFile);
    const loaded = loadLocalSourceBundle({ directory });
    let providerCalls = 0;
    const provider = createModelProvider({ provider: 'must-not-run', model: 'must-not-run',
      parameters: { live_call: false }, complete: async () => {
        providerCalls += 1;
        throw new Error('MODEL_MUST_NOT_RUN');
      }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
    const store = createMemoryPhase1AStore();
    const analysis = createPhase1AAnalysis({ sourceCore: loaded.sourceCore,
      provider, store, extractionProfile: structuredClone(SECTION_PROFILE) });
    const started = await analysis.startStorylineAnalysis({
      transaction_id: loaded.bundle.transaction_id,
      admission_set_id: loaded.bundle.admission_set_id,
      source_bundle_id: loaded.bundle.bundle_id,
      extraction_profile_id: SECTION_PROFILE.profile_id,
      idempotency_key: 'metsera-post-signing-supplement-zero-call',
      ordered_section: loaded.bundle.ordered_section
    });
    const run = store.getRun(started.analysis_run_id);
    assert.deepEqual(run.section_manifest.ranges.map(range => range.scope_role),
      ['SUPPLEMENT_SIGNING_CONTEXT', 'SUPPLEMENT_UPDATE']);
    assert.equal(run.section_manifest.units.length, 47);
    assert.equal(providerCalls, 0);
    const snapshotBody = {
      analysis_run_id: started.analysis_run_id,
      transaction_id: loaded.bundle.transaction_id,
      admission_set_id: loaded.bundle.admission_set_id,
      status: 'completed', documents: [structuredClone(loaded.document)],
      source_units: loaded.bundle.source_units.map(({ paragraph_ref: omitted, ...unit }) => unit),
      candidates: [], section_manifest: structuredClone(run.section_manifest),
      execution_coverage: { status: 'COMPLETE', source_gaps: [], failed_source_unit_ids: [],
        processed_source_unit_ids: loaded.bundle.source_units.map(unit => unit.source_unit_id) }
    };
    const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', snapshotBody),
      ...snapshotBody };
    await assert.rejects(readOrdinaryBackgroundExaminationSource({ snapshot, directory }),
      /BACKGROUND_SECTION_STRUCTURE_MISSING/);
  });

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
    }), { message: 'BACKGROUND_SOURCE_MAP_TAG_MISMATCH' });
  });
