'use strict';

const SAME_UNIT_SOURCE_ANCHOR_VERSION = 'storylines-process-same-unit-source-anchor/1.0.0';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertSameUnitSourceAnchorVersion(profile) {
  if (!Object.hasOwn(profile || {}, 'same_unit_source_anchor_version')) return false;
  if (profile.same_unit_source_anchor_version !== SAME_UNIT_SOURCE_ANCHOR_VERSION) {
    throw new Error('PROCESS_SAME_UNIT_SOURCE_ANCHOR_VERSION_UNSUPPORTED');
  }
  return true;
}

function contains(outer, inner) {
  return outer.verification_state === 'EXACT_UNIQUE_MATCH'
    && inner.verification_state === 'EXACT_UNIQUE_MATCH'
    && outer.start_byte <= inner.start_byte && outer.end_byte >= inner.end_byte;
}

function normaliseSameUnitSourceAnchors({ profile, proposals, unit, verifyQuotation }) {
  if (!assertSameUnitSourceAnchorVersion(profile)) {
    throw new Error('PROCESS_SAME_UNIT_SOURCE_ANCHOR_NOT_ENABLED');
  }
  const normalised = clone(proposals);
  const definitions = profile?.concepts || {};
  const primary = normalised.map(proposal => verifyQuotation(unit, proposal.quotation));
  const derivations = [];
  const issues = [];
  const blockedArrayIndexes = new Map();
  const block = (owner, ownerIndex, field, fieldDefinition, referenceIndex, reference, reason) => {
    issues.push({ owner_index: ownerIndex, field,
      reference_index: fieldDefinition.type === 'reference_array' ? referenceIndex : null,
      original_reference: clone(reference), reason });
    if (fieldDefinition.type === 'reference_array') {
      const key = `${ownerIndex}\0${field}`;
      const indexes = blockedArrayIndexes.get(key) || new Set();
      indexes.add(referenceIndex);
      blockedArrayIndexes.set(key, indexes);
    } else owner.value[field] = null;
  };
  normalised.forEach((owner, ownerIndex) => {
    const schema = definitions[owner.concept_id]?.value_schema || {};
    for (const [field, fieldDefinition] of Object.entries(schema)) {
      if (!['reference', 'reference_array'].includes(fieldDefinition.type)) continue;
      const references = fieldDefinition.type === 'reference_array'
        ? owner.value?.[field] : [owner.value?.[field]];
      if (!Array.isArray(references)) continue;
      const allowedConcepts = fieldDefinition.reference_concepts
        || (fieldDefinition.reference_concept ? [fieldDefinition.reference_concept] : []);
      references.forEach((reference, referenceIndex) => {
        if (reference?.kind !== 'SOURCE_ANCHOR' || typeof reference.quotation !== 'string') return;
        const anchor = verifyQuotation(unit, reference.quotation);
        if (!allowedConcepts.includes(reference.concept_id)) {
          block(owner, ownerIndex, field, fieldDefinition, referenceIndex, reference,
            'WRONG_REFERENCE_CONCEPT');
          return;
        }
        if (anchor.verification_state !== 'EXACT_UNIQUE_MATCH') {
          block(owner, ownerIndex, field, fieldDefinition, referenceIndex, reference,
            'UNAVAILABLE_REFERENCE');
          return;
        }
        const matches = normalised.map((proposal, index) => ({ proposal, index, evidence: primary[index] }))
          .filter(row => row.proposal.concept_id === reference.concept_id
            && contains(row.evidence, anchor));
        if (matches.length !== 1 || matches[0].index === ownerIndex) {
          block(owner, ownerIndex, field, fieldDefinition, referenceIndex, reference,
            matches.length > 1 ? 'AMBIGUOUS_REFERENCE'
              : matches[0]?.index === ownerIndex ? 'SELF_REFERENCE' : 'UNAVAILABLE_REFERENCE');
          return;
        }
        const target = matches[0];
        reference.quotation = target.proposal.quotation;
        derivations.push({ owner_index: ownerIndex, field,
          reference_index: fieldDefinition.type === 'reference_array' ? referenceIndex : null,
          concept_id: reference.concept_id, original_anchor: anchor,
          target_primary_evidence: target.evidence, version: SAME_UNIT_SOURCE_ANCHOR_VERSION });
      });
    }
  });
  for (const [key, indexes] of blockedArrayIndexes) {
    const [ownerIndex, field] = key.split('\0');
    normalised[Number(ownerIndex)].value[field] = normalised[Number(ownerIndex)].value[field]
      .filter((_, index) => !indexes.has(index));
  }
  return { proposals: normalised, derivations, issues };
}

module.exports = { SAME_UNIT_SOURCE_ANCHOR_VERSION, assertSameUnitSourceAnchorVersion,
  normaliseSameUnitSourceAnchors };
