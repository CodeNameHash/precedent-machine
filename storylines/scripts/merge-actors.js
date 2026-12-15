#!/usr/bin/env node
// Merge duplicate actor rows into one canonical actor. Recurring data-quality
// need: extraction stores name variants ("Paul, Weiss" vs "Paul, Weiss,
// Rifkind, Wharton & Garrison LLP") and contested-deal supplements
// de-anonymize pseudonyms ("Party 1" revealed as the named bidder in a later
// filing of the same deal).
//
// Reference-only operation (allowed under the no-hand-edits rule): event rows
// and verbatim spans are never touched — only actor_id references move, and
// the losing name is preserved in actor_aliases so future extraction runs
// resolve it to the canonical actor.
//
// Usage:
//   node scripts/merge-actors.js <canonical-id> <dup-id> [dup-id...]
//       [--alias-scope global|deal] [--deal <deal_id>] [--dry-run]
//   node scripts/merge-actors.js --auto [--yes] [--dry-run]
//
// --auto detects near-duplicate law firms / financial advisors (one firm
// name a normalized prefix or subset of another) and prints the proposed
// merges; nothing is applied without --yes. Canonical = the fullest firm
// name; all references from the other rows move to it.
//
// Pseudonym / deal-scoped rule: if a merged-away name looks like a deal
// pseudonym ("Party 1", "Party A") or the dup actor row is deal-scoped, the
// alias is stored with alias_scope='deal' — a global "Party 1" alias would
// leak the identification into every other deal. Requires --deal (or the dup
// row's own deal_id).

const { loadEnvLocal } = require('../lib/env');
loadEnvLocal();

const { connectPg } = require('../lib/pg');
const { isPseudonym } = require('../lib/extract/constants');
const { normalizeName } = require('../lib/extract/resolve-actors');

function parseArgs(argv) {
  const args = { ids: [], auto: false, yes: false, dryRun: false, aliasScope: null, deal: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--auto') args.auto = true;
    else if (a === '--yes') args.yes = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--alias-scope') args.aliasScope = argv[++i];
    else if (a === '--deal') args.deal = argv[++i];
    else if (!a.startsWith('--')) args.ids.push(a);
    else {
      console.error(`unknown flag ${a}`);
      process.exit(1);
    }
  }
  return args;
}

/** Tokens too generic to identify a firm on their own. */
const GENERIC = new Set([
  'llp', 'llc', 'lp', 'co', 'inc', 'corp', 'company', 'group', 'partners',
  'securities', 'the', 'and', '&',
]);

function firmTokens(name) {
  return normalizeName(name)
    .replace(/&/g, ' ')
    .split(' ')
    .filter((t) => t && !GENERIC.has(t));
}

/**
 * Near-duplicate detection for firm-type actors: candidate pair when one
 * name's distinctive tokens are a leading subset of the other's ("cravath"
 * within "cravath swaine moore"; "k&e"-style abbreviations are NOT detected —
 * merge those explicitly by id). Pure; unit-testable.
 */
function detectDuplicateGroups(actors) {
  const firms = actors.filter((a) => ['law_firm', 'financial_advisor'].includes(a.actor_type) && !a.is_pseudonym);
  const groups = new Map(); // canonicalId -> {canonical, dups: []}
  for (const a of firms) {
    for (const b of firms) {
      if (a.id === b.id || a.actor_type !== b.actor_type) continue;
      const ta = firmTokens(a.canonical_name);
      const tb = firmTokens(b.canonical_name);
      if (ta.length === 0 || tb.length === 0 || ta.length > tb.length) continue;
      if (ta.length === tb.length) {
        // Same distinctive tokens ("Goldman Sachs" vs "Goldman Sachs & Co.
        // LLC", "Ropes & Gray" vs "Ropes & Gray LLP"): dup iff identical,
        // canonical = the longer raw name (stable tiebreak by id).
        const same = ta.every((t, i) => tb[i] === t);
        const bWins = b.canonical_name.length > a.canonical_name.length
          || (b.canonical_name.length === a.canonical_name.length && b.id < a.id);
        if (!same || !bWins) continue;
      } else {
        // a is the shorter name; dup iff its tokens are a prefix of b's.
        const prefix = ta.every((t, i) => tb[i] === t);
        if (!prefix) continue;
      }
      const g = groups.get(b.id) || { canonical: b, dups: [] };
      if (!g.dups.some((d) => d.id === a.id)) g.dups.push(a);
      groups.set(b.id, g);
    }
  }
  // A canonical must not itself be someone else's dup (chain: pick the longest).
  const dupIds = new Set([...groups.values()].flatMap((g) => g.dups.map((d) => d.id)));
  return [...groups.values()].filter((g) => !dupIds.has(g.canonical.id));
}

async function mergeOne(c, canonicalId, dupId, { aliasScope, dealId, dryRun }) {
  const { rows: pair } = await c.query(
    `select id, canonical_name, actor_type, is_pseudonym, deal_id from actors where id = any($1::uuid[])`,
    [[canonicalId, dupId]]
  );
  const canonical = pair.find((r) => r.id === canonicalId);
  const dup = pair.find((r) => r.id === dupId);
  if (!canonical) throw new Error(`canonical actor not found: ${canonicalId}`);
  if (!dup) throw new Error(`dup actor not found: ${dupId}`);
  if (canonicalId === dupId) throw new Error('canonical and dup are the same actor');

  // Scope decision: pseudonymous or deal-scoped losers alias at deal scope.
  const needsDealScope = dup.is_pseudonym || isPseudonym(dup.canonical_name)
    || /^part(y|ies)\s/i.test(dup.canonical_name) || dup.deal_id != null;
  let scope = aliasScope || (needsDealScope ? 'deal' : 'global');
  const scopeId = scope === 'deal' ? (dealId || dup.deal_id || canonical.deal_id) : null;
  if (scope === 'deal' && !scopeId) {
    throw new Error(
      `"${dup.canonical_name}" must be merged with a deal-scoped alias (pseudonym or deal-scoped actor) — pass --deal <deal_id>`
    );
  }
  if (needsDealScope && scope !== 'deal') {
    throw new Error(`refusing global alias for pseudonym-like "${dup.canonical_name}" — it would leak across deals`);
  }

  const summary = {
    canonical: `${canonical.canonical_name} (${canonicalId})`,
    dup: `${dup.canonical_name} (${dupId})`,
    alias_scope: scope,
    scope_id: scopeId,
  };
  if (dryRun) {
    const { rows: [counts] } = await c.query(
      `select
         (select count(*) from event_actors where actor_id=$1) ea,
         (select count(*) from actor_relationships where actor_a_id=$1 or actor_b_id=$1) rel,
         (select count(*) from contingent_arrangements where counterparty_actor_id=$1 or beneficiary_actor_id=$1) ca,
         (select count(*) from actor_aliases where actor_id=$1) al`,
      [dupId]
    );
    return { ...summary, dry_run: true, would_move: counts };
  }

  await c.query('begin');
  try {
    // event_actors: move refs; where the canonical actor already sits on the
    // same event with the same role, drop the dup row instead (no dupes).
    const moved = await c.query(
      `update event_actors ea set actor_id = $1
       where ea.actor_id = $2
         and not exists (select 1 from event_actors e2
                         where e2.event_id = ea.event_id and e2.actor_id = $1 and e2.role = ea.role)`,
      [canonicalId, dupId]
    );
    const dropped = await c.query(`delete from event_actors where actor_id = $1`, [dupId]);

    const relA = await c.query(`update actor_relationships set actor_a_id=$1 where actor_a_id=$2`, [canonicalId, dupId]);
    const relB = await c.query(`update actor_relationships set actor_b_id=$1 where actor_b_id=$2`, [canonicalId, dupId]);
    const relSelf = await c.query(`delete from actor_relationships where actor_a_id=$1 and actor_b_id=$1`, [canonicalId]);

    await c.query(`update contingent_arrangements set counterparty_actor_id=$1 where counterparty_actor_id=$2`, [canonicalId, dupId]);
    await c.query(`update contingent_arrangements set beneficiary_actor_id=$1 where beneficiary_actor_id=$2`, [canonicalId, dupId]);

    // Move the dup's aliases (skip ones that would collide with an existing row).
    await c.query(
      `update actor_aliases al set actor_id=$1
       where al.actor_id=$2
         and not exists (select 1 from actor_aliases a2
                         where a2.alias=al.alias and a2.alias_scope=al.alias_scope
                           and coalesce(a2.scope_id,'') = coalesce(al.scope_id,'') and a2.actor_id=$1)`,
      [canonicalId, dupId]
    );
    await c.query(`delete from actor_aliases where actor_id=$1`, [dupId]);

    // Preserve the losing name as an alias of the canonical actor.
    await c.query(
      `insert into actor_aliases (actor_id, alias, alias_scope, scope_id)
       values ($1, $2, $3, $4)
       on conflict do nothing`,
      [canonicalId, dup.canonical_name, scope, scopeId]
    );

    await c.query(`delete from actors where id=$1`, [dupId]);
    await c.query('commit');
    return {
      ...summary,
      event_actor_refs_moved: moved.rowCount,
      event_actor_dupes_dropped: dropped.rowCount,
      relationship_refs_moved: relA.rowCount + relB.rowCount,
      self_relationships_deleted: relSelf.rowCount,
    };
  } catch (err) {
    await c.query('rollback').catch(() => {});
    throw err;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const c = await connectPg();
  try {
    if (args.auto) {
      const { rows: actors } = await c.query(
        `select id, canonical_name, actor_type, is_pseudonym, deal_id from actors`
      );
      const groups = detectDuplicateGroups(actors);
      if (groups.length === 0) {
        console.log('no near-duplicate firm actors detected');
        return;
      }
      console.log('proposed merges (canonical <- dups):');
      for (const g of groups) {
        console.log(`  ${g.canonical.canonical_name} (${g.canonical.id})`);
        for (const d of g.dups) console.log(`    <- ${d.canonical_name} (${d.id})`);
      }
      if (!args.yes) {
        console.log('\nre-run with --yes to apply (or merge explicitly by id)');
        return;
      }
      for (const g of groups) {
        for (const d of g.dups) {
          const res = await mergeOne(c, g.canonical.id, d.id, {
            aliasScope: args.aliasScope, dealId: args.deal, dryRun: args.dryRun,
          });
          console.log(JSON.stringify(res));
        }
      }
      return;
    }

    if (args.ids.length < 2) {
      console.error('usage: merge-actors.js <canonical-id> <dup-id> [dup-id...] | --auto [--yes]');
      process.exit(1);
    }
    const [canonicalId, ...dupIds] = args.ids;
    for (const dupId of dupIds) {
      const res = await mergeOne(c, canonicalId, dupId, {
        aliasScope: args.aliasScope, dealId: args.deal, dryRun: args.dryRun,
      });
      console.log(JSON.stringify(res, null, 1));
    }
  } finally {
    await c.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}

module.exports = { detectDuplicateGroups, firmTokens };
