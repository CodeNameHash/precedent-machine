'use strict';

const { createOrdinarySourceIntakeRequest } = require('../storylines/ordinary-source-intake-request');
const { contentId } = require('../storylines/phase0-analysis');

function invalid() { return new Error('ORDINARY_SOURCE_INTAKE_CATALOGUE_INVALID'); }

function createOrdinarySourceIntakeCatalogue(serialised) {
  let rows;
  try { rows = JSON.parse(serialised); } catch { throw invalid(); }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100) throw invalid();
  const bindings = new Map();
  const selections = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || Object.keys(row).sort().join(',') !== 'binding,label,source_selection_key'
      || typeof row.label !== 'string' || row.label.trim().length === 0
      || row.label.length > 160 || /[\u0000-\u001f\u007f]/u.test(row.label)
      || !['DEVELOPMENT', 'EVALUATION'].includes(row.binding?.assessment_partition)
      || bindings.has(row.source_selection_key)) throw invalid();
    let request;
    try {
      request = createOrdinarySourceIntakeRequest({ request: {
        source_selection_key: row.source_selection_key,
        source_url: 'https://www.sec.gov/Archives/edgar/data/1/000000000126000001/source.htm',
        request_nonce: '00000000-0000-4000-8000-000000000000'
      }, catalogue: { resolve: () => row.binding } });
    } catch { throw invalid(); }
    bindings.set(row.source_selection_key, request.binding);
    const selectionRevision = contentId('ordinary-source-selection-revision', {
      source_selection_key: row.source_selection_key, label: row.label, binding: request.binding });
    selections.push({ source_selection_key: row.source_selection_key, label: row.label,
      source_role: request.binding.source_role,
      expected_source_roles: [...request.binding.expected_source_roles],
      selection_revision: selectionRevision });
  }
  return Object.freeze({
    resolve(sourceSelectionKey) {
      return bindings.has(sourceSelectionKey) ? structuredClone(bindings.get(sourceSelectionKey)) : null;
    },
    revision(sourceSelectionKey) {
      return selections.find(row => row.source_selection_key === sourceSelectionKey)?.selection_revision || null;
    },
    listSelections() { return structuredClone(selections); }
  });
}

module.exports = { createOrdinarySourceIntakeCatalogue };
