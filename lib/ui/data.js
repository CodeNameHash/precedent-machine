// WP6 server-side data access. Service-role Supabase client only — import
// exclusively from getServerSideProps / API routes, never from client code.

const { getLocalClient } = require('../db');
const { readStoredText } = require('../storage');
const { FORM_TYPE_OMISSIONS, sectionLabel } = require('./constants');

const EVENT_COLUMNS =
  'id, deal_id, filing_version_id, char_start, char_end, event_type, date_start, date_end, ' +
  'date_expression, verbatim_span, narrative_summary, hallucination_check_passed, unverified_reason, ' +
  'price_per_share, price_total_usd, price_note, ' +
  '_extractor_version, _confidence, created_at';

function fail(error, context) {
  throw new Error(`${context}: ${error.message}`);
}

/** Deal list with event / active-storyline counts and filing form types. */
async function listDeals() {
  const c = getLocalClient();
  const { data: deals, error } = await c
    .from('deals_local')
    .select('*')
    .order('pm_announce_date', { ascending: false });
  if (error) fail(error, 'deals_local');

  const { data: filings, error: fErr } = await c.from('filings').select('deal_id, form_type');
  if (fErr) fail(fErr, 'filings');

  const rows = await Promise.all(
    (deals || []).map(async (deal) => {
      const [ev, sl] = await Promise.all([
        c
          .from('events')
          .select('id', { count: 'exact', head: true })
          .eq('deal_id', deal.deal_id)
          .is('superseded_by_id', null)
          .is('superseded_at', null),
        c
          .from('storylines')
          .select('id', { count: 'exact', head: true })
          .eq('deal_id', deal.deal_id)
          .is('superseded_by_id', null),
      ]);
      return {
        ...deal,
        event_count: ev.count || 0,
        storyline_count: sl.count || 0,
        form_types: [
          ...new Set((filings || []).filter((f) => f.deal_id === deal.deal_id).map((f) => f.form_type)),
        ],
      };
    })
  );
  return rows;
}

/** Everything the deal page needs, in one bundle. */
async function getDealBundle(dealId) {
  const c = getLocalClient();

  const { data: deal, error: dErr } = await c
    .from('deals_local')
    .select('*')
    .eq('deal_id', dealId)
    .maybeSingle();
  if (dErr) fail(dErr, 'deals_local');
  if (!deal) return null;

  const [filingsRes, eventsRes, storylinesRes, relsRes, contingentRes, feesRes, priceRes] = await Promise.all([
    c
      .from('filings')
      .select(
        'id, cik, form_type, accession_number, filing_date, primary_document_url, filing_scope, ' +
          'filing_versions(id, section_map, char_count, normalized_text_url, created_at)'
      )
      .eq('deal_id', dealId)
      .order('filing_date', { ascending: true }),
    c
      .from('events')
      .select(`${EVENT_COLUMNS}, event_actors(id, role, role_notes, is_related_party, actor:actors(id, canonical_name, actor_type, is_pseudonym))`)
      .eq('deal_id', dealId)
      .is('superseded_by_id', null)
      .is('superseded_at', null)
      .order('date_start', { ascending: true, nullsFirst: false })
      .order('char_start', { ascending: true })
      .limit(1000),
    c
      .from('storylines')
      .select(
        'id, rule_name, rule_version, severity, headline, fired_at, ' +
          'storyline_events(role, event:events(id, event_type, date_start, verbatim_span, char_start, char_end, filing_version_id, hallucination_check_passed))'
      )
      .eq('deal_id', dealId)
      .is('superseded_by_id', null)
      .order('severity', { ascending: false }),
    c.from('actor_relationships').select('*').eq('deal_id', dealId),
    c.from('contingent_arrangements').select('*').eq('deal_id', dealId),
    c.from('termination_fees').select('*').eq('deal_id', dealId),
    c.from('price_terms').select('*').eq('deal_id', dealId).maybeSingle(),
  ]);
  for (const [res, name] of [
    [filingsRes, 'filings'],
    [eventsRes, 'events'],
    [storylinesRes, 'storylines'],
    [relsRes, 'actor_relationships'],
    [contingentRes, 'contingent_arrangements'],
    [feesRes, 'termination_fees'],
    [priceRes, 'price_terms'],
  ]) {
    if (res.error) fail(res.error, name);
  }

  // Overview is optional: the table may not exist until its migration runs,
  // and a deal may not have one generated yet — both are named empty states.
  let overview = null;
  {
    const { data, error } = await c.from('deal_overviews').select('*').eq('deal_id', dealId).maybeSingle();
    if (!error) overview = data;
  }

  // Overall deal value from PM (deal_id authority); absence is a named state.
  let dealValueUsd = null;
  try {
    const { getPmClient } = require('../pm');
    const { data: pmDeal } = await getPmClient().from('deals').select('value_usd').eq('id', dealId).maybeSingle();
    if (pmDeal && pmDeal.value_usd) dealValueUsd = Number(pmDeal.value_usd);
  } catch (err) {
    dealValueUsd = null;
  }

  // Resolve actor names referenced by relationships / arrangements.
  const actorIds = new Set();
  for (const r of relsRes.data || []) {
    actorIds.add(r.actor_a_id);
    actorIds.add(r.actor_b_id);
  }
  for (const a of contingentRes.data || []) {
    if (a.counterparty_actor_id) actorIds.add(a.counterparty_actor_id);
    if (a.beneficiary_actor_id) actorIds.add(a.beneficiary_actor_id);
  }
  let actorsById = {};
  if (actorIds.size) {
    const { data: actors, error: aErr } = await c
      .from('actors')
      .select('id, canonical_name, actor_type, is_pseudonym')
      .in('id', [...actorIds]);
    if (aErr) fail(aErr, 'actors');
    actorsById = Object.fromEntries((actors || []).map((a) => [a.id, a]));
  }

  return {
    deal,
    filings: filingsRes.data || [],
    events: eventsRes.data || [],
    storylines: storylinesRes.data || [],
    relationships: relsRes.data || [],
    contingentArrangements: contingentRes.data || [],
    terminationFees: feesRes.data || [],
    priceTerms: priceRes.data || null,
    overview,
    dealValueUsd,
    actorsById,
  };
}

// In-memory cache for normalized filing text (large downloads; 11-deal corpus).
const textCache = new Map();
const TEXT_CACHE_MAX = 6;

async function getNormalizedText(url) {
  if (textCache.has(url)) return textCache.get(url);
  const text = await readStoredText(getLocalClient(), url);
  if (textCache.size >= TEXT_CACHE_MAX) textCache.delete(textCache.keys().next().value);
  textCache.set(url, text);
  return text;
}

/**
 * Section view for the section browser. Always returns a `reason` when the
 * verbatim text cannot be shown (PLAN.md non-negotiable #6 — never a blank).
 */
async function getSectionView(dealId, sectionName, bundle) {
  const filings = bundle.filings;
  if (!filings.length) {
    return { found: false, reason: 'No filing has been ingested for this deal yet.' };
  }

  // Latest version per filing, newest filing first.
  const candidates = [];
  for (const filing of filings) {
    const versions = [...(filing.filing_versions || [])].sort((a, b) =>
      (b.created_at || '').localeCompare(a.created_at || '')
    );
    if (versions[0]) candidates.push({ filing, version: versions[0] });
  }
  if (!candidates.length) {
    return { found: false, reason: 'Filing ingested but no filing version stored yet (fetch pending).' };
  }
  candidates.sort((a, b) => (b.filing.filing_date || '').localeCompare(a.filing.filing_date || ''));

  const hit = candidates.find(
    (cand) => cand.version.section_map && Array.isArray(cand.version.section_map[sectionName])
  );
  if (!hit) {
    // Name why the section is absent, most specific reason first.
    for (const cand of candidates) {
      const meta = (cand.version.section_map || {})._meta || {};
      if ((meta.misses || []).includes(sectionName)) {
        return {
          found: false,
          reason: `The section locator (${meta.locator_version || 'unknown version'}) ran on the ${cand.filing.form_type} filed ${cand.filing.filing_date} and could not find "${sectionLabel(sectionName)}". Flagged as a locator miss, not extracted.`,
        };
      }
      const omission = (FORM_TYPE_OMISSIONS[cand.filing.form_type] || {})[sectionName];
      if (omission) return { found: false, reason: omission };
    }
    const forms = [...new Set(candidates.map((cand) => cand.filing.form_type))].join(', ');
    return {
      found: false,
      reason: `"${sectionLabel(sectionName)}" is not present in the section map of any ingested filing for this deal (${forms}). The locator did not identify it; it has not been extracted.`,
    };
  }

  const [start, end] = hit.version.section_map[sectionName];
  let text;
  try {
    text = (await getNormalizedText(hit.version.normalized_text_url)).slice(start, end);
  } catch (err) {
    return {
      found: false,
      reason: `Section located (chars ${start}-${end}) but the normalized text could not be read from storage: ${err.message}. Re-run ingest to restore the artifact.`,
    };
  }

  return {
    found: true,
    text,
    range: [start, end],
    filingVersionId: hit.version.id,
    filing: {
      form_type: hit.filing.form_type,
      filing_date: hit.filing.filing_date,
      filing_scope: hit.filing.filing_scope,
      primary_document_url: hit.filing.primary_document_url,
    },
  };
}

/**
 * Cross-deal query: AND of any of {rule, eventType, actorRole}. Returns deals
 * with sample cited spans per matched criterion, plus the SQL shown to the
 * lawyer for review (WP6-ui.md cross-deal query).
 */
async function runCrossDealQuery({ rule, eventType, actorRole }) {
  const c = getLocalClient();
  const deals = await listDeals();
  const byDeal = new Map(deals.map((d) => [d.deal_id, d]));

  const criteria = [];
  const sqlParts = [];

  if (rule) {
    const { data, error } = await c
      .from('storylines')
      .select(
        'deal_id, rule_name, rule_version, headline, severity, ' +
          'storyline_events(role, event:events(id, event_type, date_start, verbatim_span, hallucination_check_passed, char_start, char_end, filing_version_id))'
      )
      .eq('rule_name', rule)
      .is('superseded_by_id', null);
    if (error) fail(error, 'storylines query');
    const hits = new Map();
    for (const s of data || []) {
      const spans = (s.storyline_events || [])
        .filter((se) => se.event)
        .sort((a, b) => (a.role === 'trigger' ? -1 : 1) - (b.role === 'trigger' ? -1 : 1))
        .slice(0, 2)
        .map((se) => ({ ...se.event, cite_role: se.role }));
      const prev = hits.get(s.deal_id) || { label: `storyline: ${s.rule_name}`, detail: s.headline, spans: [] };
      prev.spans.push(...spans.slice(0, 2 - prev.spans.length));
      hits.set(s.deal_id, prev);
    }
    criteria.push({ kind: 'rule', value: rule, hits });
    sqlParts.push(
      `select deal_id from storylines where rule_name = '${rule}' and superseded_by_id is null`
    );
  }

  if (eventType || actorRole) {
    let q = c.from('events').select(
      actorRole
        ? `deal_id, id, event_type, date_start, verbatim_span, hallucination_check_passed, char_start, char_end, filing_version_id, event_actors!inner(role, role_notes, actor:actors(canonical_name))`
        : `deal_id, id, event_type, date_start, verbatim_span, hallucination_check_passed, char_start, char_end, filing_version_id`
    );
    q = q.is('superseded_by_id', null).is('superseded_at', null);
    if (eventType) q = q.eq('event_type', eventType);
    if (actorRole) q = q.eq('event_actors.role', actorRole);
    const { data, error } = await q.order('date_start', { ascending: true, nullsFirst: false }).limit(1000);
    if (error) fail(error, 'events query');
    const hits = new Map();
    const label = [
      eventType ? `event: ${eventType}` : null,
      actorRole ? `actor role: ${actorRole}` : null,
    ]
      .filter(Boolean)
      .join(' + ');
    for (const e of data || []) {
      const prev = hits.get(e.deal_id) || { label, detail: null, spans: [], count: 0 };
      prev.count += 1;
      if (prev.spans.length < 2) prev.spans.push(e);
      hits.set(e.deal_id, prev);
    }
    criteria.push({ kind: 'events', value: label, hits });
    sqlParts.push(
      `select deal_id from events e${actorRole ? ' join event_actors ea on ea.event_id = e.id' : ''}` +
        ` where e.superseded_by_id is null and e.superseded_at is null` +
        (eventType ? ` and e.event_type = '${eventType}'` : '') +
        (actorRole ? ` and ea.role = '${actorRole}'` : '')
    );
  }

  if (!criteria.length) return { ran: false, sql: null, results: [], dealCount: deals.length };

  // Intersect deal sets across criteria.
  let dealIds = new Set(criteria[0].hits.keys());
  for (const crit of criteria.slice(1)) {
    const ids = new Set(crit.hits.keys());
    dealIds = new Set([...dealIds].filter((id) => ids.has(id)));
  }

  const results = [...dealIds]
    .map((id) => ({
      deal: byDeal.get(id) || { deal_id: id, pm_target: id, pm_acquirer: '(deal not in deals_local)' },
      matches: criteria.map((crit) => crit.hits.get(id)),
    }))
    .sort((a, b) => (a.deal.pm_announce_date || '').localeCompare(b.deal.pm_announce_date || ''));

  const sql =
    sqlParts.length === 1
      ? sqlParts[0]
      : sqlParts.map((p) => `(${p})`).join('\nintersect\n');

  return { ran: true, sql, results, dealCount: deals.length };
}

module.exports = { listDeals, getDealBundle, getSectionView, runCrossDealQuery };
