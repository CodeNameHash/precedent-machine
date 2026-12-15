'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { buildPriorSourceWindow } = require('../lib/storylines/prior-source-window');

function fixture(texts = ['The board met. One director abstained and the board approved the', '-50-',
  'Table of Contents', 'agreement.']) {
  const canonicalBytes = Buffer.from(texts.join('\n'));
  let cursor = 0;
  const sourceUnits = texts.map((text, i) => {
    const bytes = Buffer.from(text), start = cursor; cursor += bytes.length + 1;
    return { source_unit_id: `unit:${i}`, document_id: 'document:one', start_byte: start,
      end_byte: start + bytes.length, text, text_sha256: createHash('sha256').update(bytes).digest('hex'),
      paragraph_ref: { paragraph_id: `paragraph:${i}` } };
  });
  return { canonicalBytes, sourceUnits, orderedSection: { document_id: 'document:one',
    source_unit_ids: sourceUnits.map(x => x.source_unit_id) }, currentSourceUnitId: sourceUnits.at(-1).source_unit_id,
    priorUnitCount: texts.length - 1 };
}

test('keeps all intervening units, original identities and exact text without merging', () => {
  const input = fixture(), before = structuredClone(input.sourceUnits);
  const result = buildPriorSourceWindow(input);
  assert.deepEqual(result.prior_source_units, input.sourceUnits.slice(0, 3));
  assert.deepEqual(result.current_source_unit, input.sourceUnits[3]);
  assert.equal(result.prior_source_units[1].text, '-50-');
  assert.equal(result.prior_source_units[2].text, 'Table of Contents');
  result.prior_source_units[0].text = 'changed returned copy';
  assert.deepEqual(input.sourceUnits, before);
});

test('retains unknown intervening prose and monetary facts rather than classifying furniture by text', () => {
  const input = fixture(['Meeting discussed', '50', 'The fee is $50.', 'the offer.']);
  assert.deepEqual(buildPriorSourceWindow(input).prior_source_units.map(x => x.text),
    ['Meeting discussed', '50', 'The fee is $50.']);
});

test('refuses changed bytes, hashes, duplicate identity, foreign document and reordered units', () => {
  for (const mutate of [x => { x.sourceUnits[0].text = 'changed'; },
    x => { x.sourceUnits[0].text_sha256 = '0'.repeat(64); },
    x => { x.sourceUnits[0].source_unit_id = x.sourceUnits[1].source_unit_id; },
    x => { x.sourceUnits[0].document_id = 'document:foreign'; },
    x => { x.sourceUnits.reverse(); }]) {
    const input = fixture(); mutate(input);
    assert.throws(() => buildPriorSourceWindow(input), /PRIOR_SOURCE_WINDOW_(SOURCE_MISMATCH|UNIT_INVALID|INVENTORY_MISMATCH)/);
  }
});

test('refuses a filtered inventory and never returns future units', () => {
  const input = fixture();
  assert.throws(() => buildPriorSourceWindow({ ...input,
    sourceUnits: input.sourceUnits.filter((_, index) => index !== 1) }), /INVENTORY_MISMATCH/);
  const window = buildPriorSourceWindow({ ...input, currentSourceUnitId: 'unit:1', priorUnitCount: 1 });
  assert.deepEqual(window.prior_source_units.map(x => x.source_unit_id), ['unit:0']);
  assert.equal(window.current_source_unit.source_unit_id, 'unit:1');
  assert(!JSON.stringify(window).includes('unit:2'));
});

test('refuses an oversized full window without shortening either passage', () => {
  const input = fixture(['Prior passage.', 'Current passage.']);
  const bytes = Buffer.byteLength(JSON.stringify(buildPriorSourceWindow(input)));
  assert.doesNotThrow(() => buildPriorSourceWindow({ ...input, maxWindowBytes: bytes }));
  assert.throws(() => buildPriorSourceWindow({ ...input, maxWindowBytes: bytes - 1 }), /BYTE_LIMIT_EXCEEDED/);
  assert.equal(input.sourceUnits[0].text, 'Prior passage.');
});

test('refuses missing current unit, insufficient history and an expanded window bound', () => {
  const input = fixture();
  assert.throws(() => buildPriorSourceWindow({ ...input, currentSourceUnitId: 'missing' }), /CURRENT_MISSING/);
  assert.throws(() => buildPriorSourceWindow({ ...input, currentSourceUnitId: 'unit:0' }), /INSUFFICIENT_PRIOR_UNITS/);
  assert.throws(() => buildPriorSourceWindow({ ...input, priorUnitCount: 4 }), /INPUT_INVALID/);
  assert.throws(() => buildPriorSourceWindow({ ...input, maxWindowBytes: 65537 }), /INPUT_INVALID/);
});
