const { sha256 } = require('./utf8-coordinates');
const { contentId } = require('./phase0-analysis');

function createVerifiedSourceContextReader({ snapshot, loadSource }) {
  let pending;
  return async function readSourceContext() {
    if (!pending) {
      pending = (async () => {
        const { transactionId, document, canonicalBytes } = await loadSource();
        const matches = snapshot.documents.filter((row) => row.requested_sec_url === document.requested_sec_url
          && row.validated_final_url === document.validated_final_url);
        const saved = matches.length === 1 ? matches[0] : null;
        if (!saved || transactionId !== snapshot.transaction_id
          || !saved.document_id || saved.admitted_source_id !== saved.document_id
          || !document.document_id || document.admitted_source_id !== document.document_id) {
          throw new Error('SOURCE_CONTEXT_IDENTITY_MISMATCH');
        }
        for (const field of ['requested_sec_url', 'validated_final_url', 'raw_sha256', 'canonical_sha256', 'shared_component_version', 'component_code_digest', 'canonicalisation_profile_version']) {
          if (!saved[field] || document[field] !== saved[field]) throw new Error('SOURCE_CONTEXT_PROVENANCE_MISMATCH');
        }
        for (const field of ['profile_version', 'profile_digest', 'profile_config_digest', 'canonical_byte_length']) {
          if (saved.canonical_byte_derivation?.[field] == null
            || document.canonical_byte_derivation?.[field] !== saved.canonical_byte_derivation[field]) {
            throw new Error('SOURCE_CONTEXT_PROFILE_MISMATCH');
          }
        }
        if (!saved.source_map?.digest || document.source_map?.digest !== saved.source_map.digest
          || document.source_map?.compressed_sha256 !== saved.source_map.compressed_sha256
          || !saved.source_map.encoding || document.source_map?.encoding !== saved.source_map.encoding
          || !saved.source_map.compressed_base64 || document.source_map?.compressed_base64 !== saved.source_map.compressed_base64
          || !Buffer.isBuffer(canonicalBytes)
          || canonicalBytes.length !== saved.canonical_byte_derivation.canonical_byte_length
          || sha256(canonicalBytes) !== saved.canonical_sha256) {
          throw new Error('SOURCE_CONTEXT_BYTES_MISMATCH');
        }
        const units = snapshot.source_units.filter((row) => row.document_id === saved.document_id);
        const passages = units.map((unit) => {
          if (!Number.isSafeInteger(unit.start_byte) || !Number.isSafeInteger(unit.end_byte)
            || unit.start_byte < 0 || unit.end_byte <= unit.start_byte || unit.end_byte > canonicalBytes.length
            || canonicalBytes.subarray(unit.start_byte, unit.end_byte).toString('utf8') !== unit.text
            || sha256(canonicalBytes.subarray(unit.start_byte, unit.end_byte)) !== unit.text_sha256) {
            throw new Error('SOURCE_CONTEXT_UNIT_MISMATCH');
          }
          for (const candidate of snapshot.candidates.filter((row) => row.source_unit_id === unit.source_unit_id)) {
            const evidence = candidate.evidence;
            if (evidence?.verification_state !== 'EXACT_UNIQUE_MATCH') continue;
            const { evidence_span_id: evidenceId, ...evidenceBody } = evidence;
            if (evidence.document_id !== saved.document_id || evidence.source_unit_id !== unit.source_unit_id
              || !evidenceId || contentId('evidence-span', evidenceBody) !== evidenceId
              || !Number.isSafeInteger(evidence.start_byte) || !Number.isSafeInteger(evidence.end_byte)
              || evidence.start_byte < unit.start_byte || evidence.end_byte > unit.end_byte || evidence.end_byte <= evidence.start_byte
              || canonicalBytes.subarray(evidence.start_byte, evidence.end_byte).toString('utf8') !== evidence.quotation
              || sha256(canonicalBytes.subarray(evidence.start_byte, evidence.end_byte)) !== evidence.quotation_sha256) {
              throw new Error('SOURCE_CONTEXT_EVIDENCE_MISMATCH');
            }
          }
          const maxEnd = Math.min(canonicalBytes.length, unit.end_byte + 8192);
          const nextLine = canonicalBytes.indexOf(10, Math.min(canonicalBytes.length, unit.end_byte + 2048));
          let end = nextLine >= 0 && nextLine <= maxEnd ? nextLine : maxEnd;
          while (end < canonicalBytes.length && (canonicalBytes[end] & 0xc0) === 0x80) end -= 1;
          return {
            source_unit_id: unit.source_unit_id,
            start_byte: unit.start_byte,
            end_byte: end,
            saved_passage_end_byte: unit.end_byte,
            text: canonicalBytes.subarray(unit.start_byte, end).toString('utf8'),
            more_source_follows: end < canonicalBytes.length
          };
        });
        return {
          analysis_snapshot_id: snapshot.analysis_snapshot_id,
          document_id: saved.document_id,
          verification_document_id: document.document_id,
          verification_retrieved_at: document.retrieved_at,
          canonical_sha256: saved.canonical_sha256,
          verification_state: 'MATCHES_SAVED_SOURCE',
          passages
        };
      })().catch((error) => { pending = null; throw error; });
    }
    return JSON.parse(JSON.stringify(await pending));
  };
}

function createVerifiedRehydratingSourceCore({ snapshot, loadSource }) {
  if (!snapshot || snapshot.documents?.length !== 1 || typeof snapshot.admission_set_id !== 'string') {
    throw new Error('SOURCE_CONTEXT_REHYDRATION_SCOPE_UNSUPPORTED');
  }
  let pending;
  async function verified() {
    if (!pending) {
      pending = (async () => {
        const loaded = await loadSource();
        const read = createVerifiedSourceContextReader({ snapshot, loadSource: async () => loaded });
        const context = await read();
        return {
          admission: {
            admission_set_id: snapshot.admission_set_id,
            transaction_id: snapshot.transaction_id,
            documents: JSON.parse(JSON.stringify(snapshot.documents)),
            source_units: JSON.parse(JSON.stringify(snapshot.source_units)),
            source_gaps: JSON.parse(JSON.stringify(snapshot.execution_coverage?.source_gaps || []))
          },
          admittedSourceId: context.document_id,
          canonicalBytes: Buffer.from(loaded.canonicalBytes)
        };
      })().catch((error) => { pending = null; throw error; });
    }
    return pending;
  }
  const document = snapshot.documents[0];
  return Object.freeze({
    state: 'READY',
    componentVersion: document.shared_component_version,
    componentCodeDigest: document.component_code_digest,
    canonicalisationProfileVersion: document.canonicalisation_profile_version,
    canonicalisationProfileDigest: document.canonical_byte_derivation?.profile_digest,
    canonicalisationConfigDigest: document.canonical_byte_derivation?.profile_config_digest,
    async getAdmissionSet(admissionSetId) {
      const value = await verified();
      if (admissionSetId !== value.admission.admission_set_id) throw new Error('SOURCE_CONTEXT_ADMISSION_ID_REFUSED');
      return JSON.parse(JSON.stringify(value.admission));
    },
    async readCanonicalBytes(admittedSourceId) {
      const value = await verified();
      if (admittedSourceId !== value.admittedSourceId) throw new Error('SOURCE_CONTEXT_DOCUMENT_ID_REFUSED');
      return Buffer.from(value.canonicalBytes);
    }
  });
}

module.exports = { createVerifiedRehydratingSourceCore, createVerifiedSourceContextReader };
