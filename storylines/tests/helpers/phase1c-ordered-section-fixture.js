const { sha256 } = require('../../lib/storylines/utf8-coordinates');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');

// Synthetic, recorded development data. It is not a statement about any live deal.
const SECTION_PROFILE = Object.freeze({
  profile_id: 'synthetic-ordered-section', version: '1.0.0',
  mode: 'ordered-section-v1',
  bounded_input: 'ONE_ORDERED_SOURCE_UNIT_WITH_PRIOR_CONTEXT',
  limits: { max_source_unit_bytes: 16 * 1024, max_linkage_candidates: 64, max_context_items: 64,
    max_context_bytes: 64 * 1024, max_reconciliation_batch_items: 16,
    max_reconciliation_batch_bytes: 32 * 1024, max_reconciliation_evidence_items: 32,
    max_reconciliation_request_bytes: 64 * 1024, max_extraction_request_bytes: 96 * 1024 },
  concepts: {
    'section.fact': { required_value_fields: ['label'] },
    'section.clarification': { required_value_fields: ['label', 'supports_prior_uncertainty'] }
  }
});

const PARAGRAPHS = Object.freeze([
  'Paragraph one records an initial approach, with timing not stated.',
  'Paragraph two says the Board considered the approach and links that discussion to the earlier approach.',
  'Paragraph three records a later response, but the exact timing remains uncertain.'
]);

function createOrderedSectionFixture({ paragraphCount = 3 } = {}) {
  const paragraphs = [...PARAGRAPHS, ...Array.from({ length: Math.max(0, paragraphCount - PARAGRAPHS.length) },
    (_, index) => `Synthetic bounded paragraph ${index + 4} records one further process fact.`)];
  const text = paragraphs.join('\n');
  const bytes = Buffer.from(text, 'utf8');
  const document = {
    document_id: 'synthetic-document:ordered-section', admitted_source_id: 'synthetic-document:ordered-section', retrieved_at: '2026-09-05T14:00:00.000Z',
    requested_sec_url: 'https://synthetic.test/ordered-section', validated_final_url: 'https://synthetic.test/ordered-section',
    retrieval_headers: { 'content-type': 'text/plain' }, raw_sha256: 'a'.repeat(64), canonical_sha256: sha256(bytes),
    shared_component_version: 'synthetic-source-core/1.0.0', component_code_digest: 'b'.repeat(64), canonicalisation_profile_version: 'synthetic-canonical/1',
    canonical_byte_derivation: { profile_version: 'synthetic-canonical/1', profile_digest: 'c'.repeat(64), profile_config_digest: 'd'.repeat(64), canonical_byte_length: bytes.length },
    source_map: { digest: 'e'.repeat(64), compressed_sha256: 'f'.repeat(64), encoding: 'gzip', compressed_base64: 'synthetic' }
  };
  let offset = 0;
  const source_units = paragraphs.map((paragraph, index) => {
    const start_byte = offset;
    offset += Buffer.byteLength(paragraph, 'utf8');
    const unit = { source_unit_id: `synthetic-unit:${index + 1}`, document_id: document.document_id, ordinal: index + 1, start_byte, end_byte: offset, text: paragraph, text_sha256: sha256(Buffer.from(paragraph)) };
    offset += 1;
    return unit;
  });
  return {
    transactionId: 'synthetic-transaction:ordered-section', admissionSetId: 'synthetic-admission:ordered-section',
    document, source_units, bytes, paragraphs, profile: JSON.parse(JSON.stringify(SECTION_PROFILE)),
    orderedSection: { section_id: 'synthetic-section:background', document_id: document.document_id,
      start_byte: 0, end_byte: bytes.length, source_unit_ids: source_units.map((unit) => unit.source_unit_id),
      structural_segments: source_units.slice(0, -1).map((unit) => ({ kind: 'separator',
        start_byte: unit.end_byte, end_byte: unit.end_byte + 1, text_sha256: sha256(Buffer.from('\n')) })) }
  };
}

function createOrderedSectionSourceCore(fixture = createOrderedSectionFixture()) {
  return {
    state: 'READY', componentVersion: fixture.document.shared_component_version, componentCodeDigest: fixture.document.component_code_digest,
    canonicalisationProfileVersion: fixture.document.canonicalisation_profile_version, canonicalisationProfileDigest: fixture.document.canonical_byte_derivation.profile_digest, canonicalisationConfigDigest: fixture.document.canonical_byte_derivation.profile_config_digest,
    async getAdmissionSet(id) { if (id !== fixture.admissionSetId) throw new Error('SYNTHETIC_ADMISSION_ID_REFUSED'); return { admission_set_id: id, transaction_id: fixture.transactionId, documents: [structuredClone(fixture.document)], source_units: structuredClone(fixture.source_units), source_gaps: [] }; },
    async readCanonicalBytes(id) { if (id !== fixture.document.admitted_source_id) throw new Error('SYNTHETIC_DOCUMENT_ID_REFUSED'); return Buffer.from(fixture.bytes); }
  };
}

function createOrderedSectionProvider({ failOnceOn = null, reversed = false, omitFieldEvidenceOn = null,
  forwardReference = false, retargetBoundReference = false } = {}) {
  const requests = [];
  let failed = false;
  const provider = createModelProvider({ provider: 'synthetic-recorded-provider', model: 'synthetic-ordered-section-model', parameters: { live_call: false }, complete: async (request) => {
      requests.push(structuredClone(request));
      if (request.source_unit && request.source_unit.source_unit_id === failOnceOn && !failed) { failed = true; throw new Error('SYNTHETIC_INTERRUPTION'); }
      if (request.purpose === 'section-reconciliation') {
        const reference = request.work_items.find((item) => item.kind === 'unresolved_reference');
        if (!reference) return { resolved_reference_ids: [], clarifications: [], links: [] };
        const later = request.evidence_index.find((item) => item.source_unit_id === 'synthetic-unit:3');
        const earlier = request.evidence_index.find((item) => item.source_unit_id === 'synthetic-unit:1');
        if (!later || !earlier) return { resolved_reference_ids: [], clarifications: [], links: [] };
        const sameUnitCandidates = request.evidence_index.filter((item) => item.source_unit_id === 'synthetic-unit:1');
        const target = retargetBoundReference ? sameUnitCandidates[1] : forwardReference ? earlier : later;
        const support = forwardReference ? later : earlier;
        return {
          resolved_reference_ids: [reference.unresolved_reference_id],
          clarifications: [{ unresolved_reference_id: reference.unresolved_reference_id,
            candidate_id: target.candidate_id,
            revised_value: { label: forwardReference ? 'initial approach' : 'later response',
              timing: 'CLARIFIED_WITH_SECTION_CONTEXT' },
            field_evidence: {
              label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
              timing: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [support.evidence_span_id] }
            } }],
          links: []
        };
      }
      const ordinal = Number(request.source_unit.source_unit_id.split(':').at(-1));
      const candidates = ordinal === 1
        ? [{ concept_id: 'section.fact', value: { label: 'initial approach', timing: 'UNKNOWN' },
          field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
            timing: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }, quotation: PARAGRAPHS[0] },
        { concept_id: 'section.clarification', value: { label: 'timing uncertainty', supports_prior_uncertainty: 'YES' },
          field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
            supports_prior_uncertainty: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }, quotation: 'timing not stated' }]
        : ordinal === 2
          ? [{ concept_id: 'section.fact', value: { label: 'Board discussion',
            ...(request.section_context.candidates[0] ? { linked_approach: 'initial approach' } : {}) },
            ...(request.section_context.candidates[0] ? {
              field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
                linked_approach: { origin: 'PRIOR_CONTEXT', evidence_span_ids: [request.section_context.candidates[0].evidence_span_id] } }
            } : { field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } }), quotation: PARAGRAPHS[1] }]
          : ordinal === 3 ? [{ concept_id: 'section.fact', value: { label: 'later response', timing: 'UNKNOWN' },
            field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
              timing: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } }, quotation: PARAGRAPHS[2] }]
            : [{ concept_id: 'section.fact', value: { label: `further process fact ${ordinal}` },
              field_evidence: { label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } },
              quotation: request.source_unit.text }];
      if (request.source_unit.source_unit_id === omitFieldEvidenceOn) delete candidates[0].field_evidence;
      return { candidates: reversed ? candidates.reverse() : candidates,
        unresolved_references: retargetBoundReference
          ? ordinal === 2 ? [{ reference_text: 'earlier approach', quotation: 'earlier approach',
            related_candidate_id: request.section_context.candidates
              .find((candidate) => candidate.value.label === 'initial approach').candidate_id }] : []
          : forwardReference
          ? ordinal === 1 ? [{ reference_text: 'unstated timing', quotation: 'timing not stated' }] : []
          : ordinal === 3 ? [{ reference_text: 'exact timing', quotation: 'exact timing remains uncertain' }] : [],
        proposed_coverage: { state: 'COMPLETE', concept_ids: ['section.fact'] } };
    }, usageFor: () => ({ input_tokens: 1, output_tokens: 1, cost_usd: 0 }) });
  provider.requests = requests;
  return provider;
}

module.exports = { PARAGRAPHS, SECTION_PROFILE, createOrderedSectionFixture, createOrderedSectionProvider, createOrderedSectionSourceCore };
