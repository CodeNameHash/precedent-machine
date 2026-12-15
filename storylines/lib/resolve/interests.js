// R5 — interests builder (docs/architecture/DATA-MODEL-V2.md §4.2 R5, D5).
// Divided-loyalty facts ONLY. Which event types are included/excluded (and
// why) is DATA, not logic: see lib/resolve/taxonomy.js — the user-adjustable
// taxonomy. This module only implements the mechanics:
//   - exclusions run before inclusions (by construction, not filter tweak);
//   - invariant §5.4: every row names an identified holder; nothing enters
//     on event_type alone (holderless candidates -> review queue).

const {
  INTEREST_INCLUSIONS,
  INTEREST_EXCLUSIONS,
  RELATED_PARTY_HOLDER_ROLES,
} = require('./taxonomy');

const WAIVER_RE = /\bwaiv(e|ed|er|ing)\b/i;
const CONCURRENT_RE =
  /\b(?:current(?:ly)?|concurrent(?:ly)?|ongoing|existing) (?:assignment|engagement|work|representation|matters?)\b|\b(?:is|was) (?:currently |then |otherwise )?(?:acting|working|engaged|representing|doing)\b/i;
const OWNERSHIP_RE =
  /\bown(?:s|ed|ership)\b|\bshares? (?:of|in)\b|\bequity (?:interest|stake)\b|\bstockholder of\b/i;
const FAMILY_RE = /\bfamily\b|\bspouse\b|\bbrother\b|\bsister\b|\bson\b|\bdaughter\b|\bin-law\b/i;
const BOARD_SEAT_RE =
  /\b(?:serves?|served|service) (?:on|as a member of) the board\b|\bdirector of\b/i;
const ROLLOVER_RE = /\broll(?:ing|ed)? ?over\b|\brollover\b/i;
const RETENTION_RE = /\bretention (?:bonus|award|agreement|payment)\b/i;

function interestKindFor(family, span, explicit) {
  if (explicit) return explicit;
  if (family === 'advisor') {
    if (OWNERSHIP_RE.test(span) && /own/i.test(span)) return 'advisor_ownership';
    return CONCURRENT_RE.test(span) ? 'advisor_concurrent_engagement' : 'advisor_prior_engagement';
  }
  if (family === 'director') {
    if (FAMILY_RE.test(span)) return 'family_relationship';
    if (OWNERSHIP_RE.test(span)) return 'director_ownership';
    return 'director_board_seat';
  }
  // management
  if (ROLLOVER_RE.test(span)) return 'rollover';
  if (RETENTION_RE.test(span)) return 'retention';
  return 'management_coc_benefits';
}

function statusFor(explicit, span) {
  if (explicit) return explicit;
  if (WAIVER_RE.test(span)) return 'waived';
  return 'disclosed';
}

const AMOUNT_RE = /\$([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?)\s?(million|billion)?/g;

/** Conservative amount parse: only when the span states exactly one money figure. */
function singleAmount(span) {
  AMOUNT_RE.lastIndex = 0;
  const matches = [...String(span || '').matchAll(AMOUNT_RE)];
  if (matches.length !== 1) return null;
  const m = matches[0];
  const base = parseFloat(m[1].replace(/,/g, ''));
  if (m[2]) return base * (/billion/i.test(m[2]) ? 1e9 : 1e6);
  return base;
}

/** First matching exclusion rule for a mention, or null. */
function exclusionFor(m) {
  for (const rule of INTEREST_EXCLUSIONS) {
    if (rule.event_type !== m.event_type) continue;
    if (rule.always) return rule;
    if (rule.spanRe && rule.spanRe.test(m.verbatim_span || '')) return rule;
  }
  return null;
}

const AMOUNT_KINDS = new Set(['director_ownership', 'management_coc_benefits', 'retention']);

/**
 * Build interests rows for one deal.
 * @param {{mentions: object[]}} input
 * @returns {{interests: object[], flags: object[], excluded: object[]}}
 *   excluded is reported (validation diff), never stored.
 */
function resolveInterests({ mentions }) {
  const interests = [];
  const flags = [];
  const excluded = [];
  const dedup = new Map(); // holder|kind|counterparty -> row

  // Advisor engagement variants (prior/concurrent) describe one divided
  // loyalty and merge; concurrent is the stronger finding and wins.
  const KIND_RANK = { advisor_prior_engagement: 0, advisor_concurrent_engagement: 1 };

  function addRow(m, holder, kind, status) {
    const counterparty = (m.actors || []).find(
      (a) => a.role === 'bidder' && a.actor_id !== holder.actor_id
    );
    const keyKind = kind.startsWith('advisor_') && kind !== 'advisor_ownership' ? 'advisor' : kind;
    const key = [holder.actor_id, keyKind, counterparty ? counterparty.actor_id : ''].join('|');
    const existing = dedup.get(key);
    if (existing) {
      existing.source_mention_ids.push(m.id);
      // Clearance/recusal outranks bare disclosure on the merged row.
      const rank = { disclosed: 0, unresolved: 0, waived: 1, cleared: 2, recused: 2 };
      if ((rank[status] || 0) > (rank[existing.status] || 0)) existing.status = status;
      if ((KIND_RANK[kind] || 0) > (KIND_RANK[existing.interest_kind] || 0)) {
        existing.interest_kind = kind;
      }
      if (!existing.amount_usd && AMOUNT_KINDS.has(kind)) {
        existing.amount_usd = singleAmount(m.verbatim_span);
      }
      return;
    }
    const row = {
      holder_actor_id: holder.actor_id,
      holder_name: holder.name,
      interest_kind: kind,
      counterparty_actor_id: counterparty ? counterparty.actor_id : null,
      status,
      amount_usd: AMOUNT_KINDS.has(kind) ? singleAmount(m.verbatim_span) : null,
      description: (m.narrative_summary || m.verbatim_span || '').slice(0, 300),
      source_mention_ids: [m.id],
    };
    dedup.set(key, row);
    interests.push(row);
  }

  for (const m of mentions) {
    const span = m.verbatim_span || '';
    const t = m.event_type;

    // Exclusion rules run first (§4.2 R5) — taxonomy-driven.
    const exclusion = exclusionFor(m);
    if (exclusion) {
      excluded.push({ mention_id: m.id, event_type: t, reason: exclusion.reason });
      continue;
    }

    if (t === 'related_party_agreement_disclosed') {
      // Survivors of the voting/support exclusion still need a divided-loyalty
      // cue AND a named holder (invariant §5.4).
      const holder = (m.actors || []).find((a) => RELATED_PARTY_HOLDER_ROLES.includes(a.role));
      const loyaltyCue =
        FAMILY_RE.test(span) ||
        OWNERSHIP_RE.test(span) ||
        CONCURRENT_RE.test(span) ||
        BOARD_SEAT_RE.test(span);
      if (!holder || !loyaltyCue) {
        excluded.push({
          mention_id: m.id,
          event_type: t,
          reason: holder ? 'no_divided_loyalty_cue' : 'no_identified_holder',
        });
        continue;
      }
      addRow(m, holder, interestKindFor('director', span, null), statusFor(null, span));
      continue;
    }

    const spec = INTEREST_INCLUSIONS[t];
    if (!spec) continue;
    const holder = (m.actors || []).find((a) => spec.roles.includes(a.role));
    if (!holder) {
      // Invariant §5.4: no identified holder -> review queue, never a row.
      flags.push({
        flag: 'interest_missing_holder',
        mention_id: m.id,
        note: `${t} with no holder-role actor on the mention`,
      });
      excluded.push({ mention_id: m.id, event_type: t, reason: 'no_identified_holder' });
      continue;
    }
    addRow(m, holder, interestKindFor(spec.family, span, spec.kind), statusFor(spec.status, span));
  }

  return { interests, flags, excluded };
}

module.exports = { resolveInterests };
