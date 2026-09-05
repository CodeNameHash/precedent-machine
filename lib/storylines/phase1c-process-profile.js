const PROCESS_CONTRACT_VERSION = 'storylines-process-extraction/1.0.0';
const PROCESS_OCCURRENCE_IDENTITY_VERSION = '3.0.0';

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

const PROCESS_SCHEMAS = {
  'bid.proposal': {
    bidder: 'requiredNullableString', target: 'requiredNullableString',
    proposal_date: 'requiredNullableString', consideration: 'requiredNullableString',
    proposal_label: 'optionalNullableString'
  },
  'bid.change': {
    change_date: 'requiredNullableString', prior_bid_reference: 'nullableReference',
    revised_bid_reference: 'nullableReference',
    change_type: [null, 'SAME_CONSIDERATION', 'INCREASE', 'DECREASE', 'MIXED', 'OTHER'],
    description: 'nullableString'
  },
  'bid.collective_offer_label': { label: 'requiredNullableString', member_bid_references: 'referenceArray' },
  'entity.alias': { entity_name: 'requiredNullableString', alias: 'requiredNullableString' },
  'meeting.occurrence': { meeting_date: 'requiredNullableString', meeting_label: 'nullableString' },
  'meeting.attendance': {
    meeting_reference: 'nullableReference', attendee_name: 'requiredNullableString', attendee_role: 'nullableString'
  },
  'exclusivity.request': {
    request_date: 'requiredNullableString', requester: 'requiredNullableString',
    counterparty: 'requiredNullableString',
    related_bid_reference: 'nullableReference', scheduled_end_at: 'nullableString'
  },
  'exclusivity.conditional_authorisation': {
    authorisation_date: 'requiredNullableString', decision_maker: 'requiredNullableString',
    authorised_counterparty: 'requiredNullableString',
    related_bid_reference: 'nullableReference', scheduled_end_at: 'nullableString', conditions: 'stringArray'
  },
  'exclusivity.entered': {
    entered_date: 'requiredNullableString', parties: 'stringArray', related_bid_reference: 'nullableReference',
    scheduled_end_at: 'nullableString'
  },
  'exclusivity.proposed_term_change': {
    proposal_date: 'requiredNullableString', proposer: 'requiredNullableString',
    agreement_reference: 'nullableReference',
    change_type: [null, 'SHORTEN', 'EXTEND', 'OTHER'], proposed_scheduled_end_at: 'nullableString'
  },
  'exclusivity.extension': {
    extension_date: 'requiredNullableString', parties: 'stringArray', agreement_reference: 'nullableReference',
    prior_scheduled_end_at: 'nullableString', scheduled_end_at: 'nullableString'
  },
  'exclusivity.termination': {
    termination_date: 'requiredNullableString', parties: 'stringArray', agreement_reference: 'nullableReference',
    prior_scheduled_end_at: 'nullableString', actual_end_at: 'requiredNullableString'
  }
};

const PROCESS_REQUIRED_FIELDS = {
  'bid.proposal': ['bidder', 'target', 'proposal_date', 'consideration'],
  'bid.change': ['change_date', 'change_type'],
  'bid.collective_offer_label': ['label', 'member_bid_references'],
  'entity.alias': ['entity_name', 'alias'],
  'meeting.occurrence': ['meeting_date'],
  'meeting.attendance': ['meeting_reference', 'attendee_name'],
  'exclusivity.request': ['request_date', 'requester', 'counterparty'],
  'exclusivity.conditional_authorisation': ['authorisation_date', 'decision_maker', 'authorised_counterparty'],
  'exclusivity.entered': ['entered_date', 'parties'],
  'exclusivity.proposed_term_change': ['proposal_date', 'proposer', 'change_type'],
  'exclusivity.extension': ['extension_date', 'parties'],
  'exclusivity.termination': ['termination_date', 'parties', 'actual_end_at']
};

const PROCESS_SEMANTICS = {
  'bid.proposal': 'A disclosed offer with bidder, target, date and consideration. Preserve anonymous party labels.',
  'bid.change': 'A disclosed change or same-consideration relationship between offer rounds.',
  'bid.collective_offer_label': 'An explicit source label that names two or more offer rounds together.',
  'entity.alias': 'An alias stated expressly in the source. Do not infer an undisclosed identity.',
  'meeting.occurrence': 'One disclosed meeting. Do not infer attendees from later contacts.',
  'meeting.attendance': 'One person or group expressly stated to be present at a linked meeting.',
  'exclusivity.request': 'A request to negotiate exclusively. It is not an agreement.',
  'exclusivity.conditional_authorisation': 'Authority to enter exclusivity only if stated conditions are met.',
  'exclusivity.entered': 'A disclosed entry into an exclusivity agreement with a scheduled end.',
  'exclusivity.proposed_term_change': 'A proposed change to exclusivity terms. It is not an agreed change.',
  'exclusivity.extension': 'A disclosed agreed extension. Do not infer it from a proposed later end.',
  'exclusivity.termination': 'A disclosed actual termination. Keep actual end distinct from scheduled end.'
};

const REFERENCE_CONCEPTS = {
  'bid.change.prior_bid_reference': 'bid.proposal',
  'bid.change.revised_bid_reference': 'bid.proposal',
  'bid.collective_offer_label.member_bid_references': 'bid.proposal',
  'meeting.attendance.meeting_reference': 'meeting.occurrence',
  'exclusivity.request.related_bid_reference': 'bid.proposal',
  'exclusivity.conditional_authorisation.related_bid_reference': 'bid.proposal',
  'exclusivity.entered.related_bid_reference': 'bid.proposal',
  'exclusivity.proposed_term_change.agreement_reference': 'exclusivity.entered',
  'exclusivity.extension.agreement_reference': 'exclusivity.entered',
  'exclusivity.termination.agreement_reference': 'exclusivity.entered'
};

const PROCESS_EXTRACTION_PROFILE = deepFreeze({
  profile_id: 'storylines-process-extraction',
  version: '1.0.0',
  process_contract_version: PROCESS_CONTRACT_VERSION,
  occurrence_identity_version: PROCESS_OCCURRENCE_IDENTITY_VERSION,
  context_selector_version: 'ordered-section-context/2.0.0',
  mode: 'ordered-section-v1',
  bounded_input: 'ONE_ORDERED_SOURCE_UNIT_WITH_PRIOR_CONTEXT',
  limits: {
    max_source_unit_bytes: 16 * 1024,
    max_linkage_candidates: 128,
    max_context_items: 64,
    max_context_bytes: 64 * 1024,
    max_extraction_request_bytes: 96 * 1024,
    max_reconciliation_batch_items: 8,
    max_reconciliation_batch_bytes: 64 * 1024,
    max_reconciliation_evidence_items: 64,
    max_reconciliation_request_bytes: 128 * 1024
  },
  concepts: Object.fromEntries(Object.entries(PROCESS_SCHEMAS).map(([conceptId, schema]) => [conceptId, {
    semantics: PROCESS_SEMANTICS[conceptId],
    required_value_fields: PROCESS_REQUIRED_FIELDS[conceptId],
    value_schema: Object.fromEntries(Object.entries(schema).map(([field, type]) => [field, {
      type: type === 'nullableReference' ? 'reference'
        : type === 'referenceArray' ? 'reference_array'
          : type === 'stringArray' ? 'string_array'
            : Array.isArray(type) ? 'enum' : 'string',
      required: type !== 'optionalNullableString',
      required_for_completeness: PROCESS_REQUIRED_FIELDS[conceptId].includes(field),
      nullable: type === 'nullableString' || type === 'requiredNullableString'
        || type === 'optionalNullableString' || type === 'nullableReference'
        || (Array.isArray(type) && type.includes(null)),
      ...(Array.isArray(type) ? { values: type.filter(value => value !== null) } : {}),
      ...(REFERENCE_CONCEPTS[`${conceptId}.${field}`]
        ? { reference_concept: REFERENCE_CONCEPTS[`${conceptId}.${field}`] } : {})
    }]))
  }]))
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function validReferenceShape(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value.kind === 'SOURCE_ANCHOR') {
    return typeof value.concept_id === 'string' && value.concept_id.length > 0
      && ((typeof value.quotation === 'string' && value.quotation.length > 0)
        || (typeof value.document_id === 'string' && value.document_id.length > 0
          && typeof value.source_unit_id === 'string' && value.source_unit_id.length > 0
          && typeof value.evidence_span_id === 'string' && value.evidence_span_id.length > 0));
  }
  if (value.kind === 'CANDIDATE' || value.kind === 'PRIOR_CONTEXT') {
    return typeof value.candidate_id === 'string' && value.candidate_id.length > 0
      && typeof value.concept_id === 'string' && value.concept_id.length > 0
      && typeof value.evidence_span_id === 'string' && value.evidence_span_id.length > 0;
  }
  return false;
}

function validateField(type, value) {
  if (type === 'string') return typeof value === 'string' && value.length > 0;
  if (type === 'requiredNullableString') return value === null || (typeof value === 'string' && value.length > 0);
  if (type === 'nullableString') return value === null || (typeof value === 'string' && value.length > 0);
  if (type === 'optionalNullableString') {
    return value === undefined || value === null || (typeof value === 'string' && value.length > 0);
  }
  if (type === 'stringArray') {
    return Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0);
  }
  if (type === 'nullableReference') return value === null || validReferenceShape(value);
  if (type === 'referenceArray') return Array.isArray(value) && value.every(validReferenceShape);
  if (Array.isArray(type)) return (value === null && type.includes(null))
    || (typeof value === 'string' && type.includes(value));
  return false;
}

function validateProcessValue(conceptId, value) {
  const schema = PROCESS_SCHEMAS[conceptId];
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`PROCESS_VALUE_INVALID:${conceptId}`);
  }
  if (!schema) return clone(value);
  if (Object.keys(value).some(field => !Object.hasOwn(schema, field))
    || Object.entries(schema).some(([field, type]) => !validateField(type, value[field]))) {
    throw new Error(`PROCESS_VALUE_INVALID:${conceptId}`);
  }
  return clone(value);
}

function isProcessValueComplete(conceptId, value) {
  return (PROCESS_REQUIRED_FIELDS[conceptId] || []).every(field => {
    const item = value?.[field];
    return item !== null && item !== undefined && (!Array.isArray(item) || item.length > 0);
  });
}

function validateProcessClarification(conceptId, originalValue, revisedValue, suppliedEvidenceIndex) {
  const revised = validateProcessValue(conceptId, revisedValue);
  const schema = PROCESS_SCHEMAS[conceptId];
  if (!schema) return revised;
  const supplied = new Map(suppliedEvidenceIndex.map(candidate => [candidate.candidate_id, candidate]));
  function normaliseNewReference(field, reference) {
    const candidate = supplied.get(reference?.candidate_id);
    if (!reference || !['CANDIDATE', 'PRIOR_CONTEXT'].includes(reference.kind)
      || reference.concept_id !== REFERENCE_CONCEPTS[`${conceptId}.${field}`]
      || !candidate || candidate.concept_id !== reference.concept_id
      || candidate.evidence_span_id !== reference.evidence_span_id) {
      throw new Error('PROCESS_CLARIFICATION_REFERENCE_INVALID');
    }
    return { kind: 'CANDIDATE', candidate_id: candidate.candidate_id,
      concept_id: candidate.concept_id, evidence_span_id: candidate.evidence_span_id };
  }
  for (const [field, type] of Object.entries(schema)) {
    if (type === 'nullableReference') {
      const original = originalValue[field];
      const replacement = revised[field];
      if (original == null && replacement != null) revised[field] = normaliseNewReference(field, replacement);
      else if (JSON.stringify(original) !== JSON.stringify(replacement)) {
        throw new Error('PROCESS_CLARIFICATION_REFERENCE_CHANGE_REFUSED');
      }
    }
    if (type === 'referenceArray') {
      const original = new Map((originalValue[field] || []).map(reference =>
        [JSON.stringify(referenceIdentity(reference)), JSON.stringify(reference)]));
      const replacement = revised[field] || [];
      const replacementKeys = new Set(replacement.map(reference => JSON.stringify(referenceIdentity(reference))));
      if ([...original.keys()].some(key => !replacementKeys.has(key))) {
        throw new Error('PROCESS_CLARIFICATION_REFERENCE_CHANGE_REFUSED');
      }
      replacement.forEach(reference => {
        const key = JSON.stringify(referenceIdentity(reference));
        if (original.has(key) && original.get(key) !== JSON.stringify(reference)) {
          throw new Error('PROCESS_CLARIFICATION_REFERENCE_CHANGE_REFUSED');
        }
        if (!original.has(key)) {
          revised[field] = revised[field].map(item => item === reference
            ? normaliseNewReference(field, reference) : item);
        }
      });
    }
  }
  return revised;
}

function resolveProcessValues({ proposals, unit, contextPacket, verifyQuotation }) {
  const prior = new Map((contextPacket?.candidates || []).map(candidate => [candidate.candidate_id, candidate]));
  const generatedUnresolved = [];
  const unresolvedOwnerIndexes = new Set();
  function unresolved(owner, ownerIndex, field, reference, reason) {
    unresolvedOwnerIndexes.add(ownerIndex);
    generatedUnresolved.push({
      owner_index: ownerIndex,
      reference_text: `${owner.concept_id}.${field}:${reason}:${reference?.concept_id || 'unknown'}:`
        + `${reference?.candidate_id || reference?.evidence_span_id || reference?.quotation || 'missing'}`,
      quotation: owner.quotation
    });
    return null;
  }
  function resolve(owner, ownerIndex, field, reference) {
    if (reference === null) return null;
    if (!validReferenceShape(reference)) return unresolved(owner, ownerIndex, field, reference, 'INVALID_REFERENCE');
    if (reference.concept_id !== REFERENCE_CONCEPTS[`${owner.concept_id}.${field}`]) {
      return unresolved(owner, ownerIndex, field, reference, 'WRONG_REFERENCE_CONCEPT');
    }
    if (reference.kind === 'SOURCE_ANCHOR') {
      const evidence = verifyQuotation(unit, reference.quotation);
      const matches = proposals.filter(candidate => candidate.concept_id === reference.concept_id
        && candidate.quotation === reference.quotation);
      if (evidence.verification_state !== 'EXACT_UNIQUE_MATCH' || matches.length !== 1 || matches[0] === owner) {
        return unresolved(owner, ownerIndex, field, reference,
          matches.length > 1 ? 'AMBIGUOUS_REFERENCE'
            : matches[0] === owner ? 'SELF_REFERENCE' : 'UNAVAILABLE_REFERENCE');
      }
      return { kind: 'SOURCE_ANCHOR', concept_id: reference.concept_id,
        document_id: unit.document_id, source_unit_id: unit.source_unit_id,
        evidence_span_id: evidence.evidence_span_id };
    }
    const candidate = prior.get(reference.candidate_id);
    if (!candidate || candidate.concept_id !== reference.concept_id
      || candidate.evidence?.verification_state !== 'EXACT_UNIQUE_MATCH'
      || candidate.evidence.evidence_span_id !== reference.evidence_span_id) {
      return unresolved(owner, ownerIndex, field, reference, 'UNAVAILABLE_REFERENCE');
    }
    return { kind: 'CANDIDATE', candidate_id: candidate.candidate_id,
      concept_id: candidate.concept_id, evidence_span_id: candidate.evidence.evidence_span_id };
  }
  const values = proposals.map((owner, ownerIndex) => {
    const value = validateProcessValue(owner.concept_id, owner.value);
    const schema = PROCESS_SCHEMAS[owner.concept_id];
    if (!schema) return value;
    for (const [field, type] of Object.entries(schema)) {
      if (type === 'nullableReference') {
        if (value[field] === null && PROCESS_REQUIRED_FIELDS[owner.concept_id].includes(field)) {
          unresolved(owner, ownerIndex, field, null, 'MISSING_REFERENCE');
        } else value[field] = resolve(owner, ownerIndex, field, value[field]);
      }
      if (type === 'referenceArray') {
        const inputReferences = value[field];
        if (inputReferences.length === 0 && PROCESS_REQUIRED_FIELDS[owner.concept_id].includes(field)) {
          unresolved(owner, ownerIndex, field, null, 'MISSING_REFERENCE');
        }
        const resolved = inputReferences.map(reference => resolve(owner, ownerIndex, field, reference)).filter(Boolean);
        value[field] = resolved;
      }
    }
    return validateProcessValue(owner.concept_id, value);
  });
  return { values, generated_unresolved_references: generatedUnresolved,
    unresolved_owner_indexes: [...unresolvedOwnerIndexes] };
}

function referenceIdentity(reference) {
  if (!reference) return null;
  return { concept_id: reference.concept_id, evidence_span_id: reference.evidence_span_id };
}

function provisionalIdentityValue(value) {
  if (Array.isArray(value)) return value.map(provisionalIdentityValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !['candidate_id', 'candidate_index', 'model_run_id', 'producer_model_run_id',
        'proposal_order'].includes(key))
      .map(([key, item]) => [key, provisionalIdentityValue(item)]));
  }
  return value;
}

function processOccurrenceDiscriminator(candidate) {
  const value = candidate.value || {};
  switch (candidate.concept_id) {
    case 'meeting.occurrence':
      return { meeting_date: value.meeting_date };
    case 'meeting.attendance':
      return { meeting_reference: referenceIdentity(value.meeting_reference), attendee_name: value.attendee_name };
    case 'bid.collective_offer_label':
      return { label: value.label };
    case 'entity.alias':
      return { entity_name: value.entity_name, alias: value.alias };
    case 'bid.change':
      return { change_date: value.change_date,
        prior_bid_reference: referenceIdentity(value.prior_bid_reference),
        revised_bid_reference: referenceIdentity(value.revised_bid_reference) };
    case 'exclusivity.request':
      return { request_date: value.request_date, requester: value.requester, counterparty: value.counterparty,
        related_bid_reference: referenceIdentity(value.related_bid_reference) };
    case 'exclusivity.conditional_authorisation':
      return { authorisation_date: value.authorisation_date, decision_maker: value.decision_maker,
        authorised_counterparty: value.authorised_counterparty,
        related_bid_reference: referenceIdentity(value.related_bid_reference) };
    case 'exclusivity.entered':
      return { entered_date: value.entered_date, parties: [...value.parties].sort(),
        related_bid_reference: referenceIdentity(value.related_bid_reference) };
    case 'exclusivity.proposed_term_change':
      return { proposal_date: value.proposal_date, proposer: value.proposer, change_type: value.change_type,
        agreement_reference: referenceIdentity(value.agreement_reference) };
    case 'exclusivity.extension':
      return { extension_date: value.extension_date, parties: [...value.parties].sort(),
        agreement_reference: referenceIdentity(value.agreement_reference) };
    case 'exclusivity.termination':
      return { termination_date: value.termination_date, parties: [...value.parties].sort(),
        agreement_reference: referenceIdentity(value.agreement_reference) };
    default:
      return { provisional_value: provisionalIdentityValue(value) };
  }
}

function processReferenceRequirements(conceptId, value) {
  const schema = PROCESS_SCHEMAS[conceptId];
  if (!schema) return {};
  return Object.fromEntries(Object.entries(schema)
    .filter(([, type]) => type === 'nullableReference' || type === 'referenceArray')
    .map(([field]) => {
      const references = Array.isArray(value[field]) ? value[field] : value[field] ? [value[field]] : [];
      return [field, {
        has_source_anchor: references.some(reference => reference.kind === 'SOURCE_ANCHOR'),
        source_evidence_span_ids: references.filter(reference => reference.kind === 'SOURCE_ANCHOR')
          .map(reference => reference.evidence_span_id).sort(),
        prior_evidence_span_ids: references.filter(reference => reference.kind === 'CANDIDATE')
          .map(reference => reference.evidence_span_id).sort()
      }];
    }));
}

function processOccurrenceProjection(candidate) {
  const value = candidate.value || {};
  const eventAnchor = value.proposal_date || value.change_date || value.meeting_date
    || value.request_date || value.authorisation_date || value.entered_date
    || value.extension_date || value.termination_date || null;
  const actors = { bidder: value.bidder || null, target: value.target || null };
  if (value.attendee_name) actors.attendee = value.attendee_name;
  if (value.requester) actors.requester = value.requester;
  if (value.counterparty) actors.counterparty = value.counterparty;
  if (value.decision_maker) actors.decision_maker = value.decision_maker;
  if (value.authorised_counterparty) actors.authorised_counterparty = value.authorised_counterparty;
  if (value.proposer) actors.proposer = value.proposer;
  if (Array.isArray(value.parties)) actors.parties = [...value.parties];
  return { relevant_actors: actors, event_anchor: eventAnchor };
}

module.exports = {
  PROCESS_CONTRACT_VERSION,
  PROCESS_EXTRACTION_PROFILE,
  PROCESS_OCCURRENCE_IDENTITY_VERSION,
  isKnownProcessConcept: conceptId => Object.hasOwn(PROCESS_SCHEMAS, conceptId),
  isProcessProfile: profile => profile?.process_contract_version === PROCESS_CONTRACT_VERSION,
  isProcessValueComplete,
  processOccurrenceDiscriminator,
  processOccurrenceProjection,
  processReferenceRequirements,
  resolveProcessValues,
  validateProcessClarification,
  validateProcessValue
};
