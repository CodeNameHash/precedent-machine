const { contentId } = require('./phase0-analysis');
const { assertAdmittedSourceProvenance } = require('./shared-source-core-adapter');
const { sha256, sliceUtf8 } = require('./utf8-coordinates');
const { modelRequestDigest } = require('./phase1a-model-provider');
const { createFilePhase1AStore, createMemoryPhase1AStore } = require('./phase1a-store');
const {
  PROCESS_OCCURRENCE_IDENTITY_VERSION,
  PROCESS_EXTRACTION_PROFILE
} = require('./phase1c-process-profile');
const { PHASE2_OCCURRENCE_IDENTITY_VERSION, PHASE2_PROCESS_PROFILE } = require('./phase2-process-profile');
const { STRUCTURAL_RANGE_COLLECTION_VERSION } = require('./process-structural-range-profiles');
const { assertSameUnitSourceAnchorVersion, normaliseSameUnitSourceAnchors }
  = require('./process-same-unit-source-anchor');
const { assertCandidateProposalProvenance, partitionProcessCandidateProposals }
  = require('./phase1a-candidate-exclusion');
const { assertOrdinaryGovernedSourceDescriptor }
  = require('./ordinary-governed-source-descriptor');
const {
  getProcessProfileDefinition,
  isProcessProfileFamily: isProcessProfile,
  isKnownProcessConceptForProfile,
  isProcessValueCompleteForProfile,
  processOccurrenceDiscriminatorForProfile,
  processOccurrenceProjectionForProfile,
  processReferenceRequirementsForProfile,
  resolveProcessValuesForProfile,
  validateProcessClarificationForProfile,
  validateProcessValueForProfile
} = require('./process-profile-runtime');
const {
  buildOrderedSectionManifest,
  buildRangeEvidenceScopeIndex,
  buildReconciliationBatches,
  rankReconciliationEvidence,
  reconstructSectionContext
} = require('./phase1a-section-context');

const PHASE1A_CONTRACT_VERSION = 'storylines-analysis-snapshot/1.0.0';
const OCCURRENCE_IDENTITY_VERSION = '2.0.0';
const LEGACY_PROCESS_OUTPUT_CONTRACT_VERSION = 'storylines-codex-cli-process-output/1.0.0';
const ISOLATED_PROCESS_OUTPUT_CONTRACT_VERSIONS = Object.freeze([
  LEGACY_PROCESS_OUTPUT_CONTRACT_VERSION,
  'storylines-codex-cli-process-output/1.1.0',
  'storylines-codex-cli-process-output/2.0.0',
  'storylines-codex-cli-process-output/2.1.0',
  'storylines-codex-cli-process-output/2.2.0'
]);
const RECONCILIATION_NORMALIZATION_VERSION = '1.0.0';
const CONTEXT_CHECKPOINT_RECOVERY_VERSION = 'storylines-context-checkpoint-recovery/1.0.0';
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
const ORDERED_SECTION_EXTRACTION_PROFILE = Object.freeze({
  profile_id: 'storylines-ordered-section-extraction',
  version: '1.0.0',
  mode: 'ordered-section-v1',
  bounded_input: 'ONE_ORDERED_SOURCE_UNIT_WITH_PRIOR_CONTEXT',
  limits: Object.freeze({
    max_source_unit_bytes: 16 * 1024,
    max_linkage_candidates: 128,
    max_context_items: 64,
    max_context_bytes: 64 * 1024,
    max_extraction_request_bytes: 96 * 1024,
    max_reconciliation_batch_items: 64,
    max_reconciliation_batch_bytes: 64 * 1024,
    max_reconciliation_evidence_items: 64,
    max_reconciliation_request_bytes: 128 * 1024
  }),
  concepts: Object.freeze({})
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
const ORDERED_SECTION_EXTRACTION_PROMPT = promptTemplate(
  'storylines-ordered-section-source-unit',
  'Read only the current source unit and supplied preceding context. Propose atomic meanings with a verbatim quotation from the current unit. For every value field, state CURRENT_EVIDENCE or map PRIOR_CONTEXT to exact earlier evidence span IDs. Record unresolved references. Do not use future text or accept legal meaning.'
);
const ORDERED_SECTION_RECONCILIATION_PROMPT = promptTemplate(
  'storylines-ordered-section-reconciliation',
  'Read only the bounded unresolved work and exact evidence index. Resolve a reference only by proposing one append-only clarification by candidate and evidence span ID. Do not propose links. Preserve earlier uncertainty. Do not accept legal meaning.'
);
const ORDERED_RANGE_EXTRACTION_PROMPT = promptTemplate(
  'storylines-ordered-structural-range-source-unit',
  'Read only the current selected source unit and supplied preceding context. Selected ranges can be separated by disclosed substantive exclusions. Treat NONCONTIGUOUS_PRIOR_RANGE_CONTEXT as earlier evidence, not continuous prose. Propose atomic meanings with a verbatim quotation from the current unit. For every value field, state CURRENT_EVIDENCE or map PRIOR_CONTEXT to exact earlier evidence span IDs. CONTEXT_ONLY evidence cannot support field_evidence. Per-span range and exclusion scope is metadata, not evidence. Do not infer temporal or legal meaning across an exclusion from words such as thereafter. Record an unresolved reference unless exact supplied evidence supports the link. A heading is structural context, not standalone proof of an event. A range key and scope role are selection metadata, not evidence for any candidate field. A projection version count requires an express prose count and must not be inferred from table years. Do not use future text or accept legal meaning.'
);
const ORDERED_RANGE_RECONCILIATION_PROMPT = promptTemplate(
  'storylines-ordered-structural-range-reconciliation',
  'Read only the bounded unresolved work and exact evidence index. Selected ranges can be separated by disclosed substantive exclusions. CONTEXT_ONLY evidence cannot support field_evidence. Per-span range and exclusion scope is metadata, not evidence. Resolve a cross-range reference only when exact supplied evidence supports it. Do not infer temporal or legal meaning across an exclusion from narrative cues alone. Propose one append-only clarification by candidate and evidence span ID. Do not propose links. Preserve earlier uncertainty. Do not accept legal meaning.'
);
const ORDERED_RANGE_CONTEXT_SELECTOR_VERSION = 'ordered-structural-range-context/1.0.0';
const PRIOR_SOURCE_EVIDENCE_VERSION = 'storylines-phase1a-prior-source-context/1.0.0';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function isRangeCollectionManifest(manifest) {
  return manifest?.collection_version === STRUCTURAL_RANGE_COLLECTION_VERSION;
}

function orderedSelectorVersion(runProfile, manifest) {
  return isRangeCollectionManifest(manifest)
    ? ORDERED_RANGE_CONTEXT_SELECTOR_VERSION : runProfile.context_selector_version;
}

function orderedPrompt(manifest, purpose) {
  if (isRangeCollectionManifest(manifest)) {
    return purpose === 'source-unit-extraction'
      ? ORDERED_RANGE_EXTRACTION_PROMPT : ORDERED_RANGE_RECONCILIATION_PROMPT;
  }
  return purpose === 'source-unit-extraction'
    ? ORDERED_SECTION_EXTRACTION_PROMPT : ORDERED_SECTION_RECONCILIATION_PROMPT;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function assertOrderedProfileLimits(extractionProfile) {
  if (extractionProfile.mode !== 'ordered-section-v1') return;
  const positive = ['max_source_unit_bytes', 'max_context_bytes', 'max_extraction_request_bytes',
    'max_reconciliation_batch_items', 'max_reconciliation_batch_bytes',
    'max_reconciliation_evidence_items', 'max_reconciliation_request_bytes'];
  if (positive.some((field) => !Number.isSafeInteger(extractionProfile.limits?.[field])
    || extractionProfile.limits[field] <= 0)
    || !Number.isSafeInteger(extractionProfile.limits?.max_context_items)
    || extractionProfile.limits.max_context_items < 0) throw new Error('ORDERED_SECTION_LIMITS_INVALID');
}

function assertInput(input, extractionProfile) {
  if (isProcessProfile(extractionProfile)) {
    getProcessProfileDefinition(extractionProfile);
    assertSameUnitSourceAnchorVersion(extractionProfile);
  }
  for (const field of ['transaction_id', 'admission_set_id', 'extraction_profile_id', 'idempotency_key']) {
    if (typeof input[field] !== 'string' || input[field].length === 0) throw new TypeError(`${field} is required`);
  }
  if (input.extraction_profile_id !== extractionProfile.profile_id) {
    throw new Error('EXTRACTION_PROFILE_NOT_SUPPORTED');
  }
  if (Object.hasOwn(input, 'prior_source_evidence')
    && (extractionProfile.mode !== 'ordered-section-v1'
      || !['storylines-process-extraction/2.3.0', 'storylines-process-extraction/2.4.0']
        .includes(extractionProfile.process_contract_version))) {
    throw new Error('PRIOR_SOURCE_EVIDENCE_PROFILE_NOT_SUPPORTED');
  }
  if (Object.hasOwn(input, 'governed_source_descriptor')) {
    if (extractionProfile.mode !== 'ordered-section-v1') {
      throw new Error('GOVERNED_SOURCE_DESCRIPTOR_REQUIRES_ORDERED_SECTION');
    }
    assertOrdinaryGovernedSourceDescriptor(input.governed_source_descriptor, {
      transactionId: input.transaction_id,
      ...(!Object.hasOwn(input, 'prior_source_evidence')
        ? { admissionSetId: input.admission_set_id } : {}),
      orderedSection: input.ordered_section
    });
  }
}

function createOccurrenceId(candidate, identityVersion = '1.0.0', processProfile) {
  if (!['1.0.0', OCCURRENCE_IDENTITY_VERSION, PROCESS_OCCURRENCE_IDENTITY_VERSION,
    PHASE2_OCCURRENCE_IDENTITY_VERSION].includes(identityVersion)) {
    throw new Error('OCCURRENCE_IDENTITY_VERSION_NOT_SUPPORTED');
  }
  if ([PROCESS_OCCURRENCE_IDENTITY_VERSION, PHASE2_OCCURRENCE_IDENTITY_VERSION].includes(identityVersion)) {
    const selectedProfile = processProfile === undefined
      ? (identityVersion === PHASE2_OCCURRENCE_IDENTITY_VERSION
        ? PHASE2_PROCESS_PROFILE : PROCESS_EXTRACTION_PROFILE)
      : getProcessProfileDefinition(processProfile);
    if (selectedProfile.occurrence_identity_version !== identityVersion) {
      throw new Error('OCCURRENCE_IDENTITY_PROFILE_MISMATCH');
    }
    if (identityVersion === PROCESS_OCCURRENCE_IDENTITY_VERSION && candidate.concept_id === 'bid.proposal') {
      return createOccurrenceId(candidate, OCCURRENCE_IDENTITY_VERSION);
    }
    const identity = {
      identity_version: identityVersion,
      concept_id: candidate.concept_id,
      document_id: candidate.document_id,
      discriminator: processOccurrenceDiscriminatorForProfile(selectedProfile, candidate)
    };
    if (candidate.evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
      && candidate.evidence.evidence_span_id) identity.source_event_anchor = candidate.evidence.evidence_span_id;
    else {
      identity.source_unit_id = candidate.source_unit_id;
      identity.unverified_quotation = candidate.evidence?.quotation || null;
    }
    return contentId('occurrence', identity);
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

function exactByteMatchCount(text, quotation) {
  const textBytes = Buffer.from(text, 'utf8');
  const quoteBytes = Buffer.from(quotation, 'utf8');
  if (quoteBytes.length === 0) return 0;
  let count = 0;
  let offset = 0;
  while (offset <= textBytes.length - quoteBytes.length) {
    const match = textBytes.indexOf(quoteBytes, offset);
    if (match < 0) break;
    count += 1;
    offset = match + 1;
  }
  return count;
}

function verifyUnresolvedReferenceEvidence(unit, quotation, allowAmbiguousContext) {
  const evidence = verifyQuotation(unit, quotation);
  if (evidence.verification_state === 'EXACT_UNIQUE_MATCH') return { evidence, normalization: null };
  if (!allowAmbiguousContext || evidence.verification_state !== 'AMBIGUOUS_MATCH') {
    throw new Error('UNRESOLVED_REFERENCE_EVIDENCE_INVALID');
  }
  const matchCount = exactByteMatchCount(unit.text, quotation);
  if (matchCount < 2) throw new Error('UNRESOLVED_REFERENCE_EVIDENCE_INVALID');
  const wholeUnitEvidence = verifyQuotation(unit, unit.text);
  if (wholeUnitEvidence.verification_state !== 'EXACT_UNIQUE_MATCH') {
    throw new Error('UNRESOLVED_REFERENCE_EVIDENCE_INVALID');
  }
  return {
    evidence: wholeUnitEvidence,
    normalization: {
      reported_quotation: quotation,
      reported_quotation_sha256: sha256(Buffer.from(quotation, 'utf8')),
      reported_quotation_match_count: matchCount,
      evidence_normalization: 'AMBIGUOUS_QUOTATION_WIDENED_TO_SOURCE_UNIT',
      evidence_normalization_version: '1.0.0',
      evidence_role: 'CONTEXT_ONLY'
    }
  };
}

function triageCandidate(conceptId, value, evidence, extractionProfile = BID_EXTRACTION_PROFILE) {
  const concept = extractionProfile.concepts[conceptId];
  if (!concept) {
    if (evidence.verification_state === 'EXACT_UNIQUE_MATCH') {
      return { disposition: 'open_world', reason: 'SUPPORTED_UNKNOWN_CONCEPT' };
    }
    return { disposition: 'review_queue', reason: 'UNKNOWN_CONCEPT_INADEQUATE_PROOF' };
  }
  const complete = isProcessProfile(extractionProfile)
    ? (() => { try {
      validateProcessValueForProfile(extractionProfile, conceptId, value);
      return isProcessValueCompleteForProfile(extractionProfile, conceptId, value);
    } catch { return false; } })()
    : concept.required_value_fields.every((field) => typeof value?.[field] === 'string' && value[field].length > 0);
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

function processExtractionOutput(output, unit, modelRunId, extractionProfile = BID_EXTRACTION_PROFILE, contextPacket = null) {
  if (!Array.isArray(output.candidates)) throw new Error('EXTRACTION_CANDIDATES_REQUIRED');
  if (!output.proposed_coverage || !['COMPLETE', 'PARTIAL'].includes(output.proposed_coverage.state)
    || !Array.isArray(output.proposed_coverage.concept_ids)) {
    throw new Error('PROPOSED_COVERAGE_INVALID');
  }
  if (output.proposed_coverage.concept_ids.some((value) => typeof value !== 'string' || value.length === 0)
    || new Set(output.proposed_coverage.concept_ids).size !== output.proposed_coverage.concept_ids.length) {
    throw new Error('PROPOSED_COVERAGE_INVALID');
  }
  const sameUnitEnabled = isProcessProfile(extractionProfile)
    && assertSameUnitSourceAnchorVersion(extractionProfile);
  if (extractionProfile.mode === 'ordered-section-v1') {
    output.candidates.forEach(proposed => assertCandidateProposalProvenance({ proposal: proposed,
      context_packet: contextPacket }));
  }
  const partition = isProcessProfile(extractionProfile)
    ? partitionProcessCandidateProposals({ proposals: output.candidates, unit,
      model_run_id: modelRunId, extraction_profile: extractionProfile,
      verify_quotation: verifyQuotation, context_packet: contextPacket })
    : { survivors: output.candidates, exclusions: [] };
  const sameUnitAnchors = sameUnitEnabled
    ? normaliseSameUnitSourceAnchors({ profile: extractionProfile,
      proposals: partition.survivors, unit, verifyQuotation }) : null;
  const proposals = sameUnitAnchors?.proposals || partition.survivors;
  const processValues = isProcessProfile(extractionProfile)
    ? resolveProcessValuesForProfile({ profile: extractionProfile,
      proposals, unit, contextPacket, verifyQuotation })
    : null;
  if (sameUnitAnchors?.issues.length) {
    const issueFields = new Set(sameUnitAnchors.issues
      .map(issue => `${issue.owner_index}\0${issue.field}`));
    processValues.generated_unresolved_references = processValues.generated_unresolved_references
      .filter(unresolved => ![...issueFields].some(key => {
        const [ownerIndex, field] = key.split('\0');
        return unresolved.owner_index === Number(ownerIndex)
          && unresolved.reference_text.startsWith(
            `${proposals[Number(ownerIndex)].concept_id}.${field}:MISSING_REFERENCE:`);
      }));
    for (const issue of sameUnitAnchors.issues) {
      const owner = proposals[issue.owner_index];
      const reference = issue.original_reference;
      processValues.generated_unresolved_references.push({ owner_index: issue.owner_index,
        source_anchor_issue: { field: issue.field, reference_index: issue.reference_index,
          original_reference: clone(reference), version: extractionProfile.same_unit_source_anchor_version },
        reference_text: `${owner.concept_id}.${issue.field}:${issue.reason}:`
          + `${reference?.concept_id || 'unknown'}:`
          + `${reference?.candidate_id || reference?.evidence_span_id || reference?.quotation || 'missing'}`,
        quotation: owner.quotation });
      processValues.unresolved_owner_indexes.push(issue.owner_index);
    }
    processValues.unresolved_owner_indexes = [...new Set(processValues.unresolved_owner_indexes)];
  }
  const currentEvidenceById = new Map(isProcessProfile(extractionProfile)
    ? proposals.map(proposed => verifyQuotation(unit, proposed.quotation))
      .filter(evidence => evidence.verification_state === 'EXACT_UNIQUE_MATCH')
      .map(evidence => [evidence.evidence_span_id, evidence])
    : []);
  const candidates = proposals.map((proposed, proposalIndex) => {
    if (typeof proposed.concept_id !== 'string' || !proposed.value || typeof proposed.value !== 'object') {
      throw new Error('ATOMIC_CANDIDATE_INVALID');
    }
    const proposedValue = processValues ? processValues.values[proposalIndex] : proposed.value;
    if (Object.hasOwn(extractionProfile.concepts, proposed.concept_id)) {
      if (isProcessProfile(extractionProfile)) {
        validateProcessValueForProfile(extractionProfile, proposed.concept_id, proposedValue);
      }
      else validateConceptValue(proposed.concept_id, proposedValue, proposed.quotation || '');
    }
    const evidence = verifyQuotation(unit, proposed.quotation);
    const triage = triageCandidate(proposed.concept_id, proposedValue, evidence, extractionProfile);
    if (processValues?.unresolved_owner_indexes.includes(proposalIndex)) {
      triage.disposition = 'review_queue';
      triage.reason = 'PROCESS_REFERENCE_UNRESOLVED';
    }
    const identityBody = {
      concept_id: proposed.concept_id,
      value: clone(proposedValue),
      document_id: unit.document_id,
      source_unit_id: unit.source_unit_id,
      evidence,
      producer_model_run_id: modelRunId,
      extraction_profile_id: extractionProfile.profile_id,
      extraction_profile_version: extractionProfile.version,
      ...(extractionProfile.mode === 'ordered-section-v1' ? { field_evidence: clone(proposed.field_evidence || null) } : {})
    };
    const candidate = {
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
    if (extractionProfile.mode === 'ordered-section-v1') {
      const allowed = assertCandidateProposalProvenance({ proposal: proposed,
        context_packet: contextPacket });
      const supportIds = [];
      const currentSupportIds = [];
      const contextFieldSupport = {};
      for (const [field, provenance] of Object.entries(proposed.field_evidence)) {
        if (provenance?.origin === 'CURRENT_EVIDENCE'
          && (!Array.isArray(provenance.evidence_span_ids) || provenance.evidence_span_ids.length !== 0)) {
          throw new Error('FIELD_EVIDENCE_INVALID');
        }
        if (provenance?.origin === 'PRIOR_CONTEXT') {
          const ids = provenance.evidence_span_ids;
          if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => !allowed.has(id))) {
            throw new Error('CONTEXT_FIELD_SUPPORT_INVALID');
          }
          contextFieldSupport[field] = [...new Set(ids)].sort();
          supportIds.push(...ids);
        } else if (provenance?.origin !== 'CURRENT_EVIDENCE') {
          throw new Error('FIELD_EVIDENCE_INVALID');
        }
      }
      if (isProcessProfile(extractionProfile)) {
        for (const [field, requirement] of Object.entries(
          processReferenceRequirementsForProfile(extractionProfile, proposed.concept_id, proposedValue))) {
          const provenance = proposed.field_evidence[field];
          if (requirement.prior_evidence_span_ids.length > 0
            && (provenance.origin !== 'PRIOR_CONTEXT'
              || requirement.prior_evidence_span_ids.some(id => !provenance.evidence_span_ids.includes(id)))) {
            throw new Error('PROCESS_REFERENCE_EVIDENCE_INVALID');
          }
          if (requirement.prior_evidence_span_ids.length === 0 && requirement.has_source_anchor
            && provenance.origin !== 'CURRENT_EVIDENCE') {
            const originalReferences = Array.isArray(proposed.value[field])
              ? proposed.value[field] : proposed.value[field] ? [proposed.value[field]] : [];
            const attemptedPriorEvidenceIds = originalReferences
              .filter(reference => ['CANDIDATE', 'PRIOR_CONTEXT'].includes(reference?.kind)
                || (reference?.kind === 'SOURCE_ANCHOR'
                  && typeof reference.evidence_span_id === 'string'))
              .map(reference => reference.evidence_span_id);
            if (provenance.origin !== 'PRIOR_CONTEXT' || attemptedPriorEvidenceIds.length === 0
              || attemptedPriorEvidenceIds.some(id => !provenance.evidence_span_ids.includes(id))) {
              throw new Error('PROCESS_REFERENCE_EVIDENCE_INVALID');
            }
          }
          for (const id of requirement.source_evidence_span_ids) {
            if (allowed.has(id)) supportIds.push(id);
            else currentSupportIds.push(id);
          }
        }
      }
      const derivations = sameUnitAnchors?.derivations
        .filter(row => row.owner_index === proposalIndex).map(row => {
          const saved = clone(row);
          delete saved.owner_index;
          return saved;
        });
      if (derivations?.length) candidate.same_unit_source_anchor_derivations = derivations;
      candidate.field_evidence = clone(proposed.field_evidence);
      candidate.context_field_support = contextFieldSupport;
      candidate.supporting_evidence = [...new Map([
        ...supportIds.flatMap((id) => allowed.get(id)),
        ...currentSupportIds.map(id => currentEvidenceById.get(id)).filter(Boolean)
      ].filter(support => support.evidence_span_id !== candidate.evidence.evidence_span_id)
        .map((evidence) => [evidence.evidence_span_id, clone(evidence)])).values()]
        .sort((left, right) => left.evidence_span_id.localeCompare(right.evidence_span_id));
      candidate.supporting_evidence_span_ids = candidate.supporting_evidence.map((evidence) => evidence.evidence_span_id);
    }
    return candidate;
  });
  if (new Set(candidates.map((candidate) => candidate.candidate_id)).size !== candidates.length) {
    throw new Error('DUPLICATE_ATOMIC_CANDIDATE');
  }
  const candidateIdByProposalIndex = candidates.map(candidate => candidate.candidate_id);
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
  if (extractionProfile.mode === 'ordered-section-v1' || extractionProfile.version !== BID_EXTRACTION_PROFILE.version) {
    candidates.sort((left, right) => (left.evidence.start_byte ?? Number.MAX_SAFE_INTEGER)
      - (right.evidence.start_byte ?? Number.MAX_SAFE_INTEGER) || left.candidate_id.localeCompare(right.candidate_id));
  }
  const unresolvedReferences = [];
  if (extractionProfile.mode === 'ordered-section-v1') {
    if (output.unresolved_references != null && !Array.isArray(output.unresolved_references)) {
      throw new Error('UNRESOLVED_REFERENCES_INVALID');
    }
    const generatedReferences = (processValues?.generated_unresolved_references || [])
      .map(({ owner_index: ownerIndex, ...reference }) => ({
        ...reference,
        related_candidate_id: candidateIdByProposalIndex[ownerIndex]
      }));
    for (const proposed of [...(output.unresolved_references || []), ...generatedReferences]) {
      if (typeof proposed.reference_text !== 'string' || proposed.reference_text.length === 0) {
        throw new Error('UNRESOLVED_REFERENCE_INVALID');
      }
      const verified = verifyUnresolvedReferenceEvidence(unit, proposed.quotation,
        isProcessProfile(extractionProfile));
      const evidence = verified.evidence;
      const body = {
        reference_text: proposed.reference_text,
        related_candidate_id: proposed.related_candidate_id || null,
        document_id: unit.document_id,
        source_unit_id: unit.source_unit_id,
        evidence_span_id: evidence.evidence_span_id,
        ...(generatedReferences.includes(proposed) && proposed.source_anchor_issue
          ? { source_anchor_issue: clone(proposed.source_anchor_issue) } : {}),
        ...(verified.normalization || {})
      };
      unresolvedReferences.push({ unresolved_reference_id: contentId('unresolved-reference', body), ...body, evidence, state: 'UNRESOLVED' });
    }
    const candidateIds = new Set(candidates.map((candidate) => candidate.candidate_id));
    if (unresolvedReferences.some((reference) => reference.related_candidate_id
      && !candidateIds.has(reference.related_candidate_id)
      && !(contextPacket?.candidates || []).some((candidate) => candidate.candidate_id === reference.related_candidate_id))) {
      throw new Error('UNRESOLVED_REFERENCE_CANDIDATE_INVALID');
    }
  }
  const coverageBody = {
    source_unit_id: unit.source_unit_id,
    state: output.proposed_coverage.state,
    concept_ids: output.proposed_coverage.concept_ids,
    producer_model_run_id: modelRunId,
    ...(partition.exclusions.length > 0 ? {
      semantic_state: 'PARTIAL',
      candidate_exclusion_ids: partition.exclusions.map(row => row.candidate_exclusion_id)
    } : {})
  };
  return {
    candidates,
    ...(partition.exclusions.length > 0 ? { candidate_exclusions: partition.exclusions } : {}),
    ...(extractionProfile.mode === 'ordered-section-v1' ? { unresolved_references: unresolvedReferences } : {}),
    coverage_record: {
      coverage_record_id: contentId('coverage-record', coverageBody),
      source_unit_id: unit.source_unit_id,
      proposal_state: output.proposed_coverage.state,
      proposed_concept_ids: [...output.proposed_coverage.concept_ids],
      review_state: 'PROPOSED',
      model_run_id: modelRunId,
      ...(partition.exclusions.length > 0 ? {
        semantic_state: 'PARTIAL',
        candidate_exclusion_ids: partition.exclusions.map(row => row.candidate_exclusion_id)
      } : {})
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
  const orderedSourceUnitIds = new Set(run.ordered_section?.source_unit_ids || []);
  const boundedSourceUnits = extractionProfile.mode === 'ordered-section-v1'
    ? sourceUnits.filter((unit) => orderedSourceUnitIds.has(unit.source_unit_id))
    : sourceUnits;
  if (boundedSourceUnits.some((unit) => Buffer.byteLength(unit.text, 'utf8') > extractionProfile.limits.max_source_unit_bytes)) {
    throw new Error('SOURCE_UNIT_EXCEEDS_EXTRACTION_BOUND');
  }
  if (extractionProfile.mode !== 'ordered-section-v1') {
    if (sourceUnits.length > extractionProfile.limits.max_linkage_source_units) {
      throw new Error('LINKAGE_SOURCE_UNIT_BOUND_EXCEEDED');
    }
    if (sum(sourceUnits.map((unit) => Buffer.byteLength(unit.text, 'utf8')))
      > extractionProfile.limits.max_linkage_passage_bytes) {
      throw new Error('LINKAGE_PASSAGE_BOUND_EXCEEDED');
    }
  }
  return { documents, sourceUnits, sourceGaps: clone(admission.source_gaps || []), documentBytes };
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

function createPhase1AAnalysis({ sourceCore, provider,
  store = createMemoryPhase1AStore(), clock = () => Date.now(),
  extractionProfile = BID_EXTRACTION_PROFILE }) {
  if (!sourceCore || sourceCore.state !== 'READY') throw new Error(`Shared Source Core unavailable: ${sourceCore?.reason || 'NOT_BOUND'}`);
  if (!provider || typeof provider.complete !== 'function') throw new Error('MODEL_PROVIDER_REQUIRED');
  assertOrderedProfileLimits(extractionProfile);

  function verifiedPriorSourceEvidence(input, runProfile, admission) {
    const supplied = input.prior_source_evidence;
    if (supplied == null) return null;
    if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)
      || Object.keys(supplied).sort().join(',') !== 'sources,version'
      || supplied.version !== PRIOR_SOURCE_EVIDENCE_VERSION
      || !Array.isArray(supplied.sources) || supplied.sources.length === 0
      || supplied.sources.length > runProfile.limits.max_context_items) {
      throw new Error('PRIOR_SOURCE_EVIDENCE_INVALID');
    }
    const sources = [];
    const seenUnits = new Set();
    const selectedIds = new Set(input.ordered_section?.source_unit_ids || []);
    const selectedDocumentIndex = admission.documents.findIndex(row =>
      row.document_id === input.ordered_section?.document_id);
    let previousPosition = null;
    for (const descriptor of supplied.sources) {
      const keys = ['admission_set_id', 'document_id', 'end_byte', 'source_unit_id',
        'start_byte', 'text_sha256', 'transaction_id'];
      if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)
        || Object.keys(descriptor).sort().join(',') !== keys.sort().join(',')
        || descriptor.transaction_id !== input.transaction_id
        || !Number.isSafeInteger(descriptor.start_byte)
        || !Number.isSafeInteger(descriptor.end_byte)
        || descriptor.start_byte < 0 || descriptor.end_byte <= descriptor.start_byte
        || typeof descriptor.text_sha256 !== 'string') {
        throw new Error('PRIOR_SOURCE_EVIDENCE_INVALID');
      }
      if (descriptor.admission_set_id !== input.admission_set_id) {
        throw new Error('PRIOR_SOURCE_ADMISSION_NOT_SUPPLIED');
      }
      const document = admission.documents.filter(row => row.document_id === descriptor.document_id);
      const unit = admission.sourceUnits.filter(row => row.source_unit_id === descriptor.source_unit_id
        && row.document_id === descriptor.document_id);
      const documentIndex = admission.documents.findIndex(row =>
        row.document_id === descriptor.document_id);
      const position = [documentIndex, descriptor.start_byte, descriptor.source_unit_id];
      if (document.length !== 1 || unit.length !== 1
        || unit[0].start_byte !== descriptor.start_byte || unit[0].end_byte !== descriptor.end_byte
        || unit[0].text_sha256 !== descriptor.text_sha256 || seenUnits.has(descriptor.source_unit_id)
        || selectedIds.has(descriptor.source_unit_id)
        || documentIndex > selectedDocumentIndex
        || (documentIndex === selectedDocumentIndex
          && descriptor.end_byte > input.ordered_section.start_byte)
        || (previousPosition && (position[0] < previousPosition[0]
          || (position[0] === previousPosition[0] && position[1] <= previousPosition[1])))) {
        throw new Error('PRIOR_SOURCE_EVIDENCE_MISMATCH');
      }
      if (Buffer.byteLength(unit[0].text, 'utf8') > runProfile.limits.max_source_unit_bytes) {
        throw new Error('PRIOR_SOURCE_EVIDENCE_BOUND_EXCEEDED');
      }
      const evidence = verifyQuotation(unit[0], unit[0].text);
      if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH') {
        throw new Error('PRIOR_SOURCE_EVIDENCE_MISMATCH');
      }
      sources.push({ transaction_id: descriptor.transaction_id,
        admission_set_id: descriptor.admission_set_id, evidence });
      seenUnits.add(descriptor.source_unit_id);
      previousPosition = position;
    }
    const projected = { version: PRIOR_SOURCE_EVIDENCE_VERSION, sources };
    if (Buffer.byteLength(JSON.stringify(projected), 'utf8') > runProfile.limits.max_context_bytes) {
      throw new Error('PRIOR_SOURCE_EVIDENCE_BOUND_EXCEEDED');
    }
    return { projected };
  }

  function metricsFor(run, sourceUnitCount, linkageProposed = 0, linkageErrors = 0) {
    const allModelRuns = store.listModelRuns(run.analysis_run_id);
    const modelRuns = allModelRuns.filter((record) => record.status === 'COMPLETED');
    const candidates = Object.values(run.unit_results || {}).flatMap((result) => result.candidates);
    const failures = candidates.filter((candidate) => candidate.evidence.verification_state !== 'EXACT_UNIQUE_MATCH').length;
    const elapsed = Math.max(0, clock() - run.analysis_processing_started_at_ms);
    const hasUnreportedCost = allModelRuns.some((record) => record.cost_usd === null);
    return {
      analysis_processing_elapsed_ms: elapsed,
      model_cost_usd: hasUnreportedCost ? null : sum(modelRuns.map((record) => record.response.usage.cost_usd)),
      ...(hasUnreportedCost ? { model_cost_basis: 'NOT_REPORTED_BY_CLI' } : {}),
      evidence_failure_rate: candidates.length === 0 ? 0 : failures / candidates.length,
      linkage_error_rate: linkageProposed === 0 ? 0 : linkageErrors / linkageProposed,
      processing_throughput_units_per_second: sourceUnitCount === 0 ? 0 : sourceUnitCount / (Math.max(elapsed, 1) / 1000)
    };
  }

  function storeSnapshot(run, admission, options = {}) {
    const priorSources = run.section_manifest?.prior_source_evidence?.sources || [];
    const selectedUnitIds = new Set(run.section_manifest?.units
      .map(unit => unit.source_unit_id) || admission.sourceUnits.map(unit => unit.source_unit_id));
    priorSources.forEach(source => selectedUnitIds.add(source.evidence.source_unit_id));
    const snapshotSourceUnits = priorSources.length > 0
      ? admission.sourceUnits.filter(unit => selectedUnitIds.has(unit.source_unit_id))
      : admission.sourceUnits;
    const snapshotDocumentIds = new Set(snapshotSourceUnits.map(unit => unit.document_id));
    const snapshotDocuments = priorSources.length > 0
      ? admission.documents.filter(document => snapshotDocumentIds.has(document.document_id))
      : admission.documents;
    const candidates = options.candidates || snapshotSourceUnits
      .flatMap((unit) => run.unit_results[unit.source_unit_id]?.candidates || []);
    const candidateExclusions = snapshotSourceUnits
      .flatMap((unit) => run.unit_results[unit.source_unit_id]?.candidate_exclusions || []);
    const candidateOccurrences = candidates.map((candidate) => {
      const occurrenceId = createOccurrenceId(candidate, run.occurrence_identity_version || '1.0.0',
        run.extraction_profile);
      const projection = isProcessProfile(run.extraction_profile)
        ? processOccurrenceProjectionForProfile(run.extraction_profile, candidate)
        : { relevant_actors: {
          bidder: candidate.value?.bidder || null,
          target: candidate.value?.target || null
        }, event_anchor: candidate.value?.proposal_date || null };
      return {
        occurrence_id: occurrenceId,
        concept_id: candidate.concept_id,
        ...projection,
        document_id: candidate.document_id,
        source_unit_id: candidate.source_unit_id,
        ...(isProcessProfile(run.extraction_profile)
          && (!isKnownProcessConceptForProfile(run.extraction_profile, candidate.concept_id)
            || candidate.evidence.verification_state !== 'EXACT_UNIQUE_MATCH')
          ? { identity_stability: !isKnownProcessConceptForProfile(run.extraction_profile, candidate.concept_id)
            ? 'UNQUALIFIED_OPEN_WORLD' : 'UNQUALIFIED_EVIDENCE' } : {}),
        review_state: 'PROPOSED'
      };
    });
    const occurrenceById = new Map();
    for (const occurrence of candidateOccurrences) {
      const prior = occurrenceById.get(occurrence.occurrence_id);
      if (prior && JSON.stringify(prior) !== JSON.stringify(occurrence)) {
        throw new Error('OCCURRENCE_ID_COLLISION');
      }
      if (!prior) occurrenceById.set(occurrence.occurrence_id, occurrence);
    }
    const occurrences = [...occurrenceById.values()];
    const revisions = candidates.map((candidate, index) => ({
      revision_id: createRevisionId(candidate, candidateOccurrences[index].occurrence_id),
      occurrence_id: candidateOccurrences[index].occurrence_id,
      candidate_id: candidate.candidate_id,
      proposed_value: clone(candidate.value),
      evidence_span_id: candidate.evidence.evidence_span_id,
      producer_model_run_id: candidate.route_provenance.model_run_id,
      disposition: candidate.disposition,
      disposition_reason: candidate.disposition_reason,
      review_state: candidate.review_state
    })).concat(clone(options.clarificationRevisions || []));
    const successfulModelRuns = store.listModelRuns(run.analysis_run_id)
      .filter((record) => record.status === 'COMPLETED')
      .map(modelRunProjection);
    const failedSourceUnitIds = clone(options.failedSourceUnitIds || run.failed_source_unit_ids || []);
    const recentContext = ['ordered-section-context/2.0.0', ORDERED_RANGE_CONTEXT_SELECTOR_VERSION]
      .includes(orderedSelectorVersion(run.extraction_profile || BID_EXTRACTION_PROFILE, run.section_manifest));
    const contextDeliveries = Object.values(run.context_checkpoints || {}).map(row => row.context_delivery).filter(Boolean);
    const referenceRows = options.unresolvedReferences || Object.values(run.unit_results || {}).flatMap(row => row.unresolved_references || []);
    const allUnitsProcessed = run.section_manifest?.units.every(unit => run.completed_source_unit_ids.includes(unit.source_unit_id));
    const selectedSourceScope = isRangeCollectionManifest(run.section_manifest) ? {
      state: 'PARTIAL',
      basis: 'SELECTED_STRUCTURAL_RANGES',
      whole_filing_complete: false,
      document_id: run.section_manifest.document_id,
      selected_source_unit_ids: run.section_manifest.units.map((unit) => unit.source_unit_id),
      selected_ranges: run.section_manifest.ranges.map((range) => ({
        range_id: range.range_id,
        range_key: range.range_key,
        scope_role: range.scope_role,
        start_byte: range.start_byte,
        end_byte: range.end_byte,
        text_sha256: range.text_sha256
      })),
      excluded_ranges: run.section_manifest.exclusions.map((exclusion) => ({
        exclusion_id: exclusion.exclusion_id,
        start_byte: exclusion.start_byte,
        end_byte: exclusion.end_byte,
        text_sha256: exclusion.text_sha256,
        classification: exclusion.classification,
        opening_heading: exclusion.opening_heading
      }))
    } : null;
    const body = {
      contract_version: PHASE1A_CONTRACT_VERSION,
      ...(run.occurrence_identity_version ? { occurrence_identity_version: run.occurrence_identity_version } : {}),
      analysis_run_id: run.analysis_run_id,
      transaction_id: run.transaction_id,
      admission_set_id: run.admission_set_id,
      extraction_profile: clone(run.extraction_profile || BID_EXTRACTION_PROFILE),
      status: options.status || 'completed',
      documents: snapshotDocuments,
      source_units: snapshotSourceUnits,
      candidates,
      ...(candidateExclusions.length > 0 ? {
        candidate_exclusions: clone(candidateExclusions),
        semantic_coverage: {
          state: 'PARTIAL',
          basis: 'PROFILE_VALUE_EXCLUSIONS',
          candidate_exclusion_ids: candidateExclusions.map(row => row.candidate_exclusion_id),
          affected_source_unit_ids: [...new Set(candidateExclusions.map(row => row.source_unit_id))],
          absence_of_other_exclusions: 'NOT_CLAIMED'
        }
      } : {}),
      occurrences,
      revisions,
      links: clone(options.links || []),
      linkage_errors: clone(options.linkageErrors || []),
      coverage_records: admission.sourceUnits
        .map((unit) => run.unit_results[unit.source_unit_id]?.coverage_record)
        .filter(Boolean),
      ...(run.governed_source_descriptor
        ? { governed_source_descriptor: clone(run.governed_source_descriptor) } : {}),
      ...(selectedSourceScope ? { source_scope: selectedSourceScope } : {}),
      ...(priorSources.length > 0 ? {
        prior_source_evidence_scope: {
          version: PRIOR_SOURCE_EVIDENCE_VERSION,
          state: 'SUPPORTING_EVIDENCE_ONLY',
          whole_filing_complete: false,
          admission_set_ids: [...new Set(priorSources.map(source => source.admission_set_id))],
          document_ids: [...new Set(priorSources.map(source => source.evidence.document_id))],
          source_unit_ids: priorSources.map(source => source.evidence.source_unit_id),
          evidence_span_ids: priorSources.map(source => source.evidence.evidence_span_id)
        }
      } : {}),
      execution_coverage: {
        status: recentContext ? allUnitsProcessed && failedSourceUnitIds.length === 0 ? 'COMPLETE' : 'PARTIAL'
          : options.status === 'partial' || options.coverageStatus === 'PARTIAL' ? 'PARTIAL' : 'COMPLETE',
        processed_source_unit_ids: [...run.completed_source_unit_ids],
        failed_source_unit_ids: failedSourceUnitIds,
        source_gaps: admission.sourceGaps
      },
      model_runs: successfulModelRuns,
      factual_output: [],
      ...(recentContext ? {
        context_delivery: {
          state: contextDeliveries.some(row => row.state === 'DEGRADED') ? 'DEGRADED'
            : contextDeliveries.some(row => row.state === 'BOUNDED') ? 'BOUNDED' : 'FULL',
          checkpoint_ids: Object.values(run.context_checkpoints || {}).map(row => row.context_checkpoint_id)
        },
        reference_resolution: {
          state: referenceRows.some(row => row.state !== 'RESOLVED') ? 'UNRESOLVED' : 'RESOLVED',
          unresolved_reference_ids: referenceRows.filter(row => row.state !== 'RESOLVED').map(row => row.unresolved_reference_id),
          resolved_reference_ids: referenceRows.filter(row => row.state === 'RESOLVED').map(row => row.unresolved_reference_id)
        },
        reconciliation_delivery: clone(run.reconciliation_delivery || {}),
        reconciliation_issues: clone(Object.values(run.reconciliation_results || {})
          .flatMap(result => result.reconciliation_issues || []))
      } : {}),
      trust_envelope: {
        legal_meaning_state: 'PROPOSED',
        coverage_state: 'PARTIAL',
        coverage_review_state: 'PROPOSED',
        failure: clone(options.failure || null),
        ...(candidateExclusions.length > 0 ? {
          semantic_coverage_state: 'PARTIAL',
          candidate_exclusion_ids: candidateExclusions.map(row => row.candidate_exclusion_id)
        } : {}),
        ...(selectedSourceScope ? { source_scope: clone(selectedSourceScope) } : {})
      },
      ...(run.section_manifest ? {
        section_manifest: clone(run.section_manifest),
        context_checkpoints: clone(run.context_checkpoints || {}),
        ...((run.context_checkpoint_recoveries || []).length > 0 ? {
          context_checkpoint_recoveries: clone(run.context_checkpoint_recoveries)
        } : {}),
        context_overflow_records: clone(options.contextOverflowRecords || run.context_overflow_records || []),
        unresolved_references: clone(referenceRows),
        reconciliation_batches: clone(run.reconciliation_batches || []),
        clarification_queue: clone((options.clarificationRevisions || []).map((revision) => ({
          clarification_revision_id: revision.revision_id,
          candidate_id: revision.candidate_id,
          prior_revision_id: revision.prior_revision_id,
          unresolved_reference_id: revision.unresolved_reference_id,
          unresolved_reference_evidence_span_id: revision.unresolved_reference_evidence_span_id,
          review_state: 'PROPOSED',
          disposition: 'review_queue'
        })))
      } : {})
    };
    const snapshot = { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
    store.putSnapshot(snapshot);
    return snapshot;
  }

  function renderModelRequest(run, purpose, request, runProfile) {
    const ordered = runProfile.mode === 'ordered-section-v1';
    const prompt = ordered
      ? orderedPrompt(run.section_manifest, purpose)
      : purpose === 'source-unit-extraction' ? BID_EXTRACTION_PROMPT : BID_LINKAGE_PROMPT;
    const promptedRequest = { ...clone(request), prompt_template: prompt };
    const requestDigest = modelRequestDigest(promptedRequest);
    const boundedRequest = { ...promptedRequest, request_digest: requestDigest };
    return { boundedRequest, ordered, prompt, requestDigest,
      requestBytes: Buffer.byteLength(JSON.stringify(boundedRequest), 'utf8') };
  }

  async function invokeModel(run, purpose, request, runProfile) {
    const { boundedRequest, ordered, prompt, requestDigest, requestBytes }
      = renderModelRequest(run, purpose, request, runProfile);
    if (ordered && purpose === 'section-reconciliation'
      && requestBytes > runProfile.limits.max_reconciliation_request_bytes) {
      throw new Error('RECONCILIATION_REQUEST_BOUND_EXCEEDED');
    }
    if (ordered && purpose === 'source-unit-extraction'
      && requestBytes > runProfile.limits.max_extraction_request_bytes) {
      throw new Error('ORDERED_EXTRACTION_REQUEST_BOUND_EXCEEDED');
    }
    const started = clock();
    const sourceUnitDigest = purpose === 'source-unit-extraction'
      ? request.source_unit.text_sha256
      : ordered ? contentId('section-reconciliation-source', {
        section_manifest_id: request.section_manifest_id,
        reconciliation_batch_id: request.reconciliation_batch_id,
        evidence_span_ids: request.evidence_index.map((item) => item.evidence_span_id)
      }) : contentId('linkage-source-units', request.passages.map((passage) => ({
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
        cost_usd: provider.parameters?.cost_reporting === 'NOT_REPORTED_BY_CLI' ? null : 0,
        ...(provider.parameters?.cost_reporting === 'NOT_REPORTED_BY_CLI'
          ? { cost_basis: 'NOT_REPORTED_BY_CLI' } : {})
      };
      store.putModelRun(record);
      throw Object.assign(error, { modelRunId: record.model_run_id });
    }
  }

  async function startStorylineAnalysis(input) {
    assertInput(input, extractionProfile);
    const ordered = extractionProfile.mode === 'ordered-section-v1';
    let sectionManifest = null;
    if (ordered) {
      const admission = await loadVerifiedAdmission(sourceCore, input, extractionProfile);
      const prior = verifiedPriorSourceEvidence(input, extractionProfile, admission);
      sectionManifest = buildOrderedSectionManifest({
        admission,
        admissionSetId: input.admission_set_id,
        orderedSection: input.ordered_section,
        priorSourceEvidence: prior?.projected || null
      });
      if (sectionManifest.collection_version != null
        && sectionManifest.collection_version !== STRUCTURAL_RANGE_COLLECTION_VERSION) {
        throw new Error('ORDERED_SECTION_COLLECTION_VERSION_NOT_ACTIVE');
      }
      if (input.governed_source_descriptor) {
        const selectedIds = new Set(input.ordered_section.source_unit_ids);
        assertOrdinaryGovernedSourceDescriptor(input.governed_source_descriptor, {
          transactionId: input.transaction_id,
          ...(!input.prior_source_evidence ? { admissionSetId: input.admission_set_id } : {}),
          sourceUnits: input.prior_source_evidence
            ? admission.sourceUnits.filter(unit => selectedIds.has(unit.source_unit_id))
            : admission.sourceUnits,
          sourceGaps: admission.sourceGaps,
          orderedSection: input.ordered_section
        });
      }
    }
    const prior = store.findRunByIdempotencyKey(input.idempotency_key);
    if (prior) {
      const priorProfile = prior.extraction_profile || BID_EXTRACTION_PROFILE;
      const same = ['transaction_id', 'admission_set_id', 'extraction_profile_id']
        .every((field) => prior[field] === input[field])
        && contentId('analysis-governed-source-descriptor', prior.governed_source_descriptor || null)
          === contentId('analysis-governed-source-descriptor',
            input.governed_source_descriptor || null)
        && priorProfile.version === extractionProfile.version
        && contentId('extraction-profile', priorProfile) === contentId('extraction-profile', extractionProfile)
        && (!ordered || prior.section_manifest?.section_manifest_id === sectionManifest.section_manifest_id);
      if (!same) throw new Error('IDEMPOTENCY_KEY_CONFLICT');
      return { analysis_run_id: prior.analysis_run_id };
    }
    const occurrenceIdentityVersion = extractionProfile.occurrence_identity_version || OCCURRENCE_IDENTITY_VERSION;
    const analysisRunId = contentId('analysis-run', {
      contract_version: PHASE1A_CONTRACT_VERSION,
      ...input,
      extraction_profile_version: extractionProfile.version,
      extraction_profile_digest: contentId('extraction-profile', extractionProfile),
      occurrence_identity_version: occurrenceIdentityVersion,
      ...(ordered ? { section_manifest_id: sectionManifest.section_manifest_id } : {})
    });
    store.putRun({
      analysis_run_id: analysisRunId,
      contract_version: PHASE1A_CONTRACT_VERSION,
      ...clone(input),
      extraction_profile: clone(extractionProfile),
      occurrence_identity_version: occurrenceIdentityVersion,
      status: 'queued',
      analysis_processing_started_at_ms: clock(),
      completed_source_unit_ids: [],
      failed_source_unit_ids: [],
      unit_results: {},
      ...(ordered ? {
        section_manifest: sectionManifest,
        context_checkpoints: {},
        context_overflow_records: [],
        reconciliation_results: {},
        reconciliation_batches: []
      } : {}),
      linkage_result: null,
      analysis_snapshot_id: null,
      failure: null,
      metrics: null
    });
    return { analysis_run_id: analysisRunId };
  }

  function mergeOverflow(existing, added) {
    return [...new Map([...existing, ...added].map((row) => [row.context_overflow_id, row])).values()];
  }

  function reconciliationProjection(run, unresolvedReferences) {
    const results = Object.values(run.reconciliation_results || {});
    const resolvedIds = new Set(results.flatMap((result) => result.resolved_reference_ids));
    return {
      unresolvedReferences: unresolvedReferences.map((row) => ({ ...row,
        state: resolvedIds.has(row.unresolved_reference_id) ? 'RESOLVED' : 'UNRESOLVED' })),
      clarificationRevisions: results.flatMap((result) => result.clarification_revisions),
      links: results.flatMap((result) => result.links.links),
      linkageErrors: results.flatMap((result) => result.links.errors)
    };
  }

  function validateReconciliation(output, batch, candidates, evidenceIndex, modelRunId, runProfile, identityVersion,
    outputContractVersion = null) {
    if (!output || !Array.isArray(output.resolved_reference_ids) || !Array.isArray(output.clarifications)
      || (output.links != null && (!Array.isArray(output.links) || output.links.length > 0))) {
      throw new Error('RECONCILIATION_OUTPUT_INVALID');
    }
    const referencesById = new Map(batch.items.filter((item) => item.kind === 'unresolved_reference')
      .map((item) => [item.unresolved_reference_id, item]));
    if (output.resolved_reference_ids.some((id) => !referencesById.has(id))) {
      throw new Error('RECONCILIATION_REFERENCE_OUTSIDE_BATCH');
    }
    if (new Set(output.resolved_reference_ids).size !== output.resolved_reference_ids.length
      || output.clarifications.some((row) => !referencesById.has(row.unresolved_reference_id))) {
      throw new Error('RECONCILIATION_RESOLUTION_INCOMPLETE');
    }
    const byId = new Map(candidates.map((candidate) => [candidate.candidate_id, candidate]));
    const suppliedCandidateIds = new Set(evidenceIndex.map((item) => item.candidate_id));
    const evidenceChains = new Map(evidenceIndex.map((item) => [item.evidence_span_id,
      [item.evidence_span_id, ...(item.supporting_evidence || []).map((evidence) => evidence.evidence_span_id)]]));
    const evidenceIds = new Set([...evidenceChains.values()].flat());
    const evidenceRecords = evidenceIndex.flatMap((item) => [item, ...(item.supporting_evidence || [])]);
    const legacyRecovery = isProcessProfile(runProfile)
      && outputContractVersion === LEGACY_PROCESS_OUTPUT_CONTRACT_VERSION;
    const isolateInvalidGroups = isProcessProfile(runProfile)
      && ISOLATED_PROCESS_OUTPUT_CONTRACT_VERSIONS.includes(outputContractVersion);
    if (isolateInvalidGroups && output.clarifications.some(row =>
      !byId.has(row.candidate_id) || !suppliedCandidateIds.has(row.candidate_id))) {
      throw new Error('RECONCILIATION_CANDIDATE_OUTSIDE_BATCH');
    }

    function normalizeFieldEvidence(proposed, candidate) {
      const declared = clone(proposed.field_evidence);
      const normalized = {};
      for (const [field, provenance] of Object.entries(proposed.field_evidence)) {
        if (provenance?.origin) {
          if (!provenance || typeof provenance !== 'object' || Array.isArray(provenance)
            || Object.keys(provenance).sort().join(',') !== 'evidence_span_ids,origin'
            || !['CURRENT_EVIDENCE', 'PRIOR_CONTEXT'].includes(provenance.origin)
            || !Array.isArray(provenance.evidence_span_ids)
            || (provenance.origin === 'CURRENT_EVIDENCE' && provenance.evidence_span_ids.length !== 0)
            || (provenance.origin === 'PRIOR_CONTEXT' && (provenance.evidence_span_ids.length === 0
              || provenance.evidence_span_ids.some(id => typeof id !== 'string')))) {
            throw new Error('RECONCILIATION_SUPPORT_INVALID');
          }
          normalized[field] = clone(provenance);
          continue;
        }
        if (!legacyRecovery || !provenance || typeof provenance !== 'object' || Array.isArray(provenance)
          || typeof provenance.evidence_span_id !== 'string') {
          throw new Error('LEGACY_FIELD_EVIDENCE_INVALID');
        }
        if (provenance.kind === 'CURRENT_EVIDENCE') {
          if (Object.keys(provenance).sort().join(',') !== 'evidence_span_id,kind'
            || provenance.evidence_span_id !== candidate.evidence.evidence_span_id) {
            throw new Error('CURRENT_EVIDENCE_NOT_CANDIDATE_PRIMARY');
          }
          normalized[field] = { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] };
          continue;
        }
        const keys = Object.keys(provenance).sort().join(',');
        if (provenance.kind !== 'PRIOR_CONTEXT'
          || !['evidence_span_id,kind', 'candidate_id,concept_id,evidence_span_id,kind'].includes(keys)
          || !evidenceIds.has(provenance.evidence_span_id)) {
          throw new Error('LEGACY_FIELD_EVIDENCE_INVALID');
        }
        if (provenance.candidate_id != null || provenance.concept_id != null) {
          const exactTuple = evidenceIndex.some(item => item.candidate_id === provenance.candidate_id
            && item.concept_id === provenance.concept_id
            && item.evidence_span_id === provenance.evidence_span_id);
          if (!exactTuple) throw new Error('LEGACY_FIELD_EVIDENCE_INVALID');
        } else if (!evidenceRecords.some(evidence => evidence.evidence_span_id === provenance.evidence_span_id
          && evidence.verification_state === 'EXACT_UNIQUE_MATCH')) {
          throw new Error('LEGACY_FIELD_EVIDENCE_INVALID');
        }
        normalized[field] = { origin: 'PRIOR_CONTEXT', evidence_span_ids: [provenance.evidence_span_id] };
      }
      return { normalized, declared, recovered: legacyRecovery };
    }

    function validateRow(proposed) {
      const candidate = byId.get(proposed.candidate_id);
      const reference = referencesById.get(proposed.unresolved_reference_id);
      if (!candidate || !suppliedCandidateIds.has(candidate.candidate_id)
        || !reference
        || (reference.related_candidate_id && reference.related_candidate_id !== candidate.candidate_id)
        || reference.evidence?.verification_state !== 'EXACT_UNIQUE_MATCH'
        || reference.evidence.evidence_span_id !== reference.evidence_span_id
        || !proposed.revised_value || typeof proposed.revised_value !== 'object'
        || !proposed.field_evidence || typeof proposed.field_evidence !== 'object'
        || JSON.stringify(Object.keys(proposed.field_evidence).sort()) !== JSON.stringify(Object.keys(proposed.revised_value).sort())) {
        throw new Error('RECONCILIATION_CLARIFICATION_INVALID');
      }
      const fieldEvidence = normalizeFieldEvidence(proposed, candidate);
      const normalizedProposal = { ...proposed, field_evidence: fieldEvidence.normalized };
      if (legacyRecovery) {
        const revised = clone(proposed.revised_value);
        const schema = runProfile.concepts[candidate.concept_id]?.value_schema || {};
        const sameReference = (left, right) => left && right
          && left.candidate_id === right.candidate_id
          && left.concept_id === right.concept_id
          && left.evidence_span_id === right.evidence_span_id;
        const exactLegacyPriorReference = reference => reference?.kind === 'PRIOR_CONTEXT'
          && Object.keys(reference).sort().join(',') === 'candidate_id,concept_id,evidence_span_id,kind';
        for (const [field, fieldSchema] of Object.entries(schema)) {
          if (fieldSchema.type === 'reference' && exactLegacyPriorReference(revised[field])
            && sameReference(candidate.value[field], revised[field])) {
            revised[field] = clone(candidate.value[field]);
          }
          if (fieldSchema.type === 'reference_array' && Array.isArray(candidate.value[field])
            && Array.isArray(revised[field])) {
            revised[field] = revised[field].map(reference => {
              const original = exactLegacyPriorReference(reference)
                && candidate.value[field].find(item => sameReference(item, reference));
              return original ? clone(original) : reference;
            });
          }
        }
        normalizedProposal.revised_value = revised;
      }
      const revisedValue = isProcessProfile(runProfile)
        ? validateProcessClarificationForProfile(runProfile, candidate.concept_id, candidate.value,
          normalizedProposal.revised_value, evidenceIndex)
        : normalizedProposal.revised_value;
      if (reference.evidence_role === 'CONTEXT_ONLY') {
        const corroboratingEvidenceIds = new Set(evidenceIndex.flatMap((item) => [item, ...(item.supporting_evidence || [])])
          .filter((evidence) => evidence.verification_state === 'EXACT_UNIQUE_MATCH'
            && evidence.evidence_span_id !== candidate.evidence.evidence_span_id
            && evidence.evidence_span_id !== reference.evidence_span_id)
          .map((evidence) => evidence.evidence_span_id));
        const changedFields = [...new Set([...Object.keys(candidate.value), ...Object.keys(revisedValue)])]
          .filter((field) => JSON.stringify(revisedValue[field]) !== JSON.stringify(candidate.value[field]));
        if (corroboratingEvidenceIds.size === 0 || changedFields.length === 0 || changedFields.some((field) => {
          const provenance = normalizedProposal.field_evidence[field];
          return provenance?.origin !== 'PRIOR_CONTEXT'
            || !provenance.evidence_span_ids?.some((id) => corroboratingEvidenceIds.has(id));
        })) {
          throw new Error('NORMALIZED_REFERENCE_CONTEXT_ONLY');
        }
      }
      if (isProcessProfile(runProfile)) {
        const revisedReferences = processReferenceRequirementsForProfile(runProfile, candidate.concept_id, revisedValue);
        for (const requirement of Object.values(revisedReferences)) {
          if (requirement.prior_evidence_span_ids.some(id => !evidenceIds.has(id))) {
            throw new Error('PROCESS_CLARIFICATION_REFERENCE_INVALID');
          }
        }
      }
      const supportIds = [];
      const contextFieldSupport = {};
      for (const [field, provenance] of Object.entries(normalizedProposal.field_evidence)) {
        if (provenance?.origin === 'CURRENT_EVIDENCE'
          && (!Array.isArray(provenance.evidence_span_ids) || provenance.evidence_span_ids.length !== 0)) {
          throw new Error('RECONCILIATION_SUPPORT_INVALID');
        }
        if (provenance?.origin === 'PRIOR_CONTEXT') {
          const ids = provenance.evidence_span_ids;
          if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => !evidenceIds.has(id))) {
            throw new Error('RECONCILIATION_SUPPORT_INVALID');
          }
          contextFieldSupport[field] = [...new Set(ids)].sort();
          supportIds.push(...ids);
        } else if (provenance?.origin !== 'CURRENT_EVIDENCE') throw new Error('RECONCILIATION_SUPPORT_INVALID');
      }
      if (isProcessProfile(runProfile)) {
        for (const [field, requirement] of Object.entries(
          processReferenceRequirementsForProfile(runProfile, candidate.concept_id, revisedValue))) {
          const provenance = normalizedProposal.field_evidence[field];
          if (requirement.prior_evidence_span_ids.length > 0
            && (provenance.origin !== 'PRIOR_CONTEXT'
              || requirement.prior_evidence_span_ids.some(id => !provenance.evidence_span_ids.includes(id)))) {
            throw new Error('PROCESS_CLARIFICATION_REFERENCE_INVALID');
          }
        }
      }
      const allEvidenceIds = [...new Set([candidate.evidence.evidence_span_id,
        reference.evidence.evidence_span_id,
        ...(candidate.supporting_evidence || []).map((evidence) => evidence.evidence_span_id),
        ...supportIds.flatMap((id) => evidenceChains.get(id) || [id])])].sort();
      if (allEvidenceIds.length < 2) throw new Error('RECONCILIATION_SUPPORT_INVALID');
      const occurrenceId = createOccurrenceId(candidate, identityVersion, runProfile);
      const priorRevisionId = createRevisionId(candidate, occurrenceId);
      const body = {
        occurrence_id: occurrenceId,
        candidate_id: candidate.candidate_id,
        unresolved_reference_id: reference.unresolved_reference_id,
        unresolved_reference_evidence_span_id: reference.evidence.evidence_span_id,
        ...(reference.evidence_role === 'CONTEXT_ONLY' ? {
          unresolved_reference_evidence_role: reference.evidence_role,
          unresolved_reference_evidence_normalization: reference.evidence_normalization,
          unresolved_reference_evidence_normalization_version: reference.evidence_normalization_version
        } : {}),
        prior_revision_id: priorRevisionId,
        proposed_value: clone(revisedValue),
        evidence_span_id: candidate.evidence.evidence_span_id,
        evidence_span_ids: allEvidenceIds,
        field_evidence: clone(normalizedProposal.field_evidence),
        ...(fieldEvidence.recovered ? {
          reconciliation_normalization_version: RECONCILIATION_NORMALIZATION_VERSION,
          raw_reconciliation_row_digest: contentId('reconciliation-raw-row', proposed),
          declared_field_evidence: fieldEvidence.declared,
          declared_revised_value: clone(proposed.revised_value)
        } : {}),
        context_field_support: contextFieldSupport,
        producer_model_run_id: modelRunId,
        disposition: 'review_queue',
        disposition_reason: 'LATER_CONTEXT_CLARIFICATION_PROPOSED',
        review_state: 'PROPOSED'
      };
      return { revision_id: contentId('revision', body), ...body };
    }

    function issue(code, referenceId, proposed = null) {
      const body = {
        schema: 'storylines-reconciliation-issue/1.0.0',
        reconciliation_batch_id: batch.reconciliation_batch_id,
        producer_model_run_id: modelRunId,
        unresolved_reference_id: referenceId,
        candidate_id: proposed?.candidate_id || null,
        code,
        raw_row_digest: contentId('reconciliation-raw-row', proposed || { unresolved_reference_id: referenceId }),
        normalization_version: legacyRecovery ? RECONCILIATION_NORMALIZATION_VERSION : null,
        declared_field_evidence: clone(proposed?.field_evidence || null),
        state: 'UNRESOLVED'
      };
      return { reconciliation_issue_id: contentId('reconciliation-issue', body), ...body };
    }

    const rowsByReference = new Map();
    for (const proposed of output.clarifications) {
      const rows = rowsByReference.get(proposed.unresolved_reference_id) || [];
      rows.push(proposed);
      rowsByReference.set(proposed.unresolved_reference_id, rows);
    }
    const reconciliationIssues = [];
    for (const [referenceId, rows] of rowsByReference) {
      if (!output.resolved_reference_ids.includes(referenceId)) {
        if (!isolateInvalidGroups) throw new Error('RECONCILIATION_RESOLUTION_INCOMPLETE');
        reconciliationIssues.push(...rows.map(row => issue('CLARIFICATION_WITHOUT_DECLARED_RESOLUTION', referenceId, row)));
      }
    }
    const clarificationRevisions = [];
    const resolvedReferenceIds = [];
    for (const referenceId of output.resolved_reference_ids) {
      const rows = rowsByReference.get(referenceId) || [];
      if (rows.length === 0) {
        if (!isolateInvalidGroups) throw new Error('RECONCILIATION_RESOLUTION_INCOMPLETE');
        reconciliationIssues.push(issue('DECLARED_RESOLUTION_WITHOUT_VALID_CLARIFICATION', referenceId));
        continue;
      }
      const rowsByCandidate = new Map();
      for (const row of rows) {
        const sameTarget = rowsByCandidate.get(row.candidate_id) || [];
        sameTarget.push(row);
        rowsByCandidate.set(row.candidate_id, sameTarget);
      }
      const duplicateRows = [...rowsByCandidate.values()].filter(group => group.length > 1);
      if (duplicateRows.length > 0) {
        if (!isolateInvalidGroups) throw new Error('RECONCILIATION_RESOLUTION_INCOMPLETE');
        for (const group of duplicateRows) {
          const code = new Set(group.map(row => JSON.stringify(row))).size === 1
            ? 'IDENTICAL_DUPLICATE_CLARIFICATION' : 'CONFLICTING_DUPLICATE_CLARIFICATION';
          reconciliationIssues.push(...group.map(row => issue(code, referenceId, row)));
        }
        continue;
      }
      const groupRevisions = [];
      const groupIssues = [];
      for (const row of rows) {
        try {
          groupRevisions.push(validateRow(row));
        } catch (error) {
          if (!isolateInvalidGroups) throw error;
          groupIssues.push(issue(String(error.message || error), referenceId, row));
        }
      }
      if (groupIssues.length > 0) {
        reconciliationIssues.push(...groupIssues);
        continue;
      }
      clarificationRevisions.push(...groupRevisions);
      resolvedReferenceIds.push(referenceId);
    }
    return {
      resolved_reference_ids: resolvedReferenceIds.sort(),
      clarification_revisions: clarificationRevisions,
      reconciliation_issues: reconciliationIssues.sort((left, right) =>
        left.reconciliation_issue_id.localeCompare(right.reconciliation_issue_id)),
      links: { errors: [], links: [], proposedCount: 0 }
    };
  }

  function orderedExtractionRequest(manifest, runProfile, manifestUnit, unit, unitProvenance, context) {
    return {
      purpose: 'source-unit-extraction',
      extraction_profile: runProfile,
      section_manifest_id: manifest.section_manifest_id,
      sequence_index: manifestUnit.sequence_index,
      preceding_context_checkpoint: context.checkpoint,
      section_context: context.packet,
      ...(isRangeCollectionManifest(manifest) ? {
        selected_source_scope: clone(manifest.source_scope)
      } : {}),
      source_unit: {
        ...unit,
        ...(unitProvenance ? { paragraph_ref: clone(unitProvenance.paragraph_ref) } : {}),
        ...(unitProvenance?.range_ref ? { range_ref: clone(unitProvenance.range_ref) } : {})
      }
    };
  }

  function planOrderedExtractionRequest({ run, manifest, runProfile, manifestUnit, unit, unitResults,
    unitProvenance, contextSelectorVersion }) {
    function build(maxContextBytes, maxContextItems = runProfile.limits.max_context_items) {
      const context = reconstructSectionContext({
        manifest,
        unitResults,
        nextSequenceIndex: manifestUnit.sequence_index,
        limits: { ...runProfile.limits, max_context_bytes: maxContextBytes,
          max_context_items: maxContextItems },
        selectorVersion: contextSelectorVersion,
        currentUnit: unit
      });
      const request = orderedExtractionRequest(manifest, runProfile, manifestUnit, unit, unitProvenance, context);
      return { context, request, requestBytes: renderModelRequest(run, 'source-unit-extraction', request,
        runProfile).requestBytes };
    }
    const initial = build(runProfile.limits.max_context_bytes);
    let bounded = initial;
    let effectiveContextBytes = runProfile.limits.max_context_bytes;
    while (bounded.requestBytes > runProfile.limits.max_extraction_request_bytes) {
      const includedItems = bounded.context.packet.candidates.length
        + bounded.context.packet.unresolved_references.length;
      if (includedItems === 0) break;
      const packetBytes = Buffer.byteLength(JSON.stringify(bounded.context.packet), 'utf8');
      const overage = bounded.requestBytes - runProfile.limits.max_extraction_request_bytes;
      const nextContextBytes = Math.min(effectiveContextBytes - 1, packetBytes - overage);
      if (nextContextBytes <= 0) {
        bounded = build(runProfile.limits.max_context_bytes, 0);
        break;
      }
      try {
        bounded = build(nextContextBytes);
        effectiveContextBytes = nextContextBytes;
      } catch (error) {
        if (String(error.message || error) !== 'CONTEXT_PACKET_ENVELOPE_EXCEEDS_BOUND') throw error;
        bounded = build(runProfile.limits.max_context_bytes, 0);
        break;
      }
    }
    if (bounded.requestBytes > runProfile.limits.max_extraction_request_bytes) bounded = initial;
    return { initial, bounded };
  }

  function checkpointRecovery(run, manifestUnit, initial, bounded) {
    const body = {
      schema: CONTEXT_CHECKPOINT_RECOVERY_VERSION,
      analysis_run_id: run.analysis_run_id,
      section_manifest_id: run.section_manifest.section_manifest_id,
      sequence_index: manifestUnit.sequence_index,
      source_unit_id: manifestUnit.source_unit_id,
      previous_context_checkpoint_id: initial.context.checkpoint.context_checkpoint_id,
      replacement_context_checkpoint_id: bounded.context.checkpoint.context_checkpoint_id,
      reason: 'FULL_EXTRACTION_REQUEST_BOUND',
      previous_request_bytes: initial.requestBytes,
      replacement_request_bytes: bounded.requestBytes,
      max_extraction_request_bytes: run.extraction_profile.limits.max_extraction_request_bytes,
      recovery_algorithm_version: CONTEXT_CHECKPOINT_RECOVERY_VERSION
    };
    return { context_checkpoint_recovery_id: contentId('context-checkpoint-recovery', body), ...body };
  }

  async function resumeOrderedSection(analysisRunId, admission, runProfile) {
    let run = store.getRun(analysisRunId);
    const prior = verifiedPriorSourceEvidence(run, runProfile, admission);
    const manifest = buildOrderedSectionManifest({
      admission,
      admissionSetId: run.admission_set_id,
      orderedSection: run.ordered_section,
      priorSourceEvidence: prior?.projected || null
    });
    if (manifest.section_manifest_id !== run.section_manifest?.section_manifest_id) {
      store.updateRun(analysisRunId, 'running', { status: 'failed', failure: 'ORDERED_SECTION_MANIFEST_CHANGED' });
      throw new Error('ORDERED_SECTION_MANIFEST_CHANGED');
    }
    const contextSelectorVersion = orderedSelectorVersion(runProfile, manifest);
    const unitsById = new Map(admission.sourceUnits.map((unit) => [unit.source_unit_id, unit]));
    for (const manifestUnit of manifest.units) {
      run = store.getRun(analysisRunId);
      const unit = unitsById.get(manifestUnit.source_unit_id);
      if (run.unit_results[unit.source_unit_id]) continue;
      const unitProvenance = manifest.unit_provenance
        ?.find((row) => row.source_unit_id === unit.source_unit_id);
      const plan = planOrderedExtractionRequest({ run, manifest, runProfile, manifestUnit, unit,
        unitResults: run.unit_results, unitProvenance, contextSelectorVersion });
      const context = plan.bounded.context;
      const storedCheckpoint = run.context_checkpoints[String(manifestUnit.sequence_index)];
      if (manifestUnit.sequence_index > 0 && !storedCheckpoint) {
        throw new Error('ORDERED_SECTION_CONTEXT_CHECKPOINT_MISSING');
      }
      const storedCheckpointId = storedCheckpoint?.context_checkpoint_id;
      const initialCheckpointId = plan.initial.context.checkpoint.context_checkpoint_id;
      const boundedCheckpointId = context.checkpoint.context_checkpoint_id;
      if (storedCheckpoint && ![initialCheckpointId, boundedCheckpointId].includes(storedCheckpointId)) {
        throw new Error('ORDERED_SECTION_CONTEXT_CHECKPOINT_CHANGED');
      }
      if (storedCheckpointId === initialCheckpointId && initialCheckpointId !== boundedCheckpointId) {
        const hasBoundModelRun = store.listModelRuns(run.analysis_run_id).some(record =>
          record.purpose === 'source-unit-extraction'
          && (record.request?.sequence_index === manifestUnit.sequence_index
            || record.request?.source_unit?.source_unit_id === unit.source_unit_id
            || record.request?.preceding_context_checkpoint?.context_checkpoint_id === initialCheckpointId));
        if (plan.initial.requestBytes <= runProfile.limits.max_extraction_request_bytes || hasBoundModelRun) {
          throw new Error('ORDERED_SECTION_CONTEXT_CHECKPOINT_CHANGED');
        }
        const recovery = checkpointRecovery(run, manifestUnit, plan.initial, plan.bounded);
        const recoveries = [...new Map([...(run.context_checkpoint_recoveries || []), recovery]
          .map(row => [row.context_checkpoint_recovery_id, row])).values()];
        store.updateRun(analysisRunId, 'running', {
          context_checkpoints: { ...run.context_checkpoints,
            [String(manifestUnit.sequence_index)]: context.checkpoint },
          context_checkpoint_recoveries: recoveries
        });
        run = store.getRun(analysisRunId);
      }
      try {
        const modelRun = await invokeModel(run, 'source-unit-extraction', plan.bounded.request, runProfile);
        const result = processExtractionOutput(modelRun.response.output, unit, modelRun.model_run_id, runProfile, context.packet);
        const nextResults = { ...run.unit_results, [unit.source_unit_id]: result };
        const nextManifestUnit = manifest.units[manifestUnit.sequence_index + 1];
        const nextUnit = unitsById.get(nextManifestUnit?.source_unit_id);
        const nextContext = nextManifestUnit ? planOrderedExtractionRequest({
          run,
          manifest,
          runProfile,
          manifestUnit: nextManifestUnit,
          unit: nextUnit,
          unitResults: nextResults,
          unitProvenance: manifest.unit_provenance?.find(row => row.source_unit_id === nextUnit.source_unit_id),
          contextSelectorVersion
        }).bounded.context : reconstructSectionContext({
          manifest,
          unitResults: nextResults,
          nextSequenceIndex: manifestUnit.sequence_index + 1,
          limits: runProfile.limits,
          selectorVersion: contextSelectorVersion,
          currentUnit: undefined
        });
        store.updateRun(analysisRunId, 'running', {
          completed_source_unit_ids: [...run.completed_source_unit_ids, unit.source_unit_id],
          failed_source_unit_ids: run.failed_source_unit_ids.filter((id) => id !== unit.source_unit_id),
          unit_results: nextResults,
          context_checkpoints: { ...run.context_checkpoints, [String(manifestUnit.sequence_index)]: context.checkpoint,
            [String(manifestUnit.sequence_index + 1)]: nextContext.checkpoint },
          context_overflow_records: mergeOverflow(run.context_overflow_records, [...context.overflow, ...nextContext.overflow])
        });
      } catch (error) {
        run = store.getRun(analysisRunId);
        const failed = [...new Set([...run.failed_source_unit_ids, unit.source_unit_id])];
        const failure = { stage: 'source-unit-extraction', source_unit_id: unit.source_unit_id, message: String(error.message || error) };
        const partial = storeSnapshot(run, admission, { status: 'partial', failedSourceUnitIds: failed, failure });
        store.updateRun(analysisRunId, 'running', { status: 'partial', failed_source_unit_ids: failed,
          analysis_snapshot_id: partial.analysis_snapshot_id, failure,
          metrics: metricsFor(run, run.completed_source_unit_ids.length) });
        return { status: 'partial', analysis_run_id: analysisRunId, analysis_snapshot_id: partial.analysis_snapshot_id };
      }
    }

    run = store.getRun(analysisRunId);
    const candidates = manifest.units.flatMap((unit) => run.unit_results[unit.source_unit_id].candidates);
    const unresolved = manifest.units.flatMap((unit) => run.unit_results[unit.source_unit_id].unresolved_references || []);
    const recentContext = ['ordered-section-context/2.0.0', ORDERED_RANGE_CONTEXT_SELECTOR_VERSION]
      .includes(contextSelectorVersion);
    const batches = buildReconciliationBatches({ manifest, unresolvedReferences: unresolved,
      overflowRecords: recentContext ? [] : run.context_overflow_records,
      limits: recentContext ? { ...runProfile.limits,
        max_reconciliation_batch_items: Math.min(8, runProfile.limits.max_reconciliation_batch_items) } : runProfile.limits });
    if (JSON.stringify(run.reconciliation_batches) !== JSON.stringify(batches)) {
      store.updateRun(analysisRunId, 'running', { reconciliation_batches: batches });
      run = store.getRun(analysisRunId);
    }
    for (const batch of batches) {
      if (run.reconciliation_results[batch.reconciliation_batch_id]) continue;
      try {
        const sequenceByUnit = new Map(manifest.units.map((unit) => [unit.source_unit_id, unit.sequence_index]));
        const rangeRefByUnit = new Map((manifest.unit_provenance || [])
          .filter((row) => row.range_ref).map((row) => [row.source_unit_id, row.range_ref]));
        const referenceSequences = batch.items.filter((item) => item.kind === 'unresolved_reference')
          .map((item) => sequenceByUnit.get(item.source_unit_id));
        const reconciliationAnchorSourceUnitIds = batch.items
          .filter((item) => item.kind === 'unresolved_reference').map((item) => item.source_unit_id);
        const explicitCandidateIds = new Set(batch.items.filter((item) => item.kind === 'context_overflow')
          .map((item) => item.item_id));
        let eligibleEvidence = candidates.filter((candidate) => candidate.evidence.verification_state === 'EXACT_UNIQUE_MATCH'
          && (referenceSequences.length > 0 || explicitCandidateIds.has(candidate.candidate_id)))
          .map((candidate) => ({ candidate_id: candidate.candidate_id, concept_id: candidate.concept_id,
            ...(recentContext ? { value: clone(candidate.value) } : {}),
            source_unit_id: candidate.source_unit_id, evidence_span_id: candidate.evidence.evidence_span_id,
            document_id: candidate.evidence.document_id, start_byte: candidate.evidence.start_byte,
            end_byte: candidate.evidence.end_byte, quotation: candidate.evidence.quotation,
            quotation_sha256: candidate.evidence.quotation_sha256,
            verification_state: candidate.evidence.verification_state,
            ...(rangeRefByUnit.has(candidate.source_unit_id)
              ? { range_ref: clone(rangeRefByUnit.get(candidate.source_unit_id)) } : {}),
            supporting_evidence: clone(candidate.supporting_evidence || []) }));
        if (recentContext) eligibleEvidence = rankReconciliationEvidence(eligibleEvidence,
          batch.items.filter(item => item.kind === 'unresolved_reference'), sequenceByUnit);
        const baseRequest = {
          purpose: 'section-reconciliation', extraction_profile: runProfile,
          section_manifest_id: manifest.section_manifest_id,
          reconciliation_batch_id: batch.reconciliation_batch_id,
          batch_index: batch.batch_index,
          work_items: batch.items.map((item) => ({ ...clone(item),
            ...(rangeRefByUnit.has(item.source_unit_id)
              ? { range_ref: clone(rangeRefByUnit.get(item.source_unit_id)) } : {}) })),
          evidence_index: [],
          ...(isRangeCollectionManifest(manifest) ? { evidence_scope_index: [] } : {}),
          ...(isRangeCollectionManifest(manifest) ? {
            selected_source_scope: clone(manifest.source_scope),
            structural_exclusions: manifest.exclusions.map((item) => ({
              exclusion_id: item.exclusion_id,
              start_byte: item.start_byte,
              end_byte: item.end_byte,
              text_sha256: item.text_sha256,
              classification: item.classification
            }))
          } : {})
        };
        const evidenceIndex = [];
        const evidenceOverflow = [];
        const evidenceScopeFor = (rows) => buildRangeEvidenceScopeIndex({
          manifest,
          evidenceRecords: rows.flatMap((item) => [item, ...(item.supporting_evidence || [])]),
          anchorSourceUnitIds: reconciliationAnchorSourceUnitIds
        });
        for (const item of eligibleEvidence) {
          const proposedEvidence = [...evidenceIndex, item];
          const proposed = { ...baseRequest, evidence_index: proposedEvidence,
            ...(isRangeCollectionManifest(manifest)
              ? { evidence_scope_index: evidenceScopeFor(proposedEvidence) } : {}) };
          const prompted = { ...clone(proposed), prompt_template: orderedPrompt(manifest, 'section-reconciliation') };
          const bounded = { ...prompted, request_digest: modelRequestDigest(prompted) };
          if (evidenceIndex.length >= runProfile.limits.max_reconciliation_evidence_items
            || Buffer.byteLength(JSON.stringify(bounded), 'utf8') > runProfile.limits.max_reconciliation_request_bytes) {
            const body = { section_manifest_id: manifest.section_manifest_id,
              next_sequence_index: manifest.units.length, kind: 'candidate', source_unit_id: item.source_unit_id,
              item_id: item.candidate_id, reason: 'RECONCILIATION_EVIDENCE_LIMIT' };
            evidenceOverflow.push({ context_overflow_id: contentId('context-overflow', body), ...body, state: 'UNRESOLVED' });
          } else evidenceIndex.push(item);
        }
        if (recentContext) {
          const delivery = { state: evidenceOverflow.length ? 'BOUNDED' : 'FULL',
            included_evidence_ids: evidenceIndex.map(item => item.evidence_span_id),
            omitted_item_count: evidenceOverflow.length,
            omitted_item_digest: contentId('reconciliation-evidence-omissions', evidenceOverflow.map(item => item.item_id).sort()) };
          store.updateRun(analysisRunId, 'running', { reconciliation_delivery: {
            ...run.reconciliation_delivery, [batch.reconciliation_batch_id]: delivery } });
          run = store.getRun(analysisRunId);
        } else if (evidenceOverflow.length > 0) {
          store.updateRun(analysisRunId, 'running', {
            context_overflow_records: mergeOverflow(run.context_overflow_records, evidenceOverflow)
          });
          run = store.getRun(analysisRunId);
        }
        const modelRun = await invokeModel(run, 'section-reconciliation', {
          ...baseRequest,
          evidence_index: evidenceIndex,
          ...(isRangeCollectionManifest(manifest)
            ? { evidence_scope_index: evidenceScopeFor(evidenceIndex) } : {})
        }, runProfile);
        const result = validateReconciliation(modelRun.response.output, batch, candidates, evidenceIndex,
          modelRun.model_run_id, runProfile, run.occurrence_identity_version || '1.0.0',
          modelRun.response.parameters?.output_contract_version || null);
        store.updateRun(analysisRunId, 'running', {
          reconciliation_results: { ...run.reconciliation_results, [batch.reconciliation_batch_id]: result }
        });
        run = store.getRun(analysisRunId);
      } catch (error) {
        run = store.getRun(analysisRunId);
        const failure = { stage: 'section-reconciliation', reconciliation_batch_id: batch.reconciliation_batch_id,
          message: String(error.message || error) };
        const projection = reconciliationProjection(run, unresolved);
        const partial = storeSnapshot(run, admission, { status: 'partial', failure, candidates,
          ...projection, coverageStatus: 'PARTIAL' });
        store.updateRun(analysisRunId, 'running', { status: 'partial', analysis_snapshot_id: partial.analysis_snapshot_id,
          failure, metrics: metricsFor(run, manifest.units.length) });
        return { status: 'partial', analysis_run_id: analysisRunId, analysis_snapshot_id: partial.analysis_snapshot_id };
      }
    }
    run = store.getRun(analysisRunId);
    const projection = reconciliationProjection(run, unresolved);
    const incomplete = projection.unresolvedReferences.some((row) => row.state === 'UNRESOLVED')
      || run.context_overflow_records.some((row) => row.state === 'UNRESOLVED');
    const snapshot = storeSnapshot(run, admission, { candidates, ...projection,
      contextOverflowRecords: run.context_overflow_records, coverageStatus: incomplete ? 'PARTIAL' : 'COMPLETE' });
    store.updateRun(analysisRunId, 'running', { status: 'ready', analysis_snapshot_id: snapshot.analysis_snapshot_id,
      failed_source_unit_ids: [], failure: null,
      metrics: metricsFor(run, manifest.units.length,
        projection.links.length + projection.linkageErrors.length, projection.linkageErrors.length) });
    return { status: 'ready', analysis_snapshot_id: snapshot.analysis_snapshot_id };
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
    if (runProfile.mode === 'ordered-section-v1') {
      try {
        return await resumeOrderedSection(analysisRunId, admission, runProfile);
      } catch (error) {
        const current = store.getRun(analysisRunId);
        if (current.status === 'running') {
          store.updateRun(analysisRunId, 'running', {
            status: 'failed',
            failure: { stage: 'ordered-section-validation', message: String(error.message || error) }
          });
        }
        throw error;
      }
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
  ORDERED_SECTION_EXTRACTION_PROFILE,
  PHASE1A_CONTRACT_VERSION,
  createFilePhase1AStore,
  createMemoryPhase1AStore,
  createOccurrenceId,
  createPhase1AAnalysis,
  createRevisionId,
  verifyQuotation
};
