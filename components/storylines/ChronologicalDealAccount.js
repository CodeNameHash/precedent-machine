'use strict';

const React = require('react');
const { projectOrdinaryEventAccount }
  = require('../../lib/storylines/ordinary-event-account');
const { ProcessValue, ScopeEvidence } = require('./ReadScopeView.js');
const { ItemComments } = require('./ItemComments.js');

const h = React.createElement;

function readableDate(timing) {
  if (timing.state !== 'EXACT_DATE') return timing.label;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(timing.label);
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

async function loadFirstOccurrenceEvidence({ occurrence, detail = null, detailLoader,
  evidenceLoader, readScope }) {
  let loaded = detail;
  if (!loaded) loaded = (await detailLoader({ occurrenceId: occurrence.occurrence_id,
    cursor: null })).result;
  const evidenceSpanId = loaded.records.flatMap(record => record.evidence_span_ids)[0] || null;
  if (!evidenceSpanId) return { detail: loaded, evidenceSpanId: null, evidence: null,
    evidenceError: null };
  try {
    return { detail: loaded, evidenceSpanId,
      evidence: await evidenceLoader({ readScope, evidenceSpanId }), evidenceError: null };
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
  evidenceLoader, readScope }) {
  if (!detail?.next_cursor) throw new Error('ORDINARY_CHRONOLOGICAL_ACCOUNT_PAGE_INVALID');
  const page = (await detailLoader({ occurrenceId: occurrence.occurrence_id,
    cursor: detail.next_cursor })).result;
  const loaded = appendChronologicalOccurrencePage(detail, page);
  const evidenceSpanId = page.records.flatMap(record => record.evidence_span_ids)[0] || null;
  if (!evidenceSpanId) return { detail: loaded, evidenceSpanId: null, evidence: null,
    evidenceError: null };
  try {
    return { detail: loaded, evidenceSpanId,
      evidence: await evidenceLoader({ readScope, evidenceSpanId }), evidenceError: null };
  } catch (error) {
    return { detail: loaded, evidenceSpanId, evidence: null, evidenceError: error };
  }
}

function recordKind(record) {
  if (record.record_kind === 'LAWYER_AUTHORED_FACT') return 'Lawyer-authored fact';
  if (record.record_kind === 'REVIEWED_FACT') return 'Reviewed fact';
  return 'Machine proposal';
}

function RecordDetails({ record, ordinal, multiple, styles }) {
  if (record.inspection_required) return h('section', { className: styles.accountRecord },
    multiple && h('h4', null, `Record ${ordinal}`),
    h('p', { className: styles.accountNote },
      'This record is too large for the reading page. Open Inspection to read it.'));
  return h('section', { className: styles.accountRecord },
    multiple && h('h4', null, `Record ${ordinal}`),
    h('p', { className: styles.accountRecordKind }, recordKind(record)),
    h(ProcessValue, { conceptId: record.concept_id, value: record.value, readableObjects: true }),
    record.later_revisions.length > 0 && h('details', { className: styles.accountSubdetails },
      h('summary', null, `Later saved revisions (${record.later_revisions.length})`),
      h('p', null, 'These proposals are preserved but are not used for the row above.'),
      record.later_revisions.map(revision => h('div', { key: revision.revision_id },
        h(ProcessValue, { conceptId: record.concept_id,
          value: revision.proposed_value, readableObjects: true })))));
}

function RecordSources({ record, readScope, evidence, setEvidence, evidenceLoader, styles }) {
  if (record.inspection_required || record.evidence_span_ids.length === 0) return null;
  return h('section', { className: styles.accountSourceRecord },
    record.evidence_span_ids.map((id, index) => h('div', { className: styles.accountSource,
      key: id },
    record.evidence_span_ids.length > 1 && h('p', { className: styles.accountSourceLabel },
      `Source ${index + 1} of ${record.evidence_span_ids.length}`),
    h(ScopeEvidence, { evidenceSpanId: id, readScope, value: evidence[id],
      setValue: value => setEvidence(id, value), evidenceLoader }))));
}

function occurrenceState(occurrence, draft) {
  if (draft) return 'Machine draft';
  if (occurrence.review_states.includes('ACCEPTED')) return 'Reviewed fact';
  return 'Saved proposal';
}

function ChronologicalOccurrence({ occurrence, detailLoader, evidenceLoader,
  readScope, onOpenInspection, styles, draft, loadComments, saveComment }) {
  const [detail, setDetail] = React.useState(null);
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [sourceOpen, setSourceOpen] = React.useState(false);
  const [busyAction, setBusyAction] = React.useState(null);
  const [detailError, setDetailError] = React.useState('');
  const [sourceError, setSourceError] = React.useState('');
  const [sourceNotice, setSourceNotice] = React.useState('');
  const [failedEvidenceSpanId, setFailedEvidenceSpanId] = React.useState(null);
  const [evidence, setEvidenceState] = React.useState({});
  const setEvidence = (id, value) => setEvidenceState(current => ({ ...current, [id]: value }));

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
    const firstLoaded = detail?.records.flatMap(record => record.evidence_span_ids)
      .find(id => evidence[id]?.state === 'ready');
    setSourceOpen(true); setBusyAction('source'); setSourceError('');
    try {
      if (failedEvidenceSpanId) {
        const loaded = await retryOccurrenceEvidence({ evidenceSpanId: failedEvidenceSpanId,
          evidenceLoader, readScope });
        setEvidence(loaded.evidenceSpanId, { state: 'ready', evidence: loaded.evidence });
        setFailedEvidenceSpanId(null); setSourceNotice('');
        return;
      }
      if (firstLoaded) { setSourceNotice(''); return; }
      const loaded = await loadFirstOccurrenceEvidence({ occurrence, detail, detailLoader,
        evidenceLoader, readScope });
      setDetail(loaded.detail);
      if (loaded.evidenceError) {
        setFailedEvidenceSpanId(loaded.evidenceSpanId);
        setSourceError('The exact source could not be verified. Retry this row.');
      } else if (loaded.evidenceSpanId) {
        setEvidence(loaded.evidenceSpanId, { state: 'ready', evidence: loaded.evidence });
        setSourceNotice('');
      } else setSourceNotice(noSourceNotice({ hasReadyEvidence: false,
        nextCursor: loaded.detail.next_cursor }));
    } catch { setSourceError('The exact source could not be verified. Retry this row.'); }
    finally { setBusyAction(null); }
  }

  async function loadMoreRecords() {
    if (!detail?.next_cursor || busyAction) return;
    setBusyAction('more'); setDetailError(''); setSourceError('');
    setSourceNotice('');
    try {
      if (sourceOpen) {
        const hadReadyEvidence = detail.records.flatMap(record => record.evidence_span_ids)
          .some(id => evidence[id]?.state === 'ready');
        const loaded = await loadNextOccurrenceEvidencePage({ occurrence, detail, detailLoader,
          evidenceLoader, readScope });
        setDetail(loaded.detail);
        if (loaded.evidenceError) {
          setFailedEvidenceSpanId(loaded.evidenceSpanId);
          setSourceError('The exact source could not be verified. Retry this row.');
        } else if (loaded.evidence) {
          setEvidence(loaded.evidenceSpanId, { state: 'ready', evidence: loaded.evidence });
          setFailedEvidenceSpanId(null);
        } else setSourceNotice(noSourceNotice({ hasReadyEvidence: hadReadyEvidence,
          nextCursor: loaded.detail.next_cursor }));
      } else {
        const body = await detailLoader({ occurrenceId: occurrence.occurrence_id,
          cursor: detail.next_cursor });
        setDetail(appendChronologicalOccurrencePage(detail, body.result));
      }
    } catch {
      if (sourceOpen) setSourceError('More source records could not be verified. Retry this row.');
      else setDetailError('More saved records could not be verified. Retry this row.');
    }
    finally { setBusyAction(null); }
  }

  const suffix = occurrence.occurrence_id.split(':').at(-1);
  const detailsId = `occurrence-details-${suffix}`;
  const sourceId = `occurrence-source-${suffix}`;
  const detailNotes = [];
  if (occurrence.summary_requires_details) detailNotes.push('Some material fields appear only below.');
  if (occurrence.record_count > 1) detailNotes.push(
    `${occurrence.record_count} saved records share this event identity.`);
  if (occurrence.later_revision_count > 0) detailNotes.push(
    `${occurrence.later_revision_count} later saved ${occurrence.later_revision_count === 1
      ? 'revision is' : 'revisions are'} preserved below.`);

  return h('article', { className: styles.accountOccurrence,
    'data-occurrence-id': occurrence.occurrence_id },
  h('div', { className: styles.accountOccurrenceHeader },
    h('p', { className: styles.accountType }, occurrence.heading),
    h('span', { className: styles.accountState }, occurrenceState(occurrence, draft))),
  occurrence.lead && h('p', { className: styles.accountLead }, occurrence.lead),
  occurrence.qualifiers.length > 0 && h('dl', { className: styles.accountQualifiers },
    occurrence.qualifiers.flatMap(row => [
      h('dt', { key: `${row.field}:term` }, row.field.replaceAll('_', ' ')),
      h('dd', { key: `${row.field}:value` }, row.text)
    ])),
  occurrence.summary_requires_details && h('p', { className: styles.accountMaterialNotice },
    'Details required: material fields appear in the labelled record.'),
  h('div', { className: styles.accountActions },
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
  detailError && h('p', { role: 'alert', className: styles.accountInlineError }, detailError),
  detailsOpen && detail && h('section', { id: detailsId, className: styles.accountDetailPanel,
    'aria-label': 'Labelled event details' },
    detailNotes.map(note => h('p', { className: styles.accountNote, key: note }, note)),
    detail.records.map((record, index) => h(RecordDetails, { key: record.record_id, record,
      ordinal: index + 1, multiple: detail.total_records > 1, styles })),
    detail.next_cursor && h('button', { type: 'button', className: styles.accountDetailButton,
      disabled: Boolean(busyAction), onClick: loadMoreRecords },
    busyAction === 'more' ? 'Loading more records…' : 'Load more records')),
  sourceOpen && h('section', { id: sourceId, className: styles.accountSourcePanel,
    'aria-label': 'Exact source' },
    sourceError && h('p', { role: 'alert', className: styles.accountInlineError }, sourceError),
    sourceNotice && h('p', { className: styles.accountNote }, sourceNotice),
    detail?.records.map(record => h(RecordSources, { key: record.record_id, record,
      readScope, evidence, setEvidence, evidenceLoader, styles })),
    detail?.next_cursor && h('button', { type: 'button', className: styles.accountDetailButton,
      disabled: Boolean(busyAction), onClick: loadMoreRecords },
    busyAction === 'more' ? 'Loading more sources…' : 'Load more source records')),
  detail?.records.some(record => record.inspection_required)
    && (detailsOpen || sourceOpen) && h('button', { type: 'button', className: styles.accountDetailButton,
      onClick: onOpenInspection }, 'Open Inspection'));
}

function ChronologicalDealAccount({ account, busy, error, onLoadMore,
  detailLoader, evidenceLoader, onOpenInspection, styles, displayMetadata = null,
  loadComments = null, saveComment = null }) {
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
        loadComments, saveComment })));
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

module.exports = { ChronologicalDealAccount, appendChronologicalOccurrencePage, dealDisplay,
  loadFirstOccurrenceEvidence, loadNextOccurrenceEvidencePage, noSourceNotice, readableDate,
  retryOccurrenceEvidence };
