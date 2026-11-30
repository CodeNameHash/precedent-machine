'use strict';

const ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const LATER_REVISION_REQUIRED_FIELDS = Object.freeze(['candidate_id', 'disposition',
  'disposition_reason', 'evidence_span_id', 'occurrence_id', 'producer_model_run_id',
  'proposed_value', 'review_state', 'revision_id']);
const LATER_REVISION_OPTIONAL_FIELDS = new Set(['prior_revision_id', 'prior_revision_ids',
  'unresolved_reference_id', 'unresolved_reference_evidence_span_id', 'evidence_span_ids',
  'field_evidence', 'context_field_support', 'reference_followup_provenance',
  'automated_source_correction_id', 'automated_source_correction_provenance']);

function invalid() { throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_INPUT_INVALID'); }
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function plainObject(value) { return value && typeof value === 'object' && !Array.isArray(value); }

function validChronologicalLaterRevisions(rows, recordId, occurrenceId, selectedRevisionId) {
  if (!Array.isArray(rows)) return false;
  const known = new Set([selectedRevisionId]);
  for (const row of rows) {
    if (!plainObject(row) || LATER_REVISION_REQUIRED_FIELDS.some(key => !Object.hasOwn(row, key))
      || Object.keys(row).some(key => !LATER_REVISION_REQUIRED_FIELDS.includes(key)
        && !LATER_REVISION_OPTIONAL_FIELDS.has(key))
      || row.candidate_id !== recordId || row.occurrence_id !== occurrenceId
      || !ID.test(row.revision_id || '') || known.has(row.revision_id)
      || !ID.test(row.evidence_span_id || '') || !ID.test(row.producer_model_run_id || '')
      || !plainObject(row.proposed_value) || typeof row.disposition !== 'string'
      || (row.disposition_reason !== null && typeof row.disposition_reason !== 'string')
      || typeof row.review_state !== 'string') return false;
    const singular = Object.hasOwn(row, 'prior_revision_id');
    const plural = Object.hasOwn(row, 'prior_revision_ids');
    if (singular === plural) return false;
    const parents = singular ? [row.prior_revision_id] : row.prior_revision_ids;
    if (!Array.isArray(parents) || parents.length === 0
      || new Set(parents).size !== parents.length
      || parents.some(id => !ID.test(id || '') || !known.has(id))) return false;
    if (Object.hasOwn(row, 'evidence_span_ids')
      && (!Array.isArray(row.evidence_span_ids)
        || row.evidence_span_ids.some(id => !ID.test(id || '')))) return false;
    for (const key of ['field_evidence', 'context_field_support',
      'reference_followup_provenance', 'automated_source_correction_provenance']) {
      if (Object.hasOwn(row, key) && !plainObject(row[key])) return false;
    }
    known.add(row.revision_id);
  }
  return true;
}

function baseRevision(proposal) {
  if (!Array.isArray(proposal.revisions) || proposal.revisions.length === 0) invalid();
  const bases = proposal.revisions.filter(row => !Object.hasOwn(row, 'prior_revision_id')
    && !Object.hasOwn(row, 'prior_revision_ids'));
  if (bases.length !== 1 || !OCCURRENCE_ID.test(bases[0].occurrence_id || '')
    || proposal.revisions.some(row => row.candidate_id !== proposal.candidate_id
    || row.occurrence_id !== bases[0].occurrence_id || !ID.test(row.revision_id || ''))
    || !same(bases[0].proposed_value, proposal.value)) invalid();
  return bases[0];
}

function ordinaryDraftProposalOccurrenceId(proposal) {
  return baseRevision(proposal).occurrence_id;
}

module.exports = { baseRevision, ordinaryDraftProposalOccurrenceId, validChronologicalLaterRevisions };
