'use strict';

const React = require('react');
const { projectOrdinaryEventAccount }
  = require('../../lib/storylines/ordinary-event-account');
const { ProcessValue, ScopeEvidence } = require('./ReadScopeView.js');

const h = React.createElement;

function readableDate(timing) {
  if (timing.state !== 'EXACT_DATE') return timing.label;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(timing.label);
  if (!match) return timing.label;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric',
    timeZone: 'UTC' }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1,
    Number(match[3]))));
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

function RecordDetails({ record, readScope, evidence, setEvidence, evidenceLoader, styles }) {
  if (record.inspection_required) return h('p', { className: styles.accountNote },
    'This saved record is too large for this account panel. Open Inspection to read it.');
  const account = projectOrdinaryEventAccount(record.concept_id, record.value);
  return h('section', { className: styles.accountRecord },
    account.lead && h('p', { className: styles.accountLead }, account.lead),
    h(ProcessValue, { conceptId: record.concept_id, value: record.value, readableObjects: true }),
    record.later_revisions.length > 0 && h('details', { className: styles.accountDetails },
      h('summary', null, 'Later saved revisions'),
      h('p', null, 'These later proposals are preserved. They are not used as the account value.'),
      record.later_revisions.map(revision => h('div', { key: revision.revision_id },
        h(ProcessValue, { conceptId: record.concept_id,
          value: revision.proposed_value, readableObjects: true })))),
    h('details', { className: styles.accountDetails },
      h('summary', null, 'Exact sources (' + record.evidence_span_ids.length + ')'),
      record.evidence_span_ids.map(id => h(ScopeEvidence, { key: id, evidenceSpanId: id,
        readScope, value: evidence[id], setValue: value => setEvidence(id, value),
        evidenceLoader }))));
}

function ChronologicalOccurrence({ occurrence, detailLoader, evidenceLoader,
  readScope, onOpenInspection, styles }) {
  const [detail, setDetail] = React.useState(null);
  const [expanded, setExpanded] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [evidence, setEvidenceState] = React.useState({});
  const setEvidence = (id, value) => setEvidenceState(current => ({ ...current, [id]: value }));
  async function load(cursor = null) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const body = await detailLoader({ occurrenceId: occurrence.occurrence_id, cursor });
      const next = body.result;
      setExpanded(true);
      setDetail(current => current ? appendChronologicalOccurrencePage(current, next) : next);
    } catch {
      setError('Saved details could not be verified.');
    } finally { setBusy(false); }
  }
  const state = occurrence.qualifications.includes('UNQUALIFIED')
    ? 'Unqualified draft proposal'
    : occurrence.review_states.includes('ACCEPTED') ? 'Reviewed fact' : 'Saved proposal';
  return h('article', { className: styles.accountOccurrence,
    'data-occurrence-id': occurrence.occurrence_id },
  h('div', { className: styles.accountOccurrenceHeader },
    h('h3', null, occurrence.heading),
    h('span', { className: styles.accountState }, state)),
  occurrence.lead && h('p', { className: styles.accountLead }, occurrence.lead),
  occurrence.qualifiers.map(row => h('p', { className: styles.accountQualifier,
    key: row.field }, h('strong', null, row.field.replaceAll('_', ' ') + ': '), row.text)),
  occurrence.summary_requires_details && h('p', { className: styles.accountNote },
    'Material qualifications are available in the labelled details.'),
  occurrence.record_count > 1 && h('p', { className: styles.accountNote },
    occurrence.record_count + ' separate saved descriptions share this occurrence identity. '
      + 'Open the details to read each one.'),
  occurrence.later_revision_count > 0 && h('p', { className: styles.accountNote },
    occurrence.later_revision_count + ' later saved '
      + (occurrence.later_revision_count === 1 ? 'revision is' : 'revisions are')
      + ' preserved outside the displayed account value.'),
  detail === null
    ? h('button', { type: 'button', className: styles.accountDetailButton,
      disabled: busy, onClick: () => load(null) },
    busy ? 'Opening details…' : 'Show labelled details and sources')
    : h('details', { className: styles.accountDetails, open: expanded,
      onToggle: event => setExpanded(event.currentTarget.open) },
      h('summary', null, 'Labelled details and exact sources'),
      h('div', { className: styles.accountDetailPanel },
      detail.records.map(record => h(RecordDetails, { key: record.record_id, record,
        readScope, evidence, setEvidence, evidenceLoader, styles })),
      detail.next_cursor && h('button', { type: 'button', className: styles.accountDetailButton,
        disabled: busy, onClick: () => load(detail.next_cursor) },
      busy ? 'Opening more records…' : 'Load more records'))),
  error && h('p', { role: 'alert', className: styles.error }, error),
  detail?.records.some(record => record.inspection_required)
    && h('button', { type: 'button', className: styles.accountDetailButton,
      onClick: onOpenInspection }, 'Open Inspection') );
}

function ChronologicalDealAccount({ account, busy, error, onLoadMore,
  detailLoader, evidenceLoader, onOpenInspection, styles }) {
  if (!account || typeof detailLoader !== 'function' || typeof evidenceLoader !== 'function') {
    throw new Error('CHRONOLOGICAL_DEAL_ACCOUNT_INPUT_INVALID');
  }
  let priorDate = null;
  let uncertainStarted = false;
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
      h('p', null, 'These records have relative, incomplete or invalid stated timing. Their order below is saved source order, not a proven chronology.')));
    }
    events.push(h('div', { key: occurrence.occurrence_id },
      !exact && h('p', { className: styles.accountTiming }, occurrence.timing.label),
      h(ChronologicalOccurrence, { occurrence, detailLoader, evidenceLoader,
        readScope: account.read_scope, onOpenInspection, styles })));
  }
  const partialSource = account.coverage.source_scope?.state === 'PARTIAL'
    || account.coverage.source_scope?.whole_filing_complete === false
    || account.coverage.source_gaps_present;
  return h('main', { className: styles.account, 'data-testid': 'chronological-deal-account' },
    h('header', { className: styles.overviewHeader },
      h('p', { className: styles.overviewEyebrow }, 'Private lawyer workspace'),
      h('h1', null, 'Deal account'),
      h('p', { className: styles.releaseIdentity }, account.coverage.qualification
        === 'UNQUALIFIED_DRAFT' ? 'Unqualified saved draft' : 'Immutable reviewed release')),
    h('section', { className: styles.coverage, 'aria-label': 'Account scope' },
      h('strong', null, 'Account scope'),
      h('p', null, account.total_records + ' records across ' + account.total_occurrences
        + ' saved event occurrences.'),
      partialSource && h('p', null,
        'Source scope is partial. An unlisted event is not an absence finding.')),
    h('section', { className: styles.accountTimeline, 'aria-label': 'Chronological deal account' },
      events.length > 0 ? events : h('p', null, 'No saved event occurrence is available.')),
    account.next_cursor && h('button', { type: 'button', className: styles.loadButton,
      disabled: busy, onClick: onLoadMore },
    busy ? 'Loading more events…' : 'Load next events'),
    error && h('p', { className: styles.error, role: 'alert' }, error));
}

module.exports = { ChronologicalDealAccount, appendChronologicalOccurrencePage, readableDate };
