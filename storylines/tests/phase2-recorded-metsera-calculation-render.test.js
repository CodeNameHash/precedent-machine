const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const cheerio = require('cheerio');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const fixture = require('./fixtures/phase2-recorded-metsera-reported-calculations.json');

function loadOrdinaryDraftView() {
  const filename = path.resolve(__dirname, '../components/storylines/OrdinaryDraftView.js');
  const priorCssLoader = require.extensions['.css'];
  require.extensions['.css'] = module => { module.exports = new Proxy({}, {
    get: (_target, key) => String(key)
  }); };
  try {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module._nodeModulePaths(path.dirname(filename));
    loaded._compile(require('node:fs').readFileSync(filename, 'utf8'), filename);
    return loaded.exports.OrdinaryDraftView;
  } finally {
    if (priorCssLoader) require.extensions['.css'] = priorCssLoader;
    else delete require.extensions['.css'];
  }
}

function scopeView() {
  return {
    schema: 'storylines-read-scope/1.0.0',
    read_scope: { analysis_run_id: fixture.analysis_run_id },
    scope_kind: 'ANALYSIS_RUN',
    transaction_id: 'transaction:metsera',
    analysis_snapshot_id: fixture.analysis_snapshot_id,
    status: 'ready', release: null, facts: [],
    proposals: fixture.candidates.map(candidate => ({
      candidate_id: candidate.candidate_id,
      concept_id: candidate.concept_id,
      value: structuredClone(candidate.value),
      disposition: candidate.disposition,
      review_state: candidate.review_state,
      evidence_span_ids: [candidate.evidence.evidence_span_id,
        ...(candidate.supporting_evidence_span_ids || [])],
      revisions: []
    })),
    execution_coverage: { status: 'COMPLETE', processed_source_unit_ids:
      fixture.source_units.map(unit => unit.source_unit_id), failed_source_unit_ids: [], source_gaps: [] },
    trust: { legal_meaning_state: 'PROPOSED' },
    evidence_span_ids: fixture.candidates.flatMap(candidate => [candidate.evidence.evidence_span_id,
      ...(candidate.supporting_evidence_span_ids || [])])
  };
}

function directLabelledRows($, list) {
  return new Map(list.children('div').toArray().map(container => {
    const row = $(container);
    return [row.children('dt').text(), row.children('dd')];
  }));
}

test('ordinary draft renders every recorded Metsera calculation without deriving arithmetic', () => {
  const OrdinaryDraftView = loadOrdinaryDraftView();
  const view = scopeView();
  const before = structuredClone(view);
  const $ = cheerio.load(renderToStaticMarkup(React.createElement(OrdinaryDraftView, {
    jobId: 'ordinary-analysis-job:recorded-metsera-calculations', scopeView: view,
    navigation: null, displayTitle: 'Recorded Metsera calculations'
  })));

  const articles = $('[aria-label="Draft proposals"] article');
  assert.equal(articles.length, fixture.candidates.length);
  fixture.candidates.forEach((candidate, index) => {
    const article = articles.eq(index);
    const text = article.text();
    assert.match(article.children('h2').text(), /Source-reported calculation/);
    assert.match(text, /source reported/);
    assert.doesNotMatch(text, /machine-verified|system calculation|arithmetic match/i);

    const details = article.children('details').filter((_detailsIndex, element) =>
      $(element).children('summary').text() === 'Fully labelled details').first();
    assert.equal(details.length, 1);
    const rows = directLabelledRows($, details.children('dl'));
    for (const field of ['calculation kind', 'subject', 'inputs', 'formula', 'result amount',
      'result unit', 'result currency', 'result basis', 'conversion inputs',
      'conversion formula', 'result origin']) assert.ok(rows.has(field), field);
    assert.equal(rows.get('calculation kind').text(), candidate.value.calculation_kind);
    assert.equal(rows.get('subject').text(), candidate.value.subject);
    assert.equal(rows.get('result amount').text(), candidate.value.result_amount);
    assert.equal(rows.get('result unit').text(), candidate.value.result_unit);
    assert.equal(rows.get('result currency').text(), candidate.value.result_currency || 'Not stated');
    assert.equal(rows.get('result basis').text(), candidate.value.result_basis || 'Not stated');
    assert.equal(rows.get('result origin').text(), candidate.value.result_origin);
    assert.equal(candidate.value.formula, null);
    assert.equal(rows.get('formula').text(), 'Not stated');
    assert.deepEqual(candidate.value.conversion_inputs, []);
    assert.equal(rows.get('conversion inputs').text(), 'Not stated');
    assert.equal(candidate.value.conversion_formula, null);
    assert.equal(rows.get('conversion formula').text(), 'Not stated');

    if (candidate.value.inputs.length === 0) {
      assert.equal(rows.get('inputs').text(), 'Not stated');
    } else {
      const inputItems = rows.get('inputs').children('ul').children('li');
      assert.equal(inputItems.length, candidate.value.inputs.length);
      candidate.value.inputs.forEach((input, inputIndex) => {
        const inputRows = directLabelledRows($, inputItems.eq(inputIndex).children('dl'));
        assert.deepEqual([...inputRows.keys()],
          ['label', 'input role', 'amount', 'currency', 'amount basis', 'payment timing']);
        assert.equal(inputRows.get('label').text(), input.label);
        assert.equal(inputRows.get('input role').text(), input.input_role);
        assert.equal(inputRows.get('amount').text(), input.amount || 'Not stated');
        assert.equal(inputRows.get('currency').text(), input.currency || 'Not stated');
        assert.equal(inputRows.get('amount basis').text(), input.amount_basis || 'Not stated');
        assert.equal(inputRows.get('payment timing').text(), input.payment_timing || 'Not stated');
      });
    }
  });
  assert.deepEqual(view, before);
});
