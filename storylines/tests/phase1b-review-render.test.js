const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');
const sourceFixture = require('./fixtures/metsera-phase1c-process-excerpts.json');

const WILLINGNESS_SOURCE = sourceFixture.excerpts.find(excerpt => excerpt.source_unit_id === 'source-unit:8159556a3d60cfa03e0ce36c467a73dadf8f14c3d0ef0ecc3f73fa87d68a35cd');
const COMPLETE_SOURCE_CONTEXT = WILLINGNESS_SOURCE.text;
const WILLINGNESS_QUOTATION = 'Pfizer may not be prepared to enter into a transaction with Metsera thereafter';

function loadReviewPage() {
  const filename = path.resolve(__dirname, '../../pages/storylines/admin/storyline-review.js');
  const source = fs.readFileSync(filename, 'utf8');
  const { code } = swc.transformSync(source, {
    filename,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
      target: 'es2020'
    },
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
    return loaded.exports.default;
  } finally {
    if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
    else delete require.extensions['.css'];
  }
}

function reviewItem(conceptId, candidateId, currentValue, quotation, exactParagraph = COMPLETE_SOURCE_CONTEXT) {
  return {
    candidate_id: candidateId,
    proposal: { concept_id: conceptId, evidence: { quotation } },
    current_value: currentValue,
    exact_paragraph: exactParagraph,
    wider_filing_url: sourceFixture.document.source_url,
    related_context: []
  };
}

function workspace({ willingnessAccepted = false, publicationStatus = 'READY', secCutoff = '2026-09-05T00:00:00.000Z' } = {}) {
  const bid = reviewItem('bid.proposal', 'bid', {
    bidder: 'Pfizer',
    target: 'Metsera',
    proposal_date: '2025-09-21',
    consideration: '$47.50 cash plus one non-tradeable CVR'
  }, 'Pfizer conveyed its improved proposal.', 'Saved bid paragraph.');
  const basis = reviewItem('bid.announcement_basis', 'basis', {
    bidder: 'Pfizer',
    target: 'Metsera',
    announcement_date: '2025-09-22',
    date_qualifier: 'ON_OR_AROUND',
    basis: 'PROPOSAL_BASIS'
  }, 'the proposal was made on the basis that Metsera would announce a transaction with Pfizer on or around September 22, 2025');
  const willingness = reviewItem('bid.post_date_willingness', 'willingness', {
    bidder: 'Pfizer',
    target: 'Metsera',
    timing_reference: 'THEREAFTER',
    modality: 'MAY_NOT',
    willingness: 'ENTER_TRANSACTION'
  }, WILLINGNESS_QUOTATION);
  const reviewWorkspace = {
    analysis_snapshot_id: 'analysis-snapshot:test',
    workspace_key: 'metsera-phase1b-bid-refinement',
    overlay_head_id: 'review-overlay:test',
    review_queue: willingnessAccepted ? [] : [willingness],
    accepted_items: willingnessAccepted ? [bid, basis, willingness] : [bid, basis],
    excluded_items: [],
    current_coverage_confirmations: [],
    review_comments: [],
    reviewed_snapshots: [],
    releases: [],
    release_views: [],
    release_pointer: { active_release_id: null, former_release_id: null },
    proposed_trust_envelope: { trust_envelope_id: 'trust-envelope:test' },
    source_scope: {
      source_roles: ['MERGER_PROXY_DEFINITIVE'],
      governed_source_unit_ids: ['source-unit:test'],
      sec_cutoff: secCutoff
    },
    inherited_review: null,
    publication_summary: {
      status: publicationStatus,
      blockers: [],
      expected_store_version: 9,
      expected_overlay_head_id: 'review-overlay:test',
      expected_active_release_id: null,
      accepted_items: [
        { candidate_id: 'bid', concept_id: 'bid.proposal', revision_id: 'revision:bid' },
        { candidate_id: 'basis', concept_id: 'bid.announcement_basis', revision_id: 'revision:basis' },
        ...(willingnessAccepted ? [{ candidate_id: 'willingness', concept_id: 'bid.post_date_willingness', revision_id: 'revision:willingness' }] : [])
      ],
      excluded_items: [{ candidate_id: 'board', concept_id: 'bid.board_discussion', review_state: 'DEFERRED', disposition: 'open_world' }],
      coverage: {
        concept_id: 'bid.proposal',
        coverage_state: 'PARTIAL',
        source_roles: ['MERGER_PROXY_DEFINITIVE'],
        governed_source_unit_ids: ['source-unit:test'],
        governed_sources: [{ source_unit_id: 'source-unit:test', document_id: 'document:test', exact_passage: 'Saved bid paragraph.', wider_filing_url: 'https://www.sec.gov/example' }],
        sec_cutoff: secCutoff
      },
      publication_confirmation_id: 'publication-confirmation:test'
    }
  };
  return reviewWorkspace;
}

function cardForWillingness($) {
  return $('h2').filter((_index, heading) => /Pfizer.*willingness/i.test($(heading).text())).first().closest('article, section');
}

test('review page keeps complete saved source context beside pending and accepted willingness', () => {
  const StorylineReview = loadReviewPage();
  for (const willingnessAccepted of [false, true]) {
    const input = workspace({ willingnessAccepted });
    const before = structuredClone(input);
    const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview, { workspace: input, unavailable: null })));
    const processLink = $('nav[aria-label="Review workspace"] a[href="/storylines/admin/storyline-review?workspace=metsera-phase1c-process"]');
    assert.equal(processLink.text(), 'Process draft');
    assert.equal(processLink.attr('aria-current'), undefined);
    const card = cardForWillingness($);
    const context = card.find('[role="region"][aria-label="Complete saved source context"]');

    assert.ok(card.length, 'willingness review card must render');
    assert.match(card.text(), /Complete saved source context/);
    assert.match(card.text(), /Source context, not an additional accepted fact\./);
    assert.equal(context.length, 1, 'complete source context must have one visible region in the willingness card');
    assert.equal(context.closest('details').length, 0, 'complete source context must not be hidden in a collapsed disclosure');
    assert.equal(context.text(), COMPLETE_SOURCE_CONTEXT, 'the visible source context must be the supplied exact paragraph verbatim');
    assert.equal(WILLINGNESS_SOURCE.guidance_origin, 'USER_CLARIFICATION_IN_PROJECT_CONVERSATION');
    assert.equal(WILLINGNESS_SOURCE.is_saved_review_overlay, false);
    assert.equal(WILLINGNESS_SOURCE.source_unit_id, 'source-unit:8159556a3d60cfa03e0ce36c467a73dadf8f14c3d0ef0ecc3f73fa87d68a35cd');
    assert.equal(sourceFixture.assessment_partition, 'DEVELOPMENT');
    assert.equal(sourceFixture.qualification_eligible, false);
    assert.equal(card.find('h2').first().text(), "Pfizer's stated willingness to transact");
    assert.deepEqual(input, before, 'rendering must not mutate the supplied review workspace');

    const renderedValues = `${$.root().text()} ${$('input').map((_index, inputNode) => $(inputNode).attr('value') || '').get().join(' ')}`;
    assert.match(renderedValues, /On or around/);
    assert.match(renderedValues, /May not/);
    assert.match(renderedValues, /Thereafter/);
    assert.match(renderedValues, /Enter into a transaction/);
  }
});

test('source-linked Board discussion stays related context without accepting its separate facts', () => {
  const StorylineReview = loadReviewPage();
  const fragment = sourceFixture.excerpts.find(excerpt => excerpt.source_unit_id
    === 'source-unit:f8345b282294fcca872ee2da20fb0f34d04616c206ba27166c4af8931bc7757b');
  const input = workspace();
  input.accepted_items[0].related_context = [{
    candidate_id: 'board-context',
    concept_id: 'bid.board_discussion',
    source_unit_id: fragment.source_unit_id,
    exact_passage: fragment.text
  }];
  const before = structuredClone(input);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview,
    { workspace: input, unavailable: null })));
  const related = $('summary').filter((_index, element) => $(element).text()
    === 'Related Board discussion').closest('details');
  assert.equal(related.length, 1);
  assert.equal(related.find('[aria-label="Related filing text"]').text(), fragment.text);
  assert.match(related.text(), /This passage concerns the accepted proposal\./);
  assert.match(related.text(), /Its separate facts have not been accepted\./);
  assert.equal(input.accepted_items.some(item => item.proposal.concept_id
    === 'bid.board_discussion'), false);
  assert.deepEqual(input, before);
});

test('review page publishes the displayed decision and partial source summary with one action', () => {
  const StorylineReview = loadReviewPage();
  const input = workspace({ willingnessAccepted: true });
  const before = structuredClone(input);
  let $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview, { workspace: input, unavailable: null })));
  const summary = $('[aria-label="Publication review summary"]');

  assert.equal(summary.length, 1);
  assert.match(summary.text(), /Accepted facts/);
  assert.match(summary.text(), /September 21 Pfizer proposal/);
  assert.match(summary.text(), /Proposed announcement timing basis/);
  assert.match(summary.text(), /Pfizer's stated willingness to transact/);
  assert.match(summary.text(), /Excluded statements/);
  assert.match(summary.text(), /Board discussion/);
  assert.match(summary.text(), /Deferred/);
  assert.match(summary.text(), /Partial coverage/);
  assert.match(summary.text(), /Definitive merger proxy/);
  assert.match(summary.text(), /1 included passage/);
  assert.match(summary.text(), /SEC material included through: 5 September 2026 at 00:00 UTC/);
  assert.match(summary.text(), /Included passage 1: Saved bid paragraph/);
  assert.match(summary.text(), /Saved source identity: source-unit:test/);
  assert.match(summary.text(), /Saved bid paragraph/);
  assert.match(summary.text(), /Source context outside this scope is not confirmed/);
  assert.deepEqual(input, before, 'rendering the publication summary must not mutate the supplied workspace');

  const buttons = $('button').map((_index, button) => $(button).text()).get();
  assert.equal(buttons.filter((label) => label === 'Publish reviewed version').length, 1);
  for (const removed of ['Confirm passages reviewed', 'Save reviewed version', 'Publish version', 'Make current']) {
    assert.equal(buttons.includes(removed), false, `${removed} must not remain a required user action`);
  }

  $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview, {
    workspace: workspace({ willingnessAccepted: true, publicationStatus: 'CURRENT' }),
    unavailable: null
  })));
  assert.match($('[aria-label="Publication review summary"]').text(), /Reviewed version is current/);
  assert.equal($('button').filter((_index, button) => $(button).text() === 'Publish reviewed version').length, 0);
});

test('review page reports an invalid blocked SEC cut-off without inventing a date', () => {
  const StorylineReview = loadReviewPage();
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(StorylineReview, {
    workspace: workspace({ willingnessAccepted: true, publicationStatus: 'BLOCKED', secCutoff: 'invalid-date' }),
    unavailable: null
  })));
  const summary = $('[aria-label="Publication review summary"]');
  assert.match(summary.text(), /SEC material included through: Not recorded/);
  assert.equal(summary.find('time').length, 0);
  assert.match(summary.text(), /Publication is blocked/);
  assert.equal(summary.find('button').filter((_index, button) => $(button).text() === 'Publish reviewed version').length, 0);
});
