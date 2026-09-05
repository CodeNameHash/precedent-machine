const crypto = require('node:crypto');
const { assertAdmittedSourceProvenance } = require('./shared-source-core-adapter');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');

const ANALYSIS_CONTRACT_VERSION = 'storylines-analysis-snapshot/0.1.0';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function contentId(kind, value) {
  const digest = crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
  return `${kind}:${digest}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createInMemoryAnalysisStore() {
  const runs = new Map();
  const snapshots = new Map();
  const idempotency = new Map();
  return {
    findRunByIdempotencyKey(key) {
      const id = idempotency.get(key);
      return id ? clone(runs.get(id)) : null;
    },
    getRun(id) {
      const value = runs.get(id);
      return value ? clone(value) : null;
    },
    putRun(run) {
      if (runs.has(run.analysis_run_id)) throw new Error('Analysis run is immutable');
      runs.set(run.analysis_run_id, clone(run));
      idempotency.set(run.idempotency_key, run.analysis_run_id);
    },
    transitionRun(id, expectedStatus, next) {
      const current = runs.get(id);
      if (!current) throw new Error(`Unknown analysis run ${id}`);
      if (current.status !== expectedStatus) throw new Error(`Expected ${expectedStatus}, found ${current.status}`);
      runs.set(id, clone({ ...current, ...next }));
    },
    putSnapshot(snapshot) {
      if (snapshots.has(snapshot.analysis_snapshot_id)) throw new Error('Analysis snapshot is immutable');
      snapshots.set(snapshot.analysis_snapshot_id, clone(snapshot));
    },
    getSnapshot(id) {
      const value = snapshots.get(id);
      return value ? clone(value) : null;
    }
  };
}

function assertStartInput(input) {
  for (const field of ['transaction_id', 'admission_set_id', 'extraction_profile_id', 'idempotency_key']) {
    if (typeof input[field] !== 'string' || input[field].length === 0) {
      throw new TypeError(`${field} is required`);
    }
  }
}

function createStorylineAnalysis({ sourceCore, store = createInMemoryAnalysisStore() }) {
  if (!sourceCore || sourceCore.state !== 'READY') {
    throw new Error(`Shared Source Core unavailable: ${sourceCore?.reason || 'NOT_BOUND'}`);
  }

  async function startStorylineAnalysis(input) {
    assertStartInput(input);
    const prior = store.findRunByIdempotencyKey(input.idempotency_key);
    if (prior) {
      const sameInput = ['transaction_id', 'admission_set_id', 'extraction_profile_id']
        .every((field) => prior[field] === input[field]);
      if (!sameInput) throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      return { analysis_run_id: prior.analysis_run_id };
    }
    const analysis_run_id = contentId('analysis-run', {
      contract_version: ANALYSIS_CONTRACT_VERSION,
      ...input
    });
    store.putRun({
      analysis_run_id,
      contract_version: ANALYSIS_CONTRACT_VERSION,
      ...clone(input),
      status: 'queued',
      analysis_snapshot_id: null,
      failure: null
    });
    return { analysis_run_id };
  }

  async function resumeStorylineAnalysis(analysisRunId) {
    const run = store.getRun(analysisRunId);
    if (!run) throw new Error(`Unknown analysis run ${analysisRunId}`);
    if (run.status === 'ready') return { analysis_snapshot_id: run.analysis_snapshot_id };
    if (run.status !== 'queued' && run.status !== 'partial' && run.status !== 'failed') {
      throw new Error(`Analysis run cannot resume from ${run.status}`);
    }
    store.transitionRun(analysisRunId, run.status, { status: 'running', failure: null });

    try {
      const admission = await sourceCore.getAdmissionSet(run.admission_set_id);
      if (!admission || admission.admission_set_id !== run.admission_set_id) {
        throw new Error('ADMISSION_SET_ID_MISMATCH');
      }
      if (admission.transaction_id !== run.transaction_id) {
        throw new Error('ADMISSION_TRANSACTION_MISMATCH');
      }
      if (!Array.isArray(admission.source_units) || admission.source_units.length === 0) {
        throw new Error('ADMISSION_HAS_NO_SOURCE_UNITS');
      }
      if (!Array.isArray(admission.documents) || admission.documents.length === 0) {
        throw new Error('ADMISSION_HAS_NO_DOCUMENTS');
      }
      const documentIds = new Set();
      const admittedSourceIds = new Set();
      for (const admitted of admission.documents) {
        assertAdmittedSourceProvenance(admitted, sourceCore);
        if (documentIds.has(admitted.document_id)) throw new Error('DUPLICATE_ADMISSION_DOCUMENT_ID');
        if (admittedSourceIds.has(admitted.admitted_source_id)) throw new Error('DUPLICATE_ADMITTED_SOURCE_ID');
        documentIds.add(admitted.document_id);
        admittedSourceIds.add(admitted.admitted_source_id);
        if (
          admitted.shared_component_version !== sourceCore.componentVersion
          || admitted.component_code_digest !== sourceCore.componentCodeDigest
          || admitted.canonicalisation_profile_version !== sourceCore.canonicalisationProfileVersion
        ) {
          throw new Error('ADMISSION_SHARED_COMPONENT_BINDING_MISMATCH');
        }
      }
      const sourceUnitIds = new Set();
      for (const unit of admission.source_units) {
        if (!documentIds.has(unit.document_id)) throw new Error('SOURCE_UNIT_DOCUMENT_NOT_ADMITTED');
        if (sourceUnitIds.has(unit.source_unit_id)) throw new Error('DUPLICATE_SOURCE_UNIT_ID');
        sourceUnitIds.add(unit.source_unit_id);
      }
      const documents = [];
      const sourceUnits = [];
      for (const admitted of admission.documents) {
        const canonicalBytes = await sourceCore.readCanonicalBytes(admitted.admitted_source_id);
        if (sha256(canonicalBytes) !== admitted.canonical_sha256) {
          throw new Error('CANONICAL_BYTES_HASH_MISMATCH');
        }
        documents.push({
          document_id: admitted.document_id,
          admitted_source_id: admitted.admitted_source_id,
          requested_sec_url: admitted.requested_sec_url,
          validated_final_url: admitted.validated_final_url,
          retrieval_headers: clone(admitted.retrieval_headers),
          retrieved_at: admitted.retrieved_at,
          raw_sha256: admitted.raw_sha256,
          canonical_sha256: admitted.canonical_sha256,
          canonical_byte_derivation: clone(admitted.canonical_byte_derivation),
          source_map: clone(admitted.source_map),
          shared_component_version: admitted.shared_component_version,
          component_code_digest: admitted.component_code_digest,
          canonicalisation_profile_version: admitted.canonicalisation_profile_version
        });
        for (const unit of admission.source_units.filter((row) => row.document_id === admitted.document_id)) {
          const exact = sliceUtf8(canonicalBytes, unit.start_byte, unit.end_byte);
          if (exact.sha256 !== unit.text_sha256 || (unit.text != null && exact.text !== unit.text)) {
            throw new Error('SOURCE_UNIT_BYTES_MISMATCH');
          }
          sourceUnits.push({
            source_unit_id: unit.source_unit_id,
            document_id: unit.document_id,
            start_byte: unit.start_byte,
            end_byte: unit.end_byte,
            text_sha256: exact.sha256,
            text: exact.text
          });
        }
      }
      const body = {
        contract_version: ANALYSIS_CONTRACT_VERSION,
        analysis_run_id: analysisRunId,
        transaction_id: run.transaction_id,
        admission_set_id: run.admission_set_id,
        extraction_profile_id: run.extraction_profile_id,
        status: 'completed',
        documents,
        source_units: sourceUnits,
        candidates: [],
        occurrences: [],
        revisions: [],
        model_runs: [],
        factual_output: [],
        coverage: { status: 'NOT_RUN', processed_source_unit_ids: [], failed_source_unit_ids: [] },
        trust_envelope: {
          source_examination_state: 'NOT_EXAMINED',
          source_gaps: clone(admission.source_gaps || []),
          excluded_items: []
        }
      };
      const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
      store.putSnapshot(snapshot);
      store.transitionRun(analysisRunId, 'running', {
        status: 'ready',
        analysis_snapshot_id: snapshot.analysis_snapshot_id
      });
      return { analysis_snapshot_id: snapshot.analysis_snapshot_id };
    } catch (error) {
      store.transitionRun(analysisRunId, 'running', {
        status: 'failed',
        failure: String(error.message || error)
      });
      throw error;
    }
  }

  function getStorylineAnalysis(analysisRunId) {
    const run = store.getRun(analysisRunId);
    if (!run) return null;
    if (run.status === 'ready') return { status: 'ready', analysis_snapshot_id: run.analysis_snapshot_id };
    if (run.status === 'failed') return { status: 'failed', failure: run.failure };
    return { status: run.status };
  }

  return { getStorylineAnalysis, resumeStorylineAnalysis, startStorylineAnalysis, store };
}

module.exports = {
  ANALYSIS_CONTRACT_VERSION,
  contentId,
  createInMemoryAnalysisStore,
  createStorylineAnalysis
};
