// The Phrasebook — the query front door, rewritten.
//
// Ben, 2026-07-26, verbatim on the version this replaces: "it looks like
// computer / AI slop... It's a rewrite job on the UI." Named faults and where
// each is answered:
//
//   (a) it had a different header from the deal page
//       -> BriefMasthead + BriefBanner, identical geometry and typography to
//          /storylines/deals/[dealId], content differs.
//   (b) raw registry keys everywhere ("concepts * exclusivity_declined",
//       "channel: call", "actor/recipient: not carried by this row
//       (action_participants_not_selected)")
//       -> every key is resolved to a display label server-side in
//          lib/server/phrasebook-data.js via lib/storylines/registry-labels.js.
//          tests/ui/phrasebook/no-raw-keys.test.js fails the build if a
//          snake_case key reaches rendered text.
//   (c) "coverage: low — extraction recall for exclusivity,
//       exclusivity_declined, exclusivity_requested, proposal_response_given
//       not yet certified"
//       -> one plain sentence in the banner, in Ben's own wording.
//   (d) result cards
//       -> quote-first, one "Deal · Filing · Date" citation line, human chips,
//          cluster grouping only when a cluster actually groups something.
//   (e) the compilation panel (a key dump, a JSON blob, "path: lexicon ·
//       outcome: concept_hit · confidence: 0.93 · emit: inline")
//       -> one "Interpreted as: …" line, everything else one disclosure down.
//   (f) typed refusals
//       -> plain English, suggestions shown as the questions they are.
//
// Kept, all of it: IR-in-URL sharing, export with citations, the typo
// correction disclosure, the saved-query list, and the TrustStrip — the last
// behind a quiet affordance rather than as a titled section.
//
// Still server-rendered only (no client data library): speed is a feature.

import React from 'react';
import Head from 'next/head';
import Link from 'next/link';
import BriefMasthead from '../../components/chrome/brief/BriefMasthead';
import BriefBanner, { releaseSentence, corpusSentence } from '../../components/chrome/brief/BriefBanner';
import { TrustStrip } from '../../components/chrome/fidelity/TrustStrip';
import { Reading } from '../../components/storylines/phrasebook/Reading';
import { Refusal } from '../../components/storylines/phrasebook/Refusal';
import { ResultsList } from '../../components/storylines/phrasebook/ResultsList';
import ExportPanel from '../../components/storylines/phrasebook/ExportPanel';
import SavedQueries from '../../components/storylines/phrasebook/SavedQueries';
import { decodeIrFromUrl, buildShareUrl } from '../../lib/storylines/ir-url';

const EXAMPLES = [
  'How do people phrase turning down exclusivity?',
  'How do boards word a change of recommendation?',
  'How is a topping bid described?',
];

export async function getServerSideProps({ query }) {
  const { loadPhrasebookResult } = require('../../lib/server/phrasebook-data');
  const nl = typeof query.nl === 'string' && query.nl.trim() ? query.nl.trim() : null;
  const q = typeof query.q === 'string' && query.q.trim() ? query.q.trim() : null;

  if (!nl && !q) {
    let release = null;
    let dealCount = null;
    try {
      const { getServerClient } = require('../../lib/server/data-layer');
      const { resolveLatestReleaseStamp } = require('../../lib/storylines/release-stamp');
      const client = getServerClient();
      release = await resolveLatestReleaseStamp(client);
      dealCount = (await client.selectAll('deals_local', 'select=deal_id')).length;
    } catch (_) {
      /* the empty state must render even with no database reachable */
    }
    return { props: { mode: 'empty', release, dealCount } };
  }

  let decodedIr = null;
  if (q) {
    const decoded = decodeIrFromUrl(q);
    if (!decoded.ok) return { props: { mode: 'bad_link', nl, reason: decoded.reason } };
    decodedIr = decoded.ir;
  }

  let result;
  try {
    result = await loadPhrasebookResult(decodedIr ? { ir: decodedIr } : { question: nl });
  } catch (err) {
    return { props: { mode: 'error', nl, error: err.message || String(err) } };
  }

  if (result.compileResult && !result.compileResult.ok) {
    // The refusal path returns before the result-set enrichment runs, so the
    // banner's corpus sentence would lose its count. One small read restores it
    // rather than degrading the sentence on exactly the page that most needs to
    // explain how small the corpus is.
    let dealCount = result.dealCount ?? null;
    if (dealCount === null) {
      try {
        const { getServerClient } = require('../../lib/server/data-layer');
        dealCount = (await getServerClient().selectAll('deals_local', 'select=deal_id')).length;
      } catch (_) {
        dealCount = null;
      }
    }
    return {
      props: {
        mode: 'refused',
        nl,
        presentation: result.presentation,
        release: result.release || null,
        dealCount,
      },
    };
  }

  const ir = decodedIr || result.compileResult.ir;
  return {
    props: {
      mode: 'result',
      nl,
      sharedLink: Boolean(decodedIr),
      presentation: result.presentation,
      compiledQuery: result.execResult.compiled_query || null,
      coverage: result.execResult.coverage || null,
      banner: result.execResult.banner || null,
      exportText: result.exportText,
      shareUrl: buildShareUrl({ ir, nl }),
      release: result.release,
      dealCount: result.dealCount ?? null,
      wallMs: result.wallMs ?? null,
    },
  };
}

function AskForm({ defaultValue }) {
  return (
    <form method="get" action="/storylines" className="brf-ask" role="search">
      <input
        type="text"
        name="nl"
        defaultValue={defaultValue || ''}
        placeholder="How do people phrase turning down exclusivity?"
        aria-label="Ask a question of the corpus"
      />
      <button type="submit">Ask</button>
    </form>
  );
}

export default function PhrasebookPage(props) {
  const { mode, nl, presentation, release, dealCount } = props;
  const cards = presentation ? presentation.cards : [];

  return (
    <div className="brf" style={{ minHeight: '100vh' }}>
      <Head>
        <title>Phrasebook — Deal Repo</title>
      </Head>

      <BriefMasthead
        title="Phrasebook"
        subtitle="How the market words it"
        metrics={[
          { label: 'Deals indexed', value: dealCount ?? null },
          { label: 'Passages found', value: mode === 'result' ? cards.length : null },
        ]}
        actions={
          <Link className="brf-btn brf-btn-quiet" href="/storylines/deals">
            All deals
          </Link>
        }
      />

      <BriefBanner note={corpusSentence(dealCount)} stamp={releaseSentence(release)} />

      <main className="brf-page">
        <h1 className="brf-page-title">Phrasebook</h1>
        <p className="brf-page-standfirst">
          Ask how something is worded in practice. Every answer is a passage quoted verbatim from a filing, with the deal
          and document it came from — nothing here is summarised or paraphrased.
        </p>

        <AskForm defaultValue={nl} />
        <SavedQueries currentQuestion={nl} currentUrl={mode === 'result' ? props.shareUrl : null} />

        {mode === 'empty' ? (
          <section className="brf-notice" data-testid="empty-state">
            <p className="brf-notice-title">Start with a question</p>
            <p className="brf-notice-body">
              The corpus is searched by meaning, not keywords: a question is matched against the patterns the vocabulary
              records, then run as a typed, cited query. If it can&rsquo;t match your question to something it can
              evidence, it will tell you so rather than guess.
            </p>
            <ul className="brf-notice-list">
              {EXAMPLES.map((ex) => (
                <a className="brf-suggest" href={`/storylines?nl=${encodeURIComponent(ex)}`} key={ex}>
                  {ex}
                </a>
              ))}
            </ul>
          </section>
        ) : null}

        {mode === 'bad_link' ? (
          <section className="brf-notice">
            <p className="brf-notice-title">That saved link didn&rsquo;t open</p>
            <p className="brf-notice-body">
              The link carries its query inside the address, and this one didn&rsquo;t decode — it may have been
              truncated in transit, or saved from an older version. Asking the question again below will produce a fresh
              link.
            </p>
          </section>
        ) : null}

        {mode === 'error' ? (
          <section className="brf-notice">
            <p className="brf-notice-title">The query couldn&rsquo;t run</p>
            <p className="brf-notice-body">
              The corpus was unreachable for this request, so nothing is being shown rather than something stale.
              Technical detail: {props.error}
            </p>
          </section>
        ) : null}

        {mode === 'refused' ? <Refusal failure={presentation.failure} question={nl} /> : null}

        {mode === 'result' ? (
          <>
            {props.sharedLink ? (
              <p className="brf-page-standfirst" style={{ marginTop: 18, marginBottom: 0 }}>
                Opened from a saved link — the query below ran exactly as it was saved, without re-reading the question
                text.
              </p>
            ) : (
              <Reading reading={presentation.reading} compiledQuery={props.compiledQuery} />
            )}

            {cards.length ? (
              <ResultsList cards={cards} />
            ) : (
              <section className="brf-notice">
                <p className="brf-notice-title">Nothing in the corpus matches that yet</p>
                <p className="brf-notice-body">
                  The query ran cleanly and found no passage in the {dealCount || 'indexed'} deals read so far. That is a
                  statement about this corpus, not about the market — the pattern may well be common in deals not yet
                  indexed.
                </p>
              </section>
            )}

            <ExportPanel exportText={props.exportText} shareUrl={props.shareUrl} />

            <details className="brf-quiet-details" data-testid="trust-details">
              <summary>Coverage &amp; provenance</summary>
              <div className="brf-quiet-body">
                {presentation.uncertified && presentation.uncertified.length ? (
                  <p className="brf-notice-body" style={{ marginTop: 0, marginBottom: 12 }}>
                    Extraction recall has not yet been certified for {presentation.uncertified.join(', ').toLowerCase()},
                    so this result set may be incomplete even within the deals already indexed.
                  </p>
                ) : null}
                <TrustStrip coverage={props.coverage} release={release} banner={props.banner} />
              </div>
            </details>
          </>
        ) : null}
      </main>

      <footer className="brf-footer">
        <p className="brf-label brf-label-9">Deal Repo · For internal review · Privileged &amp; confidential</p>
        <p className="brf-footer-right">Every passage is quoted from the filing it cites</p>
      </footer>
    </div>
  );
}
