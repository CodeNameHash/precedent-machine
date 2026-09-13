const phase1c = require('./phase1c-process-profile');
const phase2 = require('./phase2-process-profile');
const disclosure = require('./phase2-disclosure-profile');
const clarified = require('./phase2-clarified-profile');
const dealJump = require('./phase2-deal-jump-profile');
const proposalResponse = require('./phase2-proposal-response-profile');
const { assertSameUnitSourceAnchorVersion } = require('./process-same-unit-source-anchor');

const profiles = new Map([
  [phase1c.PROCESS_CONTRACT_VERSION, phase1c.PROCESS_EXTRACTION_PROFILE],
  [phase2.PHASE2_PROCESS_CONTRACT_VERSION, phase2.PHASE2_PROCESS_PROFILE],
  [disclosure.DISCLOSURE_PROCESS_CONTRACT_VERSION, disclosure.DISCLOSURE_PROCESS_PROFILE],
  [clarified.CLARIFIED_PROCESS_CONTRACT_VERSION, clarified.CLARIFIED_PROCESS_PROFILE],
  [dealJump.DEAL_JUMP_PROCESS_CONTRACT_VERSION, dealJump.DEAL_JUMP_PROCESS_PROFILE],
  [proposalResponse.PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION,
    proposalResponse.PROPOSAL_RESPONSE_PROCESS_PROFILE]
]);

function unsupported(profile) {
  throw new Error(`PROCESS_PROFILE_UNSUPPORTED:${profile?.process_contract_version || 'missing'}`);
}

function isProcessProfileFamily(profile) {
  return profile?.profile_id === 'storylines-process-extraction'
    || (profile && typeof profile === 'object' && Object.hasOwn(profile, 'process_contract_version'));
}

function isSupportedProcessProfile(profile) {
  if (!profiles.has(profile?.process_contract_version)) return false;
  if (profile.process_contract_version === phase1c.PROCESS_CONTRACT_VERSION) return true;
  try {
    return profileBindingMatches(profile, profiles.get(profile.process_contract_version));
  } catch {
    return false;
  }
}

function getProcessProfileDefinition(profile) {
  const definition = profiles.get(profile?.process_contract_version) || unsupported(profile);
  if (profile.process_contract_version !== phase1c.PROCESS_CONTRACT_VERSION
    && !profileBindingMatches(profile, definition)) unsupported(profile);
  return definition;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

function profileBindingMatches(profile, definition) {
  if ([disclosure.DISCLOSURE_PROCESS_CONTRACT_VERSION,
    clarified.CLARIFIED_PROCESS_CONTRACT_VERSION,
    dealJump.DEAL_JUMP_PROCESS_CONTRACT_VERSION,
    proposalResponse.PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION]
    .includes(definition?.process_contract_version)) {
    const allowed = new Set([...Object.keys(definition), 'same_unit_source_anchor_version']);
    if (Object.keys(profile || {}).some(key => !allowed.has(key))) return false;
    if (Object.hasOwn(profile, 'same_unit_source_anchor_version')) {
      assertSameUnitSourceAnchorVersion(profile);
    }
    const base = Object.fromEntries(Object.keys(definition).map(key => [key, profile?.[key]]));
    return JSON.stringify(canonical(base)) === JSON.stringify(canonical(definition));
  }
  const fields = ['profile_id', 'version', 'process_contract_version', 'occurrence_identity_version',
    'mode', 'context_selector_version', 'bounded_input', 'concepts'];
  return JSON.stringify(canonical(Object.fromEntries(fields.map(field => [field, profile?.[field]]))))
    === JSON.stringify(canonical(Object.fromEntries(fields.map(field =>
      [field, definition?.[field]]))));
}

function isV1(profile) {
  getProcessProfileDefinition(profile);
  return profile.process_contract_version === phase1c.PROCESS_CONTRACT_VERSION;
}

function isKnownProcessConceptForProfile(profile, conceptId) {
  if (isV1(profile)) return phase1c.isKnownProcessConcept(conceptId);
  return Object.hasOwn(getProcessProfileDefinition(profile).concepts, conceptId);
}

function validateProcessValueForProfile(profile, conceptId, value) {
  if (isV1(profile)) return phase1c.validateProcessValue(conceptId, value);
  if (profile.process_contract_version === dealJump.DEAL_JUMP_PROCESS_CONTRACT_VERSION) {
    return dealJump.validateDealJumpProcessValue(conceptId, value);
  }
  if (profile.process_contract_version
    === proposalResponse.PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION) {
    return proposalResponse.validateProposalResponseProcessValue(conceptId, value);
  }
  if (profile.process_contract_version === clarified.CLARIFIED_PROCESS_CONTRACT_VERSION) {
    return clarified.validateClarifiedProcessValue(conceptId, value);
  }
  return profile.process_contract_version === disclosure.DISCLOSURE_PROCESS_CONTRACT_VERSION
    ? disclosure.validateDisclosureProcessValue(conceptId, value)
    : phase2.validatePhase2ProcessValue(conceptId, value);
}

function isProcessValueCompleteForProfile(profile, conceptId, value) {
  if (isV1(profile)) return phase1c.isProcessValueComplete(conceptId, value);
  if (profile.process_contract_version === dealJump.DEAL_JUMP_PROCESS_CONTRACT_VERSION) {
    return dealJump.isDealJumpProcessValueComplete(conceptId, value);
  }
  if (profile.process_contract_version
    === proposalResponse.PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION) {
    return proposalResponse.isProposalResponseProcessValueComplete(conceptId, value);
  }
  if (profile.process_contract_version === clarified.CLARIFIED_PROCESS_CONTRACT_VERSION) {
    return clarified.isClarifiedProcessValueComplete(conceptId, value);
  }
  return profile.process_contract_version === disclosure.DISCLOSURE_PROCESS_CONTRACT_VERSION
    ? disclosure.isDisclosureProcessValueComplete(conceptId, value)
    : phase2.isPhase2ProcessValueComplete(conceptId, value);
}

function referenceIdentity(reference) {
  return reference ? { concept_id: reference.concept_id,
    evidence_span_id: reference.evidence_span_id } : null;
}

function referenceFields(profile, conceptId) {
  return Object.entries(getProcessProfileDefinition(profile).concepts[conceptId]?.value_schema || {})
    .filter(([, field]) => ['reference', 'reference_array'].includes(field.type));
}

function allowedReferenceConcepts(field) {
  return field.reference_concepts || (field.reference_concept ? [field.reference_concept] : []);
}

function uniqueCandidates(candidates) {
  const grouped = new Map();
  const evidenceCounts = new Map();
  for (const candidate of candidates) {
    const rows = grouped.get(candidate.candidate_id) || [];
    rows.push(candidate);
    grouped.set(candidate.candidate_id, rows);
    const evidenceSpanId = candidate.evidence_span_id || candidate.evidence?.evidence_span_id;
    const evidenceKey = `${candidate.concept_id}\0${evidenceSpanId}`;
    evidenceCounts.set(evidenceKey, (evidenceCounts.get(evidenceKey) || 0) + 1);
  }
  return new Map([...grouped].map(([id, rows]) => {
    const candidate = rows[0];
    const evidenceSpanId = candidate.evidence_span_id || candidate.evidence?.evidence_span_id;
    return [id, rows.length === 1
      && evidenceCounts.get(`${candidate.concept_id}\0${evidenceSpanId}`) === 1 ? candidate : null];
  }));
}

function resolveProcessValuesForProfile(args) {
  const { profile } = args;
  if (isV1(profile)) return phase1c.resolveProcessValues(args);
  const priorCandidates = args.contextPacket?.candidates || [];
  const prior = uniqueCandidates(priorCandidates);
  const unresolvedRows = [];
  const unresolvedIndexes = new Set();
  const unresolved = (owner, ownerIndex, field, reference, reason) => {
    unresolvedIndexes.add(ownerIndex);
    unresolvedRows.push({ owner_index: ownerIndex,
      reference_text: `${owner.concept_id}.${field}:${reason}:${reference?.concept_id || 'unknown'}:`
        + `${reference?.candidate_id || reference?.evidence_span_id || reference?.quotation || 'missing'}`,
      quotation: owner.quotation });
    return null;
  };
  const resolve = (owner, ownerIndex, fieldName, field, reference) => {
    if (reference === null) return null;
    if (!reference || !allowedReferenceConcepts(field).includes(reference.concept_id)) {
      return unresolved(owner, ownerIndex, fieldName, reference, 'WRONG_REFERENCE_CONCEPT');
    }
    if (reference.kind === 'SOURCE_ANCHOR') {
      if (typeof reference.document_id === 'string') {
        const matches = (args.contextPacket?.prior_source_evidence?.sources || [])
          .filter(source => source?.evidence?.verification_state === 'EXACT_UNIQUE_MATCH'
            && source.evidence.document_id === reference.document_id
            && source.evidence.source_unit_id === reference.source_unit_id
            && source.evidence.evidence_span_id === reference.evidence_span_id);
        if (matches.length !== 1) {
          return unresolved(owner, ownerIndex, fieldName, reference, 'UNAVAILABLE_REFERENCE');
        }
        return structuredClone(reference);
      }
      if (typeof reference.quotation !== 'string') {
        return unresolved(owner, ownerIndex, fieldName, reference, 'INVALID_REFERENCE');
      }
      const evidence = args.verifyQuotation(args.unit, reference.quotation);
      const matches = args.proposals.filter(candidate => candidate.concept_id === reference.concept_id
        && candidate.quotation === reference.quotation);
      if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH' || matches.length !== 1 || matches[0] === owner) {
        return unresolved(owner, ownerIndex, fieldName, reference,
          matches.length > 1 ? 'AMBIGUOUS_REFERENCE'
            : matches[0] === owner ? 'SELF_REFERENCE' : 'UNAVAILABLE_REFERENCE');
      }
      return { kind: 'SOURCE_ANCHOR', concept_id: reference.concept_id,
        document_id: args.unit.document_id, source_unit_id: args.unit.source_unit_id,
        evidence_span_id: evidence.evidence_span_id };
    }
    if (!['CANDIDATE', 'PRIOR_CONTEXT'].includes(reference.kind)) {
      return unresolved(owner, ownerIndex, fieldName, reference, 'INVALID_REFERENCE');
    }
    const candidate = prior.get(reference.candidate_id);
    if (!candidate || candidate === owner || candidate.concept_id !== reference.concept_id
      || candidate.evidence?.verification_state !== 'EXACT_UNIQUE_MATCH'
      || candidate.evidence.evidence_span_id !== reference.evidence_span_id) {
      return unresolved(owner, ownerIndex, fieldName, reference, 'UNAVAILABLE_REFERENCE');
    }
    return { kind: 'CANDIDATE', candidate_id: candidate.candidate_id,
      concept_id: candidate.concept_id, evidence_span_id: candidate.evidence.evidence_span_id };
  };
  const values = args.proposals.map((owner, ownerIndex) => {
    const value = validateProcessValueForProfile(profile, owner.concept_id, owner.value);
    const requiredFields = getProcessProfileDefinition(profile).concepts[owner.concept_id]
      ?.required_value_fields || [];
    for (const [fieldName, field] of referenceFields(profile, owner.concept_id)) {
      if (field.type === 'reference') {
        if (value[fieldName] === null && requiredFields.includes(fieldName)) {
          unresolved(owner, ownerIndex, fieldName, null, 'MISSING_REFERENCE');
        } else value[fieldName] = resolve(owner, ownerIndex, fieldName, field, value[fieldName]);
      } else {
        if (value[fieldName].length === 0 && requiredFields.includes(fieldName)) {
          unresolved(owner, ownerIndex, fieldName, null, 'MISSING_REFERENCE');
        }
        value[fieldName] = value[fieldName]
          .map(item => resolve(owner, ownerIndex, fieldName, field, item)).filter(Boolean);
      }
    }
    return validateProcessValueForProfile(profile, owner.concept_id, value);
  });
  return { values, generated_unresolved_references: unresolvedRows,
    unresolved_owner_indexes: [...unresolvedIndexes] };
}

function validateProcessClarificationForProfile(profile, conceptId, originalValue, revisedValue,
  suppliedEvidenceIndex) {
  if (isV1(profile)) {
    return phase1c.validateProcessClarification(conceptId, originalValue, revisedValue,
      suppliedEvidenceIndex);
  }
  const revised = validateProcessValueForProfile(profile, conceptId, revisedValue);
  const supplied = uniqueCandidates(suppliedEvidenceIndex);
  for (const [fieldName, field] of referenceFields(profile, conceptId)) {
    const original = Array.isArray(originalValue[fieldName]) ? originalValue[fieldName]
      : originalValue[fieldName] ? [originalValue[fieldName]] : [];
    const replacements = Array.isArray(revised[fieldName]) ? revised[fieldName]
      : revised[fieldName] ? [revised[fieldName]] : [];
    const originalByIdentity = new Map(original.map(item =>
      [JSON.stringify(referenceIdentity(item)), JSON.stringify(item)]));
    if (originalByIdentity.size !== original.length
      || new Set(replacements.map(item => JSON.stringify(referenceIdentity(item)))).size
        !== replacements.length) {
      throw new Error('PROCESS_CLARIFICATION_REFERENCE_CHANGE_REFUSED');
    }
    for (const item of replacements) {
      const key = JSON.stringify(referenceIdentity(item));
      if (originalByIdentity.has(key)) {
        if (originalByIdentity.get(key) !== JSON.stringify(item)) {
          throw new Error('PROCESS_CLARIFICATION_REFERENCE_CHANGE_REFUSED');
        }
        originalByIdentity.delete(key);
        continue;
      }
      const candidate = supplied.get(item.candidate_id);
      if (!['CANDIDATE', 'PRIOR_CONTEXT'].includes(item.kind)
        || !allowedReferenceConcepts(field).includes(item.concept_id)
        || !candidate || candidate.concept_id !== item.concept_id
        || candidate.evidence_span_id !== item.evidence_span_id) {
        throw new Error('PROCESS_CLARIFICATION_REFERENCE_INVALID');
      }
      Object.assign(item, { kind: 'CANDIDATE', candidate_id: candidate.candidate_id,
        concept_id: candidate.concept_id, evidence_span_id: candidate.evidence_span_id });
    }
    if (originalByIdentity.size > 0) throw new Error('PROCESS_CLARIFICATION_REFERENCE_CHANGE_REFUSED');
  }
  return revised;
}

function withoutOperationalIds(value) {
  if (Array.isArray(value)) return value.map(withoutOperationalIds);
  if (!value || typeof value !== 'object') return value;
  if (value.concept_id && value.evidence_span_id) return referenceIdentity(value);
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['candidate_id', 'candidate_index', 'model_run_id', 'producer_model_run_id',
      'proposal_order'].includes(key))
    .map(([key, item]) => [key, withoutOperationalIds(item)]));
}

const PHASE2_IDENTITY_FIELDS = {
  'contact.event': ['contact_date', 'relative_time', 'actors', 'subject'],
  'negotiation.event': ['negotiation_date', 'relative_time', 'actors', 'position_owner', 'subject'],
  'process.deal_jump': ['jump_date', 'relative_time', 'actor', 'from_subject', 'to_subject'],
  'governance.decision': ['decision_date', 'relative_time', 'decision_body', 'subject'],
  'process.signing': ['signing_date', 'relative_time', 'parties', 'agreement_name'],
  'process.material_event': ['event_date', 'relative_time', 'actors', 'subject'],
  'adviser.engagement': ['engagement_date', 'adviser', 'client', 'related_event_reference'],
  'adviser.advice': ['advice_date', 'relative_time', 'adviser', 'recipient', 'subject',
    'meeting_reference'],
  'adviser.fee': ['adviser', 'client', 'payment_timing', 'payment_conditions',
    'engagement_reference'],
  'adviser.opinion': ['opinion_date', 'relative_time', 'adviser', 'recipient', 'subject', 'advice_reference'],
  'process.disclosed_interest': ['disclosure_date', 'interested_person', 'related_event_references'],
  'projection.version_count': ['disclosure_date', 'preparer', 'related_event_reference'],
  'process.consideration_calculation': ['calculation_kind', 'subject', 'related_event_references'],
  'process.important_event': ['event_date', 'relative_time', 'actors', 'subject',
    'related_event_references']
};

function identityFieldValue(field, value) {
  if (['actors', 'parties', 'payment_conditions'].includes(field) && Array.isArray(value)) {
    return [...value].sort();
  }
  return withoutOperationalIds(value);
}

function processOccurrenceDiscriminatorForProfile(profile, candidate) {
  if (isV1(profile)) return phase1c.processOccurrenceDiscriminator(candidate);
  validateProcessValueForProfile(profile, candidate.concept_id, candidate.value);
  if (candidate.concept_id === 'bid.proposal') {
    return { bidder: candidate.value.bidder, target: candidate.value.target,
      proposal_date: candidate.value.proposal_date };
  }
  if (phase1c.isKnownProcessConcept(candidate.concept_id)) {
    return phase1c.processOccurrenceDiscriminator(candidate);
  }
  if (candidate.concept_id === 'process.deal_jump'
    && [dealJump.DEAL_JUMP_PROCESS_CONTRACT_VERSION,
      proposalResponse.PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION]
      .includes(profile.process_contract_version)) {
    return Object.fromEntries(['approach_date', 'relative_time', 'target', 'approaching_party',
      'signed_up_buyer', 'signed_agreement_reference'].map(field =>
      [field, identityFieldValue(field, candidate.value[field])]));
  }
  const baseFields = PHASE2_IDENTITY_FIELDS[candidate.concept_id];
  if (!baseFields) return { provisional_value: withoutOperationalIds(candidate.value) };
  const fields = candidate.concept_id === 'adviser.advice'
      && [clarified.CLARIFIED_PROCESS_CONTRACT_VERSION,
        dealJump.DEAL_JUMP_PROCESS_CONTRACT_VERSION,
        proposalResponse.PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION]
        .includes(profile.process_contract_version)
    ? [...baseFields, 'occurrence_scope', 'attribution_mode', 'joint_attributors'] : baseFields;
  return Object.fromEntries(fields.map(field => [field, identityFieldValue(field, candidate.value[field])]));
}

function processOccurrenceProjectionForProfile(profile, candidate) {
  if (isV1(profile)) return phase1c.processOccurrenceProjection(candidate);
  if (phase1c.isKnownProcessConcept(candidate.concept_id)) {
    return phase1c.processOccurrenceProjection(candidate);
  }
  const value = validateProcessValueForProfile(profile, candidate.concept_id, candidate.value);
  const schema = getProcessProfileDefinition(profile).concepts[candidate.concept_id]?.value_schema || {};
  const dateField = Object.keys(schema).find(key => key.endsWith('_date') && value[key] != null);
  const eventAnchor = (dateField ? value[dateField] : value.relative_time) || null;
  const newDealJump = candidate.concept_id === 'process.deal_jump'
    && [dealJump.DEAL_JUMP_PROCESS_CONTRACT_VERSION,
      proposalResponse.PROPOSAL_RESPONSE_PROCESS_CONTRACT_VERSION]
      .includes(profile.process_contract_version);
  const relevantActors = Object.fromEntries(Object.entries(value).filter(([key, item]) =>
    item !== null && (['actor', 'actors', 'parties', 'adviser', 'client', 'recipient', 'decision_body',
      'interested_person', 'position_owner'].includes(key)
      || (newDealJump && ['target', 'approaching_party', 'signed_up_buyer'].includes(key)))));
  return { relevant_actors: relevantActors, event_anchor: eventAnchor };
}

function processReferenceRequirementsForProfile(profile, conceptId, value) {
  if (isV1(profile)) return phase1c.processReferenceRequirements(conceptId, value);
  validateProcessValueForProfile(profile, conceptId, value);
  return Object.fromEntries(referenceFields(profile, conceptId).map(([fieldName]) => {
    const items = Array.isArray(value[fieldName]) ? value[fieldName]
      : value[fieldName] ? [value[fieldName]] : [];
    return [fieldName, { has_source_anchor: items.some(item => item.kind === 'SOURCE_ANCHOR'),
      source_evidence_span_ids: items.filter(item => item.kind === 'SOURCE_ANCHOR')
        .map(item => item.evidence_span_id).sort(),
      prior_evidence_span_ids: items.filter(item => item.kind === 'CANDIDATE')
        .map(item => item.evidence_span_id).sort() }];
  }));
}

function validCheckedReferenceShape(reference) {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false;
  if (['CANDIDATE', 'PRIOR_CONTEXT'].includes(reference.kind)) {
    return Reflect.ownKeys(reference).length === 4
      && ['kind', 'candidate_id', 'concept_id', 'evidence_span_id']
        .every(key => Object.hasOwn(reference, key))
      && /^candidate:[a-f0-9]{64}$/.test(reference.candidate_id || '');
  }
  return reference.kind === 'SOURCE_ANCHOR' && Reflect.ownKeys(reference).length === 5
    && ['kind', 'concept_id', 'document_id', 'source_unit_id', 'evidence_span_id']
      .every(key => Object.hasOwn(reference, key))
    && typeof reference.document_id === 'string' && reference.document_id.length > 0
    && typeof reference.source_unit_id === 'string' && reference.source_unit_id.length > 0;
}

function validateCheckedProcessReferences(conceptId, value, evidenceSpanIds, rows) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !Array.isArray(evidenceSpanIds) || !Array.isArray(rows)) return false;
  const definitions = [...profiles.values()].map(profile => ({
    profile, definition: profile.concepts?.[conceptId]
  })).filter(row => row.definition).filter(({ profile, definition }) => {
      const fields = Object.keys(definition.value_schema || {}).sort();
      if (JSON.stringify(fields) !== JSON.stringify(Object.keys(value).sort())) return false;
      try {
        validateProcessValueForProfile(profile, conceptId, value);
        return true;
      } catch {
        return false;
      }
    });
  const seen = new Set();
  return rows.every(row => {
    if (!row || typeof row !== 'object' || Array.isArray(row)
      || Reflect.ownKeys(row).length !== 4
      || !['field', 'index', 'concept_id', 'evidence_span_id'].every(key => Object.hasOwn(row, key))
      || typeof row.field !== 'string' || !/^[a-z][a-z0-9_]{0,127}$/.test(row.field)
      || !Number.isSafeInteger(row.index) || row.index < 0
      || typeof row.concept_id !== 'string' || typeof row.evidence_span_id !== 'string'
      || !evidenceSpanIds.includes(row.evidence_span_id)) return false;
    const key = `${row.field}\u0000${row.index}`;
    if (seen.has(key)) return false;
    const valid = definitions.some(({ definition }) => {
      const schema = definition.value_schema[row.field];
      if (!schema || !['reference', 'reference_array'].includes(schema.type)) return false;
      const references = schema.type === 'reference_array' ? value[row.field]
        : value[row.field] == null ? [] : [value[row.field]];
      const reference = Array.isArray(references) ? references[row.index] : null;
      const allowed = schema.reference_concepts || [schema.reference_concept];
      return validCheckedReferenceShape(reference) && row.index < references.length
        && allowed.includes(row.concept_id)
        && reference.concept_id === row.concept_id
        && reference.evidence_span_id === row.evidence_span_id;
    });
    if (!valid) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  getProcessProfileDefinition,
  isKnownProcessConceptForProfile,
  isProcessProfileFamily,
  isProcessValueCompleteForProfile,
  isSupportedProcessProfile,
  processOccurrenceDiscriminatorForProfile,
  processOccurrenceProjectionForProfile,
  processReferenceRequirementsForProfile,
  validateCheckedProcessReferences,
  resolveProcessValuesForProfile,
  validateProcessClarificationForProfile,
  validateProcessValueForProfile
};
