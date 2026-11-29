'use strict';

const { createHash } = require('node:crypto');

const MAX_PRIOR_UNITS = 3;
const MAX_WINDOW_BYTES = 65536;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw new Error(code); };

function assertPriorSourceWindowOption(option) {
  if (!option || Object.keys(option).sort().join(',') !== 'max_prior_units,max_window_bytes,version'
    || option.version !== '1.0.0' || !Number.isInteger(option.max_prior_units)
    || option.max_prior_units < 1 || option.max_prior_units > MAX_PRIOR_UNITS
    || !Number.isInteger(option.max_window_bytes) || option.max_window_bytes < 1
    || option.max_window_bytes > MAX_WINDOW_BYTES) fail('PRIOR_SOURCE_WINDOW_OPTION_INVALID');
}

function buildPriorSourceWindow({ sourceUnits, orderedSection, canonicalBytes, currentSourceUnitId,
  priorUnitCount, maxWindowBytes = MAX_WINDOW_BYTES } = {}) {
  if (!Array.isArray(sourceUnits) || !sourceUnits.length || !Buffer.isBuffer(canonicalBytes)
    || !Number.isInteger(priorUnitCount) || priorUnitCount < 1 || priorUnitCount > MAX_PRIOR_UNITS
    || !Number.isInteger(maxWindowBytes) || maxWindowBytes < 1 || maxWindowBytes > MAX_WINDOW_BYTES) {
    fail('PRIOR_SOURCE_WINDOW_INPUT_INVALID');
  }
  if (!orderedSection || orderedSection.document_id !== sourceUnits[0]?.document_id
    || !Array.isArray(orderedSection.source_unit_ids)
    || orderedSection.source_unit_ids.length !== sourceUnits.length
    || orderedSection.source_unit_ids.some((id, index) => id !== sourceUnits[index]?.source_unit_id)) {
    fail('PRIOR_SOURCE_WINDOW_INVENTORY_MISMATCH');
  }
  const ids = new Set();
  const documentId = sourceUnits[0]?.document_id;
  let previousEnd = -1;
  for (const unit of sourceUnits) {
    if (!unit || typeof unit.source_unit_id !== 'string' || !unit.source_unit_id
      || ids.has(unit.source_unit_id) || typeof documentId !== 'string' || !documentId
      || unit.document_id !== documentId || !Number.isSafeInteger(unit.start_byte)
      || !Number.isSafeInteger(unit.end_byte) || unit.start_byte < 0
      || unit.start_byte < previousEnd || unit.end_byte <= unit.start_byte
      || unit.end_byte > canonicalBytes.length || typeof unit.text !== 'string') {
      fail('PRIOR_SOURCE_WINDOW_UNIT_INVALID');
    }
    const exact = canonicalBytes.subarray(unit.start_byte, unit.end_byte);
    if (!Buffer.from(unit.text, 'utf8').equals(exact) || hash(exact) !== unit.text_sha256) {
      fail('PRIOR_SOURCE_WINDOW_SOURCE_MISMATCH');
    }
    ids.add(unit.source_unit_id);
    previousEnd = unit.end_byte;
  }
  const index = sourceUnits.findIndex(unit => unit.source_unit_id === currentSourceUnitId);
  if (index < 0) fail('PRIOR_SOURCE_WINDOW_CURRENT_MISSING');
  if (index < priorUnitCount) fail('PRIOR_SOURCE_WINDOW_INSUFFICIENT_PRIOR_UNITS');
  const window = {
    schema: 'storylines-prior-source-window/1.0.0',
    document_id: documentId,
    current_source_unit_id: currentSourceUnitId,
    prior_source_units: structuredClone(sourceUnits.slice(index - priorUnitCount, index)),
    current_source_unit: structuredClone(sourceUnits[index])
  };
  if (Buffer.byteLength(JSON.stringify(window), 'utf8') > maxWindowBytes) {
    fail('PRIOR_SOURCE_WINDOW_BYTE_LIMIT_EXCEEDED');
  }
  return window;
}

module.exports = { buildPriorSourceWindow, assertPriorSourceWindowOption, MAX_PRIOR_UNITS, MAX_WINDOW_BYTES };
