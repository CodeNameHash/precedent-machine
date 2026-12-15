'use strict';

const crypto = require('node:crypto');
const { projectOrdinaryEventAccount }
  = require('../storylines/ordinary-event-account');
const { validChronologicalLaterRevisions }
  = require('../client/ordinary-chronological-account');

const PAGE_SCHEMA = 'storylines-ordinary-chronological-account-page/1.0.0';
const DETAIL_SCHEMA = 'storylines-ordinary-chronological-occurrence-page/1.0.0';
const CURSOR = /^ordinary-chronological-account-page-cursor:[a-f0-9]{64}$/;
const DETAIL_CURSOR = /^ordinary-chronological-occurrence-page-cursor:[a-f0-9]{64}$/;
const ACCOUNT_ID = /^ordinary-chronological-account:[a-f0-9]{64}$/;
const SNAPSHOT_ID = /^analysis-snapshot:[a-f0-9]{64}$/;
const OCCURRENCE_ID = /^occurrence:[a-f0-9]{64}$/;
const PUBLIC_ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const TARGET_BYTES = 225000;
const MAX_BYTES = 250000;
const MAX_OCCURRENCES = 20;
const MAX_RECORDS = 10;

function fail() { throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID'); }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .map(key => [key, stable(value[key])]));
  return value;
}
function contentId(kind, value) {
  return kind + ':' + crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}
function byteLength(value) { return Buffer.byteLength(JSON.stringify(value), 'utf8'); }
function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}
function validTiming(value) {
  return exactKeys(value, ['state', 'field', 'label', 'sort_key'])
    && ['EXACT_DATE', 'STATED_DATE_UNSORTED', 'RELATIVE_ONLY', 'UNSTATED'].includes(value.state)
    && (value.field === null || typeof value.field === 'string')
    && typeof value.label === 'string' && value.label.length > 0
    && (value.state === 'EXACT_DATE'
      ? validIsoDate(value.sort_key) : value.sort_key === null);
}
function validIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1])
    && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]);
}
function validCoverage(value) {
  return exactKeys(value, ['status', 'source_gaps_present', 'source_scope', 'qualification'])
    && typeof value.status === 'string' && value.status.length > 0
    && typeof value.source_gaps_present === 'boolean'
    && (value.source_scope === null || value.source_scope
      && typeof value.source_scope === 'object' && !Array.isArray(value.source_scope))
    && ['UNQUALIFIED_DRAFT', 'REVIEWED_RELEASE'].includes(value.qualification);
}
function validSummary(row) {
  return exactKeys(row, ['occurrence_id', 'timing', 'record_count', 'concept_id',
    'heading', 'lead', 'qualifiers', 'summary_requires_details', 'evidence_count',
    'later_revision_count', 'review_states', 'qualifications', 'automation_outcomes'])
    && OCCURRENCE_ID.test(row.occurrence_id || '') && validTiming(row.timing)
    && Number.isSafeInteger(row.record_count) && row.record_count > 0
    && typeof row.concept_id === 'string' && row.concept_id.length > 0
    && typeof row.heading === 'string' && row.heading.length > 0
    && (row.lead === null || typeof row.lead === 'string')
    && Array.isArray(row.qualifiers) && row.qualifiers.every(item => exactKeys(item,
      ['field', 'text']) && typeof item.field === 'string' && typeof item.text === 'string')
    && typeof row.summary_requires_details === 'boolean'
    && Number.isSafeInteger(row.evidence_count) && row.evidence_count >= 0
    && Number.isSafeInteger(row.later_revision_count) && row.later_revision_count >= 0
    && [row.review_states, row.qualifications, row.automation_outcomes]
      .every(items => Array.isArray(items) && items.every(item => typeof item === 'string'));
}
function validRecord(row, occurrenceId) {
  const omitted = row?.inspection_required === true;
  const keys = ['record_id', 'record_kind', 'concept_id', 'occurrence_id',
    'selected_revision_id', 'review_state', 'qualification', 'exception_state',
    'automation_outcome', 'value', 'evidence_span_ids', 'later_revisions',
    ...(omitted ? ['inspection_required'] : [])];
  return exactKeys(row, keys) && PUBLIC_ID.test(row.record_id || '')
    && ['DRAFT_PROPOSAL', 'REVIEWED_FACT', 'LAWYER_AUTHORED_FACT'].includes(row.record_kind)
    && typeof row.concept_id === 'string' && row.concept_id.length > 0
    && row.occurrence_id === occurrenceId && PUBLIC_ID.test(row.selected_revision_id || '')
    && (row.review_state === null || typeof row.review_state === 'string')
    && (row.qualification === null || typeof row.qualification === 'string')
    && (row.exception_state === null || typeof row.exception_state === 'string')
    && (row.automation_outcome === null || typeof row.automation_outcome === 'string')
    && (omitted ? row.value === null : row.value && typeof row.value === 'object'
      && !Array.isArray(row.value))
    && Array.isArray(row.evidence_span_ids)
    && row.evidence_span_ids.every(id => PUBLIC_ID.test(id || ''))
    && Array.isArray(row.later_revisions)
    && (omitted ? row.later_revisions.length === 0
      : validChronologicalLaterRevisions(row.later_revisions, row.record_id,
        row.occurrence_id, row.selected_revision_id));
}
function accountId(account) { return contentId('ordinary-chronological-account', account); }
function cursor(id, ordinal) {
  return contentId('ordinary-chronological-account-page-cursor',
    { ordinary_chronological_account_id: id, ordinal });
}
function detailCursor(id, occurrenceId, ordinal) {
  return contentId('ordinary-chronological-occurrence-page-cursor',
    { ordinary_chronological_account_id: id, occurrence_id: occurrenceId, ordinal });
}
function occurrences(account) {
  if (account?.schema !== 'storylines-ordinary-chronological-account/1.0.0'
    || !Array.isArray(account.dated_occurrences) || !Array.isArray(account.uncertain_occurrences)
    || account.occurrence_count !== account.dated_occurrences.length + account.uncertain_occurrences.length) fail();
  return [...account.dated_occurrences, ...account.uncertain_occurrences];
}
function summary(occurrence) {
  const first = occurrence.records?.[0];
  if (!first) fail();
  const readable = projectOrdinaryEventAccount(first.concept_id, first.value);
  const rawLead = occurrence.records.length > 1 && readable.lead
    ? 'First saved description: ' + readable.lead : readable.lead;
  const lead = typeof rawLead === 'string'
    && Buffer.byteLength(rawLead, 'utf8') <= 4096 ? rawLead : null;
  const qualifierRows = occurrence.records.flatMap(record => {
    const projected = projectOrdinaryEventAccount(record.concept_id, record.value);
    return Array.isArray(projected.qualifiers) ? projected.qualifiers : [];
  });
  const qualifiers = [...new Map(qualifierRows.map(row => [row.field + '\0' + row.text,
    clone(row)])).values()];
  const summaryRequiresDetails = byteLength(qualifiers) > 32768;
  const evidence = new Set(occurrence.records.flatMap(row => row.evidence_span_ids || []));
  return { occurrence_id: occurrence.occurrence_id, timing: clone(occurrence.timing),
    record_count: occurrence.records.length, concept_id: first.concept_id,
    heading: occurrence.records.length > 1 ? 'Saved event occurrence' : readable.heading,
    lead, qualifiers: summaryRequiresDetails ? [] : qualifiers,
    summary_requires_details: summaryRequiresDetails, evidence_count: evidence.size,
    later_revision_count: occurrence.records.reduce((count, row) =>
      count + row.later_revisions.length, 0),
    review_states: [...new Set(occurrence.records.map(row => row.review_state).filter(Boolean))].sort(),
    qualifications: [...new Set(occurrence.records.map(row => row.qualification).filter(Boolean))].sort(),
    automation_outcomes: [...new Set(occurrence.records
      .map(row => row.automation_outcome).filter(Boolean))].sort() };
}
function pageBody(account, id, rows, start, end) {
  return { schema: PAGE_SCHEMA, ordinary_chronological_account_id: id,
    scope_kind: account.scope_kind, read_scope: clone(account.read_scope),
    transaction_id: account.transaction_id, analysis_snapshot_id: account.analysis_snapshot_id,
    coverage: clone(account.coverage), total_occurrences: account.occurrence_count,
    total_records: account.record_count, start_ordinal: start,
    cursor: start === 0 ? null : cursor(id, start), occurrences: rows.slice(start, end).map(summary),
    next_cursor: end < rows.length ? cursor(id, end) : null };
}
function ordinalForCursor(rows, requested, makeCursor) {
  if (requested === null) return 0;
  const match = Array.from({ length: rows.length }, (_value, index) => index)
    .find(index => index > 0 && makeCursor(index) === requested);
  if (match === undefined) fail();
  return match;
}
function selectOrdinaryChronologicalAccountPage(account, requestedCursor = null) {
  if (requestedCursor !== null && !CURSOR.test(requestedCursor || '')) fail();
  const rows = occurrences(account);
  const id = accountId(account);
  const start = ordinalForCursor(rows, requestedCursor, index => cursor(id, index));
  let end = start;
  while (end < rows.length && end - start < MAX_OCCURRENCES) {
    const trial = pageBody(account, id, rows, start, end + 1);
    if (byteLength(trial) > TARGET_BYTES && end > start) break;
    if (byteLength(trial) > MAX_BYTES) fail();
    end += 1;
  }
  const page = pageBody(account, id, rows, start, end);
  if (rows.length > 0 && page.occurrences.length === 0) fail();
  return page;
}
function omittedRecord(record) {
  return { record_id: record.record_id, record_kind: record.record_kind,
    concept_id: record.concept_id, occurrence_id: record.occurrence_id,
    selected_revision_id: record.selected_revision_id, review_state: record.review_state,
    qualification: record.qualification, exception_state: record.exception_state,
    automation_outcome: record.automation_outcome, value: null, evidence_span_ids: [],
    later_revisions: [], inspection_required: true };
}
function detailBody(account, id, occurrence, start, selected, next) {
  return { schema: DETAIL_SCHEMA, ordinary_chronological_account_id: id,
    analysis_snapshot_id: account.analysis_snapshot_id, read_scope: clone(account.read_scope),
    occurrence_id: occurrence.occurrence_id, timing: clone(occurrence.timing),
    total_records: occurrence.records.length, start_ordinal: start,
    cursor: start === 0 ? null : detailCursor(id, occurrence.occurrence_id, start),
    records: clone(selected),
    next_cursor: next < occurrence.records.length
      ? detailCursor(id, occurrence.occurrence_id, next) : null };
}
function selectOrdinaryChronologicalOccurrencePage(account, occurrenceId, requestedCursor = null) {
  if (requestedCursor !== null && !DETAIL_CURSOR.test(requestedCursor || '')) fail();
  const id = accountId(account);
  const matches = occurrences(account).filter(row => row.occurrence_id === occurrenceId);
  if (matches.length !== 1) fail();
  const occurrence = matches[0];
  const start = ordinalForCursor(occurrence.records, requestedCursor,
    index => detailCursor(id, occurrenceId, index));
  const selected = [];
  let next = start;
  while (next < occurrence.records.length && selected.length < MAX_RECORDS) {
    const record = occurrence.records[next];
    const trial = detailBody(account, id, occurrence, start, [...selected, record], next + 1);
    if (byteLength(trial) > TARGET_BYTES && selected.length > 0) break;
    if (byteLength(trial) > MAX_BYTES) {
      if (selected.length > 0) break;
      selected.push(omittedRecord(record)); next += 1; break;
    }
    selected.push(record); next += 1;
  }
  const page = detailBody(account, id, occurrence, start, selected, next);
  if (occurrence.records.length > 0 && page.records.length === 0) fail();
  return page;
}

function assertOrdinaryChronologicalAccountPage(value) {
  if (byteLength(value) > MAX_BYTES || !value || typeof value !== 'object'
    || ![PAGE_SCHEMA, DETAIL_SCHEMA].includes(value.schema)
    || !ACCOUNT_ID.test(value.ordinary_chronological_account_id || '')
    || !SNAPSHOT_ID.test(value.analysis_snapshot_id || '') || !value.read_scope
    || typeof value.read_scope !== 'object' || Array.isArray(value.read_scope)
    || !Number.isSafeInteger(value.start_ordinal) || value.start_ordinal < 0
    || (value.cursor !== null && !(value.schema === PAGE_SCHEMA ? CURSOR : DETAIL_CURSOR)
      .test(value.cursor || ''))
    || (value.next_cursor !== null && !(value.schema === PAGE_SCHEMA ? CURSOR : DETAIL_CURSOR)
      .test(value.next_cursor || ''))
    || (value.cursor === null) !== (value.start_ordinal === 0)) fail();
  if (value.schema === PAGE_SCHEMA) {
    if (!exactKeys(value, ['schema', 'ordinary_chronological_account_id', 'scope_kind',
      'read_scope', 'transaction_id', 'analysis_snapshot_id', 'coverage', 'total_occurrences',
      'total_records', 'start_ordinal', 'cursor', 'occurrences', 'next_cursor'])
      || !['ANALYSIS_RUN', 'STORYLINE_RELEASE'].includes(value.scope_kind)
      || typeof value.transaction_id !== 'string' || !value.transaction_id
      || !validCoverage(value.coverage)
      || !Number.isSafeInteger(value.total_occurrences) || value.total_occurrences < 0
      || !Number.isSafeInteger(value.total_records) || value.total_records < 0
      || !Array.isArray(value.occurrences)
      || value.occurrences.some(row => !validSummary(row))
      || new Set(value.occurrences.map(row => row.occurrence_id)).size
        !== value.occurrences.length
      || value.start_ordinal + value.occurrences.length > value.total_occurrences
      || (value.next_cursor === null) !== (value.start_ordinal + value.occurrences.length
        === value.total_occurrences)) fail();
  } else if (!exactKeys(value, ['schema', 'ordinary_chronological_account_id',
    'analysis_snapshot_id', 'read_scope', 'occurrence_id', 'timing', 'total_records',
    'start_ordinal', 'cursor', 'records', 'next_cursor'])
    || !OCCURRENCE_ID.test(value.occurrence_id || '')
    || !Number.isSafeInteger(value.total_records) || value.total_records < 1
    || !Array.isArray(value.records) || value.records.length < 1
    || !validTiming(value.timing)
    || value.records.some(row => !validRecord(row, value.occurrence_id))
    || new Set(value.records.map(row => row.record_id)).size !== value.records.length
    || value.start_ordinal + value.records.length > value.total_records
    || (value.next_cursor === null) !== (value.start_ordinal + value.records.length
      === value.total_records)) fail();
  return clone(value);
}

module.exports = { assertOrdinaryChronologicalAccountPage,
  selectOrdinaryChronologicalAccountPage,
  selectOrdinaryChronologicalOccurrencePage };
