'use strict';

const React = require('react');
const styles = require('../../../pages/storylines/admin/storyline-review.module.css');

const h = React.createElement;

function createSourceRequestGuard() {
  let revision = 0;
  let sourceUnitId = null;
  return { begin(id) { sourceUnitId = id; return ++revision; },
    clear() { sourceUnitId = null; revision++; },
    isCurrent(token, id) { return token === revision && id === sourceUnitId; } };
}

function deriveSourceRange(metadata, beforeText, selectedText) {
  if (!metadata || typeof beforeText !== 'string' || typeof selectedText !== 'string'
    || selectedText.length === 0) return null;
  const encoder = new TextEncoder();
  const startByte = metadata.start_byte + encoder.encode(beforeText).byteLength;
  const endByte = startByte + encoder.encode(selectedText).byteLength;
  if (startByte < metadata.start_byte || endByte > metadata.end_byte || endByte <= startByte) return null;
  return { kind: 'SOURCE_RANGE', document_id: metadata.document_id,
    source_unit_id: metadata.source_unit_id, start_byte: startByte, end_byte: endByte };
}

function selectedQuotation(text, metadata, selection) {
  if (typeof text !== 'string' || !metadata || selection?.kind !== 'SOURCE_RANGE'
    || selection.source_unit_id !== metadata.source_unit_id) return null;
  try {
    const bytes = new TextEncoder().encode(text);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.slice(
      selection.start_byte - metadata.start_byte, selection.end_byte - metadata.start_byte));
  } catch { return null; }
}

function evidenceLabel(selection) {
  if (!selection) return 'Choose a source before acceptance.';
  if (selection.kind === 'SOURCE_RANGE') {
    return 'Exact source text selected.';
  }
  return `${selection.evidence_span_ids.length} checked source ${
    selection.evidence_span_ids.length === 1 ? 'span' : 'spans'}`;
}

function AcceptedFact({ fact, conceptTitle, renderValue, renderEvidence, onLoadSourceUnit, sourceUnits }) {
  const [source, setSource] = React.useState({ state: 'IDLE', value: null });
  const selection = fact.evidence_selection || { kind: 'EXISTING_SPANS',
    primary_evidence_span_id: fact.primary_evidence_span_id,
    evidence_span_ids: fact.evidence_span_ids };
  const metadata = selection?.kind === 'SOURCE_RANGE'
    ? sourceUnits.find(row => row.source_unit_id === selection.source_unit_id) : null;
  async function load() {
    if (!metadata || source.state === 'LOADING') return;
    setSource({ state: 'LOADING', value: null });
    try { setSource({ state: 'READY', value: await onLoadSourceUnit(metadata) }); }
    catch { setSource({ state: 'ERROR', value: null }); }
  }
  return h('article', { className: styles.notice },
    h('h3', null, conceptTitle(fact.concept_id, fact.value)),
    renderValue(fact.concept_id, fact.value),
    h('p', null, fact.reason),
    h('p', null, evidenceLabel(selection)),
    selection?.kind === 'EXISTING_SPANS'
      ? h('ul', null, selection.evidence_span_ids.map((id, index) => h('li', { key: id },
        renderEvidence ? renderEvidence(id, index) : h('a', { href: `#saved-evidence-${id}` },
          `Read checked source ${index + 1}`))))
      : metadata && h(React.Fragment, null,
        h('button', { type: 'button', onClick: load }, source.state === 'ERROR'
          ? 'Retry source text' : source.state === 'READY' ? 'Source text opened' : 'Read source text'),
        source.state === 'LOADING' && h('p', { role: 'status' }, 'Opening source text…'),
        source.state === 'READY' && h('p', { className: styles.sourceText, tabIndex: 0 }, source.value.text)));
}

function DraftEditor({ entry, conceptOptions, renderValueEditor, onUpdate, onAccept,
  renderValue, onRetry, onBeginNewIntent, onSetClosed, onLoadSourceUnit, sourceUnits, disabled }) {
  const draft = entry.draft;
  const evidenceUnit = draft.evidence_selection?.kind === 'SOURCE_RANGE'
    ? sourceUnits.find(row => row.source_unit_id === draft.evidence_selection.source_unit_id) : null;
  const [sourceUnitId, setSourceUnitId] = React.useState(evidenceUnit?.source_unit_id
    || sourceUnits[0]?.source_unit_id || '');
  const selectedUnit = sourceUnits.find(row => row.source_unit_id === sourceUnitId) || null;
  const [source, setSource] = React.useState({ state: 'IDLE', value: null });
  const sourceRequest = React.useRef(null);
  if (sourceRequest.current === null) sourceRequest.current = createSourceRequestGuard();
  const patch = change => onUpdate(entry.draft_id, { ...draft, ...change });
  const chooseSource = nextSourceUnitId => {
    sourceRequest.current.clear();
    setSourceUnitId(nextSourceUnitId); setSource({ state: 'IDLE', value: null });
    patch({ evidence_selection: null });
  };
  async function load() {
    if (!selectedUnit || source.state === 'LOADING') return;
    const requestedUnitId = selectedUnit.source_unit_id;
    const request = sourceRequest.current.begin(requestedUnitId);
    setSource({ state: 'LOADING', source_unit_id: requestedUnitId, value: null });
    try {
      const value = await onLoadSourceUnit(selectedUnit);
      if (sourceRequest.current.isCurrent(request, requestedUnitId)) {
        setSource({ state: 'READY', source_unit_id: requestedUnitId, value });
      }
    } catch {
      if (sourceRequest.current.isCurrent(request, requestedUnitId)) {
        setSource({ state: 'ERROR', source_unit_id: requestedUnitId, value: null });
      }
    }
  }
  function selectText(event) {
    if (draft.effect === 'REVISE_AUTHORED_FACT' || source.state !== 'READY' || !selectedUnit
      || source.source_unit_id !== selectedUnit.source_unit_id) return;
    const selection = globalThis.getSelection?.();
    if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!event.currentTarget.contains(range.commonAncestorContainer)) return;
    const prefix = event.currentTarget.ownerDocument.createRange();
    prefix.selectNodeContents(event.currentTarget); prefix.setEnd(range.startContainer, range.startOffset);
    const selected = range.toString();
    const evidenceSelection = deriveSourceRange(selectedUnit, prefix.toString(), selected);
    if (evidenceSelection) patch({ evidence_selection: evidenceSelection });
  }
  const quote = source.state === 'READY' && source.source_unit_id === selectedUnit?.source_unit_id
    ? selectedQuotation(source.value.text, selectedUnit, draft.evidence_selection) : null;
  const incomplete = !draft.concept_id || !draft.value || !draft.reason.trim()
    || !draft.evidence_selection;
  return h('article', { className: styles.notice },
    h('h3', null, entry.label),
    entry.closed && h('p', { role: 'status' }, 'This draft is closed. Reopen it to edit or accept.'),
    entry.accepted && h('p', { role: 'status' }, 'Accepted. This saved draft matches the accepted fact.'),
    entry.priorAcknowledgement && h('p', { role: 'status' },
      'An earlier version was accepted. The current text has not been accepted.'),
    h('label', null, h('span', null, 'Fact type'), h('select', {
      value: draft.concept_id, disabled: disabled || entry.pending || entry.closed,
      onChange: event => patch({ concept_id: event.target.value, value: {} })
    }, h('option', { value: '' }, 'Choose a fact type'), conceptOptions.map(option => h('option', {
      key: option.id, value: option.id
    }, option.label)))),
    draft.concept_id && (entry.closed ? renderValue(draft.concept_id, draft.value || {})
      : renderValueEditor(draft.concept_id, draft.value || {}, value => patch({ value }))),
    draft.effect !== 'REVISE_AUTHORED_FACT' && h('label', null,
      h('span', null, 'Source unit'), h('select', { value: selectedUnit?.source_unit_id || '',
        disabled: disabled || entry.pending || entry.closed, onChange: event => chooseSource(event.target.value) },
      h('option', { value: '' }, 'Choose a source unit'), sourceUnits.map((unit, index) => h('option', {
        key: unit.source_unit_id, value: unit.source_unit_id
      }, `Source ${index + 1}`)))),
    selectedUnit && h(React.Fragment, null,
      h('button', { type: 'button', onClick: load }, source.state === 'ERROR'
        ? 'Retry source text' : source.state === 'READY' ? 'Source text opened' : 'Read source text'),
      source.state === 'LOADING' && h('p', { role: 'status' }, 'Opening source text…'),
      source.state === 'READY' && h(React.Fragment, null,
        h('p', null, draft.effect === 'REVISE_AUTHORED_FACT'
          ? 'This source remains bound to the accepted fact.' : 'Select the exact supporting text below.'),
        h('p', { className: styles.sourceText, tabIndex: 0,
          onMouseUp: draft.effect === 'REVISE_AUTHORED_FACT' ? undefined : selectText,
          onKeyUp: draft.effect === 'REVISE_AUTHORED_FACT' ? undefined : selectText }, source.value.text),
        quote && h('blockquote', null, quote))),
    draft.evidence_selection?.kind === 'EXISTING_SPANS' && h('p', null, evidenceLabel(draft.evidence_selection)),
    h('label', { className: styles.commentEditor }, h('span', null, 'Reason'), h('textarea', {
      rows: 3, maxLength: 4096, value: draft.reason, disabled: disabled || entry.pending || entry.closed,
      onChange: event => patch({ reason: event.target.value }) })),
    entry.dirty && h('p', { role: 'status' }, 'Saving this draft in your browser…'),
    entry.saving && h('p', { role: 'status' }, 'Saving…'),
    entry.closed ? h('button', { type: 'button', disabled,
      onClick: () => onSetClosed(entry.draft_id, false) }, 'Reopen draft')
      : entry.pending ? h('button', { type: 'button', disabled,
      onClick: () => onRetry(entry.draft_id) }, 'Retry unchanged acceptance')
      : entry.conflict ? h('button', { type: 'button', disabled,
        onClick: () => onBeginNewIntent(entry.draft_id) }, 'Use this draft for a new acceptance')
        : !entry.accepted && h(React.Fragment, null,
          h('button', { type: 'button', disabled: disabled || entry.dirty || incomplete,
            onClick: () => onAccept(entry.draft_id) }, entry.label),
          h('button', { type: 'button', disabled: disabled || entry.dirty,
            onClick: () => onSetClosed(entry.draft_id, true) }, 'Keep draft and close')));
}

function LawyerAuthoredFactPanel({ controller, items = [], conceptOptions = [], conceptTitle,
  renderValue, renderValueEditor, renderEvidence = null, readOnly = false }) {
  if (!controller) return null;
  if (controller.state === 'LOADING') return h('section', { className: styles.card,
    'aria-label': 'Lawyer-authored facts' }, h('p', { role: 'status' }, 'Loading lawyer-authored facts…'));
  if (controller.state === 'UNAVAILABLE') return h('section', { className: styles.notice,
    'aria-label': 'Lawyer-authored facts' }, h('p', { role: 'status' }, controller.message));
  const facts = controller.workspace?.lawyer_authored_facts || [];
  const sourceUnits = controller.workspace?.source_units || [];
  return h('section', { className: styles.card, 'aria-label': 'Lawyer-authored facts' },
    h('p', { className: styles.label }, 'Lawyer-authored facts'),
    h('p', null, readOnly ? 'These source-backed facts were accepted by a lawyer.'
      : 'Add a source-backed fact, correct its type, or revise an accepted lawyer fact.'),
    controller.message && h('p', { role: 'status' }, controller.message),
    !readOnly && h('div', { className: styles.actions }, h('button', { type: 'button', disabled: controller.busy,
      onClick: () => controller.onCreate('ADD_MISSING_FACT', null) }, 'Add missing fact')),
    !readOnly && items.map(item => h('button', { type: 'button', key: item.candidate_id,
      disabled: controller.busy, onClick: () => controller.onCreate('RECLASSIFY_FINDING', item) },
    `Reclassify ${conceptTitle(item.concept_id, item.current_value)}`)),
    facts.length > 0 && h('section', { 'aria-label': 'Accepted lawyer-authored facts' },
      facts.map(fact => h('div', { key: fact.lawyer_fact_id },
        h(AcceptedFact, { fact, conceptTitle, renderValue, renderEvidence, sourceUnits,
          onLoadSourceUnit: controller.onLoadSourceUnit }),
        !readOnly && h('button', { type: 'button', disabled: controller.busy,
          onClick: () => controller.onCreate('REVISE_AUTHORED_FACT', fact) }, 'Revise accepted fact')))),
    !readOnly && (controller.drafts || []).map(entry => h(DraftEditor, { key: entry.draft_id, entry,
      conceptOptions, renderValueEditor, renderValue, sourceUnits, disabled: controller.busy,
      onUpdate: controller.onUpdate, onAccept: controller.onAccept, onRetry: controller.onRetry,
      onBeginNewIntent: controller.onBeginNewIntent, onSetClosed: controller.onSetClosed,
      onLoadSourceUnit: controller.onLoadSourceUnit })));
}

module.exports = { LawyerAuthoredFactPanel, createSourceRequestGuard,
  deriveSourceRange, evidenceLabel, selectedQuotation };
