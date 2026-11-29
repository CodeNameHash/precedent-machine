// WP10 UI — /review-chronology. Attorney pastes a draft chronology (free
// text or structured JSON export); the six review sections render with
// citations, privilege flags in the right rail, and export actions in the
// bottom bar. `?deal_id=` preloads a deal's own stored events as the draft
// (the WP6 self-audit deep link target).

import { useState } from 'react';
import Link from 'next/link';
import Layout from '../../../storylines/components/Layout';
import { eventTypeLabel } from '../../../storylines/lib/ui/constants';

export async function getServerSideProps({ query }) {
  const { loadEnvLocal } = require('../../../storylines/lib/env');
  const { hasDbCredentials, connectPg } = require('../../../storylines/lib/pg');
  loadEnvLocal();
  if (!hasDbCredentials()) return { props: { deals: [], preload: null, dbDown: true } };

  const client = await connectPg();
  try {
    const dealsRes = await client.query(
      `select deal_id, pm_target as target, pm_acquirer as acquirer, pm_sector as sector,
              pm_announce_date::date::text as announce_date
       from deals_local order by pm_target`
    );
    let preload = null;
    if (typeof query.deal_id === 'string' && dealsRes.rows.some((d) => d.deal_id === query.deal_id)) {
      const { loadDealAsDraft } = require('../../../storylines/lib/review/load');
      const { deal, items } = await loadDealAsDraft(client, query.deal_id);
      preload = { dealFacts: deal, draftText: JSON.stringify(items, null, 1) };
    }
    return { props: { deals: dealsRes.rows, preload, dbDown: false } };
  } finally {
    await client.end().catch(() => {});
  }
}

const IN_DRAFT_MARK = { yes: '✅', partial: '⚠️', no: '❌' };
const LEVEL_COLOR = { RED: 'var(--bad, #b3261e)', YELLOW: 'var(--warn, #9a6b00)', GREEN: 'var(--ok, #2e7d32)' };

const inputStyle = {
  fontFamily: 'var(--font-sans)',
  fontSize: 13.5,
  padding: '7px 9px',
  border: '1px solid var(--line)',
  borderRadius: 7,
  background: 'var(--surface)',
  color: 'var(--ink)',
};

function download(filename, text, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ReviewChronologyPage({ deals, preload, dbDown }) {
  const [draftText, setDraftText] = useState(preload ? preload.draftText : '');
  const [facts, setFacts] = useState(
    preload
      ? preload.dealFacts
      : { deal_id: '', target: '', acquirer: '', announce_date: '', sector: '' }
  );
  const [posture, setPosture] = useState('internal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const pickDeal = (dealId) => {
    const d = deals.find((x) => x.deal_id === dealId);
    setFacts(d ? { ...d } : { deal_id: '', target: '', acquirer: '', announce_date: '', sector: '' });
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      let draft = draftText;
      try {
        const parsed = JSON.parse(draftText);
        if (Array.isArray(parsed)) draft = parsed;
      } catch {
        /* free text stays a string */
      }
      const res = await fetch('/api/storylines/legacy/review-chronology', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ draft, dealFacts: facts, posture }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setResult(body);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const exportDocx = async () => {
    const res = await fetch('/api/storylines/legacy/review-docx', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markdown: result.markdown }),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chronology-review.docx';
    a.click();
    URL.revokeObjectURL(url);
  };

  const review = result && result.review;
  const s = review && review.sections;
  const privFlagged = s ? s.privilege.lines.filter((l) => l.level !== 'GREEN') : [];

  return (
    <Layout title="Review chronology" wide>
      <div className="eyebrow">Attorney tooling</div>
      <h1>Chronology reviewer</h1>
      <p className="sub">
        Paste a draft Background chronology (free text or a structured JSON export). The reviewer checks it
        against corpus norms across six dimensions: coverage, sequence, ambiguity, privilege, storyline
        preview, and cited comparators. Output is watermarked attorney work product.
      </p>
      <p className="sub" style={{ marginTop: 6 }}>
        <span className="chip warn">go-live gated</span> Live matter data must not enter this tool until the
        ENTERPRISE-CLAUDE §12 rollout gates pass — public or synthetic drafts only for now.
      </p>

      {dbDown ? (
        <div className="empty" style={{ marginTop: 18 }}>
          Database unavailable.
          <span className="why">Review needs the corpus for norms and comparators. Configure SUPABASE_* env vars.</span>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 5fr) minmax(420px, 7fr)', gap: 22, marginTop: 18, alignItems: 'start' }}>
          {/* Left pane: draft input */}
          <div className="panel" style={{ padding: 16 }}>
            <div className="queryform" style={{ marginBottom: 12 }}>
              <label>
                Preload deal (self-audit)
                <select value={facts.deal_id || ''} onChange={(e) => pickDeal(e.target.value)}>
                  <option value="">— manual deal facts —</option>
                  {deals.map((d) => (
                    <option key={d.deal_id} value={d.deal_id}>
                      {d.target} / {d.acquirer}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Review posture
                <select value={posture} onChange={(e) => setPosture(e.target.value)}>
                  <option value="internal">internal (partner review)</option>
                  <option value="adversarial">adversarial (opposing counsel)</option>
                  <option value="regulator">regulator (SEC readiness)</option>
                </select>
              </label>
            </div>
            <div className="queryform" style={{ marginBottom: 12 }}>
              <label>
                Target
                <input style={inputStyle} value={facts.target || ''} onChange={(e) => setFacts({ ...facts, target: e.target.value })} />
              </label>
              <label>
                Bidder
                <input style={inputStyle} value={facts.acquirer || ''} onChange={(e) => setFacts({ ...facts, acquirer: e.target.value })} />
              </label>
              <label>
                Announce date
                <input style={inputStyle} placeholder="YYYY-MM-DD" value={facts.announce_date || ''} onChange={(e) => setFacts({ ...facts, announce_date: e.target.value })} />
              </label>
              <label>
                Sector (cohort)
                <input style={inputStyle} value={facts.sector || ''} onChange={(e) => setFacts({ ...facts, sector: e.target.value })} />
              </label>
            </div>
            <textarea
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              placeholder={'One event per line, e.g.\nOn March 12, 2015, the board discussed the retention of a financial advisor.\n…or paste a structured JSON export.'}
              style={{ ...inputStyle, width: '100%', minHeight: 320, fontFamily: 'var(--font-mono)', fontSize: 12, lineHeight: 1.5, resize: 'vertical' }}
            />
            <div className="queryform" style={{ marginTop: 12 }}>
              <button type="button" onClick={run} disabled={busy || !draftText.trim()}>
                {busy ? 'Reviewing…' : 'Run review'}
              </button>
            </div>
            {error && (
              <div className="empty" style={{ marginTop: 12 }}>
                Review failed.
                <span className="why">{error}</span>
              </div>
            )}
          </div>

          {/* Middle pane: review sections; right rail folded in on narrow screens */}
          <div>
            {!review ? (
              <div className="empty">
                No review yet.
                <span className="why">Paste a draft on the left and run the review. Nothing is stored server-side.</span>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 240px', gap: 18, alignItems: 'start' }}>
                <div>
                  <div className="sub" style={{ marginBottom: 10 }}>
                    <span className="chip">{review.meta.watermark}</span>
                  </div>
                  <div className="sub" style={{ marginBottom: 14 }}>
                    Cohort: {review.meta.cohort.dimension === 'sector' ? review.meta.cohort.value : 'full corpus'} (n=
                    {review.meta.cohort.n}) · parsed as {review.meta.parse_mode} · {review.meta.draft_item_count} events ·
                    posture {review.meta.posture}
                  </div>
                  {review.meta.parse_caveat && (
                    <div className="empty" style={{ marginBottom: 14 }}>
                      Parse caveat.
                      <span className="why">{review.meta.parse_caveat}</span>
                    </div>
                  )}

                  <h2>1. Coverage matrix</h2>
                  <div className="table-scroll">
                    <table className="ptable">
                      <thead>
                        <tr>
                          <th>Canonical event</th>
                          <th>Corpus</th>
                          <th>In draft?</th>
                          <th>Notes</th>
                        </tr>
                      </thead>
                      <tbody>
                        {s.coverage.rows.map((r) => (
                          <tr key={r.event_type}>
                            <td className="c-strong">{eventTypeLabel(r.event_type)}</td>
                            <td className="c-date">{Math.round(r.corpus_presence * 100)}%</td>
                            <td>
                              {IN_DRAFT_MARK[r.in_draft]}
                              {r.lines.length > 0 && <span className="sub"> line {r.lines.join(', ')}</span>}
                            </td>
                            <td className="sub">{r.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <h2>2. Sequence issues</h2>
                  {s.sequence.issues.length === 0 ? (
                    <div className="empty">
                      No sequence issues.
                      <span className="why">Dates are monotonic and the draft follows cohort motifs.</span>
                    </div>
                  ) : (
                    s.sequence.issues.map((issue, i) => (
                      <blockquote className="qspan" key={i}>
                        <b>{issue.type.replace(/_/g, ' ')}.</b> {issue.message}
                      </blockquote>
                    ))
                  )}

                  <h2>3. Ambiguity flags</h2>
                  {s.ambiguity.flags.length === 0 ? (
                    <div className="empty">
                      No ambiguity flags.
                      <span className="why">Every event is dated and attributed.</span>
                    </div>
                  ) : (
                    <ul>
                      {s.ambiguity.flags.map((f, i) => (
                        <li key={i} style={{ marginBottom: 6 }}>
                          <span className="chip">{f.type.replace(/_/g, ' ')}</span> {f.message}
                          {f.suggestion && <span className="sub"> Fix: {f.suggestion}</span>}
                        </li>
                      ))}
                    </ul>
                  )}

                  <h2>5. Storyline preview</h2>
                  {s.storylines.fires.length === 0 ? (
                    <div className="empty">
                      No Storylines rule would fire on this draft as written.
                      <span className="why">
                        Rules reading deal-term tables (fees, price, contingent arrangements) cannot fire from a
                        chronology — this preview covers event-pattern rules only.
                      </span>
                    </div>
                  ) : (
                    s.storylines.fires.map((f) => (
                      <blockquote className="qspan" key={f.rule_name}>
                        If filed as-is, this Background would fire <b>{f.rule_name}</b> (severity {f.severity}) on line{' '}
                        {f.lines.join(', ')}: {f.headline} Is that the impression you want to leave?
                        {f.corpus_deals.length > 0 && (
                          <span className="sub">
                            {' '}
                            Corpus deals where it fired:{' '}
                            {f.corpus_deals.map((d, i) => (
                              <span key={d.deal_id}>
                                {i > 0 && '; '}
                                <Link href={`/storylines/legacy/deals/${d.deal_id}`}>
                                  {d.target} / {d.acquirer}
                                </Link>
                              </span>
                            ))}
                          </span>
                        )}
                      </blockquote>
                    ))
                  )}

                  <h2>6. Corpus comparators</h2>
                  {s.comparators.byType.map((t) => (
                    <div key={t.event_type} style={{ marginBottom: 14 }}>
                      <div className="match-label">{eventTypeLabel(t.event_type)}</div>
                      {!t.available ? (
                        <div className="sub">{t.note}</div>
                      ) : (
                        t.comparators.map((c) => (
                          <div key={c.event_id}>
                            <blockquote className="qspan">{c.verbatim_span}</blockquote>
                            <div className="sub">
                              <Link href={`/storylines/legacy/deals/${c.deal_id}/background?event=${c.event_id}#mk-${c.event_id}`}>
                                {c.target} / {c.acquirer}
                              </Link>{' '}
                              · {c.date_start || 'undated'} · chars {c.char_start}–{c.char_end}
                              {!c.in_cohort && ' · outside cohort'}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  ))}

                  {/* Bottom bar: exports */}
                  <div className="queryform panel" style={{ marginTop: 18, position: 'sticky', bottom: 12 }}>
                    <button type="button" onClick={() => download('chronology-review.md', result.markdown)}>
                      Export review (.md)
                    </button>
                    <button type="button" onClick={exportDocx}>
                      Export review (.docx)
                    </button>
                    <button
                      type="button"
                      onClick={() => download('revised-draft.txt', review.revised_draft.join('\n'), 'text/plain')}
                    >
                      Apply suggested fixes (revised draft)
                    </button>
                  </div>
                </div>

                {/* Right rail: privilege flags (Section 4) */}
                <div className="panel" style={{ padding: 14 }}>
                  <div className="eyebrow">4. Privilege risk</div>
                  <div className="sub" style={{ margin: '6px 0 10px' }}>
                    {s.privilege.counts.RED} RED · {s.privilege.counts.YELLOW} YELLOW · {s.privilege.counts.GREEN}{' '}
                    GREEN. Heuristic scan; the hardened scanner is an ENTERPRISE-CLAUDE §7 go-live gate.
                  </div>
                  {privFlagged.length === 0 ? (
                    <div className="sub">All lines GREEN.</div>
                  ) : (
                    privFlagged.map((l) => (
                      <div key={l.line} style={{ marginBottom: 10, borderLeft: `3px solid ${LEVEL_COLOR[l.level]}`, paddingLeft: 8 }}>
                        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: LEVEL_COLOR[l.level] }}>
                          {l.level} · line {l.line}
                        </div>
                        <div className="sub">{l.reasons.join('; ')}</div>
                        <div className="sub" style={{ fontStyle: 'italic' }}>
                          {l.rewrite}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
