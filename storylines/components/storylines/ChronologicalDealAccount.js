'use strict';

const React = require('react');
const { ItemComments } = require('./ItemComments.js');
const { SourceEvidence } = require('./SourceEvidence.js');
const { loadOrdinarySourcePurposeDetails, projectOrdinarySourcePresentation }
  = require('../../lib/client/ordinary-source-presentation.js');

const h = React.createElement;

function readableDate(timing) {
  if (timing.state !== 'EXACT_DATE') return timing.label;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(timing.sort_key || timing.label);
  if (!match) return timing.label;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric',
    timeZone: 'UTC' }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1,
    Number(match[3]))));
}

function cleanDisplayText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function dealDisplay(metadata, fallback) {
  return { title: cleanDisplayText(metadata?.title) || fallback,
    sourceSelectionKey: cleanDisplayText(metadata?.sourceSelectionKey) };
}

function appendChronologicalOccurrencePage(current, page) {
  if (!current || !page || current.schema !== page.schema
    || current.schema !== 'storylines-ordinary-chronological-occurrence-page/1.0.0'
    || page.ordinary_chronological_account_id !== current.ordinary_chronological_account_id
    || page.analysis_snapshot_id !== current.analysis_snapshot_id
    || JSON.stringify(page.read_scope) !== JSON.stringify(current.read_scope)
    || page.occurrence_id !== current.occurrence_id
    || JSON.stringify(page.timing) !== JSON.stringify(current.timing)
    || page.total_records !== current.total_records || page.cursor !== current.next_cursor
    || page.start_ordinal !== current.records.length
    || page.records.some(row => current.records
      .some(existing => existing.record_id === row.record_id))) {
    throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  }
  return { ...page, start_ordinal: 0, cursor: null,
    records: [...current.records, ...page.records] };
}

async function mapWithConcurrency(values, limit, mapper) {
  const results = new Array(values.length);
  let next = 0;
  async function worker() {
    while (next < values.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return results;
}

function occurrenceEvidenceSpanIds(detail) {
  return [...new Set((detail?.records || []).flatMap(record => record.evidence_span_ids))];
}

function sourcePurposeRecordBinding(scopeKey, detail) {
  return JSON.stringify([scopeKey, detail.analysis_snapshot_id, detail.occurrence_id,
    detail.records.map(record => [record.record_id, record.record_kind,
      record.selected_revision_id, record.occurrence_id, record.evidence_span_ids])]);
}

function evidenceRequest(detail, occurrence, readScope, evidenceSpanId, sourceContext) {
  const base = { readScope, evidenceSpanId };
  if (!sourceContext) return base;
  const record = detail.records.find(row => row.evidence_span_ids.includes(evidenceSpanId));
  if (!record) throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_EVIDENCE_INVALID');
  return { ...base, sourceContext: true, analysisSnapshotId: detail.analysis_snapshot_id,
    occurrenceId: occurrence.occurrence_id, recordId: record.record_id };
}

async function loadAllOccurrenceEvidence({ occurrence, detail = null, detailLoader,
  evidenceLoader, readScope, existingEvidence = {}, sourceContext = false,
  onDetail = null, isCurrent = () => true }) {
  let loaded = detail;
  let detailError = null;
  if (!loaded) loaded = (await detailLoader({ occurrenceId: occurrence.occurrence_id,
    cursor: null })).result;
  if (!isCurrent()) return null;
  while (loaded.next_cursor) {
    try {
      const page = (await detailLoader({ occurrenceId: occurrence.occurrence_id,
        cursor: loaded.next_cursor })).result;
      if (!isCurrent()) return null;
      loaded = appendChronologicalOccurrencePage(loaded, page);
    } catch (error) {
      detailError = error;
      break;
    }
  }
  if (onDetail) onDetail(loaded);
  const pending = occurrenceEvidenceSpanIds(loaded)
    .filter(id => existingEvidence[id]?.state !== 'ready');
  const results = await mapWithConcurrency(pending, 4, async evidenceSpanId => {
    if (!isCurrent()) return { evidenceSpanId, evidence: null, obsolete: true };
    try {
      return { evidenceSpanId,
        evidence: await evidenceLoader(evidenceRequest(loaded, occurrence, readScope,
          evidenceSpanId, sourceContext)), error: null };
    } catch (error) { return { evidenceSpanId, evidence: null, error }; }
  });
  if (!isCurrent()) return null;
  return { detail: loaded,
    evidence: Object.fromEntries(results.filter(row => row.evidence)
      .map(row => [row.evidenceSpanId, row.evidence])),
    failedEvidenceSpanIds: results.filter(row => row.error).map(row => row.evidenceSpanId),
    detailError };
}

async function loadFirstOccurrenceEvidence({ occurrence, detail = null, detailLoader,
  evidenceLoader, readScope, sourceContext = false }) {
  let loaded = detail;
  if (!loaded) loaded = (await detailLoader({ occurrenceId: occurrence.occurrence_id,
    cursor: null })).result;
  const evidenceSpanId = loaded.records.flatMap(record => record.evidence_span_ids)[0] || null;
  if (!evidenceSpanId) return { detail: loaded, evidenceSpanId: null, evidence: null,
    evidenceError: null };
  try {
    return { detail: loaded, evidenceSpanId,
      evidence: await evidenceLoader(evidenceRequest(loaded, occurrence, readScope,
        evidenceSpanId, sourceContext)), evidenceError: null };
  } catch (error) {
    return { detail: loaded, evidenceSpanId, evidence: null, evidenceError: error };
  }
}

async function retryOccurrenceEvidence({ evidenceSpanId, evidenceLoader, readScope }) {
  if (!evidenceSpanId) throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_EVIDENCE_INVALID');
  return { evidenceSpanId, evidence: await evidenceLoader({ readScope, evidenceSpanId }) };
}

function noSourceNotice({ hasReadyEvidence, nextCursor }) {
  if (hasReadyEvidence) return nextCursor
    ? 'No source is attached to the newly loaded records. Load more source records.'
    : 'No source is attached to the newly loaded records.';
  return nextCursor
    ? 'No source is attached to these loaded records. Load more source records.'
    : 'No exact source is attached to this saved row.';
}

async function loadNextOccurrenceEvidencePage({ occurrence, detail, detailLoader,
  evidenceLoader, readScope, sourceContext = false }) {
  if (!detail?.next_cursor) throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  const page = (await detailLoader({ occurrenceId: occurrence.occurrence_id,
    cursor: detail.next_cursor })).result;
  const loaded = appendChronologicalOccurrencePage(detail, page);
  const evidenceSpanId = page.records.flatMap(record => record.evidence_span_ids)[0] || null;
  if (!evidenceSpanId) return { detail: loaded, evidenceSpanId: null, evidence: null,
    evidenceError: null };
  try {
    return { detail: loaded, evidenceSpanId,
      evidence: await evidenceLoader(evidenceRequest(loaded, occurrence, readScope,
        evidenceSpanId, sourceContext)), evidenceError: null };
  } catch (error) {
    return { detail: loaded, evidenceSpanId, evidence: null, evidenceError: error };
  }
}

function recordKind(record) {
  if (record.record_kind === 'LAWYER_AUTHORED_FACT') return 'Lawyer-authored fact';
  if (record.record_kind === 'REVIEWED_FACT') return 'Reviewed fact';
  return 'Machine proposal';
}

const INTERNAL_REFERENCE = /(?:analysis-run|analysis-snapshot|candidate|evidence-span|occurrence|revision|source-unit):[a-f0-9]{64}/;

function readableLabel(field) {
  const text = field.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function containsInternalReference(value) {
  if (typeof value === 'string') return INTERNAL_REFERENCE.test(value);
  if (Array.isArray(value)) return value.some(containsInternalReference);
  return value && typeof value === 'object'
    ? Object.values(value).some(containsInternalReference) : false;
}

function technicalField(field, value) {
  return /(?:^|_)(?:id|ids)$/.test(field) || containsInternalReference(value);
}

function semicolonParts(value) {
  return value.includes(';') ? value.match(/[^;]+;?/g)?.filter(part => part.trim()) : null;
}

function ReadableValue({ value, className }) {
  if (value == null || value === '') return h(React.Fragment, null, 'Not stated');
  if (typeof value === 'boolean') return h(React.Fragment, null, value ? 'Yes' : 'No');
  if (Array.isArray(value)) return value.length === 0 ? h(React.Fragment, null, 'Not stated')
    : h('ul', null, value.map((item, index) => h('li', { key: index },
      h(ReadableValue, { value: item }))));
  if (typeof value === 'object') return h('dl', { className },
    Object.entries(value).map(([field, item]) => h('div', { key: field },
      h('dt', null, readableLabel(field)), h('dd', null, h(ReadableValue, { value: item })))))
  const parts = semicolonParts(String(value));
  return parts && parts.length > 1
    ? h('ul', null, parts.map((part, index) => h('li', { key: index }, part)))
    : h(React.Fragment, null, value);
}

function ReadableRecordValue({ record, value = record.value, extraTechnical = {}, compact = false }) {
  const readable = {};
  const technical = { ...extraTechnical };
  for (const [field, item] of Object.entries(value || {})) {
    (technicalField(field, item) || (compact && (item === null || item === ''
      || (Array.isArray(item) && item.length === 0))) ? technical : readable)[field] = item;
  }
  const references = { record_id: record.record_id, occurrence_id: record.occurrence_id,
    selected_revision_id: record.selected_revision_id, evidence_span_ids: record.evidence_span_ids,
    concept_id: record.concept_id, review_state: record.review_state,
    qualification: record.qualification, exception_state: record.exception_state,
    automation_outcome: record.automation_outcome, ...technical };
  return h(React.Fragment, null,
    Object.keys(readable).length > 0
      ? h(ReadableValue, { value: readable, className: 'accountReadableValues' })
      : h('p', null, 'The readable value is not stated.'),
    h('details', null, h('summary', null, 'Technical references'),
      h(ReadableValue, { value: references, className: 'accountTechnicalReferences' })));
}

function RecordDetails({ record, ordinal, multiple, styles, compact = false }) {
  if (record.inspection_required) return h('section', { className: styles.accountRecord },
    multiple && h('h4', null, `Record ${ordinal}`),
    h('p', { className: styles.accountNote },
      'This record is too large for the reading page. Open Inspection to read it.'));
  return h('section', { className: styles.accountRecord },
    multiple && h('h4', null, `Record ${ordinal}`),
    !compact && h('p', { className: styles.accountRecordKind }, recordKind(record)),
    h(ReadableRecordValue, { record, compact }),
    record.later_revisions.length > 0 && h('details', { className: styles.accountSubdetails },
      h('summary', null, `Later saved revisions (${record.later_revisions.length})`),
      h('p', null, 'These proposals are preserved but are not used for the row above.'),
      record.later_revisions.map(revision => h('div', { key: revision.revision_id },
        h(ReadableRecordValue, { record, value: revision.proposed_value,
          extraTechnical: { revision_id: revision.revision_id,
            prior_revision_id: revision.prior_revision_id } })))));
}

function RecordSources({ detail, evidence, sourceDetails, styles }) {
  const rows = projectOrdinarySourcePresentation({ detail, evidence, sourceDetails });
  if (rows.length === 0) return null;
  return h('section', { className: styles.accountSourceRecord },
    rows.map(row => h('div', { className: styles.accountSource,
      key: row.evidence_span_id },
    h('p', { className: styles.accountSourceLabel }, row.label),
    row.field_purposes.length > 0 && h('p', { className: styles.accountNote },
      `Saved check used this for: ${row.field_purposes.join(', ')}`),
    evidence[row.evidence_span_id]?.state === 'ready' ? h(SourceEvidence, {
      evidence: evidence[row.evidence_span_id].evidence, styles })
      : h('p', { className: styles.accountNote },
        evidence[row.evidence_span_id]?.state === 'error'
          ? 'This source extract could not be verified.'
          : 'This source extract is opening.'))));
}

function readingContext(reading) {
  return [
    ['Relative time', reading?.relative_time],
    ['Topic', reading?.topic],
    ['Participants', reading?.participants]
  ].filter(([_label, value]) => value != null && (!Array.isArray(value) || value.length > 0));
}

function ReadingContext({ reading, styles }) {
  const context = readingContext(reading);
  if (context.length === 0) return null;
  return h('dl', { className: styles.accountQualifiers },
    context.flatMap(([label, value]) => [
      h('dt', { key: `${label}:term` }, label),
      h('dd', { key: `${label}:value` }, h(ReadableValue, { value }))
    ]));
}

function ReadingProjection({ reading, styles, embedded }) {
  if (!reading) return null;
  return h(React.Fragment, null,
    reading.bullets?.length > 0 && h('ul', { className: styles.accountQualifiers,
      'aria-label': 'Event points' }, reading.bullets.map((bullet, index) => h('li', {
      key: index }, bullet))),
    !embedded && reading.tags?.length > 0 && h('ul', { className: styles.readingTags,
      'aria-label': 'Event tags' }, reading.tags.map(tag => h('li', { key: tag }, tag))),
    !embedded && h(ReadingContext, { reading, styles }),
    reading.derived_values?.length > 0 && h('ul', { className: styles.accountQualifiers,
      'aria-label': 'Calculated figures' }, reading.derived_values.map((row, index) => h('li', {
      key: `${row.text}:${index}` }, h('span', { tabIndex: 0, title: row.explanation,
      'aria-label': `${row.text}. ${row.explanation}` }, 'Calculated: ', h('u', null, row.text))))));
}

function occurrenceState(occurrence, draft) {
  if (draft) return 'Machine draft';
  if (occurrence.review_states.includes('ACCEPTED')) return 'Reviewed fact';
  return 'Saved proposal';
}

function ConditionText({ text, styles }) {
  return String(text).split(/(\b(?:unless|only if|provided that|subject to)\b[^.;]*(?:[.;]|$))/ig)
    .filter(Boolean).map((part, index) => /^(?:unless|only if|provided that|subject to)\b/i.test(part)
      ? h('strong', { key: index, className: styles.readingCondition }, part) : part);
}

function relatedHistoryPreview(preview) {
  if (!preview || typeof preview.label !== 'string' || !preview.label.trim()
    || !Number.isSafeInteger(preview.group_count) || preview.group_count < 1
    || typeof preview.unresolved !== 'boolean') return null;
  const count = `${preview.group_count} saved event${preview.group_count === 1 ? '' : 's'}`;
  const warning = preview.unresolved ? ' Some items need review.' : '';
  const rows = Array.isArray(preview.rows) && preview.rows.every(row => row
    && typeof row.date === 'string' && row.date.trim()
    && typeof row.text === 'string' && row.text.trim()
    && typeof row.unresolved === 'boolean' && typeof row.unknown === 'boolean')
    ? preview.rows.slice(0, 3) : [];
  const rowText = rows.map(row => `${row.date}: ${row.unknown ? 'Section not confirmed: ' : ''}${
    row.unresolved ? 'Unconfirmed: ' : ''}${row.text}`)
    .join(' ');
  return { label: preview.label, count, warning, rows,
    accessible: `${preview.label}, ${count}.${warning}${rowText ? ` ${rowText}` : ''
    } Click to open and pin the full history sidebar.` };
}

const historyPreviewPlacement = new WeakMap();

function positionRelatedHistoryPreview(trigger) {
  const tooltip = trigger?.querySelector?.('[role="tooltip"]');
  const viewport = trigger?.ownerDocument?.documentElement?.clientWidth;
  if (!tooltip || !Number.isFinite(viewport) || viewport <= 0 || !trigger.style) return;
  trigger.style.removeProperty('--reading-history-shift');
  const bounds = tooltip.getBoundingClientRect();
  const margin = 16;
  const shift = bounds.left < margin ? margin - bounds.left
    : bounds.right > viewport - margin ? viewport - margin - bounds.right : 0;
  if (shift) trigger.style.setProperty('--reading-history-shift', `${shift}px`);
}

function activateRelatedHistoryPreview(trigger, mode) {
  if (!trigger || !['hover', 'focus'].includes(mode)) return;
  trigger.removeAttribute('data-history-dismissed');
  let state = historyPreviewPlacement.get(trigger);
  if (!state) {
    const view = trigger.ownerDocument?.defaultView;
    const reposition = () => positionRelatedHistoryPreview(trigger);
    const observer = typeof view?.ResizeObserver === 'function'
      ? new view.ResizeObserver(reposition) : null;
    observer?.observe(trigger.querySelector?.('[role="tooltip"]'));
    view?.addEventListener?.('resize', reposition);
    state = { focus: false, hover: false, observer, reposition, view };
    historyPreviewPlacement.set(trigger, state);
  }
  state[mode] = true;
  positionRelatedHistoryPreview(trigger);
}

function deactivateRelatedHistoryPreview(trigger, mode = null) {
  const state = historyPreviewPlacement.get(trigger);
  if (!state) return;
  if (mode) state[mode] = false;
  else { state.hover = false; state.focus = false; }
  if (state.hover || state.focus) return;
  state.observer?.disconnect();
  state.view?.removeEventListener?.('resize', state.reposition);
  historyPreviewPlacement.delete(trigger);
}

function ReadingTokens({ tokens, styles, onToken, previewForToken, previewIdPrefix,
  onPreviewToken }) {
  return tokens.map((token, index) => ['CATEGORY', 'PARTY', 'VALUE'].includes(token.kind)
    ? (() => {
      const preview = onToken && previewForToken
        ? relatedHistoryPreview(previewForToken(token)) : null;
      const previewId = preview && previewIdPrefix
        ? `${previewIdPrefix}-${index}-related-history` : null;
      const action = `${token.kind === 'VALUE' ? 'Show proposals' : 'Filter events'}: ${token.text}`;
      return h(onToken ? 'button' : 'span', { key: index,
        className: `${token.kind === 'CATEGORY' ? styles.readingCategoryPill
          : styles.readingPill}${preview ? ` ${styles.readingHistoryTrigger}` : ''}`,
        title: token.title || undefined,
        ...(onToken ? { type: 'button', onClick: preview ? event => {
          deactivateRelatedHistoryPreview(event.currentTarget);
          onToken(token);
        } : () => onToken(token),
          onMouseEnter: preview && onPreviewToken ? event => {
            activateRelatedHistoryPreview(event.currentTarget, 'hover');
            onPreviewToken(token);
          } : undefined,
          onMouseLeave: preview ? event => {
            deactivateRelatedHistoryPreview(event.currentTarget, 'hover');
            event.currentTarget.removeAttribute('data-history-dismissed');
          } : undefined,
          onFocus: preview && onPreviewToken ? event => {
            activateRelatedHistoryPreview(event.currentTarget, 'focus');
            onPreviewToken(token);
          } : undefined,
          onBlur: preview ? event => deactivateRelatedHistoryPreview(
            event.currentTarget, 'focus') : undefined,
          onKeyDown: preview ? event => {
            if (event.key === 'Escape') {
              event.currentTarget.setAttribute('data-history-dismissed', 'true');
              event.currentTarget.blur();
            }
          } : undefined,
          'aria-describedby': previewId || undefined,
          'aria-label': preview ? `${action}. ${preview.accessible}` : action } : {}) },
      token.text, preview && h('span', { id: previewId || undefined, role: 'tooltip',
        className: styles.readingHistoryPreview },
      h('strong', null, `${preview.label} · ${preview.count}`),
      preview.rows.length > 0 ? preview.rows.map((row, ordinal) => h('span', {
        key: ordinal, className: styles.readingHistoryRow }, h('time', null, row.date), ' ',
      row.unknown && 'Section not confirmed: ', row.unresolved && 'Unconfirmed: ', row.text))
        : h('span', null, 'Move here to load the saved history.'),
      preview.warning && h('span', null, preview.warning.trim())));
    })()
    : token.kind === 'TEXT' ? h('em', { key: index }, token.text)
      : h('span', { key: index }, h(ConditionText, { text: token.text, styles })));
}

function proposalComponentLabels(proposal) {
  if (!proposal) return [];
  if (proposal.components?.length > 0) return proposal.components.map(component => ({
    text: component.display,
    contingent: Boolean(component.contingent)
  }));
  return [];
}

function CompactReading({ reading, styles, onToken, onOpenDetails, previewForToken,
  previewIdPrefix, onPreviewToken }) {
  if (!reading?.compact) return h(React.Fragment, null,
    reading?.lead && h('p', { className: styles.accountLead }, reading.lead),
    h(ReadingProjection, { reading, styles, embedded: true }));
  const comparison = reading.compact.comparison && h('div', { className: styles.meetingComparison },
    h('strong', null, reading.compact.comparison.subject),
    h('div', null, h('span', { className: styles.comparisonLabel }, 'Against'),
      h('ul', null, reading.compact.comparison.points.map((point, index) => h('li', { key: index }, point)))));
  const hiddenDetails = Boolean(onOpenDetails
    && reading.compact.sections.some(section => section.kind === 'DETAILS'));
  const omittedDetails = Boolean((onOpenDetails || reading.compact.details_only_in_panel)
    && reading.compact.sections.some(section => section.kind === 'DETAILS'));
  const proposal = reading.compact.proposal;
  const summaryTokenText = reading.compact.sections.filter(section => section.kind === 'SUMMARY')
    .flatMap(section => section.tokens || []).map(token => token.text);
  const proposalComponents = proposalComponentLabels(proposal)
    .filter(component => !summaryTokenText.includes(component.text));
  const recognisedConsideration = proposal && (proposal.per_share || proposal.aggregate
    || proposal.components?.length > 0);
  const statedConsideration = !recognisedConsideration && proposal?.stated_terms;
  const summaryRepresentsConsideration = statedConsideration && reading.compact.sections
    .filter(section => section.kind === 'SUMMARY').some(section => section.tokens
      ?.some(token => token.text === statedConsideration));
  const fallbackConsideration = omittedDetails && statedConsideration && !summaryRepresentsConsideration
    ? reading.compact.sections.filter(section => section.kind === 'DETAILS')
      .flatMap(section => section.items || [])
      .find(item => item === statedConsideration || item === `Consideration: ${statedConsideration}`)
      || `Consideration: ${statedConsideration}` : null;
  const sections = reading.compact.sections.filter(section => !(section.kind === 'DETAILS'
    && (reading.compact.details_only_in_panel || onOpenDetails))
    && !(comparison && section.kind === 'SUMMARY')).map((section, index) => h('div', {
      key: index, className: styles.compactSummary },
    section.tokens?.length > 0 && h('p', null, h(ReadingTokens, {
      tokens: section.tokens.filter(token => token.kind !== 'CATEGORY'
        || !['Governance action', 'Governance decision', 'Material event', 'Adviser report',
          'Process event'].includes(token.text)), styles, onToken, previewForToken,
      previewIdPrefix: `${previewIdPrefix || 'reading'}-${index}`, onPreviewToken })),
    section.items?.length > 0 && h('ul', { className: styles.accountQualifiers },
      section.items.map((item, ordinal) => h('li', { key: ordinal },
        h(ConditionText, { text: item, styles }))))));
  return h(React.Fragment, null, comparison, sections,
    proposalComponents.length > 0 && h('div', { className: styles.proposalComponents,
      role: 'group', 'aria-label': 'Consideration components' }, proposalComponents.map((component, index) =>
      h(onToken ? 'button' : 'span', { key: `${component.text}:${index}`,
        ...(onToken ? { type: 'button', onClick: () => onToken({ kind: 'VALUE', text: component.text }),
          'aria-label': `Show proposals: ${component.text}` } : {}) }, component.text,
        component.contingent && h('strong', null, ' · contingent')))),
    fallbackConsideration && h('p', { className: styles.compactSummary }, fallbackConsideration),
    hiddenDetails && h('button', { type: 'button', className: styles.compactMore,
      onClick: onOpenDetails }, reading.compact.proposal
      ? 'Full proposal terms in Details' : 'More in Details'));
}

function ChronologicalOccurrence({ occurrence, detailLoader, evidenceLoader,
  readScope, onOpenInspection, styles, draft, loadComments, saveComment, embedded = false,
  compact = false, summaryContent, controlledPanel, includeAnchor = true,
  sourceContext = false, sourcePurposeLoader = null, sourcePurposeScopeKey = null }) {
  const [bodyOpen, setBodyOpen] = React.useState(true);
  const [detail, setDetail] = React.useState(null);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [sourceOpen, setSourceOpen] = React.useState(false);
  const [busyAction, setBusyAction] = React.useState(null);
  const [detailError, setDetailError] = React.useState('');
  const [sourceError, setSourceError] = React.useState('');
  const [sourceNotice, setSourceNotice] = React.useState('');
  const [evidence, setEvidenceState] = React.useState({});
  const [sourceDetails, setSourceDetails] = React.useState(new Map());
  const [sourceDetailsBinding, setSourceDetailsBinding] = React.useState(null);
  const sourcePurposeCacheRef = React.useRef(new Map());
  const sourcePurposeGeneration = React.useRef(0);
  const sourcePurposeBinding = React.useRef(null);
  const sourcePurposeMounted = React.useRef(false);
  const sourceOperation = React.useRef(0);
  const currentSourceScope = React.useRef(null);
  currentSourceScope.current = { loader: sourcePurposeLoader, scopeKey: sourcePurposeScopeKey,
    occurrenceId: occurrence.occurrence_id };

  React.useEffect(() => {
    sourcePurposeMounted.current = true;
    sourcePurposeGeneration.current += 1;
    sourceOperation.current += 1;
    sourcePurposeBinding.current = null;
    sourcePurposeCacheRef.current = new Map();
    setDetail(null);
    setDetailsOpen(false);
    setSourceOpen(false);
    setBusyAction(null);
    setDetailError('');
    setSourceError('');
    setSourceNotice('');
    setEvidenceState({});
    setSourceDetails(new Map());
    setSourceDetailsBinding(null);
    return () => {
      sourcePurposeMounted.current = false;
      sourcePurposeGeneration.current += 1;
      sourcePurposeBinding.current = null;
    };
  }, [sourcePurposeLoader, sourcePurposeScopeKey, occurrence.occurrence_id]);

  function startSourceOperation() {
    return { token: ++sourceOperation.current,
      generation: sourcePurposeGeneration.current,
      loader: sourcePurposeLoader, scopeKey: sourcePurposeScopeKey,
      occurrenceId: occurrence.occurrence_id };
  }

  function sourceOperationIsCurrent(operation) {
    const scope = currentSourceScope.current;
    return sourcePurposeMounted.current
      && sourceOperation.current === operation.token
      && sourcePurposeGeneration.current === operation.generation
      && scope.loader === operation.loader && scope.scopeKey === operation.scopeKey
      && scope.occurrenceId === operation.occurrenceId;
  }

  function loadSourcePurpose(loadedDetail, operation) {
    if (typeof sourcePurposeLoader !== 'function' || !sourceOperationIsCurrent(operation)) return;
    const generation = sourcePurposeGeneration.current;
    const binding = sourcePurposeRecordBinding(sourcePurposeScopeKey, loadedDetail);
    if (sourcePurposeBinding.current !== binding) {
      setSourceDetails(new Map());
      setSourceDetailsBinding(null);
    }
    sourcePurposeBinding.current = binding;
    void loadOrdinarySourcePurposeDetails({ detail: loadedDetail,
      issueDetailLoader: sourcePurposeLoader, cache: sourcePurposeCacheRef.current })
      .catch(() => new Map()).then(next => {
        if (sourceOperationIsCurrent(operation)
          && sourcePurposeMounted.current && sourcePurposeGeneration.current === generation
          && sourcePurposeBinding.current === binding) {
          setSourceDetails(next);
          setSourceDetailsBinding(binding);
        }
      });
  }

  async function openDetails() {
    if (detailsOpen) { setDetailsOpen(false); return; }
    if (detail) { setDetailsOpen(true); return; }
    if (busyAction) return;
    setBusyAction('details'); setDetailError('');
    try {
      const body = await detailLoader({ occurrenceId: occurrence.occurrence_id, cursor: null });
      setDetail(body.result); setDetailsOpen(true);
    } catch { setDetailError('Details could not be verified. Retry this row.'); }
    finally { setBusyAction(null); }
  }

  async function openSource() {
    if (sourceOpen && !sourceError) { setSourceOpen(false); return; }
    if (busyAction) return;
    const operation = startSourceOperation();
    setSourceOpen(true); setBusyAction('source'); setSourceError('');
    try {
      const loaded = await loadAllOccurrenceEvidence({ occurrence, detail, detailLoader,
        evidenceLoader, readScope, existingEvidence: evidence, sourceContext,
        onDetail: value => loadSourcePurpose(value, operation),
        isCurrent: () => sourceOperationIsCurrent(operation) });
      if (!loaded || !sourceOperationIsCurrent(operation)) return;
      setDetail(loaded.detail);
      setEvidenceState(current => ({ ...current,
        ...Object.fromEntries(Object.entries(loaded.evidence)
          .map(([id, value]) => [id, { state: 'ready', evidence: value }])),
        ...Object.fromEntries(loaded.failedEvidenceSpanIds
          .map(id => [id, { state: 'error' }])) }));
      if (loaded.detailError) {
        setSourceError('More source records could not be verified. Retry this row.');
      } else if (loaded.failedEvidenceSpanIds.length > 0) {
        setSourceError(`${loaded.failedEvidenceSpanIds.length} source ${
          loaded.failedEvidenceSpanIds.length === 1 ? 'extract could' : 'extracts could'} not be verified. Retry source.`);
      } else {
        setSourceNotice(occurrenceEvidenceSpanIds(loaded.detail).length === 0
          ? noSourceNotice({ hasReadyEvidence: false, nextCursor: loaded.detail.next_cursor }) : '');
      }
    } catch {
      if (sourceOperationIsCurrent(operation)) {
        setSourceError('The exact source could not be verified. Retry this row.');
      }
    } finally {
      if (sourceOperationIsCurrent(operation)) setBusyAction(null);
    }
  }

  async function loadMoreRecords() {
    if (!detail?.next_cursor || busyAction) return;
    setBusyAction('more'); setDetailError(''); setSourceError('');
    setSourceNotice('');
    const operation = sourceOpen ? startSourceOperation() : null;
    try {
      if (sourceOpen) {
        const loaded = await loadAllOccurrenceEvidence({ occurrence, detail, detailLoader,
          evidenceLoader, readScope, existingEvidence: evidence, sourceContext,
          onDetail: value => loadSourcePurpose(value, operation),
          isCurrent: () => sourceOperationIsCurrent(operation) });
        if (!loaded || !sourceOperationIsCurrent(operation)) return;
        setDetail(loaded.detail);
        setEvidenceState(current => ({ ...current,
          ...Object.fromEntries(Object.entries(loaded.evidence)
            .map(([id, value]) => [id, { state: 'ready', evidence: value }])),
          ...Object.fromEntries(loaded.failedEvidenceSpanIds
            .map(id => [id, { state: 'error' }])) }));
        if (loaded.detailError) {
          setSourceError('More source records could not be verified. Retry this row.');
        } else if (loaded.failedEvidenceSpanIds.length > 0) {
          setSourceError('Some source extracts could not be verified. Retry source.');
        } else if (occurrenceEvidenceSpanIds(loaded.detail).length === 0) {
          setSourceNotice(noSourceNotice({ hasReadyEvidence: false,
            nextCursor: loaded.detail.next_cursor }));
        }
      } else {
        const body = await detailLoader({ occurrenceId: occurrence.occurrence_id,
          cursor: detail.next_cursor });
        setDetail(appendChronologicalOccurrencePage(detail, body.result));
      }
    } catch {
      if (sourceOpen) {
        if (sourceOperationIsCurrent(operation)) {
          setSourceError('More source records could not be verified. Retry this row.');
        }
      } else setDetailError('More saved records could not be verified. Retry this row.');
    }
    finally {
      if (!sourceOpen || sourceOperationIsCurrent(operation)) setBusyAction(null);
    }
  }

  React.useEffect(() => {
    if (controlledPanel === undefined || busyAction) return;
    if (controlledPanel === 'details' && !detail && !detailError) void openDetails();
    if (controlledPanel === 'source' && !sourceOpen && !sourceError) void openSource();
  }, [controlledPanel, busyAction, detail, sourceOpen, detailError, sourceError]); // eslint-disable-line react-hooks/exhaustive-deps

  const suffix = occurrence.occurrence_id.split(':').at(-1);
  const bodyId = `occurrence-body-${suffix}`;
  const detailsId = `occurrence-details-${suffix}`;
  const sourceId = `occurrence-source-${suffix}`;
  const detailNotes = [];
  if (occurrence.summary_requires_details) detailNotes.push('Some material fields appear only below.');
  if (occurrence.record_count > 1) detailNotes.push(
    `${occurrence.record_count} saved records share this event identity.`);
  if (occurrence.later_revision_count > 0) detailNotes.push(
    `${occurrence.later_revision_count} later saved ${occurrence.later_revision_count === 1
      ? 'revision is' : 'revisions are'} preserved below.`);
  const readingBullets = new Set(occurrence.reading?.bullets || []);
  const visibleQualifiers = occurrence.qualifiers.filter(row => !readingBullets.has(row.text));
  const visibleSourceDetails = detail && sourceDetailsBinding
    === sourcePurposeRecordBinding(sourcePurposeScopeKey, detail) ? sourceDetails : new Map();

  return h('article', { className: styles.accountOccurrence,
    id: includeAnchor ? occurrence.occurrence_id : undefined,
    'data-occurrence-id': occurrence.occurrence_id, 'data-embedded': embedded || undefined },
  !compact && h('div', { className: styles.accountOccurrenceHeader },
    h('p', { className: styles.accountType }, occurrence.reading?.heading || occurrence.heading),
    h('span', { className: styles.accountState }, occurrenceState(occurrence, draft)),
    h('button', { type: 'button', className: styles.accountTextButton,
      'aria-expanded': bodyOpen, 'aria-controls': bodyId,
      'aria-label': bodyOpen ? 'Collapse event' : 'Expand event',
      onClick: () => setBodyOpen(open => !open) }, bodyOpen ? 'Collapse' : 'Expand')),
  h('section', { id: bodyId, hidden: !bodyOpen, 'aria-label': 'Event body' },
    occurrence.has_review_issue && h('p', { className: styles.accountMaterialNotice },
      'This proposal has an unresolved issue. Do not treat it as confirmed. ',
      onOpenInspection && h('button', { type: 'button', className: styles.accountTextButton,
        onClick: onOpenInspection }, 'See Inspection')),
    compact && (summaryContent !== undefined ? summaryContent
      : h(CompactReading, { reading: occurrence.reading, styles })),
    compact && summaryContent !== null && occurrence.reading?.compact && h(ReadingProjection, {
      reading: { derived_values: occurrence.reading.derived_values }, styles, embedded: true }),
    !compact && (occurrence.reading?.lead || occurrence.lead)
      && h('p', { className: styles.accountLead }, occurrence.reading?.lead || occurrence.lead),
    !compact && h(ReadingProjection, { reading: occurrence.reading, styles, embedded }),
    !compact && visibleQualifiers.length > 0 && h('dl', { className: styles.accountQualifiers },
      visibleQualifiers.flatMap(row => [
        h('dt', { key: `${row.field}:term` }, readableLabel(row.field)),
        h('dd', { key: `${row.field}:value` }, row.text)
      ])),
    !compact && occurrence.summary_requires_details && h('p', { className: styles.accountMaterialNotice },
      'Details required: material fields appear in the labelled record.'),
    controlledPanel === undefined && h('div', { className: styles.accountActions },
      h('button', { type: 'button', className: styles.accountTextButton,
        'aria-expanded': detailsOpen, 'aria-controls': detailsId,
        'aria-label': 'Show labelled details',
        disabled: Boolean(busyAction), onClick: openDetails },
      busyAction === 'details' ? 'Opening details…' : detailError ? 'Retry details' : 'Details'),
      h('button', { type: 'button', className: styles.accountTextButton,
        'aria-expanded': sourceOpen, 'aria-controls': sourceId,
        disabled: Boolean(busyAction), onClick: openSource },
      busyAction === 'source' ? 'Opening source…' : sourceError ? 'Retry source'
        : `Source${occurrence.evidence_count > 1 ? ` (${occurrence.evidence_count})` : ''}`),
    loadComments && saveComment && h(ItemComments, { occurrenceId: occurrence.occurrence_id,
      loadComments, saveComment, styles })),
    controlledPanel !== undefined && loadComments && saveComment && h(ItemComments, {
      occurrenceId: occurrence.occurrence_id, loadComments, saveComment, styles,
      hideButton: true, controlledOpen: controlledPanel === 'comments' }),
    controlledPanel && busyAction && h('p', { role: 'status', className: styles.accountNote },
      `Loading ${controlledPanel}…`),
    detailError && h('p', { role: 'alert', className: styles.accountInlineError }, detailError),
    controlledPanel === 'details' && detailError && h('button', { type: 'button',
      className: styles.accountTextButton, onClick: openDetails }, 'Retry details'),
    (controlledPanel === undefined ? detailsOpen : controlledPanel === 'details') && detail && h('section', { id: detailsId, className: styles.accountDetailPanel,
      'aria-label': 'Labelled event details' },
      compact && h('p', { className: styles.accountNote },
        [occurrenceState(occurrence, draft), occurrence.heading,
          ...(occurrence.reading?.tags || [])].join(' · ')),
      detailNotes.map(note => h('p', { className: styles.accountNote, key: note }, note)),
      embedded && !compact && h(ReadingContext, { reading: occurrence.reading, styles }),
      occurrence.qualifiers.length > 0 && h('details', { className: styles.accountSubdetails },
        h('summary', null, 'Original qualifiers'),
        h('dl', { className: styles.accountQualifiers }, occurrence.qualifiers.flatMap(row => [
          h('dt', { key: `${row.field}:term` }, readableLabel(row.field)),
          h('dd', { key: `${row.field}:value` }, row.text)
        ]))),
      detail.records.map((record, index) => h(RecordDetails, { key: record.record_id, record,
        ordinal: index + 1, multiple: detail.total_records > 1, styles, compact })),
      detail.next_cursor && h('button', { type: 'button', className: styles.accountDetailButton,
        disabled: Boolean(busyAction), onClick: loadMoreRecords },
      busyAction === 'more' ? 'Loading more records…' : 'Load more records')),
    (controlledPanel === undefined ? sourceOpen : controlledPanel === 'source') && h('section', { id: sourceId, className: styles.accountSourcePanel,
      'aria-label': 'Exact source' },
      sourceError && h('p', { role: 'alert', className: styles.accountInlineError }, sourceError),
      controlledPanel === 'source' && sourceError && h('button', { type: 'button',
        className: styles.accountTextButton, onClick: openSource }, 'Retry source'),
      sourceNotice && h('p', { className: styles.accountNote }, sourceNotice),
      detail && h(RecordSources, { detail, evidence, sourceDetails: visibleSourceDetails, styles })),
    detail?.records.some(record => record.inspection_required)
      && (detailsOpen || sourceOpen) && h('button', { type: 'button', className: styles.accountDetailButton,
        onClick: onOpenInspection }, 'Open Inspection')));
}

function ChronologicalDealAccount({ account, busy, error, onLoadMore,
  detailLoader, evidenceLoader, onOpenInspection, styles, displayMetadata = null,
  loadComments = null, saveComment = null, sourcePurposeLoader = null,
  sourcePurposeScopeKey = null }) {
  if (!account || typeof detailLoader !== 'function' || typeof evidenceLoader !== 'function') {
    throw new Error('CHRONOLOGICAL_DEAL_ACCOUNT_INPUT_INVALID');
  }
  let priorDate = null;
  let uncertainStarted = false;
  const draft = account.coverage.qualification === 'UNQUALIFIED_DRAFT';
  const events = [];
  for (const occurrence of account.occurrences) {
    const exact = occurrence.timing.state === 'EXACT_DATE';
    if (exact && occurrence.timing.sort_key !== priorDate) {
      priorDate = occurrence.timing.sort_key;
      events.push(h('h2', { className: styles.accountDate,
        key: 'date:' + occurrence.timing.sort_key }, readableDate(occurrence.timing)));
    }
    if (!exact && !uncertainStarted) {
      uncertainStarted = true;
      events.push(h('section', { className: styles.accountUncertainHeader,
        key: 'uncertain-heading' },
      h('h2', null, 'Timing not placed'),
      h('p', null, 'These rows have relative or unstated timing. They remain in saved source order.')));
    }
    events.push(h('div', { className: styles.accountEvent, key: occurrence.occurrence_id },
      !exact && h('p', { className: styles.accountTiming }, occurrence.timing.label),
      h(ChronologicalOccurrence, { occurrence, detailLoader, evidenceLoader,
        readScope: account.read_scope, onOpenInspection, styles, draft,
        loadComments, saveComment, sourcePurposeLoader, sourcePurposeScopeKey })));
  }
  const partialSource = account.coverage.source_scope?.state === 'PARTIAL'
    || account.coverage.source_scope?.whole_filing_complete === false
    || account.coverage.source_gaps_present || account.coverage.status !== 'COMPLETE';
  const identity = dealDisplay(displayMetadata, 'Deal account');
  return h('main', { className: styles.account, 'data-testid': 'chronological-deal-account' },
    h('header', { className: styles.overviewHeader },
      h('p', { className: styles.overviewEyebrow }, 'Deal Storylines'),
      h('h1', null, identity.title),
      h('p', { className: styles.releaseIdentity }, draft
        ? 'Unqualified saved draft' : 'Immutable reviewed release')),
    h('section', { className: styles.readingStatus, 'aria-label': 'Account status and scope' },
      h('p', null, draft
        ? 'This account contains machine-proposed events. They have not been accepted as facts.'
        : 'This saved release contains accepted facts.'),
      h('p', null, partialSource
        ? 'Source coverage is partial. A missing row does not prove that an event did not occur.'
        : 'All source units in this saved scope were processed.'),
      h('p', { className: styles.readingCount },
        `${account.total_occurrences} events · ${account.total_records} saved records`)),
    h('section', { className: styles.accountTimeline, 'aria-label': 'Chronological deal account' },
      events.length > 0 ? events : h('p', null, 'No saved event is available.')),
    account.next_cursor && h('div', { className: styles.accountPageEnd },
      h('p', null, `Showing ${account.occurrences.length} of ${account.total_occurrences} events.`),
      h('button', { type: 'button', className: styles.loadButton,
        disabled: busy, onClick: onLoadMore },
      busy ? 'Loading more events…' : 'Load next events')),
    error && h('p', { className: styles.error, role: 'alert' }, error));
}

module.exports = { ChronologicalDealAccount, ChronologicalOccurrence, ReadingTokens, CompactReading, ReadingProjection,
  appendChronologicalOccurrencePage, dealDisplay, loadAllOccurrenceEvidence,
  loadFirstOccurrenceEvidence, loadNextOccurrenceEvidencePage, noSourceNotice, readableDate,
  retryOccurrenceEvidence, positionRelatedHistoryPreview, activateRelatedHistoryPreview,
  deactivateRelatedHistoryPreview };
