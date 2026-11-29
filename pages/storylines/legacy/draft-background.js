// WP9 UI — /draft-background. Left: chronology input. Middle: generated
// draft with hover provenance. Right: gap report + omissions + privilege
// flags. Bottom bar: regenerate / adjust posture / export .docx.
// Build/test surface for PUBLIC or SYNTHETIC chronologies only until the
// ENTERPRISE-CLAUDE.md §12 rollout gates are green.

import { useState } from 'react';
import Layout from '../../../storylines/components/Layout';

const CONF_COLOR = { HIGH: 'var(--buyer)', MEDIUM: 'var(--warn)', LOW: 'var(--seller)' };

function footnoteTitle(f) {
  const src = f.sources
    .map((s) => (s.kind === 'chronology_line' ? `line ${s.line_no}: ${s.text}` : `deal fact ${s.key}: ${s.text}`))
    .join('\n');
  return `[${f.n}] ${f.basis} — confidence ${f.confidence}${f.guard_passed ? '' : ' — GUARD FAILED: ' + f.guard_reasons.join('; ')}\n${src}`;
}

export default function DraftBackgroundPage() {
  const [chronology, setChronology] = useState('');
  const [target, setTarget] = useState('');
  const [bidder, setBidder] = useState('');
  const [structure, setStructure] = useState('one-step merger');
  const [announceDate, setAnnounceDate] = useState('');
  const [styleHints, setStyleHints] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  async function generate() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/storylines/legacy/draft-background', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chronology,
          dealFacts: { target, bidder, structure, announceDate, industry: null },
          styleHints,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setResult(body);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function exportDocx() {
    if (!result) return;
    const res = await fetch('/api/storylines/legacy/draft-background-export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markdown: result.markdown, filename: `background-${target || 'draft'}` }),
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `background-${(target || 'draft').replace(/\W+/g, '-')}.docx`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const guard = result && result.zones.guard;
  const byPara = new Map();
  if (guard) {
    for (const f of guard.footnotes) {
      if (!byPara.has(f.paragraph)) byPara.set(f.paragraph, []);
      byPara.get(f.paragraph).push(f);
    }
  }

  return (
    <Layout title="Draft Background" wide>
      <div className="eyebrow">Attorney tooling · WP9</div>
      <h1>Background drafter</h1>
      <p className="sub">
        Chronology in, first-pass Background out — with sentence-level provenance, a corpus-normed gap report,
        and an intentional-omissions log. Every factual sentence is post-checked deterministically against the
        chronology; nothing is trusted to the model. Public or synthetic chronologies only until the
        enterprise-deployment gates are green.
      </p>

      <div className="dbg-grid">
        <section className="panel dbg-col">
          <h2 className="dbg-h">Chronology</h2>
          <textarea
            className="dbg-input"
            placeholder={'One dated fact per line, e.g.\n- September 10, 2015 — Bidder CEO called target CEO with an unsolicited $33.50 proposal.'}
            value={chronology}
            onChange={(e) => setChronology(e.target.value)}
          />
          <div className="dbg-facts">
            <label>Target<input value={target} onChange={(e) => setTarget(e.target.value)} /></label>
            <label>Bidder<input value={bidder} onChange={(e) => setBidder(e.target.value)} /></label>
            <label>
              Structure
              <select value={structure} onChange={(e) => setStructure(e.target.value)}>
                <option>one-step merger</option>
                <option>two-step tender offer</option>
                <option>stock-for-stock</option>
                <option>take-private</option>
                <option>consent solicitation</option>
              </select>
            </label>
            <label>Announce date<input placeholder="YYYY-MM-DD" value={announceDate} onChange={(e) => setAnnounceDate(e.target.value)} /></label>
            <label className="dbg-wide">Style hints (posture, tone, emphasis)
              <input placeholder='e.g. "neutral posture, highlight the market check"' value={styleHints} onChange={(e) => setStyleHints(e.target.value)} />
            </label>
          </div>
        </section>

        <section className="panel dbg-col">
          <h2 className="dbg-h">Draft Background</h2>
          {!result && !busy && (
            <div className="empty">
              <div>No draft yet.</div>
              <div className="why">Paste a chronology and generate — each sentence will carry a hoverable provenance footnote.</div>
            </div>
          )}
          {busy && <div className="empty"><div>Drafting…</div><div className="why">Two model passes (parse, draft) plus deterministic guards.</div></div>}
          {error && <div className="notice">{error}</div>}
          {result && (
            <div className="dbg-draft">
              <div className="dbg-watermark">DRAFT — ATTORNEY WORK PRODUCT — not reviewed by counsel</div>
              {result.zones.draft.paragraphs.map((p, pi) => (
                <p key={pi} className="dbg-para">
                  <span className="dbg-paranum">{pi + 1}.</span>{' '}
                  {(byPara.get(pi + 1) || []).map((f) => (
                    <span key={f.n} className={f.guard_passed ? 'dbg-sent' : 'dbg-sent dbg-unv'} title={footnoteTitle(f)}>
                      {f.sentence}
                      <sup style={{ color: CONF_COLOR[f.confidence] || 'var(--ink-light)' }}>[{f.n}]</sup>{' '}
                    </span>
                  ))}
                </p>
              ))}
              <div className="dbg-guardline">
                {guard.sentencesChecked} sentences · {guard.sentencesCited} cited · {guard.sentencesFlagged} flagged
                {' · '}model {result.meta.model}
              </div>
            </div>
          )}
        </section>

        <section className="panel dbg-col">
          <h2 className="dbg-h">Review rail</h2>
          {!result && <div className="empty"><div>Gap report, omissions and privilege flags appear here.</div></div>}
          {result && (
            <div className="dbg-rail">
              <h3>Gap report <span className="dbg-count">{result.zones.gapReport.gaps.length}</span></h3>
              {result.zones.gapReport.gaps.length === 0 && <div className="dbg-none">No corpus-normed gaps.</div>}
              {result.zones.gapReport.gaps.map((g, i) => (
                <div key={i} className="dbg-card">
                  <div className="dbg-card-t">{g.missing_element}</div>
                  <div className="dbg-card-m">{g.corpus_frequency}{g.conditional ? ` — ${g.condition_note}` : ''}</div>
                  <div className="dbg-card-q">Ask: {g.suggested_question}</div>
                  {g.example && <div className="dbg-card-x" title={`filing_version ${g.example.filing_version_id} chars ${g.example.char_start}-${g.example.char_end}`}>“{g.example.verbatim.slice(0, 180)}{g.example.verbatim.length > 180 ? '…' : ''}” — {g.example.deal}</div>}
                </div>
              ))}
              <h3>Omissions <span className="dbg-count">{result.zones.omissions.length}</span></h3>
              {result.zones.omissions.map((o, i) => (
                <div key={i} className="dbg-card">
                  <div className="dbg-card-m">Line {o.line_no}: “{o.text.slice(0, 120)}{o.text.length > 120 ? '…' : ''}”</div>
                  <div className="dbg-card-q">{o.reason || 'No rationale recorded — review.'}</div>
                </div>
              ))}
              <h3>Privilege flags <span className="dbg-count">{result.zones.flaggedLines.length}</span></h3>
              {result.zones.flaggedLines.length === 0 && <div className="dbg-none">Nothing flagged.</div>}
              {result.zones.flaggedLines.map((fl, i) => (
                <div key={i} className="dbg-card dbg-priv">
                  <div className="dbg-card-t">Line {fl.line_no} — {fl.matches.join('; ')}</div>
                  <div className="dbg-card-m">“{fl.text.slice(0, 140)}{fl.text.length > 140 ? '…' : ''}”</div>
                  <div className="dbg-card-q">Excluded from all model prompts and from the draft. Review before disclosure.</div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="dbg-bar">
        <button className="dbg-btn dbg-primary" onClick={generate} disabled={busy || !chronology.trim()}>
          {busy ? 'Drafting…' : result ? 'Regenerate' : 'Generate draft'}
        </button>
        <button className="dbg-btn" onClick={exportDocx} disabled={!result}>Export .docx</button>
        <span className="dbg-barnote">Adjust posture via style hints, then regenerate. Output is watermarked attorney work product.</span>
      </div>

      {/* dbg-prefixed classes are page-unique; a plain style tag avoids styled-jsx typings */}
      <style>{`
        .dbg-grid { display: grid; grid-template-columns: 1fr 1.3fr 1fr; gap: 14px; margin-top: 18px; align-items: start; }
        @media (max-width: 1100px) { .dbg-grid { grid-template-columns: 1fr; } }
        .dbg-col { padding: 14px 16px; }
        .dbg-h { margin: 0 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-light); }
        .dbg-input { width: 100%; min-height: 340px; resize: vertical; font-family: var(--font-mono); font-size: 12.5px; line-height: 1.6; border: 1px solid var(--line); border-radius: 6px; padding: 10px; background: var(--surface); color: var(--ink); }
        .dbg-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; margin-top: 10px; }
        .dbg-facts label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--ink-light); }
        .dbg-facts input, .dbg-facts select { border: 1px solid var(--line); border-radius: 5px; padding: 6px 8px; font: inherit; font-size: 13px; color: var(--ink); background: var(--surface); }
        .dbg-wide { grid-column: 1 / -1; }
        .dbg-watermark { font-family: var(--font-mono); font-size: 11px; letter-spacing: 0.04em; color: var(--seller); border: 1px dashed var(--seller); border-radius: 5px; padding: 6px 9px; margin-bottom: 12px; }
        .dbg-para { margin: 0 0 12px; }
        .dbg-paranum { color: var(--ink-faint); font-family: var(--font-mono); font-size: 12px; }
        .dbg-sent { border-bottom: 1px dotted transparent; }
        .dbg-sent:hover { background: var(--accent-soft); }
        .dbg-sent sup { font-size: 10px; font-family: var(--font-mono); }
        .dbg-unv { background: var(--unv-soft); border-bottom: 1px dotted var(--unv); }
        .dbg-guardline { margin-top: 12px; font-family: var(--font-mono); font-size: 11.5px; color: var(--ink-light); border-top: 1px solid var(--line-soft); padding-top: 8px; }
        .dbg-rail h3 { font-size: 12.5px; margin: 14px 0 6px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-mid); }
        .dbg-rail h3:first-child { margin-top: 0; }
        .dbg-count { font-family: var(--font-mono); color: var(--ink-faint); font-weight: 400; }
        .dbg-card { border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; margin-bottom: 8px; background: var(--surface); }
        .dbg-priv { border-color: var(--seller); background: var(--unv-soft); }
        .dbg-card-t { font-weight: 600; font-size: 13px; }
        .dbg-card-m { font-size: 12.5px; color: var(--ink-mid); margin-top: 2px; }
        .dbg-card-q { font-size: 12px; color: var(--ink-light); margin-top: 4px; }
        .dbg-card-x { font-size: 12px; font-style: italic; color: var(--ink-light); margin-top: 4px; border-left: 2px solid var(--line); padding-left: 8px; }
        .dbg-none { font-size: 12.5px; color: var(--ink-faint); }
        .dbg-bar { position: sticky; bottom: 0; margin-top: 16px; display: flex; align-items: center; gap: 10px; padding: 10px 14px; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 -2px 12px rgba(0,0,0,0.04); }
        .dbg-btn { font: inherit; font-size: 13px; padding: 7px 14px; border-radius: 6px; border: 1px solid var(--line); background: var(--surface); color: var(--ink); cursor: pointer; }
        .dbg-btn:disabled { opacity: 0.5; cursor: default; }
        .dbg-primary { background: var(--accent); border-color: var(--accent-deep); color: #fff; }
        .dbg-barnote { font-size: 12px; color: var(--ink-faint); }
      `}</style>
    </Layout>
  );
}
