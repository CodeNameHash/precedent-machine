'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => key
}); };
const { AdvisersView, AdviserRow, adviserSections }
  = require('../components/storylines/AdvisersView');
const { projectReadingRecord } = require('../lib/storylines/ordinary-reading-presentation');
const { projectOrdinaryEventAccount } = require('../lib/storylines/ordinary-event-account');
const metsera = require('./fixtures/phase2-recorded-metsera-adviser.json');
const metseraNegative = require('./fixtures/phase2-recorded-adviser-facts.json');
const secureworks = require('./fixtures/phase2-recorded-secureworks-late-adviser.json');

const styles = new Proxy({}, { get: (_target, key) => key });

function group(candidate, index) {
  const character = (index + 1).toString(16);
  const occurrenceId = `occurrence:${character.repeat(64)}`;
  const reading = projectReadingRecord(candidate);
  const account = projectOrdinaryEventAccount(candidate.concept_id, candidate.value);
  return { group_id: occurrenceId,
    timing: { state: 'UNCERTAIN', label: 'Date not stated', sort_key: null },
    topics: [], members: [{ occurrence_id: occurrenceId, concept_id: candidate.concept_id,
      reading, participants: reading.participants, qualifiers: account.qualifiers,
      has_review_issue: false }] };
}

function groups(candidates) {
  return candidates.map(group);
}

function timelineHref(id) {
  return `/storylines/deals/transaction%3Atest?job_id=job&storyline_release_id=release&view=account#${
    encodeURIComponent(id)}`;
}

test('saved adviser identities and neutral disclosed interests survive section projection', () => {
  const bofaFee = metseraNegative.candidates.find(row => row.concept_id === 'adviser.fee');
  const goldmanEngagement = metsera.candidates.find(row => row.concept_id === 'adviser.engagement');
  const interest = secureworks.candidates.find(row => row.concept_id === 'process.disclosed_interest');
  const sections = adviserSections(groups([bofaFee, goldmanEngagement, interest]));
  assert.deepEqual([...sections.keys()],
    ['Fees', 'Roles and engagements', 'Disclosed interests']);
  assert.equal(sections.get('Fees')[0].attribution, 'BofA Securities');
  assert.equal(sections.get('Roles and engagements')[0].attribution, 'Goldman Sachs');
  assert.equal(sections.get('Disclosed interests')[0].attribution, 'Morgan Stanley');
});

test('real saved adviser rows have concise names, visible qualifications and retained detail', () => {
  const bofaOpinion = metseraNegative.candidates.find(row => row.concept_id === 'adviser.opinion');
  const guggenheimFee = metsera.candidates.find(row => row.concept_id === 'adviser.fee');
  const morganFee = secureworks.candidates.find(row => row.candidate_id
    === 'candidate:9bba149c2b743df9a7ca5adacb9c8cbcba24a4428763f006677bf8ca49742090');
  const selected = groups([bofaOpinion, guggenheimFee, morganFee]);
  const html = renderToStaticMarkup(React.createElement(AdvisersView,
    { groups: selected, complete: true, styles, timelineHref }));
  assert.match(html, /<h3[^>]*>BofA Securities<\/h3>/);
  assert.match(html, /<h3[^>]*>Guggenheim Securities<\/h3>/);
  assert.match(html, /<h3[^>]*>Morgan Stanley<\/h3>/);
  assert.match(html, /<strong>Qualification<\/strong>/);
  assert.match(html, /BofA Securities was not engaged to render the opinion/);
  assert.match(html, /<summary>Full saved detail<\/summary>/);
  assert.match(html, /Approximately \$1\.0 million was earned following delivery of the opinion/);
  assert.doesNotMatch(html, /<section[^>]*><h2>Fees<\/h2><article[^>]*><p[^>]*>Date not stated<\/p><ul>/);
  for (const item of selected) {
    assert.match(html, new RegExp(`view=account#${encodeURIComponent(item.members[0].occurrence_id)}`));
  }
});

test('the recorded future-services disclosure is shown without an adviser-relationship label', () => {
  const interest = secureworks.candidates.find(row => row.concept_id === 'process.disclosed_interest');
  const html = renderToStaticMarkup(React.createElement(AdvisersView,
    { groups: groups([interest]), complete: true, styles, timelineHref }));
  assert.match(html, /<h2[^>]*>Disclosed interests<\/h2>/);
  assert.match(html, /<h3[^>]*>Morgan Stanley<\/h3>/);
  assert.match(html, /may seek to provide financial advisory and financing services/);
  assert.doesNotMatch(html, /adviser interest/i);
});

test('saved contingent fees have visible amounts without claiming they were paid', () => {
  const fee = metsera.candidates.find(row => row.concept_id === 'adviser.fee');
  const selected = groups([fee]);
  const html = renderToStaticMarkup(React.createElement(AdvisersView,
    { groups: selected, complete: true, styles, timelineHref }));
  assert.match(html, /Disclosed fee: \$30,000,000 total\. Contingent payment\./);
  assert.ok(html.indexOf('Disclosed fee:') < html.indexOf('<details'));
  assert.match(html, /Consummation of the Merger/);
  assert.doesNotMatch(html, /was paid|has received/);
});

test('adviser event links return to the exact row and retain modified-click behaviour', () => {
  const fee = metsera.candidates.find(row => row.concept_id === 'adviser.fee');
  const row = adviserSections(groups([fee])).get('Fees')[0];
  const opened = [];
  const tree = AdviserRow({ row, styles, timelineHref,
    onOpenTimeline: (...args) => opened.push(args) });
  assert.equal(tree.props.id, `adviser-row-${row.occurrenceId}`);
  const link = React.Children.toArray(tree.props.children).find(child => child.type === 'a');
  link.props.onClick({ button: 0, preventDefault() {} });
  assert.deepEqual(opened, [[row.occurrenceId, `adviser-row-${row.occurrenceId}`]]);
  link.props.onClick({ button: 0, metaKey: true, preventDefault() { assert.fail(); } });
  assert.equal(opened.length, 1);
  assert.equal(link.props.href, timelineHref(row.occurrenceId));
});

test('scope-only adviser links name a disclosure and retain the exact source destination', () => {
  const selected = groups([{ concept_id: 'adviser.advice', value: {
    advice_date: null, adviser: 'Goldman Sachs', disclosed_substance: null,
    meeting_reference: null, recipient: 'Metsera',
    subject: 'Advice and analyses in respect of the various proposals received',
    substance_disclosure: 'ADVICE_REPORTED_ONLY'
  } }]);
  const html = renderToStaticMarkup(React.createElement(AdvisersView,
    { groups: selected, complete: true, styles, timelineHref }));
  assert.match(html, /Open disclosure and sources/);
  assert.doesNotMatch(html, /Open event and sources/);
  assert.match(html, new RegExp(`view=account#${encodeURIComponent(selected[0].group_id)}`));
});
