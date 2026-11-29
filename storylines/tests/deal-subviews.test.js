'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => key
}); };
const { ProposalHistoryView, separateEconomicsRows, SeparateEconomics }
  = require('../components/storylines/ProposalHistoryView');
const { DocumentsView, documentSections, negotiatedTopics }
  = require('../components/storylines/DocumentsView');
const { AdvisersView } = require('../components/storylines/AdvisersView');
const { BoardMeetingsView, EventLink: BoardEventLink, boardMeetingOverview,
  sameTopicMeetingLabel }
  = require('../components/storylines/BoardMeetingsView');
const { projectReadingRecord } = require('../lib/storylines/ordinary-reading-presentation');
const { projectOrdinaryEventAccount } = require('../lib/storylines/ordinary-event-account');
const metseraPositions = require('./fixtures/phase2-recorded-metsera-negotiating-positions.json');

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

test('proposal cards retain payment labels and their exact return row', () => {
  const groups = fixture();
  const proposal = groups[0].members[0].reading.compact.proposal;
  proposal.payment_form = 'stock';
  proposal.components.push({ display: 'up to $5 CVR', contingent: true, basis: 'STATED' });
  const html = renderToStaticMarkup(React.createElement(ProposalHistoryView,
    { groups, complete: true, styles, timelineHref }));
  assert.match(html, /Up to \$40 per share in stock/);
  assert.match(html, /up to \$5 CVR · contingent/);
  assert.ok(html.includes(`id="proposal-row-${occurrenceId('1')}"`));
  const opened = [];
  const view = ProposalHistoryView({ groups, complete: true, styles, timelineHref,
    onOpenTimeline: (...args) => opened.push(args) });
  function elements(node) {
    if (!React.isValidElement(node)) return [];
    return [node, ...React.Children.toArray(node.props.children).flatMap(elements)];
  }
  const link = elements(view).find(element => element.type === 'a'
    && element.props.children === 'Open event and sources');
  link.props.onClick({ button: 0, preventDefault() {} });
  assert.deepEqual(opened, [[occurrenceId('1'), `proposal-row-${occurrenceId('1')}`]]);
});

test('proposal history retains unlinked premiums without assigning them to a nearby proposal', () => {
  const groups = fixture();
  const reading = { heading: 'Premium', lead: '53% premium.', bullets: [],
    compact: { calculation: { kind: 'PREMIUM', display: '53%',
      subject: 'Upfront consideration over the prior closing share price',
      conditions: ['Excludes contingent consideration.'] } } };
  const premium = member('b', 'process.consideration_calculation', reading, true);
  premium.qualifiers = [{ field: 'result_origin', text: 'source reported' }];
  groups.push(group('b', [premium]));
  const html = renderToStaticMarkup(React.createElement(ProposalHistoryView,
    { groups, complete: true, styles, timelineHref }));
  const { load } = require('cheerio'); const $ = load(html);
  const row = $(`article[id="proposal-row-${occurrenceId('b')}"]`);
  assert.match(row.text(), /Source-reported premium: 53%/);
  assert.match(row.text(), /Upfront consideration over the prior closing share price/);
  assert.match(row.text(), /Excludes contingent consideration/);
  assert.doesNotMatch(row.text(), /source reported/);
  assert.match(row.text(), /Flagged draft/);
  assert.equal(row.find('a').attr('href'), timelineHref(occurrenceId('b')));
  assert.match(html, /no saved link to a specific proposal/);
  assert.doesNotMatch($(`article[id="proposal-row-${occurrenceId('1')}"]`).text(), /53%/);

  const opened = [];
  const tree = SeparateEconomics({ rows: separateEconomicsRows(groups, []), styles,
    timelineHref, onOpenTimeline: (...args) => opened.push(args) });
  function elements(node) {
    return React.isValidElement(node)
      ? [node, ...React.Children.toArray(node.props.children).flatMap(elements)] : [];
  }
  const link = elements(tree).find(element => element.type === 'a');
  link.props.onClick({ button: 0, preventDefault() {} });
  assert.deepEqual(opened, [[occurrenceId('b'), `proposal-row-${occurrenceId('b')}`]]);
  link.props.onClick({ button: 0, metaKey: true, preventDefault() { assert.fail(); } });
  assert.equal(opened.length, 1);
  assert.deepEqual(separateEconomicsRows(groups, [{ calculations: [
    { occurrenceId: occurrenceId('b') }
  ] }]), []);
});

test('unformatted economics remain visible without claiming a source-reported calculation', () => {
  const groups = [group('c', [member('c', 'process.consideration_calculation', {
    heading: 'Consideration calculation', lead: 'Qualified calculation disclosure.',
    bullets: ['Basis not specified.'], compact: null
  })])];
  const html = renderToStaticMarkup(React.createElement(ProposalHistoryView,
    { groups, complete: true, styles, timelineHref }));
  assert.match(html, /Qualified calculation disclosure/);
  assert.match(html, /Basis not specified/);
  assert.doesNotMatch(html, /Source-reported/);
  const { load } = require('cheerio'); const $ = load(html);
  assert.equal($('details').attr('open'), undefined);
  assert.equal($('details summary').text(), 'Saved calculation details');
});

test('an exactly linked unformatted calculation stays with its proposal and keeps qualifiers', () => {
  const groups = fixture();
  groups[0].members.push({ ...member('d', 'process.consideration_calculation', {
    heading: 'Premium disclosure', lead: 'Premium depends on the stated price basis.',
    bullets: ['Excludes contingent payments.'], compact: null
  }, true), qualifiers: [{ field: 'basis', text: 'Reference price not specified.' }] });
  groups[0].summary_links = [{ basis: 'EXACT_PROPOSAL_CONSIDERATION_CALCULATION',
    anchor_occurrence_id: occurrenceId('1'), child_occurrence_id: occurrenceId('d') }];
  const html = renderToStaticMarkup(React.createElement(ProposalHistoryView,
    { groups, complete: true, styles, timelineHref }));
  const { load } = require('cheerio'); const $ = load(html);
  const row = $(`article[id="proposal-row-${occurrenceId('1')}"]`);
  assert.match(row.text(), /Premium depends on the stated price basis/);
  assert.match(row.text(), /Excludes contingent payments/);
  assert.match(row.text(), /Reference price not specified/);
  assert.match(row.text(), /Flagged draft/);
  assert.equal(row.find('a').first().attr('href'), timelineHref(occurrenceId('d')));
  assert.doesNotMatch(html, /no saved link|Source-reported/);
});

test('an unpriced introduction is collapsed without losing its own source or warning', () => {
  const groups = fixture();
  const introduction = member('a', 'bid.proposal', { heading: 'Non-binding proposal',
    lead: 'Pfizer made a proposal to acquire Metsera.', bullets: ['Non-binding proposals'],
    compact: { proposal: { bidder: 'Pfizer', per_share: null, aggregate: null,
      stated_terms: null, components: [] } } }, true);
  groups[0].members.unshift(introduction);
  const { load } = require('cheerio');
  const render = value => load(renderToStaticMarkup(React.createElement(ProposalHistoryView,
    { groups: value, complete: true, styles, timelineHref })));
  const $ = render(groups);
  const row = $(`details[id="proposal-row-${occurrenceId('a')}"]`);
  assert.equal(row.length, 1);
  assert.equal(row.attr('open'), undefined);
  assert.match(row.children('summary').text(), /Pfizer: additional saved disclosure · Flagged draft/);
  assert.match(row.text(), /Pfizer made a proposal/);
  assert.equal(row.find('a').attr('href'), timelineHref(occurrenceId('a')));
  assert.equal($(`article[id="proposal-row-${occurrenceId('1')}"]`).length, 1);
  assert.equal(groups[0].members.length, 2);
  const alone = render([group('a', [introduction])]);
  assert.equal(alone(`article[id="proposal-row-${occurrenceId('a')}"]`).length, 1);
  introduction.reading.compact.proposal.bidder = 'Party 2';
  assert.equal(render(groups)(`article[id="proposal-row-${occurrenceId('a')}"]`).length, 1);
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
  assert.match(html, /Key negotiated points and party positions/);
  assert.match(html, /Reverse termination fee revised/);
  assert.match(html, /Disclosed agreement information/);
  assert.match(html, /source disclosure does not mean that the signed document is held/);
  assert.doesNotMatch(html, /Adviser fee/);
  assert.match(html, new RegExp(`view=account#${encodeURIComponent(occurrenceId('4'))}`));
  assert.match(html, /Return to event and sources/);
  assert.match(html, /Change to proposal/);
});

test('documents present supported recorded Metsera positions by exact subject without inventing links', () => {
  const findings = new Map(metseraPositions.findings.map(row =>
    [row.candidate_id, row.concept_fit.state]));
  const candidates = metseraPositions.candidates.filter(candidate =>
    candidate.concept_id === 'negotiation.event' && findings.get(candidate.candidate_id) === 'SUPPORTED');
  const groups = candidates.map((candidate, index) => {
    const account = projectOrdinaryEventAccount(candidate.concept_id, candidate.value);
    return group(String(index + 7), [{
      ...member(String(index + 7), candidate.concept_id,
        projectReadingRecord(candidate)), qualifiers: account.qualifiers
    }]);
  });
  const html = renderToStaticMarkup(React.createElement(DocumentsView,
    { groups, complete: true, styles, timelineHref }));
  for (const candidate of candidates) {
    assert.match(html, new RegExp(candidate.value.subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(html, new RegExp(candidate.value.disclosed_position
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    for (const condition of candidate.value.conditions) {
      assert.match(html, new RegExp(condition.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
  }
  assert.match(html, /Negotiated point navigation/);
  assert.match(html, /Matching subjects organise this view only/);
  assert.match(html, /Full saved detail/);
  assert.doesNotMatch(html, /Change to proposal/);
  assert.doesNotMatch(html, /changed from|earlier position|later position/i);
  for (let index = 0; index < candidates.length; index++) {
    assert.match(html, new RegExp(`view=account#${encodeURIComponent(occurrenceId(String(index + 7)))}`));
  }
});

test('documents retain exact NDA terms and named execution-version disclosures only', () => {
  const rows = documentSections([
    group('a', [member('a', 'confidentiality.standstill_terms', {
      heading: 'Confidentiality terms', lead: 'The agreements did not contain standstills.',
      bullets: [], topic: 'Standstill provisions' })]),
    group('b', [member('b', 'process.material_event', { heading: 'Material event',
      lead: 'Counterparties received diligence materials.', bullets: [],
      topic: 'Access to due diligence materials' })]),
    group('c', [member('c', 'process.material_event', { heading: 'Material event',
      lead: 'Execution versions contained specific exceptions.', bullets: [],
      topic: 'Exceptions to the definition of Company Material Adverse Effect' })]),
    group('d', [member('d', 'process.material_event', { heading: 'Material event',
      lead: 'An unrelated process event.', bullets: [], topic: 'Unrelated process event' })])
  ]);
  assert.deepEqual(rows.ndas.map(row => row.occurrenceId), [occurrenceId('a'), occurrenceId('b')]);
  assert.deepEqual(rows.terms.map(row => row.occurrenceId), [occurrenceId('c')]);
  assert.equal(Object.values(rows).flat().some(row => row.occurrenceId === occurrenceId('d')), false);
});

test('documents browse exact initial and execution disclosures together without claiming resolution', () => {
  const sections = documentSections([
    group('a', [member('a', 'negotiation.event', { heading: 'Negotiation',
      lead: 'Pfizer’s initial agreement provisions required a 4% termination fee.', bullets: [],
      topic: 'Metsera termination fee' })]),
    group('b', [member('b', 'negotiation.event', { heading: 'Negotiation',
      lead: 'A 3.7% fee was reflected in the shared execution versions.', bullets: [],
      topic: 'Termination fee' })]),
    group('c', [member('c', 'negotiation.event', { heading: 'Negotiation',
      lead: 'A same-day discussion mentioned a fee.', bullets: [], topic: 'Termination fee' })])
  ]);
  const topics = negotiatedTopics(sections.terms);
  assert.equal(topics.length, 1);
  assert.equal(topics[0].label, 'Termination fee');
  assert.deepEqual(topics[0].rows.map(row => row.phaseLabel),
    ['Initial disclosed provision', 'Execution-version disclosure', null]);
  const html = renderToStaticMarkup(React.createElement(DocumentsView,
    { groups: [group('a', [member('a', 'negotiation.event', { heading: 'Negotiation',
      lead: 'Pfizer’s initial agreement provisions required a 4% termination fee.', bullets: [],
      topic: 'Metsera termination fee' })]), group('b', [member('b', 'negotiation.event', {
      heading: 'Negotiation', lead: 'A 3.7% fee was reflected in the shared execution versions.',
      bullets: [], topic: 'Termination fee' })])], complete: true, styles, timelineHref }));
  assert.match(html, /Initial disclosed provision/);
  assert.match(html, /Execution-version disclosure/);
  assert.doesNotMatch(html, /resolved|superseded|agreed change/i);
});

test('documents use a neutral MAE family without narrowing the execution disclosure', () => {
  const sections = documentSections([
    group('a', [member('a', 'negotiation.event', { heading: 'Negotiation',
      lead: 'The initial agreement provisions addressed regulatory matters.', bullets: [],
      topic: 'Regulatory matters in the definition of Company Material Adverse Effect' })]),
    group('b', [member('b', 'process.material_event', { heading: 'Material event',
      lead: 'Execution versions contained specific exceptions.', bullets: [],
      topic: 'Exceptions to the definition of Company Material Adverse Effect' })])
  ]);
  const topics = negotiatedTopics(sections.terms);
  assert.equal(topics.length, 1);
  assert.equal(topics[0].label, 'Company Material Adverse Effect');
  assert.deepEqual(topics[0].rows.map(row => row.subject), [
    'Regulatory matters in the definition of Company Material Adverse Effect',
    'Exceptions to the definition of Company Material Adverse Effect'
  ]);
});

test('document topics combine exact subjects only and label proposal changes neutrally', () => {
  const rows = documentSections([group('a', [
    member('a', 'negotiation.event', { heading: 'Negotiation',
      lead: 'Party 1 stated its position.', bullets: [], topic: 'Termination fee' }),
    member('b', 'negotiation.event', { heading: 'Negotiation',
      lead: 'Metsera stated its position.', bullets: [], topic: 'Termination fee' }),
    member('c', 'negotiation.event', { heading: 'Negotiation',
      lead: 'Party 2 stated its position.', bullets: [], topic: 'termination fee' })
  ]), group('d', [member('d', 'bid.change', { heading: 'Proposal change',
    lead: 'A possible change was flagged.', bullets: [], topic: 'Price' }, true)])]).terms;
  const topics = negotiatedTopics(rows);
  assert.equal(topics.length, 3);
  assert.deepEqual(topics[0].rows.map(row => row.occurrenceId),
    [occurrenceId('a'), occurrenceId('b')]);
  const html = renderToStaticMarkup(React.createElement(DocumentsView,
    { groups: [group('d', [member('d', 'bid.change', { heading: 'Proposal change',
      lead: 'A possible change was flagged.', bullets: [], topic: 'Price' }, true)])],
    complete: true, styles, timelineHref }));
  assert.match(html, /Change to proposal/);
  assert.doesNotMatch(html, /Supported change/);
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

test('board meetings expose exact return anchors and a compact saved-topic overview', () => {
  const first = group('a', [
    member('a', 'meeting.occurrence', { heading: 'Board meeting', lead: 'The board met.',
      bullets: [] }),
    member('b', 'meeting.attendance', { heading: 'Attendance', lead: 'A director attended.',
      bullets: [], participants: ['Director A'] }),
    member('c', 'adviser.advice', { heading: 'Adviser advice', lead: 'Advice was received.',
      bullets: [], topic: 'Regulatory matters' }),
    member('d', 'governance.decision', { heading: 'Approved next steps',
      lead: 'The board approved next steps.', bullets: [], topic: 'Process steps' })
  ]);
  first.topics = [
    { key: 'regulatory', label: 'Regulatory matters', group_count: 2 },
    { key: 'regulatory-copy', label: 'Regulatory matters', group_count: 1 }
  ];
  first.members[2].qualifiers = [{ field: 'recipient', text: 'Recipient not stated' }];
  const second = group('e', [member('e', 'meeting.occurrence', {
    heading: 'Committee meeting', lead: 'The committee met.', bullets: [] })]);
  second.timing = { state: 'EXACT_DATE', label: '2025-09-12', sort_key: '2025-09-12' };
  second.topics = [{ key: 'regulatory', label: 'Regulatory matters', group_count: 2 }];
  const overview = boardMeetingOverview(require('../components/storylines/BoardMeetingsView')
    .boardMeetingRows([first, second]));
  assert.deepEqual(overview[0].labels,
    ['Regulatory matters', 'Process steps', 'Approved next steps']);
  const html = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [first, second], complete: true, styles, timelineHref }));
  assert.doesNotMatch(html, /aria-label="Meeting overview"/);
  assert.equal((html.match(/aria-label="Meeting summary"/g) || []).length, 2);
  assert.ok(html.includes(`id="board-meeting-${occurrenceId('a')}"`));
  assert.ok(html.includes(`id="board-record-${occurrenceId('b')}"`));
  assert.ok(html.includes(`id="board-record-${occurrenceId('c')}"`));
  assert.match(html, /Later saved topic: Regulatory matters, Sep 12, 2025/);
  assert.match(html, /Earlier saved topic: Regulatory matters, Sep 10, 2025/);
  assert.match(html, /Recipient not stated/);
  assert.doesNotMatch(html, /continued|resolved|superseded/i);
  const opened = [];
  const link = BoardEventLink({ occurrenceId: occurrenceId('c'),
    returnAnchor: `board-record-${occurrenceId('c')}`,
    onOpenTimeline: (...args) => opened.push(args) });
  link.props.onClick({ button: 0, preventDefault() {} });
  assert.deepEqual(opened,
    [[occurrenceId('c'), `board-record-${occurrenceId('c')}`]]);
});

test('meeting summaries use filtered rows and omit a generic action label beside its topic', () => {
  const meeting = group('a', [
    member('a', 'meeting.occurrence', { heading: 'Board meeting', lead: 'The board met.',
      bullets: [] }),
    member('b', 'governance.decision', { heading: 'Governance action',
      lead: 'The board acted.', bullets: [], topic: 'Regulatory response' })
  ]);
  meeting.topics = [{ key: 'saved:response', label: 'Regulatory response', group_count: 1 }];
  const html = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [meeting], complete: true, styles, timelineHref,
      filterState: { query: 'no match', topic: '' } }));
  assert.doesNotMatch(html, /aria-label="Meeting summary"/);
  const visible = renderToStaticMarkup(React.createElement(BoardMeetingsView,
    { groups: [meeting], complete: true, styles, timelineHref,
      filterState: { query: '', topic: 'Regulatory response' } }));
  assert.match(visible, /aria-label="Meeting summary"/);
  assert.equal((visible.match(/Governance action/g) || []).length, 0);
});

test('same-topic meeting labels remain neutral unless both dates are exact and different', () => {
  const exact = date => ({ state: 'EXACT_DATE', label: date, sort_key: date });
  assert.equal(sameTopicMeetingLabel('Topic', exact('2025-09-10'), exact('2025-09-12')),
    'Later saved topic: Topic, Sep 12, 2025');
  assert.equal(sameTopicMeetingLabel('Topic', exact('2025-09-10'), exact('2025-09-10')),
    'Same saved topic: Topic, Sep 10, 2025');
  assert.equal(sameTopicMeetingLabel('Topic', { state: 'DATE_RANGE', label: 'September 2025' },
    exact('2025-09-12')), 'Same saved topic: Topic, Sep 12, 2025');
});
