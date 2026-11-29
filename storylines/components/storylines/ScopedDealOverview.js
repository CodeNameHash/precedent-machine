'use strict';

const React = require('react');
const { projectOrdinaryEventAccount }
  = require('../../lib/storylines/ordinary-event-account');
const { projectScopedDealOverview }
  = require('../../lib/storylines/scoped-deal-overview');
const { ProcessValue, ScopeEvidence, fieldLabel, processConceptTitle,
  includedRecordIdSet }
  = require('./ReadScopeView.js');
const { dealDisplay } = require('./ChronologicalDealAccount.js');
const { NegativeDisclosurePanel } = require('./NegativeDisclosurePanel.js');
const { ScopedDealNarrative } = require('./ScopedDealNarrative.js');
const styles = require('./ScopedSaleProcessView.module.css');

const h = React.createElement;

function coverageMessage(coverage) {
  const partial = coverage.execution_state === 'PARTIAL'
    || coverage.human_review_state === 'PARTIAL'
    || coverage.confirmed_concepts.some(row => row.coverage_state === 'PARTIAL')
    || coverage.source_gaps_present || coverage.failed_source_units_present;
  if (partial) return 'This reviewed release records partial coverage. An unlisted fact is not an absence finding.';
  const complete = coverage.execution_state === 'COMPLETE' && coverage.confirmed_concepts.length > 0
    && coverage.confirmed_concepts.every(row => row.coverage_state === 'COMPLETE')
    && [null, 'COMPLETE'].includes(coverage.human_review_state)
    && !coverage.source_gaps_present && !coverage.failed_source_units_present;
  return complete
    ? 'This release records complete coverage for its confirmed process concepts.'
    : 'This release does not record complete coverage. An unlisted fact is not an absence finding.';
}

function ReadableFact({ fact }) {
  const account = projectOrdinaryEventAccount(fact.concept_id, fact.value);
  const rows = account.supported
    ? [...account.summary, ...account.qualifiers]
    : [];
  return h(React.Fragment, null,
    account.supported && account.lead && h('p', { className: styles.overviewLead }, account.lead),
    account.supported && rows.length > 0 && h('dl', { className: styles.overviewValues },
      rows.flatMap(row => [
        h('dt', { key: `${row.field}:term` }, fieldLabel(row.field)),
        h('dd', { key: `${row.field}:value` }, row.text)
      ])),
    !account.supported && h(ProcessValue, { value: fact.value, readableObjects: true }),
    account.supported && h('details', { className: styles.overviewDetails },
      h('summary', null, 'Details'),
      h(ProcessValue, { value: fact.value, readableObjects: true })));
}

function FactSource({ fact, readScope, evidence, setEvidenceValue, evidenceLoader }) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  async function toggle() {
    if (open && !error) { setOpen(false); return; }
    const first = fact.evidence_span_ids[0];
    if (evidence[first]?.state === 'ready') { setOpen(true); return; }
    if (busy) return;
    setOpen(true); setBusy(true); setError('');
    try {
      const loaded = await evidenceLoader({ readScope, evidenceSpanId: first });
      setEvidenceValue(first, { state: 'ready', evidence: loaded });
    } catch { setError('The exact source could not be verified. Retry this fact.'); }
    finally { setBusy(false); }
  }
  return h(React.Fragment, null,
    h('button', { type: 'button', className: styles.accountTextButton,
      'aria-expanded': open, 'aria-controls': `fact-source-${fact.fact_id.split(':').at(-1)}`,
      'aria-label': 'Read checked evidence',
      disabled: busy, onClick: toggle },
    busy ? 'Opening source…' : error ? 'Retry source'
      : `Source${fact.evidence_span_ids.length > 1 ? ` (${fact.evidence_span_ids.length})` : ''}`),
    open && h('section', { id: `fact-source-${fact.fact_id.split(':').at(-1)}`,
      className: styles.overviewSource, 'aria-label': 'Exact source' },
      error && h('p', { role: 'alert', className: styles.accountInlineError }, error),
      fact.evidence_span_ids.map((id, index) => h('div', { key: id,
        className: styles.accountSource },
      fact.evidence_span_ids.length > 1 && h('p', { className: styles.accountSourceLabel },
        `Source ${index + 1} of ${fact.evidence_span_ids.length}`),
      h(ScopeEvidence, { evidenceSpanId: id, readScope,
        value: evidence[id], setValue: value => setEvidenceValue(id, value), evidenceLoader })))));
}

function ScopedDealOverview({ scopeView, evidenceLoader, displayMetadata = null, jobId = null,
  includedRecordIds = null }) {
  if (typeof evidenceLoader !== 'function') throw new Error('SCOPED_DEAL_OVERVIEW_EVIDENCE_LOADER_REQUIRED');
  const overview = projectScopedDealOverview(scopeView);
  const [evidence, setEvidence] = React.useState({});
  let allowedRecordIds;
  try {
    allowedRecordIds = includedRecordIdSet(includedRecordIds);
  } catch {
    return h('main', { className: styles.overview }, h('h1', null, 'Saved view unavailable'),
      h('p', { role: 'alert' }, 'The Background item scope could not be verified. No saved item is shown.'));
  }
  const facts = allowedRecordIds
    ? overview.facts.filter(fact => allowedRecordIds.has(fact.fact_id)) : overview.facts;
  const setEvidenceValue = (id, value) => setEvidence(current => ({ ...current, [id]: value }));
  const identity = dealDisplay(displayMetadata, 'Overview');
  return h('main', { className: styles.overview, 'data-testid': 'scoped-deal-overview' },
    h('header', { className: styles.overviewHeader },
      h('p', { className: styles.overviewEyebrow }, 'Deal Storylines'),
      h('h1', null, identity.title),
      h('p', { className: styles.releaseIdentity }, 'Immutable reviewed release')),
    h('section', { className: styles.readingStatus, 'aria-label': 'Overview coverage' },
      h('strong', null, 'Reviewed facts'),
      h('p', null, coverageMessage(overview.coverage))),
    jobId && (facts.length === overview.facts.length
      ? h(ScopedDealNarrative, { key: `${jobId}:${overview.storyline_release_id}`,
        jobId, scopeView, evidenceLoader })
      : h('p', { role: 'status' },
        'The saved summary covers a wider source scope. It is not shown in this Background-only view.')),
    (overview.negative_disclosures || []).map(finding => h(NegativeDisclosurePanel, {
      key: finding.reviewed_negative_disclosure_id, status: 'PUBLISHED',
      sourceLabel: finding.source_scope.source_role,
      examinedPassageCount: finding.source_scope.examined_source_unit_ids.length, styles })),
    h('section', { className: styles.overviewFacts, 'aria-label': 'Reviewed process facts' },
      facts.length === 0
        ? h('p', { role: 'status' }, 'No reviewed process fact was saved in this release.')
        : facts.map((fact, index) => h('article', { className: styles.overviewFact,
          key: fact.fact_id, 'data-fact-id': fact.fact_id,
          'data-release-id': overview.storyline_release_id },
        h('h2', null, `${index + 1}. ${processConceptTitle(fact.concept_id, fact.value)}`),
        h(ReadableFact, { fact }),
        h(FactSource, { fact, readScope: overview.read_scope, evidence,
          setEvidenceValue, evidenceLoader })))));
}

module.exports = { ReadableFact, ScopedDealOverview, coverageMessage };
