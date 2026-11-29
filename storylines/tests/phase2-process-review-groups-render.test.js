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
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');

function loadPage() {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-review.js');
  const { code } = swc.transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } }, target: 'es2020' },
    module: { type: 'commonjs' }
  });
  const prior = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, { get: (_target, key) => String(key) }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(code, filename);
    return loaded.exports;
  } finally {
    if (prior) require.extensions['.css'] = prior;
    else delete require.extensions['.css'];
  }
}

function item(candidateId, conceptId, value) {
  return {
    candidate_id: candidateId,
    occurrence_id: `occurrence:${candidateId}`,
    proposal: { concept_id: conceptId, value, evidence: { quotation: 'Exact source text.', verification_state: 'EXACT_UNIQUE_MATCH' } },
    current_review_state: 'PROPOSED', current_value: value, clarification_state: 'NONE',
    clarification_options: [], review_blockers: [], checked_references: [], related_context: [],
    evidence_span_ids: [`evidence:${candidateId}`],
    evidence_items: [{ evidence_span_id: `evidence:${candidateId}`, quotation: 'Exact source text.', source_unit_id: `unit:${candidateId}`, exact_passage: 'Exact source text.' }]
  };
}

function workspace() {
  const references = [];
  const values = [
    ['contact', 'contact.event', { contact_date: '2025-06-01', relative_time: null, actors: ['Target', 'Party Alpha'], contact_form: 'telephone call', subject: 'possible transaction', conditions: [], related_event_references: references }],
    ['negotiation', 'negotiation.event', { negotiation_date: '2025-06-02', relative_time: null, actors: ['Party Alpha', 'Target'], position_owner: 'Party Alpha', subject: 'price', disclosed_position: 'would consider increasing its price if diligence was completed', conditions: ['completion of diligence'], related_event_references: references }],
    ['decision', 'governance.decision', { decision_date: '2025-06-03', relative_time: null, decision_body: 'Transaction Committee', decision_action: 'directed management to continue negotiations', subject: 'Party Alpha proposal', conditions: [], related_event_references: references }],
    ['signing', 'process.signing', { signing_date: '2025-06-10', relative_time: 'after the meeting', parties: ['Target', 'Party Alpha'], agreement_name: 'Merger Agreement', conditions: [], related_event_references: references }],
    ['advice', 'adviser.advice', { advice_date: '2025-06-03', relative_time: null, adviser: 'Adviser', recipient: 'Board', subject: 'financial terms', disclosed_substance: 'reviewed financial considerations', meeting_reference: null }],
    ['fee', 'adviser.fee', { adviser: 'Adviser', client: 'Target', amount: '25000000', currency: 'USD', amount_basis: 'AGGREGATE', formula: null, payment_conditions: ['payable upon closing'], payment_timing: 'CONTINGENT', engagement_reference: null }],
    ['opinion', 'adviser.opinion', { opinion_date: null, relative_time: null, adviser: 'Adviser', recipient: null, subject: 'merger consideration', disclosed_conclusion: null, opinion_form: null, written_opinion_date: null, delivery_state: 'EXPRESSLY_NOT_DELIVERED', qualifications: ['as of the stated date'], advice_reference: null }],
    ['interest', 'process.disclosed_interest', { disclosure_date: '2025-06-03', interested_person: 'Executive A', interest_description: 'would receive a disclosed retention payment', process_relevance: 'payment depended on transaction completion', source_characterisation: null, conditions: ['transaction completion'], related_event_references: references }],
    ['important', 'process.important_event', { event_date: '2025-06-05', relative_time: null, actors: ['Target'], subject: 'process scope', description: 'Target expanded the process.', importance_reason: 'The event changed which parties could participate.', conditions: [], related_event_references: references }]
  ];
  const items = values.map(([id, conceptId, value]) => item(id, conceptId, value));
  return {
    analysis_snapshot_id: 'analysis:v2', workspace_key: 'metsera-phase1c-process', workspace_mode: 'process_draft',
    process_profile: { profile_id: PHASE2_PROCESS_PROFILE.profile_id, version: PHASE2_PROCESS_PROFILE.version, process_contract_version: PHASE2_PROCESS_PROFILE.process_contract_version, occurrence_identity_version: PHASE2_PROCESS_PROFILE.occurrence_identity_version },
    store_version: 0, overlay_head_id: null, review_queue: items, draft_items: items, unverified_draft_items: [], accepted_items: [], excluded_items: [], review_comments: [], reviewed_snapshots: [], releases: [], release_views: [], release_pointer: { active_release_id: null, former_release_id: null }, base_release_view: null, process_status: null, source_audit: null, publication_summary: { status: 'BLOCKED', blockers: [] }
  };
}

test('Phase 2 renders typed event, governance, adviser, interest and important-event groups', () => {
  const { default: StorylineReview } = loadPage();
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview, {
    workspace: encodePhase1CReviewTransport(workspace()), unavailable: null
  })));
  const text = $.root().text();
  for (const title of ['Contact', 'Negotiation', 'Board or committee decision', 'Agreement signing', 'Adviser advice', 'Adviser fee', 'Adviser opinion disclosure', 'Disclosed process interest', 'Important process event']) assert.match(text, new RegExp(title));
  for (const value of ['telephone call', 'would consider increasing its price', 'directed management to continue negotiations', 'Merger Agreement', 'reviewed financial considerations', '25000000', 'EXPRESSLY_NOT_DELIVERED', 'Executive A', 'Target expanded the process.']) assert.match(text, new RegExp(value.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')));
  assert.match(text, /Phase 2Process draft, not published/);
  assert.doesNotMatch(text, /\[object Object\]/);
});
