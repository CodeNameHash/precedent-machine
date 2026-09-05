import { useEffect, useState } from 'react';
import Link from 'next/link';
import styles from './storyline-review.module.css';
import route from '../../lib/server/phase1b-review-route.js';
import runtime from '../../lib/server/phase1b-review-store.js';

export async function getServerSideProps({ req, res, query }) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
  try {
    route.authenticateReviewer(req, process.env);
    const workspaceKey = route.requestedWorkspaceKey({ query });
    const reviewRuntime = await runtime.getPhase1BReviewRuntime(workspaceKey);
    const workspace = await reviewRuntime.review.getReviewWorkspace({
      analysis_snapshot_id: reviewRuntime.analysis_snapshot_id
    });
    return { props: { workspace: route.redactPrivateFields({ ...workspace, workspace_key: workspaceKey }), unavailable: null } };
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

const CONCEPT_FIELDS = {
  'bid.proposal': ['bidder', 'target', 'proposal_date', 'consideration'],
  'bid.announcement_basis': ['bidder', 'target', 'announcement_date', 'date_qualifier', 'basis'],
  'bid.post_date_willingness': ['bidder', 'target', 'timing_reference', 'modality', 'willingness'],
  'bid.relative_order': ['relationship', 'sequence_language']
};

const CONCEPT_TITLES = {
  'bid.proposal': 'September 21 Pfizer proposal',
  'bid.announcement_basis': 'Proposed announcement timing basis',
  'bid.post_date_willingness': "Pfizer's stated willingness to transact",
  'bid.relative_order': 'Same-day bid order',
  'bid.board_discussion': 'Board discussion'
};

const SOURCE_ROLE_TITLES = { MERGER_PROXY_DEFINITIVE: 'Definitive merger proxy' };

const DISPLAY_VALUES = {
  ON_OR_AROUND: 'On or around',
  PROPOSAL_BASIS: 'Basis of the proposal',
  THEREAFTER: 'Thereafter',
  MAY_NOT: 'May not',
  ENTER_TRANSACTION: 'Enter into a transaction',
  BEFORE: 'Before'
};

const FIXED_SOURCE_FIELDS = new Set(['date_qualifier', 'basis', 'timing_reference', 'modality', 'willingness', 'relationship']);
const FIELD_LABELS = { date_qualifier: 'Date wording', timing_reference: 'Timing wording', modality: 'Qualification', willingness: 'Action', relationship: 'Proposed order' };

function formatSecCutoff(value) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short'
  }).format(new Date(value));
}

function openingExcerpt(value) {
  const text = String(value || '').trim();
  return text.length > 110 ? `${text.slice(0, 107).trimEnd()}...` : text;
}

function JsonValueEditor({ conceptId, value, onChange }) {
  return (
    <div className={styles.fields}>
      {(CONCEPT_FIELDS[conceptId] || Object.keys(value)).map((field) => (
        <label key={field} className={field === 'consideration' ? styles.wideField : undefined}>
          <span>{FIELD_LABELS[field] || field.replaceAll('_', ' ')}</span>
          {FIXED_SOURCE_FIELDS.has(field)
            ? <input readOnly value={DISPLAY_VALUES[value[field]] || value[field] || ''} />
            : field === 'consideration'
            ? <textarea rows={3} wrap="soft" value={value[field] || ''} onChange={(event) => onChange({ ...value, [field]: event.target.value })} />
            : <input value={value[field] || ''} onChange={(event) => onChange({ ...value, [field]: event.target.value })} />}
        </label>
      ))}
    </div>
  );
}

function CompleteSourceContext({ item }) {
  if (item?.proposal.concept_id !== 'bid.post_date_willingness') return null;
  return (
    <div>
      <p className={styles.label}>Complete saved source context</p>
      <p>Source context, not an additional accepted fact.</p>
      <p className={styles.sourceText} role="region" aria-label="Complete saved source context" tabIndex={0}>{item.exact_paragraph}</p>
    </div>
  );
}

export default function StorylineReview(props) {
  return <ReviewWorkspace key={props.workspace?.analysis_snapshot_id || 'unavailable'} {...props} />;
}

function ReviewWorkspace({ workspace: initialWorkspace, unavailable }) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const item = workspace?.review_queue?.[0] || null;
  const acceptedBid = workspace?.accepted_items?.find((row) => row.proposal.concept_id === 'bid.proposal') || null;
  const displayedBid = item || acceptedBid;
  const [sourceContext, setSourceContext] = useState(null);
  const [contextError, setContextError] = useState('');
  const [contextAttempt, setContextAttempt] = useState(0);
  const snapshotId = workspace?.analysis_snapshot_id;
  const workspaceQuery = workspace?.workspace_key && workspace.workspace_key !== 'metsera-phase1b'
    ? `?workspace=${encodeURIComponent(workspace.workspace_key)}` : '';
  useEffect(() => {
    if (!snapshotId) return undefined;
    let cancelled = false;
    setContextError('');
    fetch(`/api/storylines/review?context=1${workspaceQuery ? `&workspace=${encodeURIComponent(workspace.workspace_key)}` : ''}`, { credentials: 'same-origin' })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || body.analysis_snapshot_id !== snapshotId || body.verification_state !== 'MATCHES_SAVED_SOURCE') {
          throw new Error('Wider source could not be verified against the saved filing. The saved passages remain unchanged.');
        }
        if (!cancelled) setSourceContext(body);
      })
      .catch(() => {
        if (!cancelled) setContextError('Wider source could not be verified against the saved filing. The saved passages remain unchanged.');
      });
    return () => { cancelled = true; };
  }, [snapshotId, contextAttempt, workspaceQuery, workspace?.workspace_key]);
  const [editedValue, setEditedValue] = useState(item?.current_value || {});
  const [reason, setReason] = useState('Confirmed against the cited SEC context.');
  const [comment, setComment] = useState('');
  const activeRelease = workspace?.release_pointer?.active_release_id || null;

  async function refresh({ preserveProposalEdit = false } = {}) {
    const response = await fetch(`/api/storylines/review${workspaceQuery}`, { credentials: 'same-origin' });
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
      const response = await fetch(`/api/storylines/review${workspaceQuery}`, {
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
      const response = await fetch(`/api/storylines/review${workspaceQuery}`, {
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
  const reconsiderableItem = workspace.excluded_items.find((excluded) => CONCEPT_FIELDS[excluded.concept_id] && ['REJECTED', 'DEFERRED'].includes(excluded.review_state));
  const publicationSummary = workspace.publication_summary;
  const displayedSecCutoff = publicationSummary?.coverage && formatSecCutoff(publicationSummary.coverage.sec_cutoff);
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

      <nav className={styles.workspaceNav} aria-label="Review workspace">
        <Link prefetch={false} aria-current={workspace.workspace_key === 'metsera-phase1b' ? 'page' : undefined} href="/admin/storyline-review">Accepted original</Link>
        <Link prefetch={false} aria-current={workspace.workspace_key === 'metsera-phase1b-bid-refinement' ? 'page' : undefined} href="/admin/storyline-review?workspace=metsera-phase1b-bid-refinement">Bid refinements</Link>
      </nav>

      <section className={styles.notice}>
        <strong>Lawyer review.</strong> The proposals came from a checked recorded provider. Only answers accepted here become reviewed facts. Related source text is not automatically accepted. No paid live model call is used.
      </section>

      {workspace.workspace_key === 'metsera-phase1b-bid-refinement' && <section className={styles.notice}><strong>Additional bid review.</strong> Your existing bid acceptance is carried forward. Its value and evidence are unchanged. The announcement timing and Pfizer&apos;s later willingness are separate proposals. Neither is a hard expiry. Same-day bid order is unknown because these passages do not state the order of two bids.</section>}

      {error && <p className={styles.error}>{error}</p>}

      {item && acceptedBid && <section className={styles.card}>
        <p className={styles.label}>Accepted bid, preserved</p>
        <h2>September 21 Pfizer proposal</h2>
        <p>This accepted answer remains fixed while the separate conditions are reviewed.</p>
        <dl className={styles.acceptedValue}>
          {['bidder', 'target', 'proposal_date', 'consideration'].map((field) => <div key={field}><dt>{field.replaceAll('_', ' ')}</dt><dd>{acceptedBid.current_value[field]}</dd></div>)}
        </dl>
        <details><summary>Read accepted bid evidence</summary><p>{acceptedBid.proposal.evidence.quotation}</p><p>{acceptedBid.exact_paragraph}</p></details>
        {acceptedBid.related_context?.map((related) => <details key={related.candidate_id}>
          <summary>{related.concept_id === 'bid.board_discussion' ? 'Related Board discussion' : 'Related source context'}</summary>
          <p>This passage concerns the accepted proposal. Its separate facts have not been accepted.</p>
          <p className={styles.sourceText} role="region" aria-label="Related filing text" tabIndex={0}>{sourceContext?.passages.find((passage) => passage.source_unit_id === related.source_unit_id)?.text || related.exact_passage}</p>
        </details>)}
      </section>}

      {workspace.accepted_items.filter((accepted) => accepted.proposal.concept_id !== 'bid.proposal').map((accepted) => <section className={styles.card} key={accepted.candidate_id}>
        <p className={styles.label}>Accepted refinement, preserved</p>
        <h2>{CONCEPT_TITLES[accepted.proposal.concept_id] || accepted.proposal.concept_id}</h2>
        <dl className={styles.acceptedValue}>
          {Object.entries(accepted.current_value).filter(([key]) => key !== 'related_bid_evidence_sha256').map(([key, value]) => <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{DISPLAY_VALUES[value] || value}</dd></div>)}
        </dl>
        <CompleteSourceContext item={accepted} />
        <details><summary>Read accepted evidence</summary><p>{accepted.proposal.evidence.quotation}</p><p>{accepted.exact_paragraph}</p></details>
      </section>)}

      {displayedBid ? (
        <section className={styles.grid}>
          <article className={styles.card}>
            <p className={styles.label}>{item ? `${workspace.review_queue.length}-item review queue` : 'Accepted bid'}</p>
            <h2>{CONCEPT_TITLES[item?.proposal.concept_id || 'bid.proposal']}</h2>
            {item ? <>
            <CompleteSourceContext item={item} />
            <JsonValueEditor conceptId={item.proposal.concept_id} value={editedValue} onChange={setEditedValue} />
            <label className={styles.reason}><span>Decision reason</span><input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
            <div className={styles.actions}>
              <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'ACCEPT', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Accept</button>
              <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'EDIT', edited_value: editedValue, expected_overlay_head_id: workspace.overlay_head_id, reason })}>Save edit and accept</button>
              <button className={styles.secondary} disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'REJECT', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Reject</button>
              <button className={styles.secondary} disabled={busy} onClick={() => act({ action: 'decision', candidate_id: item.candidate_id, decision: 'DEFER', expected_overlay_head_id: workspace.overlay_head_id, reason })}>Defer</button>
            </div>
            </> : <>
              <p>Your accepted answer is saved. {activeRelease ? 'The current published version is listed below.' : 'Nothing has been published yet.'}</p>
              <dl className={styles.acceptedValue}>
                {['bidder', 'target', 'proposal_date', 'consideration'].map((field) => <div key={field}><dt>{field.replaceAll('_', ' ')}</dt><dd>{displayedBid.current_value[field]}</dd></div>)}
              </dl>
            </>}
          </article>
          <aside className={styles.evidence}>
            <div><p className={styles.label}>Exact saved evidence</p><p>{displayedBid.proposal.evidence.quotation}</p><details><summary>Read full saved passage</summary><p>{displayedBid.exact_paragraph}</p></details></div>
            {displayedBid.related_context?.map((related) => {
              const wider = sourceContext?.passages.find((passage) => passage.source_unit_id === related.source_unit_id);
              return <div key={related.candidate_id}>
                <p className={styles.label}>{related.concept_id === 'bid.board_discussion' ? 'Related Board discussion' : 'Related source context'}</p>
                <p className={styles.contextStatus}>This passage concerns the linked proposal. Separate factual review: {related.current_review_state === 'PROPOSED' ? 'not yet reviewed' : related.current_review_state.toLowerCase()}.</p>
                <p className={styles.sourceText} role="region" aria-label="Related filing text" tabIndex={0}>{wider?.text || related.exact_passage}</p>
                {wider && <p className={styles.contextStatus}>Wider context matches the saved filing. Page numbers and repeated headings are preserved as source text. {wider.more_source_follows && 'Further source text follows in the filing.'}</p>}
              </div>;
            })}
            {contextError ? <div role="status"><p>{contextError}</p><button onClick={() => setContextAttempt((attempt) => attempt + 1)}>Retry source check</button></div> : !sourceContext && <p role="status">Checking the complete surrounding source text…</p>}
            <a href={displayedBid.wider_filing_url} target="_blank" rel="noreferrer">Open wider SEC filing</a>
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

      {workspace.inherited_review && <section className={styles.card}>
        <p className={styles.label}>Original review history, read-only</p>
        <p>These comments and decisions remain in your original review. No new facts have been accepted on your behalf.</p>
        {workspace.inherited_review.review_comments.map((saved) => <article key={saved.review_comment_id}><time dateTime={saved.created_at}>{saved.created_at}</time><p>{saved.text}</p></article>)}
        <p>{workspace.inherited_review.review_overlays.length} original review decision(s).</p>
      </section>}

      <section className={styles.card}>
        <p className={styles.label}>Statements not included in reviewed facts</p>
        <p>Related source context can remain useful even when its separate statements have not been accepted as facts.</p>
        {workspace.excluded_items.map((excluded) => <div className={styles.excluded} key={excluded.candidate_id}><strong>{excluded.concept_id === 'bid.board_discussion' ? 'Board discussion, related source context' : excluded.concept_id}</strong><span>{excluded.review_state === 'PROPOSED' ? 'Not yet reviewed' : excluded.review_state || excluded.reason}</span><details><summary>Read saved passage</summary><p>{excluded.exact_paragraph}</p></details></div>)}
        {undecidedExcluded && <button disabled={busy} onClick={() => act({ action: 'decision', candidate_id: undecidedExcluded.candidate_id, decision: 'DEFER', expected_overlay_head_id: workspace.overlay_head_id, reason: 'Excluded from the Phase 1B factual output pending later vocabulary review.' })}>Defer excluded proposal</button>}
        {reconsiderableItem && <button disabled={busy} onClick={() => act({ action: 'reconsider', candidate_id: reconsiderableItem.candidate_id, expected_overlay_head_id: workspace.overlay_head_id, reason: 'Returned to review for a new decision.' })}>Return {CONCEPT_TITLES[reconsiderableItem.concept_id] || 'item'} to review</button>}
      </section>

      {publicationSummary && <section className={styles.card} aria-label="Publication review summary">
        <p className={styles.label}>Publication review</p>
        <h2>Publish your reviewed facts</h2>
        <h3>Accepted facts</h3>
        {publicationSummary.accepted_items.length === 0
          ? <p>No fact is accepted.</p>
          : <ul>{publicationSummary.accepted_items.map((accepted) => <li key={accepted.candidate_id}>{CONCEPT_TITLES[accepted.concept_id] || accepted.concept_id}</li>)}</ul>}
        <h3>Excluded statements</h3>
        {publicationSummary.excluded_items.length === 0
          ? <p>No statement is excluded.</p>
          : <ul>{publicationSummary.excluded_items.map((excluded) => <li key={excluded.candidate_id}>{CONCEPT_TITLES[excluded.concept_id] || excluded.concept_id}: {excluded.review_state === 'DEFERRED' ? 'Deferred' : excluded.review_state === 'REJECTED' ? 'Rejected' : 'Not yet reviewed'}</li>)}</ul>}
        {publicationSummary.coverage && <div>
          <h3>Partial coverage</h3>
          <p>{publicationSummary.coverage.source_roles.map((role) => SOURCE_ROLE_TITLES[role] || role).join(', ')}. {publicationSummary.coverage.governed_source_unit_ids.length} included passage{publicationSummary.coverage.governed_source_unit_ids.length === 1 ? '' : 's'}.</p>
          <p>SEC material included through: {displayedSecCutoff ? <time dateTime={publicationSummary.coverage.sec_cutoff}>{displayedSecCutoff}</time> : 'Not recorded'}</p>
          <ul>{(publicationSummary.coverage.governed_sources || []).map((source, index) => <li key={source.source_unit_id}>
            <details><summary>Included passage {index + 1}: {openingExcerpt(source.exact_passage)}</summary><p>{source.exact_passage}</p><p>Saved source identity: <code>{source.source_unit_id}</code></p>{source.wider_filing_url && <a href={source.wider_filing_url} target="_blank" rel="noreferrer">Open wider SEC filing</a>}</details>
          </li>)}</ul>
          <p>Source context outside this scope is not confirmed.</p>
        </div>}
        {publicationSummary.status === 'CURRENT'
          ? <p><strong>Reviewed version is current.</strong></p>
          : publicationSummary.status === 'READY'
            ? <button disabled={busy} onClick={() => act({
              action: 'publish_reviewed',
              publication_confirmation_id: publicationSummary.publication_confirmation_id,
              expected_store_version: publicationSummary.expected_store_version,
              expected_overlay_head_id: publicationSummary.expected_overlay_head_id,
              expected_active_release_id: publicationSummary.expected_active_release_id
            })}>Publish reviewed version</button>
            : <p><strong>Publication is blocked.</strong> Complete each review decision and correct any evidence problem first.</p>}
      </section>}

      {activeRelease && reopenCandidate && !item && <section className={styles.card}><p className={styles.label}>Revision</p><h2>Reopen the active bid</h2><p>The active release remains unchanged while the successor is reviewed.</p><button disabled={busy} onClick={() => act({ action: 'reopen', storyline_release_id: activeRelease, candidate_id: reopenCandidate, expected_overlay_head_id: workspace.overlay_head_id, reason: 'Opened for a successor reviewed release.' })}>Reopen bid</button></section>}

      <section className={styles.history}>
        <p className={styles.label}>Preserved versions</p>
        {workspace.release_views.length === 0 ? <p>No reviewed versions yet.</p> : workspace.release_views.map((release) => <article key={release.storyline_release_id} className={styles.releaseView}>
          <div><strong>{release.storyline_release_id === activeRelease ? 'Current version' : release.storyline_release_id === workspace.release_pointer.former_release_id ? 'Former version' : 'Published, not current'}</strong><code>{release.storyline_release_id}</code></div>
          {release.accepted_facts.map((fact, index) => <div className={styles.releaseFact} key={`${release.storyline_release_id}-${index}`}><strong>{CONCEPT_TITLES[fact.concept_id] || fact.concept_id}</strong><p>{Object.entries(fact.value).filter(([key]) => key !== 'related_bid_evidence_sha256').map(([key, value]) => `${key.replaceAll('_', ' ')}: ${value}`).join('; ')}</p><details><summary>Read preserved evidence</summary><p>{fact.exact_paragraph}</p><p>{fact.governing_context}</p><a href={fact.wider_filing_url} target="_blank" rel="noreferrer">Open SEC filing</a></details></div>)}
          <p>{release.trust_envelope.excluded_items.length} excluded item(s). Coverage: {release.trust_envelope.confirmed_coverage.map((row) => row.coverage_state).join(', ') || 'not confirmed'}.</p>
        </article>)}
      </section>
    </main>
  );
}
