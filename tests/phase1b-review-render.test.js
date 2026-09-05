const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const swc = require('next/dist/build/swc');

const COMPLETE_SOURCE_CONTEXT = 'Later in the evening of September 21, 2025, representatives of Metsera contacted representatives of Pfizer and encouraged Pfizer to improve its proposal. As part of that discussion, the representative of Pfizer explained that this improved proposal was made on the basis that Metsera would announce a transaction with Pfizer on or around September 22, 2025 and that Pfizer may not be prepared to enter into a transaction with Metsera thereafter.';
const WILLINGNESS_QUOTATION = 'Pfizer may not be prepared to enter into a transaction with Metsera thereafter';

function loadReviewPage() {
  const filename = path.resolve(__dirname, '../pages/admin/storyline-review.js');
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
    wider_filing_url: 'https://www.sec.gov/example',
    related_context: []
  };
}

function workspace({ willingnessAccepted = false } = {}) {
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
  return {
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
      sec_cutoff: '2026-09-05T00:00:00.000Z'
    },
    inherited_review: null
  };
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
    const card = cardForWillingness($);
    const context = card.find('[role="region"][aria-label="Complete saved source context"]');

    assert.ok(card.length, 'willingness review card must render');
    assert.match(card.text(), /Complete saved source context/);
    assert.match(card.text(), /Source context, not an additional accepted fact\./);
    assert.equal(context.length, 1, 'complete source context must have one visible region in the willingness card');
    assert.equal(context.closest('details').length, 0, 'complete source context must not be hidden in a collapsed disclosure');
    assert.equal(context.text(), COMPLETE_SOURCE_CONTEXT, 'the visible source context must be the supplied exact paragraph verbatim');
    assert.equal(card.find('h2').first().text(), "Pfizer's stated willingness to transact");
    assert.deepEqual(input, before, 'rendering must not mutate the supplied review workspace');

    const renderedValues = `${$.root().text()} ${$('input').map((_index, inputNode) => $(inputNode).attr('value') || '').get().join(' ')}`;
    assert.match(renderedValues, /On or around/);
    assert.match(renderedValues, /May not/);
    assert.match(renderedValues, /Thereafter/);
    assert.match(renderedValues, /Enter into a transaction/);
  }
});
