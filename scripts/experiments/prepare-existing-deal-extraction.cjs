'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createStructuralRangeProjector } = require('../../lib/storylines/background-section-source');
const { windowManifest } = require('./prepare-metsera-extraction-diagnostic.cjs');
const { combinedRequest, REVISION, RULES } = require('./metsera-combined-extraction.cjs');
const { batchRequest } = require('./run-metsera-batch-diagnostic.cjs');

function prepareExistingDeal({ sourceDirectory, baseline, sourceLayout = null }) {
  assert.equal(baseline.request_revision, REVISION);
  assert.equal(baseline.origin_rules, RULES);
  const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
  assert.equal(loaded.bundle.source_gaps.length, 0);
  const section = loaded.bundle.ordered_section;
  const projection = createStructuralRangeProjector({ document: loaded.document,
    canonicalBytes: loaded.readCanonicalBytes(), rawBytes: loaded.readRawBytes() })
    .projectExactRangeWithStructuralGroups({
      startByte: section.start_byte,
      endByte: section.end_byte,
      allowProseStart: section.structural_provenance?.locator_version === 'background-section-structure/1.6.0'
    });
  assert.deepEqual(projection.sourceUnits.map(unit => unit.source_unit_id), loaded.bundle.source_units.map(unit => unit.source_unit_id));
  const positions = new Map(projection.sourceUnits.map((unit, i) => [unit.source_unit_id, i]));
  const groups = projection.structuralGroups;
  if (sourceLayout) {
    assert.equal(sourceLayout.source_bundle_id, loaded.bundle.bundle_id);
    assert(Array.isArray(sourceLayout.keep_together));
    assert(sourceLayout.window_group_size === undefined
      || Number.isSafeInteger(sourceLayout.window_group_size)
        && sourceLayout.window_group_size >= 8 && sourceLayout.window_group_size <= 24);
    for (const range of sourceLayout.keep_together) {
      assert(Number.isSafeInteger(range.first) && Number.isSafeInteger(range.last)
        && range.first >= 0 && range.last >= range.first && range.last < projection.sourceUnits.length);
    }
  }
  const indicesFor = rows => rows.flatMap(group => group.members.map(member => positions.get(member.source_unit_id)));
  const windowGroupSize = sourceLayout?.window_group_size || 8;
  const windows = [];
  for (let offset = 0; offset < groups.length;) {
    let end = Math.min(offset + windowGroupSize, groups.length);
    const endsStatement = () => {
      const texts = indicesFor(groups.slice(offset, end)).map(i => projection.sourceUnits[i].text.trim())
        .filter(text => !/^\d+$/.test(text) && !/^TABLE OF CONTENTS$/i.test(text));
      return texts.length && /[.!?][”"’')\]]*$/.test(texts.at(-1));
    };
    const dividesRelatedSource = () => {
      const last = indicesFor(groups.slice(offset, end)).at(-1);
      return sourceLayout?.keep_together.some(range => range.first <= last && range.last > last);
    };
    while (end < groups.length && (!endsStatement() || dividesRelatedSource())) end++;
    const owned_indices = indicesFor(groups.slice(offset, end));
    const indices = indicesFor(groups.slice(Math.max(0, offset - 4), end));
    windows.push({ id: `source-${owned_indices[0]}-${owned_indices.at(-1)}`, owned_indices, indices,
      ...windowManifest(projection, indices) });
    offset = end;
  }
  assert.deepEqual(windows.flatMap(window => window.owned_indices), projection.sourceUnits.map((_, i) => i));
  const input = { schema: 'existing-deal-extraction-inputs/1',
    source_layout: sourceLayout,
    source_bundle_id: loaded.bundle.bundle_id,
    transaction_id: loaded.bundle.transaction_id,
    source_bundle_sha256: createHash('sha256').update(JSON.stringify(loaded.bundle.source_units)).digest('hex'),
    extraction_profile: baseline.extraction_profile, instructions: baseline.instructions,
    output_contract: baseline.output_contract, output_contract_digest: baseline.output_contract_digest,
    request_revision: REVISION, origin_rules: RULES, windows,
    source_units: projection.sourceUnits.map((unit, index) => ({ ...unit, index })),
    first_pass_input: 'SOURCE_ONLY_NO_OLD_FACTS_OR_DRAFT', fact_acceptance: false,
    preparation_only: true, provider_calls: 0 };
  const requests = windows.map(window => combinedRequest(input, window.id, batchRequest));
  return { input, requests };
}

if (require.main === module) {
  const baseline = JSON.parse(fs.readFileSync(path.resolve('.extract-runs/extraction-combined-20260913/inputs.json'), 'utf8'));
  const sourceLayout = process.argv[3] ? JSON.parse(fs.readFileSync(path.resolve(process.argv[3]), 'utf8')) : null;
  const { input, requests } = prepareExistingDeal({ sourceDirectory: path.resolve(process.argv[2]), baseline, sourceLayout });
  process.stdout.write(`${JSON.stringify({ source_bundle_id: input.source_bundle_id, passages: input.source_units.length,
    windows: input.windows.map((window, i) => ({ id: window.id, owned: window.owned_indices.length,
      context: window.indices.length - window.owned_indices.length, request_bytes: Buffer.byteLength(JSON.stringify(requests[i])) })),
    provider_calls: 0 }, null, 2)}\n`);
}
module.exports = { prepareExistingDeal };
