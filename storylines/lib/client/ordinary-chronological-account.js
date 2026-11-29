'use strict';

const { selectAutomatedDraftRevisions }
  = require('../storylines/automated-source-correction');
const { baseRevision, ordinaryDraftProposalOccurrenceId, validChronologicalLaterRevisions }
  = require('./ordinary-chronological-account-contract');

const SCHEMA = 'storylines-ordinary-chronological-account/1.0.0';
const READ_SCOPE_SCHEMAS = new Set(['storylines-read-scope/1.0.0',
  'storylines-read-scope/2.0.0', 'storylines-read-scope/3.0.0']);
const ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const MONTHS = Object.freeze({ January: 1, February: 2, March: 3, April: 4, May: 5,
  June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 });
const DATE_FIELDS = Object.freeze({
  'bid.proposal': 'proposal_date', 'bid.change': 'change_date',
  'meeting.occurrence': 'meeting_date', 'contact.event': 'contact_date',
  'negotiation.event': 'negotiation_date', 'governance.decision': 'decision_date',
  'process.material_event': 'event_date', 'process.important_event': 'event_date',
  'process.signing': 'signing_date', 'process.deal_jump': ['approach_date', 'jump_date'],
  'exclusivity.request': 'request_date',
  'exclusivity.conditional_authorisation': 'authorisation_date',
  'exclusivity.entered': 'entered_date',
  'exclusivity.proposed_term_change': 'proposal_date',
  'exclusivity.extension': 'extension_date', 'exclusivity.termination': 'termination_date',
  'adviser.advice': 'advice_date', 'adviser.opinion': 'opinion_date',
  'adviser.engagement': 'engagement_date', 'process.disclosed_interest': 'disclosure_date',
  'projection.version_count': 'disclosure_date'
});
function invalid() { throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_INPUT_INVALID'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function same(left, right) { return JSON.stringify(left) === JSON.stringify(right); }
function plainObject(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function nonblank(value) { return typeof value === 'string' && value.trim().length > 0; }


function validCalendarDate(year, month, day) {
  if (!Number.isSafeInteger(year) || year < 1 || year > 9999
    || !Number.isSafeInteger(month) || month < 1 || month > 12
    || !Number.isSafeInteger(day) || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function completeDate(value) {
  if (!nonblank(value)) return null;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  let year; let month; let day;
  if (match) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    match = /^(January|February|March|April|May|June|July|August|September|October|November|December) ([1-9]|[12]\d|3[01]), (\d{4})$/.exec(value);
    if (!match) return null;
    year = Number(match[3]); month = MONTHS[match[1]]; day = Number(match[2]);
  }
  if (!validCalendarDate(year, month, day)) return null;
  return { sort_key: String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0')
    + '-' + String(day).padStart(2, '0'), label: value };
}

function timing(conceptId, value) {
  const fields = Array.isArray(DATE_FIELDS[conceptId]) ? DATE_FIELDS[conceptId]
    : DATE_FIELDS[conceptId] ? [DATE_FIELDS[conceptId]] : [];
  const exactField = fields.find(field => completeDate(value[field]) !== null);
  if (exactField) {
    const exact = completeDate(value[exactField]);
    return { state: 'EXACT_DATE', field: exactField, label: exact.label,
    sort_key: exact.sort_key };
  }
  const statedField = fields.find(field => nonblank(value[field]));
  if (statedField) return { state: 'STATED_DATE_UNSORTED', field: statedField,
    label: value[statedField], sort_key: null };
  if (nonblank(value.relative_time)) return { state: 'RELATIVE_ONLY', field: 'relative_time',
    label: value.relative_time, sort_key: null };
  const dateField = fields.find(field => Object.hasOwn(value, field)) || fields[0] || null;
  return { state: 'UNSTATED', field: dateField, label: 'Exact timing not stated', sort_key: null };
}

function sameOccurrenceTiming(left, right) {
  if (left.state === 'EXACT_DATE' && right.state === 'EXACT_DATE') {
    return left.sort_key === right.sort_key;
  }
  return same(left, right);
}


function draftRecords(scope, selections) {
  const diagnostics = scope.diagnostics;
  if (diagnostics && (!Array.isArray(diagnostics.items)
    || diagnostics.items.length !== scope.proposals.length
    || !Array.isArray(diagnostics.automation?.assessments)
    || diagnostics.automation.assessments.length !== scope.proposals.length)) invalid();
  let selectedRows;
  try {
    selectedRows = selectAutomatedDraftRevisions({
      analysis_snapshot_id: scope.analysis_snapshot_id,
      proposals: scope.proposals,
      selections
    });
  } catch { invalid(); }
  return scope.proposals.map((proposal, index) => {
    if (!plainObject(proposal) || !ID.test(proposal.candidate_id || '')
      || !nonblank(proposal.concept_id) || !plainObject(proposal.value)
      || !Array.isArray(proposal.evidence_span_ids)) invalid();
    const base = baseRevision(proposal);
    const selected = selectedRows[index];
    const diagnostic = diagnostics?.items[index] || null;
    const automation = diagnostics?.automation.assessments[index] || null;
    if ((diagnostic && (diagnostic.candidate_id !== proposal.candidate_id
      || diagnostic.selected_revision_id !== base.revision_id))
      || (automation && (automation.candidate_id !== proposal.candidate_id
        || automation.selected_revision_id !== base.revision_id))) invalid();
    return { record_id: proposal.candidate_id, record_kind: 'DRAFT_PROPOSAL',
      concept_id: proposal.concept_id, value: clone(selected.selected_value),
      evidence_span_ids: clone(selected.selected_evidence_span_ids),
      occurrence_id: base.occurrence_id,
      selected_revision_id: selected.selected_revision_id,
      later_revisions: clone(proposal.revisions.filter(row => row.revision_id !== base.revision_id
        && row.revision_id !== selected.selected_revision_id)),
      review_state: proposal.review_state, qualification: diagnostic?.qualification || null,
      exception_state: diagnostic?.exception_state || null,
      automation_outcome: automation?.outcome || null };
  });
}

function reviewedRecord(fact, kind) {
  const recordId = kind === 'LAWYER_AUTHORED_FACT' ? fact.lawyer_fact_id : fact.revision_id;
  const revisionId = kind === 'LAWYER_AUTHORED_FACT' ? fact.authored_revision_id : fact.revision_id;
  const evidenceSpanIds = fact.evidence_span_ids
    || (fact.evidence_span_id ? [fact.evidence_span_id] : null);
  if (!plainObject(fact) || !ID.test(recordId || '') || !ID.test(revisionId || '')
    || !ID.test(fact.occurrence_id || '') || !nonblank(fact.concept_id)
    || !plainObject(fact.value) || !Array.isArray(evidenceSpanIds)
    || evidenceSpanIds.length === 0 || evidenceSpanIds.some(id => !ID.test(id || ''))) invalid();
  return { record_id: recordId, record_kind: kind, concept_id: fact.concept_id,
    value: clone(fact.value), evidence_span_ids: clone(evidenceSpanIds),
    occurrence_id: fact.occurrence_id, selected_revision_id: revisionId, later_revisions: [],
    review_state: 'ACCEPTED', qualification: null, exception_state: null,
    automation_outcome: null };
}

function projectOrdinaryChronologicalAccount(scope, options = {}) {
  if (!plainObject(scope) || !READ_SCOPE_SCHEMAS.has(scope.schema)
    || !['ANALYSIS_RUN', 'STORYLINE_RELEASE'].includes(scope.scope_kind)
    || !plainObject(scope.read_scope) || !nonblank(scope.transaction_id)
    || !ID.test(scope.analysis_snapshot_id || '') || scope.status !== 'ready'
    || !Array.isArray(scope.proposals) || !Array.isArray(scope.facts)
    || !plainObject(options)
    || Object.keys(options).some(key => key !== 'automated_source_correction_selections')
    || (options.automated_source_correction_selections != null
      && !Array.isArray(options.automated_source_correction_selections))) invalid();
  const draft = scope.scope_kind === 'ANALYSIS_RUN';
  if ((draft && (scope.facts.length !== 0 || scope.release !== null))
    || (!draft && scope.proposals.length !== 0)) invalid();
  if (!draft && options.automated_source_correction_selections?.length) invalid();
  const records = draft ? draftRecords(scope,
    options.automated_source_correction_selections || []) : [
    ...scope.facts.map(fact => reviewedRecord(fact, 'REVIEWED_FACT')),
    ...(scope.lawyer_authored_facts || []).map(fact => reviewedRecord(fact, 'LAWYER_AUTHORED_FACT'))
  ];
  if (new Set(records.map(row => row.record_id)).size !== records.length) invalid();
  const groups = new Map();
  records.forEach((record, ordinal) => {
    const recordTiming = timing(record.concept_id, record.value);
    const prior = groups.get(record.occurrence_id);
    if (prior && !sameOccurrenceTiming(prior.timing, recordTiming)) invalid();
    if (prior) prior.records.push(record);
    else groups.set(record.occurrence_id, { occurrence_id: record.occurrence_id,
      timing: recordTiming, original_ordinal: ordinal, records: [record] });
  });
  const all = [...groups.values()];
  const dated = all.filter(row => row.timing.state === 'EXACT_DATE')
    .sort((left, right) => left.timing.sort_key.localeCompare(right.timing.sort_key)
      || left.original_ordinal - right.original_ordinal)
    .map(({ original_ordinal: omitted, ...row }) => ({ ...row, date: row.timing.label }));
  const uncertain = all.filter(row => row.timing.state !== 'EXACT_DATE')
    .sort((left, right) => left.original_ordinal - right.original_ordinal)
    .map(({ original_ordinal: omitted, ...row }) => row);
  const gaps = scope.execution_coverage?.source_gaps;
  return { schema: SCHEMA, scope_kind: scope.scope_kind, read_scope: clone(scope.read_scope),
    transaction_id: scope.transaction_id, analysis_snapshot_id: scope.analysis_snapshot_id,
    record_count: records.length, occurrence_count: all.length,
    coverage: { status: scope.execution_coverage?.status || 'NOT_RECORDED',
      source_gaps_present: Array.isArray(gaps) && gaps.length > 0,
      source_scope: clone(scope.trust?.source_scope || null),
      qualification: draft ? 'UNQUALIFIED_DRAFT' : 'REVIEWED_RELEASE' },
    dated_occurrences: dated, uncertain_occurrences: uncertain };
}

module.exports = { ordinaryDraftProposalOccurrenceId, projectOrdinaryChronologicalAccount,
  validChronologicalLaterRevisions, ordinaryRecordTiming:timing };
