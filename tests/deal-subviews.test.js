'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { ProposalHistoryView } = require('../components/storylines/ProposalHistoryView');
const { DocumentsView } = require('../components/storylines/DocumentsView');
const { documentSections } = require('../components/storylines/DocumentsView');
const { AdvisersView } = require('../components/storylines/AdvisersView');

const styles = new Proxy({}, { get: (_target, key) => key });
const occurrenceId = character => `occurrence:${character.repeat(64)}`;
const member = (character, conceptId, reading, hasIssue = false) => ({
  occurrence_id: occurrenceId(character), concept_id: conceptId,
  has_review_issue: hasIssue, reading });
const group = (character, members) => ({ group_id: occurrenceId(character),
  timing: { state: 'EXACT_DATE', label: '2025-09-10', sort_key: '2025-09-10' },
  members, topics: [] });

function fixture() {
  return [group('1', [member('1', 'bid.proposal', { heading: 'Proposal', lead: 'Pfizer proposed.',
    bullets: ['$35 upfront; up to $5 CVR on approval.'], compact: { proposal: {
      bidder: 'Pfizer', per_share: { display: 'Up to $40 per share', amount: '40',
        unit: 'PER_SHARE', currency: 'USD', basis: 'STATED', maximum: true },
      aggregate: null, components: [{ kind: 'UPFRONT', display: '$35 upfront', amount: '35',
        unit: 'PER_SHARE', currency: 'USD', basis: 'STATED', maximum: false }],
      stated_terms: '$35 upfront; up to $5 CVR on approval.',
      conditions: ['CVR payable on approval'] } } })]),
  group('2', [member('2', 'process.signing', { heading: 'NDA Signed',
    lead: 'Metsera and Party 1 signed a confidentiality agreement.',
    bullets: ['No standstill provision.'], compact: null })]),
  group('3', [member('3', 'adviser.fee', { heading: 'Adviser fee',
    lead: 'Goldman Sachs advised Metsera.',
    bullets: ['$30 million, contingent on completion.'],
    value: { adviser: 'Goldman Sachs' }, compact: null }, true)]),
  group('4', [member('4', 'bid.change', { heading: 'Proposal changed',
    lead: 'Party 1 revised the proposed terms.', bullets: ['Reverse termination fee revised.'],
    compact: null })]),
  group('5', [member('5', 'adviser.engagement', { heading: 'Adviser engagement',
    lead: 'Guggenheim Securities was engaged.', bullets: ['Financial adviser to Metsera.'],
    value: { adviser: 'Guggenheim Securities' }, compact: null })]),
  group('6', [member('6', 'contact.event', { heading: 'Call', lead: 'Unrelated call.',
    bullets: [], compact: null })])];
}

function timelineHref(id) {
  return `/storylines/deals/transaction%3Atest?job_id=job&storyline_release_id=release&view=account#${
    encodeURIComponent(id)}`;
}

test('proposal history keeps stated value and conditions tied to the exact timeline event', () => {
  const opened = [];
  const html = renderToStaticMarkup(React.createElement(ProposalHistoryView,
    { groups: fixture(), complete: true, styles, timelineHref,
      onOpenTimeline: id => opened.push(id) }));
  assert.match(html, /Up to \$40 per share/);
  assert.match(html, /\$35 upfront; up to \$5 CVR on approval/);
  assert.match(html, /Disclosed terms and conditions/);
  assert.match(html, new RegExp(`view=account#${encodeURIComponent(occurrenceId('1'))}`));
  assert.match(html, /Open event and sources/);
  assert.doesNotMatch(html, /Unrelated call/);
  assert.deepEqual(opened, []);
});

test('an incomplete empty input reports loading and does not make an empty-scope claim', () => {
  for (const View of [ProposalHistoryView, DocumentsView, AdvisersView]) {
    const html = renderToStaticMarkup(React.createElement(View, { groups: [], styles }));
    assert.match(html, /are loading/);
    assert.doesNotMatch(html, /No .* events are in this saved account/);
  }
});

test('documents show disclosed agreement information without claiming that a file is held', () => {
  const html = renderToStaticMarkup(React.createElement(DocumentsView,
    { groups: fixture(), complete: true, styles, timelineHref }));
  assert.match(html, /NDAs and confidentiality agreements/);
  assert.match(html, /NDA Signed/);
  assert.match(html, /No standstill provision/);
  assert.match(html, /Proposed or discussed terms/);
  assert.match(html, /Reverse termination fee revised/);
  assert.match(html, /Disclosed agreement information/);
  assert.match(html, /source disclosure does not mean that the signed document is held/);
  assert.doesNotMatch(html, /Adviser fee/);
  assert.match(html, new RegExp(`view=account#${encodeURIComponent(occurrenceId('4'))}`));
});

test('advisers are grouped by exact concept category while preserving disclosed names', () => {
  const html = renderToStaticMarkup(React.createElement(AdvisersView,
    { groups: fixture(), complete: true, styles, timelineHref }));
  assert.match(html, /<h2[^>]*>Fees<\/h2>/);
  assert.match(html, /<h2[^>]*>Roles and engagements<\/h2>/);
  assert.match(html, /Goldman Sachs advised Metsera/);
  assert.match(html, /Guggenheim Securities was engaged/);
  assert.match(html, /\$30 million, contingent on completion/);
  assert.match(html, /Flagged draft/);
  assert.match(html, new RegExp(`view=account#${encodeURIComponent(occurrenceId('3'))}`));
  assert.doesNotMatch(html, /NDA Signed/);
});

test('partial populated views still say that more verified records are loading', () => {
  for (const View of [ProposalHistoryView, DocumentsView, AdvisersView]) {
    const html = renderToStaticMarkup(React.createElement(View,
      { groups: fixture(), complete: false, styles, timelineHref }));
    assert.match(html, /More verified .* loading/);
  }
});

test('proposed exclusivity changes remain separate from actual extensions and terminations', () => {
  const make = (key, concept) => group(key, [member(key, concept,
    { heading: concept, lead: 'Saved disclosure.', bullets: [] })]);
  const sections = documentSections([
    make('a', 'exclusivity.proposed_term_change'),
    make('b', 'exclusivity.extension'),
    make('c', 'exclusivity.termination')
  ]);
  assert.deepEqual(sections.terms.map(row => row.occurrenceId), [occurrenceId('a')]);
  assert.deepEqual(sections.agreements.map(row => row.occurrenceId),
    [occurrenceId('b'), occurrenceId('c')]);
  assert.equal(sections.ndas.length, 0);
});

test('graph points and proposal rows both retain the exact saved scope in their links', () => {
  const html = renderToStaticMarkup(React.createElement(ProposalHistoryView,
    { groups: fixture(), complete: true, styles, timelineHref }));
  const links = [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
  assert.ok(links.length >= 3);
  assert.ok(links.every(href => href.includes('job_id=job')
    && href.includes('storyline_release_id=release') && href.includes('view=account#')));
});
