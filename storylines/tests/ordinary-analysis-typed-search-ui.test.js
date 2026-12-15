'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
require.extensions['.css'] = module => { module.exports = {}; };

const { EVENTS, OrdinaryAnalysisSearch }
  = require('../components/storylines/OrdinaryAnalysisSearch');
const { ordinaryAnalysisSearchHref }
  = require('../lib/client/ordinary-analysis-search-navigation');
const { ORDINARY_SEARCH_EVENTS }
  = require('../lib/storylines/ordinary-analysis-search-vocabulary');

const catalogue = { schema: 'storylines-ordinary-analysis-search-catalogue/1.0.0', scopes: [
  { scope_key: 'secureworks-sophos-reviewed', label: 'SecureWorks / Sophos, reviewed',
    lane: 'REVIEWED', result_locator: { transaction_id: 'secureworks-sophos',
      ordinary_analysis_job_id: `ordinary-analysis-job:${'1'.repeat(64)}`,
      storyline_release_id: `storyline-release:${'2'.repeat(64)}` } },
  { scope_key: 'metsera-pfizer-draft', label: 'Metsera / Pfizer, saved draft',
    lane: 'DRAFT', result_locator: { transaction_id: 'metsera-pfizer',
      ordinary_analysis_job_id: `ordinary-analysis-job:${'3'.repeat(64)}`,
      storyline_release_id: null } }
] };
const oldResult = { coverage: { matched_occurrence_count: 1, examined_occurrence_count: 1,
  excluded_unknown_date_count: 0 }, next_cursor: null, lanes: { reviewed: [], draft: [{
  scope_key: 'metsera-pfizer-draft', deal_label: 'Metsera / Pfizer', date_state: 'EXACT_DATE',
  date: '2025-01-01', heading: 'Old result', lead: null, decision_details: [],
  unresolved_issue: false, bidders: [], source_links: [], href: '/old'
}] } };

function all(node, type, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (node.type === type) found.push(node);
  React.Children.forEach(node.props?.children, child => all(child, type, found));
  return found;
}

function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return React.Children.toArray(node?.props?.children).map(text).join('');
}

function control(tree, labelText, type) {
  const label = all(tree, 'label').find(node => text(node).includes(labelText));
  assert.ok(label, `missing label ${labelText}`);
  return all(label, type)[0];
}

function button(tree, label) {
  const found = all(tree, 'button').find(node => text(node) === label);
  assert.ok(found, `missing button ${label}`);
  return found;
}

function component(tree, name) {
  let found = null;
  (function visit(node) {
    if (!node || typeof node !== 'object' || found) return;
    if (typeof node.type === 'function' && node.type.name === name) { found = node; return; }
    React.Children.forEach(node.props?.children, visit);
  }(tree));
  assert.ok(found, `missing component ${name}`);
  return found;
}

function hookHarness(fetcher, initialResult = null) {
  const originalState = React.useState;
  const originalRef = React.useRef;
  const originalEffect = React.useEffect;
  const states = [];
  const refs = [];
  const effects = [];
  let stateIndex = 0;
  let refIndex = 0;
  React.useState = initial => {
    const index = stateIndex++;
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
    return [states[index], next => { states[index] = typeof next === 'function'
      ? next(states[index]) : next; }];
  };
  React.useRef = initial => {
    const index = refIndex++;
    if (!(index in refs)) refs[index] = { current: initial };
    return refs[index];
  };
  React.useEffect = callback => { effects.push(callback); };
  return {
    render() {
      stateIndex = 0; refIndex = 0;
      return OrdinaryAnalysisSearch({ initialCatalogue: catalogue, initialResult, styles: {}, fetcher });
    },
    runEffects() { effects.splice(0).forEach(callback => callback()); },
    restore() {
      React.useState = originalState; React.useRef = originalRef; React.useEffect = originalEffect;
    }
  };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('event control is an exact projection of the shared search vocabulary', () => {
  assert.deepEqual(EVENTS, [['', 'All events'], ...ORDINARY_SEARCH_EVENTS
    .map(row => [row.concept_id, row.label])]);
});

test('shows bounded question guidance, exact-filter fallback and the exact Background search limit', () => {
  const html = renderToStaticMarkup(React.createElement(OrdinaryAnalysisSearch, {
    initialCatalogue: catalogue, styles: {} }));
  assert.match(html, /Ask about saved events/);
  assert.match(html, /ordinary question/i);
  assert.match(html, /All quoted words must appear, but their order can differ/i);
  assert.match(html, /cannot classify a response as a rejection/i);
  assert.match(html, /Proposal responses; response category: conditional refusal; bidder: Pfizer/);
  assert.match(html, /Search includes the saved Background event records\./);
  assert.match(html, /It may omit events not captured in those records\./);
  assert.match(html, /verified Background sections/i);
  assert.match(html, /Other filing sections and later disclosures that have not been processed are not included/);
});

test('natural Search runs only the exact compiled query and shows its interpretation', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const harness = hookHarness(fetcher);
  try {
    let tree = harness.render();
    control(tree, 'Typed filters', 'input').props.onChange({ target: { value:
      'Which Board decisions involve Pfizer between 2025-01-01 and 2025-09-30 '
      + 'mentioning "closing certainty"?' } });
    tree = harness.render();
    button(tree, 'Search question or filters').props.onClick();
    tree = harness.render();
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      schema: 'storylines-ordinary-analysis-search-query/1.1.0',
      scope_keys: ['secureworks-sophos-reviewed', 'metsera-pfizer-draft'],
      bidder: 'Pfizer', event: 'governance.decision', date_from: '2025-01-01',
      date_to: '2025-09-30', cursor: null, limit: 20,
      text: 'closing certainty', topic: null
    });
    assert.match(text(tree), /Interpreted as: Board decisions/);
    assert.match(text(tree), /bidder "Pfizer"/);
    assert.match(text(tree), /all search words "closing certainty"/);
    await tick();
  } finally { harness.restore(); }
});

test('unsupported natural qualifier makes no request and explains the refusal', () => {
  const calls = [];
  const harness = hookHarness(async (...args) => { calls.push(args); });
  try {
    let tree = harness.render();
    control(tree, 'Typed filters', 'input').props.onChange({ target: {
      value: 'Show Board decisions not involving Pfizer' } });
    tree = harness.render();
    button(tree, 'Search question or filters').props.onClick();
    tree = harness.render();
    assert.equal(calls.length, 0);
    assert.match(text(tree), /cannot compile negative or exclusion constraints/i);
  } finally { harness.restore(); }
});

test('typed Search runs only the compiled query and synchronises the structured controls', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const harness = hookHarness(fetcher);
  try {
    let tree = harness.render();
    control(tree, 'Typed filters', 'input').props.onChange({ target: { value:
      'Board responses to proposals; bidder: Pfizer; from: 2025-01-01; words: closing certainty' } });
    tree = harness.render();
    button(tree, 'Search question or filters').props.onClick();
    tree = harness.render();
    assert.equal(control(tree, 'Topic', 'select').props.value, 'PROPOSAL_RESPONSE');
    assert.equal(control(tree, 'Bidder', 'input').props.value, 'Pfizer');
    assert.equal(control(tree, 'From date', 'input').props.value, '2025-01-01');
    assert.equal(control(tree, 'Words in saved detail', 'input').props.value, 'closing certainty');
    assert.match(text(tree), /Interpreted as: Board responses to proposals/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/storylines/analysis-search');
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      schema: 'storylines-ordinary-analysis-search-query/1.2.0',
      scope_keys: ['secureworks-sophos-reviewed', 'metsera-pfizer-draft'],
      bidder: 'Pfizer', event: null, date_from: '2025-01-01', date_to: null,
      cursor: null, limit: 20, text: 'closing certainty', topic: 'PROPOSAL_RESPONSE',
      response_category: null
    });
    control(tree, 'Bidder', 'input').props.onChange({ target: { value: 'Metsera' } });
    tree = harness.render();
    assert.doesNotMatch(text(tree), /Interpreted as:/);
    await tick();
  } finally { harness.restore(); }
});

test('saved response category selection submits an exact 1.2 query and selects its topic', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const harness = hookHarness(fetcher);
  try {
    let tree = harness.render();
    control(tree, 'Saved response category', 'select').props.onChange({ target: {
      value: 'CONDITIONAL_REFUSAL' } });
    tree = harness.render();
    assert.equal(control(tree, 'Topic', 'select').props.value, 'PROPOSAL_RESPONSE');
    assert.equal(control(tree, 'Event', 'select').props.value, '');
    assert.equal(control(tree, 'Saved response category', 'select').props.value,
      'CONDITIONAL_REFUSAL');
    all(tree, 'form')[0].props.onSubmit({ preventDefault() {} });
    tree = harness.render();
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      schema: 'storylines-ordinary-analysis-search-query/1.2.0',
      scope_keys: ['secureworks-sophos-reviewed', 'metsera-pfizer-draft'],
      bidder: null, event: null, date_from: null, date_to: null, cursor: null, limit: 20,
      text: null, topic: 'PROPOSAL_RESPONSE', response_category: 'CONDITIONAL_REFUSAL'
    });
    await tick();
  } finally { harness.restore(); }
});

test('classification refusal makes no request and the broader query needs its own warned action', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return { ok: false, status: 500, json: async () => ({}) };
  };
  const harness = hookHarness(fetcher, oldResult);
  try {
    let tree = harness.render();
    assert.equal(component(tree, 'SearchResults').props.result, oldResult);
    control(tree, 'Typed filters', 'input').props.onChange({ target: {
      value: 'Board said no to proposals; bidder: Pfizer' } });
    tree = harness.render();
    button(tree, 'Search question or filters').props.onClick();
    tree = harness.render();
    assert.equal(calls.length, 0);
    assert.equal(component(tree, 'SearchResults').props.result, null);
    assert.match(text(tree), /cannot establish whether a response is an outright rejection/i);
    assert.match(text(tree), /includes discussion and conditional responses/i);
    assert.match(text(tree), /does not establish rejection/i);
    button(tree, 'Search Board responses to proposals').props.onClick();
    tree = harness.render();
    assert.equal(calls.length, 1);
    const query = JSON.parse(calls[0].options.body);
    assert.equal(query.topic, 'PROPOSAL_RESPONSE');
    assert.equal(query.bidder, 'Pfizer');
    assert.deepEqual(query.scope_keys, ['secureworks-sophos-reviewed', 'metsera-pfizer-draft']);
    assert.equal(control(tree, 'Topic', 'select').props.value, 'PROPOSAL_RESPONSE');
    assert.equal(control(tree, 'Bidder', 'input').props.value, 'Pfizer');
    assert.equal(all(tree, 'button').some(node => text(node) === 'Search Board responses to proposals'), false);
    await tick();
  } finally { harness.restore(); }
});

test('restored URL state replaces visible filters and clears stale typed text and interpretation', async () => {
  const originalWindow = global.window;
  const listeners = { popstate: new Set(), pageshow: new Set() };
  global.window = { location: { pathname: '/storylines/search', search: '' },
    history: { state: null, pushState() {} },
    addEventListener(type, listener) { listeners[type]?.add(listener); },
    removeEventListener(type, listener) { listeners[type]?.delete(listener); } };
  const fetcher = async () => ({ ok: false, status: 500, json: async () => ({}) });
  const harness = hookHarness(fetcher);
  try {
    let tree = harness.render(); harness.runEffects();
    control(tree, 'Typed filters', 'input').props.onChange({ target: {
      value: 'Board responses to proposals; bidder: Pfizer' } });
    tree = harness.render();
    button(tree, 'Search question or filters').props.onClick();
    tree = harness.render();
    assert.match(text(tree), /Interpreted as:/);
    const restoredQuery = { schema: 'storylines-ordinary-analysis-search-query/1.1.0',
      scope_keys: ['metsera-pfizer-draft'], bidder: 'Metsera', event: null,
      date_from: null, date_to: null, cursor: null, limit: 20,
      text: 'restored words', topic: null };
    const href = ordinaryAnalysisSearchHref(restoredQuery);
    global.window.location.search = new URL(href, 'https://search.example').search;
    for (const listener of listeners.popstate) listener({ type: 'popstate' });
    await tick();
    tree = harness.render();
    assert.equal(control(tree, 'Typed filters', 'input').props.value, '');
    assert.equal(control(tree, 'Bidder', 'input').props.value, 'Metsera');
    assert.equal(control(tree, 'Words in saved detail', 'input').props.value, 'restored words');
    assert.deepEqual(all(tree, 'input').filter(node => node.props.type === 'checkbox')
      .map(node => node.props.checked), [false, true]);
    assert.doesNotMatch(text(tree), /Interpreted as:/);
  } finally {
    harness.restore(); global.window = originalWindow;
  }
});

test('persisted bare Search clears a pending typed query and discards its late valid result', async () => {
  const originalWindow = global.window;
  const listeners = { popstate: new Set(), pageshow: new Set() };
  global.window = { location: { pathname: '/storylines/search', search: '' },
    history: { state: null, pushState() {} },
    addEventListener(type, listener) { listeners[type]?.add(listener); },
    removeEventListener(type, listener) { listeners[type]?.delete(listener); } };
  let release;
  const fetcher = async (_url, options) => new Promise(resolve => {
    const query = JSON.parse(options.body);
    release = () => resolve({ ok: true, status: 200, json: async () => ({
      schema: 'storylines-ordinary-analysis-search-result/1.1.0', query,
      coverage: { selected_scope_count: query.scope_keys.length,
        examined_occurrence_count: 0, matched_occurrence_count: 0,
        excluded_unknown_date_count: 0, complete: true },
      lanes: { reviewed: [], draft: [] }, next_cursor: null
    }) });
  });
  const harness = hookHarness(fetcher, oldResult);
  try {
    let tree = harness.render(); harness.runEffects();
    control(tree, 'Typed filters', 'input').props.onChange({ target: {
      value: 'Board responses to proposals; bidder: Pfizer' } });
    tree = harness.render(); button(tree, 'Search question or filters').props.onClick();
    tree = harness.render();
    assert.match(text(tree), /Interpreted as:/);
    assert.equal(control(tree, 'Bidder', 'input').props.value, 'Pfizer');
    global.window.location.search = '';
    for (const listener of listeners.pageshow) listener({ type: 'pageshow', persisted: true });
    tree = harness.render();
    assert.equal(control(tree, 'Typed filters', 'input').props.value, '');
    assert.equal(control(tree, 'Bidder', 'input').props.value, '');
    assert.equal(control(tree, 'Topic', 'select').props.value, '');
    assert.equal(component(tree, 'SearchResults').props.result, null);
    assert.doesNotMatch(text(tree), /Checking saved deals|Interpreted as:/);
    release(); await tick();
    tree = harness.render();
    assert.equal(component(tree, 'SearchResults').props.result, null);
    assert.equal(control(tree, 'Bidder', 'input').props.value, '');
  } finally {
    harness.restore(); global.window = originalWindow;
  }
});
