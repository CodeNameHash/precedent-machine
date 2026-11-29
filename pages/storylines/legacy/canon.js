// WP8 — /canon: "how do we phrase X?" over the public-EDGAR corpus.
// Spec: docs/spec/wp/WP8-drafting-canon.md. This page runs the deterministic
// pipeline (parse -> BM25 retrieve -> canonicality rank) server-side so it
// answers inside the spec's latency budget; the LLM steps (query parse,
// re-rank, synthesis) run via `node scripts/canon-query.js`, which shares
// the same pipeline. Every card cites filing_version_id + char span (or PM
// provision id in provision mode).
//
// GO-LIVE GATE: public EDGAR corpus only. Live matter data is gated by
// docs/spec/wp/ENTERPRISE-CLAUDE.md §12.

import { useState } from 'react';
import Link from 'next/link';
import Layout from '../../../storylines/components/Layout';

const ERAS = [2015, 2020, 2022, 2024];

export async function getServerSideProps({ query }) {
  const { getLocalClient } = require('../../../storylines/lib/db');
  const { getPmClient } = require('../../../storylines/lib/pm');
  const { loadNarrativeCorpus, loadProvisionCorpus } = require('../../../storylines/lib/canon/load');
  const { retrieveExemplars } = require('../../../storylines/lib/canon/pipeline');
  const { fallbackParse } = require('../../../storylines/lib/canon/parse');

  const q = typeof query.q === 'string' ? query.q.slice(0, 300) : '';
  const mode = query.mode === 'provision' ? 'provision' : 'narrative';
  const sector = typeof query.sector === 'string' && query.sector ? query.sector : null;
  const era = ERAS.includes(Number(query.era)) ? Number(query.era) : null;

  const { docs, deals } =
    mode === 'provision'
      ? await loadProvisionCorpus(getPmClient())
      : await loadNarrativeCorpus(getLocalClient());

  const sectors = [...new Set(deals.map((d) => d.pm_sector || d.sector).filter(Boolean))].sort();

  let result = null;
  if (q) {
    const request = fallbackParse(q);
    if (mode === 'provision') request.intent = 'provision';
    const r = retrieveExemplars(docs, request, {
      cohort: { ...(sector ? { sector } : {}), ...(era ? { era_min: era } : {}) },
    });
    result = {
      status: r.status,
      corpus_n: r.corpus_n,
      exemplars: r.exemplars,
      terms: r.request.terms,
      require: r.request.require || [],
      event_types: r.request.event_types || [],
    };
  }

  return { props: { q, mode, sector, era, sectors, result, corpusSize: docs.length } };
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="canon-copy"
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
      style={{
        fontFamily: 'var(--font-mono)',
        fontSize: 10,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        padding: '4px 10px',
        borderRadius: 6,
        border: '1px solid var(--line)',
        background: copied ? 'var(--accent-soft)' : 'var(--surface)',
        color: copied ? 'var(--accent-deep)' : 'var(--ink-light)',
        cursor: 'pointer',
      }}
    >
      {copied ? 'copied' : 'add to draft'}
    </button>
  );
}

function Citation({ e, mode }) {
  const c = e.citation;
  if (mode === 'provision' || !c.filing_version_id) {
    return (
      <span className="sub" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
        PM provision {c.pm_provision_id} · deal {c.pm_deal_id} · PM-provenance (no char span exposed)
      </span>
    );
  }
  return (
    <span className="sub" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
      fv {c.filing_version_id} @ chars {c.char_start.toLocaleString()}–{c.char_end.toLocaleString()}
    </span>
  );
}

export default function CanonPage({ q, mode, sector, era, sectors, result, corpusSize }) {
  return (
    <Layout title="Drafting canon">
      <div className="eyebrow">Attorney tooling</div>
      <h1>Drafting canon</h1>
      <p className="sub">
        &ldquo;How do we typically phrase X?&rdquo; — answered with verbatim exemplars from the corpus, never
        invented. Narrative mode searches {mode === 'narrative' ? corpusSize.toLocaleString() : 'the'} extracted
        Background spans (each cited to filing version + character offsets); provision mode searches Precedent
        Machine&rsquo;s clause corpus. Ranking prefers corpus-typical phrasing (low perplexity under the WP5
        domain LM) and quarantines phrasing anomalies and unverified extractions. Full LLM synthesis runs via{' '}
        <code>scripts/canon-query.js</code>. Public EDGAR corpus only — live-matter use is gated by
        ENTERPRISE-CLAUDE §12.
      </p>

      <form method="get" className="queryform panel" style={{ marginTop: 16 }}>
        <label style={{ flex: '1 1 340px' }}>
          Phrasing question
          <input
            type="text"
            name="q"
            defaultValue={q}
            placeholder='e.g. "how do we say the target refused to sign an NDA?"'
            style={{
              fontFamily: 'var(--font-sans)',
              fontSize: 13.5,
              padding: '7px 9px',
              border: '1px solid var(--line)',
              borderRadius: 7,
              background: 'var(--surface)',
              color: 'var(--ink)',
            }}
          />
        </label>
        <label>
          Corpus
          <select name="mode" defaultValue={mode}>
            <option value="narrative">Background narrative</option>
            <option value="provision">PM provisions</option>
          </select>
        </label>
        <label>
          Sector
          <select name="sector" defaultValue={sector || ''}>
            <option value="">any</option>
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          Era
          <select name="era" defaultValue={era || ''}>
            <option value="">any</option>
            {ERAS.map((y) => (
              <option key={y} value={y}>
                {y}+
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Search canon</button>
      </form>

      {!result ? (
        <div className="empty" style={{ marginTop: 18 }}>
          No question asked yet.
          <span className="why">
            Ask how the corpus phrases something — a refusal, a committee formation, a CVR, a fee reduction.
          </span>
        </div>
      ) : result.status === 'insufficient_corpus' ? (
        <>
          <div className="empty" style={{ marginTop: 18 }}>
            insufficient_corpus — {result.exemplars.length} relevant exemplar
            {result.exemplars.length === 1 ? '' : 's'} found (canon requires 3).
            <span className="why">
              The corpus of {result.corpus_n.toLocaleString()} spans{sector || era ? ' (after cohort filters)' : ''}{' '}
              does not contain three passages matching this pattern above the relevance floor. Nothing is
              invented: widen the cohort, rephrase, or treat this as a genuine corpus gap. Search terms used:{' '}
              {result.terms.join(', ')}.
            </span>
          </div>
          {result.exemplars.length > 0 && (
            <>
              <h2>What was found (below canon threshold)</h2>
              <ExemplarList exemplars={result.exemplars} mode={mode} />
            </>
          )}
        </>
      ) : (
        <>
          <h2>
            Corpus examples — {result.exemplars.length} exemplar{result.exemplars.length === 1 ? '' : 's'} from{' '}
            {result.corpus_n.toLocaleString()} spans
          </h2>
          <p className="sub">
            Terms: {result.terms.join(', ')}
            {result.require.length > 0 && (
              <>
                {' '}
                · required facets: {result.require.map((g) => `(${g.join(' | ')})`).join(' AND ')}
              </>
            )}
          </p>
          <ExemplarList exemplars={result.exemplars} mode={mode} />
        </>
      )}
    </Layout>
  );
}

function ExemplarList({ exemplars, mode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
      {exemplars.map((e, i) => (
        <div className="panel" key={e.event_id}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
            <div>
              <strong>
                {i + 1}.{' '}
                {mode === 'narrative' ? (
                  <Link href={`/storylines/legacy/deals/${e.deal_id}`}>
                    {e.target} {e.acquirer ? <span className="vs">←</span> : null} {e.acquirer}
                  </Link>
                ) : (
                  <>
                    {e.target} {e.acquirer ? <span className="vs">←</span> : null} {e.acquirer}
                  </>
                )}
              </strong>{' '}
              <span className="sub">
                {e.announce_date ? String(e.announce_date).slice(0, 4) : 'n.d.'}
                {e.sector ? ` · ${e.sector}` : ''}
                {e.event_type ? ` · ${e.event_type.replace(/_/g, ' ')}` : ''}
                {e.provision_type ? ` · ${e.provision_type}` : ''}
                {e.perplexity != null ? ` · ppl ${e.perplexity}` : ''}
              </span>
            </div>
            <CopyButton text={e.verbatim_span} />
          </div>
          <blockquote style={{ margin: '10px 0' }}>{e.verbatim_span}</blockquote>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'baseline' }}>
            <Citation e={e} mode={mode} />
            <span className="sub" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
              matched: {(e.matched_terms || []).join(', ')}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
