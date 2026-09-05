const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

function loadReviewPage() {
  const filename = path.resolve(__dirname, '../pages/admin/storyline-review.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const priorCssLoader = require.extensions['.css'];
  require.extensions['.css'] = (module) => {
    module.exports = new Proxy({}, { get: (_target, key) => String(key) });
  };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(code, filename);
    return loaded.exports;
  } finally {
    if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
    else delete require.extensions['.css'];
  }
}

function workspace() {
  const reference = { kind: 'CANDIDATE', candidate_id: 'candidate:meeting',
    concept_id: 'meeting.occurrence', evidence_span_id: 'evidence:meeting' };
  const attendance = {
    candidate_id: 'candidate:attendance', occurrence_id: 'occurrence:attendance',
    proposal: { concept_id: 'meeting.attendance', value: { meeting_reference: null,
      attendee_name: 'Metsera management', attendee_role: null },
    evidence: { quotation: 'Metsera management attended.', verification_state: 'EXACT_UNIQUE_MATCH' } },
    current_review_state: 'PROPOSED', current_value: { meeting_reference: reference,
      attendee_name: 'Metsera management', attendee_role: null },
    clarification_state: 'UNIQUE', clarification_options: [], review_blockers: [],
    exact_paragraph: 'Metsera management attended the Board meeting.',
    wider_filing_url: 'https://www.sec.gov/example', related_context: [],
    evidence_span_id: 'evidence:attendance',
    evidence_span_ids: ['evidence:attendance', 'evidence:meeting'],
    checked_references: [{ field: 'meeting_reference', index: 0,
      concept_id: 'meeting.occurrence', evidence_span_id: 'evidence:meeting' }],
    evidence_items: [
      { evidence_span_id: 'evidence:attendance', quotation: 'Metsera management attended.',
        exact_passage: 'Metsera management attended the Board meeting.' },
      { evidence_span_id: 'evidence:meeting', quotation: 'The Board met with Party 2.',
        exact_passage: 'The Board met with Party 2.', reference_contexts: [{
          unresolved_reference_id: 'reference:repeated', reported_quotation: 'the proposal',
          reported_quotation_match_count: 3, evidence_role: 'CONTEXT_ONLY'
        }] }
    ]
  };
  const entered = {
    ...attendance, candidate_id: 'candidate:entered', occurrence_id: 'occurrence:entered',
    proposal: { concept_id: 'exclusivity.entered', value: { entered_date: '2025-08-17',
      parties: ['Metsera', 'Party 2'], related_bid_reference: null, scheduled_end_at: null },
    evidence: { quotation: 'entered into exclusivity', verification_state: 'EXACT_UNIQUE_MATCH' } },
    current_value: { entered_date: '2025-08-17', parties: ['Metsera', 'Party 2'],
      related_bid_reference: null, scheduled_end_at: null }, clarification_state: 'NONE',
    checked_references: [],
    evidence_span_ids: ['evidence:entered'], evidence_items: [{ evidence_span_id: 'evidence:entered',
      quotation: 'entered into exclusivity', exact_passage: 'entered into exclusivity' }]
  };
  const unknown = {
    ...attendance, candidate_id: 'candidate:unknown', occurrence_id: 'occurrence:unknown',
    proposal: { concept_id: 'process.other', value: { raw_reference: { kind: 'PRIOR_CONTEXT',
      candidate_id: 'candidate:meeting', concept_id: 'meeting.occurrence',
      evidence_span_id: 'evidence:meeting' } },
    evidence: { quotation: 'A further process detail.', verification_state: 'EXACT_UNIQUE_MATCH' } },
    current_value: { raw_reference: { kind: 'PRIOR_CONTEXT', candidate_id: 'candidate:meeting',
      concept_id: 'meeting.occurrence', evidence_span_id: 'evidence:meeting' } },
    checked_references: [], evidence_span_ids: ['evidence:unknown'],
    evidence_items: [{ evidence_span_id: 'evidence:unknown', quotation: 'A further process detail.',
      exact_passage: 'A further process detail.' }]
  };
  const partyOneBid = {
    ...attendance, candidate_id: 'candidate:party-one-bid', occurrence_id: 'occurrence:party-one-bid',
    proposal: { concept_id: 'bid.proposal', value: { bidder: 'Party 1', target: 'Metsera',
      proposal_date: '2025-01-10', consideration: '$50.00', proposal_label: null },
    evidence: { quotation: 'Party 1 made a proposal.', verification_state: 'EXACT_UNIQUE_MATCH' } },
    current_value: { bidder: 'Party 1', target: 'Metsera', proposal_date: '2025-01-10',
      consideration: '$50.00', proposal_label: null }, clarification_state: 'NONE', checked_references: [],
    evidence_span_ids: ['evidence:party-one-bid'], evidence_items: [{ evidence_span_id: 'evidence:party-one-bid',
      quotation: 'Party 1 made a proposal.', exact_passage: 'Party 1 made a proposal.' }]
  };
  return {
    analysis_snapshot_id: 'analysis-snapshot:child', workspace_key: 'metsera-phase1c-process',
    workspace_mode: 'process_draft', store_version: 0, overlay_head_id: null,
    source_scope: null,
    process_status: { reading_status: 'PARTIAL', processed_source_unit_count: 3,
      total_source_unit_count: 95, failed_source_unit_count: 1, source_gap_count: 1,
      unresolved_reference_count: 2, context_delivery_state: 'BOUNDED', context_limit_count: 1,
      run_paused_before_next_source_unit: true },
    review_queue: [attendance, entered], draft_items: [partyOneBid, attendance, entered],
    unverified_draft_items: [unknown], accepted_items: [],
    excluded_items: [], review_comments: [], reviewed_snapshots: [], releases: [], release_views: [],
    release_pointer: { active_release_id: null, former_release_id: null }, inherited_review: null,
    base_release_view: { storyline_release_id: 'release:parent', published_at: '2026-09-05T18:00:00.000Z',
      accepted_facts: [{ candidate_id: 'candidate:parent-bid', concept_id: 'bid.proposal',
        value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-09-21', consideration: '$47.50' } }],
      trust_envelope: { trust_envelope_id: 'trust:parent' } },
    publication_summary: { status: 'BLOCKED', blockers: ['PROCESS_DRAFT_PUBLICATION_DISABLED'],
      accepted_items: [], excluded_items: [], coverage: null }
  };
}

test('process draft renders typed values, immutable links and separate parent facts', () => {
  const { default: StorylineReview, shouldLoadSourceContext } = loadReviewPage();
  const input = workspace();
  const before = structuredClone(input);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: input, unavailable: null })));
  assert.match($.root().text(), /Process draft, not published/);
  assert.match($.root().text(), /Automatic source-order draft/);
  assert.match($.root().text(), /source-linked proposals, not reviewed or published facts/i);
  const readingStatus = $('[aria-label="Source reading status"]');
  assert.match(readingStatus.text(), /Reading partial: 3 of 95 source units/);
  assert.match(readingStatus.text(), /one saved segment of the filing/);
  assert.match(readingStatus.text(), /Run paused before the next source unit/);
  assert.doesNotMatch(readingStatus.text(), /could not be processed/);
  assert.match(readingStatus.text(), /1 source gap remains/);
  assert.match(readingStatus.text(), /2 proposed links remain unresolved/);
  assert.match(readingStatus.text(), /Saved context was limited for 1 source unit/);
  const typedDraft = $('[aria-label="Typed process proposals"]');
  assert.match(typedDraft.text(), /Party 1 acquisition proposal, 2025-01-10/);
  assert.doesNotMatch(typedDraft.text(), /September 21 Pfizer proposal/);
  assert.match($.root().text(), /Not stated/);
  assert.match($.root().text(), /Context for repeated reference/);
  assert.match($.root().text(), /appears 3 times\. No occurrence was selected/);
  assert.match($.root().text(), /Metsera/);
  assert.match($.root().text(), /Party 2/);
  assert.equal($('a[href="#evidence-evidence%3Ameeting"]').length, 2);
  assert.match($.root().text(), /"kind":"PRIOR_CONTEXT"/);
  const unverified = $('[aria-label="Unverified process proposals"]');
  assert.match(unverified.text(), /Outside current categories, unverified proposals/);
  assert.equal(unverified.find('button').length, 0);
  assert.match($.root().text(), /Published parent facts, read-only/);
  assert.match($.root().text(), /Optional calibration review/);
  assert.equal($('button').filter((_index, button) => /Publish/.test($(button).text())).length, 0);
  assert.doesNotMatch($('input').map((_index, input) => $(input).attr('value') || '').get().join(' '),
    /\[object Object\]/);
  assert.deepEqual(input, before);
  assert.equal(shouldLoadSourceContext(input.analysis_snapshot_id, input.workspace_mode), false);
  assert.equal(shouldLoadSourceContext(input.analysis_snapshot_id, 'legacy_review'), true);
});

test('repair issues remain visible without reporting complete source reading as failed', () => {
  const { default: StorylineReview } = loadReviewPage();
  const input = workspace();
  Object.assign(input.process_status, { reading_status: 'COMPLETE', processed_source_unit_count: 95,
    failed_source_unit_count: 0, source_gap_count: 0, run_paused_before_next_source_unit: false,
    reference_repair_status: 'PAUSED', reconciliation_issue_count: 1,
    reconciliation_issues: [{ reconciliation_issue_id: 'issue:wrong-source', reference_text: 'the proposal',
      code: 'CURRENT_EVIDENCE_NOT_CANDIDATE_PRIMARY', quotation: 'The Board discussed the proposal.' }] });
  const render = () => cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: input, unavailable: null })));
  let $ = render();
  const status = $('[aria-label="Source reading status"]');
  assert.match(status.text(), /Reading complete: 95 of 95/);
  assert.match(status.text(), /Run paused before the next reference-repair call/);
  assert.doesNotMatch(status.text(), /before the next source unit|source units could not be processed/);
  const issues = $('[aria-label="Reference repair issues"]');
  assert.match(issues.text(), /1 repair issue remains/);
  assert.match(issues.text(), /the proposal/);
  assert.match(issues.text(), /different passage as its own evidence/);
  assert.match(issues.text(), /The Board discussed the proposal/);
  assert.match(issues.text(), /These proposed repairs were not applied/);
  assert.doesNotMatch(issues.text(), /references remain unresolved/);
  assert.equal(issues.find('button').length, 0);
  input.process_status.reference_repair_status = 'FAILED';
  $ = render();
  assert.match($('[aria-label="Source reading status"]').text(), /Reference repair needs attention/);
  assert.match($('[aria-label="Source reading status"]').text(), /Reading complete: 95 of 95/);
});
