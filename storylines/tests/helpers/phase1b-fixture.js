const BID_PARAGRAPH = 'Pfizer proposed to acquire Metsera for $47.50 in cash plus one CVR worth up to $22.50 per share.';
const BOARD_CONTEXT = 'The Board discussed the Pfizer proposal and the competing Party 1 proposal.';

function analysisSnapshot(overrides = {}) {
  return {
    analysis_snapshot_id: 'analysis-snapshot:metsera-1', transaction_id: 'transaction-metsera', admission_set_id: 'admission-metsera-1', status: 'completed',
    documents: [{ document_id: 'document-metsera-proxy', requested_sec_url: 'https://www.sec.gov/Archives/edgar/data/2040807/proxy.htm', validated_final_url: 'https://www.sec.gov/Archives/edgar/data/2040807/proxy.htm', canonical_sha256: 'a'.repeat(64), source_map: { digest: 'b'.repeat(64) } }],
    source_units: [
      { source_unit_id: 'unit-bid', document_id: 'document-metsera-proxy', start_byte: 100, end_byte: 196, text_sha256: 'c'.repeat(64), text: BID_PARAGRAPH },
      { source_unit_id: 'unit-board', document_id: 'document-metsera-proxy', start_byte: 197, end_byte: 272, text_sha256: 'd'.repeat(64), text: BOARD_CONTEXT }
    ],
    candidates: [
      { candidate_id: 'candidate-bid', concept_id: 'bid.proposal', value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$47.50 cash plus one CVR worth up to $22.50 per share' }, document_id: 'document-metsera-proxy', source_unit_id: 'unit-bid', evidence: { evidence_span_id: 'evidence-bid', verification_state: 'EXACT_UNIQUE_MATCH', quotation: BID_PARAGRAPH, start_byte: 100, end_byte: 196 }, review_state: 'PROPOSED', disposition: 'resolved' },
      { candidate_id: 'candidate-context', concept_id: 'bid.board_discussion', value: { proposal_label: 'Pfizer proposal' }, document_id: 'document-metsera-proxy', source_unit_id: 'unit-board', evidence: { evidence_span_id: 'evidence-board', verification_state: 'EXACT_UNIQUE_MATCH', quotation: BOARD_CONTEXT, start_byte: 197, end_byte: 272 }, review_state: 'PROPOSED', disposition: 'open_world' }
    ],
    occurrences: [
      { occurrence_id: 'occurrence-bid', concept_id: 'bid.proposal', relevant_actors: { bidder: 'Pfizer', target: 'Metsera' }, event_anchor: '2025-09-21', document_id: 'document-metsera-proxy', source_unit_id: 'unit-bid', review_state: 'PROPOSED' },
      { occurrence_id: 'occurrence-context', concept_id: 'bid.board_discussion', relevant_actors: {}, event_anchor: null, document_id: 'document-metsera-proxy', source_unit_id: 'unit-board', review_state: 'PROPOSED' }
    ],
    revisions: [
      { revision_id: 'revision-bid', occurrence_id: 'occurrence-bid', candidate_id: 'candidate-bid', proposed_value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$47.50 cash plus one CVR worth up to $22.50 per share' }, evidence_span_id: 'evidence-bid', disposition: 'resolved', review_state: 'PROPOSED' },
      { revision_id: 'revision-context', occurrence_id: 'occurrence-context', candidate_id: 'candidate-context', proposed_value: { proposal_label: 'Pfizer proposal' }, evidence_span_id: 'evidence-board', disposition: 'open_world', review_state: 'PROPOSED' }
    ],
    links: [{ candidate_id: 'candidate-bid', related_candidate_id: 'candidate-context', relationship: 'CONTEXT_FOR' }],
    coverage_records: [{ coverage_record_id: 'coverage-bid', source_unit_id: 'unit-bid', proposal_state: 'COMPLETE', review_state: 'PROPOSED' }],
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids: ['unit-bid', 'unit-board'], failed_source_unit_ids: [], source_gaps: [] },
    admission_scope: { source_roles: ['MERGER_PROXY_DEFINITIVE'], sec_cutoff: '2026-09-05T12:00:00.000Z', governed_source_unit_ids: ['unit-bid', 'unit-board'] },
    trust_envelope: { legal_meaning_state: 'PROPOSED', coverage_state: 'PARTIAL', coverage_review_state: 'PROPOSED' }, factual_output: [],
    ...overrides
  };
}

module.exports = { analysisSnapshot, BID_PARAGRAPH, BOARD_CONTEXT };
