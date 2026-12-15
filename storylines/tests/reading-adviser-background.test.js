'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const cheerio = require('cheerio');
require.extensions['.css'] = module => { module.exports = {}; };
const { ReadingDealAccount, scrollToReadingOccurrence }
  = require('../components/storylines/ReadingDealAccount');
const { projectReadingRecord } = require('../lib/storylines/ordinary-reading-presentation');

const styles = new Proxy({}, { get: (_target, key) => key });
const scopeId = 'occurrence:f434ef979b5a43cbb12acffd47e62596105d5900472a4e529bdc6d892e5a91de';
const eventId = 'occurrence:' + 'a'.repeat(64);
function scopeMember() {
  return { occurrence_id: scopeId, concept_id: 'adviser.advice',
    reading: projectReadingRecord({ concept_id: 'adviser.advice', value: {
      advice_date: null, adviser: 'Goldman Sachs', disclosed_substance: null,
      meeting_reference: null, recipient: 'Metsera',
      relative_time: 'After Metsera’s initial public offering',
      subject: 'Advice and analyses in respect of the various proposals received',
      substance_disclosure: 'ADVICE_REPORTED_ONLY'
    } }), qualifiers: [], record_count: 1, evidence_count: 1, review_states: ['PROPOSED'] };
}
function eventMember() {
  return { occurrence_id: eventId, concept_id: 'adviser.advice',
    reading: projectReadingRecord({ concept_id: 'adviser.advice', value: {
      advice_date: '2025-08-12', adviser: 'Goldman Sachs', recipient: 'Metsera',
      disclosed_substance: 'Discussed the cash consideration.',
      subject: 'Proposal consideration', substance_disclosure: 'SUBSTANCE_DISCLOSED'
    } }), qualifiers: [], record_count: 1, evidence_count: 1, review_states: ['PROPOSED'] };
}
function group(member) {
  return { group_id: member.occurrence_id, heading: member.reading.heading,
    timing: { state: 'UNDATED', label: 'Date not disclosed' },
    members: [member], tags: ['Adviser'], topics: [] };
}
function render(groups) {
  const page = { groups, filter: { bidder: '', event: '', topic: '' },
    filter_options: { bidders: [], events: [] }, total_groups: groups.length,
    matching_groups: groups.length, total_records: groups.length, next_cursor: null };
  const before = structuredClone(page);
  const unexpected = () => { throw new Error('DETAILS_MUST_REMAIN_LAZY'); };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account: { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
      read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } },
    jobId: 'job', initialReadingPage: page, styles, detailLoader: unexpected,
    evidenceLoader: unexpected, inspectionLoader: unexpected,
    loadComments: unexpected, saveComment: unexpected
  }));
  assert.deepEqual(page, before);
  return cheerio.load(html);
}

test('comment 36 keeps adviser scope out of chronological events without losing its controls or anchor', () => {
  const $ = render([group(scopeMember()), group(eventMember())]);
  assert.equal($('#deal-timeline [data-group-id]').length, 1);
  assert.equal($('#deal-timeline [data-group-id]').attr('data-group-id'), eventId);
  const disclosure = $('details[aria-label="Adviser background"]');
  assert.equal(disclosure.length, 1);
  assert.equal(disclosure.attr('open'), undefined);
  assert.equal(disclosure.find('[data-group-id]').attr('data-group-id'), scopeId);
  assert.equal(disclosure.find('[data-event-kind="adviser-background"]').length, 1);
  assert.equal(disclosure.find('.timelineMarker').length, 0);
  assert.match(disclosure.text(), /Goldman Sachs/);
  assert.match(disclosure.text(), /DetailsSourceComments/);
  assert.match($('#deal-timeline-end').text(), /All 1 matching events shown/);
  assert.doesNotMatch($('#deal-timeline-end').text(), /All 2 matching events/);
});

test('an actual advice event and a mixed group are not moved with scope-only disclosures', () => {
  assert.equal(eventMember().reading.compact.disclosure_kind, undefined);
  const combined = group(eventMember());
  combined.members.push(scopeMember());
  const $ = render([combined]);
  assert.equal($('#deal-timeline [data-group-id]').length, 1);
  assert.equal($('details[aria-label="Adviser background"]').length, 0);
  assert.equal($('[data-occurrence-id]').length, 2);
});

test('a filter containing only adviser background does not label it a chronological event', () => {
  const $ = render([group(scopeMember())]);
  assert.equal($('#deal-timeline [data-group-id]').length, 0);
  assert.equal($('details[aria-label="Adviser background"] [data-group-id]').length, 1);
  assert.match($('body').text(), /No chronological event matches these filters/);
  assert.match($('#deal-timeline-end').text(), /All 0 matching events shown/);
});

test('an exact adviser-background link opens its disclosure and scrolls to the retained occurrence', () => {
  const disclosure = { tagName: 'DETAILS', open: false, parentElement: null };
  let scrolled = false;
  const target = { parentElement: disclosure, scrollIntoView() { scrolled = true; } };
  assert.equal(scrollToReadingOccurrence('#' + encodeURIComponent(scopeId), {
    getElementById: id => id === scopeId ? target : null
  }), true);
  assert.equal(disclosure.open, true);
  assert.equal(scrolled, true);
});
