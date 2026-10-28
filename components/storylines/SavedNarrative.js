'use strict';

const React = require('react');
const h = React.createElement;

function SavedNarrative({ narrative }) {
  if (!narrative) return h('main', null, h('h1', null, 'Summary unavailable'),
    h('p', null, 'The saved summary could not be verified. No substitute version is shown.'));
  const head = narrative.revisions.find(row => row.narrative_revision_id === narrative.narrative_head_id);
  const evidence = new Map(narrative.evidence.map(row => [row.evidence_span_id, row]));
  function sources(ids) {
    return h('details', null, h('summary', null, 'Source'),
      [...new Set(ids)].map(id => h('blockquote', { key: id }, evidence.get(id).quotation)));
  }
  function revisionBody(revision) {
    const support = narrative.support.find(row => row.narrative_revision_id === revision.narrative_revision_id);
    return h(React.Fragment, null,
      h('ol', null, revision.assertions.map(assertion => h('li', { key: assertion.assertion_id },
        h('p', null, assertion.text),
        sources(assertion.references.flatMap(ref => ref.evidence_span_ids))))),
      h('details', null, h('summary', null, 'Saved wording check'),
        !support?.assessments.length ? h('p', null, 'No machine check is saved for this version.')
          : support.assessments.map(assessment => h('section', { key: assessment.assessment_id },
            h('p', null, assessment.outcome === 'SUPPORTED_WITHIN_ELIGIBLE_INPUT'
              ? 'The machine check found no issues against the selected facts.'
              : assessment.outcome === 'ISSUES_FOUND' ? 'The machine check found issues.' : 'The machine check needs review.'),
            h('p', null, 'This is not human approval or a review of the complete Background.'),
            h('ul', null, assessment.assertion_checks.map(check => h('li', { key: check.assertion_id }, check.explanation))),
            assessment.fact_coverage.filter(check => check.outcome !== 'COVERED').map(check =>
              h('section', { key: check.revision_id }, h('h3', null, 'Fact needing attention'),
                h('p', null, check.explanation), sources(check.evidence_span_ids)))))));
  }
  return h('main', null,
    h('h1', null, narrative.label),
    h('h2', null, 'Summary draft'),
    h('p', null, `Based on ${narrative.eligible_fact_count} reviewed facts only. This is not a complete deal summary. The wording remains a draft.`),
    revisionBody(head),
    h('details', null, h('summary', null, 'Scope and exclusions'),
      h('p', null, `${narrative.limitations.execution_coverage.processed_source_unit_ids.length} selected source passages processed. This does not establish complete Background coverage.`),
      h('p', null, `${narrative.limitations.execution_coverage.source_gaps.length} recorded source gaps; ${narrative.limitations.execution_coverage.failed_source_unit_ids.length} failed source passages.`),
      h('p', null, `${narrative.limitations.excluded_items.length} excluded items.`),
      h('ul', null, narrative.limitations.excluded_items.map(item => h('li', { key: item.candidate_id },
        `${item.concept_id.replace(/[._]/g, ' ')}: ${item.review_state.toLowerCase()}.`)))),
    h('details', null, h('summary', null, 'Earlier wording'),
      narrative.revisions.filter(row => row !== head).map(row => h('section', { key: row.narrative_revision_id },
        h('h3', null, row.revision_kind === 'GENERATED' ? 'Generated draft' : 'Edited draft'), revisionBody(row)))));
}

module.exports = { SavedNarrative };
