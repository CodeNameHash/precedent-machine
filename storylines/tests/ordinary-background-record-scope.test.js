const assert = require('node:assert/strict');
const test = require('node:test');
const { classifyOrdinaryBackgroundRecordScope } = require('../lib/storylines/ordinary-background-record-scope');

function fixture() {
  const document_id = 'document:metsera';
  const ranges = [
    {
      range_id: 'range:background', range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
      start_byte: 139265, end_byte: 196515, text_sha256: 'a'.repeat(64)
    },
    {
      range_id: 'range:reasons', range_key: 'BOARD_RECOMMENDATION_REASONS',
      scope_role: 'BOARD_RECOMMENDATION_REASONS', start_byte: 196515, end_byte: 223368,
      text_sha256: 'b'.repeat(64)
    },
    {
      range_id: 'range:adviser', range_key: 'GOLDMAN_SACHS_GENERAL',
      scope_role: 'ADVISER_GENERAL_DISCLOSURE', start_byte: 239794, end_byte: 251837,
      text_sha256: 'c'.repeat(64)
    }
  ];
  const provenance = [
    ['unit:background', ranges[0]],
    ['unit:reasons', ranges[1]],
    ['unit:adviser', ranges[2]]
  ].map(([source_unit_id, range]) => ({
    source_unit_id,
    paragraph_ref: { start_byte: range.start_byte + 1, end_byte: range.end_byte - 1 },
    range_ref: {
      range_id: range.range_id,
      range_key: range.range_key,
      scope_role: range.scope_role
    }
  }));
  return {
    analysis_snapshot_id: 'snapshot:metsera',
    analysis_run_id: 'run:metsera',
    transaction_id: 'transaction:metsera',
    source_scope: {
      state: 'PARTIAL', basis: 'SELECTED_STRUCTURAL_RANGES', whole_filing_complete: false,
      document_id, selected_source_unit_ids: provenance.map((item) => item.source_unit_id),
      selected_ranges: ranges
    },
    section_manifest: {
      section_manifest_id: 'manifest:metsera', document_id,
      source_scope: {
        state: 'SELECTED_RANGES_ONLY', whole_document_complete: false,
        selected_range_ids: ranges.map((range) => range.range_id), excluded_range_ids: []
      },
      ranges,
      unit_provenance: provenance
    },
    candidates: [
      { candidate_id: 'candidate:background', document_id, source_unit_id: 'unit:background', evidence: null },
      { candidate_id: 'candidate:ambiguous', document_id, source_unit_id: 'unit:background', evidence: { evidence_span_id: null } },
      { candidate_id: 'candidate:reasons', document_id, source_unit_id: 'unit:reasons' },
      { candidate_id: 'candidate:adviser', document_id, source_unit_id: 'unit:adviser' },
      { candidate_id: 'candidate:unknown', document_id, source_unit_id: 'unit:not-selected' }
    ]
  };
}

test('classifies every candidate by immutable selected-range provenance', () => {
  const snapshot = fixture();
  const before = JSON.stringify(snapshot);
  const result = classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: snapshot });

  assert.equal(JSON.stringify(snapshot), before);
  assert.equal(result.contract_version, 'storylines-ordinary-background-record-scope/1.0.0');
  assert.deepEqual(result.background_range, {
    range_id: 'range:background', range_key: 'BACKGROUND', scope_role: 'BACKGROUND',
    start_byte: 139265, end_byte: 196515, text_sha256: 'a'.repeat(64),
    source_unit_ids: ['unit:background']
  });
  assert.deepEqual(result.background_candidate_ids, ['candidate:background', 'candidate:ambiguous']);
  assert.deepEqual(result.outside_background_candidate_ids, ['candidate:reasons', 'candidate:adviser']);
  assert.deepEqual(result.unknown_scope_candidate_ids, ['candidate:unknown']);
  assert.deepEqual(result.outside_background_ranges.map((range) => [range.range_key, range.candidate_ids]), [
    ['BOARD_RECOMMENDATION_REASONS', ['candidate:reasons']],
    ['GOLDMAN_SACHS_GENERAL', ['candidate:adviser']]
  ]);
  assert.equal(result.disclosure_chain_state, 'SELECTED_BASE_FILING_ONLY');
  assert.equal(result.latest_disclosure_complete, false);
  assert.deepEqual([
    ...result.background_candidate_ids,
    ...result.outside_background_candidate_ids,
    ...result.unknown_scope_candidate_ids
  ].sort(), snapshot.candidates.map((candidate) => candidate.candidate_id).sort());
});

test('fails closed when selected range provenance is structurally inconsistent', () => {
  const duplicateBackground = fixture();
  duplicateBackground.section_manifest.ranges[1].range_key = 'BACKGROUND';
  duplicateBackground.section_manifest.ranges[1].scope_role = 'BACKGROUND';
  duplicateBackground.source_scope.selected_ranges[1].range_key = 'BACKGROUND';
  duplicateBackground.source_scope.selected_ranges[1].scope_role = 'BACKGROUND';
  assert.throws(
    () => classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: duplicateBackground }),
    /BACKGROUND_RECORD_SCOPE_INVALID/
  );

  const reboundUnit = fixture();
  reboundUnit.section_manifest.unit_provenance[0].range_ref.range_key = 'GOLDMAN_SACHS_GENERAL';
  assert.throws(
    () => classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: reboundUnit }),
    /BACKGROUND_RECORD_SCOPE_INVALID/
  );
});

test('fails closed for duplicate candidates and does not turn unknown scope into Background', () => {
  const duplicate = fixture();
  duplicate.candidates.push({ ...duplicate.candidates[0] });
  assert.throws(
    () => classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: duplicate }),
    /BACKGROUND_RECORD_SCOPE_INVALID/
  );

  const missingSource = fixture();
  delete missingSource.candidates[4].source_unit_id;
  const result = classifyOrdinaryBackgroundRecordScope({ analysis_snapshot: missingSource });
  assert.deepEqual(result.unknown_scope_candidate_ids, ['candidate:unknown']);
  assert.equal(result.background_candidate_ids.includes('candidate:unknown'), false);
});
