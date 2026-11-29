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
function shouldPollGeneration(status, polls) {
  return ['QUEUED', 'RUNNING'].includes(status) && Number.isSafeInteger(polls)
    && polls >= 0 && polls < 30;
}
function retainedGenerationOperation(current, randomUUID) {
  return current || randomUUID();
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

function NarrativeSupport({ client, revision }) {
  const [value, setValue] = React.useState(null);
  const [status, setStatus] = React.useState('idle');
  const alive = React.useRef(true);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function load() {
    if (status === 'loading') return;
    setStatus('loading'); setValue(null);
    try {
      const result = await client.loadSupport(revision.narrative_revision_id);
      if (alive.current) { setValue(result); setStatus('ready'); }
    } catch { if (alive.current) setStatus('error'); }
  }
  const labels = { SUPPORTED_WITHIN_ELIGIBLE_INPUT: 'No issues found in the checked facts',
    ISSUES_FOUND: 'Issues found', UNCERTAIN: 'Needs review' };
  return h('section', { className: styles.note },
    h('button', { type: 'button', onClick: load, disabled: status === 'loading' },
      status === 'loading' ? 'Loading check…' : 'Saved wording check'),
    status === 'error' && h('p', { role: 'alert' }, 'The saved check could not be loaded.'),
    value && h(React.Fragment, null,
      !value.is_current_head && h('p', null, 'This check is for an earlier version.'),
      value.assessments.length === 0 ? h('p', null, 'No machine check is saved for this version.')
        : value.assessments.map(row => h('details', { key: row.assessment_id },
          h('summary', null, labels[row.outcome]),
          h('p', null, 'Checks the saved facts only. Not human approval or a complete Background review.'),
          h('ul', null, row.assertion_checks.map(check => h('li', { key: check.assertion_id },
            h('p', null, revision.assertions.find(a => a.assertion_id === check.assertion_id)?.text),
            h('p', null, check.explanation)))),
          row.fact_coverage.filter(check => check.outcome !== 'COVERED').map(check =>
            h('p', { key: check.occurrence_id }, check.explanation))))));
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
  const [generation, setGeneration] = React.useState(null);
  const [generationError, setGenerationError] = React.useState('');
  const [generationPollTick, setGenerationPollTick] = React.useState(0);
  const inFlight = React.useRef(false);
  const generationOperation = React.useRef(null);
  const generationPolls = React.useRef(0);
  const editParent = React.useRef(null);
  const alive = React.useRef(true);
  const scopeEpoch = React.useRef(0);
  React.useEffect(() => {
    alive.current = true;
    const epoch = ++scopeEpoch.current;
    let cancelled = false;
    client.load().then(value => { if (!cancelled && scopeEpoch.current === epoch) setHistory(value); })
      .catch(() => { if (!cancelled && scopeEpoch.current === epoch) setError('The saved summary could not be loaded.'); });
    if (typeof client.loadGenerationStatus === 'function') {
      client.loadGenerationStatus().then(status => {
        if (!cancelled && scopeEpoch.current === epoch) setGeneration(status);
      }).catch(() => {
        if (!cancelled && scopeEpoch.current === epoch) setGenerationError('Draft status is not available.');
      });
    } else setGeneration({ state: 'UNAVAILABLE' });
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
  const generationStatus = generation?.result?.status || (generation?.state === 'UNAVAILABLE'
    ? 'UNAVAILABLE' : null);
  const refreshGeneration = React.useCallback(async () => {
    if (inFlight.current || typeof client.loadGenerationStatus !== 'function') return;
    const epoch = scopeEpoch.current;
    inFlight.current = true; setGenerationError('');
    try {
      const value = await client.loadGenerationStatus();
      if (!alive.current || scopeEpoch.current !== epoch) return;
      setGeneration(value);
      if (value?.result?.status === 'READY') {
        const saved = await client.load();
        if (!alive.current || scopeEpoch.current !== epoch) return;
        setHistory(saved); setNotice('Generated draft loaded. Its wording has not been reviewed.');
      }
    } catch { if (alive.current && scopeEpoch.current === epoch) setGenerationError('Draft status is not available.'); }
    finally { inFlight.current = false;
      if (alive.current && scopeEpoch.current === epoch) setGenerationPollTick(value => value + 1); }
  }, [client]);
  React.useEffect(() => {
    if (!shouldPollGeneration(generationStatus, generationPolls.current)) return undefined;
    const timer = setTimeout(() => { generationPolls.current += 1; refreshGeneration(); }, 2000);
    return () => clearTimeout(timer);
  }, [generationStatus, generation?.result?.version, generationPollTick, refreshGeneration]);
  async function requestGeneration() {
    if (inFlight.current || head) return;
    inFlight.current = true; setBusy(true); setError(''); setGenerationError(''); setNotice('');
    try {
      generationOperation.current = retainedGenerationOperation(generationOperation.current,
        () => globalThis.crypto.randomUUID());
      const value = await client.requestGeneration({ operationId: generationOperation.current,
        expectedNarrativeHeadId: null });
      if (!alive.current) return;
      generationPolls.current = 0; setGeneration(value);
      setNotice('Draft requested. It will remain a draft until its wording is reviewed.');
    } catch { if (alive.current) setGenerationError('The draft request could not be confirmed. Retry checks the same request.'); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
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
    head && typeof client.loadSupport === 'function' && h(NarrativeSupport, {
      key: head.narrative_revision_id, client, revision: head }),
    !history && !error && h('p', { className: styles.note, role: 'status' }, 'Loading saved summary…'),
    history && !head && h('p', { className: styles.note },
      'No narrative has been saved for this reviewed version. The reviewed facts are shown below.'),
    history && !head && generationStatus === 'NOT_RUN' && h('div', { className: styles.actions },
      h('button', { type: 'button', disabled: busy, onClick: requestGeneration },
        busy ? 'Requesting…' : 'Request draft')),
    history && !head && generationStatus === 'NO_ELIGIBLE_FACTS'
      && h('p', { className: styles.note },
        'This reviewed version has no positive facts that can support a draft. Review and publish at least one fact before requesting wording.'),
    history && !head && ['QUEUED', 'RUNNING'].includes(generationStatus)
      && h(React.Fragment, null, h('p', { className: styles.note, role: 'status' },
        generationStatus === 'QUEUED' ? 'Draft requested. Waiting for the private worker.'
          : 'The private worker is preparing the draft.'),
      h('div', { className: styles.actions }, h('button', { type: 'button', disabled: busy,
        onClick: refreshGeneration }, 'Check draft status'))),
    history && !head && generationStatus === 'READY'
      && h('div', { className: styles.actions }, h('button', { type: 'button', disabled: busy,
        onClick: reload }, 'Load saved draft')),
    history && !head && ['FAILED', 'RECOVERY_REQUIRED'].includes(generationStatus)
      && h('p', { className: styles.error, role: 'alert' },
        'The draft was not saved. No wording has been approved. An operator must inspect the retained attempt.'),
    history && !head && generationStatus === 'UNAVAILABLE'
      && h('p', { className: styles.note }, 'Draft generation is not available.'),
    head && h(React.Fragment, null,
      h('p', { className: styles.note }, head.support_status === 'HUMAN_REVIEWED'
        ? 'This wording has been reviewed by a person. It covers only the facts in this saved version.'
        : 'Draft wording, not human-reviewed. Any saved machine check is shown separately. Source links alone do not confirm that the wording is supported.'),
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
    generationError && h(React.Fragment, null,
      h('p', { className: styles.error, role: 'alert' }, generationError),
      history && !head && h('div', { className: styles.actions },
        generationOperation.current
          ? h('button', { type: 'button', disabled: busy, onClick: requestGeneration },
            'Retry same request')
          : h('button', { type: 'button', disabled: busy, onClick: refreshGeneration },
            'Check draft status'))),
    error && h('p', { className: styles.error, role: 'alert' }, error),
    error && h('div', { className: styles.actions }, h('button', { type: 'button', disabled: busy,
      onClick: reload }, 'Load latest version')));
}

module.exports = { ScopedDealNarrative, NarrativeAssertions, NarrativeSupport, narrativeStatus,
  shouldPollGeneration, retainedGenerationOperation };
