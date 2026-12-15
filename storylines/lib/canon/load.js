// WP8 — corpus loaders (read-only, service-role; import from
// getServerSideProps / scripts only, never client code).
//
// Narrative corpus: Storylines events (verbatim_span + full provenance)
// joined in JS to WP5 phrasing_stats and deals_local cohort fields.
// Provision corpus: PM `provisions` (read-only sibling DB).
//
// Deviation (recorded in the WP8 PR): the spec's provision corpus is PM
// `evidence_quotes`; the PM instance this environment can reach exposes
// `provisions` (12.5k rows, full_text) but no evidence_quotes/regions
// tables, so provision-mode citations carry {pm_provision_id, pm_deal,
// type, category} instead of filing char spans, and the UI/CLI label them
// as PM-provenance. Narrative mode (all gate-7 questions) is unaffected and
// always carries filing_version_id + char_start/char_end.

const PAGE = 1000;

async function pageAll(query, pageSize = PAGE) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await query(from, from + pageSize - 1);
    if (error) throw new Error(`canon load: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

/**
 * Load the narrative corpus: one doc per non-superseded event.
 * Docs carry everything ranking + citation need.
 */
async function loadNarrativeCorpus(client) {
  const [events, stats, deals] = await Promise.all([
    pageAll((from, to) =>
      client
        .from('events')
        .select(
          'id, deal_id, filing_version_id, char_start, char_end, event_type, date_start, date_expression, verbatim_span, narrative_summary, hallucination_check_passed'
        )
        .is('superseded_by_id', null)
        .order('id')
        .range(from, to)
    ),
    pageAll((from, to) =>
      client.from('phrasing_stats').select('event_id, perplexity, is_anomaly').order('event_id').range(from, to)
    ),
    pageAll((from, to) =>
      client
        .from('deals_local')
        .select('deal_id, pm_target, pm_acquirer, pm_sector, pm_announce_date')
        .order('deal_id')
        .range(from, to)
    ),
  ]);

  const statByEvent = new Map(stats.map((s) => [s.event_id, s]));
  const dealById = new Map(deals.map((d) => [d.deal_id, d]));

  const docs = events.map((e) => {
    const stat = statByEvent.get(e.id);
    const deal = dealById.get(e.deal_id) || {};
    return {
      id: e.id,
      deal_id: e.deal_id,
      target: deal.pm_target || e.deal_id,
      acquirer: deal.pm_acquirer || null,
      sector: deal.pm_sector || null,
      announce_date: deal.pm_announce_date || null,
      event_type: e.event_type,
      date_start: e.date_start,
      date_expression: e.date_expression,
      verbatim_span: e.verbatim_span,
      narrative_summary: e.narrative_summary,
      filing_version_id: e.filing_version_id,
      char_start: e.char_start,
      char_end: e.char_end,
      hallucination_check_passed: e.hallucination_check_passed,
      perplexity: stat ? Number(stat.perplexity) : null,
      is_anomaly: stat ? Boolean(stat.is_anomaly) : null,
      // index text: verbatim + summary + humanized event type
      text: `${e.verbatim_span} ${e.narrative_summary || ''} ${e.event_type.replace(/_/g, ' ')}`,
    };
  });

  return { docs, deals };
}

/** Load the PM provision corpus (read-only). */
async function loadProvisionCorpus(pmClient) {
  const [provisions, pmDeals] = await Promise.all([
    pageAll((from, to) =>
      pmClient.from('provisions').select('id, deal_id, type, category, full_text').order('id').range(from, to)
    ),
    pageAll((from, to) =>
      pmClient.from('deals').select('id, target, acquirer, sector, announce_date').order('id').range(from, to)
    ),
  ]);
  const dealById = new Map(pmDeals.map((d) => [d.id, d]));
  const docs = provisions
    .filter((p) => p.full_text)
    .map((p) => {
      const deal = dealById.get(p.deal_id) || {};
      return {
        id: p.id,
        deal_id: p.deal_id,
        target: deal.target || String(p.deal_id),
        acquirer: deal.acquirer || null,
        sector: deal.sector || null,
        announce_date: deal.announce_date || null,
        event_type: null,
        provision_type: p.type,
        provision_category: p.category,
        verbatim_span: p.full_text,
        filing_version_id: null,
        char_start: null,
        char_end: null,
        hallucination_check_passed: true, // PM rows are PM's own extraction; not gated by the WP3 guard
        perplexity: null,
        is_anomaly: null,
        provenance: 'pm_provision',
        text: `${p.full_text} ${p.type || ''} ${p.category || ''}`,
      };
    });
  return { docs, deals: pmDeals };
}

/** Cohort filter shared by both corpora: {sector, era_min}. */
function filterCohort(docs, cohort = {}) {
  let out = docs;
  if (cohort.sector) {
    const s = String(cohort.sector).toLowerCase();
    out = out.filter((d) => (d.sector || '').toLowerCase() === s);
  }
  if (cohort.era_min) {
    const y = Number(cohort.era_min);
    out = out.filter((d) => d.announce_date && new Date(d.announce_date).getFullYear() >= y);
  }
  return out;
}

module.exports = { loadNarrativeCorpus, loadProvisionCorpus, filterCohort };
