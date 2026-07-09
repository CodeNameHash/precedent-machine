// Actor resolution (WP3 "Actor resolution" + "Party-pseudonym handling").
// Order: exact canonical -> alias (scope-aware) -> fuzzy (flag, never
// auto-merge) -> create. Pseudonyms ("Party A", "Board (X)") are deal-scoped
// actors with a deal-scoped alias row.

const { isPseudonym, PARTY_PSEUDONYM_RE } = require('./constants');

function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[.,'’]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Levenshtein distance with early exit above `max`. */
function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array(b.length + 1);
  const cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j += 1) prev[j] = cur[j];
  }
  return prev[b.length];
}

/** Guess actors.actor_type from the actor's event role. */
function actorTypeForRole(role, name) {
  if (/financial_advisor/.test(role || '')) return 'financial_advisor';
  if (/counsel/.test(role || '')) return 'law_firm';
  if (['director', 'special_committee_member', 'management'].includes(role)) return 'individual';
  if (['target', 'bidder', 'target_shareholder', 'bidder_shareholder', 'financing_source', 'activist'].includes(role)) return 'company';
  if (PARTY_PSEUDONYM_RE.test(name || '')) return 'company';
  return 'other';
}

/**
 * Pure matcher used by the resolver (unit-testable without a DB).
 * @param {string} name
 * @param {string} dealId
 * @param {Array<{id, canonical_name, is_pseudonym, deal_id}>} actors
 * @param {Array<{actor_id, alias, alias_scope, scope_id}>} aliases
 * @returns {{match: string|null, method: 'canonical'|'alias'|'fuzzy'|null, candidate?: object}}
 */
function matchActor(name, dealId, actors, aliases) {
  const norm = normalizeName(name);
  // Pseudonyms resolve ONLY within their own deal.
  const pseudo = isPseudonym(name);
  const inScope = (a) => (a.deal_id == null && !pseudo) || a.deal_id === dealId;

  for (const a of actors) {
    if (!inScope(a)) continue;
    if (normalizeName(a.canonical_name) === norm) return { match: a.id, method: 'canonical' };
  }
  for (const al of aliases) {
    if (normalizeName(al.alias) !== norm) continue;
    if (al.alias_scope === 'global' && !pseudo) return { match: al.actor_id, method: 'alias' };
    if (al.alias_scope === 'deal' && al.scope_id === dealId) return { match: al.actor_id, method: 'alias' };
  }
  if (!pseudo && norm.length >= 6) {
    for (const a of actors) {
      if (!inScope(a) || a.is_pseudonym) continue;
      if (editDistance(normalizeName(a.canonical_name), norm, 2) <= 2) {
        // Fuzzy: flag for review, never auto-merge (spec).
        return { match: null, method: 'fuzzy', candidate: a };
      }
    }
  }
  return { match: null, method: null };
}

/**
 * DB-backed resolver with an in-memory cache per run.
 * @param {object} p {client, dealId, extractorVersion, log} — log(payload) records
 *   review flags (fuzzy near-matches); wired to ingest_log by the caller.
 */
function createActorResolver({ client, dealId, log = () => {} }) {
  let actors = null;
  let aliases = null;

  async function load() {
    if (actors) return;
    const { data: aRows, error: aErr } = await client
      .from('actors')
      .select('id, canonical_name, actor_type, is_pseudonym, deal_id')
      .or(`deal_id.is.null,deal_id.eq.${dealId}`);
    if (aErr) throw new Error(`actors load failed: ${aErr.message}`);
    actors = aRows || [];
    const ids = actors.map((a) => a.id);
    aliases = [];
    if (ids.length) {
      const { data: alRows, error: alErr } = await client
        .from('actor_aliases')
        .select('actor_id, alias, alias_scope, scope_id')
        .in('actor_id', ids);
      if (alErr) throw new Error(`actor_aliases load failed: ${alErr.message}`);
      aliases = alRows || [];
    }
  }

  /**
   * Resolve an actor name to actors.id, creating the actor when unknown.
   * @param {string} name
   * @param {string} [role] actor_role for type inference on create
   * @returns {Promise<{actorId: string, created: boolean, pseudonym: boolean, method: string|null}>}
   */
  async function resolve(name, role) {
    await load();
    const { match, method, candidate } = matchActor(name, dealId, actors, aliases);
    if (match) return { actorId: match, created: false, pseudonym: isPseudonym(name), method };
    if (method === 'fuzzy' && candidate) {
      log({
        kind: 'fuzzy_actor_match',
        name,
        candidate_actor_id: candidate.id,
        candidate_name: candidate.canonical_name,
        deal_id: dealId,
      });
    }
    const pseudo = isPseudonym(name);
    const { data: created, error: cErr } = await client
      .from('actors')
      .insert({
        canonical_name: name,
        actor_type: actorTypeForRole(role, name),
        is_pseudonym: pseudo,
        deal_id: pseudo ? dealId : null,
      })
      .select('id, canonical_name, actor_type, is_pseudonym, deal_id')
      .single();
    if (cErr) throw new Error(`actor insert failed for "${name}": ${cErr.message}`);
    actors.push(created);
    if (pseudo) {
      const aliasRow = { actor_id: created.id, alias: name, alias_scope: 'deal', scope_id: dealId };
      const { error: alErr } = await client.from('actor_aliases').upsert(aliasRow, { onConflict: 'alias,alias_scope,scope_id', ignoreDuplicates: true });
      if (alErr && !/duplicate/i.test(alErr.message)) {
        // unique index uses coalesce(scope_id,'') — plain insert w/ conflict swallow
        const { error: insErr } = await client.from('actor_aliases').insert(aliasRow);
        if (insErr && !/duplicate/i.test(insErr.message)) {
          throw new Error(`actor_aliases insert failed for "${name}": ${insErr.message}`);
        }
      }
      aliases.push(aliasRow);
    }
    return { actorId: created.id, created: true, pseudonym: pseudo, method: null };
  }

  return { resolve };
}

module.exports = { createActorResolver, matchActor, editDistance, normalizeName, actorTypeForRole };
