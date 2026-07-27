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
//
// ---------------------------------------------------------------------------
// Ben, 2026-07-27, three more, verbatim:
//
//   1. "/storylines should have the phrase book at the top then the index below
//      (where has the index gone)?"
//      -> the deal index is back, ON THIS PAGE, below the phrasebook sections
//         and on the empty state, cut in the brief language rather than the
//         legacy Shell/mtx chrome he called AWFUL
//         (components/storylines/library/DealIndex.js). Same data as the
//         library page: lib/server/library-data.js -> loadLibraryPage(). It is
//         load-bearing that this section can NEVER break the phrasebook: the
//         read is wrapped, and a failure degrades to one quiet line.
//   2. "on the phrasebook I'd have a way to also search by filters - all
//      looking human text like not machine code"
//      -> "Browse by pattern" under the ask box: one chip per seeded concept,
//         labelled in the registry's own English, each running that concept's
//         SEEDED compiled_predicate through `?concept=<key>` (see
//         components/storylines/phrasebook/concept-catalog.js for why the
//         predicate rather than a re-compiled label).
//   3. the BriefBanner strip goes. The corpus caveat it carried is a real
//      caveat, so it survives as one small line at the foot of the answers —
//      quiet, not a bar across the top.
//
// The masthead's "All deals" button went with the banner: the index it pointed
// at is on this page now, so the action is an anchor down to it.
//
// ---------------------------------------------------------------------------
// Ben, 2026-07-27, later the same day, two more, verbatim:
//
//   4. "why do few options - why can't we show the full suite of options - like
//      board met - offer received with all of the sub categories?"
//      -> "Browse by pattern" stays exactly as it was (it browses the 21 seeded
//         CONCEPTS — the compiled patterns). Under it sits a second,
//         collapsed-by-default disclosure, "The full vocabulary": all 84 action
//         types the registry carries, grouped by their own family name, each
//         running a LITERAL typed PHRASEBOOK query through `?type=<key>`, and
//         each showing its registry sub-categories as `?attr=<dim>:<value>`
//         chips once its results are up. See
//         components/storylines/phrasebook/vocabulary-catalog.js.
//   5. "why is the filtering so limited. Why can't we filter by all the columns
//      available in the table. Btw do the column filters match those in the
//      precedent machine project and can we add the same extra columns too?"
//      -> the deal index below gained precedent-machine's per-column header
//         controls and its extra columns (consideration, target/acquirer-side
//         advisors and counsel), restyled in brief chrome. The page's part is
//         one option: loadLibraryPage({include_columns: true}).

import React from 'react';
import Head from 'next/head';
import BriefMasthead from '../../components/chrome/brief/BriefMasthead';
import { releaseSentence, corpusSentence } from '../../components/chrome/brief/BriefBanner';
import { TrustStrip } from '../../components/chrome/fidelity/TrustStrip';
import { Reading } from '../../components/storylines/phrasebook/Reading';
import { Refusal } from '../../components/storylines/phrasebook/Refusal';
import { ResultsList } from '../../components/storylines/phrasebook/ResultsList';
import { ConceptChips } from '../../components/storylines/phrasebook/ConceptChips';
import { VocabularyBrowse, SubFilterRow } from '../../components/storylines/phrasebook/VocabularyChips';
import { DealIndex, indexRow } from '../../components/storylines/library/DealIndex';
import ExportPanel from '../../components/storylines/phrasebook/ExportPanel';
import SavedQueries from '../../components/storylines/phrasebook/SavedQueries';
import { decodeIrFromUrl, buildShareUrl } from '../../lib/storylines/ir-url';

const EXAMPLES = [
  'How do people phrase turning down exclusivity?',
  'How do boards word a change of recommendation?',
  'How is a topping bid described?',
];

/**
 * The deal index for the bottom of the page. Deliberately total: every failure
 * mode returns `{unavailable: true}` rather than throwing, because this section
 * is an addition to the phrasebook and must not be able to take it down.
 * `include_stats: false` skips the library page's 14 sequential AGGREGATE
 * executions — the index rows are one read.
 *
 * `include_columns: true` buys the filterable columns Ben asked for
 * (consideration form, target and acquirer-side advisors and counsel) for five
 * bounded corpus-wide reads — see loadDealColumns() in lib/server/library-data.js
 * for why that is five reads and not twelve times five. Measured warm against
 * the live corpus: ~0.65s without, ~1.25s with.
 */
async function loadDealIndex() {
  try {
    const { loadLibraryPage } = require('../../lib/server/library-data');
    const { deals } = await loadLibraryPage({ include_stats: false, include_columns: true });
    return { deals: (deals || []).map(indexRow), unavailable: false };
  } catch (_) {
    return { deals: [], unavailable: true };
  }
}

export async function getServerSideProps({ query }) {
  const { loadPhrasebookResult } = require('../../lib/server/phrasebook-data');
  const catalog = require('../../components/storylines/phrasebook/concept-catalog');
  const vocab = require('../../components/storylines/phrasebook/vocabulary-catalog');
  const nl = typeof query.nl === 'string' && query.nl.trim() ? query.nl.trim() : null;
  const q = typeof query.q === 'string' && query.q.trim() ? query.q.trim() : null;
  const conceptKey = typeof query.concept === 'string' && query.concept.trim() ? query.concept.trim() : null;
  const typeKey = typeof query.type === 'string' && query.type.trim() ? query.type.trim() : null;
  const attr = typeKey ? vocab.parseAttrParam(typeof query.attr === 'string' ? query.attr.trim() : null) : null;

  // Both browse affordances are built from the seeded registries and shipped as
  // finished strings — the browser never sees a concept or action-type key
  // except inside a chip's href.
  const conceptGroups = catalog.buildConceptGroups();
  const vocabGroups = vocab.buildVocabularyGroups();
  const dealIndex = await loadDealIndex();
  const shared = { conceptGroups, vocabGroups, dealIndex };

  if (!nl && !q && !conceptKey && !typeKey) {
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
    return { props: { mode: 'empty', release, dealCount, ...shared } };
  }

  let decodedIr = null;
  if (q) {
    const decoded = decodeIrFromUrl(q);
    if (!decoded.ok) return { props: { mode: 'bad_link', nl, reason: decoded.reason, ...shared } };
    decodedIr = decoded.ir;
  }

  // A chip's query IS the concept's seeded compiled predicate, run through the
  // same IR door a saved link uses. An unknown key (a hand-edited URL, or a
  // concept retired from the seed) is a typed notice, never a crash.
  let conceptView = null;
  if (!decodedIr && conceptKey) {
    const ir = catalog.irForConcept(conceptKey);
    if (!ir) return { props: { mode: 'unknown_pattern', nl: null, ...shared } };
    decodedIr = ir;
    conceptView = catalog.conceptHeading(conceptKey);
  }

  // A vocabulary chip's query is BUILT here, literally, rather than compiled
  // from its label: `?type=<action_type_key>` optionally narrowed by
  // `?attr=<dimension>:<value>`. irForType() validates through
  // lib/query-ir/validate.js and returns null — never a partial IR — for an
  // unknown type, a dimension the registry does not scope to that type, or a
  // value outside that dimension. A hand-edited URL is a typed notice, never a
  // crash, exactly as an unknown ?concept= is.
  let subFilters = null;
  if (!decodedIr && typeKey) {
    const ir = vocab.irForType(typeKey, attr || {});
    if (!ir) return { props: { mode: 'unknown_pattern', nl: null, ...shared } };
    decodedIr = ir;
    conceptView = vocab.typeHeading(typeKey, attr || {});
    subFilters = vocab.subFilterView(typeKey, attr || {});
  }

  let result;
  try {
    result = await loadPhrasebookResult(decodedIr ? { ir: decodedIr } : { question: nl });
  } catch (err) {
    return { props: { mode: 'error', nl, error: err.message || String(err), ...shared } };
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
        ...shared,
      },
    };
  }

  const ir = decodedIr || result.compileResult.ir;
  return {
    props: {
      mode: 'result',
      nl,
      // A chip carries its own heading, so it is not the anonymous "opened from
      // a saved link" case even though it travels the same IR path.
      sharedLink: Boolean(decodedIr) && !conceptView,
      conceptView,
      // The sub-categories of the action type showing, when one is (null for a
      // concept chip, a saved link, or a typed question).
      subFilters,
      presentation: result.presentation,
      compiledQuery: result.execResult.compiled_query || null,
      coverage: result.execResult.coverage || null,
      banner: result.execResult.banner || null,
      exportText: result.exportText,
      shareUrl: buildShareUrl({ ir, nl }),
      release: result.release,
      dealCount: result.dealCount ?? null,
      wallMs: result.wallMs ?? null,
      ...shared,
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
  const { mode, nl, presentation, release, dealCount, conceptGroups, vocabGroups, dealIndex } = props;
  const cards = presentation ? presentation.cards : [];
  const index = dealIndex || { deals: [], unavailable: true };
  const hasIndex = Boolean(index.deals && index.deals.length);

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
          hasIndex ? (
            <a className="brf-btn brf-btn-quiet" href="#deals">
              Deals ↓
            </a>
          ) : null
        }
      />

      <main className="brf-page">
        <h1 className="brf-page-title">Phrasebook</h1>
        <p className="brf-page-standfirst">
          Ask how something is worded in practice. Every answer is a passage quoted verbatim from a filing, with the deal
          and document it came from — nothing here is summarised or paraphrased.
        </p>

        <AskForm defaultValue={nl} />
        <ConceptChips groups={conceptGroups} defaultOpen={mode === 'empty'} />
        {/* Ben: "why do few options - why can't we show the full suite of
            options". The concepts above are the compiled patterns; this is the
            vocabulary itself, all 84 of it. Collapsed everywhere — 84 chips
            open on arrival would bury the ask box. */}
        <VocabularyBrowse groups={vocabGroups} />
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

        {mode === 'unknown_pattern' ? (
          <section className="brf-notice">
            <p className="brf-notice-title">That pattern isn&rsquo;t in the vocabulary</p>
            <p className="brf-notice-body">
              The address asked for a recorded pattern, action type or sub-category that this build does not carry — or
              for a sub-category the vocabulary does not record against that action type. Everything it does carry is
              listed under &ldquo;Browse by pattern&rdquo; and &ldquo;The full vocabulary&rdquo; above.
            </p>
          </section>
        ) : null}

        {mode === 'refused' ? <Refusal failure={presentation.failure} question={nl} /> : null}

        {mode === 'result' ? (
          <>
            {props.conceptView ? (
              <section className="brf-reading" data-testid="concept-heading">
                <p className="brf-reading-line">
                  <span className="brf-reading-key">Showing: </span>
                  {props.conceptView.title}
                  {props.conceptView.reading ? ` — ${props.conceptView.reading}` : null}
                </p>
                {/* The sub-categories the registry scopes to this action type,
                    as chips that narrow the same typed query. */}
                <SubFilterRow view={props.subFilters || null} />
              </section>
            ) : null}

            {props.sharedLink ? (
              <p className="brf-page-standfirst" style={{ marginTop: 18, marginBottom: 0 }}>
                Opened from a saved link — the query below ran exactly as it was saved, without re-reading the question
                text.
              </p>
            ) : props.conceptView ? null : (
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

        {/* The banner's caveat, kept — as one small line under the answers
            rather than as a bar across the top of the page. Both sentences are
            fixed presentation copy over real fields (the corpus count, the
            release ordinal and date), per IV.5 rule 2. */}
        <p className="brf-corpus-note">
          {corpusSentence(dealCount)} <span className="brf-corpus-stamp">{releaseSentence(release)}</span>
        </p>

        {/* "the phrase book at the top then the index below" — always below,
            on the empty state and after answers alike. */}
        <DealIndex deals={index.deals} unavailable={index.unavailable} />
      </main>

      <footer className="brf-footer">
        <p className="brf-label brf-label-9">Deal Repo · For internal review · Privileged &amp; confidential</p>
        <p className="brf-footer-right">Every passage is quoted from the filing it cites</p>
      </footer>
    </div>
  );
}
