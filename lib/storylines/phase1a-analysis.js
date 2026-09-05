const { contentId } = require('./phase0-analysis');
const { assertAdmittedSourceProvenance } = require('./shared-source-core-adapter');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');
const { modelRequestDigest } = require('./phase1a-model-provider');
const { createFilePhase1AStore, createMemoryPhase1AStore } = require('./phase1a-store');

const PHASE1A_CONTRACT_VERSION = 'storylines-analysis-snapshot/1.0.0';
const OCCURRENCE_IDENTITY_VERSION = '2.0.0';
const BID_EXTRACTION_PROFILE = Object.freeze({
  profile_id: 'storylines-bid-extraction',
  version: '1.0.0',
  bounded_input: 'ONE_SOURCE_UNIT',
  limits: Object.freeze({
    max_source_unit_bytes: 16 * 1024,
    max_linkage_source_units: 32,
    max_linkage_candidates: 128,
    max_linkage_passage_bytes: 128 * 1024
  }),
  concepts: Object.freeze({
    'bid.proposal': Object.freeze({
      required_value_fields: Object.freeze(['bidder', 'target', 'proposal_date', 'consideration'])
    })
  })
});
const EXPANDED_BID_EXTRACTION_PROFILE = Object.freeze({
  ...BID_EXTRACTION_PROFILE,
  version: '2.0.0',
  concepts: Object.freeze({
    ...BID_EXTRACTION_PROFILE.concepts,
    'bid.announcement_basis': Object.freeze({
      required_value_fields: Object.freeze(['bidder', 'target', 'announcement_date', 'date_qualifier', 'basis', 'related_bid_evidence_sha256'])
    }),
    'bid.post_date_willingness': Object.freeze({
      required_value_fields: Object.freeze(['bidder', 'target', 'timing_reference', 'modality', 'willingness', 'related_bid_evidence_sha256'])
    }),
    'bid.relative_order': Object.freeze({
      required_value_fields: Object.freeze(['earlier_bid_evidence_sha256', 'later_bid_evidence_sha256', 'relationship', 'sequence_language'])
    })
  })
});
const LINK_RELATIONSHIPS = new Set(['CONTEXT_FOR', 'REVISION_OF', 'SAME_PROPOSAL']);

function promptTemplate(templateId, text) {
  const template = { template_id: templateId, version: '1.0.0', text };
  return Object.freeze({ ...template, digest: contentId('prompt-template', template) });
}

const BID_EXTRACTION_PROMPT = promptTemplate(
  'storylines-bid-source-unit',
  'Read only the supplied source unit. Propose atomic candidate meanings with verbatim quotations. Propose coverage separately. Do not accept legal meaning.'
);
const BID_LINKAGE_PROMPT = promptTemplate(
  'storylines-bid-cross-unit-linkage',
  'Read only the supplied verified candidates and cited passages. Propose cross-unit links by candidate ID. Do not accept legal meaning.'
);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function assertInput(input, extractionProfile) {
  for (const field of ['transaction_id', 'admission_set_id', 'extraction_profile_id', 'idempotency_key']) {
    if (typeof input[field] !== 'string' || input[field].length === 0) throw new TypeError(`${field} is required`);
  }
  if (input.extraction_profile_id !== extractionProfile.profile_id) {
    throw new Error('EXTRACTION_PROFILE_NOT_SUPPORTED');
  }
}

function createOccurrenceId(candidate, identityVersion = '1.0.0') {
  if (!['1.0.0', OCCURRENCE_IDENTITY_VERSION].includes(identityVersion)) {
    throw new Error('OCCURRENCE_IDENTITY_VERSION_NOT_SUPPORTED');
  }
  const identity = {
    concept_id: candidate.concept_id,
    relevant_actors: {
      bidder: candidate.value?.bidder || null,
      target: candidate.value?.target || null
    },
    event_anchor: candidate.value?.proposal_date || null,
    document_context: {
      document_id: candidate.document_id,
      source_unit_id: candidate.source_unit_id
    }
  };
  if (identityVersion === OCCURRENCE_IDENTITY_VERSION) {
    identity.identity_version = identityVersion;
    if (candidate.evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
      && candidate.evidence.evidence_span_id) {
      identity.source_event_anchor = candidate.evidence.evidence_span_id;
    } else {
      if (!candidate.candidate_id) throw new Error('UNVERIFIED_OCCURRENCE_CANDIDATE_ID_REQUIRED');
      identity.unverified_candidate_id = candidate.candidate_id;
    }
  }
  return contentId('occurrence', identity);
}

function createRevisionId(candidate, occurrenceId) {
  return contentId('revision', {
    occurrence_id: occurrenceId,
    proposed_value: candidate.value,
    evidence_span_id: candidate.evidence.evidence_span_id,
    producer_model_run_id: candidate.route_provenance.model_run_id,
    disposition: candidate.disposition,
    disposition_reason: candidate.disposition_reason,
    review_state: candidate.review_state
  });
}

function verifyQuotation(unit, quotation) {
  if (typeof quotation !== 'string' || quotation.length === 0) {
    return { evidence_span_id: null, verification_state: 'NO_QUOTATION', quotation: quotation || null };
  }
  const unitBytes = Buffer.from(unit.text, 'utf8');
  const quoteBytes = Buffer.from(quotation, 'utf8');
  const first = unitBytes.indexOf(quoteBytes);
  if (first < 0) return { evidence_span_id: null, verification_state: 'NO_MATCH', quotation };
  if (unitBytes.indexOf(quoteBytes, first + 1) >= 0) {
    return { evidence_span_id: null, verification_state: 'AMBIGUOUS_MATCH', quotation };
  }
  const startByte = unit.start_byte + first;
  const endByte = startByte + quoteBytes.length;
  const evidence = {
    document_id: unit.document_id,
    source_unit_id: unit.source_unit_id,
    start_byte: startByte,
    end_byte: endByte,
    quotation,
    quotation_sha256: sha256(quoteBytes),
    verification_state: 'EXACT_UNIQUE_MATCH'
  };
  return { evidence_span_id: contentId('evidence-span', evidence), ...evidence };
}

function triageCandidate(conceptId, value, evidence, extractionProfile = BID_EXTRACTION_PROFILE) {
  const concept = extractionProfile.concepts[conceptId];
  if (!concept) {
    if (evidence.verification_state === 'EXACT_UNIQUE_MATCH') {
      return { disposition: 'open_world', reason: 'SUPPORTED_UNKNOWN_CONCEPT' };
    }
    return { disposition: 'review_queue', reason: 'UNKNOWN_CONCEPT_INADEQUATE_PROOF' };
  }
  const complete = concept.required_value_fields.every((field) => typeof value?.[field] === 'string' && value[field].length > 0);
  if (!complete || evidence.verification_state !== 'EXACT_UNIQUE_MATCH') {
    return { disposition: 'review_queue', reason: 'KNOWN_CONCEPT_INADEQUATE_PROOF' };
  }
  return { disposition: 'resolved', reason: 'KNOWN_CONCEPT_EXACT_PROOF' };
}

function validateConceptValue(conceptId, value, quotation) {
  if (conceptId === 'bid.announcement_basis') {
    if (value.date_qualifier !== 'ON_OR_AROUND' || value.basis !== 'PROPOSAL_BASIS' || Object.hasOwn(value, 'expiry')) {
      throw new Error('ANNOUNCEMENT_BASIS_VALUE_INVALID');
    }
  }
  if (conceptId === 'bid.post_date_willingness') {
    if (value.modality !== 'MAY_NOT' || value.willingness !== 'ENTER_TRANSACTION'
      || value.timing_reference !== 'THEREAFTER' || Object.hasOwn(value, 'after_date') || Object.hasOwn(value, 'expiry')) {
      throw new Error('POST_DATE_WILLINGNESS_VALUE_INVALID');
    }
  }
  if (conceptId === 'bid.relative_order') {
    if (value.relationship !== 'BEFORE' || value.earlier_bid_evidence_sha256 === value.later_bid_evidence_sha256
      || typeof value.sequence_language !== 'string' || !value.sequence_language.trim() || !quotation.includes(value.sequence_language)) {
      throw new Error('RELATIVE_ORDER_VALUE_INVALID');
    }
  }
}

function processExtractionOutput(output, unit, modelRunId, extractionProfile = BID_EXTRACTION_PROFILE) {
  if (!Array.isArray(output.candidates)) throw new Error('EXTRACTION_CANDIDATES_REQUIRED');
  if (!output.proposed_coverage || !['COMPLETE', 'PARTIAL'].includes(output.proposed_coverage.state)
    || !Array.isArray(output.proposed_coverage.concept_ids)) {
    throw new Error('PROPOSED_COVERAGE_INVALID');
  }
  if (output.proposed_coverage.concept_ids.some((value) => typeof value !== 'string' || value.length === 0)
    || new Set(output.proposed_coverage.concept_ids).size !== output.proposed_coverage.concept_ids.length) {
    throw new Error('PROPOSED_COVERAGE_INVALID');
  }
  const candidates = output.candidates.map((proposed) => {
    if (typeof proposed.concept_id !== 'string' || !proposed.value || typeof proposed.value !== 'object') {
      throw new Error('ATOMIC_CANDIDATE_INVALID');
    }
    if (Object.hasOwn(extractionProfile.concepts, proposed.concept_id)) {
      validateConceptValue(proposed.concept_id, proposed.value, proposed.quotation || '');
    }
    const evidence = verifyQuotation(unit, proposed.quotation);
    const triage = triageCandidate(proposed.concept_id, proposed.value, evidence, extractionProfile);
    const identityBody = {
      concept_id: proposed.concept_id,
      value: clone(proposed.value),
      document_id: unit.document_id,
      source_unit_id: unit.source_unit_id,
      evidence,
      producer_model_run_id: modelRunId,
      extraction_profile_id: extractionProfile.profile_id,
      extraction_profile_version: extractionProfile.version
    };
    return {
      candidate_id: contentId('candidate', identityBody),
      ...identityBody,
      review_state: 'PROPOSED',
      disposition: triage.disposition,
      disposition_reason: triage.reason,
      route_provenance: {
        router: 'BOUNDED_SOURCE_UNIT/V1',
        source_unit_id: unit.source_unit_id,
        model_run_id: modelRunId,
        extraction_profile_id: extractionProfile.profile_id,
        extraction_profile_version: extractionProfile.version
      }
    };
  });
  if (new Set(candidates.map((candidate) => candidate.candidate_id)).size !== candidates.length) {
    throw new Error('DUPLICATE_ATOMIC_CANDIDATE');
  }
  for (const condition of candidates.filter((candidate) => Object.hasOwn(extractionProfile.concepts, candidate.concept_id)
    && ['bid.announcement_basis', 'bid.post_date_willingness'].includes(candidate.concept_id))) {
    const matches = candidates.filter((candidate) => candidate.concept_id === 'bid.proposal'
      && candidate.evidence.quotation_sha256 === condition.value.related_bid_evidence_sha256);
    if (matches.length !== 1) throw new Error('BID_CONDITION_LINK_INVALID');
  }
  for (const order of candidates.filter((candidate) => Object.hasOwn(extractionProfile.concepts, candidate.concept_id)
    && candidate.concept_id === 'bid.relative_order')) {
    const endpoints = ['earlier_bid_evidence_sha256', 'later_bid_evidence_sha256'].map((field) => candidates.filter((candidate) => (
      candidate.concept_id === 'bid.proposal'
      && candidate.evidence.verification_state === 'EXACT_UNIQUE_MATCH'
      && candidate.evidence.quotation_sha256 === order.value[field]
    )));
    if (endpoints.some((matches) => matches.length !== 1) || endpoints[0][0].candidate_id === endpoints[1][0].candidate_id) {
      throw new Error('RELATIVE_ORDER_ENDPOINTS_INVALID');
    }
  }
  if (extractionProfile.version !== BID_EXTRACTION_PROFILE.version) {
    candidates.sort((left, right) => (left.evidence.start_byte ?? Number.MAX_SAFE_INTEGER)
      - (right.evidence.start_byte ?? Number.MAX_SAFE_INTEGER) || left.candidate_id.localeCompare(right.candidate_id));
  }
  return {
    candidates,
    coverage_record: {
      coverage_record_id: contentId('coverage-record', {
        source_unit_id: unit.source_unit_id,
        state: output.proposed_coverage.state,
        concept_ids: output.proposed_coverage.concept_ids,
        producer_model_run_id: modelRunId
      }),
      source_unit_id: unit.source_unit_id,
      proposal_state: output.proposed_coverage.state,
      proposed_concept_ids: [...output.proposed_coverage.concept_ids],
      review_state: 'PROPOSED',
      model_run_id: modelRunId
    }
  };
}

function validateLinks(output, candidates) {
  if (!output || !Array.isArray(output.links)) throw new Error('LINKAGE_OUTPUT_INVALID');
  const byId = new Map(candidates.map((candidate) => [candidate.candidate_id, candidate]));
  const links = [];
  const errors = [];
  const linkIds = new Set();
  for (const proposed of output.links) {
    const left = byId.get(proposed.candidate_id);
    const right = byId.get(proposed.related_candidate_id);
    let reason = null;
    if (!left || !right) reason = 'UNKNOWN_CANDIDATE';
    else if (left.candidate_id === right.candidate_id) reason = 'SELF_LINK';
    else if (left.source_unit_id === right.source_unit_id) reason = 'SAME_UNIT_LINK';
    else if (!LINK_RELATIONSHIPS.has(proposed.relationship)) reason = 'UNKNOWN_RELATIONSHIP';
    else if (left.evidence.verification_state !== 'EXACT_UNIQUE_MATCH'
      || right.evidence.verification_state !== 'EXACT_UNIQUE_MATCH') reason = 'UNVERIFIED_EVIDENCE';
    if (reason) {
      errors.push({ proposed: clone(proposed), reason });
      continue;
    }
    const body = {
      candidate_id: left.candidate_id,
      related_candidate_id: right.candidate_id,
      relationship: proposed.relationship
    };
    const linkId = contentId('candidate-link', body);
    if (linkIds.has(linkId)) {
      errors.push({ proposed: clone(proposed), reason: 'DUPLICATE_LINK' });
      continue;
    }
    linkIds.add(linkId);
    links.push({ link_id: linkId, ...body, review_state: 'PROPOSED' });
  }
  return { errors, links, proposedCount: output.links.length };
}

async function loadVerifiedAdmission(sourceCore, run, extractionProfile = BID_EXTRACTION_PROFILE) {
  const admission = await sourceCore.getAdmissionSet(run.admission_set_id);
  if (!admission || admission.admission_set_id !== run.admission_set_id) throw new Error('ADMISSION_SET_ID_MISMATCH');
  if (admission.transaction_id !== run.transaction_id) throw new Error('ADMISSION_TRANSACTION_MISMATCH');
  if (!Array.isArray(admission.documents) || admission.documents.length === 0) throw new Error('ADMISSION_HAS_NO_DOCUMENTS');
  if (!Array.isArray(admission.source_units) || admission.source_units.length === 0) throw new Error('ADMISSION_HAS_NO_SOURCE_UNITS');
  const documents = [];
  const documentBytes = new Map();
  const documentIds = new Set();
  const admittedSourceIds = new Set();
  for (const document of admission.documents) {
    assertAdmittedSourceProvenance(document, sourceCore);
    if (documentIds.has(document.document_id)) throw new Error('DUPLICATE_ADMISSION_DOCUMENT_ID');
    if (admittedSourceIds.has(document.admitted_source_id)) throw new Error('DUPLICATE_ADMITTED_SOURCE_ID');
    if (document.shared_component_version !== sourceCore.componentVersion
      || document.component_code_digest !== sourceCore.componentCodeDigest
      || document.canonicalisation_profile_version !== sourceCore.canonicalisationProfileVersion) {
      throw new Error('ADMISSION_SHARED_COMPONENT_BINDING_MISMATCH');
    }
    documentIds.add(document.document_id);
    admittedSourceIds.add(document.admitted_source_id);
    const bytes = await sourceCore.readCanonicalBytes(document.admitted_source_id);
    if (sha256(bytes) !== document.canonical_sha256) throw new Error('CANONICAL_BYTES_HASH_MISMATCH');
    documentBytes.set(document.document_id, bytes);
    documents.push(clone(document));
  }
  const sourceUnitIds = new Set();
  const sourceUnits = [];
  for (const unit of admission.source_units) {
    if (!documentIds.has(unit.document_id)) throw new Error('SOURCE_UNIT_DOCUMENT_NOT_ADMITTED');
    if (sourceUnitIds.has(unit.source_unit_id)) throw new Error('DUPLICATE_SOURCE_UNIT_ID');
    sourceUnitIds.add(unit.source_unit_id);
    const exact = sliceUtf8(documentBytes.get(unit.document_id), unit.start_byte, unit.end_byte);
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
  if (sourceUnits.some((unit) => Buffer.byteLength(unit.text, 'utf8') > extractionProfile.limits.max_source_unit_bytes)) {
    throw new Error('SOURCE_UNIT_EXCEEDS_EXTRACTION_BOUND');
  }
  if (sourceUnits.length > extractionProfile.limits.max_linkage_source_units) {
    throw new Error('LINKAGE_SOURCE_UNIT_BOUND_EXCEEDED');
  }
  if (sum(sourceUnits.map((unit) => Buffer.byteLength(unit.text, 'utf8')))
    > extractionProfile.limits.max_linkage_passage_bytes) {
    throw new Error('LINKAGE_PASSAGE_BOUND_EXCEEDED');
  }
  return { documents, sourceUnits, sourceGaps: clone(admission.source_gaps || []) };
}

function modelRunProjection(record) {
  return {
    model_run_id: record.model_run_id,
    purpose: record.purpose,
    request_digest: record.request_digest,
    response_digest: record.response_digest,
    provider: record.response.provider,
    model: record.response.model,
    parameters: clone(record.response.parameters),
    usage: clone(record.response.usage),
    prompt_template_digest: record.prompt_template_digest,
    extraction_profile_version: record.extraction_profile_version,
    source_unit_digest: record.source_unit_digest,
    cost_usd: record.cost_usd
  };
}

function createPhase1AAnalysis({ sourceCore, provider, store = createMemoryPhase1AStore(), clock = () => Date.now(), extractionProfile = BID_EXTRACTION_PROFILE }) {
  if (!sourceCore || sourceCore.state !== 'READY') throw new Error(`Shared Source Core unavailable: ${sourceCore?.reason || 'NOT_BOUND'}`);
  if (!provider || typeof provider.complete !== 'function') throw new Error('MODEL_PROVIDER_REQUIRED');

  function metricsFor(run, sourceUnitCount, linkageProposed = 0, linkageErrors = 0) {
    const modelRuns = store.listModelRuns(run.analysis_run_id).filter((record) => record.status === 'COMPLETED');
    const candidates = Object.values(run.unit_results || {}).flatMap((result) => result.candidates);
    const failures = candidates.filter((candidate) => candidate.evidence.verification_state !== 'EXACT_UNIQUE_MATCH').length;
    const elapsed = Math.max(0, clock() - run.analysis_processing_started_at_ms);
    return {
      analysis_processing_elapsed_ms: elapsed,
      model_cost_usd: sum(modelRuns.map((record) => record.response.usage.cost_usd)),
      evidence_failure_rate: candidates.length === 0 ? 0 : failures / candidates.length,
      linkage_error_rate: linkageProposed === 0 ? 0 : linkageErrors / linkageProposed,
      processing_throughput_units_per_second: sourceUnitCount === 0 ? 0 : sourceUnitCount / (Math.max(elapsed, 1) / 1000)
    };
  }

  function storeSnapshot(run, admission, options = {}) {
    const candidates = options.candidates || admission.sourceUnits
      .flatMap((unit) => run.unit_results[unit.source_unit_id]?.candidates || []);
    const occurrences = candidates.map((candidate) => {
      const occurrenceId = createOccurrenceId(candidate, run.occurrence_identity_version || '1.0.0');
      return {
        occurrence_id: occurrenceId,
        concept_id: candidate.concept_id,
        relevant_actors: {
          bidder: candidate.value?.bidder || null,
          target: candidate.value?.target || null
        },
        event_anchor: candidate.value?.proposal_date || null,
        document_id: candidate.document_id,
        source_unit_id: candidate.source_unit_id,
        review_state: 'PROPOSED'
      };
    });
    const revisions = candidates.map((candidate, index) => ({
      revision_id: createRevisionId(candidate, occurrences[index].occurrence_id),
      occurrence_id: occurrences[index].occurrence_id,
      candidate_id: candidate.candidate_id,
      proposed_value: clone(candidate.value),
      evidence_span_id: candidate.evidence.evidence_span_id,
      producer_model_run_id: candidate.route_provenance.model_run_id,
      disposition: candidate.disposition,
      disposition_reason: candidate.disposition_reason,
      review_state: candidate.review_state
    }));
    const successfulModelRuns = store.listModelRuns(run.analysis_run_id)
      .filter((record) => record.status === 'COMPLETED')
      .map(modelRunProjection);
    const failedSourceUnitIds = clone(options.failedSourceUnitIds || run.failed_source_unit_ids || []);
    const body = {
      contract_version: PHASE1A_CONTRACT_VERSION,
      ...(run.occurrence_identity_version ? { occurrence_identity_version: run.occurrence_identity_version } : {}),
      analysis_run_id: run.analysis_run_id,
      transaction_id: run.transaction_id,
      admission_set_id: run.admission_set_id,
      extraction_profile: clone(run.extraction_profile || BID_EXTRACTION_PROFILE),
      status: options.status || 'completed',
      documents: admission.documents,
      source_units: admission.sourceUnits,
      candidates,
      occurrences,
      revisions,
      links: clone(options.links || []),
      linkage_errors: clone(options.linkageErrors || []),
      coverage_records: admission.sourceUnits
        .map((unit) => run.unit_results[unit.source_unit_id]?.coverage_record)
        .filter(Boolean),
      execution_coverage: {
        status: options.status === 'partial' ? 'PARTIAL' : 'COMPLETE',
        processed_source_unit_ids: [...run.completed_source_unit_ids],
        failed_source_unit_ids: failedSourceUnitIds,
        source_gaps: admission.sourceGaps
      },
      model_runs: successfulModelRuns,
      factual_output: [],
      trust_envelope: {
        legal_meaning_state: 'PROPOSED',
        coverage_state: 'PARTIAL',
        coverage_review_state: 'PROPOSED',
        failure: clone(options.failure || null)
      }
    };
    const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
    store.putSnapshot(snapshot);
    return snapshot;
  }

  async function invokeModel(run, purpose, request, runProfile) {
    const prompt = purpose === 'source-unit-extraction' ? BID_EXTRACTION_PROMPT : BID_LINKAGE_PROMPT;
    const promptedRequest = { ...clone(request), prompt_template: prompt };
    const requestDigest = modelRequestDigest(promptedRequest);
    const boundedRequest = { ...promptedRequest, request_digest: requestDigest };
    const started = clock();
    const sourceUnitDigest = purpose === 'source-unit-extraction'
      ? request.source_unit.text_sha256
      : contentId('linkage-source-units', request.passages.map((passage) => ({
        source_unit_id: passage.source_unit_id,
        text_sha256: sha256(Buffer.from(passage.text, 'utf8'))
      })));
    const prior = store.listModelRuns(run.analysis_run_id)
      .find((record) => record.status === 'COMPLETED' && record.request_digest === requestDigest);
    if (prior) return prior;
    try {
      const response = await provider.complete(boundedRequest);
      const completed = clock();
      const stableRecord = {
        analysis_run_id: run.analysis_run_id,
        purpose,
        request_digest: requestDigest,
        response_digest: contentId('model-response', response),
        prompt_template_digest: prompt.digest,
        extraction_profile_version: runProfile.version,
        source_unit_digest: sourceUnitDigest,
        status: 'COMPLETED',
        response: clone(response)
      };
      const record = {
        model_run_id: contentId('model-run', stableRecord),
        ...stableRecord,
        request: boundedRequest,
        started_at_ms: started,
        completed_at_ms: completed,
        elapsed_ms: Math.max(0, completed - started),
        cost_usd: response.usage.cost_usd
      };
      store.putModelRun(record);
      return record;
    } catch (error) {
      const completed = clock();
      const stableRecord = {
        analysis_run_id: run.analysis_run_id,
        purpose,
        request_digest: requestDigest,
        prompt_template_digest: prompt.digest,
        extraction_profile_version: runProfile.version,
        source_unit_digest: sourceUnitDigest,
        status: 'FAILED',
        error: String(error.message || error),
        attempt: store.listModelRuns(run.analysis_run_id).length + 1
      };
      const record = {
        model_run_id: contentId('model-run', stableRecord),
        ...stableRecord,
        request: boundedRequest,
        provider: provider.provider || 'unknown',
        model: provider.model || 'unknown',
        parameters: clone(provider.parameters || {}),
        started_at_ms: started,
        completed_at_ms: completed,
        elapsed_ms: Math.max(0, completed - started),
        cost_usd: 0
      };
      store.putModelRun(record);
      throw Object.assign(error, { modelRunId: record.model_run_id });
    }
  }

  async function startStorylineAnalysis(input) {
    assertInput(input, extractionProfile);
    const prior = store.findRunByIdempotencyKey(input.idempotency_key);
    if (prior) {
      const priorProfile = prior.extraction_profile || BID_EXTRACTION_PROFILE;
      const same = ['transaction_id', 'admission_set_id', 'extraction_profile_id']
        .every((field) => prior[field] === input[field])
        && priorProfile.version === extractionProfile.version
        && contentId('extraction-profile', priorProfile) === contentId('extraction-profile', extractionProfile);
      if (!same) throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      return { analysis_run_id: prior.analysis_run_id };
    }
    const analysisRunId = contentId('analysis-run', {
      contract_version: PHASE1A_CONTRACT_VERSION,
      ...input,
      extraction_profile_version: extractionProfile.version,
      extraction_profile_digest: contentId('extraction-profile', extractionProfile),
      occurrence_identity_version: OCCURRENCE_IDENTITY_VERSION
    });
    store.putRun({
      analysis_run_id: analysisRunId,
      contract_version: PHASE1A_CONTRACT_VERSION,
      ...clone(input),
      extraction_profile: clone(extractionProfile),
      occurrence_identity_version: OCCURRENCE_IDENTITY_VERSION,
      status: 'queued',
      analysis_processing_started_at_ms: clock(),
      completed_source_unit_ids: [],
      failed_source_unit_ids: [],
      unit_results: {},
      linkage_result: null,
      analysis_snapshot_id: null,
      failure: null,
      metrics: null
    });
    return { analysis_run_id: analysisRunId };
  }

  async function resumeStorylineAnalysis(analysisRunId) {
    let run = store.getRun(analysisRunId);
    if (!run) throw new Error(`UNKNOWN_ANALYSIS_RUN:${analysisRunId}`);
    if (run.status === 'ready') return { status: 'ready', analysis_snapshot_id: run.analysis_snapshot_id };
    if (!['queued', 'partial', 'failed'].includes(run.status)) throw new Error(`ANALYSIS_RUN_CANNOT_RESUME:${run.status}`);
    store.updateRun(analysisRunId, run.status, { status: 'running', failure: null });
    run = store.getRun(analysisRunId);
    const runProfile = run.extraction_profile || BID_EXTRACTION_PROFILE;
    let admission;
    try {
      admission = await loadVerifiedAdmission(sourceCore, run, runProfile);
    } catch (error) {
      store.updateRun(analysisRunId, 'running', { status: 'failed', failure: String(error.message || error) });
      throw error;
    }

    for (const unit of admission.sourceUnits) {
      run = store.getRun(analysisRunId);
      if (run.unit_results[unit.source_unit_id]) continue;
      try {
        const modelRun = await invokeModel(run, 'source-unit-extraction', {
          purpose: 'source-unit-extraction',
          extraction_profile: runProfile,
          source_unit: unit
        }, runProfile);
        const result = processExtractionOutput(modelRun.response.output, unit, modelRun.model_run_id, runProfile);
        const completed = [...run.completed_source_unit_ids, unit.source_unit_id];
        store.updateRun(analysisRunId, 'running', {
          completed_source_unit_ids: completed,
          failed_source_unit_ids: run.failed_source_unit_ids.filter((id) => id !== unit.source_unit_id),
          unit_results: { ...run.unit_results, [unit.source_unit_id]: result }
        });
      } catch (error) {
        run = store.getRun(analysisRunId);
        const failed = [...new Set([...run.failed_source_unit_ids, unit.source_unit_id])];
        const failure = { stage: 'source-unit-extraction', source_unit_id: unit.source_unit_id, message: String(error.message || error) };
        const partial = storeSnapshot(run, admission, { status: 'partial', failedSourceUnitIds: failed, failure });
        store.updateRun(analysisRunId, 'running', {
          status: 'partial',
          failed_source_unit_ids: failed,
          analysis_snapshot_id: partial.analysis_snapshot_id,
          failure,
          metrics: metricsFor(run, run.completed_source_unit_ids.length)
        });
        return { status: 'partial', analysis_run_id: analysisRunId, analysis_snapshot_id: partial.analysis_snapshot_id };
      }
    }

    run = store.getRun(analysisRunId);
    const candidates = admission.sourceUnits.flatMap((unit) => run.unit_results[unit.source_unit_id].candidates);
    if (candidates.length > runProfile.limits.max_linkage_candidates) {
      store.updateRun(analysisRunId, 'running', { status: 'failed', failure: 'LINKAGE_CANDIDATE_BOUND_EXCEEDED' });
      throw new Error('LINKAGE_CANDIDATE_BOUND_EXCEEDED');
    }
    if (!run.linkage_result) {
      try {
        const modelRun = await invokeModel(run, 'cross-unit-linkage', {
          purpose: 'cross-unit-linkage',
          extraction_profile_id: runProfile.profile_id,
          candidates: candidates
            .filter((candidate) => candidate.evidence.verification_state === 'EXACT_UNIQUE_MATCH')
            .map((candidate) => ({
              candidate_id: candidate.candidate_id,
              concept_id: candidate.concept_id,
              value: candidate.value,
              source_unit_id: candidate.source_unit_id,
              quotation: candidate.evidence.quotation
            })),
          passages: admission.sourceUnits.map((unit) => ({ source_unit_id: unit.source_unit_id, text: unit.text }))
        }, runProfile);
        const linkage = validateLinks(modelRun.response.output, candidates);
        store.updateRun(analysisRunId, 'running', {
          linkage_result: { ...linkage, model_run_id: modelRun.model_run_id }
        });
      } catch (error) {
        run = store.getRun(analysisRunId);
        const failure = { stage: 'cross-unit-linkage', message: String(error.message || error) };
        const partial = storeSnapshot(run, admission, { status: 'partial', failure });
        store.updateRun(analysisRunId, 'running', {
          status: 'partial',
          analysis_snapshot_id: partial.analysis_snapshot_id,
          failure,
          metrics: metricsFor(run, admission.sourceUnits.length)
        });
        return { status: 'partial', analysis_run_id: analysisRunId, analysis_snapshot_id: partial.analysis_snapshot_id };
      }
    }

    run = store.getRun(analysisRunId);
    const finalCandidates = admission.sourceUnits.flatMap((unit) => run.unit_results[unit.source_unit_id].candidates);
    for (const error of run.linkage_result.errors) {
      for (const candidateId of [error.proposed.candidate_id, error.proposed.related_candidate_id]) {
        const candidate = finalCandidates.find((row) => row.candidate_id === candidateId);
        if (candidate) {
          candidate.disposition = 'review_queue';
          candidate.disposition_reason = `LINKAGE_VALIDATION_FAILED:${error.reason}`;
        }
      }
    }
    const snapshot = storeSnapshot(run, admission, {
      candidates: finalCandidates,
      links: run.linkage_result.links,
      linkageErrors: run.linkage_result.errors
    });
    const metrics = metricsFor(run, admission.sourceUnits.length, run.linkage_result.proposedCount, run.linkage_result.errors.length);
    store.updateRun(analysisRunId, 'running', {
      status: 'ready',
      analysis_snapshot_id: snapshot.analysis_snapshot_id,
      failed_source_unit_ids: [],
      failure: null,
      metrics
    });
    return { status: 'ready', analysis_snapshot_id: snapshot.analysis_snapshot_id };
  }

  function getStorylineAnalysis(analysisRunId) {
    const run = store.getRun(analysisRunId);
    if (!run) return null;
    return clone({
      status: run.status,
      analysis_snapshot_id: run.analysis_snapshot_id,
      completed_source_unit_ids: run.completed_source_unit_ids,
      failed_source_unit_ids: run.failed_source_unit_ids,
      failure: run.failure,
      metrics: run.metrics
    });
  }

  return { getStorylineAnalysis, resumeStorylineAnalysis, startStorylineAnalysis, store };
}

module.exports = {
  BID_EXTRACTION_PROFILE,
  EXPANDED_BID_EXTRACTION_PROFILE,
  PHASE1A_CONTRACT_VERSION,
  createFilePhase1AStore,
  createMemoryPhase1AStore,
  createOccurrenceId,
  createPhase1AAnalysis,
  createRevisionId,
  verifyQuotation
};
