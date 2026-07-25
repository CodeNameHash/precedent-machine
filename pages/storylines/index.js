// WP-V5-018c-front-door/019 — Phrasebook, the query front door (the
// flagship surface). question input -> lib/query-nl compile (server-side) ->
// lib/query-exec execute -> verbatim-quote result cards grouped by phrasing
// cluster, each cited, with the compilation-disclosure panel, typed-failure
// rendering (nearest_concepts as one-click rewrites), TrustStrip, and
// copy/export-with-citations. Server-rendered via getServerSideProps only —
// no client data library, matching the deal page's "speed is a feature"
// posture. The saved-query / shareable-link mechanism (?q=<IR>&nl=<text>) is
// lib/storylines/ir-url.js; localStorage-only saved list is SavedQueries.jsx.
//
// Emission is always 'inline' (packet brief, binding): the 21 live concept
// registry rows are status='proposed', so the executor's concept_ref lookup
// throws CONCEPT_NOT_ACTIVE. lib/query-nl's inline emission mode is
// unaffected — the compiled predicate travels with the IR — so every query
// this page runs uses it, never concept_ref.

import Shell from '../../components/chrome/Shell';
import EmptyState from '../../components/chrome/EmptyState';
import { TrustStrip } from '../../components/chrome/fidelity/TrustStrip';
import { CompilationPanel } from '../../components/storylines/phrasebook/CompilationPanel';
import { TypedFailure } from '../../components/storylines/phrasebook/TypedFailure';
import { ResultsList } from '../../components/storylines/phrasebook/ResultsList';
import QuestionForm from '../../components/storylines/phrasebook/QuestionForm';
import ExportPanel from '../../components/storylines/phrasebook/ExportPanel';
import SavedQueries from '../../components/storylines/phrasebook/SavedQueries';
import { decodeIrFromUrl, buildShareUrl } from '../../lib/storylines/ir-url';
import { loadPhrasebookResult } from '../../lib/server/phrasebook-data';

export async function getServerSideProps({ query }) {
  const nl = typeof query.nl === 'string' && query.nl.trim() ? query.nl.trim() : null;
  const q = typeof query.q === 'string' && query.q.trim() ? query.q.trim() : null;

  if (!nl && !q) {
    return { props: { mode: 'empty' } };
  }

  if (q) {
    const decoded = decodeIrFromUrl(q);
    if (!decoded.ok) {
      return { props: { mode: 'bad_link', nl, reason: decoded.reason } };
    }
    let result;
    try {
      result = await loadPhrasebookResult({ ir: decoded.ir });
    } catch (err) {
      return { props: { mode: 'error', nl, error: err.message || String(err) } };
    }
    return {
      props: {
        mode: 'result',
        nl,
        sharedLink: true,
        compileResult: null,
        execResult: result.execResult,
        dealLabels: result.dealLabels,
        filingLabels: result.filingLabels,
        exportText: result.exportText,
        shareUrl: buildShareUrl({ ir: decoded.ir, nl }),
        roundTrips: result.roundTrips,
        wallMs: result.wallMs,
        release: result.release,
      },
    };
  }

  let result;
  try {
    result = await loadPhrasebookResult({ question: nl });
  } catch (err) {
    return { props: { mode: 'error', nl, error: err.message || String(err) } };
  }

  if (!result.compileResult.ok) {
    return {
      props: {
        mode: 'typed_failure',
        nl,
        failure: result.compileResult.failure,
      },
    };
  }

  const shareUrl = buildShareUrl({ ir: result.compileResult.ir, nl });
  return {
    props: {
      mode: 'result',
      nl,
      sharedLink: false,
      compileResult: result.compileResult,
      execResult: result.execResult,
      dealLabels: result.dealLabels,
      filingLabels: result.filingLabels,
      exportText: result.exportText,
      shareUrl,
      roundTrips: result.roundTrips,
      wallMs: result.wallMs,
      release: result.release,
    },
  };
}

export default function PhrasebookPage(props) {
  const { mode, nl } = props;

  return (
    <Shell title="Phrasebook">
      <h1 className="mtx-page-title">Phrasebook</h1>
      <QuestionForm defaultValue={nl || ''} />
      <SavedQueries currentQuestion={nl} currentUrl={mode === 'result' ? props.shareUrl : null} />

      {mode === 'empty' ? (
        <EmptyState
          title="Ask a question"
          reason="no_question_yet"
          detail='Try: "How do people phrase turning down exclusivity?" — the compiler matches it against the concept registry and runs a cited, typed query. Nothing on this page is placeholder data.'
        />
      ) : null}

      {mode === 'bad_link' ? (
        <EmptyState
          title="Saved link could not be loaded"
          reason={`ir_url_${props.reason}`}
          detail="The ?q= parameter did not decode to a valid Query IR — the link may be malformed or from an incompatible version. Ask the question again below."
        />
      ) : null}

      {mode === 'error' ? (
        <EmptyState title="Query could not run" reason="server_read_error" detail={props.error} />
      ) : null}

      {mode === 'typed_failure' ? <TypedFailure failure={props.failure} question={nl} /> : null}

      {mode === 'result' ? (
        <>
          {props.sharedLink ? (
            <p className="mtx-phrasebook-shared-link-note">
              loaded from a saved link — the compiled query below ran directly, without recompiling the question text
            </p>
          ) : (
            <CompilationPanel
              compilation={props.compileResult.compilation}
              alternates={props.compileResult.alternates}
              question={nl}
            />
          )}

          <details className="mtx-compiled-query-inspector" data-testid="compiled-query-inspector">
            <summary>compiled query (inspectable, IV.5 rule 3)</summary>
            <code>{JSON.stringify(props.execResult.compiled_query, null, 2)}</code>
          </details>

          {props.execResult.banner ? (
            <p className="mtx-low-recall-banner" data-testid="low-recall-banner">
              {props.execResult.banner.message || JSON.stringify(props.execResult.banner)}
            </p>
          ) : null}

          {props.execResult.rows.length ? (
            <ResultsList rows={props.execResult.rows} dealLabels={props.dealLabels} filingLabels={props.filingLabels} />
          ) : (
            <EmptyState
              title="No examples matched"
              reason="zero_rows_for_compiled_query"
              detail="The compiled query ran cleanly but matched nothing in the live corpus. See the coverage panel below for what was excluded and why."
            />
          )}

          <section className="mtx-deal-page-section">
            <p className="mtx-deal-page-section-title">Trust</p>
            <TrustStrip coverage={props.execResult.coverage} release={props.release} banner={props.execResult.banner} />
          </section>

          <ExportPanel exportText={props.exportText} shareUrl={props.shareUrl} />
        </>
      ) : null}
    </Shell>
  );
}
