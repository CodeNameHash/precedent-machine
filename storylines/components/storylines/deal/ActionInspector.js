// WP-V5-018b (step 17) — the action inspector: the evidence-tier panel every
// track-phase bar / action-list row opens onto. IV.5 rule 3 ("every fact
// inspects to its span"): the verbatim span + CitationChip are always
// rendered, even when the citation is unresolvable (CitationChip already
// discloses that honestly — this component does not special-case it).
//
// Zero client JS: revealed via CSS :target (styles/deal-page.css) keyed off
// this component's `id="action-{id}"` wrapper — a plain <a href="#action-…">
// anywhere on the page (TracksChart bars, ActionList rows, other inspectors'
// link rows) opens it. Guard flags are rendered unconditionally — a clean
// guard_passed=true is shown, not omitted, so "nothing to report" is never
// confused with "not disclosed".
//
// Plain React.createElement, no JSX (matches components/chrome/fidelity/*
// so tests/ui/deal-page/*.test.js can require() + render under `node --test`
// with no build step).

'use strict';

const React = require('react');
const { TypedNumber } = require('../../chrome/fidelity/TypedNumber');
const { CitationChip } = require('../../chrome/fidelity/CitationChip');
const { humanizeReason } = require('./lib');

function field(label, value) {
  if (value === null || value === undefined || value === '') return null;
  return React.createElement(
    'div',
    { className: 'mtx-inspector-field', key: label },
    React.createElement('span', { className: 'mtx-inspector-field-label' }, label),
    React.createElement('span', { className: 'mtx-inspector-field-value' }, value)
  );
}

function participantRow(p) {
  return React.createElement(
    'li',
    { className: 'mtx-inspector-participant', key: `${p.partyId}-${p.role}` },
    React.createElement('span', { className: 'mtx-inspector-participant-role' }, p.role),
    React.createElement('span', { className: 'mtx-inspector-participant-label' }, p.label || 'unresolved actor'),
    p.side ? React.createElement('span', { className: 'mtx-inspector-participant-side' }, `(${p.side})`) : null,
    p.cohortNote ? React.createElement('span', { className: 'mtx-inspector-participant-note' }, humanizeReason(p.cohortNote)) : null
  );
}

function linkRow(l) {
  const label = `${l.direction === 'outgoing' ? '→' : '←'} ${l.linkType.replace(/_/g, ' ')} (${l.targetLabel})`;
  return React.createElement(
    'li',
    { className: 'mtx-inspector-link', key: l.id, 'data-testid': 'inspector-link', 'data-link-type': l.linkType },
    l.href
      ? React.createElement('a', { href: l.href, className: 'mtx-inspector-link-anchor' }, label)
      : React.createElement('span', { className: 'mtx-inspector-link-unnavigable' }, `${label} — no on-page anchor for ${l.targetLabel}`)
  );
}

/** Guard disclosure — always rendered, never dropped (IV.5). */
function guardBlock(guard) {
  return React.createElement(
    'div',
    { className: 'mtx-inspector-guard', 'data-testid': 'inspector-guard', 'data-guard-passed': String(guard.passed) },
    React.createElement(
      'span',
      { className: `mtx-inspector-guard-flag ${guard.passed ? 'is-pass' : 'is-fail'}` },
      guard.passed === null ? 'guard: not recorded' : guard.passed ? 'guard: passed' : 'guard: FAILED'
    ),
    guard.unverifiedReason
      ? React.createElement('span', { className: 'mtx-inspector-guard-reason' }, humanizeReason(guard.unverifiedReason))
      : null,
    guard.extractorVersion ? React.createElement('span', { className: 'mtx-inspector-guard-version' }, guard.extractorVersion) : null
  );
}

function ActionInspector({ vm }) {
  if (!vm) throw new Error('ActionInspector: requires a view model from buildActionInspectorViewModel');
  return React.createElement(
    'section',
    { className: 'mtx-inspector', id: `action-${vm.id}`, 'data-testid': 'action-inspector', 'aria-label': `action ${vm.actionType}` },
    React.createElement(
      'header',
      { className: 'mtx-inspector-header' },
      React.createElement('span', { className: 'mtx-inspector-type' }, vm.actionType.replace(/_/g, ' ')),
      React.createElement(CitationChip, { citation: vm.citation }),
      React.createElement('a', { className: 'mtx-inspector-close', href: '#', 'aria-label': 'close inspector' }, '×')
    ),
    React.createElement(
      'blockquote',
      { className: 'mtx-inspector-span' },
      vm.citation.verbatim_span || '(no verbatim span on this row)'
    ),
    // Design-polish follow-up (Ben, 2026-07-25): a surrounding context
    // window, when the data layer supplies one, already clamped past page
    // furniture (lib/storylines/context-clamp.js) — never rendered raw.
    vm.citation.context
      ? React.createElement(
          'details',
          { className: 'mtx-inspector-context', 'data-testid': 'inspector-context' },
          React.createElement('summary', null, 'surrounding context'),
          React.createElement('p', { className: 'mtx-inspector-context-text' }, vm.citation.context.text),
          vm.citation.context.truncated_for_furniture
            ? React.createElement(
                'p',
                { className: 'mtx-inspector-context-note' },
                'context trimmed short of the requested window to avoid page furniture (a table-of-contents repeat)'
              )
            : null
        )
      : null,
    React.createElement(
      'div',
      { className: 'mtx-inspector-fields' },
      field('occurred', vm.occurredOn || (vm.dateLo || vm.dateHi ? `${vm.dateLo || '?'} .. ${vm.dateHi || '?'}` : 'unresolved')),
      field('date kind', vm.dateKind),
      field('channel', vm.channel),
      field('valence', vm.valence),
      field('publicity', vm.publicity),
      field('cause', vm.cause),
      field('agreement type', vm.agreementType),
      field('document stage', vm.documentStage),
      vm.confidence
        ? React.createElement(
            'div',
            { className: 'mtx-inspector-field' },
            React.createElement('span', { className: 'mtx-inspector-field-label' }, 'confidence'),
            React.createElement(TypedNumber, { number: vm.confidence })
          )
        : null
    ),
    guardBlock(vm.guard),
    vm.participants.length
      ? React.createElement(
          'div',
          { className: 'mtx-inspector-section' },
          React.createElement('p', { className: 'mtx-inspector-section-label' }, 'participants'),
          React.createElement('ul', { className: 'mtx-inspector-participants' }, vm.participants.map(participantRow))
        )
      : null,
    vm.links.length
      ? React.createElement(
          'div',
          { className: 'mtx-inspector-section' },
          React.createElement('p', { className: 'mtx-inspector-section-label' }, 'links'),
          React.createElement('ul', { className: 'mtx-inspector-links' }, vm.links.map(linkRow))
        )
      : null,
    React.createElement(
      'details',
      { className: 'mtx-inspector-attrs' },
      React.createElement('summary', null, 'attrs (raw)'),
      React.createElement('code', null, JSON.stringify(vm.attrs))
    )
  );
}

module.exports = { ActionInspector, guardBlock, participantRow, linkRow };
