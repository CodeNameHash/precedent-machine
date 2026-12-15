// WP10 Section 1 — coverage matrix. Canonical events for the cohort vs.
// what the draft contains. "No data" is first-class: rare events are shown
// as "not a gap", never silently dropped from the table.

const PRESENCE_FLOOR = 0.25; // below this a type isn't canonical for the cohort
const GAP_THRESHOLD = 0.6; // missing above this = likely gap
const SOMETIMES_THRESHOLD = 0.4;

function pct(rate) {
  return `${Math.round(rate * 100)}%`;
}

/**
 * @param {Array} items parsed draft items
 * @param {object} norms from buildNorms
 * @returns {{rows: Array<{event_type, corpus_presence, corpus_deal_count, in_draft, lines, note}>}}
 */
function coverageMatrix(items, norms) {
  const byType = new Map();
  for (const it of items) {
    if (!it.event_type) continue;
    if (!byType.has(it.event_type)) byType.set(it.event_type, []);
    byType.get(it.event_type).push(it);
  }

  const canonical = [...norms.presence.entries()]
    .filter(([, p]) => p.rate >= PRESENCE_FLOOR)
    .sort((a, b) => b[1].rate - a[1].rate || a[0].localeCompare(b[0]));

  const rows = canonical.map(([type, p]) => {
    const hits = byType.get(type) || [];
    const dated = hits.filter((it) => it.date);
    let in_draft;
    let note;
    if (hits.length === 0) {
      in_draft = 'no';
      if (p.rate >= GAP_THRESHOLD) {
        note = `Missing; present in ${pct(p.rate)} of cohort deals${p.example ? ` — consider ${p.example.target}'s phrasing` : ''}.`;
      } else if (p.rate < SOMETIMES_THRESHOLD) {
        note = 'Rare for this cohort; not a gap.';
      } else {
        note = `Present in ${pct(p.rate)} of cohort deals; consider whether it applies here.`;
      }
    } else if (dated.length === 0) {
      in_draft = 'partial';
      note = `Present but undated (line ${hits.map((h) => h.line).join(', ')}).`;
    } else {
      in_draft = 'yes';
      note = 'Date present.';
    }
    return {
      event_type: type,
      corpus_presence: Number(p.rate.toFixed(3)),
      corpus_deal_count: p.deal_count,
      in_draft,
      lines: hits.map((h) => h.line),
      note,
    };
  });

  // Draft-only types (not canonical for the cohort) still get a row so the
  // reviewer sees them mapped — with an explicit rarity note.
  for (const [type, hits] of byType) {
    if (rows.some((r) => r.event_type === type)) continue;
    const p = norms.presence.get(type);
    rows.push({
      event_type: type,
      corpus_presence: p ? Number(p.rate.toFixed(3)) : 0,
      corpus_deal_count: p ? p.deal_count : 0,
      in_draft: hits.some((h) => h.date) ? 'yes' : 'partial',
      lines: hits.map((h) => h.line),
      note: p
        ? `In draft but uncommon in cohort (${pct(p.rate)} of deals).`
        : 'In draft; no cohort deal has this event type.',
    });
  }

  return { rows };
}

module.exports = { coverageMatrix, PRESENCE_FLOOR, GAP_THRESHOLD };
