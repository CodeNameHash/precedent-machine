'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { ReadingDealAccount, RelatedHistory, scrollToReadingOccurrence } = require('../components/storylines/ReadingDealAccount');
const { ChronologicalOccurrence, ReadingTokens } = require('../components/storylines/ChronologicalDealAccount');
const styles = new Proxy({}, { get: (_, key) => key });
const id = n => 'occurrence:' + n.toString(16).padStart(64, '0');
function member(n, concept, heading, lead, topic = null) {
  return { occurrence_id: id(n), concept_id: concept, heading, lead,
    reading: { heading, lead, topic, participants: [], tags: ['Process', 'Governance'],
      bullets: [], derived_values: [] }, qualifiers: [], review_states: ['PROPOSED'],
    evidence_count: 1, record_count: 1, later_revision_count: 0 };
}
const loaders = { detailLoader: () => { throw new Error('DETAIL_MUST_NOT_LOAD'); },
  evidenceLoader: () => { throw new Error('SOURCE_MUST_NOT_LOAD'); },
  loadComments: () => { throw new Error('COMMENTS_MUST_NOT_LOAD'); }, saveComment: () => {} };

test('an item link waits for its exact occurrence and rejects malformed fragments', () => {
  let available = false;
  const scrolled = [];
  const document = { getElementById: value => available && value === id(8)
    ? { scrollIntoView: options => scrolled.push(options) } : null };
  const hash = '#' + encodeURIComponent(id(8));
  assert.equal(scrollToReadingOccurrence(hash, document), false);
  available = true;
  assert.equal(scrollToReadingOccurrence(hash, document), true);
  assert.deepEqual(scrolled, [{ block: 'center' }]);
  for (const invalid of ['#%broken', '#other', '#' + id(9), '']) {
    assert.equal(scrollToReadingOccurrence(invalid, document), false);
  }
  assert.equal(scrolled.length, 1);
});

test('party, category and price pills expose accessible click actions', () => {
  const tokens = [{ kind: 'PARTY', text: 'Pfizer' }, { kind: 'CATEGORY', text: 'Non-binding proposal' },
    { kind: 'VALUE', text: '$21.13 per share' }];
  const selected = [];
  const buttons = ReadingTokens({ tokens, styles, onToken: token => selected.push(token) });
  buttons.forEach(button => { assert.equal(button.type, 'button'); button.props.onClick(); });
  assert.deepEqual(selected, tokens);
  assert.equal(buttons[2].props['aria-label'], 'Show proposals: $21.13 per share');
});

test('unless remains explicit and emphasised in a decision sentence', () => {
  const html = renderToStaticMarkup(React.createElement(ReadingTokens, {
    tokens: [{ kind: 'DETAIL', text: 'Proceed with the IPO unless the proposal is improved.' }], styles }));
  assert.ok(html.includes('Proceed with the IPO '));
  assert.ok(html.includes('<strong class="readingCondition">unless the proposal is improved.</strong>'));
});

test('related history renders as a persistent sidebar without hover instructions or the removed disclaimer', () => {
  const html = renderToStaticMarkup(React.createElement(RelatedHistory, {
    topic: { key: 'bids:Party 1', label: 'Party 1 proposals' }, binding: {}, styles,
    onClose() {}, onJump() {} }));
  assert.ok(html.startsWith('<aside'));
  assert.ok(html.includes('class="readingSidebar"'));
  assert.ok(!html.includes('popover'));
  assert.ok(!html.includes('Related saved disclosures'));
  assert.ok(!html.includes('This does not establish'));
});

test('one compact meeting places attendees beside its title and three controls under its date', () => {
  const meeting = member(1, 'meeting.occurrence', 'Board meeting', 'Board meeting.');
  const attendee = { ...member(2, 'meeting.attendance', 'Attendance', null),
    attendance: { name: 'Goldman Sachs', role: 'Financial adviser' } };
  const discussion = member(3, 'adviser.advice', 'Adviser report', 'Reviewed the offer.', 'Offer terms');
  const action = member(4, 'governance.decision', 'Governance action', 'Authorised discussions.');
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [{ group_id: id(1), heading: 'Board meeting',
    timing: { state: 'EXACT_DATE', label: '2025-01-23' },
    members: [meeting, attendee, discussion, action], tags: ['Meeting', 'Governance', 'Process'], topics: [] }],
    filter: { bidder: '', event: '', topic: '' }, filter_options: { bidders: [], events: [] },
    total_groups: 1, matching_groups: 1, total_records: 4, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.equal((html.match(/>Board meeting</g) || []).length, 1);
  assert.ok(html.includes('aria-label="Comments: Jan 23, 2025, Board meeting"'));
  for (const label of ['Discussion', 'Actions']) {
    assert.ok(html.includes(`<h3>${label}</h3>`));
  }
  assert.ok(html.includes('aria-label="Attendees"'));
  assert.ok(!html.includes('<h3>Subject</h3>'));
  assert.ok(html.includes('title="Goldman Sachs"'));
  assert.ok(html.includes('Financial adviser (Goldman Sachs)'));
  assert.ok(!html.includes('Governance action')); assert.ok(!html.includes('Adviser report'));
  assert.ok(!html.includes('Load next events'));
  assert.equal((html.match(/data-occurrence-id=/g) || []).length, 4);
  assert.equal((html.match(/aria-label="Event review controls"/g) || []).length, 1);
  assert.equal((html.match(/>Details<\/button>/g) || []).length, 1);
  assert.equal((html.match(/>Source<\/button>/g) || []).length, 1);
  assert.equal((html.match(/>Comments<\/button>/g) || []).length, 1);
});

test('compact tokens show one category, party pills and italic connectives', () => {
  const occurrence = member(1, 'process.signing', 'NDA Signed', 'Legacy repeated NDA sentence');
  occurrence.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'NDA Signed' }, { kind: 'TEXT', text: 'between' },
    { kind: 'PARTY', text: 'Metsera' }, { kind: 'TEXT', text: 'and' },
    { kind: 'PARTY', text: 'Pfizer' }
  ] }] };
  const html = renderToStaticMarkup(React.createElement(ChronologicalOccurrence, {
    occurrence, compact: true, embedded: true, styles, draft: true, ...loaders }));
  assert.equal((html.match(/NDA Signed/g) || []).length, 1);
  assert.ok(html.includes('<em>between</em>'));
  assert.ok(html.includes('class="readingPill">Metsera</span>'));
  assert.ok(!html.includes('Legacy repeated'));
  assert.ok(html.includes(`id="${id(1)}"`));
});

test('a flagged proposal warns on the card before its summary without inventing a failure reason', () => {
  const occurrence = member(1, 'process.signing', 'Agreement signed', 'Three parties signed NDAs.');
  occurrence.has_review_issue = true;
  const html = renderToStaticMarkup(React.createElement(ChronologicalOccurrence, {
    occurrence, compact: true, embedded: true, styles, draft: true,
    onOpenInspection: () => {}, ...loaders }));
  assert.ok(html.includes('This proposal has an unresolved issue. Do not treat it as confirmed.'));
  assert.ok(html.indexOf('This proposal has an unresolved issue') < html.indexOf('Three parties'));
  assert.ok(html.includes('See Inspection'));
  assert.ok(!html.includes('does not confirm one discrete event'));
});
