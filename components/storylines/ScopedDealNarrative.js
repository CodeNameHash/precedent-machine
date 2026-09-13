'use strict';

const React = require('react');
const { createOrdinaryNarrativeClient } = require('../../lib/client/ordinary-narrative-client');
const { ScopeEvidence } = require('./ReadScopeView');
const styles = require('./ScopedDealNarrative.module.css');
const h = React.createElement;

function narrativeStatus(revision) {
  return revision.support_status === 'HUMAN_REVIEWED' ? 'Human-reviewed'
    : revision.revision_kind === 'EDITED' ? 'Edited draft' : 'Generated draft';
}

function NarrativeAssertions({ assertions, scopeView, evidenceLoader }) {
  const [evidence, setEvidence] = React.useState({});
  return h('ol', { className: styles.rows }, assertions.map(row => {
    const spans = [...new Set(row.references.flatMap(ref => ref.evidence_span_ids))];
    return h('li', { key: row.assertion_id }, h('p', null, row.text),
      h('details', { className: styles.sources }, h('summary', null, `Sources (${spans.length})`),
        spans.map((span, index) => h('div', { key: span },
          h('p', null, `Source ${index + 1}`),
          h(ScopeEvidence, { evidenceSpanId: span, readScope: scopeView.read_scope,
            value: evidence[span], setValue: value => setEvidence(current => ({ ...current, [span]: value })),
            evidenceLoader })))));
  }));
}

function ScopedDealNarrative({ jobId, scopeView, evidenceLoader, client: suppliedClient = null }) {
  const client = React.useMemo(() => suppliedClient || createOrdinaryNarrativeClient({ jobId, scopeView }),
    [suppliedClient, jobId, scopeView]);
  const [history, setHistory] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [editing, setEditing] = React.useState(null);
  const [pending, setPending] = React.useState(null);
  const [changed, setChanged] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const inFlight = React.useRef(false);
  const editParent = React.useRef(null);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    let cancelled = false;
    client.load().then(value => { if (!cancelled) setHistory(value); })
      .catch(() => { if (!cancelled) setError('The saved summary could not be loaded.'); });
    return () => { cancelled = true; alive.current = false; };
  }, [client]);
  async function reload() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const value = await client.load();
      if (!alive.current) return;
      setHistory(value); setPending(null);
      setChanged(Boolean(editing && editParent.current !== value.narrative_head_id));
      if (editing) setNotice('Latest saved text loaded. Your unsaved wording remains below for comparison. If the saved version changed, cancel this edit before starting from the latest text.');
    } catch { if (alive.current) setError('The saved summary could not be loaded.'); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  const head = history?.revisions.at(-1) || null;
  async function save(action) {
    if (inFlight.current || !head || changed) return;
    inFlight.current = true; setBusy(true); setError(''); setNotice('');
    try {
      const command = pending || { action, requestId: globalThis.crypto.randomUUID(),
        parentId: head.narrative_revision_id,
        ...(action === 'edit_narrative' ? { assertions: head.assertions.map((row, index) => ({
          text: editing[index].trim(), references: row.references })) } : {}) };
      setPending(command);
      const value = await client.save(command);
      if (!alive.current) return;
      setHistory(value); setEditing(null); setPending(null);
      setNotice(action === 'edit_narrative' ? 'Draft saved. Earlier versions are retained.' : 'Human review saved.');
    } catch (failure) {
      if (!alive.current) return;
      if (failure.message === 'NARRATIVE_CHANGED') {
        setChanged(true); setError('The saved summary changed. Load the latest version before saving again.');
      } else setError('The save could not be confirmed. Retry the same save or load the latest version.');
    } finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  return h('section', { className: styles.panel, 'aria-label': 'Deal summary' },
    h('header', { className: styles.header }, h('h2', null, 'Deal summary'),
      head && h('span', { className: styles.badge }, narrativeStatus(head))),
    !history && !error && h('p', { className: styles.note, role: 'status' }, 'Loading saved summary…'),
    history && !head && h('p', { className: styles.note },
      'No narrative has been saved for this reviewed version. The reviewed facts are shown below.'),
    head && h(React.Fragment, null,
      h('p', { className: styles.note }, head.support_status === 'HUMAN_REVIEWED'
        ? 'This wording has been reviewed by a person. It covers only the facts in this saved version.'
        : 'Draft wording, not checked for meaning. Source links alone do not confirm that the wording is supported.'),
      h(NarrativeAssertions, { assertions: head.assertions, scopeView, evidenceLoader }),
      editing && h('div', null,
        h('p', { className: styles.note }, 'Edit the wording only. Each point keeps its existing source links. Saving creates a draft, not an approval.'),
        editing.map((text, index) => h('label', { key: index, className: styles.editor },
          `Point ${index + 1}`, h('textarea', { value: text, maxLength: 1500,
            disabled: busy || Boolean(pending), onChange: event => {
              const value = event.target.value;
              setEditing(current => current.map((old, position) => position === index ? value : old));
            } })))),
      h('div', { className: styles.actions },
        pending && !changed
          ? h('button', { type: 'button', disabled: busy, onClick: () => save(pending.action) },
            busy ? 'Saving…' : 'Retry same save')
          : !editing
            ? h(React.Fragment, null,
              h('button', { type: 'button', disabled: busy || changed,
                onClick: () => { editParent.current = head.narrative_revision_id;
                  setEditing(head.assertions.map(row => row.text)); } }, 'Edit wording'),
              head.support_status !== 'HUMAN_REVIEWED' && h('button', { type: 'button',
                disabled: busy || changed, onClick: () => save('accept_narrative') }, 'Mark wording as reviewed'))
            : h(React.Fragment, null,
              h('button', { type: 'button', disabled: busy || changed || editing.some(text => !text.trim()),
                onClick: () => save('edit_narrative') }, 'Save draft'),
              h('button', { type: 'button', disabled: busy || Boolean(pending),
                onClick: () => { setEditing(null); setNotice(''); setChanged(false); } }, 'Cancel edit'))),
      history.revisions.length > 1 && h('details', { className: styles.history },
        h('summary', null, `Earlier versions (${history.revisions.length - 1})`),
        history.revisions.slice(0, -1).reverse().map(revision => h('article', {
          key: revision.narrative_revision_id },
        h('strong', null, narrativeStatus(revision)), ' · ',
        h('time', { dateTime: revision.recorded_at }, revision.recorded_at.slice(0, 16).replace('T', ' ') + ' UTC'),
        h(NarrativeAssertions, { assertions: revision.assertions, scopeView, evidenceLoader }))))),
    notice && h('p', { className: styles.note, role: 'status' }, notice),
    error && h('p', { className: styles.error, role: 'alert' }, error),
    error && h('div', { className: styles.actions }, h('button', { type: 'button', disabled: busy,
      onClick: reload }, 'Load latest version')));
}

module.exports = { ScopedDealNarrative, NarrativeAssertions, narrativeStatus };
