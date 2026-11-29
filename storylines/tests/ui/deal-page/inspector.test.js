// WP-V5-018b (step 17) — ActionInspector render tests. Pins the two step-17
// gate requirements named in the packet brief: guard flags are never
// dropped (a clean guard_passed=true renders explicitly, same as a failure),
// and action_links render as navigable anchors when the target is another
// on-page action.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const { ActionInspector } = require('../../../components/storylines/deal/ActionInspector');
const { buildActionInspectorViewModel } = require('../../../components/storylines/deal/lib');

const BASE_ACTION = {
  id: 'act-1',
  action_type: 'proposal_received',
  occurred_on: '2020-09-09',
  date_kind: 'stated',
  channel: 'letter',
  attrs: { process_scope: 'main_deal' },
  filing_version_id: 'fv-1',
  char_start: 100,
  char_end: 160,
  context_start: 0,
  context_end: 300,
  verbatim_span: 'On September 9, 2020, the board received a proposal.',
  confidence: 0.87,
  extractor_version: 'extractor-v0.4.0',
};

test('ActionInspector: verbatim span + CitationChip always render (IV.5 rule 3)', () => {
  const vm = buildActionInspectorViewModel({ ...BASE_ACTION, guard_passed: true, unverified_reason: null }, { participants: [], actorsById: new Map(), links: [] });
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /On September 9, 2020, the board received a proposal\./);
  assert.match(html, /see text/);
  assert.match(html, /data-filing-version-id="fv-1"/);
});

test('ActionInspector: a clean guard_passed=true renders explicitly, not omitted', () => {
  const vm = buildActionInspectorViewModel({ ...BASE_ACTION, guard_passed: true, unverified_reason: null }, { participants: [], actorsById: new Map(), links: [] });
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /data-testid="inspector-guard"/);
  assert.match(html, /data-guard-passed="true"/);
  assert.match(html, /guard: passed/);
});

test('ActionInspector: a guard failure renders the flag AND its typed reason, never silently dropped', () => {
  const vm = buildActionInspectorViewModel(
    { ...BASE_ACTION, guard_passed: false, unverified_reason: 'quote_mismatch' },
    { participants: [], actorsById: new Map(), links: [] }
  );
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /data-guard-passed="false"/);
  assert.match(html, /guard: FAILED/);
  assert.match(html, /quote mismatch/);
});

test('ActionInspector: guard_passed of unknown (undefined) renders "not recorded", never a false negative', () => {
  const { guard_passed, ...noGuardAction } = { ...BASE_ACTION, unverified_reason: null };
  const vm = buildActionInspectorViewModel(noGuardAction, { participants: [], actorsById: new Map(), links: [] });
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /guard: not recorded/);
});

test('ActionInspector: an action-to-action link renders as a navigable anchor onto the target inspector', () => {
  const vm = buildActionInspectorViewModel(
    { ...BASE_ACTION, guard_passed: true, unverified_reason: null },
    {
      participants: [],
      actorsById: new Map(),
      links: [{ id: 'l1', from_action_id: 'act-1', link_type: 'responds_to', target_kind: 'action', to_action_id: 'act-2', to_track_id: null, to_agreement_id: null }],
    }
  );
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /data-testid="inspector-link"/);
  assert.match(html, /href="#action-act-2"/);
  assert.match(html, /responds to/);
});

test('ActionInspector: a link to a non-action target (track/agreement) discloses it has no on-page anchor, never a dead link', () => {
  const vm = buildActionInspectorViewModel(
    { ...BASE_ACTION, guard_passed: true, unverified_reason: null },
    {
      participants: [],
      actorsById: new Map(),
      links: [{ id: 'l2', from_action_id: 'act-1', link_type: 'part_of', target_kind: 'track', to_action_id: null, to_track_id: 'track-9', to_agreement_id: null }],
    }
  );
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /no on-page anchor for track/);
  assert.doesNotMatch(html, /href="#action-null"/);
});

test('ActionInspector: participants render with resolved actor names, or a named unresolved label — never a bare party_id', () => {
  const vm = buildActionInspectorViewModel(
    { ...BASE_ACTION, guard_passed: true, unverified_reason: null },
    {
      participants: [
        { party_id: 'a1', role: 'actor', side: 'target', cardinality: 1, cohort_note: null },
        { party_id: 'a2', role: 'recipient', side: 'acquirer', cardinality: 1, cohort_note: 'target_financial_advisor' },
      ],
      actorsById: new Map([['a1', { canonical_name: 'Metsera' }]]),
      links: [],
    }
  );
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /Metsera/);
  assert.match(html, /unresolved actor \(a2\)/);
});

test('ActionInspector: confidence renders as a TypedNumber, never a bare 0.87', () => {
  const vm = buildActionInspectorViewModel({ ...BASE_ACTION, guard_passed: true, unverified_reason: null }, { participants: [], actorsById: new Map(), links: [] });
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.doesNotMatch(html, />0\.87</);
  assert.match(html, /mtx-typed-number/);
});

test('ActionInspector: id is keyed for CSS :target reveal', () => {
  const vm = buildActionInspectorViewModel({ ...BASE_ACTION, guard_passed: true, unverified_reason: null }, { participants: [], actorsById: new Map(), links: [] });
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /id="action-act-1"/);
});

test('ActionInspector: throws without a view model rather than rendering blank', () => {
  assert.throws(() => renderToStaticMarkup(React.createElement(ActionInspector, {})), /requires a view model/);
});

test('ActionInspector: a surrounding context window, when supplied, is clamped past page furniture before it ever reaches the render', () => {
  const span = 'the board unanimously approved the transaction';
  const furniture = '\n12\n<h_synth level=2>Table of Contents</h_synth>';
  const filingText = `Lead-in prose padded out for width.${furniture}\n${span} and trailing prose padded out too.`;
  const charStart = filingText.indexOf(span);
  const charEnd = charStart + span.length;
  const vm = buildActionInspectorViewModel(
    {
      ...BASE_ACTION,
      guard_passed: true,
      unverified_reason: null,
      verbatim_span: span,
      char_start: charStart,
      char_end: charEnd,
      context_start: 0,
      context_end: filingText.length,
      filing_text: filingText,
    },
    { participants: [], actorsById: new Map(), links: [] }
  );
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.match(html, /data-testid="inspector-context"/);
  assert.doesNotMatch(html, /Table of Contents/);
  assert.match(html, /avoid page furniture/);
});

test('ActionInspector: no filing_text supplied -> no context block, never a fabricated window', () => {
  const vm = buildActionInspectorViewModel({ ...BASE_ACTION, guard_passed: true, unverified_reason: null }, { participants: [], actorsById: new Map(), links: [] });
  const html = renderToStaticMarkup(React.createElement(ActionInspector, { vm }));
  assert.doesNotMatch(html, /data-testid="inspector-context"/);
});
