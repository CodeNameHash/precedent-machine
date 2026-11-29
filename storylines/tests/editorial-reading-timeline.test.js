'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const cheerio = require('cheerio');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ReadingDealAccount } = require('../components/storylines/ReadingDealAccount');
const { scrollToReadingOccurrence } = require('../components/storylines/ReadingDealAccount');
const { CompactReading } = require('../components/storylines/ChronologicalDealAccount');

const styles = new Proxy({}, { get: (_, key) => key });
const occurrenceId = value => `occurrence:${value.toString(16).padStart(64, '0')}`;
const loaders = {
  detailLoader() { throw new Error('DETAIL_MUST_NOT_LOAD'); },
  evidenceLoader() { throw new Error('SOURCE_MUST_NOT_LOAD'); },
  inspectionLoader() { throw new Error('INSPECTION_MUST_NOT_LOAD'); },
  loadComments() { throw new Error('COMMENTS_MUST_NOT_LOAD'); },
  saveComment() {}
};

function member(value, conceptId, heading, lead, compact) {
  return {
    occurrence_id: occurrenceId(value), concept_id: conceptId, heading, lead,
    reading: { heading, lead, compact, bullets: [], tags: [], participants: [], derived_values: [] },
    review_states: ['PROPOSED'], record_count: 1, evidence_count: 1, later_revision_count: 0,
    qualifiers: []
  };
}

function summary(tokens) {
  return { sections: [{ kind: 'SUMMARY', tokens }] };
}

function page(groups) {
  return {
    groups, filter: { bidder: '', event: '', topic: '' },
    filter_options: { bidders: ['Metsera', 'Pfizer'], events: ['Bid', 'Meeting'] },
    total_groups: groups.length,
    matching_groups: groups.length,
    total_records: groups.reduce((total, group) => total + group.members.length, 0),
    next_cursor: null
  };
}

function render(groups) {
  const account = {
    ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot', read_scope: {},
    coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' }
  };
  return renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page(groups), jobId: 'job', styles, ...loaders
  }));
}

test('the date column does not repeat an identical relative time and retains additional timing', () => {
  const contact = member(70, 'contact.event', 'Contact', 'A supported conversation.', null);
  contact.reading.relative_time = 'Following the conversations during the week of August 4, 2025';
  const group = { group_id: contact.occurrence_id, heading: 'Contact',
    timing: { state: 'RELATIVE', label: contact.reading.relative_time, sort_key: null },
    members: [contact], tags: [], topics: [] };
  let $ = cheerio.load(render([group]));
  assert.equal($('.readingDate > p').length, 1);
  group.timing = { state: 'EXACT_DATE', label: '2025-08-04', sort_key: '2025-08-04' };
  $ = cheerio.load(render([group]));
  assert.equal($('.readingDate > p').length, 2);
  assert.match($('.readingDate').text(), /Following the conversations/);
});

test('the editorial timeline keeps NDA, proposal and Board groups concise without losing controls', () => {
  const nda = member(1, 'process.signing', 'NDA Signed', 'Repeated NDA sentence.', {
    sections: [{ kind: 'SUMMARY', tokens: [
      { kind: 'CATEGORY', text: 'NDA Signed' },
      { kind: 'TEXT', text: 'between' },
      { kind: 'PARTY', text: 'Pfizer', role: 'COUNTERPARTY' },
      { kind: 'TEXT', text: 'and' },
      { kind: 'PARTY', text: 'Metsera', role: 'COMPANY' }
    ] }]
  });
  const proposal = member(2, 'bid.proposal', 'Non-binding proposal', 'Repeated proposal sentence.', {
    sections: [{ kind: 'SUMMARY', tokens: [
      { kind: 'CATEGORY', text: 'Non-binding proposal' },
      { kind: 'TEXT', text: 'from' }, { kind: 'PARTY', text: 'Pfizer', role: 'BIDDER' },
      { kind: 'TEXT', text: 'at' }, { kind: 'VALUE', text: 'up to $39.00 per share' }
    ] }, { kind: 'DETAILS', items: ['Full repeated consideration paragraph.'] },
    { kind: 'QUALIFICATIONS', items: [
      'Subject to voting and support agreements as a condition to signing.'
    ] }],
    proposal: {
      bidder: 'Pfizer', per_share: { display: 'up to $39.00 per share' }, aggregate: null,
      stated_terms: 'Full repeated consideration paragraph.', components: [
        { kind: 'CASH', display: '$34.00 cash', contingent: false },
        { kind: 'CVR', display: 'up to $5.00 cash CVR', contingent: true }
      ]
    }
  });
  const meeting = member(3, 'meeting.occurrence', 'Board meeting',
    'Board meeting to review the Pfizer proposal.', summary([
      { kind: 'CATEGORY', text: 'Board meeting' },
      { kind: 'DETAIL', text: 'Board meeting to review the Pfizer proposal.' }
    ]));
  const attendee = { ...member(4, 'meeting.attendance', 'Attendance', null, summary([])),
    attendance: { name: 'Goldman Sachs', role: 'Financial adviser' } };
  const discussion = member(5, 'adviser.advice', 'Adviser report', 'The Board reviewed value and risk.',
    summary([{ kind: 'DETAIL', text: 'The Board reviewed value and risk.' }]));
  const decisions = Array.from({ length: 5 }, (_, index) => member(6 + index,
    'governance.decision', 'Governance decision', index === 0
      ? 'Proceed with the IPO unless the proposal was materially improved.'
      : `Saved decision ${index + 1}.`, summary([{ kind: 'DETAIL', text: index === 0
        ? 'Proceed with the IPO unless the proposal was materially improved.'
        : `Saved decision ${index + 1}.` }])));
  const groups = [{
    group_id: nda.occurrence_id, heading: 'NDA Signed',
    timing: { state: 'EXACT_DATE', label: '2024-04-22', sort_key: '2024-04-22' },
    members: [nda], tags: [], topics: []
  }, {
    group_id: proposal.occurrence_id, heading: 'Non-binding proposal',
    timing: { state: 'EXACT_DATE', label: '2025-08-11', sort_key: '2025-08-11' },
    members: [proposal], tags: [], topics: []
  }, {
    group_id: meeting.occurrence_id, heading: 'Board meeting',
    timing: { state: 'EXACT_DATE', label: '2025-08-12', sort_key: '2025-08-12' },
    members: [meeting, attendee, discussion, ...decisions], tags: [], topics: []
  }];

  const html = render(groups);
  const $ = cheerio.load(html);
  assert.match(html, /data-event-kind="nda"/);
  assert.match(html, /data-event-kind="proposal"/);
  assert.match(html, /data-event-kind="board"/);
  assert.ok(html.indexOf('>Metsera</button>') < html.indexOf('>Pfizer</button>'));
  assert.ok(!html.includes('Repeated NDA sentence.'));
  assert.ok(html.includes('$34.00 cash'));
  assert.ok(html.includes('up to $5.00 cash CVR<strong> · contingent</strong>'));
  assert.ok(html.includes('Subject to voting and support agreements'));
  assert.ok(!html.includes('Full repeated consideration paragraph.'));
  assert.ok(html.includes('Full proposal terms in Details'));
  const boardDisclosure = $('[data-event-kind="board"] > details.meetingMore');
  assert.equal(boardDisclosure.length, 1);
  assert.equal(boardDisclosure.children('summary').text(),
    'Meeting details: 1 discussion');
  assert.equal(boardDisclosure.find('.meetingSection').length, 1);
  assert.equal($('[data-event-kind="board"] > header [aria-label="Attendees"]').text(),
    'Financial adviser (Goldman Sachs)');
  assert.equal($('[aria-label="Determinations"] .readingCondition').text(),
    'unless the proposal was materially improved.');
  assert.equal(boardDisclosure.html().includes('unless the proposal was materially improved.'), false);
  assert.ok(html.includes('Saved decision 5.'));
  assert.equal($('[aria-label="Determinations"] .readingSummary').length, 5);
  assert.equal($('[aria-label="Determinations"]').closest('details').length, 0);
  assert.equal(boardDisclosure.text().includes('Saved decision'), false);
  const flaggedDecisions = decisions.map((decision,index)=>({...decision,has_review_issue:index===decisions.length-1}));
  const reversed = { ...groups[2], members: [meeting, attendee, discussion, ...flaggedDecisions.toReversed()] };
  const reversePage = cheerio.load(render([reversed]));
  assert.equal(reversePage('[aria-label="Determinations"] .readingSummary').length, 5);
  assert.match(reversePage('[aria-label="Determinations"]').text(), /unless the proposal was materially improved/);
  assert.match(reversePage('[aria-label="Determinations"] .accountMaterialNotice').text(), /Unconfirmed/);
  assert.equal(reversePage('[aria-label="Determinations"] button').filter((_i,element)=>reversePage(element).text()==='Review issue').length,1);
  assert.equal((html.match(/aria-label="Event review controls"/g) || []).length, 3);
  assert.equal((html.match(/data-occurrence-id=/g) || []).length, 10);
});

test('unstructured consideration is not reclassified into new components by the renderer', () => {
  const terms = 'Up to $95.00 per share of Metsera common stock, consisting of $47.50 in Party 2 stock '
    + 'plus one non-tradeable CVR representing the right to receive up to $47.50 in Party 2 stock upon '
    + 'the achievement of certain clinical development milestones by specified deadlines.';
  const reading = {
    compact: {
      sections: [{ kind: 'SUMMARY', tokens: [
        { kind: 'CATEGORY', text: 'Non-binding proposal' },
        { kind: 'TEXT', text: 'from' }, { kind: 'PARTY', text: 'Party 2' },
        { kind: 'TEXT', text: 'at' }, { kind: 'VALUE', text: 'up to $95.00 per share' }
      ] }, { kind: 'DETAILS', items: [terms] }],
      proposal: { bidder: 'Party 2', per_share: { display: 'up to $95.00 per share' },
        aggregate: null, stated_terms: terms, components: [] }
    }
  };
  const html = renderToStaticMarkup(React.createElement(CompactReading, {
    reading, styles, onOpenDetails() {}
  }));
  assert.ok(!html.includes('CVR: up to $47.50 in Party 2 stock'));
  assert.ok(!html.includes('<strong> · contingent</strong>'));
  assert.ok(html.includes('Full proposal terms in Details'));
  assert.equal((html.match(/Up to \$95\.00 per share of Metsera common stock/g) || []).length, 0);
});

test('saved consideration components already shown in the summary are not repeated', () => {
  const reading = { compact: {
    sections: [{ kind: 'SUMMARY', tokens: [
      { kind: 'CATEGORY', text: 'Non-binding proposal' },
      { kind: 'VALUE', text: '$34.00 cash' },
      { kind: 'TEXT', text: 'plus' },
      { kind: 'VALUE', text: 'up to $5.00 cash CVR' }
    ] }],
    proposal: { components: [
      { display: '$34.00 cash', contingent: false },
      { display: 'up to $5.00 cash CVR', contingent: true }
    ] }
  } };
  const html = renderToStaticMarkup(React.createElement(CompactReading, { reading, styles }));
  assert.equal(html.split('$34.00 cash').length - 1, 1);
  assert.equal(html.split('up to $5.00 cash CVR').length - 1, 1);
});

test('a direct link opens a collapsed Board decision before scrolling to it', () => {
  const details = { tagName: 'DETAILS', open: false, parentElement: null };
  let scrolled = false;
  const target = { parentElement: { tagName: 'ARTICLE', parentElement: details },
    scrollIntoView() { assert.equal(details.open, true); scrolled = true; } };
  assert.equal(scrollToReadingOccurrence('#' + encodeURIComponent(occurrenceId(8)),
    { getElementById: () => target }), true);
  assert.equal(scrolled, true);
});
