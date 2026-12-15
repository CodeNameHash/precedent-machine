'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const cheerio = require('cheerio');
require.extensions['.css'] = module => { module.exports = new Proxy({}, {
  get: (_target, key) => String(key)
}); };
const { ReadingDealAccount, RelatedHistory, loadRelatedHistoryPreview, relatedPreviewRows,
  scrollToReadingOccurrence }
  = require('../components/storylines/ReadingDealAccount');
const { ChronologicalOccurrence, CompactReading, ReadingTokens,
  positionRelatedHistoryPreview, activateRelatedHistoryPreview,
  deactivateRelatedHistoryPreview }
  = require('../components/storylines/ChronologicalDealAccount');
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
  inspectionLoader: () => { throw new Error('INSPECTION_MUST_NOT_LOAD'); },
  loadComments: () => { throw new Error('COMMENTS_MUST_NOT_LOAD'); }, saveComment: () => {} };

function interactiveReadingGroup() {
  let active = null;
  const reactPath = require.resolve('react');
  const original = require('react');
  const cached = require.cache[reactPath];
  const fake = { ...original,
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity)
        .filter(value => value !== false && value !== null && value !== undefined) };
    },
    useState(initial) { return active.useState(initial); },
    useRef(initial) { return active.useRef(initial); }
  };
  cached.exports = fake;
  const componentPath = require.resolve('../components/storylines/ReadingDealAccount');
  delete require.cache[componentPath];
  const loaded = require(componentPath);
  cached.exports = original;
  delete require.cache[componentPath];
  function create(Component, props) {
    const states = [];
    const refs = [];
    let stateCursor = 0;
    let refCursor = 0;
    const harness = {
      useState(initial) {
        const index = stateCursor++;
        if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
        return [states[index], value => { states[index] = typeof value === 'function'
          ? value(states[index]) : value; }];
      },
      useRef(initial) {
        const index = refCursor++;
        if (!refs[index]) refs[index] = { current: initial };
        return refs[index];
      },
      render() {
        stateCursor = 0; refCursor = 0; active = harness;
        try { return Component(props); } finally { active = null; }
      }
    };
    return harness;
  }
  return { ...loaded, create };
}

function treeNodes(root, predicate, found = []) {
  if (!root || typeof root !== 'object') return found;
  if (predicate(root)) found.push(root);
  for (const child of root.children || []) treeNodes(child, predicate, found);
  return found;
}

function treeText(root) {
  if (typeof root === 'string' || typeof root === 'number') return String(root);
  return (root?.children || []).map(treeText).join('');
}

const tick = () => new Promise(resolve => setImmediate(resolve));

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

test('a proposal value previews its exact related history before click pins the sidebar', () => {
  const token = { kind: 'VALUE', text: '$21.13 per share' };
  const selected = [];
  const buttons = ReadingTokens({ tokens: [token], styles,
    onToken: value => selected.push(value), previewIdPrefix: 'proposal-one',
    previewForToken: () => ({ label: 'Party 1 proposals', group_count: 8,
      unresolved: true, rows: [{ date: 'Jan 23, 2025', text: '$21.13 per share',
        unresolved: false, unknown: false }, { date: 'Aug 15, 2025', text: 'Revised proposal',
        unresolved: true, unknown: false }] }),
  onPreviewToken: value => selected.push(['preview', value]) });
  const button = buttons[0];
  assert.equal(button.type, 'button');
  assert.equal(button.props['aria-describedby'], 'proposal-one-0-related-history');
  assert.equal(button.props['aria-label'],
    'Show proposals: $21.13 per share. Party 1 proposals, 8 saved events. Some items need review. Jan 23, 2025: $21.13 per share Aug 15, 2025: Unconfirmed: Revised proposal Click to open and pin the full history sidebar.');
  const preview = button.props.children[1];
  assert.equal(preview.type, 'span');
  assert.equal(preview.props.id, 'proposal-one-0-related-history');
  assert.equal(preview.props.role, 'tooltip');
  const previewHtml = renderToStaticMarkup(preview);
  assert.match(previewHtml, /Party 1 proposals/);
  assert.match(previewHtml, /8 saved events/);
  assert.match(previewHtml, /Jan 23, 2025.*\$21.13 per share/);
  assert.match(previewHtml, /Aug 15, 2025.*Unconfirmed:.*Revised proposal/);
  let blurred = 0;
  const attributes = new Map();
  const currentTarget = { blur() { blurred++; },
    setAttribute(name, value) { attributes.set(name, value); },
    removeAttribute(name) { attributes.delete(name); } };
  button.props.onKeyDown({ key: 'Escape', currentTarget });
  assert.equal(blurred, 1);
  assert.equal(attributes.get('data-history-dismissed'), 'true');
  button.props.onMouseLeave({ currentTarget });
  assert.equal(attributes.has('data-history-dismissed'), false);
  button.props.onMouseEnter({ currentTarget });
  button.props.onClick({ currentTarget });
  assert.deepEqual(selected, [['preview', token], token]);
});

test('related history placement clamps both viewport edges and updates on resize', () => {
  let bounds = { left: -45, right: 235 };
  const properties = new Map();
  const listeners = new Map();
  let disconnected = 0;
  const tooltip = { getBoundingClientRect: () => bounds };
  const view = { ResizeObserver: class {
    constructor(callback) { this.callback = callback; }
    observe() {}
    disconnect() { disconnected += 1; }
  }, addEventListener(name, callback) { listeners.set(name, callback); },
  removeEventListener(name, callback) {
    if (listeners.get(name) === callback) listeners.delete(name);
  } };
  const trigger = { ownerDocument: { documentElement: { clientWidth: 390 }, defaultView: view },
    querySelector: () => tooltip, removeAttribute() {}, style: {
      removeProperty(name) { properties.delete(name); },
      setProperty(name, value) { properties.set(name, value); }
    } };
  activateRelatedHistoryPreview(trigger, 'hover');
  assert.equal(properties.get('--reading-history-shift'), '61px');
  bounds = { left: 200, right: 480 };
  listeners.get('resize')();
  assert.equal(properties.get('--reading-history-shift'), '-106px');
  bounds = { left: 40, right: 320 };
  positionRelatedHistoryPreview(trigger);
  assert.equal(properties.has('--reading-history-shift'), false);
  deactivateRelatedHistoryPreview(trigger, 'hover');
  assert.equal(listeners.has('resize'), false);
  assert.equal(disconnected, 1);
});

test('inactive history tooltips do not affect layout and placement changes do not animate', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname,
    '../components/storylines/ScopedSaleProcessView.module.css'), 'utf8');
  const previewRule = css.match(/\.readingHistoryPreview\s*\{([^}]+)\}/)[1];
  assert.match(previewRule, /display:\s*none/);
  assert.doesNotMatch(previewRule, /transition:[^;]*transform/);
  assert.match(css, /:focus-visible \.readingHistoryPreview\s*\{\s*display:\s*block/);
});

test('the bounded preview contains only members in the exact saved relationship', () => {
  const topic = { key: 'cvr-efforts', label: 'CVR efforts', group_count: 2,
    occurrence_ids: [id(1)] };
  const included = member(1, 'negotiation.event', 'Negotiation', 'No efforts commitment.');
  included.has_review_issue = true; included.scope_unknown = true;
  const excluded = member(2, 'bid.proposal', 'Proposal', 'Unrelated proposal.');
  const omitted = member(3, 'negotiation.event', 'Negotiation', 'No saved warning.');
  topic.occurrence_ids.push(omitted.occurrence_id);
  const rows = relatedPreviewRows({ groups: [{ timing: { state: 'EXACT_DATE',
    label: '2025-08-16', sort_key: '2025-08-16' }, topics: [topic],
  members: [included, excluded, omitted] }] }, topic);
  assert.deepEqual(rows, [{ date: 'Aug 16, 2025', text: 'No efforts commitment.',
    unresolved: true, unknown: true }, { date: 'Aug 16, 2025', text: 'No saved warning.',
    unresolved: false, unknown: false }]);
});

test('hover preview reads one page with the exact saved scope and relationship', async () => {
  const topic = { key: 'cvr-efforts', label: 'CVR efforts', group_count: 2,
    occurrence_ids: [id(1)] };
  const binding = { jobId: 'job', accountId: 'account', snapshotId: 'snapshot',
    readScope: { storyline_release_id: 'release' }, timelineScope: 'background' };
  const calls = [];
  const page = { groups: [] };
  assert.equal(await loadRelatedHistoryPreview(binding, topic, async input => {
    calls.push(input); return page;
  }), page);
  assert.deepEqual(calls, [{ ...binding, filter: { bidder: '', event: '', topic: 'cvr-efforts' },
    cursor: null }]);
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

test('a tracked topic exposes a hover and focus preview while click still selects the sidebar', () => {
  const proposal = member(1, 'bid.proposal', 'Non-binding proposal', 'Party 1 proposed $21.13.');
  proposal.has_review_issue = true;
  proposal.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Non-binding proposal' },
    { kind: 'TEXT', text: 'at' }, { kind: 'VALUE', text: '$21.13 per share' }] }] };
  const selected = [];
  const group = { group_id: proposal.occurrence_id, heading: proposal.heading,
    timing: { state: 'EXACT_DATE', label: '2025-01-23', sort_key: '2025-01-23' },
    members: [proposal], tags: ['Bid'], summary_links: [], topics: [{
      key: 'bids:Party 1', label: 'Party 1 proposals', group_count: 8,
      occurrence_ids: [proposal.occurrence_id] }] };
  const html = renderToStaticMarkup(React.createElement(
    require('../components/storylines/ReadingDealAccount').ReadingEventGroup,
    { group, styles, draft: true, readScope: {}, ...loaders, onToken() {},
      onTopic: topic => selected.push(topic) }));
  const $ = cheerio.load(html);
  const triggers = $('[aria-label*="Click to open and pin the full history sidebar"]');
  assert.equal(triggers.length, 2);
  assert.equal($('[role="tooltip"]').length, 2);
  assert.match(triggers.first().attr('aria-label'), /Some items need review/);
  assert.match(triggers.last().text(), /Party 1 proposals · 8/);
  assert.ok(!html.includes('role="dialog"'));
});

test('one meeting exposes determinations and attendees while keeping discussion in one disclosure', () => {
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
  const $ = cheerio.load(html);
  assert.equal((html.match(/>Board meeting</g) || []).length, 1);
  assert.ok(html.includes('aria-label="Comments: Jan 23, 2025, Board meeting"'));
  const disclosure = $('[data-event-kind="board"] > details.meetingMore');
  assert.equal(disclosure.length, 1);
  assert.equal(disclosure.attr('open'), undefined);
  assert.equal(disclosure.children('summary').text(), 'Meeting details: 1 discussion');
  assert.deepEqual(disclosure.find('h3').map((_index, node) => $(node).text()).get(),
    ['Discussion']);
  assert.equal($('[data-event-kind="board"] > header [role="group"][aria-label="Attendees"]').length, 1);
  assert.equal(disclosure.text().includes('Authorised discussions.'), false);
  assert.equal($('[data-event-kind="board"] > [aria-label="Determinations"]').text().includes(
    'Authorised discussions.'), true);
  assert.match(html, /role="group" aria-label="Event review controls"/);
  assert.match(html, /href="#deal-timeline">Skip to events<\/a>/);
  assert.match(html, /href="#deal-timeline-end">Skip past events<\/a>/);
  assert.match(html, /id="deal-timeline" tabindex="-1"/);
  assert.match(html, /id="deal-timeline-end" tabindex="-1"/);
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

test('verified proposal grouping keeps one saved calculation inside the bid display', () => {
  const proposal = member(1, 'bid.proposal', 'Non-binding proposal', 'Party 2 made a proposal.');
  proposal.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Non-binding proposal' }, { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Party 2', role: 'BIDDER' }
  ] }], proposal: { bidder: 'Party 2', components: [] } };
  const premium = member(2, 'process.consideration_calculation', 'Consideration calculation',
    '53% premium.');
  premium.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Premium' }, { kind: 'VALUE', text: '53%' }
  ] }], calculation: { kind: 'PREMIUM', display: '53%',
    subject: 'Premium of upfront consideration in the proposal' } };
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [{ group_id: proposal.occurrence_id, heading: proposal.heading,
    timing: { state: 'EXACT_DATE', label: '2025-08-16', sort_key: '2025-08-16' },
    members: [proposal, premium], tags: ['Bid'], topics: [] }],
  filter: { bidder: '', event: '', topic: '' }, filter_options: { bidders: [], events: [] },
  total_groups: 1, matching_groups: 1, total_records: 2, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  const $ = cheerio.load(html);
  assert.equal($('[role="group"][aria-label="Bid economics"]').text(),
    'Premium 53%Premium of upfront consideration in the proposal');
  assert.equal($('[data-event-kind="proposal"] > .readingSummary').length, 2);
  assert.equal($('[data-event-kind="proposal"] > .readingSummary').eq(1).text(), '');
  assert.equal((html.match(/data-occurrence-id=/g) || []).length, 2);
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

test('a proposal summary keeps limiting conditions and moves repeated detail behind one control', () => {
  const proposal = member(1, 'bid.proposal', 'Non-binding proposal',
    'Pfizer proposed to acquire Metsera for up to $39.00 per share.');
  proposal.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Non-binding proposal' },
    { kind: 'TEXT', text: 'from' }, { kind: 'PARTY', text: 'Pfizer' },
    { kind: 'TEXT', text: 'at' }, { kind: 'VALUE', text: 'up to $39.00 per share' }
  ] }, { kind: 'DETAILS', items: [
    'Consideration: same terms as the prior proposal except revised milestones.',
    'A second long milestone description.'
  ] }, { kind: 'QUALIFICATIONS', items: [
    'Subject to completion of due diligence.',
    'Unless price improved, Metsera would proceed with its IPO.',
    'Party 1 proposed, but did not enter, exclusivity.'
  ] }], proposal: { bidder: 'Pfizer', per_share: { display: 'up to $39.00 per share' },
    aggregate: null, stated_terms: 'Up to $39.00 per share.', components: [] } };
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [{ group_id: id(1), heading: 'Non-binding proposal',
    timing: { state: 'EXACT_DATE', label: '2025-08-11', sort_key: '2025-08-11' },
    members: [proposal], tags: ['Bid'], topics: [] }],
  filter: { bidder: '', event: '', topic: '' }, filter_options: { bidders: [], events: [] },
  total_groups: 1, matching_groups: 1, total_records: 1, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.equal((html.match(/>Non-binding proposal</g) || []).length, 1);
  assert.ok(html.includes('Subject to completion of due diligence.'));
  assert.ok(html.includes('Unless price improved, Metsera would proceed with its IPO.'));
  assert.ok(html.includes('Party 1 proposed, but did not enter, exclusivity.'));
  assert.ok(!html.includes('A second long milestone description.'));
  assert.ok(html.includes('Full proposal terms in Details'));
  assert.ok(!html.includes('Pfizer proposed to acquire Metsera'));
});

test('an unparsed consideration stays visible while its longer record remains in Details', () => {
  const proposal = member(1, 'bid.proposal', 'Proposal', 'Pfizer made a proposal.');
  proposal.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Proposal' }, { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Pfizer' }
  ] }, { kind: 'DETAILS', items: ['Consideration: $47.50 cash', 'Long repeated source detail.'] },
  { kind: 'QUALIFICATIONS', items: ['Subject to due diligence.'] }],
  proposal: { bidder: 'Pfizer', per_share: null, aggregate: null,
    stated_terms: '$47.50 cash', components: [] } };
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [{ group_id: proposal.occurrence_id, heading: proposal.heading,
    timing: { state: 'EXACT_DATE', label: '2025-08-11', sort_key: '2025-08-11' },
    members: [proposal], tags: ['Bid'], topics: [] }],
  filter: { bidder: '', event: '', topic: '' }, filter_options: { bidders: [], events: [] },
  total_groups: 1, matching_groups: 1, total_records: 1, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.equal((html.match(/Consideration: \$47\.50 cash/g) || []).length, 1);
  assert.ok(html.includes('Subject to due diligence.'));
  assert.ok(!html.includes('Long repeated source detail.'));
  assert.ok(html.includes('Full proposal terms in Details'));
});

test('an unparsed revised CVR consideration remains exact in the compact proposal', () => {
  const consideration = 'Same terms as the August 16 Party 2 Proposal, except revised CVR milestones: '
    + '$2.50 upon first dosing and $15.00 upon BLA approval.';
  const proposal = member(1, 'bid.proposal', 'Non-binding proposal', 'Party 2 revised its proposal.');
  proposal.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Non-binding proposal' }, { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Party 2' }
  ] }, { kind: 'DETAILS', items: [`Consideration: ${consideration}`] }],
  proposal: { bidder: 'Party 2', per_share: null, aggregate: null,
    stated_terms: consideration, components: [] } };
  const html = renderToStaticMarkup(React.createElement(CompactReading, {
    reading: proposal.reading, styles, onOpenDetails() {} }));
  assert.equal((html.match(new RegExp(consideration.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))
    || []).length, 1);
  assert.ok(html.includes('Full proposal terms in Details'));
  const expanded = renderToStaticMarkup(React.createElement(CompactReading, {
    reading: proposal.reading, styles }));
  assert.equal((expanded.match(new RegExp(consideration.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))
    || []).length, 1);
});

test('a plural unpriced proposal introduction stays structural beside its priced child', () => {
  const introduction = member(1, 'bid.proposal', 'Non-binding proposal',
    'Pfizer made a proposal to acquire Metsera.');
  introduction.has_review_issue = true;
  introduction.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Non-binding proposal' }, { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Pfizer', role: 'BIDDER' }
  ] }], proposal: { bidder: 'Pfizer', per_share: null, aggregate: null,
    stated_terms: null, components: [] } };
  const priced = member(2, 'bid.proposal', 'Non-binding proposal',
    'Pfizer proposed to acquire Metsera for up to $39.00 per share.');
  priced.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Non-binding proposal' }, { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Pfizer', role: 'BIDDER' }, { kind: 'TEXT', text: 'at' },
    { kind: 'VALUE', text: 'up to $39.00 per share' }
  ] }], proposal: { bidder: 'Pfizer', per_share: { display: 'up to $39.00 per share' },
    aggregate: null, stated_terms: 'Up to $39.00 per share.', components: [] } };
  const condition = member(3, 'negotiation.event', 'Bid condition',
    'Pfizer required voting and support agreements as a condition to signing.');
  condition.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Bid condition' },
    { kind: 'DETAIL', text: condition.reading.lead }
  ] }, { kind: 'DETAILS', items: ['A longer source-shaped repetition of that condition.'] }] };
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [{ group_id: id(1), heading: 'Non-binding proposal',
    timing: { state: 'EXACT_DATE', label: '2025-08-11', sort_key: '2025-08-11' },
    members: [introduction, priced, condition], tags: ['Bid'], topics: [] }],
  filter: { bidder: '', event: '', topic: '' }, filter_options: { bidders: [], events: [] },
  total_groups: 1, matching_groups: 1, total_records: 3, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.equal((html.match(/>Non-binding proposal</g) || []).length, 1);
  assert.ok(html.includes('up to $39.00 per share'));
  assert.ok(html.includes('required voting and support agreements'));
  assert.ok(!html.includes('A longer source-shaped repetition'));
  assert.equal((html.match(/data-occurrence-id=/g) || []).length, 3);
  assert.ok(html.includes('>Review issue</button>'));
});

test('a flagged event offers review in its exact event panel', () => {
  const proposal = member(1, 'bid.proposal', 'Non-binding proposal', 'A proposal was made.');
  proposal.has_review_issue = true;
  proposal.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Non-binding proposal' }, { kind: 'TEXT', text: 'from' },
    { kind: 'PARTY', text: 'Party 1' }
  ] }] };
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [{ group_id: id(1), heading: 'Non-binding proposal',
    timing: { state: 'EXACT_DATE', label: '2025-08-11', sort_key: '2025-08-11' },
    members: [proposal], tags: ['Bid'], topics: [] }],
  filter: { bidder: '', event: '', topic: '' }, filter_options: { bidders: [], events: [] },
  total_groups: 1, matching_groups: 1, total_records: 1, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.ok(html.includes('>Review issue</button>'));
  assert.ok(html.includes('aria-controls="event-review-'));
  assert.ok(html.includes('Unconfirmed: unresolved issue.'));
  assert.ok(html.indexOf('Unconfirmed: unresolved issue.') < html.indexOf('>Non-binding proposal<'));
  assert.ok(!html.includes('This event record has an unresolved issue. Do not treat it as confirmed.'));
});

test('source-linked contacts use one purpose line with every named party and retain every anchor', () => {
  const parties = ['Party 4', 'Party 6', 'Party 3', 'Party 7'];
  const members = parties.map((party, index) => {
    const row = member(index + 1, 'contact.event', 'Contact',
      `Metsera advisers and ${party} discussed a potential transaction.`,
      `${party}’s interest in exploring a potential strategic transaction with Metsera`);
    row.reading.participants = ['representatives of Metsera’s financial advisors', party];
    return row;
  });
  const group = { group_id: members[0].occurrence_id, heading: 'Contact',
    timing: { state: 'EXACT_DATE', label: '2025-09-10', sort_key: '2025-09-10' },
    members, tags: ['Contact'], topics: [], summary_links: members.slice(1).map(row => ({
      basis: 'EXPLICIT_EACH_OF_CONTACT_LIST', anchor_occurrence_id: members[0].occurrence_id,
      child_occurrence_id: row.occurrence_id })) };
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [group], filter: { bidder: '', event: '', topic: '' },
    filter_options: { bidders: [], events: [] }, total_groups: 1, matching_groups: 1,
    total_records: 4, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.equal((html.match(/>Contact<\/button>/g) || []).length, 1);
  for (const party of parties) assert.equal((html.match(new RegExp(`>${party}<`, 'g')) || []).length, 1);
  assert.equal((html.match(/data-occurrence-id=/g) || []).length, 4);
  assert.equal((html.match(/>representatives of Metsera’s financial advisors</g) || []).length, 1);
  assert.ok(html.indexOf('>Party 3<') < html.indexOf('>Party 4<'));
  assert.ok(html.indexOf('>Party 4<') < html.indexOf('>Party 6<'));
  assert.ok(html.indexOf('>Party 6<') < html.indexOf('>Party 7<'));
  assert.ok(html.includes('interest in exploring a potential strategic transaction with Metsera'));
  assert.ok(!html.includes('Metsera advisers and Party 6 discussed'));
});

test('source-linked contacts remain individually visible when their purposes cannot combine', () => {
  const first = member(1, 'contact.event', 'Contact', 'Party 4 discussed a transaction.',
    'Party 4’s interest in a transaction');
  const second = member(2, 'contact.event', 'Contact', 'Party 6 discussed financing.',
    'Party 6’s interest in financing');
  first.reading.participants = ['Metsera adviser', 'Party 4'];
  second.reading.participants = ['Metsera adviser', 'Party 6'];
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [{ group_id: first.occurrence_id, heading: 'Contact',
    timing: { state: 'EXACT_DATE', label: '2025-09-10', sort_key: '2025-09-10' },
    members: [first, second], tags: ['Contact'], topics: [], summary_links: [{
      basis: 'EXPLICIT_EACH_OF_CONTACT_LIST', anchor_occurrence_id: first.occurrence_id,
      child_occurrence_id: second.occurrence_id }] }],
  filter: { bidder: '', event: '', topic: '' }, filter_options: { bidders: [], events: [] },
  total_groups: 1, matching_groups: 1, total_records: 2, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.ok(html.includes('Party 4 discussed a transaction.'));
  assert.ok(html.includes('Party 6 discussed financing.'));
  assert.equal((html.match(/data-occurrence-id=/g) || []).length, 2);
});

test('source-linked proposal changes fold into the proposal but entered exclusivity stays separate', () => {
  const proposal = member(1, 'bid.proposal', 'Non-binding proposal', 'Party 2 revised its proposal.');
  const change = member(2, 'bid.change', 'Bid change', 'The CVR milestones changed.');
  const proposed = member(3, 'exclusivity.proposed_term_change', 'Proposed exclusivity change',
    'Party 2 proposed a shorter exclusivity period.');
  const entered = member(4, 'exclusivity.entered', 'Exclusivity entered',
    'Metsera and Party 2 entered exclusivity.');
  const members = [proposal, change, proposed, entered];
  const group = { group_id: proposal.occurrence_id, heading: proposal.heading,
    timing: { state: 'EXACT_DATE', label: '2025-08-17', sort_key: '2025-08-17' },
    members, tags: ['Bid'], topics: [], summary_links: [{
      basis: 'EXACT_REVISED_PROPOSAL_RECORD', anchor_occurrence_id: proposal.occurrence_id,
      child_occurrence_id: change.occurrence_id }, {
      basis: 'EXPLICIT_PROPOSAL_EXCLUSIVITY_TERM', anchor_occurrence_id: proposal.occurrence_id,
      child_occurrence_id: proposed.occurrence_id }] };
  const account = { ordinary_chronological_account_id: 'account', analysis_snapshot_id: 'snapshot',
    read_scope: {}, coverage: { qualification: 'UNQUALIFIED_DRAFT', status: 'COMPLETE' } };
  const page = { groups: [group], filter: { bidder: '', event: '', topic: '' },
    filter_options: { bidders: [], events: [] }, total_groups: 1, matching_groups: 1,
    total_records: 4, next_cursor: null };
  const html = renderToStaticMarkup(React.createElement(ReadingDealAccount, {
    account, initialReadingPage: page, jobId: 'job', styles, ...loaders }));
  assert.ok(html.includes('Party 2 revised its proposal.'));
  assert.ok(!html.includes('The CVR milestones changed.'));
  assert.ok(html.includes('Party 2 proposed a shorter exclusivity period.'));
  assert.ok(html.includes('Metsera and Party 2 entered exclusivity.'));
  assert.equal((html.match(/data-occurrence-id=/g) || []).length, 4);
});

test('review issue loads only the selected member and keeps exact row panels mounted', async () => {
  const { ReadingEventGroup, create } = interactiveReadingGroup();
  const first = member(1, 'bid.proposal', 'Proposal A', 'First proposal.');
  const second = member(2, 'bid.proposal', 'Proposal B', 'Second proposal.');
  first.has_review_issue = true; second.has_review_issue = true;
  first.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Proposal A' }] }] };
  second.reading.compact = { sections: [{ kind: 'SUMMARY', tokens: [
    { kind: 'CATEGORY', text: 'Proposal B' }] }, { kind: 'DETAILS', items: ['Repeated detail.'] }] };
  const calls = [];
  const view = create(ReadingEventGroup, { group: { group_id: first.occurrence_id,
    heading: 'Proposals', timing: { state: 'EXACT_DATE', label: '2025-08-11' },
    members: [first, second], tags: ['Bid'], topics: [] }, styles, draft: true, readScope: {},
  ...loaders, onToken() {}, onTopic() {}, async inspectionLoader(input) {
    calls.push(input); return { occurrence_id: input.occurrenceId, records: [{
      candidate_id: `candidate:${'3'.repeat(64)}`, concept_id: 'bid.proposal',
      exception_state: 'FLAGGED', reasons: ['The stated value needs source confirmation.'] }] };
  } });
  let tree = view.render();
  const reviewButtons = treeNodes(tree, node => node.type === 'button'
    && treeText(node) === 'Review issue');
  reviewButtons[0].props.onClick(); await tick(); tree = view.render();
  assert.deepEqual(calls, [{ occurrenceId: first.occurrence_id, expectedRecordCount: 1 }]);
  assert.ok(treeText(tree).includes('The stated value needs source confirmation.'));
  const expandedReview = treeNodes(tree, node => node.type === 'button'
    && treeText(node) === 'Review issue').map(node => node.props['aria-expanded']);
  assert.deepEqual(expandedReview, [true, false]);
  let rows = treeNodes(tree, node => typeof node.type === 'function'
    && node.type.name === 'ChronologicalOccurrence');
  assert.deepEqual(rows.map(node => node.props.controlledPanel), ['comments', null]);

  const secondSummary = treeNodes(tree, node => typeof node.type === 'function'
    && node.type.name === 'CompactReading' && node.props.reading === second.reading)[0];
  secondSummary.props.onOpenDetails(); tree = view.render();
  assert.ok(!treeText(tree).includes('The stated value needs source confirmation.'));
  rows = treeNodes(tree, node => typeof node.type === 'function'
    && node.type.name === 'ChronologicalOccurrence');
  assert.deepEqual(rows.map(node => node.props.controlledPanel), [null, 'details']);

  treeNodes(tree, node => node.type === 'button' && treeText(node) === 'Review issue')[0]
    .props.onClick(); await tick(); tree = view.render();
  treeNodes(tree, node => node.type === 'button'
    && /^Comments:/.test(node.props['aria-label'] || ''))[0].props.onClick();
  tree = view.render();
  rows = treeNodes(tree, node => typeof node.type === 'function'
    && node.type.name === 'ChronologicalOccurrence');
  assert.deepEqual(rows.map(node => node.props.controlledPanel), ['comments', 'comments']);
  assert.equal(treeNodes(tree, node => node.type === 'button'
    && /^Comments:/.test(node.props['aria-label'] || ''))[0].props['aria-expanded'], true);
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
