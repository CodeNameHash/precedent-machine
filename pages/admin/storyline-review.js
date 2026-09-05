import { useMemo, useState } from 'react';
import styles from './storyline-review.module.css';
import route from '../../lib/server/phase1b-review-route.js';
import runtime from '../../lib/server/phase1b-review-store.js';

export async function getServerSideProps({ req, res }) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
  try {
    route.authenticateReviewer(req, process.env);
    const reviewRuntime = await runtime.getPhase1BReviewRuntime();
    const workspace = await reviewRuntime.review.getReviewWorkspace({
      analysis_snapshot_id: reviewRuntime.analysis_snapshot_id
    });
    return { props: { workspace: route.redactPrivateFields(workspace), unavailable: null } };
  } catch (error) {
    if (error?.message === 'PHASE1B_AUTH_REQUIRED') {
      res.statusCode = 401;
      res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
      return { props: { workspace: null, unavailable: 'Sign in with an authorised reviewer credential.' } };
    }
    res.statusCode = 503;
    return { props: { workspace: null, unavailable: 'The separate non-production review store is not configured.' } };
  }
}

function JsonValueEditor({ value, onChange }) {
  return (
    <div className={styles.fields}>
      {['bidder', 'target', 'proposal_date', 'consideration'].map((field) => (
        <label key={field} className={field === 'consideration' ? styles.wideField : undefined}>
          <span>{field.replaceAll('_', ' ')}</span>
          {field === 'consideration'
            ? <textarea rows={3} wrap="soft" value={value[field] || ''} onChange={(event) => onChange({ ...value, [field]: event.target.value })} />
            : <input value={value[field] || ''} onChange={(event) => onChange({ ...value, [field]: event.target.value })} />}
        </label>
      ))}
    </div>
  );
}

export default function StorylineReview({ workspace: initialWorkspace, unavailable }) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const item = workspace?.review_queue?.[0] || null;
  const [editedValue, setEditedValue] = useState(item?.current_value || {});
  const [reason, setReason] = useState('Confirmed against the cited SEC context.');
  const [comment, setComment] = useState('');
  const activeRelease = workspace?.release_pointer?.active_release_id || null;
  const latestReviewed = workspace?.reviewed_snapshots
    ?.filter((reviewed) => reviewed.review_head_id === workspace.overlay_head_id && !workspace.releases.some((release) => release.reviewed_snapshot_id === reviewed.reviewed_snapshot_id))
    .at(-1) || null;
  const latestInactive = useMemo(
    () => workspace?.releases?.filter((release) => release.storyline_release_id !== activeRelease && (release.parent_release_id || null) === activeRelease).at(-1) || null,
    [workspace, activeRelease]
  );

  async function refresh({ preserveProposalEdit = false } = {}) {
    const response = await fetch('/api/storylines/review', { credentials: 'same-origin' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || 'Unable to reload the review.');
    setWorkspace(body);
    if (!preserveProposalEdit && body.review_queue?.[0]) setEditedValue(body.review_queue[0].current_value);
  }

  async function saveComment() {
    const text = comment;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/storylines/review', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'comment',
          analysis_snapshot_id: workspace.analysis_snapshot_id,
          expected_store_version: workspace.store_version,
          text
        })
      });
      const body = await response.json();
      if (response.status === 409) {
        await refresh({ preserveProposalEdit: true });
        throw new Error('The review changed while you were writing. Your drafts are still here. Check the latest state, then save the comment again.');
      }
      if (!response.ok) throw new Error(body.error || 'The comment could not be saved.');
      await refresh({ preserveProposalEdit: true });
      setComment((current) => current === text ? '' : current);
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  async function act(payload) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/storylines/review', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis_snapshot_id: workspace.analysis_snapshot_id, ...payload })
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'The action failed.');
      await refresh();
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  }

  if (!workspace) return <main className={styles.unavailable}><h1>Deal Storylines review</h1><p>{unavailable}</p></main>;

  const undecidedExcluded = workspace.excluded_items.find((excluded) => excluded.current_review_state === 'PROPOSED' || excluded.review_state === 'PROPOSED');
  const reconsiderableBid = workspace.excluded_items.find((excluded) => excluded.concept_id === 'bid.proposal' && ['REJECTED', 'DEFERRED'].includes(excluded.review_state));
  const coverageIds = workspace.current_coverage_confirmations.map((row) => row.coverage_confirmation_id);
  const activeReviewed = workspace.reviewed_snapshots.find((row) => (
    workspace.releases.find((release) => release.storyline_release_id === activeRelease)?.reviewed_snapshot_id === row.reviewed_snapshot_id
  ));
  const reopenCandidate = activeReviewed?.accepted_revisions?.[0]?.candidate_id;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div><p className={styles.eyebrow}>Private lawyer workspace</p><h1>Metsera / Pfizer</h1></div>
        <div className={styles.status}><span>Phase 1B</span><strong>{activeRelease ? 'Reviewed release active' : 'No active release'}</strong></div>
      </header>

      <section className={styles.notice}>
        <strong>Human decision required.</strong> The proposal came from a recorded, injected provider. It remains proposed until an authorised lawyer acts here. No paid live model call is used.
      </section>

      {error && <p className={styles.error}>{error}</p>}

      {item ? (
        <section className={styles.grid}>
          <article className={styles.card}>
            <p className={styles.label}>One-item review queue</p>
            <h2>September 21 Pfizer proposal</h2>
            <JsonValueEditor value={editedValue} onChange={setEditedValue} />
            <label className={styles.reason}><span>Decision reason</span><input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
            <div className={styles.actions}>
              <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'ACCEPT', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Accept</button>
              <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'EDIT', edited_value: editedValue, expected_overlay_head_id: workspace.overlay_head_id, reason })}>Save edit and accept</button>
              <button className={styles.secondary} disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'REJECT', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Reject</button>
            </div>
          </article>
          <aside className={styles.evidence}>
            <div><p className={styles.label}>Exact paragraph</p><p>{item.exact_paragraph}</p></div>
            <div><p className={styles.label}>Governing context</p><p>{item.governing_context}</p></div>
            <a href={item.wider_filing_url} target="_blank" rel="noreferrer">Open wider SEC filing</a>
          </aside>
        </section>
      ) : <section className={styles.card}><p className={styles.label}>Review queue</p><h2>No bid decision is waiting.</h2></section>}

      <section className={styles.card}>
        <p className={styles.label}>Review notes</p>
        <label className={styles.commentEditor}>
          <span>Comment</span>
          <textarea rows={4} maxLength={5000} wrap="soft" value={comment} onChange={(event) => setComment(event.target.value)} />
        </label>
        <button disabled={busy || comment.trim().length === 0} onClick={saveComment}>Save comment</button>
        <div className={styles.commentHistory}>
          {workspace.review_comments.length === 0 ? <p>No comments yet.</p> : workspace.review_comments.map((saved) => (
            <article key={saved.review_comment_id}>
              <time dateTime={saved.created_at}>{saved.created_at.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')}</time>
              <p>{saved.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.card}>
        <p className={styles.label}>Excluded and incomplete items</p>
        {workspace.excluded_items.map((excluded) => <div className={styles.excluded} key={excluded.candidate_id}><strong>{excluded.concept_id}</strong><span>{excluded.review_state || excluded.reason}</span><p>{excluded.exact_paragraph}</p></div>)}
        {undecidedExcluded && <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: undecidedExcluded.candidate_id, decision: 'DEFER', expected_overlay_head_id: workspace.overlay_head_id, reason: 'Excluded from the Phase 1B factual output pending later vocabulary review.' })}>Defer excluded proposal</button>}
        {reconsiderableBid && <button disabled={busy} onClick={() => act({ action: 'reconsider', candidate_id: reconsiderableBid.candidate_id, expected_overlay_head_id: workspace.overlay_head_id, reason: 'Returned to review for a new decision.' })}>Return bid to review</button>}
      </section>

      <section className={styles.releaseFlow}>
        <div className={styles.card}><p className={styles.label}>1. Passages reviewed</p><p>Confirm only the two displayed passages. The wider filing remains partly reviewed.</p><button disabled={busy || item || Boolean(undecidedExcluded)} onClick={() => act({ action: 'confirm_coverage', concept_id: 'bid.proposal', coverage_state: 'PARTIAL', source_roles: workspace.source_scope.source_roles, governed_source_unit_ids: workspace.source_scope.governed_source_unit_ids, sec_cutoff: workspace.source_scope.sec_cutoff, expected_overlay_head_id: workspace.overlay_head_id, reason: 'Confirmed the two governed Phase 1B passages. The wider filing remains partly reviewed.' })}>Confirm passages reviewed</button></div>
        <div className={styles.card}><p className={styles.label}>2. Save reviewed version</p><p>Save a fixed version. Only accepted answers enter the fact shown to readers.</p><button disabled={busy || item || coverageIds.length === 0} onClick={() => act({ action: 'seal', expected_overlay_head_id: workspace.overlay_head_id, coverage_confirmation_ids: coverageIds, trust_envelope_id: workspace.proposed_trust_envelope.trust_envelope_id })}>Save reviewed version</button></div>
        <div className={styles.card}><p className={styles.label}>3. Publish version</p><p>Prepare the reviewed version without changing what readers currently see.</p><button disabled={busy || !latestReviewed} onClick={() => act({ action: 'publish', reviewed_snapshot_id: latestReviewed.reviewed_snapshot_id, parent_release_id: activeRelease, expected_active_release_id: activeRelease })}>Publish version</button></div>
        <div className={styles.card}><p className={styles.label}>4. Make current</p><p>Make the new version current. The former version stays available below.</p><button disabled={busy || !latestInactive} onClick={() => act({ action: 'activate', storyline_release_id: latestInactive.storyline_release_id, expected_active_release_id: activeRelease })}>Make current</button></div>
      </section>

      {activeRelease && reopenCandidate && !item && <section className={styles.card}><p className={styles.label}>Revision</p><h2>Reopen the active bid</h2><p>The active release remains unchanged while the successor is reviewed.</p><button disabled={busy} onClick={() => act({ action: 'reopen', storyline_release_id: activeRelease, candidate_id: reopenCandidate, expected_overlay_head_id: workspace.overlay_head_id, reason: 'Opened for a successor reviewed release.' })}>Reopen bid</button></section>}

      <section className={styles.history}>
        <p className={styles.label}>Preserved versions</p>
        {workspace.release_views.length === 0 ? <p>No reviewed versions yet.</p> : workspace.release_views.map((release) => <article key={release.storyline_release_id} className={styles.releaseView}>
          <div><strong>{release.storyline_release_id === activeRelease ? 'Current version' : release.storyline_release_id === workspace.release_pointer.former_release_id ? 'Former version' : 'Published, not current'}</strong><code>{release.storyline_release_id}</code></div>
          {release.accepted_facts.map((fact, index) => <div className={styles.releaseFact} key={`${release.storyline_release_id}-${index}`}><strong>{fact.value.bidder} proposal</strong><p>{fact.value.consideration}</p><details><summary>Read preserved evidence</summary><p>{fact.exact_paragraph}</p><p>{fact.governing_context}</p><a href={fact.wider_filing_url} target="_blank" rel="noreferrer">Open SEC filing</a></details></div>)}
          <p>{release.trust_envelope.excluded_items.length} excluded item(s). Coverage: {release.trust_envelope.confirmed_coverage.map((row) => row.coverage_state).join(', ') || 'not confirmed'}.</p>
        </article>)}
      </section>
    </main>
  );
}
