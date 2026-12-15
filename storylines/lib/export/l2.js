// L2 read side for the M3 exporter (DATA-MODEL-V2.md §4.1, §7 M3).
// Fetches one deal's current resolved graph — occurrences (+date_resolutions),
// event_references, agreements (+versions), interests, holdings,
// resolver_flags — via the service-role Supabase client. Current-row
// predicate everywhere: superseded_at is null. Plain JS objects out; dates
// are 'YYYY-MM-DD' strings.

const { getLocalClient } = require('../db');

function fail(error, context) {
  throw new Error(`${context}: ${error.message}`);
}

/** All actor names referenced by the L2 rows, resolved in one query. */
async function resolveActors(c, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (!wanted.length) return {};
  const { data, error } = await c
    .from('actors')
    .select('id, canonical_name, actor_type, is_pseudonym')
    .in('id', wanted);
  if (error) fail(error, 'actors (L2)');
  return Object.fromEntries((data || []).map((a) => [a.id, a]));
}

/**
 * One deal's current L2 graph. Returns null when the resolvers have not run
 * for this deal yet (no current occurrences) so callers can fall back to the
 * raw-mention projection explicitly.
 */
async function getDealL2(dealId) {
  const c = getLocalClient();

  const { data: occurrences, error: oErr } = await c
    .from('occurrences')
    .select('id, deal_id, event_type, primary_mention_id, date_kind, date_start, date_end, _resolver_version')
    .eq('deal_id', dealId)
    .is('superseded_at', null);
  if (oErr) fail(oErr, 'occurrences');
  if (!occurrences || !occurrences.length) return null;

  const occIds = occurrences.map((o) => o.id);

  const [drRes, refRes, agrRes, intRes, holdRes, flagRes] = await Promise.all([
    c.from('date_resolutions').select('*').in('occurrence_id', occIds),
    c.from('event_references').select('*').in('occurrence_id', occIds).is('superseded_at', null),
    c.from('agreements').select('*, agreement_versions(*)').eq('deal_id', dealId).is('superseded_at', null),
    c.from('interests').select('*').eq('deal_id', dealId).is('superseded_at', null),
    c.from('holdings').select('*').eq('deal_id', dealId).is('superseded_at', null),
    c.from('resolver_flags').select('*').eq('deal_id', dealId).is('superseded_at', null),
  ]);
  for (const [res, name] of [
    [drRes, 'date_resolutions'],
    [refRes, 'event_references'],
    [agrRes, 'agreements'],
    [intRes, 'interests'],
    [holdRes, 'holdings'],
    [flagRes, 'resolver_flags'],
  ]) {
    if (res.error) fail(res.error, name);
  }

  const dateResolutions = drRes.data || [];
  const references = refRes.data || [];
  const agreements = (agrRes.data || []).map((a) => ({
    ...a,
    agreement_versions: [...(a.agreement_versions || [])].sort((x, y) => x.version_seq - y.version_seq),
  }));
  const interests = intRes.data || [];
  const holdings = holdRes.data || [];
  const flags = flagRes.data || [];

  const actorIds = [];
  for (const a of agreements) {
    actorIds.push(a.counterparty_actor_id);
    for (const v of a.agreement_versions) actorIds.push(v.sent_by_actor_id, v.received_by_actor_id);
  }
  for (const r of interests) actorIds.push(r.holder_actor_id, r.counterparty_actor_id);
  for (const h of holdings) actorIds.push(h.holder_actor_id, h.subject_actor_id);
  const actorsById = await resolveActors(c, actorIds);

  return {
    resolverVersion: occurrences[0]._resolver_version,
    occurrences,
    dateResolutionByOccurrence: Object.fromEntries(dateResolutions.map((d) => [d.occurrence_id, d])),
    references,
    referencesByOccurrence: references.reduce((m, r) => {
      (m[r.occurrence_id] = m[r.occurrence_id] || []).push(r);
      return m;
    }, {}),
    agreements,
    interests,
    holdings,
    flags,
    actorsById,
  };
}

module.exports = { getDealL2 };
