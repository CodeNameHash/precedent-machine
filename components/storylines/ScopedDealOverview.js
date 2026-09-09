'use strict';

const React = require('react');
const { projectOrdinaryEventAccount }
  = require('../../lib/storylines/ordinary-event-account');
const { projectScopedDealOverview }
  = require('../../lib/storylines/scoped-deal-overview');
const { ProcessValue, ScopeEvidence, fieldLabel, processConceptTitle }
  = require('./ReadScopeView.js');
const { NegativeDisclosurePanel } = require('./NegativeDisclosurePanel.js');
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
      h('summary', null, 'Fully labelled details'),
      h(ProcessValue, { value: fact.value, readableObjects: true })));
}

function ScopedDealOverview({ scopeView, evidenceLoader }) {
  if (typeof evidenceLoader !== 'function') throw new Error('SCOPED_DEAL_OVERVIEW_EVIDENCE_LOADER_REQUIRED');
  const overview = projectScopedDealOverview(scopeView);
  const [evidence, setEvidence] = React.useState({});
  const setEvidenceValue = (id, value) => setEvidence(current => ({ ...current, [id]: value }));
  return h('main', { className: styles.overview, 'data-testid': 'scoped-deal-overview' },
    h('header', { className: styles.overviewHeader },
      h('p', { className: styles.overviewEyebrow }, 'Private lawyer workspace'),
      h('h1', null, 'Overview'),
      h('p', { className: styles.releaseIdentity }, 'Immutable reviewed release')),
    h('section', { className: styles.coverage, 'aria-label': 'Overview coverage' },
      h('strong', null, 'Release coverage'),
      h('p', null, coverageMessage(overview.coverage))),
    (overview.negative_disclosures || []).map(finding => h(NegativeDisclosurePanel, {
      key: finding.reviewed_negative_disclosure_id, status: 'PUBLISHED',
      sourceLabel: finding.source_scope.source_role,
      examinedPassageCount: finding.source_scope.examined_source_unit_ids.length, styles })),
    h('section', { className: styles.overviewFacts, 'aria-label': 'Reviewed process facts' },
      h('p', { className: styles.sectionLabel }, 'Reviewed process facts'),
      overview.facts.length === 0
        ? h('p', { role: 'status' }, 'No reviewed process fact was saved in this release.')
        : overview.facts.map((fact, index) => h('article', { className: styles.overviewFact,
          key: fact.fact_id, 'data-fact-id': fact.fact_id,
          'data-release-id': overview.storyline_release_id },
        h('h2', null, `${index + 1}. ${processConceptTitle(fact.concept_id, fact.value)}`),
        h(ReadableFact, { fact }),
        h('details', { className: styles.overviewSource },
          h('summary', null, 'Source'),
          fact.evidence_span_ids.length > 1 && h('p', null,
            `${fact.evidence_span_ids.length} checked source spans. Read them together.`),
          fact.evidence_span_ids.map(id => h('div', { key: id },
            h(ScopeEvidence, { evidenceSpanId: id, readScope: overview.read_scope,
              value: evidence[id],
              setValue: value => setEvidenceValue(id, value), evidenceLoader }))))))));
}

module.exports = { ReadableFact, ScopedDealOverview, coverageMessage };
