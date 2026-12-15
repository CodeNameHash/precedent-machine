const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');
const { encodePhase1CReviewTransport } = require('../lib/storylines/phase1c-review-transport');

function loadReviewPage() {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-review.js');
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
        source_unit_id: 'source-unit:attendance',
        exact_passage: 'Metsera management attended the Board meeting.' },
      { evidence_span_id: 'evidence:meeting', quotation: 'The Board met with Party 2.',
        source_unit_id: 'source-unit:meeting',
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
  attendance.machine_source_audit = { candidate_id: attendance.candidate_id,
    original_candidate_evidence_state: 'SUPPORTED', original_candidate_issue_codes: [],
    original_normalisation_summaries: [], selected_revision_id: 'revision:attendance-clarified',
    selected_value_scope: 'LATER_REVISION_NOT_AUDITED', derived_warnings: [{
      code: 'CURRENT_PROPOSED_VALUE_REFERENCES_AUDIT_ISSUE', candidate_id: attendance.candidate_id,
      revision_id: 'revision:attendance-clarified', referenced_candidate_id: 'candidate:meeting',
      referenced_issue_codes: ['FIELD_SUPPORT_INCOMPLETE'], basis: 'CURRENT_PROPOSED_VALUE_REFERENCE',
      referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT' }, {
      code: 'CURRENT_PROPOSED_SOURCE_REFERENCE_OVERLAPS_AUDIT_ISSUE',
      candidate_id: attendance.candidate_id, revision_id: 'revision:attendance-clarified',
      json_pointer: '/meeting_reference', overlapping_candidate_id: 'candidate:overlapping-meeting',
      overlapping_issue_codes: ['FIELD_SUPPORT_INCOMPLETE'],
      basis: 'SOURCE_SPAN_OVERLAP_NOT_EVENT_IDENTITY',
      referenced_scope: 'ORIGINAL_CANDIDATE_AUDIT', reference_source_unit_id: 'source-unit:meeting',
      reference_start_byte: 10, reference_end_byte: 42 }] };
  unknown.machine_source_audit = { candidate_id: unknown.candidate_id,
    original_candidate_evidence_state: 'PARTIAL',
    original_candidate_issue_codes: ['FIELD_SUPPORT_INCOMPLETE'],
    original_normalisation_summaries: [], selected_revision_id: 'revision:unknown-base',
    selected_value_scope: 'ORIGINAL_AUDITED', derived_warnings: [],
    original_later_context: [{ classification: 'UNCLASSIFIED_LATER_CONTEXT',
      attribution: 'the Board', temporal_wording: 'Later that day', evidence_items: [{
        evidence_span_id: 'audit-evidence:later', source_unit_id: 'source-unit:later',
        quotation: 'The Board found the proposal insufficient.', verification_state: 'EXACT_UNIQUE_MATCH'
      }] }] };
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
    source_audit: { status: 'ready', candidate_source_audit_id: 'audit:one',
      scope: 'ORIGINAL_CANDIDATE_PROPOSALS', clarification_revision_scope: 'NOT_AUDITED' },
    reference_followup: { schema: 'storylines-public-reference-followup/1.0.0',
      process_reference_followup_id: 'followup:one', status: 'partial',
      successor_revision_ids: ['revision:corrected'], unresolved_results: [{
        candidate_id: attendance.candidate_id, prior_revision_ids: ['revision:attendance'],
        reason: 'NO_EXACT_SOURCE_SUPPORT', source_unit_id: 'source-unit:meeting',
        evidence_span_id: 'evidence:meeting' }] },
    publication_summary: { status: 'BLOCKED', blockers: ['PROCESS_DRAFT_PUBLICATION_DISABLED'],
      accepted_items: [], excluded_items: [], coverage: null }
  };
}

test('process draft renders typed values, immutable links and separate parent facts', () => {
  const { default: StorylineReview, shouldLoadSourceContext } = loadReviewPage();
  const input = workspace();
  const before = structuredClone(input);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  assert.match($.root().text(), /Process draft, not published/);
  assert.match($.root().text(), /Automatic source-order draft/);
  const auditStatus = $('[aria-label="Machine source audit status"]');
  assert.match(auditStatus.text(), /Source check complete for original recorded values/);
  assert.match(auditStatus.text(), /Non-bid event types and later reference repairs were not checked/);
  assert.doesNotMatch(auditStatus.text(), /source audit complete for original proposals/i);
  const followup = $('[aria-label="Source-backed correction status"]');
  assert.match(followup.text(), /Some saved source-backed corrections remain unresolved/);
  assert.match(followup.text(), /not accepted facts/);
  assert.match(followup.text(), /does not claim that the draft is complete/);
  assert.match(followup.text(), /No exact source support was found/);
  assert.equal(followup.find('a[href="#evidence-evidence%3Ameeting"]').length, 1);
  assert.doesNotMatch(followup.text(), /model|prompt|response|batch/i);
  const auditDiagnostic = $('[aria-label="Machine source audit diagnostic"]');
  assert.match(auditDiagnostic.first().text(), /Source support for original recorded values: supported/);
  assert.match(auditDiagnostic.first().text(), /Concept fit: not checked/);
  assert.match(auditDiagnostic.first().text(), /later reference repair/);
  assert.match(auditDiagnostic.first().text(), /not source-audited/);
  assert.match(auditDiagnostic.first().text(), /original proposal that the machine source audit flagged for review/);
  const overlapWarning = auditDiagnostic.first().find('[role="alert"]').filter((_index, element) =>
    /source reference overlaps/.test($(element).text())).first();
  assert.equal(overlapWarning.text().trim(),
    'The source reference overlaps an original item flagged by the machine check. This does not establish that they describe the same event.');
  assert.doesNotMatch(overlapWarning.text(), /refers to an original proposal/i);
  assert.doesNotMatch(auditDiagnostic.text(), /current proposed value (?:was|is) source-audited/i);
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
  assert.equal($('a[href="#evidence-evidence%3Ameeting"]').length, 3);
  assert.match($.root().text(), /"kind":"PRIOR_CONTEXT"/);
  const unverified = $('[aria-label="Unverified process proposals"]');
  assert.match(unverified.text(), /Outside current categories, unverified proposals/);
  assert.match(unverified.text(), /Source support for original recorded values: partial/);
  assert.match(unverified.text(), /1 source-audit issue for review/);
  assert.match(unverified.text(), /did not find complete source support for every stored field/);
  assert.match(unverified.text(), /Later source context/);
  assert.match(unverified.text(), /not, by itself, a finding that no concrete proposal existed/);
  assert.match(unverified.text(), /the Board/);
  assert.match(unverified.text(), /Later that day/);
  assert.match(unverified.text(), /The Board found the proposal insufficient/);
  assert.equal(unverified.find('button').length, 0);
  assert.match($.root().text(), /Published parent facts, read-only/);
  assert.match($.root().text(), /Optional calibration review/);
  assert.equal($('button').filter((_index, button) => /Publish/.test($(button).text())).length, 0);
  assert.doesNotMatch($('input').map((_index, input) => $(input).attr('value') || '').get().join(' '),
    /\[object Object\]/);
  assert.deepEqual(input, before);
  assert.equal(shouldLoadSourceContext(input.analysis_snapshot_id, input.workspace_mode), false);
  assert.equal(shouldLoadSourceContext(input.analysis_snapshot_id, input.workspace_mode, true), true);
  assert.equal(shouldLoadSourceContext(input.analysis_snapshot_id, 'legacy_review'), true);
  assert.ok($('button').filter((_index, button) => $(button).text() === 'Read surrounding source').length > 0);
  assert.doesNotMatch($.root().text(), /Loading surrounding source/);
});

test('ready source-backed corrections remain proposals and make no completeness claim', () => {
  const { default: StorylineReview } = loadReviewPage();
  const input = workspace();
  input.reference_followup.status = 'ready';
  input.reference_followup.successor_revision_ids.push('revision:second');
  input.reference_followup.unresolved_results = [];
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  const followup = $('[aria-label="Source-backed correction status"]');
  assert.match(followup.text(), /ready for optional review/);
  assert.match(followup.text(), /2 proposed corrections are available/);
  assert.match(followup.text(), /No unresolved item remains in this correction bundle/);
  assert.match(followup.text(), /not accepted facts/);
  assert.match(followup.text(), /does not claim that the draft is complete/);
});

test('partial audit status reports completed source-audit groups without a fact or accuracy claim', () => {
  const { default: StorylineReview } = loadReviewPage();
  const input = workspace();
  input.source_audit = { status: 'partial', candidate_source_audit_id: null,
    scope: 'ORIGINAL_CANDIDATE_PROPOSALS', clarification_revision_scope: 'NOT_AUDITED',
    completed_batches: 1, total_batches: 30, pause_reason: 'PAUSE_REQUESTED', failure: null };
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  const status = $('[aria-label="Machine source audit status"]');
  assert.match(status.text(), /1 of 30 source-audit groups complete/);
  assert.doesNotMatch(status.text(), /\d+%|facts complete|accuracy/i);
});

test('machine audit issue codes have neutral plain-English descriptions', () => {
  const { sourceAuditIssueDescription } = loadReviewPage();
  const codes = [
    'FIELD_SUPPORT_INCOMPLETE',
    'PROPOSAL_BASIS_NOT_ESTABLISHED',
    'NEGOTIATING_POSITION_NOT_PROPOSAL',
    'TARGET_ORIGINATED_TERM_SHEET',
    'ATTRIBUTED_LATER_NEGATIVE',
    'PROPOSAL_COMPOSITION_INCOMPLETE',
    'PROPOSAL_SOURCE_AUDIT_INCOMPLETE',
    'SOURCE_AUDIT_FINDING_INVALID',
    'SOURCE_AUDIT_PROPOSAL_INVALID',
    'CONCEPT_FIT_UNSUPPORTED',
    'CONCEPT_FIT_UNCERTAIN',
    'CONCEPT_FIT_INVALID',
    'DEPENDENCY_SOURCE_AUDIT_ISSUE'
  ];
  for (const code of codes) {
    assert.match(sourceAuditIssueDescription(code), /machine/i);
    assert.doesNotMatch(sourceAuditIssueDescription(code), /accepted fact/i);
  }
  assert.match(sourceAuditIssueDescription('NEGOTIATING_POSITION_NOT_PROPOSAL'),
    /negotiating position, not a proposal/i);
  assert.match(sourceAuditIssueDescription('ATTRIBUTED_LATER_NEGATIVE'), /may qualify or contradict/i);
  assert.doesNotMatch(sourceAuditIssueDescription('ATTRIBUTED_LATER_NEGATIVE'), /no offer/i);
  assert.match(sourceAuditIssueDescription('UNKNOWN_NEW_CODE'), /unrecognised issue/i);
  assert.equal(sourceAuditIssueDescription('PROPOSAL_BASIS_NOT_ESTABLISHED'),
    'The machine check has not established this item as a proposal.');
  assert.equal(sourceAuditIssueDescription('PROPOSAL_COMPOSITION_INCOMPLETE'),
    'The proposal combines earlier terms with later changes. The machine check has not combined them into one complete value.');
});

test('competing source-audit revisions do not claim a later repair was selected', () => {
  const { default: StorylineReview } = loadReviewPage();
  const input = workspace();
  input.draft_items.find(row => row.machine_source_audit).machine_source_audit.selected_value_scope
    = 'COMPETING_REVISIONS_NOT_AUDITED';
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
  const diagnostic = $('[aria-label="Machine source audit diagnostic"]').first();
  assert.match(diagnostic.text(), /Competing reference repairs were not source-audited. No repair was selected/);
  assert.doesNotMatch(diagnostic.text(), /current proposed value comes from a later reference repair/);
});

test('explicit process source access validates the requested saved passage with one request', async () => {
  const { loadVerifiedSourceContext } = loadReviewPage();
  const calls = [];
  const body = { analysis_snapshot_id: 'analysis-snapshot:child', verification_state: 'MATCHES_SAVED_SOURCE',
    passages: [{ source_unit_id: 'source-unit:attendance', text: 'Saved context before and after.' }] };
  const loaded = await loadVerifiedSourceContext({ snapshotId: body.analysis_snapshot_id,
    workspaceKey: 'metsera-phase1c-process', sourceUnitId: 'source-unit:attendance',
    fetcher: async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => body }; } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/storylines/review?context=1&workspace=metsera-phase1c-process');
  assert.deepEqual(calls[0].options, { credentials: 'same-origin' });
  assert.equal(loaded.requested_passage.text, 'Saved context before and after.');

  await assert.rejects(loadVerifiedSourceContext({ snapshotId: body.analysis_snapshot_id,
    workspaceKey: 'metsera-phase1c-process', sourceUnitId: 'source-unit:missing',
    fetcher: async () => ({ ok: true, json: async () => body }) }), /SOURCE_CONTEXT_NOT_VERIFIED/);
});

test('process source control exposes loading, error, retry and verified states', () => {
  const { ProcessSourceContextControl } = loadReviewPage();
  const render = props => cheerio.load(renderToStaticMarkup(React.createElement(ProcessSourceContextControl,
    { sourceUnitId: 'source-unit:attendance', onRequest: () => {}, ...props })));
  assert.equal(render({ state: 'idle' })('button').text(), 'Read surrounding source');
  assert.match(render({ state: 'loading' }).root().text(), /Loading surrounding source/);
  assert.equal(render({ state: 'error', error: 'Saved source could not be verified.' })('button').text(), 'Retry surrounding source');
  const ready = render({ state: 'ready', passage: { text: 'Verified saved context.' } });
  assert.match(ready.root().text(), /Verified saved surrounding source/);
  assert.match(ready('[aria-label="Verified saved surrounding source"]').text(), /Verified saved context/);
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
    { workspace: encodePhase1CReviewTransport(input), unavailable: null })));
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
