// R6 — holdings (docs/architecture/DATA-MODEL-V2.md §4.2 R6, D7).
// Shareholder-role mentions + activist positions + support-agreement parties
// become holdings rows, with stake when (and only when) the span states it.

const HOLDER_ROLES = new Set(['target_shareholder', 'bidder_shareholder', 'activist']);
const VOTING_RE = /voting (?:and support )?agreement|support agreement/i;

const INSTITUTIONAL_RE =
  /\b(?:partners|ventures?|capital|fund|management|advisors|investments?|holdings|l\.?p\.?|llc)\b/i;
const FAMILY_RE = /\bfamily\b/i;
const INDIVIDUAL_RE = /^(?:mr|ms|mrs|dr)\.?\s/i;

function holderKind(actor, role) {
  if (role === 'activist') return 'activist';
  const name = String(actor.name || '');
  if (FAMILY_RE.test(name)) return 'founder';
  if (INDIVIDUAL_RE.test(name)) return 'insider';
  if (INSTITUTIONAL_RE.test(name)) return 'institutional';
  if (actor.actor_type === 'individual') return 'insider';
  if (actor.actor_type === 'company') return 'institutional';
  return 'other';
}

/**
 * Stake stated near the holder's name in the span. The matched text is stored
 * verbatim (stake_text); stake_pct is parsed from that same substring, so the
 * §5 re-guard holds by construction.
 */
function stakeNear(span, holderName) {
  const text = String(span || '');
  const firstTok = String(holderName || '').replace(/^(?:mr|ms|mrs|dr)\.?\s+/i, '').split(/[\s,]+/)[0];
  if (!firstTok) return null;
  const nameIdx = text.toLowerCase().indexOf(firstTok.toLowerCase());
  const re = /(approximately |about )?([0-9]{1,2}(?:\.[0-9]+)?)\s?%[^.]{0,80}?(?:outstanding|shares|stock|common|voting)|(?:own(?:s|ed|ing)?|hold(?:s|ing)?|beneficially owned?)[^.]{0,60}?(approximately |about )?([0-9]{1,2}(?:\.[0-9]+)?)\s?%/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (nameIdx >= 0 && Math.abs(m.index - nameIdx) > 250) continue;
    const pct = parseFloat(m[2] || m[4]);
    if (!Number.isFinite(pct)) continue;
    return { stake_pct: pct, stake_text: m[0].trim().slice(0, 200) };
  }
  return null;
}

/**
 * Build holdings rows for one deal.
 * @param {{mentions: object[], targetActorId: string|null, bidderActorIds: Set}} input
 * @returns {{holdings: object[], flags: object[]}}
 */
function resolveHoldings({ mentions, targetActorId, bidderActorIds }) {
  const holdings = [];
  const flags = [];
  const dedup = new Map(); // holder|subject -> row

  for (const m of mentions) {
    const span = m.verbatim_span || '';
    const holders = (m.actors || []).filter(
      (a) =>
        HOLDER_ROLES.has(a.role) ||
        (m.event_type === 'activist_position_disclosed' && a.role === 'other') ||
        // Support-agreement parties are holders too (§4.2 R5 exclusion routes
        // voting agreements here): the shareholder actor on the mention.
        (m.event_type === 'related_party_agreement_disclosed' &&
          VOTING_RE.test(span) &&
          a.role === 'target_shareholder')
    );
    for (const holder of holders) {
      let subjectId = null;
      if (holder.role === 'bidder_shareholder') {
        const eventBidder = (m.actors || []).find((a) => a.role === 'bidder');
        subjectId = eventBidder
          ? eventBidder.actor_id
          : bidderActorIds && bidderActorIds.size === 1
            ? [...bidderActorIds][0]
            : null;
      } else {
        subjectId = targetActorId || null;
      }
      if (!subjectId) {
        flags.push({
          flag: 'holding_missing_subject',
          mention_id: m.id,
          note: `holder ${holder.name} (${holder.role}) has no resolvable subject company actor`,
        });
        continue;
      }
      const key = `${holder.actor_id}|${subjectId}`;
      const stake = stakeNear(span, holder.name);
      const existing = dedup.get(key);
      if (existing) {
        existing.source_mention_ids.push(m.id);
        if (stake && existing.stake_pct === null) {
          existing.stake_pct = stake.stake_pct;
          existing.stake_text = stake.stake_text;
        }
        continue;
      }
      const row = {
        holder_actor_id: holder.actor_id,
        holder_name: holder.name,
        subject_actor_id: subjectId,
        stake_pct: stake ? stake.stake_pct : null,
        stake_text: stake ? stake.stake_text : null,
        holder_kind: holderKind(holder, holder.role),
        source_mention_ids: [m.id],
      };
      dedup.set(key, row);
      holdings.push(row);
    }
  }
  return { holdings, flags };
}

module.exports = { resolveHoldings, stakeNear, holderKind };
